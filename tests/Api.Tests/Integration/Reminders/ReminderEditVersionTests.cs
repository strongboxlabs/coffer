using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Contracts;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reminders;

/// <summary>
/// The edit version of a reminder series (ADR-0126) on every route that carries it, for both the
/// bank and the investment shape: a stale version is a 409 whose <c>current</c> is the stored
/// series and nothing is written (recurrence, template legs, skips, committed occurrences); a
/// success bumps exactly once; a missing version is a 422; and the user writes that race (skips and
/// fires, which take the ledger lock and then the occurrence slot lock) never answer a 500.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ReminderEditVersionTests : DatabaseTest
{
    public ReminderEditVersionTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static readonly DateOnly Slot = new(2026, 4, 1);

    private static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }

    private static HttpRequestMessage Delete(string url, long version)
    {
        var request = new HttpRequestMessage(HttpMethod.Delete, url);
        request.Headers.TryAddWithoutValidation("If-Match", $"\"{version}\"");
        return request;
    }

    private sealed record Bank(SyntheticLedger Ledger, HttpClient Client, Guid SeriesId, Guid BankId, Guid CatId)
    {
        public string Url => $"/api/ledgers/{Ledger.LedgerId}/reminders/{SeriesId}";

        public async Task<ReminderDetail> ReadAsync() => (await Client.GetFromJsonAsync<ReminderDetail>(Url))!;
    }

    private async Task<Bank> NewBankSeriesAsync(ApiFactory factory)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var bank = await ledger.AddBankAccountAsync("checking");
        var cat = await ledger.AddCategoryAsync("rent");
        var client = await ClientAsync(factory, ledger);
        var resp = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/reminders",
            new CreateReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=1",
                StartDate = new DateOnly(2026, 1, 1),
                Payee = "Rent",
                SourceAccountId = bank.Id,
                Postings = new[] { new TransactionPosting { CounterpartyAccountId = cat.Id, Amount = -1500m } },
            });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        return new Bank(ledger, client, (await resp.Content.ReadFromJsonAsync<ReminderDetail>())!.Id, bank.Id, cat.Id);
    }

    private sealed record Investment(SyntheticLedger Ledger, HttpClient Client, Guid SeriesId, Guid BrokerageId, Guid SecurityId)
    {
        public string Url => $"/api/ledgers/{Ledger.LedgerId}/reminders/{SeriesId}";

        public async Task<ReminderDetail> ReadAsync() => (await Client.GetFromJsonAsync<ReminderDetail>(Url))!;

        public CreateInvestmentTransactionRequest Buy(decimal shares, decimal price) => new()
        {
            BrokerageAccountId = BrokerageId, Action = "buy", SecurityId = SecurityId, Shares = shares, Price = price,
        };
    }

    private async Task<Investment> NewInvestmentSeriesAsync(ApiFactory factory)
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var brokerage = await ledger.AddInvestmentAccountAsync("brokerage");
        var security = await ledger.AddSecurityAsync("Index Fund A", "IDXA");
        var client = await ClientAsync(factory, ledger);
        var made = new Investment(ledger, client, Guid.Empty, brokerage.Id, security);
        var resp = await client.PostAsJsonAsync($"/api/ledgers/{ledger.LedgerId}/reminders/investment",
            new CreateInvestmentReminderRequest
            {
                Rrule = "FREQ=MONTHLY;BYMONTHDAY=15",
                StartDate = new DateOnly(2026, 1, 15),
                Transaction = made.Buy(10m, 100m),
            });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        return made with { SeriesId = (await resp.Content.ReadFromJsonAsync<ReminderDetail>())!.Id };
    }

    private static async Task<JsonElement> ErrorAsync(HttpResponseMessage response)
    {
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return doc.RootElement.Clone();
    }

    // ---- bank edit (PATCH /reminders/{id}) ----

    [Fact]
    public async Task A_bank_edit_bumps_once_and_a_stale_edit_is_refused_with_the_stored_series_and_writes_nothing()
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var s = await NewBankSeriesAsync(factory);
        using var client = s.Client;
        var opened = await s.ReadAsync();

        var ok = await client.PatchAsJsonAsync(s.Url, new EditReminderRequest
        {
            Version = opened.Version,
            Payee = "Rent B",
            Postings = new PatchReminderPostings
            {
                SourceAccountId = s.BankId,
                Items = [new TransactionPosting { CounterpartyAccountId = s.CatId, Amount = -1600m }],
            },
        });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var saved = await s.ReadAsync();
        Assert.Equal(opened.Version + 1, saved.Version);
        Assert.Equal("Rent B", saved.Payee);

        // A second tab that still holds the first version: recurrence, payee and legs all differ.
        var stale = await client.PatchAsJsonAsync(s.Url, new EditReminderRequest
        {
            Version = opened.Version,
            Rrule = "FREQ=MONTHLY;BYMONTHDAY=2",
            Payee = "Rent C",
            Postings = new PatchReminderPostings
            {
                SourceAccountId = s.BankId,
                Items = [new TransactionPosting { CounterpartyAccountId = s.CatId, Amount = -1m }],
            },
        });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var error = await ErrorAsync(stale);
        Assert.Equal("reminders-version-conflict", error.GetProperty("code").GetString());
        Assert.Equal(saved.Version, error.GetProperty("currentVersion").GetInt64());
        var current = error.GetProperty("current");
        Assert.Equal("Rent B", current.GetProperty("payee").GetString());
        Assert.Equal(saved.Version, current.GetProperty("version").GetInt64());

        var after = await s.ReadAsync();
        Assert.Equal(saved.Version, after.Version);
        Assert.Equal(saved.Payee, after.Payee);
        Assert.Equal(saved.Rrule, after.Rrule);
        Assert.Equal(saved.Legs.Select(l => l.Amount).Order(), after.Legs.Select(l => l.Amount).Order());
    }

    [Fact]
    public async Task A_bank_edit_without_a_version_is_a_422_and_writes_nothing()
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var s = await NewBankSeriesAsync(factory);
        using var client = s.Client;
        var before = await s.ReadAsync();

        var resp = await client.PatchAsJsonAsync(s.Url, new { payee = "Rent D" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
        Assert.Equal("reminders-version-required", (await ErrorAsync(resp)).GetProperty("code").GetString());
        var after = await s.ReadAsync();
        Assert.Equal(before.Version, after.Version);
        Assert.Equal(before.Payee, after.Payee);
    }

    // ---- investment edit (PATCH /reminders/{id}/investment) ----

    [Fact]
    public async Task An_investment_edit_bumps_once_and_a_stale_edit_is_refused_with_the_stored_series_and_writes_nothing()
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var s = await NewInvestmentSeriesAsync(factory);
        using var client = s.Client;
        var opened = await s.ReadAsync();

        var ok = await client.PatchAsJsonAsync($"{s.Url}/investment", new EditInvestmentReminderRequest
        {
            Version = opened.Version,
            Transaction = s.Buy(20m, 101m),
        });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        var saved = await s.ReadAsync();
        Assert.Equal(opened.Version + 1, saved.Version);
        Assert.Contains(saved.Legs, l => l.SecurityId == s.SecurityId && l.Quantity == 20m && l.UnitPrice == 101m);

        var stale = await client.PatchAsJsonAsync($"{s.Url}/investment", new EditInvestmentReminderRequest
        {
            Version = opened.Version,
            Rrule = "FREQ=MONTHLY;BYMONTHDAY=3",
            Transaction = s.Buy(1m, 1m),
        });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var error = await ErrorAsync(stale);
        Assert.Equal("reminders-version-conflict", error.GetProperty("code").GetString());
        Assert.Equal(saved.Version, error.GetProperty("currentVersion").GetInt64());
        Assert.Equal(saved.Version, error.GetProperty("current").GetProperty("version").GetInt64());

        var after = await s.ReadAsync();
        Assert.Equal(saved.Version, after.Version);
        Assert.Equal(saved.Rrule, after.Rrule);
        Assert.Contains(after.Legs, l => l.SecurityId == s.SecurityId && l.Quantity == 20m && l.UnitPrice == 101m);
        Assert.DoesNotContain(after.Legs, l => l.Quantity == 1m);
    }

    [Fact]
    public async Task An_investment_edit_without_a_version_is_a_422_and_writes_nothing()
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var s = await NewInvestmentSeriesAsync(factory);
        using var client = s.Client;
        var before = await s.ReadAsync();

        var resp = await client.PatchAsJsonAsync($"{s.Url}/investment", new { rrule = "FREQ=MONTHLY;BYMONTHDAY=4" });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, resp.StatusCode);
        Assert.Equal("reminders-version-required", (await ErrorAsync(resp)).GetProperty("code").GetString());
        Assert.Equal(before.Rrule, (await s.ReadAsync()).Rrule);
    }

    // ---- active, skip, unskip, fire ----

    [Fact]
    public async Task Skip_unskip_and_fire_check_the_version_and_a_stale_one_writes_nothing()
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var s = await NewBankSeriesAsync(factory);
        using var client = s.Client;
        var v0 = (await s.ReadAsync()).Version;

        async Task<int> ExceptionsAsync()
        {
            await using var db = Db.NewServiceDbContext();
            return await db.RecurringOccurrenceExceptions.AsNoTracking().CountAsync(e => e.RecurringTransactionId == s.SeriesId);
        }
        async Task<int> CommittedAsync()
        {
            await using var db = Db.NewServiceDbContext();
            return await db.TxnHeaders.AsNoTracking().CountAsync(h => h.RecurringTransactionId == s.SeriesId && !h.IsRecurringTemplate);
        }

        // skip: stale refused (no skip row), current bumps once.
        var staleSkip = await client.PostAsJsonAsync($"{s.Url}/skip", new SkipReminderRequest { OccurrenceDate = Slot, Version = v0 + 4 });
        Assert.Equal(HttpStatusCode.Conflict, staleSkip.StatusCode);
        Assert.Equal(0, await ExceptionsAsync());
        Assert.Equal(v0, (await s.ReadAsync()).Version);
        var skip = await client.PostAsJsonAsync($"{s.Url}/skip", new SkipReminderRequest { OccurrenceDate = Slot, Version = v0 });
        Assert.Equal(HttpStatusCode.OK, skip.StatusCode);
        var skipped = await ExceptionsAsync();
        Assert.True(skipped >= 1);
        var v1 = (await s.ReadAsync()).Version;
        Assert.Equal(v0 + 1, v1);

        // unskip: stale If-Match refused (the skip stays), current bumps once.
        using var staleUnskip = await client.SendAsync(Delete($"{s.Url}/skip?occurrenceDate={Slot:yyyy-MM-dd}", v0));
        Assert.Equal(HttpStatusCode.Conflict, staleUnskip.StatusCode);
        Assert.Equal(skipped, await ExceptionsAsync());
        using var unskip = await client.SendAsync(Delete($"{s.Url}/skip?occurrenceDate={Slot:yyyy-MM-dd}", v1));
        Assert.Equal(HttpStatusCode.OK, unskip.StatusCode);
        Assert.Equal(skipped - 1, await ExceptionsAsync());
        var v2 = (await s.ReadAsync()).Version;
        Assert.Equal(v1 + 1, v2);

        // fire: stale refused (nothing committed), current commits and bumps once.
        FireBankReminderRequest Fire(long version) => new()
        {
            Version = version, OccurrenceDate = Slot, SourceAccountId = s.BankId,
            Postings = [new TransactionPosting { CounterpartyAccountId = s.CatId, Amount = -1500m }],
        };
        var staleFire = await client.PostAsJsonAsync($"{s.Url}/fire/bank", Fire(v1));
        Assert.Equal(HttpStatusCode.Conflict, staleFire.StatusCode);
        Assert.Equal(0, await CommittedAsync());
        Assert.Equal(v2, (await s.ReadAsync()).Version);
        var fire = await client.PostAsJsonAsync($"{s.Url}/fire/bank", Fire(v2));
        Assert.Equal(HttpStatusCode.OK, fire.StatusCode);
        Assert.Equal(1, await CommittedAsync());
        Assert.Equal(v2 + 1, (await s.ReadAsync()).Version);

        // active: stale refused (still active), current bumps once.
        var v3 = (await s.ReadAsync()).Version;
        var staleActive = await client.PatchAsJsonAsync($"{s.Url}/active", new SetReminderActiveRequest { Active = false, Version = v2 });
        Assert.Equal(HttpStatusCode.Conflict, staleActive.StatusCode);
        Assert.True((await s.ReadAsync()).IsActive);
        var active = await client.PatchAsJsonAsync($"{s.Url}/active", new SetReminderActiveRequest { Active = false, Version = v3 });
        Assert.Equal(HttpStatusCode.NoContent, active.StatusCode);
        Assert.Equal(v3 + 1, (await s.ReadAsync()).Version);
    }

    [Fact]
    public async Task An_investment_fire_checks_the_version_and_a_stale_one_commits_nothing()
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var s = await NewInvestmentSeriesAsync(factory);
        using var client = s.Client;
        var v0 = (await s.ReadAsync()).Version;
        var slot = new DateOnly(2026, 4, 15);

        var stale = await client.PostAsJsonAsync($"{s.Url}/fire/investment",
            new FireInvestmentReminderRequest { Version = v0 + 2, OccurrenceDate = slot, Transaction = s.Buy(10m, 100m) });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("reminders-version-conflict", (await ErrorAsync(stale)).GetProperty("code").GetString());
        await using (var db = Db.NewServiceDbContext())
            Assert.Equal(0, await db.TxnHeaders.AsNoTracking().CountAsync(h => h.RecurringTransactionId == s.SeriesId && !h.IsRecurringTemplate));
        Assert.Equal(v0, (await s.ReadAsync()).Version);

        var ok = await client.PostAsJsonAsync($"{s.Url}/fire/investment",
            new FireInvestmentReminderRequest { Version = v0, OccurrenceDate = slot, Transaction = s.Buy(10m, 100m) });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(v0 + 1, (await s.ReadAsync()).Version);
    }

    // ---- lock ordering and races ----

    /// <summary>
    /// Skips and fires take the ledger lock first and the occurrence slot lock second, as every
    /// writer does. Several of them racing on one series with the version they all read: exactly one
    /// wins, the rest are refused as stale, and none is a deadlock, a timeout or a 500.
    /// </summary>
    [Fact]
    public async Task Racing_skips_and_a_fire_on_one_series_serialise_one_winner_and_no_server_error()
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var s = await NewBankSeriesAsync(factory);
        using var client = s.Client;
        var v0 = (await s.ReadAsync()).Version;

        var slots = Enumerable.Range(0, 6).Select(i => new DateOnly(2026, 4, 1).AddMonths(i)).ToList();
        var calls = slots.Select(slot => client.PostAsJsonAsync($"{s.Url}/skip",
                new SkipReminderRequest { OccurrenceDate = slot, Version = v0 }))
            .Append(client.PostAsJsonAsync($"{s.Url}/fire/bank", new FireBankReminderRequest
            {
                Version = v0, OccurrenceDate = Slot, SourceAccountId = s.BankId,
                Postings = [new TransactionPosting { CounterpartyAccountId = s.CatId, Amount = -1500m }],
            }))
            .ToList();
        var responses = await Task.WhenAll(calls);

        Assert.DoesNotContain(responses, r => (int)r.StatusCode >= 500);
        Assert.Equal(1, responses.Count(r => r.StatusCode == HttpStatusCode.OK));
        Assert.Equal(responses.Length - 1, responses.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        Assert.Equal(v0 + 1, (await s.ReadAsync()).Version);
    }

    /// <summary>
    /// The auto-post's bump is for a write that moves the cursor the editor loads (ADR-0126 D2): a
    /// fire that leaves the cursor on an earlier un-acted occurrence changes nothing the editor
    /// shows and bumps nothing; one that moves it bumps exactly once.
    /// </summary>
    [Fact]
    public async Task An_auto_post_bumps_the_series_only_when_it_moves_the_cursor()
    {
        await using var factory = new ApiFactory(Db).WithoutDevAuth().WithoutVersionFill();
        var s = await NewBankSeriesAsync(factory);
        using var client = s.Client;
        var opened = await s.ReadAsync();
        Assert.Equal(new DateOnly(2026, 1, 1), opened.NextDueDate);

        // March posts while January and February stay open: the cursor stays on January.
        var later = await ReminderCloneFire.FireAsync(Db, s.Ledger.LedgerId, s.SeriesId, new DateOnly(2026, 3, 1));
        Assert.Equal(Coffer.Api.Db.Repositories.RemindersRepository.FireOutcome.Ok, later.Outcome);
        var unmoved = await s.ReadAsync();
        Assert.Equal(opened.NextDueDate, unmoved.NextDueDate);
        Assert.Equal(opened.Version, unmoved.Version);

        // January posts: the cursor moves to February, and the series is bumped once.
        var first = await ReminderCloneFire.FireAsync(Db, s.Ledger.LedgerId, s.SeriesId, new DateOnly(2026, 1, 1));
        Assert.Equal(Coffer.Api.Db.Repositories.RemindersRepository.FireOutcome.Ok, first.Outcome);
        var moved = await s.ReadAsync();
        Assert.Equal(new DateOnly(2026, 2, 1), moved.NextDueDate);
        Assert.Equal(opened.Version + 1, moved.Version);

        // Posting the same slot again returns the committed header and writes nothing.
        var again = await ReminderCloneFire.FireAsync(Db, s.Ledger.LedgerId, s.SeriesId, new DateOnly(2026, 1, 1));
        Assert.Equal(first.HeaderId, again.HeaderId);
        Assert.Equal(moved.Version, (await s.ReadAsync()).Version);
    }
}
