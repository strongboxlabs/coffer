using Coffer.Api.Db.Guard;

namespace Coffer.Api.Tests.Unit.Db;

/// <summary>
/// The snapshot digest (ADR-0119 D8, migration 311): its canonical text is pinned, so a
/// change to the rule or the text fails here and must bump <see cref="LedgerDigest.Version"/>
/// (a restore compares only a digest of its own version); and every figure and flag the guard
/// compares changes the digest.
/// </summary>
public sealed class LedgerDigestTests
{
    private static readonly Guid BankUsd = new("00000000-0000-4000-8000-0000000000a1");
    private static readonly Guid BankEur = new("00000000-0000-4000-8000-0000000000a2");
    private static readonly Guid Holdings = new("00000000-0000-4000-8000-0000000000b1");
    private static readonly Guid Category = new("00000000-0000-4000-8000-0000000000c1");
    private static readonly Guid Security = new("00000000-0000-4000-8000-000000000051");

    /// <summary>A cleared bank line and its category line; a line of shares beside a euro
    /// bank line; and a hidden euro line and its category line.</summary>
    private static List<FrameLeg> Ledger() =>
    [
        Leg(1, 1, BankUsd, -10m, "USD", 2, cleared: true),
        Leg(2, 1, Category, 10m, "USD", 2, category: true),
        Leg(3, 2, Holdings, 500m, "USD", 3, security: Security, quantity: 5m),
        Leg(4, 2, BankEur, -500m, "EUR", 3),
        Leg(5, 3, BankEur, -3m, "EUR", 4, hidden: true),
        Leg(6, 3, Category, 3m, "USD", 4, category: true, hidden: true),
    ];

    private static FrameLeg Leg(int id, int header, Guid account, decimal amount, string currency, int day,
        bool cleared = false, bool category = false, bool hidden = false, Guid? security = null, decimal? quantity = null) => new()
    {
        LegId = new Guid($"00000000-0000-4000-8000-{id:D12}"),
        HeaderId = new Guid($"00000000-0000-4000-9000-{header:D12}"),
        PostingIndex = 0,
        AccountId = account,
        Amount = amount,
        Currency = currency,
        Day = new DateOnly(2024, 1, day),
        ReconCleared = cleared,
        IsCategory = category,
        Hidden = hidden,
        SecurityId = security,
        Quantity = quantity,
    };

    [Fact]
    public void The_canonical_text_is_pinned_so_a_change_to_the_rule_bumps_the_version()
    {
        // A category line counts in its real account's currency: the euro line's category
        // line is a euro cell though the category is in dollars. A hidden line is in the
        // stored sum only; a cleared one in the cleared sum. A change here is a change of
        // rule: bump LedgerDigest.Version with it.
        Assert.Equal("v1", LedgerDigest.Version);
        Assert.Equal(string.Join('\n',
                "00000000-0000-4000-8000-0000000000a1||2024-01-02|USD|-10|-10|-10|0|0",
                "00000000-0000-4000-8000-0000000000a2||2024-01-03|EUR|-500|0|-500|0|0",
                "00000000-0000-4000-8000-0000000000a2||2024-01-04|EUR|0|0|-3|0|0",
                "00000000-0000-4000-8000-0000000000b1|00000000-0000-4000-8000-000000000051|2024-01-03||500|0|500|5|5",
                "00000000-0000-4000-8000-0000000000c1||2024-01-02|USD|10|0|10|0|0",
                "00000000-0000-4000-8000-0000000000c1||2024-01-04|EUR|0|0|3|0|0"),
            LedgerDigest.Canonical(Frame.Aggregate(Ledger())));
        Assert.Matches("^v1:[0-9a-f]{64}$", LedgerDigest.Of(Frame.Aggregate(Ledger())));
    }

    public static TheoryData<string> Changes() => ["amount", "shares", "hidden", "merged", "pending", "cleared", "account", "day"];

    [Theory]
    [MemberData(nameof(Changes))]
    public void Every_figure_and_flag_the_guard_compares_changes_the_digest(string change)
    {
        var digest = LedgerDigest.Of(Frame.Aggregate(Ledger()));
        var changed = Ledger();
        switch (change)
        {
            case "amount": changed[1].Amount = 11m; break;
            case "shares": changed[2].Quantity = 6m; break;
            case "hidden": changed[0].Hidden = true; break;
            case "merged": changed[3].Merged = true; break;
            case "pending": changed[0].Pending = true; break;
            case "cleared": changed[3].ReconCleared = true; break;
            case "account": changed[3].AccountId = BankUsd; break;
            case "day": changed[3].Day = changed[3].Day.AddDays(1); break;
        }
        Assert.NotEqual(digest, LedgerDigest.Of(Frame.Aggregate(changed)));
        Assert.True(LedgerDigest.IsCurrent(digest));
    }
}
