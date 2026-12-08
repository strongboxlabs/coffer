using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;

using Coffer.Api.Db;

namespace Coffer.Api.Errors;

/// <summary>
/// Answers a write aimed at a row an in-kind conversion locks (<see cref="InKindLinks"/>) as
/// a 422 business refusal with <see cref="BusinessError.Codes.InKindRowLocked"/>, in the
/// shape <see cref="BusinessError.Problem"/> gives, rather than as the 500 an unhandled
/// exception would be.
/// </summary>
public sealed class InKindLockedExceptionHandler(IProblemDetailsService problems) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        if (LockedIn(exception) is not { } locked) return false;
        httpContext.Response.StatusCode = StatusCodes.Status422UnprocessableEntity;
        httpContext.Items[BusinessError.CodeItemKey] = BusinessError.Codes.InKindRowLocked;
        return await problems.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = httpContext,
            ProblemDetails =
            {
                Status = StatusCodes.Status422UnprocessableEntity,
                Title = "Unprocessable request",
                Detail = locked.Message,
                Extensions = { ["code"] = BusinessError.Codes.InKindRowLocked },
            },
            Exception = exception,
        }).ConfigureAwait(false);
    }

    /// <summary>The lock refusal <paramref name="exception"/> is or wraps, if any.</summary>
    internal static InKindLockedException? LockedIn(Exception? exception)
    {
        for (var e = exception; e is not null; e = e.InnerException)
            if (e is InKindLockedException locked) return locked;
        return null;
    }
}
