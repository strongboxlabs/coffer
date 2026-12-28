using System.Diagnostics;
using System.Runtime.InteropServices;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Unit.Infra;

/// <summary>
/// The queue run's reconciliation (scripts/dotnet-queue-reconcile.sh) is the only check that
/// every test class ran when the Api.Tests workers share a queue. The maintainer's script
/// check-dotnet-queue-reconcile.sh feeds it synthetic queue directories and trx files, one fault at
/// a time, and fails unless each is reported; this runs it, so a reconciliation that stopped
/// failing closed would fail the suite.
/// </summary>
public sealed class DotnetQueueReconcileScriptTests
{
    // The checking script is the maintainer's, which the public snapshot does not carry.
    [MaintainerFact]
    public async Task The_queue_reconciliation_fails_closed_on_every_fault()
    {
        // The scripts use GNU tools; the other script tests skip the same way.
        if (!RuntimeInformation.IsOSPlatform(OSPlatform.Linux)) return;

        var info = new ProcessStartInfo("bash")
        {
            WorkingDirectory = RepoRoot(),
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        info.ArgumentList.Add(Path.Combine("scripts", "maintainer", "check-dotnet-queue-reconcile.sh"));

        using var process = Process.Start(info) ?? throw new InvalidOperationException("bash did not start");
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        try
        {
            await process.WaitForExitAsync(limit.Token);
        }
        catch (OperationCanceledException)
        {
            process.Kill(entireProcessTree: true);
            throw;
        }
        var output = await stdout + await stderr;

        Assert.True(process.ExitCode == 0, $"check-dotnet-queue-reconcile.sh exited {process.ExitCode}:\n{output}");
        Assert.Contains("dotnet queue reconcile: all scenarios behave", output);
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Dockerfile"))
                && Directory.Exists(Path.Combine(dir.FullName, "src", "Api")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException("Could not find the repository root above " + AppContext.BaseDirectory);
    }
}
