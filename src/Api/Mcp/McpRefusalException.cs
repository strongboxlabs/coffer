using Coffer.Api.Contracts;

namespace Coffer.Api.Mcp;

/// <summary>
/// A tool call refused for a reason the caller can correct: a value a parameter does not
/// take, a setting that does not apply to the rest of the call, a saved report it cannot
/// see or whose stored settings cannot be read, or a write the deployment, the token or the
/// caller's access to the ledger does not allow, or that does not name its ledger. Its
/// message is written for the model and says what stopped the call, so
/// <see cref="McpAuditFilter"/> answers it as an error result carrying that message
/// (ADR-0063).
/// </summary>
/// <remarks>
/// Its own type, so only these reach the client in words. Any other exception a tool
/// throws is answered with the SDK's generic error, since an <see cref="ArgumentException"/>
/// from the framework or EF can name internals. <see cref="ReportRequestException"/> is the
/// reporting code's own refusal, answered the same way. Derives from
/// <see cref="ArgumentException"/>, as that one does, so a caller that already treats
/// these as bad arguments still does.
/// </remarks>
public sealed class McpRefusalException(string message) : ArgumentException(message);
