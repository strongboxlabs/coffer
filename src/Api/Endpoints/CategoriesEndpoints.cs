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
/// Per-ledger category-management endpoints (Slice A) — the REST surface for the
/// manage-categories UI, over the ADR-0068 repository methods the MCP tools also
/// use. Same auth contract as <see cref="AccountsEndpoints"/>:
/// authenticated user + a grant on the ledger; RLS enforces the same predicate
/// at the data layer. Categories are accounts (<c>account_type='category'</c>);
/// create / rename / activate reuse the accounts endpoints, so this file only
/// carries the hierarchy-management operations (list-with-usage, reparent, merge,
/// delete).
/// </summary>
public static class CategoriesEndpoints
{
    public static IEndpointRouteBuilder MapCategoriesEndpoints(this IEndpointRouteBuilder routes)
    {
        var group = routes.MapGroup("/api/ledgers/{ledgerId:guid}/categories")
                          .RequireAuthorization()
                          .RequireLedgerAccess();

        group.MapGet("/", ListAsync);
        group.MapPatch("/{categoryId:guid}/parent", ReparentAsync);
        group.MapPost("/{categoryId:guid}/merge", MergeAsync);
        group.MapDelete("/{categoryId:guid}", DeleteAsync);
        return routes;
    }

    /// <summary>
    /// <c>GET /api/ledgers/{ledgerId}/categories</c> — the management tree source:
    /// every category with its hierarchy pointer + usage counts (txn legs + child
    /// categories), and the ledger's display currency its figures are formatted in
    /// (<see cref="CategoryListDto"/>). <c>?includeInactive=true</c> includes
    /// deactivated categories.
    /// </summary>
    private static async Task<IResult> ListAsync(
        Guid ledgerId,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        AccountsRepository accounts,
        AppDbContext db,
        CancellationToken cancellationToken,
        bool? includeInactive = null)
    {
        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var rows = await accounts.ListCategoriesWithUsageAsync(
            ledgerId, includeInactive ?? false, cancellationToken).ConfigureAwait(false);
        var currencyCode = await DisplayCurrency.ForLedgerAsync(db, ledgerId, cancellationToken).ConfigureAwait(false);
        return Results.Ok(new CategoryListDto(rows, currencyCode));
    }

    /// <summary>
    /// <c>PATCH /api/ledgers/{ledgerId}/categories/{categoryId}/parent</c> — move a
    /// category under a new parent (<c>parentId: null</c> = top level). The parent
    /// must be a category of the same ledger; cycles are rejected. A no-op move
    /// (already under that parent) is treated as success.
    /// </summary>
    private static async Task<IResult> ReparentAsync(
        Guid ledgerId,
        Guid categoryId,
        ReparentCategoryRequest request,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        AccountsRepository accounts,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // ADR-0126: the SPA always sends the version it read, so the route requires it.
        if (EditVersionHeader.RequireBodyVersion(VersionedEntity.Categories, request.Version) is { } versionRequired)
            return versionRequired;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var result = await accounts.ReparentCategoryAsync(
            ledgerId, categoryId, request.ParentId, dryRun: false, cancellationToken,
            EditStamp.User(request.Version))
            .ConfigureAwait(false);
        return result switch
        {
            AccountsRepository.ReparentCategoryResult.Ok => Results.NoContent(),
            AccountsRepository.ReparentCategoryResult.SameParent => Results.NoContent(),
            AccountsRepository.ReparentCategoryResult.NotInLedger =>
                BusinessError.Problem(BusinessError.Codes.AccountNotInLedger,
                    "Category does not belong to this ledger."),
            AccountsRepository.ReparentCategoryResult.NotCategory =>
                BusinessError.Problem(BusinessError.Codes.AccountNotACategory,
                    "Only categories can be reparented."),
            AccountsRepository.ReparentCategoryResult.IsSystem =>
                BusinessError.Problem(BusinessError.Codes.AccountIsSystem,
                    "System categories cannot be moved."),
            AccountsRepository.ReparentCategoryResult.ParentNotCategory =>
                BusinessError.Problem(BusinessError.Codes.AccountParentInvalid,
                    "The new parent must be a category in this ledger."),
            AccountsRepository.ReparentCategoryResult.WouldCycle =>
                BusinessError.Problem(BusinessError.Codes.CategoryCycle,
                    "That move would make a category its own ancestor."),
            AccountsRepository.ReparentCategoryResult.BudgetTargetConflict =>
                BusinessError.Problem(BusinessError.Codes.BudgetTargetAncestorConflict,
                    "That move would put a budget target underneath another one for the same "
                    + "month. A target covers everything beneath it, so only one level of a "
                    + "branch can carry one. Clear whichever target you no longer need, then "
                    + "move the category."),
            _ => Results.Problem("Unknown reparent-category result.", statusCode: 500),
        };
    }

    /// <summary>
    /// <c>POST /api/ledgers/{ledgerId}/categories/{categoryId}/merge</c> — merge this
    /// (source) category into <c>targetId</c>: repoint every leg (committed +
    /// reminder templates), reparent the source's children to the target, and
    /// deactivate the source (the row is kept; reactivating it brings back an empty
    /// category, and nothing moves back). <c>dryRun</c> returns the counts that
    /// would move without writing.
    /// <para>The kinds MAY differ (ADR-0017). A cross-kind merge is now the only
    /// way to reclassify a category, because the kind of an existing one is
    /// immutable — flipping it in place would move every posting between the
    /// spending and income totals silently, where this states the counts and
    /// deactivates rather than destroys.</para>
    /// <para>The destination must not sit beneath the source (<c>category-cycle</c>), and the
    /// response says how many budget targets moved and how many were dropped (ADR-0099,
    /// ADR-0111 D8; both zero on a dry run).</para>
    /// </summary>
    private static async Task<IResult> MergeAsync(
        Guid ledgerId,
        Guid categoryId,
        MergeCategoryRequest request,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        AccountsRepository accounts,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);

        // ADR-0126: the folded category's version, which the route requires.
        if (EditVersionHeader.RequireBodyVersion(VersionedEntity.Categories, request.Version) is { } versionRequired)
            return versionRequired;
        if (request.TargetId == Guid.Empty)
            return BusinessError.Problem(BusinessError.Codes.AccountNotInLedger,
                "A target category is required.");

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var outcome = await accounts.MergeCategoryAsync(
            ledgerId, categoryId, request.TargetId, request.DryRun, cancellationToken,
            EditStamp.User(request.Version))
            .ConfigureAwait(false);
        return outcome.Result switch
        {
            AccountsRepository.MergeCategoryResult.Ok =>
                Results.Ok(new MergeCategoryResponse(
                    outcome.TransactionsMoved, outcome.ChildrenReparented, request.DryRun,
                    outcome.BudgetTargetsMoved, outcome.BudgetTargetsDropped, outcome.SavedReportsRepointed)),
            AccountsRepository.MergeCategoryResult.SourceNotInLedger =>
                BusinessError.Problem(BusinessError.Codes.AccountNotInLedger,
                    "Source category does not belong to this ledger."),
            AccountsRepository.MergeCategoryResult.TargetNotInLedger =>
                BusinessError.Problem(BusinessError.Codes.AccountNotInLedger,
                    "Target category does not belong to this ledger."),
            AccountsRepository.MergeCategoryResult.NotCategory =>
                BusinessError.Problem(BusinessError.Codes.AccountNotACategory,
                    "Both source and target must be categories."),
            // Unreachable since ADR-0017 opened cross-kind merges; the arm is kept
            // so the switch stays exhaustive over the enum, whose member is itself
            // retained for clients that still branch on it.
            AccountsRepository.MergeCategoryResult.KindMismatch =>
                BusinessError.Problem(BusinessError.Codes.CategoryKindMismatch,
                    "Categories of different kinds can no longer be refused here; if you are "
                    + "seeing this, the server and this message disagree — please report it."),
            AccountsRepository.MergeCategoryResult.SameCategory =>
                BusinessError.Problem(BusinessError.Codes.CategoryMergeSelf,
                    "A category cannot be merged into itself."),
            AccountsRepository.MergeCategoryResult.SourceIsSystem =>
                BusinessError.Problem(BusinessError.Codes.AccountIsSystem,
                    "System categories cannot be merged away."),
            AccountsRepository.MergeCategoryResult.TargetIsDescendant =>
                BusinessError.Problem(BusinessError.Codes.CategoryCycle,
                    "A category cannot be merged into one of its own sub-categories: its "
                    + "sub-categories would end up beneath themselves."),
            AccountsRepository.MergeCategoryResult.RateUnavailable when outcome.MissingRate is { } missing =>
                BusinessError.Problem(BusinessError.Codes.RateUnavailable,
                    $"The two categories both have a budget target for {missing.Date:yyyy-MM}, in "
                    + $"{missing.FromCurrency} and {missing.ToCurrency}, and there is no "
                    + $"{missing.FromCurrency} to {missing.ToCurrency} exchange rate for "
                    + $"{missing.Date:yyyy-MM-dd} to add them with. Nothing was merged.",
                    title: null,
                    extra: new Dictionary<string, object?> { ["rateUnavailable"] = missing }),
            _ => Results.Problem("Unknown merge-category result.", statusCode: 500),
        };
    }

    /// <summary>
    /// <c>DELETE /api/ledgers/{ledgerId}/categories/{categoryId}</c> — hard-delete a
    /// category, allowed only when it has zero referencing legs and zero children
    /// and is not system-managed; otherwise <c>category-in-use</c> (merge it first).
    /// </summary>
    private static async Task<IResult> DeleteAsync(
        Guid ledgerId,
        Guid categoryId,
        HttpRequest httpRequest,
        ICurrentUserAccessor currentUser,
        LedgersRepository ledgers,
        AccountsRepository accounts,
        CancellationToken cancellationToken)
    {
        // ADR-0126: the version the client read, in If-Match, which the route requires.
        var (version, versionRefusal) = EditVersionHeader.ReadRequired(httpRequest, VersionedEntity.Categories);
        if (versionRefusal is not null) return versionRefusal;

        var visible = await ledgers.GetVisibleByIdAsync(
            currentUser.UserId, ledgerId, cancellationToken).ConfigureAwait(false);
        if (visible is null)
            return BusinessError.Problem(BusinessError.Codes.LedgerNotVisible,
                "Ledger not found or not visible to this user.");

        var outcome = await accounts.DeleteCategoryAsync(
            ledgerId, categoryId, dryRun: false, cancellationToken, EditStamp.User(version))
            .ConfigureAwait(false);
        return outcome.Result switch
        {
            AccountsRepository.DeleteCategoryResult.Ok => Results.NoContent(),
            AccountsRepository.DeleteCategoryResult.NotInLedger =>
                BusinessError.Problem(BusinessError.Codes.AccountNotInLedger,
                    "Category does not belong to this ledger."),
            AccountsRepository.DeleteCategoryResult.NotCategory =>
                BusinessError.Problem(BusinessError.Codes.AccountNotACategory,
                    "Only categories can be deleted here."),
            AccountsRepository.DeleteCategoryResult.IsSystem =>
                BusinessError.Problem(BusinessError.Codes.AccountIsSystem,
                    "System categories cannot be deleted."),
            AccountsRepository.DeleteCategoryResult.InUse =>
                BusinessError.Problem(BusinessError.Codes.CategoryInUse,
                    $"Category still has {outcome.TransactionCount} transaction(s) and "
                    + $"{outcome.ChildCount} sub-categor{(outcome.ChildCount == 1 ? "y" : "ies")}; "
                    + "merge it into another category instead."),
            _ => Results.Problem("Unknown delete-category result.", statusCode: 500),
        };
    }
}
