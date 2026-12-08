using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Errors;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Transactions;

/// <summary>
/// A security's <c>share_decimals</c> is the most decimal places a typed share count may carry
/// (ADR-0120). The investment writes (create, edit, a transfer of shares, an investment
/// reminder's template and its fire) refuse a typed or changed count with more, with
/// <c>investment-txn-shares-places-exceed-security</c>; a count resent equal to one the write
/// replaces, a count the editor derived (<c>sharesDerived</c>), an import's count and an
/// in-kind conversion's are not judged.
/// </summary>
/// <remarks>
/// Every count is the boundary matrix's (<see cref="Boundary.Positions"/>): whole shares and a
/// six-place fractional count. A stored count past the setting is reached the way a user
/// reaches it: the trade is made while the security allows more places, then the setting is
/// lowered through the security's own PATCH.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class ShareDecimalsTests : DatabaseTest
{
    public ShareDecimalsTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private const string Code = "investment-txn-shares-places-exceed-security";
    private static readonly DateTime PostedAt = new(2026, 3, 2, 12, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Occurrence = new(2026, 1, 1);

    private sealed record Rig(SyntheticLedger Ledger, HttpClient Client, ApiFactory Factory,
        AccountRow Brokerage, AccountRow Other, Guid Security) : IAsyncDisposable
    {
        public string Root => $"/api/ledgers/{Ledger.LedgerId}";

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await Factory.DisposeAsync();
        }

        /// <summary>Sets the security's places through its own PATCH, as a user does.</summary>
        public async Task SetPlacesAsync(int places)
        {
            var response = await Client.PatchAsJsonAsync($"{Root}/securities/{Security}",
                new PatchSecurityRequest { ShareDecimals = places });
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        }
    }

    private async Task<Rig> RigAsync(int places)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage A");
        var other = await ledger.AddInvestmentAccountAsync("Brokerage B");
        var security = await ledger.AddSecurityAsync("Fund A", "FNDA", shareDecimals: places);
        var factory = new ApiFactory(Db).WithoutDevAuth();
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return new Rig(ledger, client, factory, brokerage, other, security);
    }

    /// <summary>The decimal places a boundary count is built with: its literal's scale.</summary>
    private static int PlacesOf(decimal value) => (decimal.GetBits(value)[3] >> 16) & 0xFF;

    /// <summary>One place past <paramref name="count"/>'s own: the smallest count the security
    /// that holds <paramref name="count"/> exactly must refuse.</summary>
    private static decimal OnePlaceFiner(decimal count) => count + 1m / (decimal)Math.Pow(10, PlacesOf(count) + 1);

    private static CreateInvestmentTransactionRequest Buy(Rig rig, decimal shares, decimal price, decimal amount,
        bool derived = false) => new()
    {
        BrokerageAccountId = rig.Brokerage.Id, Action = "buy", PostedAt = PostedAt,
        SecurityId = rig.Security, Shares = shares, SharesDerived = derived, Price = price, Amount = amount,
    };

    /// <summary>The whole-shape edit the editor sends, with the given count.</summary>
    private static PatchInvestmentTransactionRequest Edit(Rig rig, decimal shares, decimal price, decimal amount,
        DateTime? postedAt = null, bool derived = false, string? payee = null) => new()
    {
        BrokerageAccountId = rig.Brokerage.Id, Action = "buy", PostedAt = postedAt ?? PostedAt,
        SecurityId = rig.Security, Shares = shares, SharesDerived = derived, Price = price, Amount = amount,
        Payee = payee,
    };

    private static Task<HttpResponseMessage> PostAsync(Rig rig, CreateInvestmentTransactionRequest request) =>
        rig.Client.PostAsJsonAsync($"{rig.Root}/investment-transactions", request);

    private static Task<HttpResponseMessage> PatchAsync(Rig rig, Guid headerId, PatchInvestmentTransactionRequest request) =>
        rig.Client.PatchAsJsonAsync($"{rig.Root}/investment-transactions/{headerId}", request);

    private static async Task<Guid> CreatedAsync(HttpResponseMessage response)
    {
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<CreateInvestmentTransactionResponse>())!.HeaderId;
    }

    private static async Task AssertEditedAsync(HttpResponseMessage response) =>
        Assert.True(response.StatusCode == HttpStatusCode.NoContent, await response.Content.ReadAsStringAsync());

    /// <summary>Asserts the refusal, and returns its body for what it names.</summary>
    private static async Task<JsonElement> RefusedAsync(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"{(int)response.StatusCode}: {body}");
        var root = JsonDocument.Parse(body).RootElement.Clone();
        Assert.Equal(Code, root.GetProperty("code").GetString());
        return root;
    }

    private async Task<int> HeaderCountAsync(Guid ledgerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnHeaders.AsNoTracking().CountAsync(h => h.LedgerId == ledgerId);
    }

    private async Task<decimal> StoredSharesAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId && l.Quantity != null && l.Quantity > 0)
            .SumAsync(l => l.Quantity!.Value);
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_typed_count_at_the_securitys_places_is_accepted_with_or_without_trailing_zeros(Boundary.Position p)
    {
        await using var rig = await RigAsync(PlacesOf(p.Quantity));

        var exact = await CreatedAsync(await PostAsync(rig, Buy(rig, p.Quantity, p.BuyPrice, p.Basis)));
        Assert.Equal(p.Quantity, await StoredSharesAsync(exact));

        // One and a half with zeros after the five is one place: those zeros are not places.
        var padded = p.Quantity * 1.000m;
        Assert.True(PlacesOf(padded) > PlacesOf(p.Quantity));
        var zeros = await CreatedAsync(await PostAsync(rig, Buy(rig, padded, p.BuyPrice, p.Basis)));
        Assert.Equal(p.Quantity, await StoredSharesAsync(zeros));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_typed_count_one_place_past_the_setting_is_refused_and_nothing_is_written(Boundary.Position p)
    {
        await using var rig = await RigAsync(PlacesOf(p.Quantity));

        var refused = await RefusedAsync(await PostAsync(rig, Buy(rig, OnePlaceFiner(p.Quantity), p.BuyPrice, p.Basis)));

        Assert.Equal("shares", refused.GetProperty("field").GetString());
        Assert.Equal(rig.Security, refused.GetProperty("securityId").GetGuid());
        Assert.Equal("Fund A", refused.GetProperty("securityName").GetString());
        Assert.Equal(PlacesOf(p.Quantity), refused.GetProperty("shareDecimals").GetInt32());
        Assert.Equal(0, await HeaderCountAsync(rig.Ledger.LedgerId));
    }

    [Theory]
    [InlineData(0, "Fund A allows 0 decimal places in shares. Change it on the security's page.")]
    [InlineData(1, "Fund A allows 1 decimal place in shares. Change it on the security's page.")]
    [InlineData(2, "Fund A allows 2 decimal places in shares. Change it on the security's page.")]
    public async Task The_refusal_says_what_the_editor_shows(int places, string message)
    {
        await using var rig = await RigAsync(places);

        var refused = await RefusedAsync(await PostAsync(rig, Buy(rig, 1.123m, 10m, 11.23m)));

        Assert.Equal(message, refused.GetProperty("detail").GetString());
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_edit_that_resends_a_stored_count_past_the_setting_passes_and_a_changed_count_is_judged(Boundary.Position p)
    {
        // Bought while the security allowed twelve places, one finer than the position's own,
        // then the setting is lowered to the position's: the stored count is past it.
        await using var rig = await RigAsync(12);
        var stored = OnePlaceFiner(p.Quantity);
        var headerId = await CreatedAsync(await PostAsync(rig, Buy(rig, stored, p.BuyPrice, p.Basis)));
        await rig.SetPlacesAsync(PlacesOf(p.Quantity));

        // A memo or date edit resends the count untouched.
        await AssertEditedAsync(await PatchAsync(rig, headerId,
            Edit(rig, stored, p.BuyPrice, p.Basis, postedAt: PostedAt.AddDays(1), payee: "Payee A")));
        Assert.Equal(stored, await StoredSharesAsync(headerId));

        // A changed count past the setting is refused, and the stored one stays.
        await RefusedAsync(await PatchAsync(rig, headerId, Edit(rig, stored + 1m / 1_000_000_000m, p.BuyPrice, p.Basis)));
        Assert.Equal(stored, await StoredSharesAsync(headerId));

        // A changed count at the setting is accepted.
        await AssertEditedAsync(await PatchAsync(rig, headerId, Edit(rig, p.Quantity, p.BuyPrice, p.Basis)));
        Assert.Equal(p.Quantity, await StoredSharesAsync(headerId));
    }

    [Fact]
    public async Task A_sale_is_judged_on_the_magnitude_of_its_typed_count()
    {
        await using var rig = await RigAsync(1);
        await CreatedAsync(await PostAsync(rig, Buy(rig, 10m, 10m, 100m)));

        await RefusedAsync(await PostAsync(rig, new()
        {
            BrokerageAccountId = rig.Brokerage.Id, Action = "sell", PostedAt = PostedAt.AddDays(1),
            SecurityId = rig.Security, Shares = -1.25m, Price = 10m, Amount = 12.5m,
        }));

        await CreatedAsync(await PostAsync(rig, new()
        {
            BrokerageAccountId = rig.Brokerage.Id, Action = "sell", PostedAt = PostedAt.AddDays(1),
            SecurityId = rig.Security, Shares = -1.5m, Price = 10m, Amount = 15m,
        }));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_count_the_editor_derived_is_not_judged_on_create_or_edit(Boundary.Position p)
    {
        await using var rig = await RigAsync(PlacesOf(p.Quantity));
        var finer = OnePlaceFiner(p.Quantity);

        var headerId = await CreatedAsync(await PostAsync(rig, Buy(rig, finer, p.BuyPrice, p.Basis, derived: true)));
        Assert.Equal(finer, await StoredSharesAsync(headerId));

        var other = finer + 1m / 1_000_000_000m;
        await AssertEditedAsync(await PatchAsync(rig, headerId, Edit(rig, other, p.BuyPrice, p.Basis, derived: true)));
        Assert.Equal(other, await StoredSharesAsync(headerId));
    }

    [Fact]
    public async Task A_typed_transfer_of_shares_is_judged_and_an_edit_that_resends_its_stored_count_passes()
    {
        await using var rig = await RigAsync(12);
        await CreatedAsync(await PostAsync(rig, Buy(rig, 10m, 10m, 100m)));

        CreateInvestmentTransactionRequest Move(decimal shares, int day = 3) => new()
        {
            BrokerageAccountId = rig.Brokerage.Id, Action = "transfer_shares", PostedAt = PostedAt.AddDays(day),
            SecurityId = rig.Security, Shares = shares, TransferAccountId = rig.Other.Id,
        };

        await rig.SetPlacesAsync(1);
        await RefusedAsync(await PostAsync(rig, Move(1.25m)));
        await rig.SetPlacesAsync(12);
        var moveId = await CreatedAsync(await PostAsync(rig, Move(1.25m)));
        await rig.SetPlacesAsync(1);

        PatchInvestmentTransactionRequest EditMove(decimal shares, DateTime at) => new()
        {
            BrokerageAccountId = rig.Brokerage.Id, Action = "transfer_shares", PostedAt = at,
            SecurityId = rig.Security, Shares = shares, TransferAccountId = rig.Other.Id,
        };

        // Moved to another day with the stored count: not a changed count.
        await AssertEditedAsync(await PatchAsync(rig, moveId, EditMove(1.25m, PostedAt.AddDays(4))));
        // A different count past the setting is judged; one at the setting passes.
        await RefusedAsync(await PatchAsync(rig, moveId, EditMove(1.75m, PostedAt.AddDays(4))));
        await AssertEditedAsync(await PatchAsync(rig, moveId, EditMove(1.5m, PostedAt.AddDays(4))));
    }

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task An_in_kind_conversion_carries_the_count_its_originals_had_whatever_the_setting_allows(Boundary.Position p)
    {
        // A sale and a buy of the position's count, made while twelve places were allowed;
        // the setting is then lowered to a place short of the count's, and the conversion
        // still moves exactly that count.
        await using var rig = await RigAsync(12);
        var count = OnePlaceFiner(p.Quantity);
        await CreatedAsync(await PostAsync(rig, Buy(rig, count, p.BuyPrice, p.Basis)));
        var sellAt = PostedAt.AddDays(10);
        var sell = await CreatedAsync(await PostAsync(rig, new()
        {
            BrokerageAccountId = rig.Brokerage.Id, Action = "sell", PostedAt = sellAt,
            SecurityId = rig.Security, Shares = -count, Price = p.SellPrice, Amount = p.Proceeds,
        }));
        await CreatedAsync(await PostAsync(rig, new()
        {
            BrokerageAccountId = rig.Brokerage.Id, Action = "transfer", PostedAt = sellAt,
            TransferAccountId = rig.Other.Id, Amount = -p.Proceeds,
        }));
        var buy = await CreatedAsync(await PostAsync(rig, new()
        {
            BrokerageAccountId = rig.Other.Id, Action = "buy", PostedAt = sellAt,
            SecurityId = rig.Security, Shares = count, Price = p.SellPrice, Amount = p.Proceeds,
        }));
        await rig.SetPlacesAsync(PlacesOf(p.Quantity));

        var result = await InKindConvert.ConvertAsync(Db, rig.Ledger, sell, buy);

        Assert.True(result.Ok, result.RefusalDetail);
        Assert.Equal(count, Assert.Single(result.Lots).Quantity);
    }

    private static CreateInvestmentTransactionRequest ReminderBody(Rig rig, decimal shares, Guid? security = null) => new()
    {
        BrokerageAccountId = rig.Brokerage.Id, Action = "buy", PostedAt = new DateTime(2026, 1, 1, 12, 0, 0, DateTimeKind.Utc),
        SecurityId = security ?? rig.Security, Shares = shares, Price = 10m, Amount = shares * 10m,
    };

    [Theory]
    [MemberData(nameof(Boundary.Positions), MemberType = typeof(Boundary))]
    public async Task A_stored_count_moved_to_another_security_is_judged_at_that_securitys_places(Boundary.Position p)
    {
        // The count is unchanged only on the security it was stored on: choosing another
        // security is a change of the count, so that security's limit applies to it.
        await using var rig = await RigAsync(12);
        var stored = OnePlaceFiner(p.Quantity);
        var headerId = await CreatedAsync(await PostAsync(rig, Buy(rig, stored, p.BuyPrice, p.Basis)));
        var fewer = await rig.Ledger.AddSecurityAsync("Fund B", "FNDB", shareDecimals: PlacesOf(p.Quantity));
        var roomy = await rig.Ledger.AddSecurityAsync("Fund C", "FNDC", shareDecimals: 12);
        PatchInvestmentTransactionRequest OnSecurity(Guid security) => new()
        {
            BrokerageAccountId = rig.Brokerage.Id, Action = "buy", PostedAt = PostedAt,
            SecurityId = security, Shares = stored, Price = p.BuyPrice, Amount = p.Basis,
        };

        var refused = await RefusedAsync(await PatchAsync(rig, headerId, OnSecurity(fewer)));
        Assert.Equal(fewer, refused.GetProperty("securityId").GetGuid());
        Assert.Equal(rig.Security, await StoredSecurityAsync(headerId));

        await AssertEditedAsync(await PatchAsync(rig, headerId, OnSecurity(roomy)));
        Assert.Equal(roomy, await StoredSecurityAsync(headerId));
    }

    private async Task<Guid?> StoredSecurityAsync(Guid headerId)
    {
        await using var db = Db.NewDbContext();
        return await db.TxnLegs.AsNoTracking()
            .Where(l => l.HeaderId == headerId && l.SecurityId != null)
            .Select(l => l.SecurityId).FirstAsync();
    }

    [Fact]
    public async Task A_reminders_stored_count_on_another_security_is_judged_at_that_securitys_places_on_edit_and_fire()
    {
        await using var rig = await RigAsync(12);
        var fewer = await rig.Ledger.AddSecurityAsync("Fund B", "FNDB", shareDecimals: 1);
        var created = await rig.Client.PostAsJsonAsync($"{rig.Root}/reminders/investment", new CreateInvestmentReminderRequest
        {
            Rrule = "FREQ=MONTHLY;BYMONTHDAY=1", StartDate = Occurrence, Transaction = ReminderBody(rig, 1.25m),
        });
        Assert.True(created.StatusCode == HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        var seriesId = (await created.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;

        // The template's count on its own security posts and saves; on a security that
        // allows fewer places the same count is a changed one.
        var edit = await rig.Client.PatchAsJsonAsync($"{rig.Root}/reminders/{seriesId}/investment",
            new EditInvestmentReminderRequest { Transaction = ReminderBody(rig, 1.25m, fewer) });
        await RefusedAsync(edit);
        var fire = await rig.Client.PostAsJsonAsync($"{rig.Root}/reminders/{seriesId}/fire/investment",
            new FireInvestmentReminderRequest { OccurrenceDate = Occurrence, Transaction = ReminderBody(rig, 1.25m, fewer) });
        await RefusedAsync(fire);
        var own = await rig.Client.PostAsJsonAsync($"{rig.Root}/reminders/{seriesId}/fire/investment",
            new FireInvestmentReminderRequest { OccurrenceDate = Occurrence, Transaction = ReminderBody(rig, 1.25m) });
        Assert.True(own.IsSuccessStatusCode, await own.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task An_investment_reminder_judges_a_typed_count_on_create_and_edit_and_its_fire_judges_only_a_changed_one()
    {
        await using var rig = await RigAsync(12);

        Task<HttpResponseMessage> CreateAsync(decimal shares) =>
            rig.Client.PostAsJsonAsync($"{rig.Root}/reminders/investment", new CreateInvestmentReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=1", StartDate = Occurrence, Transaction = ReminderBody(rig, shares),
            });
        Task<HttpResponseMessage> EditAsync(Guid id, decimal shares) =>
            rig.Client.PatchAsJsonAsync($"{rig.Root}/reminders/{id}/investment",
                new EditInvestmentReminderRequest { Transaction = ReminderBody(rig, shares) });
        Task<HttpResponseMessage> FireAsync(Guid id, decimal shares) =>
            rig.Client.PostAsJsonAsync($"{rig.Root}/reminders/{id}/fire/investment",
                new FireInvestmentReminderRequest { OccurrenceDate = Occurrence, Transaction = ReminderBody(rig, shares) });

        await rig.SetPlacesAsync(1);
        await RefusedAsync(await CreateAsync(1.25m));

        // Saved while the security allowed more, then the setting is lowered.
        await rig.SetPlacesAsync(12);
        var created = await CreateAsync(1.25m);
        Assert.True(created.StatusCode == HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        var seriesId = (await created.Content.ReadFromJsonAsync<ReminderDetail>())!.Id;
        await rig.SetPlacesAsync(1);

        // The saved count resent is not a changed count; another past the setting is.
        var kept = await EditAsync(seriesId, 1.25m);
        Assert.True(kept.IsSuccessStatusCode, await kept.Content.ReadAsStringAsync());
        await RefusedAsync(await EditAsync(seriesId, 1.75m));

        // The fire: a typed count past the setting is refused and writes nothing; the
        // template's own count, resent untouched, posts.
        await RefusedAsync(await FireAsync(seriesId, 1.75m));
        await using (var db = Db.NewServiceDbContext())
            Assert.Equal(0, await db.TxnHeaders.AsNoTracking()
                .CountAsync(h => h.RecurringTransactionId == seriesId && !h.IsRecurringTemplate));
        var fired = await FireAsync(seriesId, 1.25m);
        Assert.True(fired.IsSuccessStatusCode, await fired.Content.ReadAsStringAsync());
    }

    private const string Header =
        "Run Date,Action,Symbol,Description,Type,Price ($),Quantity,Commission ($),"
        + "Fees ($),Accrued Interest ($),Amount ($),Cash Balance ($),Settlement Date";

    [Fact]
    public async Task An_imported_count_keeps_the_brokers_places_and_accepting_the_row_with_it_passes()
    {
        // The import writes the figures the broker sent, whatever the security allows; the
        // row's count rides on it, and accepting the row sends that count back.
        await using var rig = await RigAsync(2);
        var csv = "\n\n" + Header + "\n"
            + "09/02/2026,YOU BOUGHT SAMPLE GROWTH FUND (SMPLX),SMPLX,SAMPLE GROWTH FUND,Cash,"
            + "13.0645,0.000765,,,,-0.01,999.99,\n"
            + "\nDate downloaded 09/11/2026 3:21 pm\n";
        var content = new MultipartFormDataContent();
        var body = new ByteArrayContent(Encoding.UTF8.GetBytes(csv));
        body.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        content.Add(body, "file", "History_for_Account_X.csv");
        content.Add(new StringContent(rig.Brokerage.Id.ToString()), "accountId");
        content.Add(new StringContent("fidelity"), "providerAccountId");
        var imported = await rig.Client.PostAsync($"{rig.Root}/ingest/fidelity/import", content);
        Assert.Equal(HttpStatusCode.OK, imported.StatusCode);

        await using var db = Db.NewDbContext();
        var row = await db.TxnHeaders.AsNoTracking()
            .SingleAsync(h => h.LedgerId == rig.Ledger.LedgerId && h.ProviderKey == "csv-fidelity");
        Assert.Equal(0.000765m, row.IngestShares);

        var accepted = await PatchAsync(rig, row.Id, new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Brokerage.Id, PostedAt = row.PostedAt, Action = "buy",
            SecurityId = rig.Security, Shares = 0.000765m, Price = 13.0645m, Amount = 0.01m,
        });
        await AssertEditedAsync(accepted);

        // The same row, with a count the import never carried, is a typed one.
        var another = await PatchAsync(rig, row.Id, new PatchInvestmentTransactionRequest
        {
            BrokerageAccountId = rig.Brokerage.Id, PostedAt = row.PostedAt, Action = "buy",
            SecurityId = rig.Security, Shares = 0.000766m, Price = 13.0645m, Amount = 0.01m,
        });
        await RefusedAsync(another);
    }
}
