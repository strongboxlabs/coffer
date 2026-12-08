namespace Coffer.Api.Ingest;

/// <summary>
/// Pre-run failure modes the orchestrator can detect before it
/// even calls a provider. Mirrors the pre-ADR-0031
/// <c>SimpleFinSyncService.FailureReason</c> values so the
/// endpoint mapping → HTTP / 422 code translation stays
/// unchanged through Phase 2 retrofit.
/// </summary>
public enum IngestFailureReason
{
    /// <summary>The supplied connection id doesn't exist in the
    /// caller's ledger.</summary>
    ConnectionNotFound,
    /// <summary>Connection row exists but has no stored access
    /// URL ciphertext (recreate the connection).</summary>
    AccessUrlMissing,
    /// <summary>Access URL ciphertext couldn't be decrypted under
    /// the current master KEK (rotate / recreate).</summary>
    AccessUrlCorrupted,
    /// <summary>Another sync is already in flight for this
    /// connection — API-layer fast-path lock OR DB-level UNIQUE
    /// partial index <c>uq_sync_runs_one_running_per_connection</c>
    /// fired.</summary>
    SyncInProgress,
    /// <summary>
    /// The provider itself faulted: unreachable host, non-2xx, malformed payload.
    /// </summary>
    /// <remarks>
    /// Returned rather than thrown, and that is the whole point of this member. A
    /// <c>SimpleFinException</c> escaping <c>RunPullAsync</c> would answer a single sync
    /// with 500, and worse, abort sync-all's entire loop on the first unreachable bank,
    /// silently skipping every other connection on the ledger — against
    /// <c>SyncAllAsync</c>'s documented promise that "per-connection failures
    /// shouldn't cascade".
    /// </remarks>
    ProviderFault,
    /// <summary>
    /// Another write to the ledger held its write lock (migration 275) past the wait, so
    /// the run's save was refused: nothing it fetched was saved, the run is closed as
    /// failed, and no account's watermark moved, so the next sync fetches the same window
    /// again.
    /// </summary>
    /// <remarks>Returned rather than thrown, as <see cref="ProviderFault"/> is, so sync-all
    /// and the scheduled sync carry on to the next connection.</remarks>
    LedgerBusy,
    /// <summary>
    /// The balance guard refused the run's save (ADR-0119): what it would have written did
    /// not add up, which is a defect, never the bank's or the person's. Nothing it fetched
    /// was saved and no watermark moved; the run is closed as failed, the connection reads
    /// <c>error</c> until a sync saves, and the refusal is logged with its cells.
    /// </summary>
    /// <remarks>Returned rather than thrown, so the refusal fails that connection only:
    /// sync-all and the scheduled sync carry on to the next one, which ADR-0119 D4 asks
    /// for.</remarks>
    SaveRefused,
}

/// <summary>
/// Discriminated outcome of an orchestrator pull run. Either a
/// pre-run failure surfaced as a typed 422 by the endpoint, or
/// a successful <see cref="IngestRunOutcome"/>.
/// </summary>
public sealed record IngestPullOutcome(
    IngestFailureReason? Failure,
    IngestRunOutcome? Result)
{
    public bool IsSuccess => Failure is null && Result is not null;

    public static IngestPullOutcome Ok(IngestRunOutcome r) => new(null, r);
    public static IngestPullOutcome Fail(IngestFailureReason f) => new(f, null);
}
