using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Errors;

namespace Coffer.Api.Endpoints;

/// <summary>
/// Per-ledger Securities catalog endpoints (slice A3). Same auth
/// shape as the other per-ledger endpoint groups: require an
/// authenticated user, check the user's grant on the ledger
/// (422 <c>ledger-not-visible</c> otherwise), then delegate to the
/// repo. Phase D RLS provides defence-in-depth at the DB layer.
/// </summary>
public static class SecuritiesEndpoints
{
    public static IEndpointRouteBuilder MapSecuritiesEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/securities")
                          .RequireAuthorization()
                          .RequireLedgerAccess();

        group.MapGet("/", ListAsync);
        group.MapPost("/", CreateAsync);
        group.MapGet("/{securityId:guid}", GetAsync);
        group.MapPatch("/{securityId:guid}", PatchAsync);
        group.MapGet("/{securityId:guid}/transactions", ListTransactionsAsync);
        group.MapGet("/{securityId:guid}/holdings", GetHoldingsAsync);

        // Prices CRUD (slice A3 follow-on). Nested under the security
        // since prices are owned by it; the URL shape mirrors the
        // transactions sub-resource.
        group.MapGet("/{securityId:guid}/prices", ListPricesAsync);
        group.MapPost("/{securityId:guid}/prices", AddPriceAsync);
        group.MapPatch("/{securityId:guid}/prices/{priceId:guid}", PatchPriceAsync);
        group.MapDelete("/{securityId:guid}/prices/{priceId:guid}", DeletePriceAsync);

        // Look-through components (ADR-0067): multi-asset sleeve weights.
        group.MapGet("/{securityId:guid}/components", GetComponentsAsync);
        group.MapPut("/{securityId:guid}/components", ReplaceComponentsAsync);

        return routes;
    }

    private static async Task<IResult> ListAsync(
        Guid ledgerId,
        string? q,
        // The caller's local date (?today=), as the register takes it, for the
        // quantity held and the price.
        DateOnly? today,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        CancellationToken cancellationToken)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var rows = await securities.ListByLedgerAsync(ledgerId, q, today, cancellationToken)
                                   .ConfigureAwait(false);
        return Results.Ok(rows);
    }

    private static async Task<IResult> GetAsync(
        Guid ledgerId,
        Guid securityId,
        // The caller's local date (?today=), as the register takes it, for the
        // hero's quantity, cost basis and price.
        DateOnly? today,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        CancellationToken cancellationToken)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var detail = await securities.GetByIdAsync(ledgerId, securityId, today, cancellationToken)
                                     .ConfigureAwait(false);
        if (detail is null)
            return BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger,
                "Security does not belong to this ledger.");

        return Results.Ok(detail);
    }

    private static async Task<IResult> CreateAsync(
        Guid ledgerId,
        CreateSecurityRequest request,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var outcome = await securities.CreateAsync(ledgerId, request, cancellationToken)
                                      .ConfigureAwait(false);
        return outcome.Kind switch
        {
            SecuritiesRepository.CreateResult.Ok =>
                Results.Created(
                    $"/api/ledgers/{ledgerId}/securities/{outcome.SecurityId}",
                    new { securityId = outcome.SecurityId }),
            SecuritiesRepository.CreateResult.NameRequired =>
                BusinessError.Problem(BusinessError.Codes.SecurityNameRequired,
                    "Security name is required."),
            SecuritiesRepository.CreateResult.AssetClassInvalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityAssetClassInvalid,
                    "Asset class must be one of equity, fixed_income, multi_asset, cash, real_assets, alternative."),
            SecuritiesRepository.CreateResult.DuplicateTicker =>
                BusinessError.Problem(BusinessError.Codes.SecurityDuplicateTicker,
                    "A security with this ticker already exists in this ledger."),
            SecuritiesRepository.CreateResult.DuplicateCusip =>
                BusinessError.Problem(BusinessError.Codes.SecurityDuplicateCusip,
                    "A security with this CUSIP already exists in this ledger."),
            SecuritiesRepository.CreateResult.NotPublicNeedsSymbol =>
                BusinessError.Problem(BusinessError.Codes.SecurityQuoteSymbolRequired,
                    "Enter a quote symbol before marking it non-public — a bare ticker is always public."),
            SecuritiesRepository.CreateResult.ShareDecimalsInvalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityShareDecimalsInvalid,
                    "Share decimals must be a whole number from 0 to 12."),
            _ => Results.Problem("Unknown create-security result.", statusCode: 500),
        };
    }

    private static async Task<IResult> PatchAsync(
        Guid ledgerId,
        Guid securityId,
        PatchSecurityRequest request,
        HttpResponse response,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (EditVersionHeader.RequireBodyVersion(VersionedEntity.Securities, request.Version) is { } versionRequired)
            return versionRequired;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var outcome = await securities.PatchAsync(ledgerId, securityId, request, cancellationToken, request.Version)
                                      .ConfigureAwait(false);
        if (outcome == SecuritiesRepository.PatchResult.Ok) SetVersionHeader(response, request.Version!.Value);
        return outcome switch
        {
            SecuritiesRepository.PatchResult.Ok => Results.NoContent(),
            SecuritiesRepository.PatchResult.NotInLedger =>
                BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger,
                    "Security does not belong to this ledger."),
            SecuritiesRepository.PatchResult.NameRequired =>
                BusinessError.Problem(BusinessError.Codes.SecurityNameRequired,
                    "Security name cannot be empty."),
            SecuritiesRepository.PatchResult.AssetClassInvalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityAssetClassInvalid,
                    "Asset class must be one of equity, fixed_income, multi_asset, cash, real_assets, alternative."),
            SecuritiesRepository.PatchResult.DuplicateTicker =>
                BusinessError.Problem(BusinessError.Codes.SecurityDuplicateTicker,
                    "A security with this ticker already exists in this ledger."),
            SecuritiesRepository.PatchResult.DuplicateCusip =>
                BusinessError.Problem(BusinessError.Codes.SecurityDuplicateCusip,
                    "A security with this CUSIP already exists in this ledger."),
            SecuritiesRepository.PatchResult.NotPublicNeedsSymbol =>
                BusinessError.Problem(BusinessError.Codes.SecurityQuoteSymbolRequired,
                    "Enter a quote symbol before marking it non-public — a bare ticker is always public."),
            SecuritiesRepository.PatchResult.ShareDecimalsInvalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityShareDecimalsInvalid,
                    "Share decimals must be a whole number from 0 to 12."),
            _ => Results.Problem("Unknown patch-security result.", statusCode: 500),
        };
    }

    private static async Task<IResult> GetComponentsAsync(
        Guid ledgerId, Guid securityId,
        ICurrentUserAccessor currentUser, LedgersRepository ledgers,
        SecuritiesRepository securities, CancellationToken cancellationToken)
    {
        var visible = await ledgers.GetVisibleByIdAsync(currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible, "Ledger not found or not visible to this user.");

        var components = await securities.GetComponentsAsync(ledgerId, securityId, cancellationToken).ConfigureAwait(false);
        return components is null
            ? BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger, "Security does not belong to this ledger.")
            : Results.Ok(components);
    }

    private static async Task<IResult> ReplaceComponentsAsync(
        Guid ledgerId, Guid securityId, ReplaceSecurityComponentsRequest request,
        HttpResponse response,
        ICurrentUserAccessor currentUser, LedgersRepository ledgers,
        SecuritiesRepository securities, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (EditVersionHeader.RequireBodyVersion(VersionedEntity.Securities, request.Version) is { } versionRequired)
            return versionRequired;
        var visible = await ledgers.GetVisibleByIdAsync(currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible, "Ledger not found or not visible to this user.");

        var outcome = await securities.ReplaceComponentsAsync(
            ledgerId, securityId, request.Components, cancellationToken, request.Version).ConfigureAwait(false);
        if (outcome == SecuritiesRepository.ComponentsResult.Ok) SetVersionHeader(response, request.Version!.Value);
        return outcome switch
        {
            SecuritiesRepository.ComponentsResult.Ok => Results.NoContent(),
            SecuritiesRepository.ComponentsResult.NotInLedger =>
                BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger, "Security does not belong to this ledger."),
            SecuritiesRepository.ComponentsResult.Invalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityComponentsInvalid,
                    "Each component needs a valid asset class, optional region, and a non-negative weight."),
            _ => Results.Problem("Unknown replace-components result.", statusCode: 500),
        };
    }

    private static async Task<IResult> ListTransactionsAsync(
        Guid ledgerId,
        Guid securityId,
        string? cursor,
        int? limit,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        CancellationToken cancellationToken)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        // Confirm the security exists in this ledger BEFORE listing —
        // otherwise a cross-ledger securityId would silently return an
        // empty page (subtly leaks "this id doesn't apply here" via the
        // 200/empty distinction). The 422 is explicit and matches GET. Only
        // existence is read, so the date is the register's fallback.
        var detail = await securities.GetByIdAsync(ledgerId, securityId, today: null, cancellationToken)
                                     .ConfigureAwait(false);
        if (detail is null)
            return BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger,
                "Security does not belong to this ledger.");

        var page = await securities.ListTransactionsAsync(
            ledgerId, securityId,
            SecuritiesRepository.TxnCursor.TryParse(cursor),
            limit ?? 25, cancellationToken)
            .ConfigureAwait(false);
        return Results.Ok(page);
    }

    /// <summary>
    /// <c>GET .../securities/{sid}/holdings</c> — where the security is held today: each
    /// brokerage's shares, cost basis and value in its own currency with its open lots, and
    /// the total in the reporting currency. <c>today</c> is the caller's local date.
    /// </summary>
    private static async Task<IResult> GetHoldingsAsync(
        Guid ledgerId,
        Guid securityId,
        DateOnly? today,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        InvestmentReportingRepository investments,
        CancellationToken cancellationToken)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var holdings = await investments.SecurityHoldingsAsync(ledgerId, securityId, today, cancellationToken)
                                         .ConfigureAwait(false);
        if (holdings is null)
            return BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger,
                "Security does not belong to this ledger.");
        return Results.Ok(holdings);
    }

    private static async Task<IResult> ListPricesAsync(
        Guid ledgerId,
        Guid securityId,
        string? cursor,
        int? limit,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        CancellationToken cancellationToken)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        // Existence only, so the register's fallback date serves.
        var detail = await securities.GetByIdAsync(ledgerId, securityId, today: null, cancellationToken)
                                     .ConfigureAwait(false);
        if (detail is null)
            return BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger,
                "Security does not belong to this ledger.");

        var page = await securities.ListPricesAsync(
            ledgerId, securityId, ParseCursor(cursor), limit ?? 50, cancellationToken)
            .ConfigureAwait(false);
        return Results.Ok(page);
    }

    private static async Task<IResult> AddPriceAsync(
        Guid ledgerId,
        Guid securityId,
        CreateSecurityPriceRequest request,
        HttpResponse response,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        Quotes.MarketSeries.MarketSeriesBackfill backfill,
        Db.AppDbContext db,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (EditVersionHeader.RequireBodyVersion(VersionedEntity.Securities, request.Version) is { } versionRequired)
            return versionRequired;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        // ADR-0114 D11: a price in a currency new to a held security adds a position pair,
        // and one dated before its first price in that currency moves the pair's start
        // earlier; read before the write that can do either.
        var before = await NeededFxPairs.StartsAsync(db, ledgerId, cancellationToken).ConfigureAwait(false);
        var outcome = await securities.AddPriceAsync(
            ledgerId, securityId, request, cancellationToken, request.Version).ConfigureAwait(false);
        if (outcome.Kind == SecuritiesRepository.AddPriceResult.Ok)
        {
            SetVersionHeader(response, request.Version!.Value);
            await backfill.StartIfEarlierAsync(db, ledgerId, currentUser.UserId, before, cancellationToken)
                .ConfigureAwait(false);
        }
        return outcome.Kind switch
        {
            SecuritiesRepository.AddPriceResult.Ok =>
                Results.Created(
                    $"/api/ledgers/{ledgerId}/securities/{securityId}/prices/{outcome.PriceId}",
                    new { priceId = outcome.PriceId }),
            SecuritiesRepository.AddPriceResult.SecurityNotInLedger =>
                BusinessError.Problem(BusinessError.Codes.SecurityNotInLedger,
                    "Security does not belong to this ledger."),
            SecuritiesRepository.AddPriceResult.PriceRequired =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceRequired,
                    "Price must be a positive number."),
            SecuritiesRepository.AddPriceResult.PriceDateRequired =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceDateRequired,
                    "Price date is required."),
            SecuritiesRepository.AddPriceResult.HighLowInvalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceHighLowInvalid,
                    "High must be greater than or equal to Low."),
            SecuritiesRepository.AddPriceResult.CurrencyInvalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceCurrencyInvalid,
                    "Currency must be a 3-letter ISO code."),
            SecuritiesRepository.AddPriceResult.CurrencyRequired =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceCurrencyRequired,
                    "Give the price's currency: this security has no price yet, and the accounts holding it do not settle one."),
            _ => Results.Problem("Unknown add-price result.", statusCode: 500),
        };
    }

    private static async Task<IResult> PatchPriceAsync(
        Guid ledgerId,
        Guid securityId,
        Guid priceId,
        PatchSecurityPriceRequest request,
        HttpResponse response,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        Quotes.MarketSeries.MarketSeriesBackfill backfill,
        Db.AppDbContext db,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (EditVersionHeader.RequireBodyVersion(VersionedEntity.Securities, request.Version) is { } versionRequired)
            return versionRequired;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        // ADR-0114 D11: moving a price's date or currency can add a position pair or move
        // its start earlier. A delete only narrows what is needed, so it is no trigger.
        var before = await NeededFxPairs.StartsAsync(db, ledgerId, cancellationToken).ConfigureAwait(false);
        var outcome = await securities.PatchPriceAsync(
            ledgerId, securityId, priceId, request, cancellationToken, request.Version).ConfigureAwait(false);
        if (outcome == SecuritiesRepository.PatchPriceResult.Ok)
        {
            SetVersionHeader(response, request.Version!.Value);
            await backfill.StartIfEarlierAsync(db, ledgerId, currentUser.UserId, before, cancellationToken)
                .ConfigureAwait(false);
        }
        return outcome switch
        {
            SecuritiesRepository.PatchPriceResult.Ok => Results.NoContent(),
            SecuritiesRepository.PatchPriceResult.PriceNotInSecurity =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceNotInSecurity,
                    "Price does not belong to this security in this ledger."),
            SecuritiesRepository.PatchPriceResult.PriceRequired =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceRequired,
                    "Price must be a positive number."),
            SecuritiesRepository.PatchPriceResult.DateConflict =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceDateConflict,
                    "A price for this security on this date already exists."),
            SecuritiesRepository.PatchPriceResult.HighLowInvalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceHighLowInvalid,
                    "High must be greater than or equal to Low."),
            SecuritiesRepository.PatchPriceResult.CurrencyInvalid =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceCurrencyInvalid,
                    "Currency must be a 3-letter ISO code."),
            _ => Results.Problem("Unknown patch-price result.", statusCode: 500),
        };
    }

    private static async Task<IResult> DeletePriceAsync(
        Guid ledgerId,
        Guid securityId,
        Guid priceId,
        HttpRequest httpRequest,
        HttpResponse response,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        SecuritiesRepository securities,
        CancellationToken cancellationToken)
    {
        // If-Match carries the security's version as read (ADR-0126).
        var (version, versionRefusal) = EditVersionHeader.ReadRequired(httpRequest, VersionedEntity.Securities);
        if (versionRefusal is not null) return versionRefusal;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var outcome = await securities.DeletePriceAsync(
            ledgerId, securityId, priceId, cancellationToken, version).ConfigureAwait(false);
        if (outcome == SecuritiesRepository.DeletePriceResult.Ok) SetVersionHeader(response, version!.Value);
        return outcome switch
        {
            SecuritiesRepository.DeletePriceResult.Ok => Results.NoContent(),
            SecuritiesRepository.DeletePriceResult.NotInSecurity =>
                BusinessError.Problem(BusinessError.Codes.SecurityPriceNotInSecurity,
                    "Price does not belong to this security in this ledger."),
            _ => Results.Problem("Unknown delete-price result.", statusCode: 500),
        };
    }

    /// <summary>The security's version after a write the version it was sent allowed (ADR-0126):
    /// one more, since the write bumped once under the lock. Answered in <c>ETag</c> so the
    /// editor's next request of the chain (the components PUT after the PATCH, the next price)
    /// sends it.</summary>
    private static void SetVersionHeader(HttpResponse response, long sentVersion) =>
        response.Headers.ETag = $"\"{(sentVersion + 1).ToString(System.Globalization.CultureInfo.InvariantCulture)}\"";

    private static DateOnly? ParseCursor(string? cursor)
    {
        if (string.IsNullOrWhiteSpace(cursor)) return null;
        // Cursor is the prior page's last AsOf as a bare date (DateOnly "O" =
        // "yyyy-MM-dd"); ADR-0070 made price_date a calendar DATE.
        return DateOnly.TryParse(cursor,
            System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.None,
            out var parsed) ? parsed : null;
    }
}
