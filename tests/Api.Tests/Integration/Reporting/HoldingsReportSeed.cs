using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

using Coffer.Api.Db.Entities;
using Coffer.Api.Tests.Integration.Infra;

namespace Coffer.Api.Tests.Integration.Reporting;

/// <summary>
/// A synthetic portfolio, its holdings as at 2026-10-31, seeded through
/// real trades so the as-of feeders replay legs as they do in production: a taxable
/// Brokerage and a Retirement Account, five securities, US Total Market Index held in both
/// in four lots, priced at feed closes dated 2026-10-30, and the Brokerage's cash left after
/// its buys. Invented figures only.
/// </summary>
internal sealed record HoldingsReportSeed(
    SyntheticLedger Ledger,
    AccountRow Bank,
    AccountRow Brokerage,
    AccountRow Retirement,
    Guid UsTotal,
    Guid LargeCap,
    Guid International,
    Guid BondIndex,
    Guid MoneyMarket)
{
    /// <summary>The caller's today in every request.</summary>
    public const string Today = "2026-11-28";

    public static DateTime Utc(int y, int m, int d) => new(y, m, d, 0, 0, 0, DateTimeKind.Utc);

    public static async Task<HoldingsReportSeed> CreateAsync(TestDatabase db)
    {
        var ledger = await SyntheticLedger.CreateAsync(db);
        var bank = await ledger.AddBankAccountAsync("Everyday Checking");
        var brokerage = await ledger.AddInvestmentAccountAsync("Brokerage");
        var retirement = await ledger.AddInvestmentAccountAsync("Retirement Account");
        var bh = brokerage.HoldingsAccountId!.Value;
        var rh = retirement.HoldingsAccountId!.Value;

        var usTotal = await ledger.AddSecurityAsync("US Total Market Index", "USTM", assetClass: "equity");
        var largeCap = await ledger.AddSecurityAsync("Large-Cap Stock B", "LCSB", assetClass: "equity");
        var international = await ledger.AddSecurityAsync("International Index", "INTL", assetClass: "equity");
        var bond = await ledger.AddSecurityAsync("Bond Index", "BNDX", assetClass: "fixed_income");
        var moneyMarket = await ledger.AddSecurityAsync("Money Market Fund", "MMKT", assetClass: "cash");
        await ClassifyAsync(db, usTotal, "us", "mutual_fund");
        await ClassifyAsync(db, largeCap, "us", "stock");
        await ClassifyAsync(db, international, "developed_ex_us", "etf");
        await ClassifyAsync(db, bond, "us", "mutual_fund");
        await ClassifyAsync(db, moneyMarket, "us", "money_market");

        // Cash in: the Brokerage keeps some cash after its buys, the Retirement Account none.
        await ledger.AddTransactionPairAsync(brokerage.Id, bank.Id, 43_217.10m, Utc(2020, 1, 2));
        await ledger.AddTransactionPairAsync(retirement.Id, bank.Id, 85_502.50m, Utc(2020, 1, 2));

        // US Total Market Index: four lots across the two accounts (the lots drill's case).
        await ledger.AddInvestmentBuyAsync(retirement.Id, rh, usTotal, 200m, 101m, Utc(2020, 9, 10));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, bh, usTotal, 120m, 98.75m, Utc(2021, 3, 15));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, bh, usTotal, 90m, 139m, Utc(2023, 6, 2));
        await ledger.AddInvestmentBuyAsync(retirement.Id, rh, usTotal, 180m, 120m, Utc(2026, 2, 20));
        // Large-Cap Stock B: two buys at slightly different prices.
        await ledger.AddInvestmentBuyAsync(brokerage.Id, bh, largeCap, 40m, 172m, Utc(2024, 5, 6));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, bh, largeCap, 5m, 172.10m, Utc(2025, 1, 7));
        await ledger.AddInvestmentBuyAsync(brokerage.Id, bh, international, 300m, 30.04m, Utc(2022, 4, 4));
        await ledger.AddInvestmentBuyAsync(retirement.Id, rh, bond, 3_950m, 10.20m, Utc(2021, 8, 2));
        await ledger.AddInvestmentBuyAsync(retirement.Id, rh, moneyMarket, 3_412.5m, 1m, Utc(2025, 6, 2));

        var close = Utc(2026, 10, 30);
        await ledger.AddSecurityPriceAsync(usTotal, 148.20m, close);
        await ledger.AddSecurityPriceAsync(largeCap, 212.64m, close);
        await ledger.AddSecurityPriceAsync(international, 31.05m, close);
        await ledger.AddSecurityPriceAsync(bond, 9.87m, close);
        await ledger.AddSecurityPriceAsync(moneyMarket, 1m, close);

        return new HoldingsReportSeed(ledger, bank, brokerage, retirement, usTotal, largeCap, international, bond, moneyMarket);
    }

    /// <summary>Sets a security's region and vehicle, which the catalog seed leaves unset.</summary>
    public static async Task ClassifyAsync(TestDatabase db, Guid securityId, string? region, string? vehicle)
    {
        await using var ctx = db.NewDbContext();
        await ctx.Securities.Where(s => s.Id == securityId)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Region, region).SetProperty(x => x.VehicleType, vehicle));
    }

    /// <summary>A client signed in as the ledger's owner.</summary>
    public static async Task<HttpClient> ClientAsync(ApiFactory factory, SyntheticLedger ledger)
    {
        var cookie = await ledger.IssueSessionCookieAsync();
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        client.DefaultRequestHeaders.Add("Cookie", $"__Host-coffer.session={cookie}");
        return client;
    }
}
