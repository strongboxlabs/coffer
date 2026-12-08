using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

using Coffer.Api.Auth.Webauthn;
using Coffer.Api.Contracts;
using Coffer.Api.Db.Entities;
using Coffer.Api.Db.Repositories;
using Coffer.Api.Endpoints;
using Coffer.Api.Errors;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// <c>PUT /reports/pins/order</c> (ADR-0104 D2 and D3): a person's rail in the order
/// they dragged it to, the whole list at once.
/// </summary>
/// <remarks>
/// Over HTTP with a session cookie per person, since the claim is about whose rail moves:
/// a pin is per user, and the order one person sets is theirs alone.
/// </remarks>
[Collection(ApiCollection.Name)]
public sealed class ReportPinsOrderTests : DatabaseTest
{
    public ReportPinsOrderTests(PostgresFixture fixture, ITestOutputHelper output)
        : base(fixture, output)
    {
    }

    private static string Pins(Guid ledgerId) => $"/api/ledgers/{ledgerId}/reports/pins";

    private async Task<HttpClient> ClientForAsync(ApiFactory factory, Guid userId)
    {
        var (plaintext, hash) = SessionService.GenerateCookieValue();
        await using (var db = Db.NewServiceDbContext())
        {
            db.AuthSessions.Add(new SessionRow
            {
                Id = Guid.NewGuid(), UserId = userId, SessionHash = hash, ExpiresAt = DateTime.UtcNow.AddDays(1),
            });
            await db.SaveChangesAsync();
        }
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={plaintext}");
        return client;
    }

    private async Task<Guid> SaveAsync(SyntheticLedger ledger, Guid owner, string name, string visibility)
    {
        await using var db = Db.NewAppDbContextAsUser(owner);
        return (await new SavedReportsRepository(db, TimeProvider.System)
            .CreateAsync(ledger.LedgerId, owner, name, """{"measure":"Spending"}""", visibility)).Id;
    }

    /// <summary>Each pin of the rail as the order body names it: a saved report's id or a catalog key.</summary>
    private static async Task<List<string>> RailAsync(HttpClient client, Guid ledgerId) =>
        [.. (await client.GetFromJsonAsync<JsonElement>(Pins(ledgerId))).EnumerateArray()
            .Select(p => p.GetProperty("savedReportId").ValueKind == JsonValueKind.Null
                ? p.GetProperty("catalogKey").GetString()!
                : p.GetProperty("savedReportId").GetGuid().ToString())];

    private static object Entry(string pin) =>
        Guid.TryParse(pin, out var id) ? new { savedReportId = (Guid?)id } : new { catalogKey = pin };

    private static Task<HttpResponseMessage> PutOrderAsync(HttpClient client, Guid ledgerId, IEnumerable<string> pins) =>
        client.PutAsJsonAsync($"{Pins(ledgerId)}/order", new { pins = pins.Select(Entry).ToArray() });

    private static async Task PinAllAsync(HttpClient client, Guid ledgerId, params string[] pins)
    {
        foreach (var pin in pins)
        {
            var path = Guid.TryParse(pin, out _) ? $"saved/{pin}" : $"catalog/{pin}";
            Assert.Equal(HttpStatusCode.NoContent, (await client.PutAsync($"{Pins(ledgerId)}/{path}", null)).StatusCode);
        }
    }

    [Fact]
    public async Task The_rail_takes_the_order_given_saved_and_catalog_pins_alike_and_keeps_it()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var groceries = (await SaveAsync(ledger, ledger.UserId, "Groceries", "private")).ToString();
        var dining = (await SaveAsync(ledger, ledger.UserId, "Dining", "private")).ToString();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        await PinAllAsync(owner, ledger.LedgerId, groceries, "income-and-expenses", dining, "net-worth");

        var moved = await PutOrderAsync(owner, ledger.LedgerId, ["net-worth", dining, groceries, "income-and-expenses"]);

        Assert.Equal(HttpStatusCode.NoContent, moved.StatusCode);
        Assert.Equal(["net-worth", dining, groceries, "income-and-expenses"], await RailAsync(owner, ledger.LedgerId));

        // A pin added after it goes to the end, as before: the order set stays.
        var transit = (await SaveAsync(ledger, ledger.UserId, "Transit", "private")).ToString();
        await PinAllAsync(owner, ledger.LedgerId, transit);
        Assert.Equal(["net-worth", dining, groceries, "income-and-expenses", transit], await RailAsync(owner, ledger.LedgerId));
    }

    /// <summary>The order refused as not the rail as it is now: the 422 the rail dispatches on,
    /// with the sentence it shows.</summary>
    private static async Task AssertStaleAsync(HttpResponseMessage refused, string what)
    {
        Assert.True(refused.StatusCode == HttpStatusCode.UnprocessableEntity, $"{what} got {refused.StatusCode}");
        Assert.Equal("application/problem+json", refused.Content.Headers.ContentType?.MediaType);
        var problem = await refused.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(BusinessError.Codes.ReportPinsOrderStale, problem.GetProperty("code").GetString());
        Assert.Equal(SavedReportsEndpoints.PinsOrderStaleDetail, problem.GetProperty("detail").GetString());
    }

    [Fact]
    public async Task A_list_that_is_not_exactly_the_rail_is_refused_as_stale_and_moves_nothing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var first = (await SaveAsync(ledger, ledger.UserId, "Report A", "private")).ToString();
        var second = (await SaveAsync(ledger, ledger.UserId, "Report B", "private")).ToString();
        var unpinned = (await SaveAsync(ledger, ledger.UserId, "Unpinned", "private")).ToString();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        await PinAllAsync(owner, ledger.LedgerId, first, second, "income-and-expenses");
        var before = await RailAsync(owner, ledger.LedgerId);

        string[][] wrong =
        [
            [second, first],                                              // one left out
            [second, first, "income-and-expenses", unpinned],             // one not pinned
            [second, first, "income-and-expenses", "net-worth"],          // a catalog key not pinned
            [second, second, "income-and-expenses"],                      // one twice, one left out
            [second, first, "income-and-expenses", second],               // one twice
            [second, first, Guid.NewGuid().ToString()],                   // an id that is nothing
            [],
        ];
        foreach (var list in wrong)
        {
            await AssertStaleAsync(await PutOrderAsync(owner, ledger.LedgerId, list), $"[{string.Join(", ", list)}]");
            Assert.Equal(before, await RailAsync(owner, ledger.LedgerId));
        }

        // Malformed entries: both ids, neither, a null entry, no list.
        foreach (var body in new[]
                 {
                     $$"""{"pins": [{"savedReportId": "{{first}}", "catalogKey": "income-and-expenses"}]}""",
                     """{"pins": [{}]}""",
                     """{"pins": [null]}""",
                     """{}""",
                 })
        {
            var refused = await owner.PutAsync($"{Pins(ledger.LedgerId)}/order",
                new StringContent(body, Encoding.UTF8, "application/json"));
            Assert.True(refused.StatusCode == HttpStatusCode.BadRequest, $"{body} got {refused.StatusCode}");
        }
        Assert.Equal(before, await RailAsync(owner, ledger.LedgerId));
    }

    [Fact]
    public async Task One_persons_order_leaves_another_persons_rail_alone_and_cannot_name_their_pins()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var member = await ledger.AddMemberAsync("viewer");
        var shared = (await SaveAsync(ledger, ledger.UserId, "Household", "ledger")).ToString();
        var theirs = (await SaveAsync(ledger, member, "Their own", "private")).ToString();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        using var other = await ClientForAsync(factory, member);
        await PinAllAsync(owner, ledger.LedgerId, shared, "income-and-expenses");
        await PinAllAsync(other, ledger.LedgerId, "income-and-expenses", shared, theirs);
        var theirRail = await RailAsync(other, ledger.LedgerId);

        Assert.Equal(HttpStatusCode.NoContent,
            (await PutOrderAsync(owner, ledger.LedgerId, ["income-and-expenses", shared])).StatusCode);

        Assert.Equal(["income-and-expenses", shared], await RailAsync(owner, ledger.LedgerId));
        Assert.Equal(theirRail, await RailAsync(other, ledger.LedgerId));

        // The member's own pin is not in the owner's rail, so naming it is a list that is not
        // the owner's.
        await AssertStaleAsync(
            await PutOrderAsync(owner, ledger.LedgerId, ["income-and-expenses", shared, theirs]), "another's pin");
        Assert.Equal(theirRail, await RailAsync(other, ledger.LedgerId));
    }

    /// <summary>
    /// A pin that goes after the order read the rail and before it saved (unpinned in another
    /// tab, its report deleted) refuses the order as stale rather than failing it, and
    /// nothing moves. The pin that goes keeps its place in the new order, so it is the
    /// write of a pin whose place did not change that finds it gone.
    /// </summary>
    [Fact]
    public async Task A_pin_that_goes_while_the_order_is_saved_refuses_the_order_and_moves_nothing()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var first = await SaveAsync(ledger, ledger.UserId, "Report A", "private");
        var second = await SaveAsync(ledger, ledger.UserId, "Report B", "private");
        await using (var factory = new ApiFactory(Db).WithoutDevAuth())
        {
            using var owner = await ClientForAsync(factory, ledger.UserId);
            await PinAllAsync(owner, ledger.LedgerId, first.ToString(), "income-and-expenses", second.ToString());
        }

        bool moved;
        await using (var db = Db.NewRequestDbContextAsUser(ledger.UserId, new BeforeSave(async () =>
                     {
                         await using var other = Db.NewServiceDbContext();
                         Assert.Equal(1, await other.ReportPins
                             .Where(p => p.LedgerId == ledger.LedgerId && p.SavedReportId == second)
                             .ExecuteDeleteAsync());
                     })))
        {
            moved = await new ReportPinsRepository(db, TimeProvider.System).ReorderAsync(
                ledger.LedgerId, ledger.UserId,
                [new PinOrderEntry { CatalogKey = "income-and-expenses" }, new PinOrderEntry { SavedReportId = first },
                 new PinOrderEntry { SavedReportId = second }]);
        }

        Assert.False(moved);
        await using var read = Db.NewAppDbContextAsUser(ledger.UserId);
        var rail = await new ReportPinsRepository(read, TimeProvider.System).ListAsync(ledger.LedgerId);
        Assert.Equal([first.ToString(), "income-and-expenses"],
            rail.Select(p => p.SavedReportId?.ToString() ?? p.CatalogKey!));
    }

    /// <summary>Runs <paramref name="act"/> once, as the first save of its context begins.</summary>
    private sealed class BeforeSave(Func<Task> act) : SaveChangesInterceptor
    {
        private bool _done;

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (!_done)
            {
                _done = true;
                await act();
            }
            return await base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    [Fact]
    public async Task A_pin_hidden_by_an_unshared_report_is_not_named_and_comes_back_at_the_end()
    {
        var ledger = await SyntheticLedger.CreateAsync(Db);
        var member = await ledger.AddMemberAsync("viewer");
        var sharedThenNot = await SaveAsync(ledger, ledger.UserId, "Household", "ledger");
        var theirs = (await SaveAsync(ledger, member, "Their own", "private")).ToString();
        await using var factory = new ApiFactory(Db).WithoutDevAuth();
        using var owner = await ClientForAsync(factory, ledger.UserId);
        using var other = await ClientForAsync(factory, member);
        await PinAllAsync(other, ledger.LedgerId, sharedThenNot.ToString(), theirs, "income-and-expenses");

        Assert.Equal(HttpStatusCode.OK, (await owner.PatchAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/reports/saved/{sharedThenNot}", new { visibility = "private" })).StatusCode);
        Assert.Equal([theirs, "income-and-expenses"], await RailAsync(other, ledger.LedgerId));

        // The rail the member sees is the whole list they must send.
        Assert.Equal(HttpStatusCode.NoContent,
            (await PutOrderAsync(other, ledger.LedgerId, ["income-and-expenses", theirs])).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await owner.PatchAsJsonAsync(
            $"/api/ledgers/{ledger.LedgerId}/reports/saved/{sharedThenNot}", new { visibility = "ledger" })).StatusCode);
        Assert.Equal(["income-and-expenses", theirs, sharedThenNot.ToString()], await RailAsync(other, ledger.LedgerId));
    }
}
