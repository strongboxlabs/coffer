using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;

using Coffer.Api.Db;
using Coffer.Api.Db.Guard;

namespace Coffer.Api.Errors;

/// <summary>
/// Answers a balance guard refusal (ADR-0119), and a transfer of shares whose lots did not
/// agree (<see cref="TransferLotsViolation"/>), as a 500 with
/// <see cref="BusinessError.Codes.BalanceGuardRefused"/> and the one sentence every such
/// refusal reads. A 500, not a 4xx: a refusal is never the request's fault, but a defect in
/// a writer, so nothing the caller sends differently would pass. One error line per
/// refusal, ids and figures only.
/// </summary>
public sealed class BalanceGuardExceptionHandler(IProblemDetailsService problems, ILogger<BalanceGuardExceptionHandler> logger)
    : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        if (!Log(logger, exception)) return false;
        httpContext.Response.StatusCode = StatusCodes.Status500InternalServerError;
        httpContext.Items[BusinessError.CodeItemKey] = BusinessError.Codes.BalanceGuardRefused;
        return await problems.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = httpContext,
            ProblemDetails =
            {
                Status = StatusCodes.Status500InternalServerError,
                Title = "Not saved",
                Detail = BalanceGuardViolation.Detail,
                Extensions = { ["code"] = BusinessError.Codes.BalanceGuardRefused },
            },
            Exception = exception,
        }).ConfigureAwait(false);
    }

    /// <summary>The refusal <paramref name="exception"/> is or wraps, if any.</summary>
    internal static Exception? RefusalIn(Exception? exception)
    {
        for (var e = exception; e is not null; e = e.InnerException)
            if (e is BalanceGuardViolation or TransferLotsViolation) return e;
        return null;
    }

    /// <summary>Log the refusal <paramref name="exception"/> carries, once, and say whether it
    /// carried one.</summary>
    internal static bool Log(ILogger? logger, Exception exception)
    {
        switch (RefusalIn(exception))
        {
            case BalanceGuardViolation v:
                logger?.LogError(
                    "Balance guard refused the {Writer} writer on ledger {LedgerId}: {Why}. Declared {Effect}. {Count} differing: {Cells}",
                    v.Writer, v.LedgerId, v.Why, v.Effect, v.Count, string.Join(" | ", v.Cells));
                return true;
            case TransferLotsViolation t:
                logger?.LogError("A transfer of shares {HeaderId} was refused: {Why}", t.HeaderId, t.Message);
                return true;
            default:
                return false;
        }
    }
}
