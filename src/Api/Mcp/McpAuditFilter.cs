using System.Text.Json;

using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

using Coffer.Api.Auth;
using Coffer.Api.Contracts;
using Coffer.Api.Db;
using Coffer.Api.Db.Entities;
using Coffer.Api.Errors;

namespace Coffer.Api.Mcp;

/// <summary>
/// The MCP CallTool interceptor (ADR-0081 D3 audit + ADR-0086 observability): a
/// filter registered via <c>WithRequestFilters(f =&gt; f.AddCallToolFilter(...))</c>
/// that wraps every tool invocation. For WRITE tools it maintains the two-phase
/// <c>mcp_tool_invocations</c> audit (a <c>pending</c> row before the call,
/// finalized to <c>ok</c>/<c>error</c>/<c>cancelled</c> after). For EVERY tool it
/// emits leveled, correlated application logs — start, completion+duration,
/// error, and cancellation — so the MCP surface reaches the same observability as
/// the HTTP path (which <c>UseExceptionHandler</c> already covers).
/// </summary>
/// <remarks>
/// A single central filter is the whole-surface interceptor (a new write tool is
/// audited + logged automatically, no per-tool wiring). Auditing runs on
/// <see cref="CancellationToken.None"/> via <see cref="McpAuditRecorder"/> so a
/// client cancel/timeout cannot drop the record (the original defect); an auditing
/// failure is logged at Error, never silently swallowed, and never breaks the call.
/// The MCP SDK otherwise converts a thrown tool exception into an <c>IsError</c>
/// result before it reaches <c>UseExceptionHandler</c>, so this filter is the only
/// place a tool failure gets into the application log.
/// </remarks>
public static class McpAuditFilter
{
    private const string LoggerCategory = "Coffer.Api.Mcp.ToolCalls";

    public static McpRequestFilter<CallToolRequestParams, CallToolResult> Create() =>
        next => async (context, cancellationToken) =>
        {
            var toolName = context.Params?.Name ?? "(unknown)";
            var isWrite = McpWriteTools.ToolNames.Contains(toolName);

            var services = context.Services;
            var logger = services?.GetService<ILoggerFactory>()?.CreateLogger(LoggerCategory);
            var userId = services?.GetService<ICurrentUserAccessor>()?.UserId;
            var traceId = services?.GetService<IHttpContextAccessor>()?.HttpContext?.TraceIdentifier;
            var ledgerId = McpAuditRecorder.SummarizeArguments(context.Params?.Arguments).LedgerId;

            // Phase 1 (write tools only): a pending attempt row BEFORE the tool runs,
            // so a hang/cancel/crash still leaves a row. Never breaks the call.
            Guid? auditId = null;
            if (isWrite && userId is { } uid && uid != Guid.Empty && services is not null)
                auditId = await TryRecordAttemptAsync(
                    services, logger, uid, toolName, context.Params?.Arguments, traceId).ConfigureAwait(false);

            using var scope = logger?.BeginScope(new Dictionary<string, object?>
            {
                ["mcpTool"] = toolName,
                ["ledgerId"] = ledgerId,
            });

            // The host's clock, like every other read of time in src/Api. With no
            // services there is no logger either, and every elapsed read below sits
            // behind `logger?.`, which skips its arguments when the logger is null.
            var clock = services?.GetRequiredService<TimeProvider>();
            var started = clock?.GetTimestamp() ?? 0;
            long ElapsedMs() => (long)clock!.GetElapsedTime(started).TotalMilliseconds;
            logger?.LogDebug("MCP tool {Tool} starting", toolName);

            CallToolResult result;
            try
            {
                result = await next(context, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Cancelled, "cancelled")
                    .ConfigureAwait(false);
                logger?.LogWarning("MCP tool {Tool} cancelled after {ElapsedMs}ms", toolName, ElapsedMs());
                throw;
            }
            catch (Exception ex) when (LedgerWriteLock.IsBusy(ex))
            {
                // The ledger write lock's busy refusal (migration 275) is a business answer,
                // not a fault: nothing was written, and the same call succeeds once the other
                // write has committed. Answered here as an error result that names it, in the
                // words the HTTP surface's 422 uses (LedgerWriteBusyExceptionHandler); left
                // to the SDK it would say only that an error occurred.
                var refused = BusyRefusal();
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                logger?.LogWarning(ex,
                    "MCP tool {Tool} refused after {ElapsedMs}ms: another write held the ledger's write lock past the wait",
                    toolName, ElapsedMs());
                return refused;
            }
            catch (Exception ex) when (BalanceGuardExceptionHandler.RefusalIn(ex) is not null)
            {
                // The balance guard refused the write (ADR-0119): nothing was saved, and the
                // HTTP surface answers it as a 500 in these words. A fault, logged as an
                // error with the cells that differed, and answered as an error result that
                // names it.
                var refused = Refusal($"{BusinessError.Codes.BalanceGuardRefused}: {Db.Guard.BalanceGuardViolation.Detail}");
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                BalanceGuardExceptionHandler.Log(logger, ex);
                return refused;
            }
            catch (Exception ex) when (InKindLockedExceptionHandler.LockedIn(ex) is { } locked)
            {
                // A write aimed at a row an in-kind conversion locks (InKindLinks): nothing
                // was written, and the HTTP surface answers it as a 422 in these words.
                var refused = Refusal($"{BusinessError.Codes.InKindRowLocked}: {locked.Message}");
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                logger?.LogWarning("MCP tool {Tool} refused after {ElapsedMs}ms: transaction {HeaderId} is locked by an in-kind conversion",
                    toolName, ElapsedMs(), locked.HeaderId);
                return refused;
            }
            catch (Exception ex) when (TransactionVersionConflictExceptionHandler.ConflictIn(ex) is { } conflict)
            {
                // A write that named a transaction version another write has moved on
                // (ADR-0125): nothing was written; the HTTP surface answers it as a 409. The
                // text carries the current version so the caller can read the row again and
                // retry with it.
                var refused = Refusal(
                    $"{BusinessError.Codes.TransactionVersionConflict}: {conflict.Message} "
                    + $"(transaction {conflict.HeaderId}, current version {conflict.CurrentVersion})");
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                logger?.LogWarning("MCP tool {Tool} refused after {ElapsedMs}ms: transaction {HeaderId} is at version {Version}",
                    toolName, ElapsedMs(), conflict.HeaderId, conflict.CurrentVersion);
                return refused;
            }
            catch (Exception ex) when (TransactionVersionConflictExceptionHandler.BulkConflictIn(ex) is { } bulkConflict)
            {
                var refused = Refusal(
                    $"{BusinessError.Codes.BulkVersionConflict}: {bulkConflict.Message} "
                    + $"({bulkConflict.StaleCount} stale: {string.Join(", ", bulkConflict.StaleHeaderIds)})");
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                logger?.LogWarning("MCP tool {Tool} refused after {ElapsedMs}ms: {Stale} stale transaction versions",
                    toolName, ElapsedMs(), bulkConflict.StaleCount);
                return refused;
            }
            catch (Exception ex) when (EntityVersionConflictExceptionHandler.ConflictIn(ex) is { } entityConflict)
            {
                // A write that named an account, category, security, reminder, tag or budget
                // cell version another write has moved on (ADR-0126): nothing was written; the
                // HTTP surface answers it as a 409. The text carries the current version so the
                // caller can read the row again and retry with it.
                var refused = Refusal(
                    $"{entityConflict.Entity.ConflictCode()}: {entityConflict.Message} "
                    + $"({entityConflict.Entity.Noun()} {entityConflict.EntityId}"
                    + $"{(entityConflict.Month is { } cellMonth ? $" {cellMonth:yyyy-MM}" : "")}, "
                    + $"current version {entityConflict.CurrentVersion})");
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                logger?.LogWarning("MCP tool {Tool} refused after {ElapsedMs}ms: {Entity} {EntityId} is at version {Version}",
                    toolName, ElapsedMs(), entityConflict.Entity.Wire(), entityConflict.EntityId, entityConflict.CurrentVersion);
                return refused;
            }
            catch (Exception ex) when (EntityVersionConflictExceptionHandler.BulkConflictIn(ex) is { } bulkEntityConflict)
            {
                var refused = Refusal(
                    $"{BusinessError.Codes.BulkVersionConflict}: {bulkEntityConflict.Message} "
                    + $"({bulkEntityConflict.StaleCount} stale: {string.Join(", ", bulkEntityConflict.StaleKeys)})");
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                logger?.LogWarning("MCP tool {Tool} refused after {ElapsedMs}ms: {Stale} stale {Entity} versions",
                    toolName, ElapsedMs(), bulkEntityConflict.StaleCount, bulkEntityConflict.Entity.Wire());
                return refused;
            }
            catch (Exception ex) when (LaterTransferRateUnavailableExceptionHandler.RefusalIn(ex) is { } rate)
            {
                // A later transfer of shares the write had to re-plan needs an exchange rate
                // that is missing (ADR-0119 D13): nothing was written, the user can add the
                // rate, and the HTTP surface answers it as a 422 in these words.
                var refused = Refusal($"{BusinessError.Codes.RateUnavailable}: {rate.Message}");
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                logger?.LogWarning("MCP tool {Tool} refused after {ElapsedMs}ms: later transfer {HeaderId} needs a missing exchange rate",
                    toolName, ElapsedMs(), rate.TransferHeaderId);
                return refused;
            }
            catch (Exception ex) when (ex is McpRefusalException or ReportRequestException)
            {
                // A refusal the caller can correct, written for the model: answered as an
                // error result carrying its message, which the SDK would replace with a
                // generic "an error occurred" for any exception but its own type. Nothing was
                // done, so it is no fault, and logged as the busy refusal is.
                var refused = Refusal(ex.Message);
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, Summarize(refused, logger))
                    .ConfigureAwait(false);
                logger?.LogWarning("MCP tool {Tool} refused after {ElapsedMs}ms: {Reason}", toolName, ElapsedMs(), ex.Message);
                return refused;
            }
            catch (Exception ex)
            {
                // Log the exception HERE, before the SDK swallows it into an IsError result.
                // Record ex.ToString() (bounded by the recorder), not just ex.Message — a
                // DbUpdateException's Message is the useless "see the inner exception"; the
                // inner (e.g. the violated constraint) is what makes the audit diagnostic.
                await FinalizeSafeAsync(services, logger, auditId, InvocationStatus.Error, ex.ToString())
                    .ConfigureAwait(false);
                logger?.LogError(ex, "MCP tool {Tool} threw after {ElapsedMs}ms", toolName, ElapsedMs());
                throw;
            }

            var isError = result.IsError ?? false;
            await FinalizeSafeAsync(services, logger, auditId,
                isError ? InvocationStatus.Error : InvocationStatus.Ok, Summarize(result, logger)).ConfigureAwait(false);

            if (isError)
                logger?.LogWarning("MCP tool {Tool} returned an error in {ElapsedMs}ms", toolName, ElapsedMs());
            else
                logger?.Log(isWrite ? LogLevel.Information : LogLevel.Debug,
                    "MCP tool {Tool} completed in {ElapsedMs}ms", toolName, ElapsedMs());

            return result;
        };

    /// <summary>
    /// What a tool call refused by the ledger write lock's busy refusal answers: an error
    /// result whose text is the refusal's code and the sentence every busy refusal reads.
    /// </summary>
    internal static CallToolResult BusyRefusal() => new()
    {
        IsError = true,
        Content = [new TextContentBlock { Text = $"{BusinessError.Codes.LedgerWriteBusy}: {LedgerWriteLock.BusyDetail}" }],
    };

    /// <summary>
    /// What a tool call refused by an <see cref="McpRefusalException"/> or a
    /// <see cref="ReportRequestException"/> answers: an error result whose text is the
    /// refusal's message.
    /// </summary>
    internal static CallToolResult Refusal(string message) => new()
    {
        IsError = true,
        Content = [new TextContentBlock { Text = message }],
    };

    private static async Task<Guid?> TryRecordAttemptAsync(
        IServiceProvider services, ILogger? logger, Guid userId, string toolName,
        IDictionary<string, JsonElement>? arguments, string? traceId)
    {
        try
        {
            var recorder = services.GetRequiredService<McpAuditRecorder>();
            return await recorder.RecordAttemptAsync(userId, toolName, arguments, traceId).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            // Auditing must never break a tool call — but the failure is loud, not swallowed.
            logger?.LogError(ex, "MCP write-audit attempt-record failed for {Tool}", toolName);
            return null;
        }
    }

    private static async Task FinalizeSafeAsync(
        IServiceProvider? services, ILogger? logger, Guid? auditId, string status, string? result)
    {
        if (services is null || auditId is not { } id) return;
        try
        {
            var recorder = services.GetRequiredService<McpAuditRecorder>();
            await recorder.FinalizeAsync(id, status, result).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            logger?.LogError(ex, "MCP write-audit finalize failed for {AuditId} (status {Status})", id, status);
        }
    }

    private static string? Summarize(CallToolResult result, ILogger? logger)
    {
        try { return JsonSerializer.Serialize(result.Content); }
        catch (Exception ex)
        {
            logger?.LogDebug(ex, "MCP write-audit: failed to serialize tool result summary; recording no result");
            return null;
        }
    }
}
