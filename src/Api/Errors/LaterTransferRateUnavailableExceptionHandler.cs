using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http;

using Coffer.Api.Db;

namespace Coffer.Api.Errors;

/// <summary>
/// Answers a write refused because a later transfer of the same shares it had to re-plan
/// cannot be priced (<see cref="LaterTransferRateUnavailableException"/>, ADR-0119 D13) as a
/// 422 business refusal with <see cref="BusinessError.Codes.RateUnavailable"/>, the words
/// naming each missing rate and the <c>rateUnavailable</c> list the investment writers' own
/// refusal carries, and the transfer's id: a rate the user can add, not a defect, so never
/// the balance guard's 500.
/// </summary>
public sealed class LaterTransferRateUnavailableExceptionHandler(IProblemDetailsService problems) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(httpContext);
        if (RefusalIn(exception) is not { } refused) return false;
        httpContext.Response.StatusCode = StatusCodes.Status422UnprocessableEntity;
        httpContext.Items[BusinessError.CodeItemKey] = BusinessError.Codes.RateUnavailable;
        return await problems.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = httpContext,
            ProblemDetails =
            {
                Status = StatusCodes.Status422UnprocessableEntity,
                Title = "Unprocessable request",
                Detail = refused.Message,
                Extensions =
                {
                    ["code"] = BusinessError.Codes.RateUnavailable,
                    ["rateUnavailable"] = refused.MissingRates,
                    ["transferHeaderId"] = refused.TransferHeaderId,
                },
            },
            Exception = exception,
        }).ConfigureAwait(false);
    }

    /// <summary>The refusal <paramref name="exception"/> is or wraps, if any.</summary>
    internal static LaterTransferRateUnavailableException? RefusalIn(Exception? exception)
    {
        for (var e = exception; e is not null; e = e.InnerException)
            if (e is LaterTransferRateUnavailableException refused) return refused;
        return null;
    }
}
