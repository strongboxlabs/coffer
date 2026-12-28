# 0118 — Balance, investment and loan reports: seven kinds of their own, As of, and an account left out of net worth

* Status: Accepted (amends [0104](0104-reports-are-a-place-you-go.md) D5 and D6: seven more
  kinds and an As of date; amends [0066](0066-account-tax-status.md): realized gains are split
  by tax treatment; amends [0050](0050-account-editor-and-loan-amortization.md) D9 and its
  Deferred list: the schedule view ships, and the net-worth flag is a Coffer setting; amends
  [0063](0063-mcp-server.md) and [0068](0068-mcp-write-surface.md) D6: the tools follow;
  amends [0117](0117-a-figure-opens-its-transactions.md) D1 and D2: every kind's figure opens
  what it is made of, by the same rule; amends [0114](0114-benchmarks-and-currency-conversion.md)
  D7: a group of accounts converts as the ledger does; amended 2026-12-14 by
  [0127](0127-holdings-performance-report.md): an eleventh kind, Holdings performance)
* Date: 2026-11-28
* Closes: FU-112 (the loan has no schedule), FU-113 (an account cannot be left out of net worth)
* Related: [0104](0104-reports-are-a-place-you-go.md) (the reports, their spec, their one
  reader), [0117](0117-a-figure-opens-its-transactions.md) (a figure opens what it is made of;
  export and print), [0114](0114-benchmarks-and-currency-conversion.md) D7, D9 and D15
  (conversion, a missing rate, minor units), [0078](0078-managed-loan-payment-reminder.md)
  (the managed loan reminder's split), [0085](0085-reporting-ignores-is-active.md) (closed
  accounts in reports), [0109](0109-overview-is-an-attention-first-home.md) D8 (no figure is a
  browser sum)

## Context

Reports had three kinds: Income and Expenses, Transactions and Returns. The server already
computed net worth over time, holdings, allocation, investment income, realized gains and
returns for MCP (ADR-0063), and ADR-0104 D6 kept those off the web until they had surfaces of
their own. Each reader took at most one account, valued "now" or one instant, and answered in
its own shape, so none could be saved, described, pinned or drilled like a report.

Two backlog items read the same data: a loan had terms and a computed payment split
(ADR-0050, ADR-0078) but nothing listed the payments still to come (FU-112), and every real
account counted in net worth with no way to leave one out (FU-113).

Mapping the readers found four defects, fixed here (D16): the net worth history read a fixed
range's end as included, where every other report reads it as excluded; capital gains and
investment income counted scheduled sales and payments when no end was given; realized gains
ignored the account's tax treatment, which ADR-0066 says they distinguish; and allocation by
security grouped on the ticker, or the name when there is none, so two securities could
merge into one row.

## Decision

### D1 — Seven kinds of their own, and Returns for a group (decided by the owner, 2026-11-27/28)

- **One catalog entry per question**, each a `kind` of the spec on the one `/reports/view`
  route (ADR-0104 D6's marker): `net-worth` (Net worth), `balances` (Account balances),
  `portfolio` (Portfolio), `allocation` (Asset allocation), `gains` (Capital gains),
  `investment-income` (Investment income) and `loan-schedule` (Loan schedule). Returns is
  extended in place. The catalog lists ten entries (Amended 2026-12-14,
  [ADR-0127](0127-holdings-performance-report.md) D1: eleven, with `holdings-performance`);
  its page no longer says which reports
  "are not in Reports yet". An unknown `kind` still reads as Income and Expenses, and every
  place that matches kinds (the server's `SavedReportQuestion.KindOf`, the SPA's router,
  view, tile and describer dispatch, MCP's `list_saved_reports`) knows all ten (Amended
  2026-12-14, ADR-0127: all eleven).
- **No "New" badge** (settled by Claude, 2026-11-28, departing from the approved design's
  catalog board): the first catalog shipped without one, and a badge with nothing to take
  it off again would stay forever.
- **Each kind is saved, pinned, shared, described, exported, printed and put on the home
  screen like any report** (ADR-0104 D2 and D3, ADR-0117 D7 and D8), through the same
  header, two rows of controls, Filter and chips.
- **New spec keys**, each a query parameter by the same name, read for a request and a stored
  spec by one reader (`ReportKindSpecReader`, after `ReportsEndpoints.ReadSpec`): `asOf` (D2),
  `grouping` (a kind's own Group by: a key of its own, since `groupBy` is the aggregation's
  and refuses other values), `securityIds`, `taxTreatments` (`Taxable`, `TaxDeferred`,
  `TaxFree`, `Other`, `NotSet`), `loanAccountId` and `showEachAccount`. `accountIds` is
  reused: any real account for Net worth and Account balances, the ledger's brokerages for
  the investment kinds and Returns. Lists hold at most 1000 values, as ADR-0104 D5 bounds
  the others. A value a kind does not offer is a 400 naming what it takes.
- **One default set per kind**, the same in the view, the server's reader, MCP's
  `run_saved_report` and Edited and Revert (ADR-0104 D5): Net worth by Month over the last
  12 months; Account balances by Type, Portfolio by Security and Asset allocation by Asset
  class, each as of today; Capital gains by Security and Investment income by Category,
  both with Period None (an absent `bucket` is None on these two, not the aggregation's
  Month) over the last 12 months; Returns with `showEachAccount` off; Loan schedule on the
  ledger's first loan by name. The catalog opens Net worth, Capital gains (by Tax treatment)
  and Investment income (quarterly, by Category) on Year to date, and Returns with each
  account shown, as it opened before.
- **A key a kind does not read is inert**: the server ignores it, the view does not send it,
  and Edited does not count it.
- **Returns' spec names its accounts as a list.** `accountId` and `includeAccounts` give way
  to `accountIds` and `showEachAccount`. Both readers still read the old keys (a spec or an
  open tab from before), as the tag filter's `tagId` is read: `accountId` as a list of one,
  and with no `showEachAccount`, `includeAccounts` as it when no account was named.
  Migration 308 rewrites the saved Returns reports (D15).

### D2 — As of: a preset slides, a date stays fixed, never after today (decided by the owner, 2026-11-27/28)

Account balances, Portfolio and Asset allocation describe one day. `asOf` holds `Today`,
`EndOfLastMonth`, `EndOfLastQuarter` or `EndOfLastYear`, which resolve when the report runs
(ADR-0104 D5's sliding rule for one date), or a `yyyy-MM-dd` day, which stays. A preset
resolves on the calendar: the last day of the month, quarter or year before today's. A day
after today is refused ("asOf must be today or earlier."), so no report shows projected
balances or holdings (call 2); a value with a time is refused rather than cut. The report
values the end of that day, the instant the net worth history values a period end at, so a
balance on a month end equals the history's point there; a day equal to today is valued as
now. With no caller's date (MCP) a preset resolves on the server's UTC date, and MCP's
subtitles say so in the same words. The control lists the four presets, each with the day it
means today, then a date field; its hint reads "A preset moves with the calendar when the
report is saved. A date stays fixed."

### D3 — A figure across accounts is in the reporting currency (call 1)

ADR-0114 D7 for a group of accounts: a figure that combines several accounts is in the
ledger's reporting currency, each part converted at its own day's rate, summed and rounded
once; a missing rate makes it null and names the rate (ADR-0114 D9). A report whose accounts
are exactly one account is in that account's currency throughout, as one-account reports
were. A row that is one account (a balance; a group by account) is that account's own figure,
unconverted; totals and percents above it are converted. Every figure carries its currency.

### D4 — Each figure opens what it is made of, by its own read (decided by the owner, 2026-11-27/28)

ADR-0117 D1 and D2 for the new kinds: the panel's total is computed by the code that computed
the figure, in the same read, so the two cannot disagree, and a gate test drills every figure
of a fixture and holds the panel to it.

- **A net worth point opens the balances on its day** (`GET /reports/balances`, fixed date,
  by Type, the report's accounts). Both read one valuation (`ValuePointsAsync`) at the same
  instant, so the panel's net worth equals the point, today's included. Only the Net worth
  figure of a table row opens it; in the chart, the whole column. The panel offers "Open as
  Account balances report".
- **A balance opens its account's register on that day**, at the last transaction counted
  (`?focus=`, the register's arrival anchor), or at its start when the balance is the opening
  balance (`?focus=start`: the register's oldest page, its oldest row focused; settled by
  Claude, 2026-11-28).
- **A holding's value opens its lots** (`GET /reports/portfolio/lots`): the lots open at the
  report's date, splits applied, each lot's value its share of the position's by quantity.
  Each lot's value and cost is rounded at the currency's places and the position's last lot
  takes the remainder, so the lots add up exactly to the row's value and cost basis, and the
  total equals the row's shares, cost and value.
- **An allocation row opens its holdings** (`GET /reports/allocation/holdings`): the engine
  computes each position's part of each row once; the report sums them and the drill filters
  them, so the total equals the row. A look-through fund's sleeve shows the share of the
  position the row holds.
- **Any figure of a capital gains row opens its sales** (`GET /reports/gains/sales`), each
  with its lots and term, newest first, 100 a page (`offset`, `limit`, `count`, `hasMore`,
  as the income lines are paged; the panel's "Load more" reads the next, and its CSV reads
  every page). The drill composes the report in the same snapshot and returns the clicked
  figure from it, the total and count of every sale whatever the page. It reads the lots of
  the window's sales only, filtered in the query.
- **An investment income cell opens its payments** (`GET /reports/investment-income/lines`),
  100 a page, with its own CSV. It is its own read, not ADR-0117's `/reports/lines`, whose
  drill resolves against the aggregation's composition, which has no posting role and no
  security. One query defines an income leg (`IncomeLegs`) for the report, its lines, its
  file and MCP.
- **Converted lines add up to the figure** (settled by Claude, 2026-11-28). A sale or a
  payment in another currency than the figure's is converted and rounded on its own, and the
  figure once over their sum, so the parts could miss it by a rounding step. The oldest sale
  or payment behind the figure takes what the others leave of it, as a position's last lot
  does (each of a sale's figures, and its last lot what its other lots leave of its cost): the
  panel's lines, every page of them, and the income file add up to the figure exactly. MCP
  `realized_gains` holds each security's sales to its row the same way, so its sales add up to
  its totals.
- **Nothing else opens**: a loan's rows, the Returns summary's figures (call 13), a
  portfolio's cash row, subtotals and total, and every home tile (ADR-0117 D1).
- **No "Open as Transactions report" from income** (settled by Claude, 2026-11-28, departing
  from the approved design's income board): ADR-0117 D6 offers it only where the Transactions
  report lists exactly the figure's lines, and no Transactions filter names a security or the
  income posting role, so a non-income posting in the same brokerage and category would be
  listed too.
- **The panels share one shell** (`ReportSidePanel`) with ADR-0117 D1's Esc and focus rules;
  that record's own panel is unchanged.

### D5 — Net worth and Account balances

- **Net worth** (`GET /reports/net-worth-history`, extended): Period Day, Month, Quarter or
  Year (Day offered for ranges of three months or less, as Income and Expenses offers it,
  call 3; the server's only bound is its 600-point cap). Its points are the end of each
  period plus the range's last instant, and a point before the ledger's first transaction
  shows "—" (call 4). Each point carries assets and liabilities, by account type as the
  Overview counts them, and its change from the point before; the first point's change is
  against `previous`, the end of the period before, which the server returns. Net worth is
  the counted accounts combined and rounded once, the Overview's own rule, so it can differ
  from assets plus liabilities in the fourth decimal place of a converted sum. A range with
  no start is refused ("from must be given: Net worth needs a range with a start.", led by
  its key as every spec refusal is, so a saved report's reads "spec.from …"), as is one whose end is not
  after its start. `to` is exclusive (D16, defect 1). No point is after today (D2, call 2),
  with the caller's date or, with none (MCP `run_saved_report`, a request without `today`),
  the server's UTC date, as every other kind takes it: a fixed end after today ends at today's
  point, and a range wholly after today has no points, as a Capital gains or Investment income
  range after today holds no sale or payment (settled by Claude, 2026-11-28). MCP
  `net_worth_history` keeps the window it asks for (D14). The chart draws assets above zero and
  liabilities below, a net-worth mark on each bar, as the home tile does.
- **Account balances** (`GET /reports/balances`, new) lists every real account at the
  instant, grouped by Type or by Folder (each account in its own folder, groups not nested,
  then those in no folder). A closed account is listed while its balance is not zero
  (call 5). An account whose opening balance had not arrived is valued at zero, as the
  history values it. Each group's subtotal keeps every account it lists; the last row is
  net worth, of the counted accounts only, with a note naming each account it leaves out
  (call 6).

### D6 — An account can be left out of net worth (FU-113; decided by the owner, 2026-11-27/28)

- **`accounts.counts_in_net_worth`**, true by default and for every existing and imported
  account (migration 308). The importer does not read Moneydance's own flag: nothing shows
  how its export writes it (call 20).
- **Set in the account editor** as "Count in net worth", under Tax treatment, with the help
  text "Its balance stays in its register and in the sidebar's totals. Net worth, its history
  and the Net worth reports leave it out." (call 19), and by `PATCH …/accounts/{id}`
  (`countsInNetWorth`) and MCP `set_account_counts_in_net_worth` (D14). Accepted on any
  account, and inert on a category and on a holdings sibling, whose value folds into its
  brokerage. The sidebar marks it "Not in net worth" under its name.
- **What it changes: net worth only.** The Overview's net worth, assets and liabilities and
  their comparison, every point of the net worth history and the Net worth report, the
  balances report's net worth, and MCP `net_worth` and `net_worth_history` leave it out.
  Its register balance, the sidebar's type and folder subtotals (the Overview's group
  subtotals feed them), Cash ahead, and the Overview's investments value and portfolio
  roll-up keep it, as they are not net worth figures (decided by the owner for the sidebar
  and Cash ahead). MCP's `net_worth` lists it in its breakdown with `countsInNetWorth: false`.
- **One predicate.** `NetWorthScope.RealAccounts` (not a category, not a holdings sibling)
  and `NetWorthScope.NetWorthAccounts` (those that count) replace three hand-written copies
  and `DisplayCurrency.NetWorthAccounts`, which only Cash ahead read.
- **A fail-closed gate.** `NetWorthReaderCatalogTests` scans the API's compiled code for
  every method that reads the predicate, the flag, the account classifier's asset or
  liability types, or the holdings-sibling test, and for every caller of the shared
  valuation; each is listed as a net worth total, which must pick the accounts it sums
  through the predicate (`NetWorthScope.NetWorthAccounts`, or `NetWorthScope.Counted` over
  values already read), as a reader that only carries the flag on, which must read it, or as
  something else, with its reason. An unlisted place, a stale entry, a total that does not
  pick through the predicate (projecting the flag, or naming the accounts left out, is not
  enough), or a scan that finds too few places fails it. Removing the predicate from the
  Overview's totals or from the history's points fails it (mutation-checked).
- **Snapshots and backups** carry the column whole-row, so a left-out account stays left
  out after a restore.

### D7 — Portfolio and Asset allocation

- **Portfolio** (`GET /reports/portfolio`, new): what was held on the date, by Security (one
  row per security across the chosen brokerages) or by Account, with shares, price, value,
  cost basis, unrealized gain, gain % and % of portfolio. Brokerage cash is a row of its own,
  listed when it is not zero (call 7). The total value includes cash; cost basis, gain and
  gain % are the securities' alone. A Securities filter lists no cash row. A brokerage with
  no position and no cash is left out. Percents are at one decimal, half away from zero.
  On screen shares and prices print as the investment register's Holdings view prints them,
  row by row, through the app's share and price formats: shares as stored with trailing zeros trimmed (ADR-0119 D14), a
  price in its own currency at its currency's places to six (ADR-0114 D15). The lots' shares,
  their total and the panel's title, and Capital gains' sale and lot shares, print the same
  way. The CSV keeps every digit.
- **The price says where it came from** (call 8): "last trade" when there was no closing
  price that day, "at cost" when the position has no price at all; a row across brokerages
  takes the weakest. MCP's `holdings_snapshot` carries the same `pricedFrom`.
- **A lot's term is judged on the report's date** (call 9): long after more than a year held.
- **Asset allocation** (`GET /reports/allocation`, extended) groups by Asset class, Region,
  Vehicle, Security or Account, for some brokerages or all, on a date. It draws ranked
  horizontal bars like the home Investments tile, with the table under them; a security with
  no class is "Unclassified", and brokerage cash, which is not a security, is named in a note
  (call 10). A Security row is one security and an Account row one brokerage, keyed by id
  (`bucketId`), so two with the same label are two rows (D16, defect 4). `grouping` replaces
  `dimension`, and `asOf` is D2's preset or day where it was an instant.

### D8 — Capital gains by tax treatment (decided by the owner, 2026-11-27/28)

- **Each sale counts under its brokerage's tax treatment** (ADR-0066): the holdings sibling a
  sale is recorded on maps to its brokerage, whose `tax_status` decides. No tax status is
  Not set, never taxable (D16, defect 3). Group by Security, Account or Tax treatment (in the
  order Taxable, Tax-deferred, Tax-free, Other, Not set); a Tax treatment filter a saved
  report keeps, its note "Each sale counts under its account's tax treatment."
- **Short- and long-term as the cost-basis records store them**: a sale whose lots straddle
  the one-year line counts in both columns (call 11), and its term reads "Short- and
  long-term". A table only, no chart (call 11). With a Period, the table shows a block per
  period, each period's totals first.
- **It stops at today** (D16, defect 2), even under a fixed range that ends later.

### D9 — Investment income (decided by the owner, 2026-11-27/28)

- **Income is what each payment booked to an income category**: the category legs with the
  income posting role that face a brokerage, so a reinvested dividend counts as a cash one
  does. The category must be of kind income: the entry form stamps the role on every category
  pair, so a medical bill paid from a health savings account and booked to an expense category
  carries it too, and is spending, not negative income; an adjustment category is not income
  either. Group by Security, Account or Category, the category each payment was booked to,
  named by its path; Period None, Month, Quarter or Year (call 12). A payment with no
  security is "(no security)", where MCP said "(misc income)"; one facing no brokerage is
  "(no account)", one group converted into the report's currency.
- **It answers in the aggregation's own shape** (`ReportSummaryDto`), so the view reuses
  Income and Expenses' table and stacked bars (call 12), with no Stacked or Grouped switch.
  Its Export menu adds "Transactions as CSV", every payment behind the report, written by the
  server under ADR-0117 D7's memory gate, cap and codes.
- **It stops at today** (D16, defect 2).

### D10 — Returns for a group of brokerages

- **`accountIds` names any brokerages.** None is the ledger's line; one is that brokerage's
  line alone, in its currency; several are one combined line (`scope: 'accounts'`, its
  `accountIds` listed) in the reporting currency. "Show each account" adds a line per chosen
  brokerage, or per brokerage of the ledger, beside the combined one (call 13); a brokerage
  that held nothing in the range gets none, and with one account it adds nothing.
- **A group is valued as one portfolio.** Its perimeter is the chosen brokerages and their
  holdings siblings: money or shares moved between two of them is no flow, and money or
  shares from any other account, another brokerage included, are money in or out, shares at
  market. The roster of accounts stays the ledger's alone.
- **The series carries its summary** (`summary`): the combined line's start and end value,
  net contributions, gain, money- and time-weighted returns over the series' own window, from
  the same valuation, so its gain equals the last point's. With no end it equals
  `GET /reports/returns` for the same scope; with an explicit end the two value it a
  microsecond apart, the series at its last instant counted and the scalar at its exclusive
  end, so every money figure is equal and the rates can differ by up to a billionth.
  The view shows it as a strip above the chart and the table.
- *(Added after acceptance, 2026-12-13.)* **The summary's time-weighted figures are two**:
  `timeWeightedReturn`, the rate annualised over the covered span, and
  `timeWeightedCumulative`, the same chain's growth over the covered span, not annualised,
  as a fraction (a tenth is +10%). The rate is this figure annualised,
  `(1 + cumulative)^(1 / covered years) - 1`, so the two cannot disagree;
  `timeWeightedCoveredDays` is the same span rounded to whole days.
  Both come from one calculation and are null together, with the one
  `timeWeightedUnavailableReason`, and null too when an exchange rate is missing (ADR-0114
  D9). The cumulative figure has no minimum window, since nothing is extrapolated: a short
  range shows its real growth, and a total wipeout is a real -100%. When the window ends no
  later than today it equals the combined series' last point that has an index (its index
  over 100, less one), as the rate does; the last point's index is null when the scope held
  nothing at the end of the window. The strip's seventh cell, "Total return", sits before "Time-weighted"
  and shows the signed percent with the note "over N days invested" from
  `timeWeightedCoveredDays`; a null figure reads as the Time-weighted cell does ("no rate"
  when a rate is missing, else a dash with the reason). The browser computes nothing. The
  `returns` and `returns_series` MCP tools carry the field. Print is the live view, so a
  printed report shows the seventh cell and the new footnote; CSV and pins are unchanged.
- **A range wholly after today has no points** (D2, call 2), as Net worth's (D5) and as a
  Capital gains or Investment income range after today holds no sale or payment: the
  combined line comes back with no point, no line per account, and `summary` null, over HTTP
  (with the caller's `today`, or the server's UTC date) and MCP (`returns_series`,
  `run_saved_report`) alike. That holds with an end named or none: a start after today with
  no end is no longer read as the reversed window from today to it. An id that is not a
  brokerage is still refused. The rule it replaces predates this decision (ADR-0104 D6,
  ADR-0063): the range's start was valued as its one point, an instant after today. The
  view says "Nothing in this range. Widen the range." when no line has a point, as Net
  worth's does, where it said there was no invested balance (settled by Claude, 2026-11-28).
- **The Accounts select gives way** to the Filter's Accounts (brokerages) and the "Show each
  account" box. A saved Returns card's sentence names its accounts and no longer starts with
  the chart's name ("Returns · <accounts> · monthly · <range>").
- An id that is not one of the ledger's brokerages is refused ("accountIds must name the
  ledger's investment accounts."), on the series for a legacy `accountId` too; the scalar
  `/reports/returns` keeps its own message.

### D11 — The loan schedule (FU-112; decided by the owner, 2026-11-27/28)

- **The payments still to come, never the past ones** (`GET /reports/loan-schedule`, new):
  each with its date, principal and interest, interest, principal, escrow and the balance
  after it, and above them the balance today, the next payment, payments left, the payoff
  date and the interest still to pay. One loan at a time; the Loan control lists every loan
  account (`account_type = 'loan'`), closed ones included, by name, the first being the
  default. The loan's register links to it (call 14).
- **One payment rule.** `LoanAmortization.PaymentFor` computes the payment for the schedule
  and the managed reminder alike: a computed payment rounded up (ADR-0114 D15), or the
  stored fixed one.
- **Dates.** With an active managed reminder, row 1 is its next due date and the rest follow
  its rule (its own end, if any, then the terms' step). Otherwise they come from the terms'
  first payment date and payments per year, stepped from that first date so a month end does
  not drift, starting with the first date after today, since a payment dated today may
  already be posted (call 14). Only 1, 2, 3, 4, 6, 12, 26 and 52 payments a year can be
  stepped; any other is a state of its own.
- **Rows.** What is owed going into row 1 is read as the reminder reads it, at that payment's
  date (ADR-0078). Each row splits the payment with `LoanAmortization.PeriodSplit`; the last
  pays exactly what is left. Escrow is a column of its own and never reduces the balance
  (call 14). The first row equals the split the reminder computes for the same date, and the
  principal adds up to what is owed, both held by tests through the reminder's own path.
- **States, each answered with 200 and no rows:** no loan account, no terms ("This loan has no
  terms yet", with a link that opens the account editor in place, call 15), no first payment
  date, payments per year that cannot be stepped, paid off, and never paid off: a payment that
  does not cover the first row's interest says "Not paid off at this payment" instead of
  listing rows (call 14), as does a schedule past 3000 rows.
- **The view** shows the first six and last three rows with "Show N more payments" between
  (call 15); the file and a printout list every row (call 17).

### D12 — Home tiles, export and print (calls 16 and 17)

Net worth, Asset allocation and Investment income draw their chart on a tile; Portfolio shows
its value and unrealized gain, Account balances its net worth, Capital gains its total gain,
and the Loan schedule its next payment and payoff date. A tile opens nothing. Every new
report offers "Table as CSV", built in the browser from the server's figures; Investment
income adds the server's "Transactions as CSV" (D9); each panel exports its own lines. Print
works on all of them (ADR-0117 D7 and D8).

### D13 — A security merge rewrites saved reports' security filters (call 18)

`saved_reports_repoint_security`, the category repoint's twin (ADR-0104 D3), rewrites the
merged-away security to the target in every member's `securityIds`, inside the merge's
transaction and never on a dry run, after the caller's owner or editor grant is checked. MCP
`merge_securities` says so.

### D14 — MCP

`run_saved_report` runs every kind, each exactly as its endpoint answers the stored spec with
no caller's date; a run the server refuses names the report. `list_saved_reports` names all
ten kinds (Amended 2026-12-14, ADR-0127 D10: eleven, and `holdings_performance` is a new
tool) and describes each card as the app does. `holdings_snapshot`, `allocation`,
`investment_income`, `realized_gains`, `returns`, `returns_series` and
`returns_cost_estimate` take `accountIds`, the old `accountId` folded in, and refuse an id
that is not one of the ledger's brokerages. `realized_gains` takes `taxTreatments` and
`includeSales`; `investment_income` groups by `category`; both stop at today.
`returns_series` takes `showEachAccount` and returns `summary`. `net_worth`,
`net_worth_history` and `list_accounts` carry the flag (D6), the history keeping its
inclusive `toUtc` (ADR-0104 D5). `loan_schedule` and `set_account_counts_in_net_worth` are
new. ADR-0063 and ADR-0068 list them, amended the same day.

### D15 — Migration 308

Numbered 308 (a fix that had reserved 307 was numbered 314 once this ran). It adds `accounts.counts_in_net_worth`, the security
repoint (D13), and rewrites every saved Returns report into D1's keys so it reads after the
upgrade exactly as before: the accounts come from the old keys alone, so a stored
`accountIds`, which no Returns report read before (the old SPA's search kept it for every
kind), is dropped; a uuid `accountId` becomes `accountIds` of that one id and
`showEachAccount` false; no `accountId` (absent, null, or empty text, which the API read as
absent) makes `showEachAccount` what `includeAccounts` meant, absent meaning on; a spec with
neither key gets `showEachAccount` true, since the new default is off; a malformed
`accountId` is left for the API to refuse as before. A value is read as
the API reads a stored key (`saved_report_spec_texts`), the kind as `KindOf` matches it, and
`updated_at` stays. Deterministic, and a second run changes nothing.

### D16 — Four defects, fixed here

1. **The net worth history read a fixed range's end as included** (defect 1). Its HTTP route
   now reads `to` as exclusive, as every report does (ADR-0104 D5), passing the repository
   the instant before it; the home tile's request already ended at the first of the next
   month, so the tile does not change. MCP `net_worth_history` keeps its inclusive `toUtc`.
2. **Capital gains and investment income counted scheduled sales and payments** when no end
   was given (defect 2). Both stop at the register's Scheduled boundary, in the reports and
   in MCP, as Returns, allocation and holdings already did.
3. **Realized gains ignored the account's tax treatment** (defect 3): D8.
4. **Allocation by security grouped on the ticker or the name** (defect 4). A ticker is unique
   in a ledger, so the collision was a security with no ticker whose name equals another's
   ticker or name; rows are now keyed by the security's id (D7).

## Settled by Claude

### The approved design's calls (settled by Claude, approved with the design by the owner, 2026-11-28)

Numbered as the design listed them; code cites them as "ADR-0118, call N".

- **call 1** — A figure across several accounts is in the reporting currency; one account's
  report stays in its currency (D3).
- **call 2** — As of offers no date after today (D2).
- **call 3** — Net worth offers Day for ranges of three months or less (D5).
- **call 4** — Net worth's points are each period's end plus the range's last day; one before
  the ledger's first transaction shows "—" (D5).
- **call 5** — Account balances groups by Type or Folder, and lists a closed account while it
  has a balance on the date (D5).
- **call 6** — Account balances lists a left-out account in its group, marked, and its last
  row is net worth, with a note naming what it leaves out (D5).
- **call 7** — Portfolio groups by Security or Account; brokerage cash is a row of its own (D7).
- **call 8** — Portfolio says "last trade" or "at cost" when a price is not that day's close (D7).
- **call 9** — A lot's term is judged on the report's date (D7).
- **call 10** — Asset allocation draws horizontal bars, "Unclassified" for a security with no
  class, and names brokerage cash in a note (D7).
- **call 11** — Capital gains is a table only, and a straddling sale counts in both columns (D8).
- **call 12** — Investment income offers Period None to Year, draws stacked bars, and says
  "(no security)" for a payment with none (D9).
- **call 13** — "Show each account" adds a line per chosen account; the Returns summary opens
  nothing (D10).
- **call 14** — The loan's register links to its schedule; with no scheduled payment the dates
  come from the terms; escrow is its own column; a payment that never covers the interest
  says "Not paid off at this payment" (D11).
- **call 15** — The schedule shows six and three rows with "Show N more payments" between; a
  loan without terms says "This loan has no terms yet" with a link to the editor (D11).
- **call 16** — Which home tiles draw a chart and which show a headline (D12).
- **call 17** — "Table as CSV" everywhere, "Transactions as CSV" on Investment income, the
  loan's file lists every payment, and print works on all (D12).
- **call 18** — A security merge rewrites saved filters naming the merged security (D13).
- **call 19** — The setting is "Count in net worth", by Tax treatment, and MCP can set it (D6).
- **call 20** — The import does not read Moneydance's net-worth flag; every account starts
  counted (D6).

### Departures from the approved design (settled by Claude, 2026-11-28)

- **No "New" badge on the catalog** (D1), where the catalog board drew one.
- **No "Open as Transactions report" on an income figure** (D4), where the income board drew
  one.

### Smaller calls the design left open (settled by Claude, 2026-11-28)

- **Reading a spec.** A net worth spec with no start is refused when it is read, so a save,
  MCP and the describer refuse it alike. A `grouping` that is no grouping's name gets the
  kind's own message. `today` or a single-valued key given twice is a 400. MCP takes the old
  `accountId` beside `accountIds` as one more id, and `includeAccounts` beside
  `showEachAccount` as either being on; a list of more than 1000 ids is refused.
- **Describing a report** (the card, the subtitle and MCP's in the same words). Lists read "A",
  "A and B", "A, B and C", in the spec's order, with ids the ledger no longer holds counted
  after them ("an account that no longer exists", "2 securities that no longer exist").
  Tax treatments read in their fixed order, "taxable", "tax-deferred", "tax-free", "other",
  "unset", joined with "or", then "accounts". A new kind's range is its range alone, with no
  date basis or comparison. A loan the ledger no longer holds reads "an account that no
  longer exists"; a spec naming no loan reads "Loan schedule". Returns keeps "since
  inception". A security is named by its name, in a chip too, and a tax-treatment chip
  follows the list rule ("Tax treatment: X", "Tax treatments: X, Y").
- **Net worth.** Each point's net worth and its assets and liabilities are each rounded once,
  so the first can differ from the other two's sum in the fourth decimal place of a
  converted figure. `previous` and the left-out accounts are returned to MCP's history too. A
  position valued at cost is counted as unpriced only on an account that counts. The table
  lists newest first; a note under it says what the first change is against.
- **Balances.** The group of accounts in no folder is "Not in a folder", and a folder group is
  named by its path. A closed account is marked "inactive". "Count in net worth" is offered
  when an account is edited, as Tax treatment is: a new account starts counted.
- **Portfolio and allocation.** A foreign position's cost is its lots converted at their
  acquisition dates and rounded once. Only a holding's value opens its lots. A drill on a
  brokerage's row is in its currency. A position with no shares is dropped. Under Security or
  Account, the holdings drill takes the row's id. One brokerage chosen puts the allocation in
  its currency. Two brokerages with the same name are two Account rows. The home Investments
  tile's Account setting names each brokerage as it is named, no longer humanized. The
  allocation's file leaves brokerage cash out, as the table does.
- **Capital gains.** Groups rank by gain in the report's currency, one that needs a missing
  rate last. A sale's lot costs are rounded at 4 places, the last taking the remainder, so they
  add up to the sale's cost. A period with no sales shows a zero row that opens nothing; a
  drill naming a group and period with no sales is a 400. A panel's title names the clicked
  column.
- **Investment income.** The table shows no Average or % column and lists groups by total,
  largest first. A cell with no payments opens an empty panel with a zero total. The lines'
  file names the figure's currency in its last column's header. Its tile always draws the
  chart.
- **Returns.** A group's line lists its accounts in the order asked, each once; "Show each
  account" lines run by name. The summary shows in the table view too; the Returns file is
  unchanged. A link with no `showEachAccount` asks for the combined line alone; the catalog
  card opens with each account shown.
- **Loan schedule.** A reminder's end date is not read, its rule's own end is, and after that
  the terms' step continues; with a reminder no first payment date is needed. "Never paid
  off" also covers a schedule past 3000 rows. The balance today is the loan's balance
  negated, so a credit shows as negative, while what row 1 owes stops at zero, as the
  reminder's does. The default loan is the first by name, closed ones included. A state other
  than a schedule shows its sentence and no strip, table or file. The register's link shows
  to viewers too.

## Consequences

**Positive**

- Every question the server could already answer for MCP is a report: saved, pinned,
  described, exported, printed and on the home screen, read by one spec reader.
- Every figure of the new kinds opens what it is made of and equals its panel by
  construction.
- An account can be kept in the ledger without counting in net worth, and a test names every
  reader that totals net worth, so a new one cannot leave the setting out.
- A loan lists its remaining payments, split as its reminder splits them.
- Realized gains tell taxable from tax-deferred, as ADR-0066 promised.

**Negative**

- The net worth history reads `to` as exclusive over HTTP and inclusive over MCP (ADR-0104
  D5), so the two surfaces read the same bound differently.
- Every row of a loan schedule after the next assumes on-time payments with no extra
  principal; its footnote says so. A variable rate and a balloon stay out (ADR-0050).
- The Returns summary for an explicit end and `/reports/returns` for the same window can
  differ in their rates by up to a billionth (D10).
- A saved Returns card's sentence changes (D10), and a Returns link with no setting now draws
  the combined line alone.
- Investment income's panel cannot open as a Transactions report.

## Alternatives considered

**Reusing `groupBy` for a kind's grouping.** The one reader reads `groupBy` with the
aggregation's values and refuses any other, and Returns already keeps its own axis in a key
of its own (`returnsShow`).

**Investment income's drill on `/reports/lines`.** Its drill resolves a figure against the
aggregation's composition, which has no posting role and no security, so it could neither
name a Security figure nor compute the figure by the income engine's code (ADR-0117 D2).

**Leaving an account out of Cash ahead and the sidebar's totals too** (not chosen by the
owner, 2026-11-27/28). The setting means net worth figures only; the money is still in the
account, and the sidebar's totals say what each group holds.
