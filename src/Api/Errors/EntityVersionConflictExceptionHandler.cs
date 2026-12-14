using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

using Coffer.Api.Db;

namespace Coffer.Api.Errors;

/// <summary>
/// Reads an entity as its editor loads it, for the body of that entity's version refusal
/// (ADR-0126). One implementation per <see cref="VersionedEntity"/> that has a versioned writer,
/// registered scoped as <see cref="IEntityConflictReader"/>; the catalog fails a versioned entity
/// that has none, so a refusal never silently carries <c>current: null</c> for a row that exists.
/// </summary>
public interface IEntityConflictReader
{
    /// <summary>The entity this reader answers for.</summary>
    VersionedEntity Entity { get; }

    /// <summary>
    /// The entity's current read DTO (the one the list or detail read the editor loads returns),
    /// or null when the row is gone. Runs after the refused write's scope unwound, so no lock is
    /// held and no transaction is open.
    /// </summary>
    /// <param name="ledgerId">The ledger of the route.</param>
    /// <param name="entityId">The row's id; a budget cell's category id.</param>
    /// <param name="month">A budget cell's month; null for every other entity.</param>
    /// <param name="cancellationToken">Cancellation.</param>
    Task<object?> ReadCurrentAsync(Guid ledgerId, Guid entityId, DateOnly? month, CancellationToken cancellationToken);
}

/// <summary>
/// Answers a write that named a stale account, category, security, reminder, tag or budget cell
/// version (ADR-0126) as a 409 ProblemDetails, in the envelope
/// <see cref="TransactionVersionConflictExceptionHandler"/> uses for a transaction.
/// </summary>
/// <remarks>
/// <para><c>&lt;entity&gt;-version-conflict</c> (<c>accounts-</c>, <c>categories-</c>,
/// <c>securities-</c>, <c>reminders-</c>, <c>tags-</c>, <c>budget-targets-</c>) carries
/// <c>entity</c> (the wire token), <c>entityId</c>, <c>currentVersion</c> (0 for a budget cell
/// with no row) and <c>current</c>: the entity as <see cref="IEntityConflictReader"/> reads it,
/// null when it is gone or no reader answers. A budget cell also carries <c>month</c>
/// (<c>yyyy-MM-01</c>).</para>
/// <para><c>bulk-version-conflict</c> of a budget fill carries <c>entity</c>, <c>staleCount</c>
/// and <c>staleKeys</c> (<see cref="BudgetCellKey"/> form, the first
/// <see cref="BulkEntityVersionConflictException.ListLimit"/>).</para>
/// </remarks>
public sealed class EntityVersionConflictExceptionHandler(IProblemDetailsService problems) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        if (ConflictIn(exception) is { } conflict)
        {
            object? current = null;
            // The exception-handler middleware clears the request's route values before it runs
            // the handlers; the feature keeps the values of the request that threw.
            var routeValues = httpContext.Features.Get<IExceptionHandlerFeature>()?.RouteValues
                ?? httpContext.Request.RouteValues;
            if (Guid.TryParse(routeValues["ledgerId"]?.ToString(), out var ledgerId))
            {
                var reader = httpContext.RequestServices.GetServices<IEntityConflictReader>()
                    .FirstOrDefault(r => r.Entity == conflict.Entity);
                if (reader is not null)
                {
                    try
                    {
                        current = await reader.ReadCurrentAsync(ledgerId, conflict.EntityId, conflict.Month, cancellationToken)
                            .ConfigureAwait(false);
                    }
                    catch (Exception e) when (e is not OperationCanceledException)
                    {
                        // The refusal stands without the current state: the client reloads.
                        current = null;
                    }
                }
            }
            var extra = new Dictionary<string, object?>
            {
                ["entity"] = conflict.Entity.Wire(),
                ["entityId"] = conflict.EntityId,
                ["currentVersion"] = conflict.CurrentVersion,
                ["current"] = current,            };
            if (conflict.Month is { } month) extra["month"] = month.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
            return await WriteAsync(httpContext, exception, conflict.Entity.ConflictCode(), conflict.Message, extra)
                .ConfigureAwait(false);
        }
        if (BulkConflictIn(exception) is { } bulk)
        {
            return await WriteAsync(httpContext, exception, BusinessError.Codes.BulkVersionConflict, bulk.Message,
                new Dictionary<string, object?>
                {
                    ["entity"] = bulk.Entity.Wire(),
                    ["staleCount"] = bulk.StaleCount,
                    ["staleKeys"] = bulk.StaleKeys,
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

    /// <summary>The single-row refusal <paramref name="exception"/> is or wraps, if any.</summary>
    internal static EntityVersionConflictException? ConflictIn(Exception? exception)
    {
        for (var e = exception; e is not null; e = e.InnerException)
            if (e is EntityVersionConflictException conflict) return conflict;
        return null;
    }

    /// <summary>The bulk refusal <paramref name="exception"/> is or wraps, if any.</summary>
    internal static BulkEntityVersionConflictException? BulkConflictIn(Exception? exception)
    {
        for (var e = exception; e is not null; e = e.InnerException)
            if (e is BulkEntityVersionConflictException conflict) return conflict;
        return null;
    }
}
