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
/// Endpoint group for investment-shape transaction lifecycle
/// (ADR-0029). Distinct from <see cref="TransactionsEndpoints"/>
/// (bank-shape) — each endpoint owns its shape; mixing them is
/// structurally wrong and rejected with a typed 422
/// (cross-topic protection).
/// </summary>
public static class InvestmentTransactionsEndpoints
{
    /// <summary>Max merge candidates returned for the editor's "Merge
    /// candidates" strip — same cap as the bank side.</summary>
    private const int MergeCandidatesLimit = 5;

    public static IEndpointRouteBuilder MapInvestmentTransactionsEndpoints(
        this IEndpointRouteBuilder routes)
    {
        var group = routes
            .MapGroup("/api/ledgers/{ledgerId:guid}/investment-transactions")
            .RequireAuthorization()
            .RequireLedgerAccess();

        group.MapPost("/", CreateAsync);
        group.MapPatch("/{headerId:guid}", PatchAsync);
        group.MapDelete("/{headerId:guid}", DeleteAsync);
        // A COMMAND, not a field edit. `{mergeFromHeaderId}` as the entire PATCH
        // body was using PATCH as a verb — it names an action rather than
        // describing a new state of the row. Mirrors the bank
        // /transactions/{id}/merge route exactly, including the inverted
        // direction.
        group.MapPost("/{headerId:guid}/merge", MergeAsync);
        // Accept-as-is, the investment twin of the bank route. Without it,
        // accepting an investment row means opening the editor and re-saving
        // every field through a wholesale PATCH; the bank register offers
        // Accept from the row menu.
        group.MapPost("/{headerId:guid}/approve", ApproveAsync);
        // The editor's "Merge candidates" strip (mirrors the bank
        // /transactions/{id}/merge-candidates route). Picking one folds the
        // edited row into it through the merge route above; the candidate
        // survives with its own fields.
        group.MapGet("/{headerId:guid}/merge-candidates", MergeCandidatesAsync);

        // The in-kind convert (ADR-0065 D4) is the MCP tool convert_in_kind_transfer; the app
        // never called a route for it, so none is mapped (ADR-0065 D4 amended).

        // FIFO lot preview for the editor's Sell / SellX popover.
        // Lives under /accounts/.../securities/.../lots — separate
        // route group from the main /investment-transactions URL.
        var lotsGroup = routes
            .MapGroup("/api/ledgers/{ledgerId:guid}/accounts/{accountId:guid}/securities/{securityId:guid}/lots")
            .RequireAuthorization()
            .RequireLedgerAccess();
        lotsGroup.MapGet("/", GetOpenLotsAsync);

        return routes;
    }

    /// <summary>
    /// <c>POST /api/ledgers/{ledgerId}/investment-transactions</c>.
    /// Validates the action × field matrix in ADR-0029, builds the
    /// multi-posting shape via <c>Coffer.Domain.Investment</c>'s
    /// builders, and inserts header + legs + holdings + lot in one
    /// Postgres transaction, and calls
    /// <c>recompute_holdings_cost_basis</c> inside it, after the save's
    /// statements.
    /// </summary>
    private static async Task<IResult> CreateAsync(
        Guid ledgerId,
        CreateInvestmentTransactionRequest request,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        InvestmentTransactionsRepository investmentTxns,
        ProviderSecurityMappingsRepository providerSecurityMappings,
        Quotes.MarketSeries.MarketSeriesBackfill backfill,
        Db.AppDbContext db,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        if (request.Tags is { } tags
            && TagValidation.ValidateTags(tags) is { } tagsRejection)
        {
            return tagsRejection;
        }

        // ADR-0114 D11: a trade dated before the ledger's earliest day or the brokerage's first
        // funding moves the net-worth pairs' or the benchmarks' start earlier; read before the
        // write that can move them.
        var before = await NeededFxPairs.StartsAsync(db, ledgerId, cancellationToken).ConfigureAwait(false);
        var result = await investmentTxns.CreateAsync(
            ledgerId, request, cancellationToken: cancellationToken).ConfigureAwait(false);

        if (result.Failure is { } failure) return MapFailureProblem(failure, result.Detail);
        if (result.Refusal is { } refusal) return AnnotationProblem.Of(refusal);
        await backfill.StartIfEarlierAsync(db, ledgerId, currentUser.UserId, before, cancellationToken)
            .ConfigureAwait(false);

        // ADR-0031 Phase 3d.1: if the request carried a provider hint
        // alongside the resolved SecurityId, persist the mapping so
        // future syncs of the same ticker auto-resolve. Side-effect
        // only — no validation impact on the create result.
        if (request.ProviderSecurityHint is { } hint
            && request.SecurityId is { } sid)
        {
            await providerSecurityMappings.UpsertAsync(
                ledgerId, hint.ProviderKey, hint.ProviderSecurityId,
                sid, currentUser.UserId, cancellationToken)
                .ConfigureAwait(false);
        }

        return Results.Created(
            $"/api/ledgers/{ledgerId}/investment-transactions/{result.HeaderId}",
            new CreateInvestmentTransactionResponse(result.HeaderId));
    }

    /// <summary>
    /// <c>PATCH /api/ledgers/{ledgerId}/investment-transactions/{headerId}</c>.
    /// Full postings-reshape per ADR-0025: the supplied body IS the
    /// new state of the world (no field-by-field merge with the
    /// existing row). Same validation as POST against ADR-0029's
    /// action × field matrix.
    /// </summary>
    private static async Task<IResult> PatchAsync(
        Guid ledgerId,
        Guid headerId,
        Guid? account_id,
        PatchInvestmentTransactionRequest request,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        InvestmentTransactionsRepository investmentTxns,
        RegisterRepository register,
        ProviderSecurityMappingsRepository providerSecurityMappings,
        Quotes.MarketSeries.MarketSeriesBackfill backfill,
        Db.AppDbContext db,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // ADR-0125: the SPA always sends the version it read, so the route requires it.
        if (EditVersionHeader.RequireBodyVersion(request.Version) is { } versionRequired) return versionRequired;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        if (request.Tags is { } tags
            && TagValidation.ValidateTags(tags) is { } tagsRejection)
        {
            return tagsRejection;
        }

        // ADR-0114 D11: the body is the row's new state, its date included, so read the
        // starts before the write that can move them.
        var before = await NeededFxPairs.StartsAsync(db, ledgerId, cancellationToken).ConfigureAwait(false);
        // ADR-0125: a user-visible write; the version the body names is checked under the lock.
        var result = await investmentTxns.PatchAsync(
            ledgerId, headerId, request, cancellationToken, EditStamp.User(request.Version)).ConfigureAwait(false);

        if (result.PatchFail is { } pf)
        {
            var (code, message) = MapPatchFailure(pf);
            return BusinessError.Problem(code, message);
        }
        if (result.Refusal is { } refusal) return AnnotationProblem.Of(refusal);

        // ADR-0031 Phase 3d.1: same provider-mapping upsert as on POST.
        // Recorded after a successful PATCH so a failed reshape (422)
        // doesn't pollute the mapping table with a half-resolution.
        if (request.ProviderSecurityHint is { } hint
            && request.SecurityId is { } sid)
        {
            await providerSecurityMappings.UpsertAsync(
                ledgerId, hint.ProviderKey, hint.ProviderSecurityId,
                sid, currentUser.UserId, cancellationToken)
                .ConfigureAwait(false);
        }
        if (result.CreateFail is { } cf) return MapFailureProblem(cf, result.Detail);
        await backfill.StartIfEarlierAsync(db, ledgerId, currentUser.UserId, before, cancellationToken)
            .ConfigureAwait(false);

        // PATCH succeeded. When the caller supplies an account_id
        // query param (the brokerage register the user is editing
        // in), return every freshly-resolved entry the header has
        // there (SavedEntriesResponse) so the SPA can replace them in
        // the window —
        // preserving scroll position + chronological row order vs.
        // a window refresh. Without the query param, default to
        // 204 No Content (the existing contract).
        // A PATCH never merges: MergeFromHeaderId is [JsonIgnore], and a
        // merge goes through POST /{headerId}/merge, which answers the
        // survivor's entries itself. The edited row is the one to resolve.
        return await TransactionsEndpoints.SavedEntriesAsync(register, headerId, account_id, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// <c>GET /api/ledgers/{ledgerId}/investment-transactions/{headerId}/merge-candidates</c>.
    /// Settled investment rows the edited (fresh, needs_review) row could fold
    /// into — same brokerage + security, matching principal (or quantity),
    /// within ±7 effective days. Probe-safe: an unknown / non-eligible headerId
    /// returns an empty list, not 404.
    /// </summary>
    private static async Task<IResult> MergeCandidatesAsync(
        Guid ledgerId,
        Guid headerId,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        InvestmentTransactionsRepository investmentTxns,
        RegisterRepository register,
        CancellationToken cancellationToken)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var candidates = await investmentTxns.GetMergeCandidatesAsync(
            ledgerId, headerId, MergeCandidatesLimit, register, cancellationToken).ConfigureAwait(false);
        return Results.Ok(candidates);
    }

    /// <summary>
    /// <c>DELETE /api/ledgers/{ledgerId}/investment-transactions/{headerId}</c>.
    /// Hard-deletes manual rows; soft-hides rows with an
    /// <c>external_id</c> (load-bearing for the queued SimpleFIN
    /// brokerage feed — see ADR-0029). Triggers recompute after
    /// the row state change.
    /// </summary>
    /// <summary>
    /// <c>POST /api/ledgers/{ledgerId}/investment-transactions/{headerId}/merge</c>
    /// — fold this row into the one named in the body.
    /// </summary>
    /// <remarks>
    /// <para>Direction is INVERTED, and worth restating wherever a merge can be
    /// started: the URL's <paramref name="headerId"/> is the LOSER, and
    /// <c>fromHeaderId</c> is the surviving WINNER — the canonical row the user
    /// picked in the candidates panel, which keeps its identity, its lots and
    /// any losers it already absorbed.</para>
    ///
    /// <para>Clearing <c>needs_review</c> on the loser is the repository's job,
    /// not this route's. A folded-away row is resolved by definition, and an
    /// invariant that depends on a caller remembering to pair two fields is not
    /// an invariant — a caller that forgets leaves the loser queued and the
    /// sidebar's review dot lit.</para>
    /// </remarks>
    /// <summary>
    /// <c>POST /api/ledgers/{ledgerId}/investment-transactions/{headerId}/approve</c>
    /// — accept an imported investment row as-is, changing no field.
    /// </summary>
    /// <remarks>
    /// Idempotent. Goes through the repository's own approve path rather than a
    /// wholesale PATCH: a PATCH IS the new state of the row, so accepting via
    /// one means re-sending every field, and any field the caller reconstructs
    /// imperfectly is silently written back. Accepting should change nothing.
    /// </remarks>
    private static async Task<IResult> ApproveAsync(
        Guid ledgerId,
        Guid headerId,
        Guid? account_id,
        HttpRequest httpRequest,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        InvestmentTransactionsRepository investmentTxns,
        RegisterRepository register,
        CancellationToken cancellationToken)
    {
        // ADR-0125: the version the client read, in If-Match, which the route requires.
        var (version, versionRefusal) = EditVersionHeader.ReadRequired(httpRequest);
        if (versionRefusal is not null) return versionRefusal;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var outcome = await investmentTxns.ApproveAsync(ledgerId, headerId, cancellationToken, EditStamp.User(version))
            .ConfigureAwait(false);
        if (outcome == InvestmentTransactionsRepository.ApproveOutcome.HeaderNotFound)
            return BusinessError.Problem(BusinessError.Codes.TransactionNotInLedger,
                "Transaction does not belong to this ledger.");

        return await TransactionsEndpoints.SavedEntriesAsync(register, headerId, account_id, cancellationToken)
            .ConfigureAwait(false);
    }

    private static async Task<IResult> MergeAsync(
        Guid ledgerId,
        Guid headerId,
        MergeTransactionRequest request,
        Guid? account_id,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        InvestmentTransactionsRepository investmentTxns,
        RegisterRepository register,
        Quotes.MarketSeries.MarketSeriesBackfill backfill,
        Db.AppDbContext db,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // ADR-0125: both rows' versions, which the route requires.
        if (EditVersionHeader.RequireBodyVersion(request.Version) is { } versionRequired) return versionRequired;
        if (EditVersionHeader.RequireBodyVersion(request.FromVersion, "fromVersion") is { } fromRequired) return fromRequired;

        if (request.FromHeaderId == Guid.Empty)
            return BusinessError.Problem(BusinessError.Codes.TransactionAccountRequired,
                "fromHeaderId is required.");

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        // ADR-0114 D11: the survivor takes the folded row's date, which can move the
        // benchmarks' start, or a pair's, earlier though the earliest day holds.
        var before = await NeededFxPairs.StartsAsync(db, ledgerId, cancellationToken).ConfigureAwait(false);
        var result = await investmentTxns.PatchAsync(
            ledgerId, headerId,
            new PatchInvestmentTransactionRequest { MergeFromHeaderId = request.FromHeaderId },
            cancellationToken, EditStamp.Merge(request.Version, request.FromVersion)).ConfigureAwait(false);

        if (result.PatchFail is { } pf)
        {
            var (code, message) = MapPatchFailure(pf);
            return BusinessError.Problem(code, message);
        }
        if (result.CreateFail is { } cf) return MapFailureProblem(cf, result.Detail);
        await backfill.StartIfEarlierAsync(db, ledgerId, currentUser.UserId, before, cancellationToken)
            .ConfigureAwait(false);

        // The SURVIVOR is what the caller needs back: the row named in the URL
        // is now a tombstone and has left the register.
        return await TransactionsEndpoints.SavedEntriesAsync(register, request.FromHeaderId, account_id, cancellationToken)
            .ConfigureAwait(false);
    }

    private static async Task<IResult> DeleteAsync(
        Guid ledgerId,
        Guid headerId,
        HttpRequest httpRequest,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        InvestmentTransactionsRepository investmentTxns,
        CancellationToken cancellationToken)
    {
        // ADR-0125: the version the client read, in If-Match, which the route requires.
        var (version, versionRefusal) = EditVersionHeader.ReadRequired(httpRequest);
        if (versionRefusal is not null) return versionRefusal;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var outcome = await investmentTxns.DeleteAsync(
            ledgerId, headerId, cancellationToken, EditStamp.User(version)).ConfigureAwait(false);

        return outcome switch
        {
            InvestmentTransactionsRepository.DeleteOutcome.HeaderNotFound =>
                BusinessError.Problem(BusinessError.Codes.TransactionNotInLedger,
                    "Header not found in this ledger."),
            InvestmentTransactionsRepository.DeleteOutcome.HeaderNotInvestment =>
                BusinessError.Problem(BusinessError.Codes.InvestmentTxnHeaderNotInvestment,
                    "Use /transactions to delete bank-shape headers; this endpoint is investment-only."),
            InvestmentTransactionsRepository.DeleteOutcome.HardDeleted =>
                Results.Ok(new DeleteTransactionResponse("hard-deleted")),
            InvestmentTransactionsRepository.DeleteOutcome.SoftHidden =>
                Results.Ok(new DeleteTransactionResponse("soft-hidden")),
            _ => Results.StatusCode(500),
        };
    }

    private static (string Code, string Message) MapPatchFailure(
        InvestmentTransactionsRepository.PatchFailure failure) => failure switch
    {
        InvestmentTransactionsRepository.PatchFailure.HeaderNotFound =>
            (BusinessError.Codes.TransactionNotInLedger,
             "Header not found in this ledger."),
        InvestmentTransactionsRepository.PatchFailure.HeaderNotInvestment =>
            (BusinessError.Codes.InvestmentTxnHeaderNotInvestment,
             "Use /transactions to edit bank-shape headers; this endpoint is investment-only."),
        InvestmentTransactionsRepository.PatchFailure.MergeSourceInvalid =>
            (BusinessError.Codes.MergeSourceInvalid,
             "The row you're merging is no longer a fresh review row, or the chosen match isn't a settled, visible transaction."),
        InvestmentTransactionsRepository.PatchFailure.InKindTransferShape =>
            (BusinessError.Codes.InKindTransferShapeLocked,
             "This transfer came from an in-kind conversion: change its memo or tags here, or delete it to undo the conversion and convert again."),
        _ => (BusinessError.Codes.TransactionNotInLedger, "Patch failed."),
    };

    /// <summary>
    /// <c>GET /api/ledgers/{ledgerId}/accounts/{accountId}/securities/{securityId}/lots</c>.
    /// Returns open lots ordered ascending by <c>acquired_at</c> —
    /// the order FIFO consumption walks. Used by the editor's Sell /
    /// SellX / Transfer shares preview popover (ADR-0029).
    /// </summary>
    /// <remarks>
    /// <paramref name="accountId"/> is the user-visible brokerage's
    /// id; the repository resolves the Holdings sibling internally
    /// via the brokerage's <c>holdings_account_id</c>.
    ///
    /// <c>?as_of=</c> asks for the position at that instant instead of today's,
    /// and <c>&amp;exclude_header_id=</c> leaves the transaction being edited
    /// out of it (migration 256). Together they answer the preview's real
    /// question: what was available to THIS sale, when it happened.
    ///
    /// <c>&amp;transfer=true</c> says the draft is a transfer of shares: the lots are
    /// the planner's, held where the transfer stands, <c>exclude_header_id</c> being
    /// the transfer's own place (migration 309), and <c>mayDiffer</c> is set for a new
    /// one whose place among other transfers at its instant is not known until it is
    /// saved (ADR-0119). Without it the draft is a sale: the lots held where its leg of
    /// shares stands among the sales at its instant, before every transfer there
    /// (migration 312), and <c>mayDiffer</c> is set for one whose save writes a new leg
    /// when another sale is there.
    ///
    /// <c>&amp;detail=true</c> asks for the reply as <see cref="OpenLotsDto"/>, the
    /// lots with <c>mayDiffer</c>. Without it the reply is the plain array of lots it
    /// was before <c>mayDiffer</c> existed, so an app left open across an upgrade keeps
    /// reading it (ADR-0119 D14).
    /// </remarks>
    private static async Task<IResult> GetOpenLotsAsync(
        Guid ledgerId,
        Guid accountId,
        Guid securityId,
        DateTime? as_of,
        Guid? exclude_header_id,
        bool? transfer,
        bool? detail,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        InvestmentTransactionsRepository investmentTxns,
        CancellationToken cancellationToken)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var result = await investmentTxns
            .GetOpenLotsAsync(ledgerId, accountId, securityId, as_of, exclude_header_id,
                transfer ?? false, cancellationToken)
            .ConfigureAwait(false);

        if (result.Failure is { } failure)
        {
            var (code, message) = MapLotsFailure(failure);
            return BusinessError.Problem(code, message);
        }

        // The reply's shape changes only behind an opt-in (ADR-0119 D14): a tab still
        // running an app from before mayDiffer reads the plain array it always read.
        return detail == true
            ? Results.Ok(new OpenLotsDto(result.Lots, result.MayDiffer))
            : Results.Ok(result.Lots);
    }

    private static (string Code, string Message) MapLotsFailure(
        InvestmentTransactionsRepository.LotsLookupFailure failure) => failure switch
    {
        InvestmentTransactionsRepository.LotsLookupFailure.AccountNotInLedger =>
            (BusinessError.Codes.AccountNotInLedger,
             "Account does not belong to this ledger."),
        InvestmentTransactionsRepository.LotsLookupFailure.AccountNotInvestment =>
            (BusinessError.Codes.InvestmentTxnAccountNotInvestment,
             "Lots are only available on investment accounts."),
        InvestmentTransactionsRepository.LotsLookupFailure.AccountMissingHoldingsSibling =>
            (BusinessError.Codes.AccountMissingHoldingsSibling,
             "Investment account is missing its Holdings sibling."),
        InvestmentTransactionsRepository.LotsLookupFailure.SecurityNotInLedger =>
            (BusinessError.Codes.InvestmentTxnSecurityNotInLedger,
             "Security does not belong to this ledger."),
        _ => (BusinessError.Codes.AccountNotInLedger, "Lookup failed."),
    };

    /// <summary>
    /// Map a repository <c>CreateFailure</c> to its stable 422
    /// code + a human-readable message. Centralized so every
    /// failure path uses the same code vocabulary — shared with the
    /// reminders investment-template endpoint (ADR-0047), which reuses
    /// the same validation core (<c>InvestmentTransactionsRepository
    /// .BuildTemplateLegsAsync</c>).
    /// </summary>
    internal static (string Code, string Message) MapFailure(
        InvestmentTransactionsRepository.CreateFailure failure) => failure switch
    {
        InvestmentTransactionsRepository.CreateFailure.ActionInvalid =>
            (BusinessError.Codes.InvestmentTxnActionInvalid,
             "action must be a catalog value (ADR-0027 + transfer_shares per ADR-0065)."),
        InvestmentTransactionsRepository.CreateFailure.AccountNotInLedger =>
            (BusinessError.Codes.AccountNotInLedger,
             "Account does not belong to this ledger."),
        InvestmentTransactionsRepository.CreateFailure.AccountNotInvestment =>
            (BusinessError.Codes.InvestmentTxnAccountNotInvestment,
             "brokerageAccountId must reference an account of type 'investment'."),
        InvestmentTransactionsRepository.CreateFailure.AccountMissingHoldingsSibling =>
            (BusinessError.Codes.AccountMissingHoldingsSibling,
             "Investment account is missing its Holdings sibling."),
        InvestmentTransactionsRepository.CreateFailure.SecurityRequired =>
            (BusinessError.Codes.InvestmentTxnSecurityRequired,
             "securityId is required for this action."),
        InvestmentTransactionsRepository.CreateFailure.SecurityNotInLedger =>
            (BusinessError.Codes.InvestmentTxnSecurityNotInLedger,
             "Security does not belong to this ledger."),
        InvestmentTransactionsRepository.CreateFailure.SharesRequired =>
            (BusinessError.Codes.InvestmentTxnSharesRequired,
             "shares is required for buy / buyx / sell / sellx / dividend_reinvest."),
        InvestmentTransactionsRepository.CreateFailure.SharesNonZero =>
            (BusinessError.Codes.InvestmentTxnSharesNonZero,
             "shares must be non-zero."),
        InvestmentTransactionsRepository.CreateFailure.PriceRequired =>
            (BusinessError.Codes.InvestmentTxnPriceRequired,
             "price is required for buy / buyx / sell / sellx / dividend_reinvest."),
        InvestmentTransactionsRepository.CreateFailure.PricePositive =>
            (BusinessError.Codes.InvestmentTxnPricePositive,
             "price must be positive."),
        InvestmentTransactionsRepository.CreateFailure.AmountRequired =>
            (BusinessError.Codes.InvestmentTxnAmountRequired,
             "amount is required for dividend_cash / transfer / misc."),
        InvestmentTransactionsRepository.CreateFailure.CategoryRequired =>
            (BusinessError.Codes.InvestmentTxnCategoryRequired,
             "categoryAccountId is required for dividend_cash / dividend_reinvest / divx / misc."),
        InvestmentTransactionsRepository.CreateFailure.CategoryNotInLedger =>
            (BusinessError.Codes.AccountNotInLedger,
             "categoryAccountId does not belong to this ledger."),
        InvestmentTransactionsRepository.CreateFailure.TransferRequired =>
            (BusinessError.Codes.InvestmentTxnTransferRequired,
             "transferAccountId is required for buyx / sellx / divx / transfer."),
        InvestmentTransactionsRepository.CreateFailure.TransferNotInLedger =>
            (BusinessError.Codes.AccountNotInLedger,
             "transferAccountId does not belong to this ledger."),
        InvestmentTransactionsRepository.CreateFailure.FeeAmountRequired =>
            (BusinessError.Codes.InvestmentTxnFeeAmountRequired,
             "feeAmount is required when feeAccountId is set."),
        InvestmentTransactionsRepository.CreateFailure.FeeAmountPositive =>
            (BusinessError.Codes.InvestmentTxnFeeAmountPositive,
             "feeAmount must be positive."),
        InvestmentTransactionsRepository.CreateFailure.FeeWithoutAccount =>
            (BusinessError.Codes.InvestmentTxnFeeWithoutAccount,
             "feeAmount cannot be set without feeAccountId, and fees are not allowed on the transfer action."),
        InvestmentTransactionsRepository.CreateFailure.FeeAccountNotInLedger =>
            (BusinessError.Codes.AccountNotInLedger,
             "feeAccountId does not belong to this ledger."),
        // Inactive-account gate (per role).
        InvestmentTransactionsRepository.CreateFailure.BrokerageInactive =>
            (BusinessError.Codes.InvestmentTxnBrokerageInactive,
             "brokerageAccountId is inactive; reactivate the brokerage before posting new transactions to it."),
        InvestmentTransactionsRepository.CreateFailure.CategoryInactive =>
            (BusinessError.Codes.InvestmentTxnCategoryInactive,
             "categoryAccountId is inactive; reactivate the category before assigning it."),
        InvestmentTransactionsRepository.CreateFailure.TransferInactive =>
            (BusinessError.Codes.InvestmentTxnTransferInactive,
             "transferAccountId is inactive; reactivate the destination account before transferring to it."),
        InvestmentTransactionsRepository.CreateFailure.FeeAccountInactive =>
            (BusinessError.Codes.InvestmentTxnFeeAccountInactive,
             "feeAccountId is inactive; reactivate the fee category before assigning it."),
        // transfer_shares (in-kind, ADR-0065).
        InvestmentTransactionsRepository.CreateFailure.TransferSharesQtyPositive =>
            (BusinessError.Codes.InvestmentTxnTransferSharesQtyPositive,
             "shares must be a positive quantity to move for transfer_shares."),
        InvestmentTransactionsRepository.CreateFailure.TransferSharesToSelf =>
            (BusinessError.Codes.InvestmentTxnTransferSharesToSelf,
             "transferAccountId must be a different account than the source brokerage."),
        InvestmentTransactionsRepository.CreateFailure.TransferSharesDestNotInvestment =>
            (BusinessError.Codes.InvestmentTxnTransferSharesDestNotInvestment,
             "transferAccountId must reference an account of type 'investment' for transfer_shares."),
        InvestmentTransactionsRepository.CreateFailure.TransferSharesDestMissingHoldingsSibling =>
            (BusinessError.Codes.InvestmentTxnTransferSharesDestMissingHoldingsSibling,
             "The destination investment account is missing its Holdings sibling."),
        InvestmentTransactionsRepository.CreateFailure.TransferSharesInsufficientShares =>
            (BusinessError.Codes.InvestmentTxnTransferSharesInsufficient,
             "The source account does not hold that many shares to transfer."),
        // Worded for every way to reach it, not only an oversized sale: a BUY
        // edited down, or a sale moved earlier, leaves a LATER sale short too.
        InvestmentTransactionsRepository.CreateFailure.InsufficientShares =>
            (BusinessError.Codes.InvestmentTxnInsufficientShares,
             "This change would leave a later sale or transfer out with more shares than the "
             + "account holds. Fix that later row first, or correct the earlier buys (a buy that "
             + "is too small, or a missing one), then save this one."),
        // A transfer between currencies records both amounts (ADR-0114 D13, ADR-0029).
        InvestmentTransactionsRepository.CreateFailure.TransferAmountRequired =>
            (BusinessError.Codes.InvestmentTxnTransferAmountRequired,
             "transferAccountId is in another currency than the brokerage: send transferAmount, "
             + "the amount in that account's currency."),
        InvestmentTransactionsRepository.CreateFailure.TransferAmountsNonzero =>
            (BusinessError.Codes.InvestmentTxnTransferAmountsNonzero,
             "Money that leaves one account arrives in the other, so neither the brokerage's "
             + "amount nor transferAmount can be zero."),
        InvestmentTransactionsRepository.CreateFailure.TransferAmountsSign =>
            (BusinessError.Codes.InvestmentTxnTransferAmountsSign,
             "What leaves one account arrives in the other, so transferAmount has the opposite "
             + "sign to the brokerage's side of the transfer."),
        // Without its FailureDetail (MapFailureProblem names the currency and field).
        InvestmentTransactionsRepository.CreateFailure.AmountPlacesExceedCurrency =>
            (BusinessError.Codes.AmountPlacesExceedCurrency,
             "An amount carries more decimal places than the brokerage's currency allows."),
        InvestmentTransactionsRepository.CreateFailure.RateUnavailable =>
            (BusinessError.Codes.RateUnavailable,
             "A lot being moved has no exchange rate for the day it was acquired, so its cost "
             + "cannot be converted. Nothing was moved."),
        // Without its FailureDetail (MapFailureProblem names the security and its places).
        InvestmentTransactionsRepository.CreateFailure.SharesPlacesExceedSecurity =>
            (BusinessError.Codes.InvestmentTxnSharesPlacesExceedSecurity,
             "The share count carries more decimal places than the security allows."),
        _ => (BusinessError.Codes.InvestmentTxnActionInvalid,
              "Invalid investment transaction request."),
    };

    /// <summary>
    /// The 422 for a repository <c>CreateFailure</c>, carrying what the refusal names
    /// beyond its code when <paramref name="detail"/> gives it: the currency, its places
    /// and the request field of <c>amount-places-exceed-currency</c> (ADR-0114 D15,
    /// <see cref="MoneyPlaces.Refusal"/>), and the <c>rateUnavailable</c> list of a share
    /// move between currencies (ADR-0114 D13). Every other failure, or one with no
    /// detail, is <see cref="MapFailure"/>'s code and message. Shared with every caller
    /// of the investment validation core, as <see cref="MapFailure"/> is.
    /// </summary>
    internal static IResult MapFailureProblem(
        InvestmentTransactionsRepository.CreateFailure failure,
        InvestmentTransactionsRepository.FailureDetail? detail = null)
    {
        switch (failure)
        {
            case InvestmentTransactionsRepository.CreateFailure.AmountPlacesExceedCurrency
                when detail is { CurrencyCode: { } currency, Field: { } field }:
                return MoneyPlaces.Refusal(currency, field);
            case InvestmentTransactionsRepository.CreateFailure.SharesPlacesExceedSecurity
                when detail is { SecurityId: { } securityId, SecurityName: { } securityName, ShareDecimals: { } places }:
                return BusinessError.Problem(
                    BusinessError.Codes.InvestmentTxnSharesPlacesExceedSecurity,
                    $"{securityName} allows {places} decimal {(places == 1 ? "place" : "places")} in shares. "
                    + "Change it on the security's page.",
                    title: null,
                    extra: new Dictionary<string, object?>
                    {
                        ["field"] = "shares",
                        ["securityId"] = securityId,
                        ["securityName"] = securityName,
                        ["shareDecimals"] = places,
                    });
            case InvestmentTransactionsRepository.CreateFailure.RateUnavailable
                when detail is { MissingRates: { Count: > 0 } missing }:
                return BusinessError.Problem(
                    BusinessError.Codes.RateUnavailable,
                    "Each moved lot's cost converts at the exchange rate for the day it was acquired, "
                    + "and these rates are missing: "
                    + string.Join("; ", missing.Select(m =>
                        $"{m.FromCurrency} to {m.ToCurrency} for {m.Date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)}"))
                    + ". Nothing was moved.",
                    title: null,
                    extra: new Dictionary<string, object?> { ["rateUnavailable"] = missing });
            default:
                var (code, message) = MapFailure(failure);
                return BusinessError.Problem(code, message);
        }
    }
}
