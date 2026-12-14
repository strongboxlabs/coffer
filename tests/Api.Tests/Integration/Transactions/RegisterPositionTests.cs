using System.Net.Http.Json;

using Microsoft.AspNetCore.Mvc.Testing;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// A register page says where it sits in the whole list: the rank of its first entry (how
/// many entries sort strictly before it) and the total the filter keeps. Both must equal
/// what a brute-force count over the seeded data gives, for every sort column and
/// direction, with ties in the sort key, under a filter, from either end of a walk, and for
/// a page anchored on a header.
/// </summary>
/// <remarks>
/// The expected order is built here from the values each entry's row shows, sorted by this
/// file's own comparer (ties broken by creation order, which is the header sequence, in the
/// sort's direction), so the page's rank is compared with an index into that list, not with
/// anything the query computed.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class RegisterPositionTests : DatabaseTest
{
    public RegisterPositionTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static async Task<HttpClient> AuthedClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookieValue = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookieValue}");
        return client;
    }

    private static DateTime Day(int d) => new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc).AddDays(d);

    private static Task<RegisterPage> FetchAsync(HttpClient client, SyntheticLedger ledger, Guid accountId, string query) =>
        client.GetFromJsonAsync<RegisterPage>(
            $"/api/ledgers/{ledger.LedgerId}/transactions?account_id={accountId}&{query}")!;

    private static IEnumerable<RegisterRowDto> RowsOf(RegisterEntryDto e) => e.Txn is { } t ? [t] : e.Legs!;

    private static Guid IdOf(RegisterEntryDto e) => RowsOf(e).First().Id;

    // ---- bank register --------------------------------------------------------------

    // Payees, amounts and counterparties repeat, so every column but the date has ties.
    private static readonly string[] Payees = ["ash", "birch", "cedar", "ash", "dogwood", "birch", "elm", "ash", "cedar", "fir", "birch", "ash"];
    private static readonly string[] Others = ["alpha", "beta", "gamma"];

    private async Task<(SyntheticLedger Ledger, Guid AccountId, List<RegisterEntryDto> ByCreation)> SeedBankAsync(
        Func<int, decimal> amountOf)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var acct = await ledger.AddBankAccountAsync("checking");
        var others = new List<Guid>();
        foreach (var name in Others) others.Add((await ledger.AddBankAccountAsync(name)).Id);
        for (var i = 0; i < Payees.Length; i++)
            await ledger.AddTransactionPairAsync(acct.Id, others[i % others.Count], amountOf(i), Day(i), Payees[i]);

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);
        var all = await FetchAsync(client, ledger, acct.Id, "limit=100&sort=date&dir=asc");
        Assert.Equal(Payees.Length, all.Entries.Count);
        return (ledger, acct.Id, [.. all.Entries]);
    }

    private static readonly (string Sort, Func<RegisterEntryDto, IComparable> Value)[] BankSorts =
    [
        ("amount", e => RowsOf(e).Max(r => r.Amount)),
        ("payee", e => new Ordinal(RowsOf(e).Max(r => r.Payee) ?? "")),
        ("category", e => new Ordinal(RowsOf(e).Max(r => r.CounterpartyAccountName) ?? "")),
    ];

    [Fact]
    public async Task The_position_is_exact_for_every_bank_sort_and_direction_from_both_ends_of_a_walk()
    {
        var (ledger, acct, byCreation) = await SeedBankAsync(i => 10m * ((i % 4) + 1));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        foreach (var (sort, value) in BankSorts)
        foreach (var dir in new[] { "asc", "desc" })
        {
            var expected = Expected(byCreation, value, dir == "desc");
            await AssertWalkAsync(client, ledger, acct, $"sort={sort}&dir={dir}", expected, pageSize: 4);
        }
    }

    [Fact]
    public async Task The_position_is_exact_under_a_search_and_under_an_amount_range()
    {
        var (ledger, acct, byCreation) = await SeedBankAsync(i => 10m * ((i % 4) + 1));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // The search matches the payee or the counterparty's name (none of those has an
        // "r"); the range, the magnitude.
        var searched = byCreation
            .Where(e => RowsOf(e).Any(r => r.Payee!.Contains('r', StringComparison.OrdinalIgnoreCase)
                || r.CounterpartyAccountName!.Contains('r', StringComparison.OrdinalIgnoreCase)))
            .ToList();
        var ranged = byCreation.Where(e => Math.Abs(RowsOf(e).First().Amount) >= 20m).ToList();
        Assert.InRange(searched.Count, 5, byCreation.Count - 1);
        Assert.InRange(ranged.Count, 5, byCreation.Count - 1);

        foreach (var (sort, value) in BankSorts)
        foreach (var dir in new[] { "asc", "desc" })
        {
            await AssertWalkAsync(client, ledger, acct, $"sort={sort}&dir={dir}&search=r",
                Expected(searched, value, dir == "desc"), pageSize: 2);
            await AssertWalkAsync(client, ledger, acct, $"sort={sort}&dir={dir}&amount_min=20",
                Expected(ranged, value, dir == "desc"), pageSize: 3);
        }
    }

    /// <summary>
    /// The amount sort and the amount range at the magnitudes a position can have (every
    /// <see cref="Boundary.Positions"/> case): equal amounts tie, and an amount equal to the
    /// range's minimum is kept.
    /// </summary>
    [Theory]
    [MemberData(nameof(BoundaryPositions))]
    public async Task The_position_is_exact_for_an_amount_sort_at_every_boundary_magnitude(Boundary.Position position)
    {
        var amounts = new[] { position.Basis, position.Proceeds, position.Gain, position.Basis, position.Proceeds };
        var (ledger, acct, byCreation) = await SeedBankAsync(i => amounts[i % amounts.Length]);
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var kept = byCreation.Where(e => Math.Abs(RowsOf(e).First().Amount) >= position.Basis).ToList();
        Assert.InRange(kept.Count, 5, byCreation.Count - 1);
        foreach (var dir in new[] { "asc", "desc" })
        {
            Func<RegisterEntryDto, IComparable> amount = e => RowsOf(e).Max(r => r.Amount);
            await AssertWalkAsync(client, ledger, acct, $"sort=amount&dir={dir}",
                Expected(byCreation, amount, dir == "desc"), pageSize: 4);
            await AssertWalkAsync(client, ledger, acct, $"sort=amount&dir={dir}&amount_min={position.Basis.ToString(System.Globalization.CultureInfo.InvariantCulture)}",
                Expected(kept, amount, dir == "desc"), pageSize: 3);
        }
    }

    public static TheoryData<Boundary.Position> BoundaryPositions => Boundary.Positions;

    [Fact]
    public async Task A_page_anchored_on_a_header_ranks_the_anchor_and_a_filtered_out_anchor_falls_back()
    {
        var (ledger, acct, byCreation) = await SeedBankAsync(i => 10m * ((i % 4) + 1));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        Func<RegisterEntryDto, IComparable> payee = e => new Ordinal(RowsOf(e).Max(r => r.Payee) ?? "");
        var expected = Expected(byCreation, payee, descending: false);
        var anchor = expected[7];
        var page = await FetchAsync(client, ledger, acct,
            $"limit=3&sort=payee&dir=asc&starting_at={RowsOf(anchor).First().HeaderId}");
        Assert.Equal(IdOf(anchor), IdOf(page.Entries[0]));
        Assert.Equal(7, page.FirstEntryRank);
        Assert.Equal(byCreation.Count, page.TotalEntries);

        // The anchor is not among the entries a search keeps: the ordinary filtered page.
        var other = byCreation.First(e => !RowsOf(e).First().Payee!.Contains('r', StringComparison.Ordinal));
        var fallback = await FetchAsync(client, ledger, acct,
            $"limit=3&sort=payee&dir=asc&search=r&starting_at={RowsOf(other).First().HeaderId}");
        var searched = Expected(byCreation.Where(e => RowsOf(e).First().Payee!.Contains('r', StringComparison.Ordinal)).ToList(),
            payee, descending: false);
        Assert.Equal(searched.Take(3).Select(IdOf), fallback.Entries.Select(IdOf));
        Assert.Equal(0, fallback.FirstEntryRank);
        Assert.Equal(searched.Count, fallback.TotalEntries);
    }

    [Fact]
    public async Task A_register_with_no_matching_entry_reports_no_position()
    {
        var (ledger, acct, _) = await SeedBankAsync(i => 10m * ((i % 4) + 1));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        var page = await FetchAsync(client, ledger, acct, "limit=5&sort=payee&dir=asc&search=zzzz");
        Assert.Empty(page.Entries);
        Assert.Equal(0, page.FirstEntryRank);
        Assert.Equal(0, page.TotalEntries);
    }

    [Fact]
    public async Task The_date_order_skips_the_position_count()
    {
        var (ledger, acct, byCreation) = await SeedBankAsync(i => 10m * ((i % 4) + 1));
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        // The date order has its own month rail; its pages carry no position, however far
        // into the list they are, so the hottest read does not pay for the count.
        var first = await FetchAsync(client, ledger, acct, "limit=3&sort=date&dir=desc");
        Assert.Equal(3, first.Entries.Count);
        Assert.Equal((0, 0), (first.FirstEntryRank, first.TotalEntries));
        var next = await FetchAsync(client, ledger, acct,
            $"limit=3&sort=date&dir=desc&direction=before&cursor={Uri.EscapeDataString(first.CursorForOlder!)}");
        Assert.Equal(3, next.Entries.Count);
        Assert.Equal((0, 0), (next.FirstEntryRank, next.TotalEntries));
        Assert.Equal(byCreation.Count, (await FetchAsync(client, ledger, acct, "limit=100&sort=amount&dir=asc")).TotalEntries);
    }

    // ---- investment register ---------------------------------------------------------

    private static readonly (string Sort, Func<RegisterEntryDto, IComparable> Value)[] InvestmentSorts =
    [
        ("amount", e => RowsOf(e).Max(r => r.Amount)),
        ("security", e => new Ordinal(RowsOf(e).Max(r => (r as InvestmentRowDto)?.SecurityTicker) ?? "")),
        ("shares", e => RowsOf(e).Max(r => (r as InvestmentRowDto)?.Quantity) ?? 0m),
        ("price", e => RowsOf(e).Max(r => (r as InvestmentRowDto)?.UnitPrice) ?? 0m),
        ("action", e => new Ordinal(RowsOf(e).Max(r => InvestmentActionWords.WordOf.Compile()(r.DerivedAction)) ?? "")),
    ];

    [Fact]
    public async Task The_position_is_exact_for_every_investment_sort_and_direction_with_and_without_a_filter()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var secA = await ledger.AddSecurityAsync("Security A", ticker: "SECA");
        var secB = await ledger.AddSecurityAsync("Security B", ticker: "SECB");
        var income = await ledger.AddCategoryAsync("Category A", kind: "income");

        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var client = await AuthedClientAsync(factory, ledger);

        async Task PostAsync(CreateInvestmentTransactionRequest request)
        {
            var response = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/investment-transactions", request);
            Assert.True(response.StatusCode == System.Net.HttpStatusCode.Created,
                $"{request.Action}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        }
        var day = 0;
        CreateInvestmentTransactionRequest Buy(Guid security, decimal shares, decimal price) => new()
        {
            BrokerageAccountId = brokerage.Id, PostedAt = Day(day++), Action = "buy",
            SecurityId = security, Shares = shares, Price = price,
        };
        // Ties in shares, in price and in security; a sell, two cash rows and a row with no security.
        await PostAsync(Buy(secA, 2m, 10m));
        await PostAsync(Buy(secA, 2m, 10m));
        await PostAsync(Buy(secB, 5m, 3.5m));
        await PostAsync(Buy(secA, 1.5m, 12m));
        await PostAsync(Buy(secB, 2m, 10m));
        await PostAsync(new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = brokerage.Id, PostedAt = Day(day++), Action = "sell",
            SecurityId = secB, Shares = 2m, Price = 4m,
        });
        await PostAsync(new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = brokerage.Id, PostedAt = Day(day++), Action = "dividend_cash",
            SecurityId = secA, Amount = 4m, CategoryAccountId = income.Id,
        });
        await PostAsync(new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = brokerage.Id, PostedAt = Day(day++), Action = "misc",
            Amount = 5m, CategoryAccountId = income.Id,
        });
        await PostAsync(new CreateInvestmentTransactionRequest
        {
            BrokerageAccountId = brokerage.Id, PostedAt = Day(day++), Action = "dividend_cash",
            SecurityId = secB, Amount = 4m, CategoryAccountId = income.Id,
        });

        var all = await FetchAsync(client, ledger, brokerage.Id, "limit=100&sort=date&dir=asc");
        var byCreation = all.Entries.ToList();
        Assert.Equal(day, byCreation.Count);
        var ofA = byCreation.Where(e => RowsOf(e).Any(r => (r as InvestmentRowDto)?.SecurityTicker == "SECA")).ToList();
        Assert.InRange(ofA.Count, 3, byCreation.Count - 1);

        foreach (var (sort, value) in InvestmentSorts)
        foreach (var dir in new[] { "asc", "desc" })
        {
            await AssertWalkAsync(client, ledger, brokerage.Id, $"sort={sort}&dir={dir}",
                Expected(byCreation, value, dir == "desc"), pageSize: 3);
            await AssertWalkAsync(client, ledger, brokerage.Id, $"sort={sort}&dir={dir}&security_id={secA}",
                Expected(ofA, value, dir == "desc"), pageSize: 1);
        }
    }

    // ---- shared ----------------------------------------------------------------------

    /// <summary>A string that compares ordinally, so the expected order does not depend on the culture.</summary>
    private sealed record Ordinal(string Text) : IComparable
    {
        public int CompareTo(object? other) => string.CompareOrdinal(Text, ((Ordinal)other!).Text);
    }

    /// <summary>
    /// The entries in the order the register shows them: by the sort value, ties by creation
    /// (header sequence), the whole order reversed for a descending sort.
    /// </summary>
    private static List<RegisterEntryDto> Expected(
        IReadOnlyList<RegisterEntryDto> byCreation, Func<RegisterEntryDto, IComparable> value, bool descending)
    {
        var ascending = byCreation
            .Select((e, i) => (Entry: e, Index: i))
            .OrderBy(x => value(x.Entry), Comparer<IComparable>.Create((a, b) => a.CompareTo(b)))
            .ThenBy(x => x.Index)
            .Select(x => x.Entry)
            .ToList();
        if (descending) ascending.Reverse();
        return ascending;
    }

    /// <summary>
    /// Walks the register down from its first page and back up from where the walk ended,
    /// <paramref name="pageSize"/> entries at a time, and asserts that every page is the
    /// slice of <paramref name="expected"/> at its rank, and that every page's rank and
    /// total are the true ones.
    /// </summary>
    private static async Task AssertWalkAsync(
        HttpClient client, SyntheticLedger ledger, Guid accountId, string query,
        IReadOnlyList<RegisterEntryDto> expected, int pageSize)
    {
        var ids = expected.Select(IdOf).ToList();
        Assert.True(ids.Count > 2 * pageSize, $"{query}: {ids.Count} entries is too few to walk by {pageSize}");
        var at = $"{query}: ";

        // Down, toward the end of the list.
        var page = await FetchAsync(client, ledger, accountId, $"limit={pageSize}&{query}");
        var position = 0;
        while (true)
        {
            var got = page.Entries.Select(IdOf).ToList();
            Assert.Equal(ids.Skip(position).Take(pageSize).ToList(), got);
            Assert.True(position == page.FirstEntryRank, $"{at}rank {page.FirstEntryRank}, expected {position}");
            Assert.True(page.TotalEntries == ids.Count, $"{at}total {page.TotalEntries}, expected {ids.Count}");
            position += got.Count;
            if (page.CursorForOlder is not { } older) break;
            page = await FetchAsync(client, ledger, accountId,
                $"limit={pageSize}&{query}&cursor={Uri.EscapeDataString(older)}&direction=before");
        }
        Assert.Equal(ids.Count, position);

        // Up, toward the start of the list, from the page the walk ended on.
        var lastRank = page.FirstEntryRank;
        var pagesUp = 0;
        while (page.CursorForNewer is { } newer)
        {
            page = await FetchAsync(client, ledger, accountId,
                $"limit={pageSize}&{query}&cursor={Uri.EscapeDataString(newer)}&direction=after");
            var start = lastRank - page.Entries.Count;
            Assert.Equal(ids.Skip(start).Take(page.Entries.Count).ToList(), page.Entries.Select(IdOf).ToList());
            Assert.True(page.FirstEntryRank == start, $"{at}rank {page.FirstEntryRank} going up, expected {start}");
            Assert.True(page.TotalEntries == ids.Count, $"{at}total {page.TotalEntries} going up, expected {ids.Count}");
            lastRank = start;
            pagesUp++;
        }
        Assert.Equal(0, lastRank);
        Assert.True(pagesUp > 0, $"{at}no page was read going up");
    }
}
