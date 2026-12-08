using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Reflection.Emit;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Text.Json;

using Coffer.Api.Endpoints;

namespace Coffer.Api.Tests.Unit;

/// <summary>
/// How many Transactions CSV exports are held at once (<see cref="ReportExportMemoryGate"/>):
/// as many as half the heap takes at an export's peak, from one to four; its refusal when they
/// are all held; and a slot released once however many paths release it.
/// </summary>
public sealed class ReportExportMemoryGateTests
{
    private const long MiB = 1024 * 1024;

    /// <summary>
    /// Half the heap over an export's 96 MiB peak, at least one and at most four: the 768 MiB
    /// heap of the default 1 GiB limit holds four, a 512 MiB limit's 384 MiB two, and a 768 MiB
    /// limit's 576 MiB three. A heap too small for one still holds one, and a heap of many
    /// gigabytes, a server with no limit, holds four.
    /// </summary>
    [Theory]
    [InlineData(768 * MiB, 4)]
    [InlineData(576 * MiB, 3)]
    [InlineData(384 * MiB, 2)]
    [InlineData(192 * MiB, 1)]
    [InlineData(64 * MiB, 1)]
    [InlineData(0L, 1)]
    [InlineData(64L * 1024 * MiB, 4)]
    public void A_heap_holds_as_many_exports_as_half_of_it_takes_at_their_peak(long heapBytes, int slots) =>
        Assert.Equal(slots, ReportExportMemoryGate.SlotsFor(heapBytes));

    /// <summary>
    /// One byte short of what four take at their peak is three; the count is a floor, never
    /// rounded up into a heap that cannot hold it.
    /// </summary>
    [Fact]
    public void A_heap_a_byte_short_of_four_peaks_holds_three()
    {
        Assert.Equal(96 * MiB, ReportLinesCsv.PeakExportBytes);
        Assert.Equal(3, ReportExportMemoryGate.SlotsFor((2 * 4 * ReportLinesCsv.PeakExportBytes) - 1));
    }

    /// <summary>
    /// The server's gate takes its count from the heap the GC has, read once when it is made,
    /// and holds exports of at most the cap.
    /// </summary>
    [Fact]
    public void The_servers_gate_takes_its_count_from_the_gcs_heap()
    {
        var gate = new ReportExportMemoryGate();

        Assert.Equal(ReportExportMemoryGate.SlotsFor(GC.GetGCMemoryInfo().TotalAvailableMemoryBytes), gate.Slots);
        Assert.Equal(ReportLinesCsv.MaxExportBytes, gate.MaxExportBytes);
        var slots = Enumerable.Range(0, gate.Slots).Select(_ => gate.TryEnter()).ToList();
        Assert.All(slots, slot => Assert.NotNull(slot));
        Assert.Equal(gate.Slots, gate.Held);
        Assert.Null(gate.TryEnter());
    }

    [Fact]
    public void A_slot_released_twice_frees_one_slot()
    {
        var gate = new ReportExportMemoryGate(slots: 2, maxExportBytes: 1);
        var first = gate.TryEnter()!;
        var second = gate.TryEnter()!;

        first.Dispose();
        first.Dispose();

        Assert.Equal(1, gate.Held);
        Assert.NotNull(gate.TryEnter());
        Assert.Null(gate.TryEnter());
        second.Dispose();
    }

    /// <summary>The refusal names the count the server holds, and says one as one.</summary>
    [Theory]
    [InlineData(1, "Another export is being prepared or downloaded, and the server holds one at a time in memory. Try again in a moment.")]
    [InlineData(2, "Other exports are being prepared or downloaded, and the server holds 2 at a time in memory. Try again in a moment.")]
    [InlineData(4, "Other exports are being prepared or downloaded, and the server holds 4 at a time in memory. Try again in a moment.")]
    public void The_busy_refusal_names_how_many_the_server_holds(int slots, string detail) =>
        Assert.Equal(detail, ReportLinesEndpoints.BusyDetail(slots));

    /// <summary>
    /// The figure the server's count comes from is the GC's heap limit from the process's
    /// start, before any collection, and the server's gate takes its count from it: a process
    /// started under a 384 MiB heap limit reads 384 MiB with no collection yet, and the gate
    /// it makes holds two exports. A container's memory limit sets the same limit, at three
    /// quarters of the container's.
    /// </summary>
    [Fact]
    public async Task Under_a_384_MiB_heap_limit_the_servers_gate_holds_two()
    {
        const long limit = 384 * MiB;
        var dir = Directory.CreateTempSubdirectory("coffer-heap-probe-");
        try
        {
            var info = new ProcessStartInfo("dotnet")
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
            };
            info.ArgumentList.Add(WriteHeapProbe(dir.FullName));
            info.ArgumentList.Add(typeof(ReportExportMemoryGate).Assembly.Location);
            // Only the limit this run sets: the test process may carry GC settings of its own.
            foreach (var name in info.Environment.Keys.ToList())
                if (name.StartsWith("DOTNET_GC", StringComparison.OrdinalIgnoreCase)
                    || name.StartsWith("COMPLUS_GC", StringComparison.OrdinalIgnoreCase))
                    info.Environment.Remove(name);
            info.Environment["DOTNET_GCHeapHardLimit"] = $"0x{limit:X}";
            info.Environment["DOTNET_gcServer"] = "0";

            using var process = Process.Start(info) ?? throw new InvalidOperationException("dotnet did not start");
            var output = process.StandardOutput.ReadToEndAsync();
            var error = process.StandardError.ReadToEndAsync();
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
            await process.WaitForExitAsync(timeout.Token);
            Assert.True(process.ExitCode == 0, $"the probe exited {process.ExitCode}: {await error}");

            var lines = (await output).Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            Assert.Equal(4, lines.Length);
            Assert.True(lines[0] == "0" && lines[2] == "0", $"collections before and after the read: {lines[0]}, {lines[2]}");
            Assert.Equal(limit, long.Parse(lines[1], CultureInfo.InvariantCulture));
            Assert.Equal("2", lines[3]);
        }
        finally
        {
            dir.Delete(recursive: true);
        }
    }

    /// <summary>
    /// Writes a program to <paramref name="dir"/> and returns its path. It prints, one a line,
    /// how many collections have run, the GC's <c>TotalAvailableMemoryBytes</c> as the server
    /// reads it, the collections again, and then the <see cref="ReportExportMemoryGate.Slots"/>
    /// of the server's gate, made by its own constructor out of the API assembly at the path
    /// given as the program's argument. Emitted rather than built, so the test needs no SDK
    /// and no restore.
    /// </summary>
    private static string WriteHeapProbe(string dir)
    {
        var assembly = new PersistedAssemblyBuilder(new AssemblyName("HeapProbe"), typeof(object).Assembly);
        var module = assembly.DefineDynamicModule("HeapProbe");
        var type = module.DefineType("HeapProbe", TypeAttributes.Public | TypeAttributes.Abstract | TypeAttributes.Sealed);
        var main = type.DefineMethod("Main", MethodAttributes.Public | MethodAttributes.Static, typeof(void), [typeof(string[])]);

        var collections = typeof(GC).GetMethod(nameof(GC.CollectionCount), [typeof(int)])!;
        var memoryInfo = typeof(GC).GetMethod(nameof(GC.GetGCMemoryInfo), Type.EmptyTypes)!;
        var available = typeof(GCMemoryInfo).GetProperty(nameof(GCMemoryInfo.TotalAvailableMemoryBytes))!.GetMethod!;
        var printInt = typeof(Console).GetMethod(nameof(Console.WriteLine), [typeof(int)])!;
        var printLong = typeof(Console).GetMethod(nameof(Console.WriteLine), [typeof(long)])!;
        var printObject = typeof(Console).GetMethod(nameof(Console.WriteLine), [typeof(object)])!;
        var loadFrom = typeof(Assembly).GetMethod(nameof(Assembly.LoadFrom), [typeof(string)])!;
        var getType = typeof(Assembly).GetMethod(nameof(Assembly.GetType), [typeof(string), typeof(bool)])!;
        var createInstance = typeof(Activator).GetMethod(nameof(Activator.CreateInstance), [typeof(Type)])!;
        var getProperty = typeof(Type).GetMethod(nameof(Type.GetProperty), [typeof(string)])!;
        var getValue = typeof(PropertyInfo).GetMethod(nameof(PropertyInfo.GetValue), [typeof(object)])!;

        var il = main.GetILGenerator();
        var before = il.DeclareLocal(typeof(int));
        var gcInfo = il.DeclareLocal(typeof(GCMemoryInfo));
        var heap = il.DeclareLocal(typeof(long));
        var after = il.DeclareLocal(typeof(int));
        var gateType = il.DeclareLocal(typeof(Type));
        il.Emit(OpCodes.Ldc_I4_0);
        il.Emit(OpCodes.Call, collections);
        il.Emit(OpCodes.Stloc, before);
        il.Emit(OpCodes.Call, memoryInfo);
        il.Emit(OpCodes.Stloc, gcInfo);
        il.Emit(OpCodes.Ldloca, gcInfo);
        il.Emit(OpCodes.Call, available);
        il.Emit(OpCodes.Stloc, heap);
        il.Emit(OpCodes.Ldc_I4_0);
        il.Emit(OpCodes.Call, collections);
        il.Emit(OpCodes.Stloc, after);
        il.Emit(OpCodes.Ldloc, before);
        il.Emit(OpCodes.Call, printInt);
        il.Emit(OpCodes.Ldloc, heap);
        il.Emit(OpCodes.Call, printLong);
        il.Emit(OpCodes.Ldloc, after);
        il.Emit(OpCodes.Call, printInt);
        // Assembly.LoadFrom(args[0]).GetType(gate, true): the server's gate, by its own
        // public constructor, and its Slots.
        il.Emit(OpCodes.Ldarg_0);
        il.Emit(OpCodes.Ldc_I4_0);
        il.Emit(OpCodes.Ldelem_Ref);
        il.Emit(OpCodes.Call, loadFrom);
        il.Emit(OpCodes.Ldstr, typeof(ReportExportMemoryGate).FullName!);
        il.Emit(OpCodes.Ldc_I4_1);
        il.Emit(OpCodes.Callvirt, getType);
        il.Emit(OpCodes.Stloc, gateType);
        il.Emit(OpCodes.Ldloc, gateType);
        il.Emit(OpCodes.Ldstr, nameof(ReportExportMemoryGate.Slots));
        il.Emit(OpCodes.Callvirt, getProperty);
        il.Emit(OpCodes.Ldloc, gateType);
        il.Emit(OpCodes.Call, createInstance);
        il.Emit(OpCodes.Callvirt, getValue);
        il.Emit(OpCodes.Call, printObject);
        il.Emit(OpCodes.Ret);
        type.CreateType();

        var metadata = assembly.GenerateMetadata(out var ilStream, out var fieldData);
        var pe = new ManagedPEBuilder(
            PEHeaderBuilder.CreateExecutableHeader(), new MetadataRootBuilder(metadata), ilStream,
            mappedFieldData: fieldData, entryPoint: MetadataTokens.MethodDefinitionHandle(main.MetadataToken));
        var blob = new BlobBuilder();
        pe.Serialize(blob);

        var path = Path.Combine(dir, "HeapProbe.dll");
        using (var file = File.Create(path))
            blob.WriteContentTo(file);
        // The runtime this test runs on.
        var version = Environment.Version;
        File.WriteAllText(Path.Combine(dir, "HeapProbe.runtimeconfig.json"), JsonSerializer.Serialize(new
        {
            runtimeOptions = new
            {
                tfm = $"net{version.Major}.{version.Minor}",
                framework = new { name = "Microsoft.NETCore.App", version = $"{version.Major}.{version.Minor}.{version.Build}" },
            },
        }));
        return path;
    }
}
