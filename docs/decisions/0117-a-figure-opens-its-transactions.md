# 0117 — A figure opens its transactions; the Transactions report lists them; a report exports and prints

* Status: Accepted (amends [0104](0104-reports-are-a-place-you-go.md) D4: every figure of a
  report opens the transactions behind it, and the catalog gains a Transactions report;
  amends [0116](0116-tax-date-entered-vs-implied.md) D1: the implied tax date has its first
  readers; D1 and D2 amended 2026-11-28 by
  [ADR-0118](0118-investment-balance-and-loan-reports.md): the reports of the other kinds
  open what each figure is made of, each by a read of its own under the same rule)
* Date: 2026-11-25
* Closes: FU-018's export half (c); its reports half (b) is [ADR-0104](0104-reports-are-a-place-you-go.md) D5, amended the same day
* Related: [0104](0104-reports-are-a-place-you-go.md) (the reports, their spec and the
  2026-11-25 amendments to D3, D4 and D5), [0108](0108-memo-and-tags-per-side.md) D2 and D17
  (whose register a line is read from), [0109](0109-overview-is-an-attention-first-home.md) D8
  (no figure is a browser sum), [0114](0114-benchmarks-and-currency-conversion.md) D7 and D9
  (conversion, and a missing rate fails closed), [0063](0063-mcp-server.md) (the tools that
  read the same lines)

## Context

A report's figure was a dead end. To see what made it up, the reader went to a register and
filtered it again by hand, and nothing held what the register then listed to the figure.
The one listing the server had, `ReportingRepository.ListTransactionsAsync`, could not stand
in for one:

- It reads a line from another side than the aggregation does. The aggregation counts each
  category posting from the paying account's side (ADR-0108 D2); the listing reads a
  category's register, or the line's own account's.
- It drops every posting between two categories, which the aggregation counts.
- It has no kind filter. A category's subtree can hold a subcategory of another kind (an
  income one under an expense parent), and a measure counts only its own kinds, so a list
  by subtree showed lines its figure did not count. The budget's category drill read this
  listing, so it showed such lines too and left out every posting between two categories
  that its row counted.
- It cannot say "Other" (what a top-N cut folded away), "(no payee)" apart from a payee typed
  as "(no payee)", or "(untagged)".
- Its lines are unconverted and carry no total, and ADR-0109 D8 forbids a browser sum, so a
  drill could not show a figure that matches the cell.

Nothing listed transactions across accounts with a report's filters, and nothing exported:
every CSV route in the app was an import. FU-018 asked for the tax date in an export, with
each column saying which tax date it holds. The report view is a fixed-height inner scroller
with no print rules, so a printout held only what fit in it.

## Decision

### D1 — A figure opens its transactions in a side panel (decided by the owner, 2026-11-25)

- **Every figure opens a panel at the right of the report**, 480 px wide, over the table: a
  period cell, a Total, a Previous figure, the Total row's figures, a chart segment and a
  ranked bar. Average, % of total, Change and Change % are derived and open nothing, nor does
  a "—". A figure that reads "no rate" opens, since its transactions are there to see.
- **The report stays in view.** From 1024 px the table leaves the panel room and scrolls the
  figure clear of it; narrower, the panel covers the table. While open the panel covers the
  header's buttons (settled by Claude, 2026-11-25).
- **Header:** what was clicked (the group and the period, the group and the range for a
  Total, or "Previous" and the compared window), the report's filters as its chips word them,
  the figure, and how many transactions make it up (how many lines, for a Tag report's Total
  or Other, D3).
- **List:** Date (posted, with the entered tax date under it), Account, Payee (memo under it,
  linked to that account's register with the row in focus), Category (its path, a Split mark,
  the tags under it), Amount in the report's sign: an expense is positive under Expenses. A
  category cut to fit its column keeps its own name whole and gives up its parents first, as
  a chart's label does (ADR-0104 D4), so once the ledger's accounts are read a line never
  reads as its parent alone. The server names the other side by its whole path, so where
  the parents end is read from the ledger's accounts, each one's path and its own name,
  never by cutting the path at a "/", since a name may hold one. Until the accounts are
  read, the whole name shows as one and is cut from its end. A transfer's "Transfer →" or
  "Transfer ←" gives way with the parents (settled by Claude, 2026-11-25). A line in another
  currency than the figure's shows, under its own amount, the converted amount the figure
  counted.
- **Footer:** 100 lines a page with Load more; Export CSV, that figure's lines (D7); Open as
  Transactions report (D6).
- **✕ and Esc close it**, and focus goes back to the figure; another figure replaces it. A
  change to the report's question closes it, and undoing the change does not reopen it; a
  sort or a fold does not close it.
- **Keyboard:** the table and the chart are one tab stop each, the arrow keys move between
  figures, and Enter opens one. A hovered or focused figure shows an accent outline and the
  hint "Click for transactions", with no count: a count would be one more figure per cell
  (settled by Claude, 2026-11-25).
- **A home tile opens nothing.** Its only control stays "Open report →" (ADR-0104 D2).

*Amended 2026-11-28 ([ADR-0118](0118-investment-balance-and-loan-reports.md) D4).* The kinds
that are not built from transactions open what their figure is made of instead, in a panel
of the same width with the same Esc and focus rules (`ReportSidePanel`; this decision's own
panel is unchanged): a net worth point its balances on that day, a balance its account's
register at that date, a holding its lots, an allocation row its holdings, a capital gains
figure its sales with their lots, an investment income figure its payments. A loan's rows and
the Returns summary open nothing. Only the balances panel offers to open as a report of its
own (Account balances); an investment income figure does not open as a Transactions report,
which by D6 is offered only where its filters can list exactly the figure's lines, and no
Transactions filter names a security or the income posting role.

### D2 — The panel's figure is the cell, computed by the code that computed the cell (settled by Claude, 2026-11-25)

`GET /api/ledgers/{id}/reports/lines` takes the request that drew the figure (every spec key
of ADR-0104 D5) and says which figure: a group (`drillGroupId`, `drillPayee`,
`drillNoPayee`, `drillUntagged`, `drillKind`), Other (`drillRest`), or none for a Total; a
period (`drillPeriod`, as `ReportRow.period` spells it), or none for the whole range; and the
window (`drillWindow=previous` for a Previous figure, else this one).

Its `total` is not a second computation that agrees with the summary. In one REPEATABLE READ
snapshot the server resolves the summary's own windows, runs the summary's own composition,
and reads the clicked figure out of that result, in the figure's currency (an account's own
under Account grouping, else the reporting currency). So the panel's figure equals the
cell's whatever the rounding, the conversion or a later change to either, and a rate missing
for the cell is missing for the panel. A group drill composes without the report's top-N
cut: a cut chooses which rows are drawn and never changes a cell.

A test drills every figure a fixture's summary shows, for every grouping, period
(None, Month, Day), roll-up on and off, a top-N cut that leaves an Other, and comparison on
and off, and holds each drill's `total` to the figure, and the sum of its lines to the figure
within D3's rounding of converted lines: exactly where no line converts. Its fixture holds a
rate with more than four decimal places and postings that carry two tags, so both of D3's
rules can fail it.

*Amended 2026-11-28 ([ADR-0118](0118-investment-balance-and-loan-reports.md) D4).* Each of the
other kinds' drills is its own read under the same rule: the panel's total is computed by the
code that computed the figure, in the same read, and a gate test drills every figure of its
fixture and holds the panel to it. The balances on a net worth point's day are valued by the
one valuation the point is; a holding's lots and an allocation row's holdings are summed from
the same per-position figures as the row; a capital gains or investment income drill
composes its report in one snapshot and reads the clicked figure from it. Investment income's
lines are not this decision's `/reports/lines`, whose drill resolves against the
aggregation's composition, which has no posting role and no security.

### D3 — The lines are the figure's postings, read from the paying account's side (settled by Claude, 2026-11-25)

- **The same postings the figure counted:** the aggregation's own legs, filters, measure
  kinds, window and date basis, narrowed to the group the way the summary groups. One line
  per category posting, read as the paying account's register shows it (ADR-0108 D2), so a
  split's lines are listed apart, each with its own leg.
- **A posting between two categories is listed too**, with the other category as its account
  and no cleared status.
- **A category under roll-up means its subtree, of the measure's kinds only.** An income
  subcategory under an expense parent is not listed under Expenses, as the figure does not
  count it.
- **The budget's category drill is a drill into the budget's own figure.**
  `GET /budget/transactions` asks this engine for the lines behind a budget row: the month's
  spending by category, rolled up, the same question the row's figure is summed from
  (`BudgetProgressRepository.MonthSpec`), drilled to the row's category. So it lists exactly
  what the row counts: the subtree, only the kinds spending counts, and a posting between two
  categories, from the other category's side (defect, fixed here: it read the listing above,
  which listed lines of kinds the row does not count and left those postings out). Its
  response keeps its shape and its page of 1 to 200 lines, 25 by default, newest first. A
  line is in the sign of the side the money moved in, a spend negative, so the lines' amounts,
  negated, add up to the row; a posting between two categories carries no `status` (null),
  since a category's leg is never reconciled and no real account paid it; every other line
  carries the paying account's, the rule a category's line in the transaction listing reads
  too. The budget page prints each line negated, in the row's sign: a spend as the row reads
  it, and a refund or money moved out to another category as the negative it is, so what it
  lists adds up to the row; it shows no status (defect, fixed here: it printed each line's
  size, so a refund read as a spend). Its memo and tags are now the ones the paying account's
  register shows, as on every drill, where they were the category's register's (settled by
  Claude, 2026-11-25).
- **Other** is exactly what the summary's `rest` sums: the server rebuilds the report's top-N
  cut, the one the summary drew, and lists the postings of every group the cut leaves out.
  In the compared window it is the same cut, so a group with money only there that the cut
  had no room for is in Other ([ADR-0104](0104-reports-are-a-place-you-go.md) D4).
- **A period** is read back from its label and cut to the window, so a partial first or last
  period lists only what the cell counted. A Previous figure is the compared window as a
  whole: the summary compares row totals, not periods (ADR-0104 D4).
- **Each line carries its amount in its own currency and `convertedAmount`**, converted at
  the rate of the day the report dates it on (its posted day, or its implied tax date under
  the tax-date basis) and rounded to 4 places on its own, the bound read-side figures keep
  (ADR-0114 D15). The figure converts each currency's sum per day and rounds once. So where a
  rate has more than four decimal places, a drill's converted lines can differ from its figure
  in the fourth decimal place: by up to half a unit for each line that converts, and half a
  unit for the figure's own rounding. Where no line converts they add up to it exactly. The
  panel's figure is always the cell's (D2), never the sum of the lines. Sending each line
  unrounded, or splitting a figure's rounding over its lines, was not done: a line belongs to
  several figures at once (its cell, its row's Total, its period's Total) and is read a page
  at a time, so no one split makes every figure exact (settled by Claude, 2026-11-25).
- **Under Tag grouping, a Total or Other lists a posting once for each tag it counts it
  under.** Such a figure counts a posting once per tag in scope, as the tag view's footnote
  says, so its drill lists one line per posting and tag: any period's Total, the whole
  range's, the compared window's, and Other in either window, where only the tags the cut
  left out count, so a posting with one drawn and one folded tag is one line in Other. Each
  such line names its tag (`countedTag`), and the untagged group's lines name none; `count`
  is the number of lines, and the lines add up to the figure. They sort in the usual order,
  then by tag name and tag id, so every page reads one order. The panel counts lines rather
  than transactions and says why ("A transaction with several tags is listed once under
  each, as this figure counts it."), each line says "Counted under" its tag, and the tag
  footnote reads under the chart as under the table (settled by Claude, 2026-11-25; defect,
  fixed here: the drill listed each posting once, so its lines added up to less than the
  figure). One tag's own figure, and every other grouping's, lists a posting once.

### D4 — Filters take several values each (decided by the owner, 2026-11-25)

Both reports and the drill take the same filters, from a Filter popover with the register's
look and a chip row under the controls:

- **Accounts** (closed ones too, ADR-0085), **Categories** (each with its subcategories),
  **Payees** (exact names, and "(no payee)"), **Tags** (and "Untagged"), **Amount** (at least,
  at most), **Text**, **Cleared** (All, Cleared, Not cleared).
- **Within a filter any value matches; across filters every one must hold.** "(no payee)"
  and "Untagged" are one more value of their filter.
- **Read from the side the report reads** (settled by Claude, 2026-11-25): Income and Expenses
  reads the paying account's side, so Accounts is the account the money moved in, Tags the
  tags in play there, and Cleared that account's leg, with reconciling and pending counted as
  not cleared and a posting between two categories matching neither. The Transactions report
  reads each line's own side (D5).
- **Amount** compares the size of the amount the report counts, in each transaction's own
  currency; on a ledger with more than one currency the field says so (settled by Claude,
  2026-11-25).
- **Text** matches what the register's search matches, case-insensitive and as written (no
  wildcards): payee, the memo shown, check number, category name and tag names. It applies
  when typing pauses, at once on Enter, and as the Filter popover closes, and a space typed
  before a pause stays in the field (settled by Claude, 2026-11-25).
- **A saved filter is a list of ids** (`accountIds`, `categoryIds`, `tagIds`); an id the
  ledger no longer holds reads "an account that no longer exists" (or category, or tag), and
  a merge rewrites the merged-away id to the survivor (ADR-0104 D3, amended the same day).
- **Bounds** (settled by Claude, 2026-11-25): the server reads at most 1000 values in each of
  `accountIds`, `categoryIds`, `tagIds` and `payees`, counted as given, and at most 500
  characters of `text` once trimmed, in a request and in a stored spec alike, and refuses
  more with a 400 naming the key (ADR-0104 D5). The Text field takes at most 500
  characters, the server's bound, so the app never sends more text than the server reads.
  The app sends its lists in a request's address, which holds far fewer than 1000 values,
  so no list it can build comes near that bound.

### D5 — The Transactions report (decided by the owner, 2026-11-25)

- **A third catalog entry**, between Income and Expenses and Returns: "Every transaction in a
  range, filtered and sorted, ready to export." Its spec carries `kind: 'transactions'` on the
  same route, the marker ADR-0104 D6 gave Returns. It opens on the last 3 months.
- **Its lines are every leg of an account the sidebar lists**, closed ones included, each read
  from its own register's side. A transfer is listed once for each account it touches.
  Categories and Holdings siblings list nothing of their own, so a brokerage's buy or sell is
  a Transfer line that names no other side, as the brokerage's register names none of its own
  Holdings account ([ADR-0028](0028-investment-register-surface.md)): its other side is the
  Holdings sibling, and the server sends the line's `counterpartyAccountId` and
  `counterpartyAccountName` as null, so the report's Category reads "—" and the CSV's is
  empty. The line stays listed, and counted in Money in, Money out and Net. Which side a line
  names is the server's rule alone, one condition (`AgainstOwnHoldings`) that the transaction
  listing (MCP `list_transactions`, a tag's page) reads too; the report draws what a line
  names and keeps no rule of its own (settled by Claude, 2026-11-25). That listing, given no
  account, also reads the accounts this report reads (`AccountsRepository.NotAHoldingsSibling`),
  so it lists no leg of a Holdings sibling either: every investment event that has a leg
  there has one on its brokerage, carrying the same tags, so each is still listed, on the
  brokerage. An account the listing is asked for by id is listed whatever it is (settled by
  Claude, 2026-11-26).
- **Kinds:** Expense, Income and Transfer, by the category on a line's other side, or Transfer
  when that side is another account. All three is the default and also lists lines on an
  adjustment category; at least one stays on.
- **Income and Expenses keeps leaving transfers out.** A transfer is listed here, never
  counted there.
- **Filters** are D4's, read from the line itself: its own account, the category on its other
  side (with subcategories), its own tags, status and amount, and Text also over the other
  side's name, so a transfer is found by the account it went to (settled by Claude,
  2026-11-25).
- **Sort:** Date, Amount (signed, in each line's own currency) or Payee, either way; ties go
  newest first, then in the order the transaction's lines were entered, so every read pages
  through one order (settled by Claude, 2026-11-25).
- **Totals over every line, not the page:** Money in, Money out and Net, converted into the
  reporting currency by the server, withheld with the missing rate named when one is missing.
- **Columns:** Date, Account, Payee (memo), Category (tags, its name cut as the panel's, D1),
  Status, Amount in the register's sign; 100 a page with Load more. A transfer's two sides, when they sit together, are drawn
  as a pair: two lines pair only when each names the other's account and their amounts have
  opposite signs, so two lines of one transaction that are not one posting's two sides, such
  as two outflows of a split transfer, never pair, nor does a line that names no other side
  (settled by Claude, 2026-11-25).
- **Never a chart** (ADR-0104 D4). Saved, pinned, shared and described like any report. As a
  home tile it lists its newest 10 lines, whatever its saved sort, and "Open report →"
  (settled by Claude, 2026-11-25).

### D6 — "Open as Transactions report" (decided by the owner, 2026-11-25, with D1)

The panel's link opens an unsaved Transactions report whose filters say the figure exactly:
the measure becomes Kinds (Expenses → Expense, Income → Income, Both → both), the group
becomes its filter, the period becomes a fixed range cut to the window, and a Previous figure
the compared window. The report's own filters and date basis carry over. It is named as the
panel's header, and a "Back to <report>" link returns to the report as it was. The name lasts
while the report lists the figure's lines: any change but a sort makes it "Transactions",
and undoing the change does not bring the name back; "Back to" stays. A saved report keeps
its name and shows "Edited" instead (settled by Claude, 2026-11-25).

It is offered only where filters can say the figure (settled by Claude, 2026-11-25): not for
Other, a parent category's own postings while it has subcategories, an Adjustment group, an
account that is a category, or a figure any of whose loaded lines is a posting between two
categories, which the Transactions report does not list. Nor for a Tag report's Total, which
lists a posting under each tag it counts (D3) where the Transactions report lists it once,
so its totals could not be the figure; nor for a tag outside the report's own tag filter,
whose figure counts what carries that tag and one of the filter's, which one tag filter,
matching any of its tags, cannot say; nor for the untagged group under a tag filter that
leaves untagged transactions out. A tag the filter holds opens as that tag alone.

### D7 — Export (settled by Claude, 2026-11-25; where the Transactions CSV waits decided by the owner, 2026-11-26, and how many wait at once settled by Claude, 2026-11-26)

Every report view has an Export menu: Income and Expenses offers Table as CSV, Transactions
as CSV and Print; Returns offers Table as CSV and Print; the Transactions report offers
Transactions as CSV and Print, since a table of the pages loaded would read as complete while
missing lines. A failure the menu says, a refusal from the server among them, shows only
while the question it was asked of is on screen: once the range, a filter or any other
setting the server reads changes, on all three reports, the menu no longer says it, and a
failure that arrives after such a change is never said; a change only the screen reads, such
as switching between table and chart, leaves it shown. An export in flight holds the Export
button, busy, until it settles, whatever changes on screen meanwhile, so one press is one
file (ADR-0023 §L).

- **Table as CSV** is built in the browser from the server's figures: the table as shown, in
  its columns and its sort, every row whether folded or not, each name by its whole path, the
  Total row last. On a chart it asks the table's question, never the chart's cut. It sums
  nothing. It is always the answer to the question on screen: asked while a changed question
  is still running, on Income and Expenses or on Returns, it waits for that answer rather than
  writing the one the view still shows (defect, fixed here). On Income and Expenses a table
  answer the app already holds is reused only while it is fresh, by the rule the chart's own
  figures follow: one older than the app's 30 seconds, or marked out of date by a rate
  refresh, is read again. On a table that read also redraws the table, so the screen and the
  file agree.
- **Transactions as CSV** is built by the server, `GET …/reports/lines.csv`, with the same
  parameters as D2 and no paging: every line, read whole in one snapshot into a buffer, the
  snapshot then ended, and only then sent. So a slow download holds that buffer, never a
  database connection or a snapshot; slow downloads that each held a connection for as long
  as they took could take every connection the instance has. A refused question is still a
  400 before any byte, and a database failure while reading is a 500 before any byte rather
  than a file cut short (settled by Claude, 2026-11-25). Columns: Posted date, Tax date
  (entered), Tax date (used), Account, Payee, Category, Memo, Tags, Status, Amount, Currency,
  Amount (in the reporting currency); the lines of a Tag report's Total or Other (D3) add
  "Counted under tag" after Tags, and no other file has it. Memo and tags are the stored
  presentation the register shows (`AnnotationReaderCatalogTests`).
- **The buffer is memory only, at most 64 MB** (decided by the owner, 2026-11-26). It never
  reaches disk: a file there would hold every exported line's payee, memo, tags and amounts
  unencrypted, outside the database and its backups, and would stay behind if the server
  died mid-export. Of an export that would be larger than the cap, nothing past the cap is
  kept and no line is built past it; the driver still reads and discards the query's
  remaining rows before the snapshot and its connection are released, at the database's
  pace, never the client's. Then it is refused, before any byte, with a 422 ProblemDetails,
  `code` `report-export-too-large` and the detail "This export is larger than 64 MB. Narrow
  the range or the filters and export again." The Export menu and the drill panel show that
  detail where they show any export's failure, and save nothing. The cap is a constant of
  the code, `ReportLinesCsv.MaxExportBytes` (64 MiB), not a setting, and the detail is that
  fixed text. It is derived from the API container's default `mem_limit` (1 GiB), within
  which the GC keeps the managed heap to three quarters, 768 MiB. An export at the cap holds
  its 64 MiB buffer until its download ends. The buffer starts at 64 KiB, larger than any
  one write to it, and doubles each time it grows. The cap is 64 KiB doubled ten times, so
  the last growth lands exactly on the cap: the buffer holds the old 32 MiB array and the
  new 64 MiB one together, 96 MiB, its peak (`ReportLinesCsv.PeakExportBytes`). A stream of
  the default first size started the doubling from whatever its first writes came to, and
  could hold a file just under the cap in an array of nearly twice it (defect, fixed here).
  The cap must stay 64 KiB doubled a whole number of times, which a test pins. The file is
  sent from the buffer 64 KiB at a time, each chunk once the last is taken, so the server
  holds no second copy of it, only about 64 KiB in flight; one write of the whole buffer
  would have the server copy all of it before a slow client took any. The cap does not
  follow `COFFER_API_MEM_LIMIT`; how many exports are held at once does (below).
- **At most four exports are held at once, fewer on a smaller heap** (settled by Claude,
  2026-11-26). The cap bounds each export; `ReportExportMemoryGate`, the import's
  `ImportMemoryGate` for several, bounds how many are held at once, across every user and
  ledger, so that a member of a ledger, a viewer as much as an owner, cannot take the API's
  memory from everyone by starting many slow downloads. The count is as many as half the
  managed heap takes at an export's 96 MiB peak, at least one and at most four. It is read
  once when the server starts, from the GC's heap limit
  (`GC.GetGCMemoryInfo().TotalAvailableMemoryBytes`, which the GC sets as the process
  starts, before any collection). That gives four under the default 1 GiB limit (a 768 MiB
  heap: 4 × 96 MiB = 384 MiB, half of it), three from 768m, two from 512m and one below that.
  The other half is left to everything else the app holds, and no setting changes the
  count. An export takes its slot once its request has been read (a malformed one is a 400
  whatever the load) and before any line is read, and holds it until the response has
  completed, whether the download finishes or is abandoned, since the buffer lives until
  then; a refusal or a failure releases it at once. An export asked for while every slot is
  held is refused at once, before any line is read, with a 422 ProblemDetails, `code`
  `report-export-busy` and the detail "Other exports are being prepared or downloaded, and
  the server holds N at a time in memory. Try again in a moment.", N being the server's
  count, or with one slot "Another export is being prepared or downloaded, and the server
  holds one at a time in memory. Try again in a moment." The Export menu and the drill
  panel show that detail as they show any export's failure.
- **The format:** UTF-8 with a byte-order mark, RFC 4180 quoting, CRLF line ends, dates
  `yyyy-MM-dd`, amounts in the invariant culture at the currency's places without grouping,
  converted amounts as each line carries them, at up to 4 places (D3), tags joined with "; ".
  A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading
  `'`, so a spreadsheet does not run it as a formula. Amounts and dates are never prefixed: a
  refund stays a number.
- **File names:** "<report> <range>.csv", "<report> <range> transactions.csv", and a drill's
  "<report> <group> <period or range> transactions.csv", made safe to save in the browser and
  again on the server.

### D8 — Print (settled by Claude, 2026-11-25)

Print prints the report: its title, description, describer, a line naming its filters, and
the whole table across pages, with no sidebar, controls or inner scroll. A drill panel that is
open prints under the table with the lines it has loaded. The "Edited" chip and the table's
Expand all · Collapse all do not print.

- **A landscape page, and the whole width.** A report prints on a landscape page of its own
  (`@page report`, 10 mm margins; named, so no other printout is turned). A table wider than
  that page (twelve months and a comparison) would be cut at its edge, so as the print starts
  each table of the report is measured at the least width it lays out at on paper and zoomed
  by what the page has room for; one that fits is left alone, and the zoom goes once the
  print dialog closes. The browser lays the page out for paper only after the print starts,
  so while the tables are measured the report carries a mark (`data-print-measure`) that lays
  it out by the paper's rules that change a table's width: a line cut short wraps, the drill
  panel's table lays out by its content, and what does not print takes no room. So a long
  memo or category path wraps in its column rather than shrinking the whole table. The mark
  is set and removed before anything is painted, and a scrolled table is put back where it
  was. The page is taken as US Letter's in landscape, the narrower of the two common papers,
  so the table fits on A4 too.
- **The light theme.** Paper is white and the browser drops the page's backgrounds, so a dark
  theme's pale ink would print pale on white. While it prints, the page wears the light
  theme, its accent direction kept, whatever the screen wears; the screen's comes back when
  the dialog closes.
- **No column over the next.** On paper the drill panel's table lays out by its content
  rather than its fixed on-screen widths, so no column is narrower than what it holds (a date
  or an amount never wraps), and a line cut short on screen wraps inside its own column, so it
  prints whole. A category path, cut parents-first on screen (D1), prints as one run of text
  that breaks after a separator, never inside a name.

The rules live in `index.css` (`data-print`), since the page's content policy refuses inline
styles; each print rule that changes a table's width has a twin under `data-print-measure`
outside the print media, and a test holds each pair to the same declarations. The zoom and
the theme are set while the browser prints (`reportPrint.ts`): a stylesheet cannot measure a
table, nor change the theme without a second copy of every light token.

### D9 — A line names both tax dates (settled by Claude, 2026-11-25)

Every line carries `transactedAt`, the tax date entered (null when none), and `taxDate`, the
tax date used: the implied tax date of ADR-0116 D1, through `ImpliedTaxDate.Day`. The panel
shows the entered one under the posted date, as the register does, and the CSV writes both,
so a reader can tell a tax date someone entered from one that is the posted date. Under the
tax-date basis a line is windowed, dated, sorted and converted on its implied tax date.

## Consequences

**Positive**

- Every figure can be checked against its transactions, and the panel's figure is the
  cell's by construction; the lines add up to it, within D3's rounding of converted lines.
- One line engine serves the drill, the Transactions report, its CSV, the budget's
  category drill and MCP's `run_saved_report` (ADR-0063, amended the same day).
- A transfer can be listed and exported across accounts without counting it as spending.
- FU-018 is closed: the tax-date basis is ADR-0104 D5's, and the export writes both tax
  dates.

**Negative**

- A Tag report's Total and Other list a posting under each tag they count it under, so
  their lines outnumber their transactions, and they do not open as a Transactions report
  (D3, D6).
- A drill's converted lines can differ from its figure in the fourth decimal place, where a
  rate has more places than that (D3).
- The Transactions CSV is read whole before its first byte is sent, so a large export starts
  only once it is complete, and waits meanwhile in memory; an export larger than 64 MB is
  refused, and has to be narrowed or split, and one asked for while as many others as the
  server holds are being prepared or downloaded (four under the default memory limit, fewer
  under a smaller one) is refused, and has to be tried again (D7).
- "Open as Transactions report" judges a posting between two categories by the lines loaded,
  so a figure whose only such posting is on a page not yet loaded still offers it, and the
  report then lists one line fewer.
- A drill and its CSV are in the report's sign, while the Transactions report and its CSV are
  in the register's sign: the same refund is positive in one and negative in the other.
- MCP `list_transactions` keeps its own listing (ADR-0063, amended the same day): it reads a
  category's register and pages up to 500, which the report's lines do not, so a transfer
  there reads from its outflow leg, where the Transactions report lists it once per account.
- The drill test drills every figure of a fixture across its whole matrix, so it is among
  the slower integration tests.
- While the print dialog is open, the page behind it shows the light theme (D8). A table
  zoomed to fit the page (many day columns) prints small, and a paper narrower than US Letter
  in landscape can still cut it.

## Alternatives considered

**A click opens the Transactions report as a page** (rejected by the owner, 2026-11-25). The
reader leaves the report to see a figure's transactions and comes back to check the next,
losing the figure from view while reading its lines. The panel keeps the two side by side,
and the page is one press away (D6).

**An "Include transfers" option on Income and Expenses** (rejected by the owner,
2026-11-25). A transfer is neither income nor spending: counted, it would make Expenses
include money that only moved between the ledger's own accounts, and what a saved report's
figure means would depend on a switch. The Transactions report lists transfers, with Kinds to
pick them out (D5).

**One value per filter** (rejected by the owner, 2026-11-25). The common questions name
several values ("these two cards", "these three categories"); one value each needs a report
per value or no filter at all. Several values, any within a filter and all across them,
answer them in one report. The tag filter became a list with them, so `tagId` gave way to
`tagIds` (ADR-0104 D3).

**Compare only when Period is None** (rejected by the owner, 2026-11-25). A monthly or yearly
report could not be compared at all. Comparing row totals works at any Period setting; the
period columns are not compared (ADR-0104 D4).

**The Transactions CSV waiting in a temporary file, or sent as it is read** (rejected by the
owner, 2026-11-26, for memory only with a cap). A file in temp, as first built, held every
exported line unencrypted on the container's disk, stayed there after a crash, and had no
size limit, so any member could fill the disk with large exports at once. A size limit would
leave the plaintext on disk; encrypting the file with a key held in memory for that export
alone would make a file left behind unreadable, at the cost of more code. Sending rows as
they are read, with a time limit,
puts nothing on disk but cuts off a slow download, and a few slow ones can still hold every
connection until the limit ends them (D7).

**A fiscal-year setting** (rejected by the owner, 2026-11-25, against a recommendation of a
month-only ledger setting). The owner chose calendar years only. A setting would have been
read by every year and quarter preset, the period columns, the describer and the comparison
windows; without it a year means one thing everywhere (ADR-0104 D5).

## Amendment, 2026-12-27 — a phone has no Print (ADR-0135)

[ADR-0135](0135-phone-layout-for-the-remaining-pages.md): the phone's report actions sheet offers the CSV exports and no
Print, because a handset has no reliable print path. A figure still opens its transactions, in a sheet. The desktop's
Export menu and print are unchanged.
