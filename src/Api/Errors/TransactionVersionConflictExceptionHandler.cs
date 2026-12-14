using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Repositories;

namespace Coffer.Api.Errors;

/// <summary>
/// Answers a write that named a stale transaction version (ADR-0125) as a 409 ProblemDetails,
/// in the envelope <see cref="BusinessError.Problem(string, string, string?)"/> gives for the
/// 422s, rather than as the 500 an unhandled exception would be. The one 409 of the API.
/// </summary>
/// <remarks>
/// <para><c>transaction-version-conflict</c> carries <c>headerId</c>, <c>currentVersion</c>
/// and <c>currentEntries</c>: the header's entries as the save response would have returned
/// them (<see cref="SavedEntriesResponse"/>), read from the register named by the
/// <c>account_id</c> query, else from the header's originating account, and empty when the
/// header has no entry there or no longer exists. <c>bulk-version-conflict</c> carries
/// <c>staleCount</c> and <c>staleHeaderIds</c> (the first
/// <see cref="BulkVersionConflictException.ListLimit"/>).</para>
/// <para>The exception unwinds the write's scope first, so its transaction is rolled back and
/// the ledger write lock released before the entries are read.</para>
/// </remarks>
public sealed class TransactionVersionConflictExceptionHandler(IProblemDetailsService problems) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        if (ConflictIn(exception) is { } conflict)
        {
            var register = httpContext.RequestServices.GetRequiredService<RegisterRepository>();
            var accountId = Guid.TryParse(httpContext.Request.Query["account_id"].ToString(), out var named)
                ? named : conflict.OriginatingAccountId;
            IReadOnlyList<RegisterEntryDto> entries = [];
            if (accountId is { } scopeAccountId)
            {
                try
                {
                    entries = await register.GetEntriesForHeaderAsync(conflict.HeaderId, scopeAccountId, cancellationToken)
                        .ConfigureAwait(false);
                }
                catch (Exception e) when (e is not OperationCanceledException)
                {
                    // The refusal stands without the entries: the client reloads.
                    entries = [];
                }
            }
            return await WriteAsync(httpContext, exception, BusinessError.Codes.TransactionVersionConflict,
                conflict.Message, new Dictionary<string, object?>
                {
                    ["headerId"] = conflict.HeaderId,
                    ["currentVersion"] = conflict.CurrentVersion,
                    ["currentEntries"] = entries,
                }).ConfigureAwait(false);
        }
        if (BulkConflictIn(exception) is { } bulk)
        {
            return await WriteAsync(httpContext, exception, BusinessError.Codes.BulkVersionConflict,
                bulk.Message, new Dictionary<string, object?>
                {
                    ["staleCount"] = bulk.StaleCount,
                    ["staleHeaderIds"] = bulk.StaleHeaderIds,
                }).ConfigureAwait(false);
        }
        return false;
    }

    private async Task<bool> WriteAsync(
        HttpContext httpContext, Exception exception, string code, string detail,
        Dictionary<string, object?> extra)
    {
        httpContext.Response.StatusCode = StatusCodes.Status409Conflict;
        httpContext.Items[BusinessError.CodeItemKey] = code;
        var context = new ProblemDetailsContext
        {
            HttpContext = httpContext,
            ProblemDetails =
            {
                Status = StatusCodes.Status409Conflict,
                Title = "Conflict",
                Detail = detail,
            },
            Exception = exception,
        };
        context.ProblemDetails.Extensions["code"] = code;
        foreach (var (key, value) in extra) context.ProblemDetails.Extensions[key] = value;
        return await problems.TryWriteAsync(context).ConfigureAwait(false);
    }

    /// <summary>The single-header refusal <paramref name="exception"/> is or wraps, if any.</summary>
    internal static TransactionVersionConflictException? ConflictIn(Exception? exception)
    {
        for (var e = exception; e is not null; e = e.InnerException)
            if (e is TransactionVersionConflictException conflict) return conflict;
        return null;
    }

    /// <summary>The bulk refusal <paramref name="exception"/> is or wraps, if any.</summary>
    internal static BulkVersionConflictException? BulkConflictIn(Exception? exception)
    {
        for (var e = exception; e is not null; e = e.InnerException)
            if (e is BulkVersionConflictException conflict) return conflict;
        return null;
    }
}
