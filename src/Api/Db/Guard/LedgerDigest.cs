using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Coffer.Api.Db.Guard;

/// <summary>
/// A digest of a ledger as the balance guard sees it (ADR-0119, migration 311): every cell
/// with its five sums, in one canonical text, hashed. A snapshot records it at capture, and
/// the restore refuses to commit unless what it wrote has the same one: a restore rewrites a
/// ledger whole, through functions no runtime guard can hold.
/// </summary>
/// <remarks>The same cells, by the same rule, as every guard compares (<see cref="Frame"/>);
/// templates are no part of it. Each figure is written without trailing zeros, so a
/// figure's stored scale cannot change the digest. The digest is prefixed with
/// <see cref="Version"/>: a release that changes the rule or the text changes the version
/// (a test pins the text), and a restore compares only a digest of its own version.</remarks>
internal static class LedgerDigest
{
    /// <summary>The version of the rule and the canonical text.</summary>
    public const string Version = "v1";

    public static async Task<string> ComputeAsync(AppDbContext db, Guid ledgerId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        var cells = Frame.Aggregate(await FrameReader.LedgerAsync(db, ledgerId, cancellationToken).ConfigureAwait(false));
        return Of(cells);
    }

    /// <summary>The digest of <paramref name="cells"/>: <c>v1:</c> and the SHA-256, in hex,
    /// of their <see cref="Canonical"/> text.</summary>
    public static string Of(IReadOnlyDictionary<CellKey, CellSums> cells) =>
        $"{Version}:{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(Canonical(cells))))}";

    /// <summary>Whether <paramref name="digest"/> was computed under this release's rule.</summary>
    public static bool IsCurrent(string digest) =>
        digest.StartsWith(Version + ":", StringComparison.Ordinal);

    /// <summary>One line per cell that holds anything, in ordinal order: account, security,
    /// day, currency, then the live, cleared and stored amounts and the live and stored
    /// share counts.</summary>
    public static string Canonical(IReadOnlyDictionary<CellKey, CellSums> cells)
    {
        ArgumentNullException.ThrowIfNull(cells);
        var lines = cells
            .Where(c => !c.Value.IsZero)
            .Select(c => string.Join('|',
                c.Key.AccountId.ToString("D"),
                c.Key.SecurityId?.ToString("D") ?? "",
                c.Key.Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                c.Key.Currency ?? "",
                Figure(c.Value.Live), Figure(c.Value.Cleared), Figure(c.Value.Stored),
                Figure(c.Value.LiveQty), Figure(c.Value.StoredQty)))
            .Order(StringComparer.Ordinal);
        return string.Join('\n', lines);
    }

    private static string Figure(decimal value) =>
        value == 0m ? "0" : value.ToString("G29", CultureInfo.InvariantCulture);
}
