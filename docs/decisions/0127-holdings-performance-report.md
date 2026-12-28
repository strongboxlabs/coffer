# 0127 — Holdings performance: a report of its own, one time-weighted row per security

* Status: Accepted (amends [0118](0118-investment-balance-and-loan-reports.md) D1 and D14 and
  [0104](0104-reports-are-a-place-you-go.md) D6: an eleventh kind; amends
  [0063](0063-mcp-server.md) and [0068](0068-mcp-write-surface.md): the tool and the saved kind
  follow; builds on [0114](0114-benchmarks-and-currency-conversion.md) D7 and D9)
* Date: 2026-12-14 (amended 2026-12-15: D13 Show inactive securities, D14 the layout)
* Related: [0122](0122-the-security-page-is-three-tables-that-hold-all-their-rows.md) D7 (the
  label and default), [0104](0104-reports-are-a-place-you-go.md) (the reports, their spec, their one
  reader), [0114](0114-benchmarks-and-currency-conversion.md) (Returns' series, benchmarks,
  conversion and a missing rate), [0118](0118-investment-balance-and-loan-reports.md) (the
  catalog, `securityIds`, the investment income predicate), [0117](0117-a-figure-opens-its-transactions.md)
  (export and print), [0063](0063-mcp-server.md) and [0068](0068-mcp-write-surface.md) (MCP)

## Context

The Returns report answers "how did this portfolio do", with brokerage cash, deposits and
withdrawals folded into one time-weighted line per account or group. It cannot answer "how did
each holding do", abstracted from when it was bought and sold: one row per security, the
fund's own price change plus what it paid, over a range, with a holding that was sold still
listed and measured up to its sale. Portfolio shows what is held on one day, and Capital gains
what a sale realized; neither is a rate of return over a range.

## Decision

### D1 — A report of its own, not a Returns mode (decided by the owner, 2026-12-14)

- **A new catalog entry**, `holdings-performance` (Holdings performance), the eleventh kind of
  the spec on the one `/reports/view` route (ADR-0104 D6's marker, ADR-0118 D1). It is saved,
  pinned, shared, described, exported, printed and put on the home screen like any report
  (ADR-0104 D2 and D3, ADR-0117 D7 and D8), through the same header, rows of controls, Filter
  and chips.
- **Not a Returns mode**: Returns' unit is an account or a group of accounts with its cash;
  this report's unit is a security. They share the calculator and the series conventions, not a
  spec or a view.
- **The saved spec holds** `accountIds` and `securityIds` (both filters, both saved),
  `showInactive` (a third filter, D13; the browser saves it only when false),
  the range and window keys, the period (`Month`, `Quarter` or `Year`) and the benchmark
  symbol. The default range and period are the Returns kind's. `accountIds` names the ledger's
  brokerages, as for the other investment kinds (ADR-0118 D1).

### D2 — The per-security model (decided by the owner, 2026-12-14)

The rate for one security is the existing time-weighted calculation (`ReturnsCalculator.Twr`
and `TwrChain`, unchanged) run over that security's own boundaries, so a row measures the
holding and not when its owner chose to trade.

- **Boundaries** are the window's start and end and each instant at which that security has a
  flow. A period end is never a boundary.
- **A purchase, or shares arriving in kind, is money in; a sale, or shares leaving in kind,
  is money out**, both valued at the same day's valuation unit price (value over quantity at
  that instant), not at the execution price. A move between two selected accounts cancels; a
  move from outside the selection is a flow, by the in-kind span rule Returns uses.
- **A full sale** leaves no position at or after the instant, so its value before the sale is
  built from the quantity held before it and the same day's close: the position of that slice
  just before the instant is read. The unit price is, in order: the same day's close from the
  stored prices; else the price that position was held at, when that was a close (or the event
  is an in-kind move); else, for a sale, the sale price itself, the valuation rule's
  last-trade tier. This holds for shares leaving in kind in full too, whose legs carry the
  lots' cost basis: they take the position's own price, and the legs' own amount is used only
  when no position was held.
  Income or a fee that lands after a position was sold in full, with nothing held, is counted
  at the sale, so a row's income and gain and its percentage describe the same stretch. "Sold
  in full" is judged on the slice that was paid (a security in one account), not on the pooled
  holding ([0130](0130-income-after-a-slice-is-sold-is-judged-per-slice.md)); for a money market,
  bond or unclassified security the payment is spread over its slice's interval by share-days
  instead ([0131](0131-payments-to-an-accruing-holding-are-spread-by-share-days.md)).
- **Income on a security** (a dividend, a distribution or interest, by the investment income
  predicate of ADR-0118 D9) counts on its pay date as a distribution out of the holding, which
  is the same as reinvesting it at that day's close, as a benchmark's dividend-adjusted close
  does. A reinvested dividend (an income leg and a buy leg the same day) nets to no flow. A fee
  posted against a security is negative income: rows are net of fees.
- **Several events on one security at one instant are netted into one boundary**, since the
  calculator takes one flow per boundary.
- **One security in several selected accounts is one holding**: quantity, value and flows are
  pooled after each slice is converted to the report currency at that instant's day rate
  (D8).
- **Gain in money** is end value less start value less net bought (at the valuation price) plus
  income, in the one currency.

### D3 — The roster and its order (settled by Claude, 2026-12-14)

A security is a row when it has a non-zero position at the window's start, or any flow, income
or change of quantity inside it, so a fully sold holding appears. A row carries its shares and
end value (none when sold), income, gain, cumulative time-weighted return, annualized return,
the difference to the benchmark, the days it was covered (a stretch with nothing held is
skipped), the day it was sold, the day it was first held when that was inside the window, and a
flag when a price at either end is a cost, not a market price. Still-held holdings come first,
by end value descending; sold ones follow, by sale date descending, fixed by the server.

### D4 — The combined line is holdings only (decided by the owner, 2026-12-14)

"All holdings" is the pooled chain of the same per-security rules: securities and their income,
with no brokerage cash and no income or fee that names no security. It therefore does **not**
equal the Returns report's All-accounts line, and the report's footnote says so. The owner chose
this over a combined line that includes cash because the report answers a question about
holdings, and a line with cash in it would answer Returns' question. The benchmark is drawn
through Returns' own benchmark path against the combined chain, so a symbol the ledger lacks or
a benchmark without history is answered, not refused (ADR-0114).

### D5 — The server returns every holding's series; ticking is the browser's (decided by the owner, 2026-12-14)

The series carries the chart's dates once, the combined cumulative values, the benchmark's
values on the same dates and, for each holding, its security id and its values aligned to those
dates. Values are cumulative fractions from zero (the index over 100, less one), so the chart
shows a percent from 0%. Which holdings are drawn is a choice made in the browser with the
rows' checkboxes: it is not in the saved spec and is not sent to the server. What is saved is
the filter (accounts, securities and, D13, inactive securities), which does change what the
server computes. The series is
sampled at period ends with Returns' cap of 600 marks.

### D6 — Annualized only when a year is covered (settled by Claude, 2026-12-14)

A row's annualized time-weighted return is given only when its covered days are at least a
year; otherwise it is null with the reason `under_a_year_covered`, so annualizing a short
stretch never magnifies it (this report's own rule: covered days of at least a year; ADR-0063
annualizes any covered span for `returns` and ships the covered years instead of a minimum,
and `under_a_year_covered` appears for `returns` only in `returns_series`' trailing-year
money-weighted figure, a different test). The other reasons are Returns'
(`before_first_funding`, `no_invested_base`, `negative_cumulative_growth`, `rate_unavailable`).

### D7 — Plain signed figures (settled by Claude, 2026-12-14)

Gains and returns are signed text in the table's ordinary colour, not red and green, as the
Portfolio and Returns reports show them. A holding priced at cost is tagged "at cost", as
Portfolio tags it; a sold one "Sold" with its date, one begun inside the window "Added" with
its date.

### D8 — Currency and a missing rate (ADR-0114 D7 and D9)

The report is in the ledger's reporting currency, or in the account's own currency when exactly
one account is selected, each slice converted at its own day's rate before pooling and never
summed across currencies. A missing rate nulls that row's figures with `rate_unavailable`,
naming the pair and the day; a partial sum is never returned.

### D9 — Income and fees that name no security (settled by Claude, 2026-12-14)

They belong to no holding, so they are neither dropped nor spread. The answer carries them as an
"unattributed" income and fees figure and the report prints it in a footnote line.

### D10 — MCP

`GET /reports/holdings-performance` answers the report, and the MCP tool
`holdings_performance` returns what it returns for the same arguments (accounts,
securities, `showInactive`, range, period, benchmark), and `run_saved_report` runs the new kind and
`list_saved_reports` names it, with the card's sentence like any other (ADR-0118 D14). A
request the reporting code refuses is a 400 on HTTP and a named refusal in MCP.

### D11 — No migration (confirmed by reading migration 308)

The report is read-only: no table, no column, no stored figure. Migration 308's
`saved_reports_repoint_security` rewrites `securityIds` in every saved report that holds it,
without matching on the kind, so a security merge already repoints the new kind's saved filters
(ADR-0118 D13). The spec reader's key set grows by nothing. (Amended 2026-12-15: it grows by
`showInactive` (D13), a boolean that no merge repoints, so migration 308 still covers every key
that needs it.)

### D12 — What it does not do

No brokerage cash and no deposits or withdrawals (that is Returns). No per-lot figure (that is
Portfolio). No tax or realized-gain split (that is Capital gains). No money-weighted rate. No
attribution of income that names no security (D9).

### D13 — Show inactive securities: a server-side filter, shown by default (decided by the owner, 2026-12-15)

- **The key** is `showInactive` (a boolean), in the request and in the saved spec. Absent means
  shown: the default is computed, never stored. The browser writes `showInactive=false` only
  when "Show inactive securities" is unticked and omits the key otherwise; the server also
  accepts `true`, and a request without the key returns what it returned before this decision,
  byte for byte. Like `accountIds` and `securityIds` it is a saved filter, part of the saved
  spec.
- **What it tests** is the security's own flag, `securities.is_active`, which the user edits.
  It does not mean nothing holds the security: an inactive security that is still held, or was
  sold in the window, is hidden all the same. The Securities page is the model for the label
  and the default (ADR-0122 D7: "Show inactive securities", on).
- **Excluded before anything is computed.** With `showInactive=false` an inactive security is
  removed from the roster first, so the rows, every series, the "All holdings" line, the
  summary strip and the CSV all describe the same set of securities and agree with one another.
  A security picked in `securityIds` that is inactive is hidden too: the filters narrow each
  other. Income and fees of an excluded security belong to it, so they leave with it and are
  not counted as unattributed (D9); items that name no security are unchanged.
- **The window does not move.** A since-inception window starts at the first share movement of
  the holdings the request's own picks name, hidden or not, so hiding a security leaves the
  window, and so the unattributed income and fees read over it, exactly as they are with the box
  ticked. With every security hidden the window and the unattributed figures are still those of
  the ticked box, and the rows are empty.
- **What an empty answer says.** When hiding left no holding, the answer carries
  `hiddenInactive`: how many of the hidden securities had share movements in the selected
  accounts by the window's end. It is absent otherwise (so an answer without the filter is
  unchanged, byte for byte), and the browser words its empty state from it and from nothing it
  guesses (a window that is empty for another reason does not mention the box).
- **Refusals.** The key given twice is a 400 "showInactive must be given once."; a value that is
  not exactly `true` or `false` (a JSON boolean reads as those words; `False`, ` false ` and `1`
  are refused) is a 400 "showInactive must be true or false.", on a save with the `spec.`
  prefix. An empty value or a stored null reads as absent, as the benchmark key reads it. The
  kind's one reader reads the key for a request and a stored spec, so the browser, the card and
  `run_saved_report` read one spec one way.
- **Described** by the card's sentence only when false: the Holdings performance subtitle ends
  " · inactive securities hidden", in the server's words and the browser's, which match.
- **Why the server, not the browser.** D5 leaves the drawn holdings to the browser because they
  change no figure. This filter changes the combined line, the summary and the CSV, which only
  the server can compute from the narrowed set; a browser-side hide would leave "All holdings"
  including securities the table no longer lists.
- **Where the box sits** (decided by the owner, 2026-12-15). Beside the Filter, not in it, as on
  the Securities page: the Filter's count and Clear all ignore it and it has no chip. The saved
  spec holds it with the filters all the same.
- **Rows are not greyed** (decided by the owner, 2026-12-15). With the box ticked an inactive
  security's row reads exactly as an active one's: the answer carries no per-row flag, so the
  browser reads the securities catalogue only when securities are filtered, for the chips.
- **Fresh after an edit.** The Active flag is edited on the security's page, and a save there
  refreshes the report's cached answers, so the report never lists a security the page just
  deactivated.

### D14 — Layout: the summary and the chart stay fixed, the table scrolls (settled by Claude, 2026-12-15)

The report's header, summary strip and chart keep their place and the holdings table scrolls
within its own box, so a long roster does not push the chart out of view, down to the chart's
floor (176px) and the table's (160px), below which the body scrolls. (Returns shows its chart or
its table, never both; this report shows both.)

- **The name column gives way to the figures** (`max-w-0`, clipped), so a long name never
  makes the table scroll sideways; the checkbox, swatch and tags are in the column and are
  clipped with it.
- **The first column's padding** is the same in the header, the rows and the total, so the
  checkboxes line up.
- **Print and export** keep their rules (ADR-0117 D7 and D8); the fitted chart prints at the
  height an unfitted one has (24rem).

## Settled by Claude

- **The layout** (D14), as above.
- **The roster and the row order** (D3), **annualizing only with a year covered** (D6), **plain
  signed figures** (D7) and **unattributed income and fees** (D9), as above, settled by Claude
  on 2026-12-14 with the design the owner approved the same day.
- **The ten smaller calls of the approved design** (the percent axis from 0%, the legend that
  lights on hover, a break in a line where a value is null, and the table's columns and tags)
  follow the Returns and Portfolio reports' conventions.

## Decided by the owner

- **Where the Show inactive securities box sits and that inactive rows are not greyed** (D13),
  2026-12-15: the box sits outside the Filter, so its count and Clear all ignore it and it has no
  chip; inactive rows read as active ones.

## Consequences

**Positive**

- A holding's performance is a rate, comparable across holdings and to a benchmark, whatever
  its owner bought or sold.
- A sold holding stays visible and measured up to its sale.
- No migration, and the saved filters follow a security merge by the rule that already exists.

**Negative**

- The combined line differs from Returns' All-accounts line by design (D4); the footnote says
  so, and a reader comparing the two must read it.
- Valuing flows at the day's valuation price makes a row measure the holding, not the owner's
  execution, so a row's gain in money can differ from Capital gains' realized figure.
- The series carries every holding's values on every request, so a ledger with many holdings
  sends more than the chart draws.

## Alternatives considered

**A mode of Returns.** Returns' spec, rows and footnotes are about accounts and their cash; a
mode would need most of them off.

**A combined line that includes brokerage cash** (not chosen by the owner, 2026-12-14). It
would equal Returns' line and make this report's combined row redundant.

**Plotted holdings saved in the spec** (not chosen by the owner, 2026-12-14). It would put a
display choice in a saved report and make the server compute a different series per tick.

**Valuing flows at the execution price.** It would make a row depend on when the owner traded,
which is what the report abstracts from.
