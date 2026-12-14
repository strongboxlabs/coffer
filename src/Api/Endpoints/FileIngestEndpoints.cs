using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Errors;
using Coffer.Api.Ingest;

namespace Coffer.Api.Endpoints;

/// <summary>
/// Provider-neutral per-ledger file-upload ingest (ADR-0031 Phase 4
/// for OFX/QFX; ADR-0042 for QIF). A single
/// <see cref="MapFileIngestEndpoints"/> helper registers the
/// <c>preview</c> + <c>import</c> pair for one provider; the OFX and
/// QIF entry points are thin calls into it. The only per-provider
/// variation is the route segment, the provider-key constant, and the
/// error-code prefix — all passed as arguments — so the observable
/// routes + error codes are byte-identical to the former
/// per-provider endpoint classes.
/// </summary>
/// <remarks>
/// <para>Two endpoints: <c>preview</c> parses the uploaded file and
/// returns its discovered account blocks (no DB writes); <c>import</c>
/// re-uploads the file with a confirmed mapping (one Coffer account ↔
/// one provider account) and runs the orchestrator's file path.
/// Multi-account files require N calls to <c>import</c> — one per
/// mapping the user confirms — which keeps each call atomic.</para>
/// </remarks>
public static class FileIngestEndpoints
{
    /// <summary>Upper bound on accepted upload size. A QFX statement
    /// is compact text, one short record per transaction; a 5 MB cap leaves
    /// headroom for multi-year exports while bounding memory + parse
    /// cost. Larger files are almost certainly mis-uploads.</summary>
    public const long MaxUploadBytes = 5L * 1024 * 1024;

    /// <summary>
    /// Register <c>POST /api/ledgers/{ledgerId}/ingest/{routeSegment}/preview</c>
    /// + <c>/import</c> for one file provider.
    /// </summary>
    /// <param name="routes">The route builder.</param>
    /// <param name="providerKey">The <see cref="IFileProvider.ProviderKey"/>
    /// the orchestrator dispatches on (e.g. <c>"ofx"</c>,
    /// <c>"qif"</c>).</param>
    /// <param name="routeSegment">URL segment under
    /// <c>/ingest/</c> (e.g. <c>"ofx"</c>, <c>"qif"</c>).</param>
    /// <param name="errorPrefix">Prefix for this provider's business
    /// error codes (e.g. <c>"ofx"</c> → <c>ofx_file_required</c>,
    /// <c>ofx_parse_failed</c>, <c>ofx_provider_account_required</c>).</param>
    public static IEndpointRouteBuilder MapFileIngestEndpoints(
        this IEndpointRouteBuilder routes,
        string providerKey,
        string routeSegment,
        string errorPrefix)
    {
        ArgumentException.ThrowIfNullOrEmpty(providerKey);
        ArgumentException.ThrowIfNullOrEmpty(routeSegment);
        ArgumentException.ThrowIfNullOrEmpty(errorPrefix);

        var group = routes.MapGroup($"/api/ledgers/{{ledgerId:guid}}/ingest/{routeSegment}")
                          .RequireAuthorization()
                          .DisableAntiforgery()   // multipart upload; auth via session cookie
                          .RequireLedgerAccess();

        group.MapPost("/preview",
                (Guid ledgerId,
                 IFormFile? file,
                 [FromForm] Guid? accountId,
                 ICurrentUserAccessor currentUser,
                 LedgersRepository ledgers,
                 AccountsRepository accounts,
                 IngestOrchestrator orchestrator,
                 ProviderSecurityMappingsRepository securityMappings,
                 CancellationToken cancellationToken) =>
                    PreviewAsync(ledgerId, file, currentUser, ledgers, orchestrator,
                                 providerKey, errorPrefix, cancellationToken,
                                 accountId: accountId, accounts: accounts,
                                 securityMappings: securityMappings))
             .WithMetadata(new RequestSizeLimitAttribute(MaxUploadBytes));

        group.MapPost("/import",
                (Guid ledgerId,
                 IFormFile? file,
                 [FromForm] Guid accountId,
                 [FromForm] string providerAccountId,
                 [FromForm] string? securityMappings,
                 ICurrentUserAccessor currentUser,
                 LedgersRepository ledgers,
                 AccountsRepository accounts,
                 IngestOrchestrator orchestrator,
                 Quotes.MarketSeries.MarketSeriesBackfill backfill,
                 Db.AppDbContext db,
                 ProviderSecurityMappingsRepository providerSecurityMappings,
                 CancellationToken cancellationToken) =>
                    ImportAsync(ledgerId, file, accountId, providerAccountId, currentUser,
                                ledgers, accounts, orchestrator, backfill, db,
                                providerKey, errorPrefix, cancellationToken,
                                securityMappingsJson: securityMappings,
                                providerSecurityMappings: providerSecurityMappings))
             .WithMetadata(new RequestSizeLimitAttribute(MaxUploadBytes));

        return routes;
    }

    /// <summary>
    /// <c>POST /api/ledgers/{ledgerId}/ingest/{segment}/preview</c>.
    /// Parse the uploaded file and return its discovered account
    /// blocks. No DB writes.
    /// </summary>
    /// <param name="csvMapping">
    /// For <c>csv-generic</c> only: the validated mapping the caller resolved, from a
    /// saved row or from draft YAML. NULL for every other provider, whose format is
    /// implicit. Resolved by the CALLER so providers stay pure and a draft can be
    /// previewed without being saved first.
    /// </param>
    /// <param name="accountId">
    /// The account the file will go into, when the dialog has already chosen it, as the
    /// register's import dialog has. Optional. When given it must be in the ledger, and
    /// its currency reaches the provider as it does at import, so a QIF amount the
    /// import would refuse in a three-place currency is reported here too
    /// (ADR-0114 D15). Without it the preview parses with no currency.
    /// </param>
    /// <param name="accounts">Required with <paramref name="accountId"/>.</param>
    /// <param name="securityMappings">When given, each security an account block references
    /// reports the ledger security an existing mapping already resolves it to (FU-023).
    /// Read only.</param>
    internal static async Task<IResult> PreviewAsync(
        Guid ledgerId,
        IFormFile? file,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        IngestOrchestrator orchestrator,
        string providerKey,
        string errorPrefix,
        CancellationToken cancellationToken,
        Ingest.Csv.CsvMapping? csvMapping = null,
        Guid? accountId = null,
        AccountsRepository? accounts = null,
        ProviderSecurityMappingsRepository? securityMappings = null)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");
        if (file is null || file.Length == 0)
            return BusinessError.Problem($"{errorPrefix}_file_required",
                $"Upload a non-empty {errorPrefix.ToUpperInvariant()} file in the `file` form field.");

        var target = accountId is { } id && id != Guid.Empty ? id : Guid.Empty;
        if (target != Guid.Empty)
        {
            ArgumentNullException.ThrowIfNull(accounts);
            var belongs = await accounts.BelongsToLedgerAsync(
                ledgerId, target, cancellationToken).ConfigureAwait(false);
            if (!belongs)
                return BusinessError.Problem(BusinessError.Codes.AccountNotInLedger,
                    "Account does not belong to this ledger.");
        }

        await using var stream = file.OpenReadStream();
        Coffer.Api.Ingest.FileResult parsed;
        try
        {
            // Preview never writes, so TriggeredByUserId isn't read. AccountId is
            // Guid.Empty unless the caller named the account; the orchestrator then
            // fills its currency.
            var context = new FileIngestContext(
                LedgerId: ledgerId,
                AccountId: target,
                TriggeredByUserId: currentUser.UserId,
                CsvMapping: csvMapping);
            parsed = await orchestrator.PreviewFileAsync(
                providerKey, stream, context, cancellationToken)
                .ConfigureAwait(false);
        }
        catch (InvalidOperationException ex)
        {
            return BusinessError.Problem($"{errorPrefix}_parse_failed", ex.Message);
        }

        // The mapping each referenced security already has, so the dialog asks only
        // about the ones still open. Keyed by the id the provider resolved, which is the
        // key an import stores it under.
        IReadOnlyDictionary<string, Guid> mapped = new Dictionary<string, Guid>(StringComparer.Ordinal);
        if (securityMappings is not null)
        {
            var ids = parsed.DiscoveredAccounts
                .SelectMany(a => a.Securities ?? [])
                .Select(s => s.ProviderSecurityId)
                .Distinct(StringComparer.Ordinal)
                .ToList();
            mapped = await securityMappings.ResolveManyAsync(
                ledgerId, providerKey, ids, cancellationToken).ConfigureAwait(false);
        }

        return Results.Ok(new FileIngestPreviewResponse(
            Accounts: parsed.DiscoveredAccounts
                .Select(a => new FileIngestAccountDto(
                    a.ProviderAccountId, a.AccountType, a.Currency, a.TransactionCount,
                    (a.Securities ?? [])
                        .Select(s => new FileIngestSecurityDto(
                            s.ProviderSecurityId, s.Name, s.Ticker, s.Cusip, s.IdType, s.TransactionCount,
                            mapped.TryGetValue(s.ProviderSecurityId, out var sid) ? sid : null))
                        .ToList()))
                .ToList(),
            Errors: parsed.Errors
                .Select(e => new FileIngestErrorDto(e.Code, e.Message))
                .ToList()));
    }

    private static readonly System.Text.Json.JsonSerializerOptions MappingJson =
        new(System.Text.Json.JsonSerializerDefaults.Web);

    /// <summary>The <c>securityMappings</c> field as a list, or null when it is not a
    /// JSON list of the right shape.</summary>
    private static List<FileIngestSecurityMappingDto>? ParseSecurityMappings(string json)
    {
        try
        {
            var list = System.Text.Json.JsonSerializer
                .Deserialize<List<FileIngestSecurityMappingDto?>>(json, MappingJson);
            if (list is null || list.Any(m => m is null)) return null;
            return list!.ConvertAll(m => m!);
        }
        catch (System.Text.Json.JsonException)
        {
            return null;
        }
    }

    /// <summary>
    /// <c>POST /api/ledgers/{ledgerId}/ingest/{segment}/import</c>.
    /// Re-upload the file plus a confirmed mapping
    /// (<c>accountId</c> + <c>providerAccountId</c>) and run the
    /// import. Returns the same shape as a SimpleFIN sync result so
    /// the SPA's existing summary panel can render it. To import N
    /// accounts from one file, call this endpoint N times.
    /// </summary>
    /// <param name="csvMapping">See <see cref="PreviewAsync"/>.</param>
    internal static async Task<IResult> ImportAsync(
        Guid ledgerId,
        IFormFile? file,
        Guid accountId,
        string providerAccountId,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        AccountsRepository accounts,
        IngestOrchestrator orchestrator,
        Quotes.MarketSeries.MarketSeriesBackfill backfill,
        Db.AppDbContext db,
        string providerKey,
        string errorPrefix,
        CancellationToken cancellationToken,
        Ingest.Csv.CsvMapping? csvMapping = null,
        string? securityMappingsJson = null,
        ProviderSecurityMappingsRepository? providerSecurityMappings = null)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");
        if (file is null || file.Length == 0)
            return BusinessError.Problem($"{errorPrefix}_file_required",
                $"Upload a non-empty {errorPrefix.ToUpperInvariant()} file in the `file` form field.");
        if (accountId == Guid.Empty)
            return BusinessError.Problem(BusinessError.Codes.AccountNotInLedger,
                "accountId form field is required.");
        if (string.IsNullOrWhiteSpace(providerAccountId))
            return BusinessError.Problem($"{errorPrefix}_provider_account_required",
                "providerAccountId form field is required — copy the value from the preview response.");

        var belongs = await accounts.BelongsToLedgerAsync(
            ledgerId, accountId, cancellationToken).ConfigureAwait(false);
        if (!belongs)
            return BusinessError.Problem(BusinessError.Codes.AccountNotInLedger,
                "Account does not belong to this ledger.");

        // FU-023: the security mappings the user chose in the dialog, applied BEFORE the
        // run so every row of a matched security resolves on its next read (ADR-0038).
        // All or nothing: a refused entry returns here with no mapping and no import row
        // written.
        if (!string.IsNullOrWhiteSpace(securityMappingsJson))
        {
            ArgumentNullException.ThrowIfNull(providerSecurityMappings);
            var parsedMappings = ParseSecurityMappings(securityMappingsJson);
            if (parsedMappings is null)
                return BusinessError.Problem($"{errorPrefix}_security_mappings_invalid",
                    "securityMappings must be a JSON list of { providerSecurityId, securityId }.");
            var applied = await providerSecurityMappings.UpsertManyAsync(
                ledgerId, providerKey,
                parsedMappings.Select(m => (m.ProviderSecurityId, m.SecurityId)).ToList(),
                currentUser.UserId, cancellationToken).ConfigureAwait(false);
            switch (applied)
            {
                case ProviderSecurityMappingsRepository.UpsertManyResult.EmptyProviderSecurityId:
                    return BusinessError.Problem($"{errorPrefix}_security_mappings_invalid",
                        "Every security mapping needs a non-empty providerSecurityId.");
                case ProviderSecurityMappingsRepository.UpsertManyResult.SecurityNotInLedger:
                    return BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger,
                        "A mapped security does not belong to this ledger.");
            }
        }

        // ADR-0114 D11: an imported row dated before the ledger's earliest day, or on a
        // brokerage before its first funding, moves the starts earlier. A file import is the
        // user's upload, not a feed sync (ADR-0054 D1), so it starts the backfill; read
        // before the write that can move them.
        var before = await NeededFxPairs.StartsAsync(db, ledgerId, cancellationToken).ConfigureAwait(false);

        await using var stream = file.OpenReadStream();
        IngestRunOutcome outcome;
        try
        {
            var context = new FileIngestContext(
                LedgerId: ledgerId,
                AccountId: accountId,
                TriggeredByUserId: currentUser.UserId,
                CsvMapping: csvMapping,
                ProviderAccountId: providerAccountId);
            outcome = await orchestrator.RunFileAsync(
                providerKey, stream, context, cancellationToken)
                .ConfigureAwait(false);
        }
        catch (StatementCurrencyMismatchException ex)
        {
            // Refused before the run opened (ADR-0114 D13): nothing was written.
            return BusinessError.Problem(BusinessError.Codes.OfxStatementCurrencyMismatch, ex.Message);
        }
        catch (InvalidOperationException ex)
        {
            return BusinessError.Problem($"{errorPrefix}_parse_failed", ex.Message);
        }
        await backfill.StartIfEarlierAsync(db, ledgerId, currentUser.UserId, before, cancellationToken)
            .ConfigureAwait(false);

        // Remember the brokerage so the picker can preselect it next time. After the
        // import, deliberately: a file that failed to parse says nothing about where the
        // account is held, and this must never be the reason an import reports failure.
        await accounts.RememberImportProviderAsync(
            ledgerId, accountId, providerKey, cancellationToken).ConfigureAwait(false);

        return Results.Ok(new FileIngestImportResponse(
            SyncRunId: outcome.SyncRunId,
            AccountsDiscovered: outcome.AccountsDiscovered,
            TransactionsForReview: outcome.TransactionsForReview,
            AlreadyKnown: outcome.AlreadyKnown,
            Errors: outcome.Errors
                .Select(e => new FileIngestErrorDto(e.Code, e.Message))
                .ToList()));
    }
}
