using System.ComponentModel;
using System.Reflection;
using System.Text.Json;

using ModelContextProtocol.Server;

using Coffer.Api.Contracts;
using Coffer.Api.Mcp;

namespace Coffer.Api.Tests.Unit.Mcp;

/// <summary>
/// What <c>list_saved_reports</c> says a saved report asks: the card's own words
/// (<c>describeSpec.ts</c>), said by the server.
/// </summary>
/// <remarks>
/// <para>The cases are the SPA describer's own (<c>describeSpec.test.ts</c>), with the
/// expected text it gives, so the two say one report the same way. The one difference is an
/// amount bound, which the server writes with the currency's code where the browser prints
/// its locale's symbol. Every name is invented.</para>
/// <para>Each spec is read from stored JSON through <see cref="SavedReportQuestion"/>, the
/// reader <c>run_saved_report</c> uses, so a sparse spec is described with the defaults it
/// runs with.</para>
/// </remarks>
public sealed class SavedReportDescriberTests
{
    private static readonly Guid Ledger = Guid.Parse("6f1c2a9e-0000-4000-8000-000000000001");
    private static readonly Guid TagA = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000aa");
    private static readonly Guid TagB = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000bb");
    private static readonly Guid Gone = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000cc");
    private static readonly Guid Checking = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000d1");
    private static readonly Guid Card = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000d2");
    private static readonly Guid CategoryA = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000e1");
    private static readonly Guid CategoryA1 = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000e2");
    private static readonly Guid CategoryB = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000e3");

    private static AccountSummary Account(Guid id, string name, string type = "bank", Guid? parent = null, string currency = "USD") =>
        new(id, Ledger, parent, name, type, type == "category" ? "expense" : null, currency,
            true, false, null, 0, null, false, null, null, CountsInNetWorth: true);

    private static readonly AccountSummary[] Accounts =
    [
        Account(Checking, "Account A"),
        Account(Card, "Card B", "credit_card"),
        Account(CategoryA, "Category A", "category"),
        Account(CategoryA1, "Category A1", "category", CategoryA),
        Account(CategoryB, "Category B", "category"),
    ];

    private static readonly TagDto[] Tags = [new(TagA, "Tag A", null, 3, 3), new(TagB, "Tag B", null, 1, 1)];

    private static readonly SavedReportNames Read = new(Accounts, Tags, "USD");

    /// <summary>The SPA test's base spec, Last 12 months by category, monthly.</summary>
    private const string Base =
        """ "measure":"Spending","groupBy":"Category","bucket":"Month","dateMode":"Sliding","windowCount":12,"windowUnit":"Month","windowAlign":true """;

    private static string Describe(string json, SavedReportNames? names = null)
    {
        using var doc = JsonDocument.Parse(json);
        Assert.Null(SavedReportQuestion.Read(Ledger, doc.RootElement, out var question));
        return SavedReportDescriber.Describe(question!, names ?? Read);
    }

    private static string Spec(string extra = "") => "{" + Base + (extra.Length > 0 ? "," + extra : "") + "}";

    [Fact]
    public void Names_the_measure_the_grouping_and_the_period_in_the_words_the_controls_use()
    {
        Assert.Equal("Expenses · by category · monthly · last 12 months", Describe(Spec()));
        Assert.Equal("Both · by income vs expense · quarterly · last 12 months",
            Describe("""{"measure":"Net","groupBy":"CategoryKind","bucket":"Quarter","windowCount":12}"""));
        Assert.Equal("Income · by payee · yearly · last 12 months",
            Describe("""{"measure":"Income","groupBy":"Payee","bucket":"Year"}"""));
        Assert.Equal("Expenses · by category · daily · last 12 months", Describe("""{"bucket":"Day"}"""));
        Assert.Equal("Expenses · by category · last 12 months", Describe("""{"bucket":"None"}"""));
    }

    [Fact]
    public void A_sparse_spec_reads_with_the_one_default_set()
    {
        // Nothing stored: Expenses by category, monthly, the last 12 months.
        Assert.Equal("Expenses · by category · monthly · last 12 months", Describe("{}"));
    }

    [Fact]
    public void Names_the_filters_straight_after_what_is_counted()
    {
        Assert.Equal("Expenses · tagged Tag A · by category · monthly · last 12 months",
            Describe(Spec($""" "tagIds":["{TagA}"] """)));
        // A legacy tagId reads as one tag.
        Assert.Equal("Expenses · tagged Tag A · by category · monthly · last 12 months",
            Describe(Spec($""" "tagId":"{TagA}" """)));
        Assert.Equal("Expenses · filtered on a tag that no longer exists · by category · monthly · last 12 months",
            Describe(Spec($""" "tagIds":["{Gone}"] """)));
        Assert.Equal("Expenses · from Account A or Card B · by category · quarterly · year to date",
            Describe($$"""{"bucket":"Quarter","windowCount":1,"windowUnit":"Year","accountIds":["{{Checking}}","{{Card}}"]}"""));
        Assert.Equal("Expenses · in Category A/Category A1 · by category · monthly · last 12 months",
            Describe(Spec($""" "categoryIds":["{CategoryA1}"] """)));
    }

    [Fact]
    public void Says_each_filter_in_the_popovers_terms_in_one_fixed_order()
    {
        Assert.Equal(
            "Expenses · in Category B or Category A · from Account A · payee Payee A, Payee B or Payee C · tagged Tag A"
            + " · amount 10.00 USD to 250.50 USD · matching \"refund\" · not cleared · by category · monthly · last 12 months",
            Describe(Spec(
                $""" "accountIds":["{Checking}"],"categoryIds":["{CategoryB}","{CategoryA}"],"payees":["Payee A","Payee B","Payee C"],"tagIds":["{TagA}"],"minAmount":10,"maxAmount":250.5,"text":"refund","cleared":"NotCleared" """)));
    }

    [Fact]
    public void Takes_in_no_payee_and_untagged_as_values_of_their_filters()
    {
        Assert.Contains("· payee Payee A or no payee ·", Describe(Spec(""" "payees":["Payee A"],"noPayee":true """)));
        Assert.Contains("· no payee ·", Describe(Spec(""" "noPayee":true """)));
        Assert.Contains("· tagged Tag A or untagged ·", Describe(Spec($""" "tagIds":["{TagA}"],"untagged":true """)));
        Assert.Contains("· untagged ·", Describe(Spec(""" "untagged":true """)));
    }

    [Fact]
    public void Says_an_open_amount_range_by_its_one_bound_bare_when_the_ledger_holds_several_currencies()
    {
        Assert.Contains("· amount 100.00 USD or more ·", Describe(Spec(""" "minAmount":100 """)));
        Assert.Contains("· amount up to 40.00 USD ·", Describe(Spec(""" "maxAmount":40 """)));
        // A Japanese yen ledger prints whole yen; a ledger with an account in another
        // currency prints the bare number, compared in each posting's own currency.
        Assert.Contains("· amount 1,500 JPY or more ·", Describe(
            Spec(""" "minAmount":1500 """), new SavedReportNames([Account(Checking, "Account A", currency: "JPY")], [], "JPY")));
        Assert.Contains("· amount 100 or more ·", Describe(
            Spec(""" "minAmount":100 """), new SavedReportNames([.. Accounts, Account(Gone, "Account E", currency: "EUR")], [], "USD")));
    }

    [Fact]
    public void Says_what_is_gone_beside_what_is_named_and_never_names_an_account_as_a_category()
    {
        Assert.Contains("· from Account A or an account that no longer exists ·",
            Describe(Spec($""" "accountIds":["{Checking}","{Gone}"] """)));
        Assert.Contains("· filtered on 2 categories that no longer exist ·",
            Describe(Spec($""" "categoryIds":["{Gone}","{Guid.Empty}"] """)));
        Assert.Contains("· filtered on a category that no longer exists · filtered on an account that no longer exists ·",
            Describe(Spec($""" "accountIds":["{CategoryB}"],"categoryIds":["{Checking}"] """)));
    }

    [Fact]
    public void Says_a_fixed_range_by_the_last_day_it_includes_and_a_whole_period_as_that_period()
    {
        static string Fixed(string from, string to) =>
            $$"""{"measure":"Spending","groupBy":"Category","bucket":"Month","dateMode":"Static","from":"{{from}}","to":"{{to}}"}""";

        Assert.Equal("Expenses · by category · monthly · 2025-01-15 → 2025-03-31",
            Describe(Fixed("2025-01-15T00:00:00Z", "2025-04-01T00:00:00Z")));
        Assert.Equal("Expenses · by category · monthly · 2025", Describe(Fixed("2025-01-01T00:00:00Z", "2026-01-01T00:00:00Z")));
        Assert.Equal("Expenses · by category · monthly · 2025-Q3", Describe(Fixed("2025-07-01T00:00:00Z", "2025-10-01T00:00:00Z")));
        Assert.Equal("Both · by category · 2025-03", Describe(
            """{"measure":"Net","groupBy":"Category","bucket":"None","dateMode":"Static","from":"2025-03-01T00:00:00Z","to":"2025-04-01T00:00:00Z","rollup":true}"""));
        Assert.Equal("Expenses · by category · monthly · all time",
            Describe("""{"dateMode":"Static"}"""));
    }

    [Fact]
    public void Reads_a_sliding_window_by_its_preset_or_by_what_it_is()
    {
        Assert.Equal("Expenses · by category · monthly · last quarter",
            Describe("""{"windowCount":1,"windowUnit":"Quarter","windowComplete":true}"""));
        Assert.EndsWith("· last 30 days", Describe("""{"windowCount":30,"windowUnit":"Day","windowAlign":false}"""));
        Assert.EndsWith("· month to date", Describe("""{"windowCount":1}"""));
        Assert.EndsWith("· last 6 months", Describe("""{"windowCount":6}"""));
        Assert.EndsWith("· last 6 months (to the day)", Describe("""{"windowCount":6,"windowAlign":false}"""));
        Assert.EndsWith("· last 3 complete months", Describe("""{"windowCount":3,"windowComplete":true}"""));
        Assert.EndsWith("· yesterday", Describe("""{"windowCount":1,"windowUnit":"Day","windowComplete":true}"""));
    }

    [Fact]
    public void Ends_with_the_comparison_and_the_date_basis_after_the_range_they_qualify()
    {
        Assert.Equal("Expenses · by category · monthly · last 12 months · vs previous period",
            Describe(Spec(""" "compare":"PreviousPeriod" """)));
        Assert.Equal("Expenses · by category · monthly · last 12 months · by tax date · vs previous year",
            Describe(Spec(""" "compare":"PreviousYear","dateBasis":"Tax" """)));
        Assert.Equal("Expenses · by category · monthly · last 12 months",
            Describe(Spec(""" "dateBasis":"Posted" """)));
    }

    [Fact]
    public void A_transactions_report_opens_with_what_it_lists_then_its_filters_and_range()
    {
        static string List(string extra = "") =>
            """{"kind":"transactions","dateMode":"Sliding","windowCount":3""" + (extra.Length > 0 ? "," + extra : "") + "}";

        Assert.Equal("Every transaction · last 3 months", Describe(List()));
        Assert.Equal("Expenses · in Category B · from Account A or Card B · 2026-Q3", Describe(
            $$"""{"kind":"transactions","kinds":["Expense"],"categoryIds":["{{CategoryB}}"],"accountIds":["{{Checking}}","{{Card}}"],"dateMode":"Static","from":"2026-07-01T00:00:00Z","to":"2026-10-01T00:00:00Z"}"""));
        Assert.Equal("Income and transfers · last 3 months · by tax date",
            Describe(List(""" "kinds":["Transfer","Income"],"dateBasis":"Tax" """)));
        Assert.Equal("Expenses, income and transfers · last 3 months",
            Describe(List(""" "kinds":["Expense","Income","Transfer"] """)));
    }

    [Fact]
    public void A_returns_report_says_its_accounts_interval_range_and_benchmark()
    {
        // Every brokerage, since inception by month, unless the spec says otherwise.
        Assert.Equal("Returns · monthly · since inception", Describe("""{"kind":"returns"}"""));
        Assert.Equal("Returns · quarterly · last 3 years · vs VT",
            Describe("""{"kind":"returns","bucket":"Quarter","dateMode":"Sliding","windowCount":3,"windowUnit":"Year","benchmark":"VT"}"""));
        // The Gain chart draws no benchmark; the Index chart and the table compare with it.
        Assert.Equal("Returns · yearly · 2025", Describe(
            """{"kind":"returns","bucket":"Year","returnsShow":"gain","benchmark":"VT","dateMode":"Static","from":"2025-01-01T00:00:00Z","to":"2026-01-01T00:00:00Z"}"""));
        Assert.Equal("Returns · monthly · since inception · vs VT",
            Describe("""{"kind":"returns","view":"table","returnsShow":"gain","benchmark":"VT"}"""));
        // A day is no interval: the month the app draws.
        Assert.Equal("Returns · monthly · since inception", Describe("""{"kind":"returns","bucket":"Day"}"""));
        // The accounts it follows, after the report's name.
        Assert.Equal("Returns · Brokerage, Retirement Account and Account A · monthly · since inception",
            Kind($$"""{"kind":"returns","accountIds":["{{Brokerage}}","{{Retirement}}","{{Checking}}"]}"""));
    }

    [Fact]
    public void A_returns_report_reads_the_account_keys_it_replaced()
    {
        // A legacy accountId is the one account it follows, alone; a legacy includeAccounts
        // is "show each account", only beside no account.
        Assert.Equal("Returns · Brokerage · monthly · since inception",
            Kind($$"""{"kind":"returns","accountId":"{{Brokerage}}","includeAccounts":true}"""));
        AssertReturns($$"""{"kind":"returns","accountId":"{{Brokerage}}","includeAccounts":true}""", [Brokerage], each: false);
        AssertReturns("""{"kind":"returns","includeAccounts":true}""", null, each: true);
        AssertReturns("""{"kind":"returns","includeAccounts":"false"}""", null, each: false);
        // Absent is now off: migration 308 wrote "showEachAccount" into every stored spec
        // that relied on the old default.
        AssertReturns("""{"kind":"returns"}""", null, each: false);
        // The new keys win over the legacy ones.
        AssertReturns(
            $$"""{"kind":"returns","accountIds":["{{Retirement}}"],"accountId":"{{Brokerage}}","showEachAccount":true,"includeAccounts":false}""",
            [Retirement], each: true);
    }

    private static void AssertReturns(string json, Guid[]? accountIds, bool each)
    {
        using var doc = JsonDocument.Parse(json);
        Assert.Null(SavedReportQuestion.Read(Ledger, doc.RootElement, out var question));
        Assert.Equal(SavedReportQuestion.Returns, question!.Kind);
        Assert.Equal(accountIds, question.AccountIds);
        Assert.Equal(each, question.ShowEachAccount);
    }

    // ---- Reports PR 2: the seven kinds (ADR-0118). The sentences are the report
    // subtitles (ADR-0118, "Describing a report"), with today 2026-11-28; the SPA's
    // describeSpec says them the same way. ----

    private static readonly Guid Brokerage = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000f1");
    private static readonly Guid Retirement = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000f2");
    private static readonly Guid Mortgage = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000f3");
    private static readonly Guid StockB = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000a5");
    private static readonly Guid International = Guid.Parse("6f1c2a9e-0000-4000-8000-0000000000a6");
    private static readonly DateOnly Today = new(2026, 11, 28);

    private static readonly SavedReportNames Household = new(
        [
            .. Accounts,
            Account(Brokerage, "Brokerage", "investment"),
            Account(Retirement, "Retirement Account", "investment"),
            Account(Mortgage, "Home Mortgage", "loan"),
        ],
        [],
        "USD",
        [(StockB, "Large-Cap Stock B"), (International, "International Index")]);

    private static string Kind(string json, DateOnly? today = null)
    {
        using var doc = JsonDocument.Parse(json);
        Assert.Null(SavedReportQuestion.Read(Ledger, doc.RootElement, out var question));
        return SavedReportDescriber.Describe(question!, Household, today ?? Today);
    }

    /// <summary>Year to date, as the catalog opens Net worth, Capital gains and Investment
    /// income.</summary>
    private const string Ytd = """ "dateMode":"Sliding","windowCount":1,"windowUnit":"Year","windowAlign":true """;

    /// <summary>The aggregation's keys a new kind's spec carries as inert placeholders.</summary>
    private const string Placeholders = """ "measure":"Spending","groupBy":"Category" """;

    [Fact]
    public void Says_each_kinds_sentence_in_the_words_of_its_controls()
    {
        Assert.Equal("Net worth · monthly · year to date",
            Kind($$"""{"kind":"net-worth","bucket":"Month",{{Ytd}},{{Placeholders}}}"""));
        Assert.Equal("Account balances · by type · as of end of last month (2026-10-31)",
            Kind($$"""{"kind":"balances","grouping":"Type","asOf":"EndOfLastMonth",{{Placeholders}},"bucket":"Month","dateMode":"Sliding"}"""));
        Assert.Equal("Portfolio · Brokerage and Retirement Account · by security · as of end of last month (2026-10-31)",
            Kind($$"""{"kind":"portfolio","accountIds":["{{Brokerage}}","{{Retirement}}"],"grouping":"Security","asOf":"EndOfLastMonth"}"""));
        Assert.Equal("Asset allocation · by asset class · as of end of last month (2026-10-31)",
            Kind("""{"kind":"allocation","grouping":"AssetClass","asOf":"EndOfLastMonth","view":"table"}"""));
        Assert.Equal("Capital gains · by tax treatment · year to date",
            Kind($$"""{"kind":"gains","grouping":"TaxTreatment","bucket":"None",{{Ytd}},{{Placeholders}}}"""));
        Assert.Equal("Investment income · by category · quarterly · year to date",
            Kind($$"""{"kind":"investment-income","grouping":"Category","bucket":"Quarter",{{Ytd}}}"""));
        Assert.Equal("Returns · Brokerage and Retirement Account · monthly · last 3 years",
            Kind($$"""{"kind":"returns","accountIds":["{{Brokerage}}","{{Retirement}}"],"bucket":"Month","dateMode":"Sliding","windowCount":3,"windowUnit":"Year","windowAlign":true}"""));
        Assert.Equal("Loan schedule · Home Mortgage",
            Kind($$"""{"kind":"loan-schedule","loanAccountId":"{{Mortgage}}"}"""));
        // The saved "Taxable gains this year".
        Assert.Equal("Capital gains · taxable accounts · by security · year to date",
            Kind($$"""{"kind":"gains","taxTreatments":["Taxable"],"grouping":"Security",{{Ytd}}}"""));
    }

    [Fact]
    public void A_sparse_spec_of_each_kind_reads_with_its_kinds_defaults()
    {
        Assert.Equal("Net worth · monthly · last 12 months", Kind("""{"kind":"net-worth"}"""));
        Assert.Equal("Account balances · by type · as of today", Kind("""{"kind":"balances"}"""));
        Assert.Equal("Portfolio · by security · as of today", Kind("""{"kind":"portfolio"}"""));
        Assert.Equal("Asset allocation · by asset class · as of today", Kind("""{"kind":"allocation"}"""));
        Assert.Equal("Capital gains · by security · last 12 months", Kind("""{"kind":"gains"}"""));
        Assert.Equal("Investment income · by category · last 12 months", Kind("""{"kind":"investment-income"}"""));
        Assert.Equal("Loan schedule", Kind("""{"kind":"loan-schedule"}"""));
    }

    [Fact]
    public void Says_each_as_of_by_its_preset_and_the_day_it_resolves_to_or_by_its_fixed_day()
    {
        Assert.Equal("Account balances · by folder · as of today",
            Kind("""{"kind":"balances","grouping":"Folder","asOf":"Today"}"""));
        Assert.Equal("Account balances · by type · as of end of last quarter (2026-09-30)",
            Kind("""{"kind":"balances","asOf":"EndOfLastQuarter"}"""));
        Assert.Equal("Account balances · by type · as of end of last year (2025-12-31)",
            Kind("""{"kind":"balances","asOf":"endoflastyear"}"""));
        Assert.Equal("Account balances · by type · as of 2026-10-31",
            Kind("""{"kind":"balances","asOf":"2026-10-31"}"""));
        // A preset slides with the calendar: the same report in January names another day.
        Assert.Equal("Portfolio · by account · as of end of last month (2026-12-31)",
            Kind("""{"kind":"portfolio","grouping":"Account","asOf":"EndOfLastMonth"}""", new DateOnly(2027, 1, 15)));
    }

    [Fact]
    public void Says_a_preset_with_no_day_when_no_today_is_given()
    {
        using var doc = JsonDocument.Parse("""{"kind":"balances","asOf":"EndOfLastMonth"}""");
        Assert.Null(SavedReportQuestion.Read(Ledger, doc.RootElement, out var question));
        Assert.Equal("Account balances · by type · as of end of last month", SavedReportDescriber.Describe(question!, Household));
    }

    [Fact]
    public void Names_each_grouping_and_period_in_the_controls_words()
    {
        Assert.Equal("Asset allocation · by region · as of today", Kind("""{"kind":"allocation","grouping":"Region"}"""));
        Assert.Equal("Asset allocation · by vehicle · as of today", Kind("""{"kind":"allocation","grouping":"Vehicle"}"""));
        Assert.Equal("Asset allocation · by security · as of today", Kind("""{"kind":"allocation","grouping":"Security"}"""));
        Assert.Equal("Asset allocation · by account · as of today", Kind("""{"kind":"allocation","grouping":"Account"}"""));
        Assert.Equal("Capital gains · by account · monthly · last 12 months",
            Kind("""{"kind":"gains","grouping":"Account","bucket":"Month"}"""));
        Assert.Equal("Investment income · by security · yearly · 2025", Kind(
            """{"kind":"investment-income","grouping":"Security","bucket":"Year","dateMode":"Static","from":"2025-01-01T00:00:00Z","to":"2026-01-01T00:00:00Z"}"""));
        Assert.Equal("Investment income · by account · last 3 years",
            Kind("""{"kind":"investment-income","grouping":"account","bucket":"None","windowCount":3,"windowUnit":"Year"}"""));
        Assert.Equal("Net worth · daily · 2026-11", Kind(
            """{"kind":"net-worth","bucket":"Day","dateMode":"Static","from":"2026-11-01T00:00:00Z","to":"2026-12-01T00:00:00Z"}"""));
        Assert.Equal("Net worth · quarterly · 2026-01-01 → …", Kind(
            """{"kind":"net-worth","bucket":"Quarter","dateMode":"Static","from":"2026-01-01T00:00:00Z"}"""));
        Assert.Equal("Net worth · yearly · last 3 years",
            Kind("""{"kind":"net-worth","bucket":"Year","windowCount":3,"windowUnit":"Year"}"""));
    }

    [Fact]
    public void Names_the_filters_in_the_kinds_order_joined_with_and()
    {
        Assert.Equal(
            "Capital gains · taxable or tax-deferred accounts · Brokerage · Large-Cap Stock B and International Index · by tax treatment · quarterly · year to date",
            Kind($$"""{"kind":"gains","taxTreatments":["TaxDeferred","Taxable"],"accountIds":["{{Brokerage}}"],"securityIds":["{{StockB}}","{{International}}"],"grouping":"TaxTreatment","bucket":"Quarter",{{Ytd}}}"""));
        Assert.Equal("Capital gains · tax-free, other or unset accounts · by security · last 12 months",
            Kind("""{"kind":"gains","taxTreatments":["NotSet","Other","TaxFree"]}"""));
        Assert.Equal("Investment income · Brokerage and Retirement Account · International Index · by security · last 12 months",
            Kind($$"""{"kind":"investment-income","accountIds":["{{Brokerage}}","{{Retirement}}"],"securityIds":["{{International}}"],"grouping":"Security"}"""));
        Assert.Equal("Net worth · Account A, Card B and Home Mortgage · monthly · last 12 months",
            Kind($$"""{"kind":"net-worth","accountIds":["{{Checking}}","{{Card}}","{{Mortgage}}"]}"""));
        Assert.Equal("Account balances · Account A · by type · as of today",
            Kind($$"""{"kind":"balances","accountIds":["{{Checking}}"]}"""));
        Assert.Equal("Asset allocation · Retirement Account · by asset class · as of today",
            Kind($$"""{"kind":"allocation","accountIds":["{{Retirement}}"]}"""));
    }

    [Fact]
    public void Says_what_is_gone_beside_what_is_named()
    {
        Assert.Equal("Portfolio · Brokerage and an account that no longer exists · a security that no longer exists · by security · as of today",
            Kind($$"""{"kind":"portfolio","accountIds":["{{Brokerage}}","{{Gone}}"],"securityIds":["{{Gone}}"]}"""));
        Assert.Equal("Returns · 2 accounts that no longer exist · monthly · since inception",
            Kind($$"""{"kind":"returns","accountIds":["{{Gone}}","{{Guid.Empty}}"]}"""));
        Assert.Equal("Investment income · Large-Cap Stock B and 2 securities that no longer exist · by category · last 12 months",
            Kind($$"""{"kind":"investment-income","securityIds":["{{StockB}}","{{Gone}}","{{Guid.Empty}}"]}"""));
        // A category is no account.
        Assert.Equal("Loan schedule · an account that no longer exists",
            Kind($$"""{"kind":"loan-schedule","loanAccountId":"{{CategoryA}}"}"""));
    }

    [Fact]
    public void Leaves_out_the_keys_a_kind_does_not_read()
    {
        // The aggregation's filters, its comparison and its date basis are inert on every
        // new kind; a range is inert on an as-of kind.
        const string inert =
            """ "measure":"Income","groupBy":"Payee","compare":"PreviousYear","dateBasis":"Tax","payees":["Payee A"],"text":"x","cleared":"Cleared","minAmount":5 """;
        Assert.Equal("Net worth · monthly · last 12 months", Kind($$"""{"kind":"net-worth",{{inert}}}"""));
        Assert.Equal("Capital gains · by security · last 12 months", Kind($$"""{"kind":"gains",{{inert}}}"""));
        Assert.Equal("Investment income · by category · last 12 months", Kind($$"""{"kind":"investment-income",{{inert}}}"""));
        Assert.Equal("Account balances · by type · as of today",
            Kind($$"""{"kind":"balances",{{inert}},"dateMode":"Static","from":"2025-01-01T00:00:00Z"}"""));
        Assert.Equal("Loan schedule", Kind($$"""{"kind":"loan-schedule",{{inert}},"accountIds":["{{Checking}}"]}"""));
    }

    [Fact]
    public void A_holdings_performance_report_says_its_accounts_securities_interval_range_and_benchmark()
    {
        // Every holding, since inception by month, unless the spec says otherwise.
        Assert.Equal("Holdings performance · monthly · since inception", Kind("""{"kind":"holdings-performance"}"""));
        Assert.Equal("Holdings performance · quarterly · last 3 years · vs VT",
            Kind("""{"kind":"holdings-performance","interval":"Quarter","dateMode":"Sliding","windowCount":3,"windowUnit":"Year","windowAlign":true,"benchmark":"VT"}"""));
        // The stored bucket carries the interval, as a Returns spec's does.
        Assert.Equal("Holdings performance · yearly · 2025",
            Kind("""{"kind":"holdings-performance","bucket":"Year","dateMode":"Static","from":"2025-01-01T00:00:00Z","to":"2026-01-01T00:00:00Z"}"""));
        // A day is no interval: the month the app draws.
        Assert.Equal("Holdings performance · monthly · since inception",
            Kind("""{"kind":"holdings-performance","bucket":"Day"}"""));
        // The accounts, then the securities, after the report's name.
        Assert.Equal(
            "Holdings performance · Brokerage and Retirement Account · Large-Cap Stock B and International Index · monthly · since inception",
            Kind($$"""{"kind":"holdings-performance","accountIds":["{{Brokerage}}","{{Retirement}}"],"securityIds":["{{StockB}}","{{International}}"]}"""));
        Assert.Equal("Holdings performance · Brokerage and an account that no longer exists · 2 securities that no longer exist · monthly · since inception",
            Kind($$"""{"kind":"holdings-performance","accountIds":["{{Brokerage}}","{{Gone}}"],"securityIds":["{{Gone}}","{{Guid.Empty}}"]}"""));
        // A value that is no benchmark symbol is no benchmark; which holdings a chart draws is no key.
        Assert.Equal("Holdings performance · monthly · since inception",
            Kind("""{"kind":"holdings-performance","benchmark":"not a symbol!","plotted":["x"]}"""));
    }

    /// <summary>Words are added only when the filter is on (ADR-0127): absent, true and null say nothing.</summary>
    [Fact]
    public void A_holdings_performance_report_says_when_it_hides_inactive_securities()
    {
        Assert.Equal("Holdings performance · monthly · since inception · inactive securities hidden",
            Kind("""{"kind":"holdings-performance","showInactive":false}"""));
        Assert.Equal("Holdings performance · quarterly · last 3 years · vs VT · inactive securities hidden",
            Kind("""{"kind":"holdings-performance","interval":"Quarter","dateMode":"Sliding","windowCount":3,"windowUnit":"Year","windowAlign":true,"benchmark":"VT","showInactive":false}"""));
        foreach (var shown in new[] { ",\"showInactive\":true", ",\"showInactive\":null", "" })
            Assert.Equal("Holdings performance · monthly · since inception",
                Kind("{\"kind\":\"holdings-performance\"" + shown + "}"));
    }

    /// <summary>
    /// Every kind a report can be saved as is known to every place that names the kinds: the
    /// key is matched, its question is read, its subtitle is its own (not the Income and
    /// Expenses fallback), and the tools' descriptions name it. A kind added to the catalog
    /// and left out of one of them fails here.
    /// </summary>
    [Fact]
    public void Every_catalog_kind_is_known_to_the_reader_the_describer_and_the_tool_descriptions()
    {
        var kinds = typeof(SavedReportQuestion)
            .GetFields(BindingFlags.Public | BindingFlags.Static)
            .Where(f => f is { IsLiteral: true } && f.FieldType == typeof(string))
            .Select(f => (string)f.GetRawConstantValue()!)
            .Where(k => k != SavedReportQuestion.IncomeAndExpenses)
            .ToList();
        // Fail closed on the scan itself.
        Assert.Contains(SavedReportQuestion.HoldingsPerformance, kinds);
        Assert.Contains(SavedReportQuestion.LoanSchedule, kinds);
        Assert.Equal(10, kinds.Count);

        string Description(string tool) =>
            typeof(SavedReportTools).GetMethods(BindingFlags.Public | BindingFlags.Static)
                .Single(m => m.GetCustomAttribute<McpServerToolAttribute>()?.Name == tool)
                .GetCustomAttribute<DescriptionAttribute>()!.Description;
        var listed = Description("list_saved_reports");

        foreach (var kind in kinds)
        {
            using var doc = JsonDocument.Parse($$"""{"kind":"{{kind}}"}""");
            Assert.Equal(kind, SavedReportQuestion.KindOf(doc.RootElement));
            Assert.Null(SavedReportQuestion.Read(Ledger, doc.RootElement, out var question));
            Assert.Equal(kind, question!.Kind);
            var subtitle = SavedReportDescriber.Describe(question, Household, Today);
            Assert.False(
                subtitle.StartsWith("Expenses", StringComparison.Ordinal) || subtitle.StartsWith("Both", StringComparison.Ordinal),
                $"{kind} is described by the Income and Expenses fallback: {subtitle}");
            Assert.Contains($"'{kind}'", listed, StringComparison.Ordinal);
        }
    }

    [Fact]
    public void Each_kind_is_matched_exactly_and_anything_else_is_income_and_expenses()
    {
        foreach (var (kind, key) in new[]
                 {
                     ("net-worth", SavedReportQuestion.NetWorth), ("balances", SavedReportQuestion.Balances),
                     ("portfolio", SavedReportQuestion.Portfolio), ("allocation", SavedReportQuestion.Allocation),
                     ("gains", SavedReportQuestion.Gains), ("investment-income", SavedReportQuestion.InvestmentIncome),
                     ("loan-schedule", SavedReportQuestion.LoanSchedule),
                     ("holdings-performance", SavedReportQuestion.HoldingsPerformance),
                 })
        {
            using var doc = JsonDocument.Parse($$"""{"kind":"{{kind}}"}""");
            Assert.Equal(key, SavedReportQuestion.KindOf(doc.RootElement));
            Assert.Null(SavedReportQuestion.Read(Ledger, doc.RootElement, out var question));
            Assert.Equal(key, question!.Kind);
            // Exactly one kind spec, the report's own.
            object?[] specs =
            [
                question.NetWorthSpec, question.BalancesSpec, question.PortfolioSpec, question.AllocationSpec,
                question.GainsSpec, question.IncomeSpec, question.LoanSpec, question.HoldingsSpec,
            ];
            Assert.Single(specs, s => s is not null);
        }

        using var unknown = JsonDocument.Parse("""{"kind":"Net-Worth"}""");
        Assert.Equal(SavedReportQuestion.IncomeAndExpenses, SavedReportQuestion.KindOf(unknown.RootElement));
    }

    [Fact]
    public void Reads_each_kinds_spec_with_its_defaults()
    {
        static SavedReportQuestion Q(string json)
        {
            using var doc = JsonDocument.Parse(json);
            Assert.Null(SavedReportQuestion.Read(Ledger, doc.RootElement, out var question));
            return question!;
        }

        var gains = Q($$"""{"kind":"gains","taxTreatments":["Taxable"],"accountIds":["{{Brokerage}}"]}""").GainsSpec!;
        Assert.Equal((ReportGrouping.Security, ReportTimeBucket.None), (gains.Grouping, gains.Bucket));
        Assert.Equal([ReportTaxTreatment.Taxable], gains.TaxTreatments);
        Assert.Equal([Brokerage], gains.AccountIds);

        var balances = Q("""{"kind":"balances","asOf":"2026-10-31"}""").BalancesSpec!;
        Assert.Equal(new ReportAsOf(null, new DateOnly(2026, 10, 31)), balances.AsOf);
        Assert.Equal(ReportGrouping.Type, balances.Grouping);

        Assert.Equal(Mortgage, Q($$"""{"kind":"loan-schedule","loanAccountId":"{{Mortgage}}"}""").LoanSpec!.LoanAccountId);
        Assert.Equal(ReportTimeBucket.Month, Q("""{"kind":"net-worth"}""").NetWorthSpec!.Window.TimeBucket);
        Assert.Equal(ReportGrouping.Category, Q("""{"kind":"investment-income"}""").IncomeSpec!.Grouping);
    }

    [Fact]
    public void A_kinds_unreadable_key_is_refused_with_its_message()
    {
        static string? Problem(string json)
        {
            using var doc = JsonDocument.Parse(json);
            return SavedReportQuestion.Read(Ledger, doc.RootElement, out _);
        }

        Assert.Equal("grouping must be Type or Folder.", Problem("""{"kind":"balances","grouping":"Security"}"""));
        Assert.Equal("asOf must be Today, EndOfLastMonth, EndOfLastQuarter, EndOfLastYear or a yyyy-MM-dd date.",
            Problem("""{"kind":"portfolio","asOf":"Yesterday"}"""));
        Assert.Equal("securityIds must be GUIDs.", Problem("""{"kind":"investment-income","securityIds":["x"]}"""));
        Assert.Equal("taxTreatments must be Taxable, TaxDeferred, TaxFree, Other or NotSet.",
            Problem("""{"kind":"gains","taxTreatments":["Roth"]}"""));
        Assert.Equal("bucket must be None, Month, Quarter or Year.", Problem("""{"kind":"gains","bucket":"Day"}"""));
        Assert.Equal("bucket must be Day, Month, Quarter or Year.", Problem("""{"kind":"net-worth","bucket":"None"}"""));
        Assert.Equal("loanAccountId must be a GUID.", Problem("""{"kind":"loan-schedule","loanAccountId":"x"}"""));
        Assert.Equal("showEachAccount must be given once.", Problem("""{"kind":"returns","showEachAccount":[true,false]}"""));
        Assert.Equal("accountId must be a GUID.", Problem("""{"kind":"returns","accountId":"x"}"""));
        // The one reader's own refusals come first, for every kind.
        Assert.Equal("windowUnit must be Day, Month, Quarter or Year.",
            Problem("""{"kind":"allocation","windowUnit":"Decade"}"""));
    }
}
