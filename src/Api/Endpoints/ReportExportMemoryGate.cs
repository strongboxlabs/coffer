namespace Coffer.Api.Endpoints;

/// <summary>
/// At most <see cref="Slots"/> Transactions CSV exports (<c>GET /reports/lines.csv</c>) held
/// in memory at once, across every user and ledger, each of at most
/// <see cref="MaxExportBytes"/> (ADR-0117 D7). Singleton.
/// </summary>
/// <remarks>
/// <para>An export is written whole into memory before its first byte is sent
/// (<see cref="ReportLinesCsv.BufferAsync"/>), and the buffer is held until the download
/// ends, however slowly the client reads. The cap bounds each export; this bounds how many
/// are held at once, so that a member of a ledger, a viewer as much as an owner, cannot take
/// the API's memory from everyone by starting many slow downloads.</para>
/// <para>The import's <see cref="Import.ImportMemoryGate"/>, for several: the slot is taken
/// before the lines are read and released when the response has completed, since the buffer
/// lives until then; an export while every slot is taken is refused at once, before it is
/// read, and can be retried.</para>
/// </remarks>
internal sealed class ReportExportMemoryGate
{
    /// <summary>The most exports held at once, however large the heap.</summary>
    internal const int MaxSlots = 4;

    /// <summary>
    /// How many exports a managed heap of <paramref name="heapBytes"/> holds at once: as many
    /// as half of it takes at an export's peak (<see cref="ReportLinesCsv.PeakExportBytes"/>,
    /// 96 MiB), the other half left to everything else the app holds; at least one, so
    /// exports still work on a heap too small for that, and at most <see cref="MaxSlots"/>.
    /// The default 1 GiB container limit gives a 768 MiB heap and four; a 512 MiB limit gives
    /// 384 MiB and two.
    /// </summary>
    internal static int SlotsFor(long heapBytes) =>
        (int)Math.Clamp(heapBytes / 2 / ReportLinesCsv.PeakExportBytes, 1, MaxSlots);

    private readonly SemaphoreSlim _free;

    /// <summary>
    /// The gate the server runs: as many exports as the GC's heap holds
    /// (<see cref="SlotsFor"/>), each of at most <see cref="ReportLinesCsv.MaxExportBytes"/>.
    /// </summary>
    /// <remarks>The heap is <c>GC.GetGCMemoryInfo().TotalAvailableMemoryBytes</c>, read once,
    /// when the server starts: the GC's heap limit, three quarters of the container's memory
    /// limit, or the machine's memory where there is none. The GC sets it as the process
    /// starts, so it is the same before any collection as after.</remarks>
    public ReportExportMemoryGate()
        : this(SlotsFor(GC.GetGCMemoryInfo().TotalAvailableMemoryBytes), ReportLinesCsv.MaxExportBytes)
    {
    }

    /// <summary>A gate of another size, built in code: a test's, which reaches the cap with
    /// a smaller file. Nothing reads either value from configuration.</summary>
    internal ReportExportMemoryGate(int slots, long maxExportBytes)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(slots);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(maxExportBytes);
        Slots = slots;
        _free = new SemaphoreSlim(slots, slots);
        MaxExportBytes = maxExportBytes;
    }

    /// <summary>How many exports are held at once.</summary>
    public int Slots { get; }

    /// <summary>The largest file an export may be, in bytes.</summary>
    public long MaxExportBytes { get; }

    /// <summary>A slot, or null when every slot is held. Dispose to release.</summary>
    public IDisposable? TryEnter() => _free.Wait(0) ? new Slot(_free) : null;

    /// <summary>How many exports hold a slot now.</summary>
    public int Held => Slots - _free.CurrentCount;

    private sealed class Slot : IDisposable
    {
        private SemaphoreSlim? _semaphore;
        public Slot(SemaphoreSlim semaphore) => _semaphore = semaphore;

        // Idempotent: a refused export's slot is released at once and again when its
        // response completes.
        public void Dispose() => Interlocked.Exchange(ref _semaphore, null)?.Release();
    }
}
