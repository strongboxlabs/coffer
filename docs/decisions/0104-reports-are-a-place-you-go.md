# 0104 — Reports are a place you go, and a pinned report is a shortcut to it

* Status: Accepted; amended 2026-10-31 by [ADR-0109](0109-overview-is-an-attention-first-home.md) (D4: totals across currencies read "mixed" and are not charted; D5: a sliding window ends at the reader's today; results carry per-period and per-group totals); amended 2026-11-03 by [ADR-0111](0111-structure-is-one-page.md) (D1: Accounts, Categories and Tags are one destination, Structure, so Reports is the seventh per-ledger destination, not the ninth); amended 2026-11-06 by [ADR-0109](0109-overview-is-an-attention-first-home.md)'s third slice (D2: a report on the home screen is a tile in the dashboard layout, not a pin, and needs no server change; D4: a chart asks for its own top-N and draws what the server marks drawn, the rest one slate Other from the server's `rest`, a rolled-up parent's own postings as a direct series; each series over time has a colour family of its own, and the ranked view is neutral); amended 2026-11-09 (D6: a returns series exists and Returns is a catalog report, a second view behind the same route selected by a `kind` marker in the spec; the benchmark stays out of reach); amended 2026-11-13 by [ADR-0114](0114-benchmarks-and-currency-conversion.md) (D4: totals and rows convert and every chart is drawn; D6: the ledger line converts, and a Returns spec picks a benchmark); amended 2026-11-20 (D4: every group carries its full name as `groupPath`; a subcategory is shown under its path wherever nothing beside it names its parent); amended 2026-11-21 (D4: a name reads in one colour, its parents not muted; D6: each point's money-weighted return is the 12 months ending at it, read from history before the range; the Returns chart keys its lines with the square swatch and latest value, lights a line on hover, and has no column of end values); amended 2026-11-24 (D3: only a saved report's owner is offered Save and Delete, a delete, a save or a tag merge reads the saved reports and the rail's pins again, and a saved card describes its report in the open view's words; D4 and D6: a legend entry that lights a series is a tab stop, and focus lights it as hover does; D5: a static range's `to` is an exclusive bound for every reader, the SPA converts at the edge, a fixed range reads by the last day it includes, and migration 304 moved the custom ranges saved before; D6: the returns series reads an explicit `to` as exclusive, so a calendar year has 12 month ends, and its last point equals `returns` for a window whose last day is no later than today); amended 2026-11-25 (D2 and D3: each person orders their own pins, and Unpin is on the rail, a stale order refused with 422 `report-pins-order-stale`; D3: a saved report has a description and names its owner, Edit details answers a name in use, looked for before the save, with 422 `saved-report-name-taken`, a spec is read before it is stored, Edited and Revert compare after the one default set, saved filters are lists that a tag or category merge rewrites and every reader reads a legacy `tagId` in, a category in the describer reads by its path joined with `/`, and a removed member's shared reports pass to an owner, as the removal's confirmation says, again when a snapshot restore brings them back; D4: two rows of controls, every row total is the server's, Average, % of total, Compare with "new" judged at the currency's minor units, the Total row's as a group's, a group with money only in the compared window kept under a cut with room and listed by the server's mark, the compared window's missing rates named, sort, fold, and a wide table that scrolls rather than wrapping its headers; D5: Month and Quarter to date, complete periods, Day for every grouping, the tax-date basis, the comparison windows, a range open at its end compared to date, calendar years only, and one default set for an absent key, read with bounds on the filter lists, by the returns series too) and by [ADR-0117](0117-a-figure-opens-its-transactions.md) (D4: every figure opens its transactions, and the catalog gains a Transactions report; filters take several values each); amended 2026-11-28 by [ADR-0118](0118-investment-balance-and-loan-reports.md) (D5: an As of date, a preset sliding and a day fixed, never after today, and the net worth history's `to` exclusive over HTTP as for every report, MCP's `net_worth_history` alone keeping an inclusive `toUtc`; D6: seven more kinds, Net worth, Account balances, Portfolio, Asset allocation, Capital gains, Investment income and Loan schedule, each a catalog entry with its own view and keys, so the time series and the composition have web surfaces, and Returns follows a group of brokerages); amended 2026-12-14 by [ADR-0127](0127-holdings-performance-report.md) (D6: an eleventh kind, Holdings performance, `holdings-performance`, a catalog entry with its own view on the same route)
* Date: 2026-10-01

## Context

the open-work backlog as first written (it is now only the benchmark
half; every citation of it below means that original item) "depends on the reporting layer below". That layer
exists: it shipped with the MCP server (ADR-0063), and all four primitives FU-008 says a
Reports feature must reuse exist today.

| primitive | where | serves |
| --- | --- | --- |
| transaction aggregation | `ReportingRepository.SummarizeAsync`, over the override-aware `resolved_transactions` view | Expenses, Income, Income & Expenses, Cash Flow |
| transaction query | `ReportingRepository.ListTransactionsAsync` | Transactions / Transaction Filter |
| balances over time | `AccountsReportingRepository` — `NetWorth`, `NetWorthHistory`, `AccountPortfolio` | Net Worth, Account Balances |
| investment roll-ups | `InvestmentReportingRepository` — `HoldingsSnapshot`, `InvestmentIncome`, `RealizedGains`, `Returns`, `Activity`, `Allocation` | Portfolio, Allocation, Cost Basis, Capital Gains, Performance |

[`ReportSpec`](../../src/Api/Contracts/ReportingDtos.cs) already carries ledger, date
range, tag filter, measure (`Spending` / `Income` / `Net`), time bucket
(`None` / `Month` / `Quarter` / `Year` / `Day`), group-by (`Category` / `Account` /
`Payee`), rollup and top-N. Of the parity reports FU-008 enumerates, roughly fifteen
are renderable from what exists; one needs a new dimension (`Tag`), and three are out
of scope.

So the open questions were never about querying. They were about navigation, about
where a report a user named is stored, and about whether a report is one thing or two.
Those are the decisions here.

## Decision

### D1 — Reports is ONE rail destination, with the catalog behind it

A ninth per-ledger destination beside Overview, Budget, Accounts, Categories, Tags,
Securities, Reminders and Settings. Behind it: the canned catalog, and the list of
reports this ledger has saved.

The rejected alternative is worth naming: list every saved report in the rail, the way accounts are listed, on the reasoning that a saved
report is a return-to artifact and accounts earn their rail place the same way. The
reasoning holds and the mechanism does not — **it does not scale.** The number of saved
reports is user-chosen and unbounded, and the rail already carries the account list,
which is the one thing it cannot be allowed to crowd out. A cap makes the failure
quieter rather than absent: the user who saves a twelfth report is told the rail
is full, which is the app's constraint leaking into their work.

### D2 — Any report can be PINNED to the rail, saved or not

Pinning is its own act, orthogonal to saving. A user may pin a canned report —
"Expenses, by category" straight from the catalog, never named, never saved — or a
saved one. Nothing is pinned automatically.

This is what makes D1 scale where the rejected alternative did not. The rail holds what
someone chose to put there, so its length is a decision rather than a consequence, and
no cap has to exist. It also means the two things a user does with a report are
genuinely separate: *saving* records a question so it can be re-asked, *pinning* says
this is a question I ask from anywhere.

A pin therefore has to reference both kinds of target — a `saved_reports` row, or a
catalog preset by key. Pins are per-user: a shared ledger's members do not share a rail.

*Amended 2026-11-06 (ADR-0109's third slice).* **A report on the home screen is a tile
in the dashboard layout, not a pin.** `report_pins` keeps meaning the rail and nothing
else. A tile is a widget whose `id` names its report, `report:saved:<uuid>` or
`report:catalog:<key>`, the same two kinds of target a pin has, stored with the rest of
the reader's layout (`user_preferences`, ADR-0109 D7). So the home screen needs no
table, endpoint or server change of its own: no route pins a report to it, adding a tile
pins nothing to the rail, and pinning a report adds no tile. A tile is added from the home
screen's own edit mode ("Add a report…"), never from Reports, at most six at a time and
each report once. As the Consequences below ask of a pin, a tile whose report is gone is
not drawn; while the layout is edited it says so and can be removed. A tile is a fixed
answer at a fixed height, with "Open report →" as its only control, so the reader who
wants to change the question goes to Reports, and the alternative rejected below
(canned reports as widgets in place of a destination) stays rejected.

*Amended 2026-11-25.* **Each person orders their own pins, and unpins from the rail.** The
order is the reader's alone, as the pins are; how it is set is in D3's amendment of the same
day.

### D3 — Saved reports are a TABLE, not a preferences namespace

A `saved_reports` row per report, with its own identity, not a list inside a
`reports` entry in `user_preferences`.

The preference route is the cheap one and is wrong for a reason that cannot be fixed
afterwards. `user_preferences (user_id, ledger_id, namespace, value jsonb)` from
migration 134 is a **singleton document per namespace** — `quotes` and `dashboard` are
each one blob with their own endpoint pair in `PreferencesEndpoints`. Three
consequences follow, and only the third is decisive:

* Every save rewrites the whole list, so two devices editing different reports
  last-writer-wins one of them away.
* No report has a stable id, so no report has a URL.
* A preference is **per-user, permanently**. Coffer is multi-user on a single ledger
  (ADR-0024, and FU-035 exists because of it). A household that cannot show each other
  a report has a missing feature, and retrofitting sharing onto a per-user blob means
  migrating it into the table this decision would have created.

A row carries an owner and a visibility column, so author-only is the default and
ledger-wide is a column change rather than a redesign. `ReportSpec` is stored as-is:
it is already serializable, and the MCP tool parameters and the saved row share the one
shape, which is what FU-008 asked for. *(Amended 2026-10-27, ADR-0108 D12: the stored
spec names its tag by id (`spec.tagId`), the one tag reference no foreign key covers, so a
tag merge repoints every member's saved reports that filter on the merged-away tag to the
surviving one, and the upgrade's merge of case-variant tags does the same. Since
2026-11-25 the filter is a list, `spec.tagIds`, and a category merge repoints
`spec.categoryIds` the same way; see below.)*

*Amended 2026-11-24.* **Only a report's owner is offered Save and Delete.** The server
lets only a saved report's owner overwrite or delete it and answers anyone else 404
(`SavedReportsRepository`), so the SPA offers Save, which overwrites, and a card's Delete
only once it knows both the reader and the report and the reader owns it, never as a
press that may fail. Anyone else reading a report shared with the ledger is offered Save
as, which keeps a copy of their own and is then the primary button, and the card's Pin,
since pins are per-user (D2). A delete the server refuses is said in its confirm, which
stays open.

**A write that changes saved reports reads them again, the rail's pins with them.** A pin
carries its report's name and spec, so a delete, a save (an overwrite or a Save as) and a
tag merge, which repoints saved reports on the server (above), each read the saved reports
and the rail's pins again. The rail then drops a deleted report, whose pins the database
removes with it (`report_pins` cascades from `saved_reports`), and opens a re-saved or
repointed report as it is stored, so no pin keeps a merged-away tag for a Save to write
back.

**A saved card describes its report in the words of its open view**, through the one
describer each kind has: for the aggregation, the measure, its tag filter, the grouping,
the period (daily, monthly, quarterly or yearly) and the range; for Returns, Index, Gain
or Table as the spec's view and measure say, the interval, the range and the benchmark it
is compared with. A tag filter is named ("tagged" and the tag), second after the measure,
so a card cut short loses the range rather than the filter. Until the ledger's tags are
read, or if they cannot be, it says "filtered on a tag"; for an id the ledger no longer
holds (a tag deleted, which repoints nothing, or a hand-edited link) it says "filtered on
a tag that no longer exists", and the empty view says nothing matches for that reason
instead of advising a wider range.

*Amended 2026-11-25.* **Saved filters are lists, and both merges follow them.** A report
filters on several values each ([ADR-0117](0117-a-figure-opens-its-transactions.md) D4), so the
stored spec names its ids in lists: `spec.tagIds`, `spec.categoryIds` and `spec.accountIds`.
Migration 306 moved every stored `tagId` into `tagIds`. The app no longer sends a `tagId`, but
a tab left open across the upgrade still runs the page from before it and can save one, which
the API stores as sent; so every reader reads a legacy `tagId` as the list's one tag: the
API's spec reader, MCP, and in the app the report's view, its card, its home tile and the
Edited check (defect, fixed here: the card and the tile dropped it, and Edited showed on an
unedited report). A tag merge rewrites the merged-away tag in every member's `tagIds`, folding
a legacy `tagId` on a row it rewrites, and a category merge now does the same to
`categoryIds`, through `saved_reports_repoint_category`, the tag repoint's twin with the same
checks, inside the merge's own transaction. A merged category is deactivated, not deleted, so
without it a saved filter on it would silently match nothing. Neither repoint touches
`updated_at`. Each merge's answer counts the repointed reports the merging person can see,
never another member's private ones (`savedReportsRepointed`, over REST and MCP alike; a dry
run counts none and does not preview them); the Categories tab's confirmation says how many
now filter on the category merged into, as the Tags tab's says for a tag, and both read the
saved reports and the rail's pins again. Accounts are never merged, so nothing repoints
`accountIds`. The describer, the card and the empty view name every filter as they named the
tag: an id the ledger no longer holds reads as "an account that no longer exists", or
category, or tag. A category reads by its whole path joined with `/`, as the chips, the table
and the drill panel name it, and so does the server's describer, whose sentence MCP's
`list_saved_reports` and `run_saved_report` give as a report's `subtitle` (ADR-0063).

**A saved report has a description, and names its owner.** The description is optional, up to
500 characters, trimmed, and blank is none; it reads under the title, above the describer, and
on the report's card. `ownerName` lets the card of someone else's shared report say "Shared by"
and their name, where one's own shared card says "Shared". Save as carries the description to
the copy (settled by Claude, 2026-11-25).

**Edit details, and a name in use.** The owner changes a report's name, description and
sharing in one dialog, from the header's menu or the card's, whose menu also holds Delete.
Saving or renaming onto a name the owner already uses is a business rejection, answered as
engineering-standards §5.3 answers one: 422 ProblemDetails with the code
`saved-report-name-taken` and the detail "You already have a report named <name>.". The name
is looked for before the save, by the unique key's own condition, as a tag's is, so a name
already in use never reaches the database and leaves no error in the server's log; the catch
on the unique key by name stays only as the backstop for a save of the same name between the
check and the write, which EF still logs as an error, and answers the same 422. The app knows it by its code, and the dialog or Save
as shows the server's detail under Name with Save still enabled, where the request failed
without a message (defect, fixed here).

**A spec is read before it is stored** (settled by Claude, 2026-11-25). A save or an edit reads
the spec with the reader every run uses (D5, and a Transactions or Returns spec's own keys),
and refuses one it cannot read with a 400 whose `error` is the reader's own message after
`spec.`, so nothing is stored that no screen or tool could run. A save or an edit takes a
body of at most 256 KiB.

**Edited and Revert.** When the open question differs from the saved one, an "Edited" chip
follows the title, and Revert puts the saved question back whole. The two are compared after
filling the one default set on both (D5), so a sparse stored spec and the same question
spelled out are not a change, and lists compare as sets. Table or Chart, Stacked or Grouped,
and the sort count as changes (D4); which rows are folded is view state and does not. A reader
of someone else's shared report sees both too, beside Save as.

**Each person orders their pins (decided by the owner, 2026-11-25).** A pin is dragged to a
new place within its own list in the rail, catalog pins among catalog pins and saved among
saved, or moved with Move up and Move down in its menu, which also holds Unpin, until now only
on the Reports page. The menu sits on the open report's pin, as a dense rail carries a kebab on
its selected row only (ADR-0021 Rule 10), and opens on a right-click of any pin (decided by
the owner, 2026-11-25, over a design board that showed it on every pin). `PUT /reports/pins/order` takes the caller's whole rail in its new order,
each pin by its saved report or catalog key; pins of a report no longer shared with the reader
keep their old order after them. A list that is not exactly the pins the rail has now (a rail
read before a pin changed elsewhere, a pin left out or named twice, one that is not the
caller's) is refused as a business rejection, 422 ProblemDetails with the code
`report-pins-order-stale` and the detail "Your pinned reports changed since this list was
read. Here they are as they are now.", and so is an order during whose save a pin is deleted,
which moves nothing rather than failing; a body the server cannot read at all stays a 400. A
move and an Unpin show at once and roll back with a notice when the server refuses; a refused
move's notice is the server's detail, and the rail then reads the pins again. The Reports
page's saved list stays alphabetical: the owner chose the rail's order over a per-person order
of that list.

**A removed member's reports pass on (settled by Claude, 2026-11-25).** Only a report's owner
may write it, so a removed member's shared reports stayed visible to everyone and nobody could
rename or delete them (defect, fixed here). Removing a member now hands them over in the
removal's own transaction (`saved_reports_hand_over`): the shared ones to the owner who removed
them, or, when an owner leaves, to the ledger's longest-standing other human owner, renamed
"<name> (from <member's display name>)" where the heir already uses the name, then with " 2",
" 3" until free; the member's private reports and their pins on the ledger are deleted. The
removal's confirmation says so before it is done: who the shared reports pass to, renamed
where that owner already has a report of the name, and that the private ones and the pins
are deleted; an owner removing themselves is told it in the second person. The Members tab
then reads the saved reports and the pins again; an owner who removed themselves leaves the
ledger instead: the app asks nothing more of it, keeps nothing of it once the ledger list
shows, and reads the list and which ledger needs attention afresh (ADR-0083, amended
2026-11-25). Migration
306 handed over the members removed before it the same way, to each ledger's
longest-standing human owner, since who removed them was never recorded. A ledger snapshot holds the reports and the pins but not
the grants (ADR-0083), so restoring one taken before a removal puts the removed member's
reports and pins back; the restore hands them over again, in the same transaction and to the
ledger's longest-standing human owner, before it checks its row counts (defect, fixed here).

### D4 — One report with two views, not a spreadsheet list and a graphics list

Splitting the catalog into tabular reports and graphical reports is the right axis for
BUILDING — it is two renderers, a pivot grid and a chart canvas — and the wrong one for
the menu. Nobody opens a finance app wanting a graphical report; they want to know
where the money went, and then they want the table under the chart to check it against.

So a report is one object with a Table / Chart toggle, and the toggle state is part of
what a save records. Reports with only one sensible view do not render the toggle — a
transaction list is never a chart.

*Amended 2026-10-31 (ADR-0109 D9).* In a ledger whose accounts span currencies, the
table's Total row reads "mixed", as do the rows of a report grouped by income vs
expense, which are ledger-wide totals by kind; a category, account, payee or tag row
keeps its figure. A chart of totals is not drawn: grouped by kind, or stacked, where
each column is a period's total, the Chart view says the totals span currencies.
Grouped bars and the ranked view draw rows and still show. *(Superseded 2026-11-13
by [ADR-0114](0114-benchmarks-and-currency-conversion.md) D7 and D9: a report's totals and rows convert into the ledger's
reporting currency, so none reads "mixed" and every chart is drawn; a figure that needs
a missing rate is null with `rateUnavailable`.)*

*Amended 2026-11-06 (ADR-0109's third slice).* **The two views ask different questions
of top-N.** The table sends the report's own `topN` and lists every group it keeps. The
chart asked for `min(topN ?? 9, 9)`, one series per colour family (superseded 2026-11-07,
below), and draws the rows the
server marks `drawn`, never a cut the browser makes. Past that the rest are one series,
Other, in the slate no group can take: "Other (N)", or the one group's name when the
server's `rest.only` names it, with the server's `rest` for its figures, never a sum of
rows (ADR-0109, 2026-11-06 amendment). A chart is always flat (the 2026-11-08 amendment below), so a rolled-up parent's
"(direct)" row, which the table leaves out, is never drawn. A flat
report's parent with postings of its own is drawn beside its children, where the leaves
had left it out. On a ledger whose accounts span currencies Other has no figure, so it
has no bar and reads "mixed". *(Since 2026-11-13 Other converts like every other total,
ADR-0114.)*

*Amended 2026-11-07.* **The colour count does not decide how many series a chart
draws.** The nine-family cap above made a palette limit into a rule of the report: Show
read "All" while the chart drew nine series and an Other. The chart now sends the
report's own `topN`, or, over All, the largest whole number the server takes, which cuts
nothing but still has the server mark the rows it draws; so All is every group, and
Other exists only where a cap folded groups away. Past nine series a series takes a
deeper shade of a family already used (the family's token mixed 65% and then 35% with the
theme's text colour, so a shade only gains contrast on the card), and past three shades
the colours repeat. A repeat is told apart by name, not by colour: hovering a segment or a
legend entry lights that series and dims the rest, and a segment's tooltip names its
series, period and figure. *(Amended 2026-11-24: a legend entry that lights a series is a
keyboard tab stop, with the app's focus ring drawn inside it, and focusing it lights the
series as hovering does; leaving it lets go. An entry that lights nothing, such as an
Other with no figures, takes no focus. The Returns chart (D6) and the home screen's report
tiles key their series with the same entry, so they light the same way.)* The pair rule
below holds for the nine families; a shade is held to 3:1 on the card and to a visible step (ΔE2000 4) from the shade before it, a
perceptual floor, because the dark themes' pastels have little room to get lighter.

*Amended 2026-11-08.* **Roll-up is a table's option.** A parent's subtotal includes its
children, so a chart that drew it beside them would count the money twice; the chart
drew the leaves and the parent's own postings as "(direct)", the same pieces roll-up
off draws, so the control changed only a colour and a label. The chart view (Reports and
the home tiles) no longer offers Roll up and always requests the flat grouping, whatever
the report's saved setting; the table keeps it. The chart's "(direct)" naming is gone;
the server still sends direct rows under a cap with roll-up, for the MCP tool, and the
table leaves them out.

**Colour over time, none in a ranking.** A series over time needs a key, so each has a
colour family of its own, unique within the chart, and the legend shows the colour
drawn. A category takes its own family, the one its chip and dot have (ADR-0021 Rule 5),
larger categories first. A category whose family is slate, the ledger's Uncategorized
(whose own is the neutral, which is no series colour), or one a larger category in the
chart already holds borrows the first family no series holds, in a second pass, so a
borrow never takes the family a smaller category would have kept. Payee, account, tag
and kind charts take families by rank; a tag's colour is user data outside the token set
and is not used. Each family is drawn in its chart shade (ADR-0021 Rule 5). A ranking
names every bar beside it, so its bars share one neutral fill (ADR-0099 D5).

**A series keeps its colour and its name.** A category chart waits for the accounts list,
which alone says which category is the ledger's Uncategorized, showing Running until it
has it, and keeps per ledger the first answer it got: the list's, or none when the list
cannot be read. A later read does not recolour what is drawn. A group is named one way,
by one mapping, in the table, the legend, the ranked bars and the accessible text, so a
kind reads "Income", "Expenses" or "Adjustments" on the chart too, where it read the
stored kind. Switching between Table and Chart keeps the previous result, and the
controls, in place while the other request runs.

*Amended 2026-11-20.* **A subcategory is named by its path wherever nothing beside it
names its parent.** A category's own name alone is ambiguous: two branches can each hold
a subcategory of the same name, and a leaf shown without its parent does not say which
branch it is in. The server sends every group's full name as `groupPath`, on each row,
each group total and `rest.only`: for a category, the names from its top-level category
down to its own; for every other dimension, the one name (an account's sidebar folder is
not part of its name). It is a list, not a joined string, so a name containing the
separator cannot be split wrongly. `groupName` stays the leaf. What to show is the
view's call:

- **The chart** names every series by its whole path, joined with `/` as the register
  joins it, in the legend, the ranked bars, the tooltips, Other's single named group and
  the accessible text. A chart is flat and never draws a parent beside its child.
- **The table** names an indented row by its own name, since its parent is the row
  above it. A row at the top level whose parent has no row in the result (flat, or a
  parent with nothing in range) is named by its whole path. Siblings sort by path, so a
  top-level subcategory sits where its shown name puts it; under one parent that is the
  order of their own names.
- Where a name is cut to fit, the parents give way first, and the leaf truncates only
  once they are gone; the whole name is the title.
- *Amended 2026-11-21.* The whole name reads in one colour, the colour of the text
  around it. Muting the parents was meant to point the eye at the leaf, which tells
  series apart, but beside a muted parent the leaf read as highlighted.

The MCP `transaction_summary` tool returns `groupPath` too, and its description tells the
client to name a category by it.

*Amended 2026-11-25.* **Two rows of controls** (settled by Claude, 2026-11-25), since one no
longer fits a 1280-pixel window: the first holds the report's settings, Measure, Group by,
Period (None, Day, Month, Quarter, Year), Range, Compare (Off, Previous period, Previous year),
Dates (Posted, Tax date) and Show; the second holds Filter and its chips on the left
([ADR-0117](0117-a-figure-opens-its-transactions.md) D4), and Table or Chart, Stacked or
Grouped, and Roll up on the right.

**Every figure in the table is the server's.** A row's Total was the browser's sum of its
rounded period cells, so it could differ from the server's figure by a minor unit; it is now
the row's `groupTotals` figure (ADR-0109 D8; defect, fixed here). The chart writes each
period's server total above its column, or above its cluster when grouped, and the legend's
header the range's total.

**Average and % of total**, computed by the server beside each group total:

- **Average** is the group's figure divided by the periods in the range (`periodCount`), a
  partial first or last period counted whole, and a footnote names the partial ones (settled by
  Claude, 2026-11-25). It is offered when Period is not None and the range has both ends.
- **% of total** is the group's share of the report's total, to one decimal, from converted
  figures, so it ranks accounts in different currencies too. It is not offered with Measure
  Both, whose net total can be near zero or negative (settled by Claude, 2026-11-25). The share
  divides by the signed total, so where refunds leave the total smaller than a group, that
  group's share passes 100. Grouped by tag, the total is the sum of the tag rows, and the
  column carries the mark of the footnote that says a posting counts under each of its tags.
  A total that is nothing at the currency's minor units, a converted residue that reads as
  zero included, gives no group a share (defect, fixed here: such a residue was divided by).
  The Total row's share is the whole, 100.0%, except then: it has none either, "—" in the
  table and an empty cell in the CSV, as a group's row has.
- Both are rounded once, at the currency's minor units, as is the comparison's Change; the
  figures they come from keep ADR-0114 D7's 4-place bound, so for a converted figure with a
  residue below one minor unit, Change can differ by one minor unit from Total less Previous as
  the two are shown.

**Compare (decided by the owner, 2026-11-25).** Previous, Change and Change % stand beside
Total at any Period setting; with periods shown they compare the row totals, and the period
columns are not compared. While comparing, Average and % of total are hidden so the comparison
stays readable, and Change is not coloured, since a rise is bad for spending and good for
income (both settled by Claude, 2026-11-25). A group with nothing in the compared window reads
"new" as its Change %, and "—" as its Previous, which opens nothing. Nothing is judged at the
currency's minor units, so a converted residue below one minor unit, which reads as zero, is
nothing, and no percentage is divided by it (defect, fixed here); the result marks each new
group, and Other and the compared total when they are new, with `isNew`. The Total row reads
the compared total's mark as a group's row reads its own. In the table a new compared total
reads "new" and "—", never a zero beside a "no rate" that names no rate. Table as CSV writes
each figure as the server sent it, so there the Total row's Previous is the compared figure
and its Change % reads "new", never "no rate" (settled by Claude, 2026-11-25). A
group with money only in the compared window is a row of its own with "—" for this window's
figures, marked `previousOnly`; the app lists such rows by that mark alone, never by their
figures, so a group of this window whose money nets to nothing and that a cut folded is no
row: its money is Other's. Under a top-N cut such a group ranks
after every group with money in this window, in the cut's usual order for a tie: a cut with
room keeps it as a row, and one without folds it into Other, whose compared figure then holds
its money, and leaves it out of the result's group totals (settled by Claude, 2026-11-25;
defect, fixed here: under a cut it was never a row, even where the cut had room). Other
carries the compared window's money of everything the cut leaves out. A Previous, Change or
Change % that needs a rate the compared window is missing names that rate as this window's
figures name theirs
(`previousRateUnavailable` on each group total and on Other), and the page's note of missing
rates lists the compared window's too (defect, fixed here: they named only this window's).
Which window is compared is D5's.

**Sort (settled by Claude, 2026-11-25).** The Group, Total, Average, % and Change headers sort
the table: the first press largest first (Group: Z to A), the second smallest first, the third
back to the order by name. Children stay under their parent, sorted among their siblings. The
sort is saved with the report (`sortBy`, `sortDir`) and applied in the browser, so it asks the
server nothing. A money column whose rows are in several currencies (accounts in their own)
sorts within each currency, the reporting currency first, and says so. A saved sort by a
column the view does not show is kept and applies when the column returns. A home tile applies
its report's saved sort and offers none.

**Fold (settled by Claude, 2026-11-25).** Under roll-up a parent's row is its subtree's
subtotal and folds open and shut, with Expand all and Collapse all; which rows are folded is
view state and is not saved. Without roll-up nothing folds: a parent's row is then its own
postings only, and folding it would hide its children's money.

**A wide table scrolls (settled by Claude, 2026-11-25).** A period's header ("2026-01") and the
corner's Expand all · Collapse all each stay on one line, so neither breaks at a hyphen or
grows its row taller; a table wider than the window scrolls sideways inside the report. On
paper it is zoomed to the page instead, and the fold controls do not print
([ADR-0117](0117-a-figure-opens-its-transactions.md) D8).

**Every figure opens its transactions**, in a side panel whose figure is the cell's
([ADR-0117](0117-a-figure-opens-its-transactions.md) D1 to D3). A home tile's figures open
nothing.

**Two groups the summary told apart by name alone are told apart by a mark.** Grouped by
payee, transactions with no payee are a row named "(no payee)" that carries `noPayee`, and a
payee typed as "(no payee)" is a row of its own; they were one row (defect, fixed here). Grouped
by category kind, each row carries its `kind`.

### D5 — A date range is a MODE: sliding window or static range

`ReportSpec` today has `FromUtc` / `ToUtc`, which can only express a fixed window. That
is the wrong default for the common case: "Groceries, 12 months" means the last twelve
from today, and a spec that froze Oct–Sep returns a progressively staler answer every
month it is re-run, while looking like it worked.

Both are wanted, so the date selection carries the choice explicitly — a sliding window
(N days / months / quarters / years back from today, optionally to date) or a static
range. The spec gains a representation for the relative form rather than having the SPA
resolve it to absolute dates before saving; resolving at save time is the same bug as
freezing, one layer up.

This lands in the spec shape now because it is nearly free now and a data migration
later. Every saved row written before the mode exists would have to be interpreted, and
there is no way to tell from `FromUtc`/`ToUtc` alone which of the two the author meant.

*Amended 2026-10-31 (ADR-0109 D8, D11).* "From today" is the reader's today.
`GET /reports/summary` takes `today` as a request parameter, never stored in the spec,
and resolves a sliding window at the register's Scheduled boundary
(`ScheduledBoundary`): it ends where the register's Scheduled rows begin, and an
aligned window snaps from the last instant the register counts, so on a period's last
day it is not a period late. A caller with no date (MCP) gets the register's fallback.
Results also carry per-period and per-group totals, taken before top-N, so a Total row
is a server figure and never a sum of the rows shown. Grouped by tag, those totals
count a posting once per tag it carries, and the view's footnote says so. The view
names a category-kind grouping "Income vs expense" and its rows "Income", "Expenses"
and "Adjustments"; it is the home screen's Cash flow.

*Amended 2026-11-24.* **A static range's `to` is an exclusive bound, for every report kind
and every reader.** `ReportSpec.ToUtc` is the first instant the range does not count:
`/reports/summary` counts what is posted before it, `/reports/returns` values the instant
before it, and so now does `/reports/returns-series` (D6, amended the same day), as do the
MCP `transaction_summary`, `returns` and `returns_series` tools. A range through 31 March
stores 1 April at 00:00 UTC, the bound the calendar-year item and a month opened from the
Overview's cash-flow chart already wrote. A person thinks in the last day included, so the
SPA converts at the edge and nowhere else (`rangeEnd.ts`): the To field shows and takes the
last day included and stores the next day at 00:00 UTC, and requests carry the stored
bound. 9999-12-31 cannot be picked, because the day after it has a five-digit year the API
cannot read: the field stops at 9999-12-30, and a typed 9999-12-31 is not written. Every
description of a fixed range (the range control, both views' subtitles, the saved cards
and the home tiles) reads it by the last day it includes. An exact calendar year reads as
its year ("2025"), as the item that sets it is named, and an exact month, the cash-flow
drill, as `YYYY-MM`, the form of the report's own month columns; both match only those
exact bounds, so a range a day off either reads as two dates. MCP `net_worth_history`,
which takes no report spec, keeps an inclusive `toUtc`: its last point is at `toUtc`
itself.

The To field had stored the picked day itself, so an aggregation range left out the day
picked, and the returns series had read an explicit end as the last instant it counted, so
a calendar year had a 13th point on the next 1 January. Migration 304 moves `to` a day
later on the custom ranges saved before, so each keeps the last day its author picked: an
aggregation range gets back the day it had been leaving out, and a Returns range keeps the
last day it showed, since the series now reads `to` as exclusive. It leaves alone the
calendar years and saved cash-flow months, which were already exclusive, and with them a
custom range typed with exactly those bounds; a day that does not exist; 9999-12-31; and
sliding specs. It changes no other key and not `updated_at`, and a comment on
`saved_reports.spec` marks it done, so a second run moves nothing. A tab left open across
the upgrade still runs the earlier SPA, and a custom range saved or re-saved from it stores
the picked day and ends a day early; nothing on the server can tell that row from a correct
one, so the release's upgrade notes ask for such a tab to be reloaded first.

*Amended 2026-11-25.* **Calendar years only (decided by the owner, 2026-11-25).** Every year,
quarter and preset is a calendar one; there is no fiscal-year setting
([ADR-0117](0117-a-figure-opens-its-transactions.md), Alternatives).

**The range presets.** Sliding, moving with today: Last 30 days, Month to date, Last 3 months,
Quarter to date, Last 12 months, Year to date, Last 3 years. A new group, Complete periods:
Last month, Last quarter, Last year. Fixed: the three previous calendar years and Custom
dates…, as before. A complete period is an aligned sliding window that ends where the current
period starts (`windowComplete`): the window resolves to the `count` whole periods before the
current one, and the server refuses `windowComplete` on a fixed or a rolling range in a
request. A stored spec reads it only on an aligned sliding window, and the view clears it when
a custom date makes the range fixed, so a flag left behind by an earlier range is never saved
or refused (defect, fixed here: a complete period changed to custom dates was saved with it,
and MCP's `run_saved_report` refused the report the app ran). Returns does not offer the
group, since its series is not resolved that way. A fixed range of exactly one calendar
quarter reads as its quarter, as a year reads as its year. A free "last N days or months"
input stays out, as the range control's own design keeps it (settled by Claude, 2026-11-25).

*Amended 2026-12-07 by [ADR-0121](0121-multi-item-filters-are-checkbox-lists.md):* the sliding
presets gain Last 5 years and Last 10 years after Last 3 years, and the report filter fields
(accounts, securities, categories, payees, tags) are checkbox lists rather than type-to-add boxes.

**Day for every grouping.** The server takes a daily period for every grouping, where it
refused it for all but Category. The view disables Day for a range that can be longer than 92
days, with the hint "Day needs a range of 3 months or less", since hundreds of day columns do
not read; a range change that rules Day out switches Period to Month (settled by Claude,
2026-11-25).

**Dates: posted or tax date (FU-018's reports half).** `dateBasis` is `Posted` (the default)
or `Tax`. Under `Tax` each posting is counted on its implied tax date
([ADR-0116](0116-tax-date-entered-vs-implied.md) D1): the range it falls in, the period it is
grouped under, and the day whose exchange rate converts it (settled by Claude, 2026-11-25). The
range compares that date with the window's bounds as it compares the posted date, so a
scheduled transaction whose entered tax date falls inside a sliding window counts, and a posted
one whose tax date is after the window's end does not. The describer adds "by tax date".

**Which window a comparison reads** (`compare`):

- **Previous period** is a window of the same length immediately before. A complete window
  (Last month) or a rolling one (Last 30 days) compares with as many periods just before it. A
  window to date (Month to date, Quarter to date, Year to date, and Last 3 or 12 months, whose
  last month is to date) compares with the same span of the periods before it, ending as far
  into its last period, and on that period's last day when it is shorter. A fixed range whose
  bounds are both the first of a month compares with as many whole months before, so a calendar
  year compares with the year before, whatever its length in days; any other fixed range with
  both ends, with the same number of days before (settled by Claude, 2026-11-25).
- **A fixed range open at its end** is counted to date when compared, in both windows: it
  ends where the report's day ends, as a window to date does, and the result's `toUtc` says
  so; the window before has the same length. Counted to its open end it would hold the
  scheduled rows dated after today, which the window before has nothing to set against
  (defect, fixed here). Without a comparison it stays open, its scheduled rows counted, as
  before. One that has not started yet compares as two empty windows.
- **Previous year** is the same bounds a year earlier, 29 February reading as 28 February.
- **A range with no start** (All time, or a fixed range open at its start) has no previous
  window: the server refuses it with 400 "Compare needs a range with a start.", and the view
  disables Compare for it and turns it off when a range change removes the start.
- Both windows are read from one snapshot.

**One default set for an absent key (defect, fixed here).** The server read an absent period as
None and an absent range as a fixed range with no bounds, where the view read Month and the
last 12 months, so a sparse stored spec ran as one report in the app and another anywhere else.
There is now one set: measure Spending, grouping Category, period Month, a sliding window of 12
months aligned to whole periods and not complete, posted dates, no comparison, no filters, no
roll-up and no top-N, the table, stacked. The view, the server's one reader of a request and of
a stored spec (`ReportsEndpoints.ReadSpec`), MCP's `run_saved_report` and Edited and Revert
(D3) all use it, and the view sends every key explicitly, so no request depends on a default.
The reader also refuses an enumerated value given as a number or a list, and a single-valued
key given twice. It reads each id list once per id, and refuses more than 1000 values in any
of `accountIds`, `categoryIds`, `tagIds` and `payees`, or more than 500 characters of `text`
([ADR-0117](0117-a-figure-opens-its-transactions.md) D4), in a request and a stored spec alike.
`GET /reports/returns-series` reads its window by the same rules, names only and each key once,
an absent `windowAlign` aligned and an absent `windowCount` on a sliding window 12, and refuses
its own keys (`interval`, `accountId`, `includeAccounts`, `benchmark`, `today`) given twice
(defect, fixed here: it parsed its keys by looser rules of its own). Two readers keep defaults
of their own, stated where they are: a Returns spec is read from inception (D6), as is a
returns series asked for with no range, and MCP's `transaction_summary` keeps its fixed
all-time range when given no dates ([ADR-0063](0063-mcp-server.md), amended the same day).

**A caller with no date now gets the register's fallback**, as the 2026-10-31 amendment above
says: the summary, the line list and `GET /reports/returns-series` resolve a sliding window
without `today` at the register's Scheduled boundary on the server's UTC date, where they
resolved it at the clock's instant (defect, fixed here).

*Amended 2026-11-28 ([ADR-0118](0118-investment-balance-and-loan-reports.md) D2, D5 and
D16).* **As of: one date, sliding or fixed.** Account balances, Portfolio and Asset allocation
describe a day rather than a range. Their `asOf` is a preset (Today, End of last month, End
of last quarter, End of last year), saved as its name and resolved when the report runs, as a
sliding window is, or a date, which stays; a date after today is refused. **The net worth
history's `to` is exclusive over HTTP too.** `GET /reports/net-worth-history` read a fixed
range's end as the last instant it counted; it now reads it as every other report does, and
takes the report's range keys and `bucket` where it took `interval`. MCP `net_worth_history`,
which takes no report spec, keeps its inclusive `toUtc`, so the 2026-11-24 exception above
now holds for it alone. Each new kind reads its own keys after the one reader, and absent
ones by one default set per kind (ADR-0118 D1).

### D6 — The chart canvas extends the SpendCurve idiom; surfaces come first

*Added 2026-10-08, amending D4.*

**Build order: HTTP surfaces before the canvas.** D4 names two renderers, and
`ReportingRepository.SummarizeAsync` yields two shapes — a ranked list and a group ×
period matrix. But `AccountsReportingRepository` and `InvestmentReportingRepository`
produce a continuous time series (`NetWorthHistoryAsync`, `PriceHistoryAsync`) and a
composition of a whole (`AllocationAsync`), and none of them has a web surface *(the net worth
series and the allocation have one since 2026-11-28: the Net worth and Asset allocation reports,
[ADR-0118](0118-investment-balance-and-loan-reports.md) D5 and D7)*. A canvas
designed against the two reachable shapes would be redesigned when the other three
arrive, so the surfaces land first and the canvas is designed once, against all of them.

**Two shapes stay out of reach even then, and it is DATA, not drawing.**
`ReturnsAsync` yields SCALARS for one window — TWR, MWR, start and end value, net
contributions — so an indexed performance CURVE needs a returns series that nothing
computes. And a benchmark comparison needs market index data; Coffer ingests prices
only for securities a ledger holds. Both are product decisions, not chart work.

*Amended 2026-11-09: the returns series exists; the benchmark does not.*
`InvestmentReportingRepository.ReturnsSeriesAsync` computes a cumulative time-weighted
index per month, quarter or year end (never a day), served by
`GET /reports/returns-series` and the MCP `returns_series` tool (ADR-0063). It is the
same chain the scalar `returns` reports, so the last point equals that figure *(for the
same `from` and `to` when the window's last day is no later than the caller's today:
amended 2026-11-24, below)*; it is not annualised; a period with no figure is a null
with a reason, never zero and never the previous value. The Reports catalog gains a **Returns** entry. It is a second view,
not a second route: the report spec carries a `kind` marker (`'returns'`), and the one
`/reports/view` route renders the Returns view for it and the aggregation for anything
else *(since 2026-11-25 a third marker, `'transactions'`, renders the Transactions report,
[ADR-0117](0117-a-figure-opens-its-transactions.md) D5)*. A spec with no marker is an aggregation, so every row saved before a second report
existed reads as it did, with no migration. Pins and home tiles resolve through the
same route. The view is a chart (Index or Gain, a ledger line and a line per account),
a table, an empty state, and a mixed-currency marker: on a ledger that spans currencies
the ledger-wide series is null and says so, while each account keeps its own. What stays
out of reach is the benchmark: it needs a market-index data source, which is a product
decision (FU-008). *(Amended 2026-11-13, [ADR-0114](0114-benchmarks-and-currency-conversion.md) D1 to D3 and D7: the ledger-wide
series converts into the reporting currency, unhedged, and a Returns spec can pick one of
the ledger's benchmark funds, whose total return is drawn beside every series; the pick is
saved in the spec.)*

*Amended 2026-11-21: each point's money-weighted return is the 12 months ending at it.*
It was the annualised money-weighted return from the window's start, shown once a year of
invested time was covered, so every range's first year read "under a year covered" however
much history lay before it, and choosing a range bought a year of blanks. Each point now
carries `mwrTrailingYear`: the money-weighted return the scalar `returns` gives for the 12
months ending there as its window (valued at the instant before the year opens, the year's
flows between, valued at the point), read from the scope's history before the range where
the year reaches back past it. A year is a year, so nothing is magnified; a year that
opened with nothing invested is null with `under_a_year_covered`. A funded opening balance
counts from its brokerage's start date (ADR-0063, amended the same day), so a ledger year
that closes before a brokerage opened is the other brokerages' alone, and one it opens
inside takes the balance as a contribution on that day. The series reads the year before the range by resolving each scope from the
first point's year and keeping, as the range's own, what falls inside it: the perimeter
and the flow classification do not depend on the start, and flows post at their header's
instant, so this is the scope resolved from the range's start. The valuation stays one
batched statement per feeder, with each point's year-opening instant among its instants.
A rate missing only for that year leaves the money-weighted figure alone null, the point
naming the rate. The table's column reads "Money-weighted, 12 mo"; its first row in a range
of dates is the range's start, not the first invested point, and says nothing.

*Amended 2026-11-21: the Returns chart keys its lines as every chart keys its series.* The
legend gives each line the square swatch the aggregation chart's key uses (the shared
`LegendChip` and `LegendEntry`) and its latest value beside its name, as that key gives a
series its total. The end values that stood in a column at the plot's right edge, coloured
to their lines, are gone: stacked there they read as an axis. Hovering a legend entry or a
line lights that line and dims the rest, as the aggregation chart lights a series; over a
line, a tooltip names it, the period end nearest the pointer and its value there.
*(Amended 2026-11-24: a legend entry is a keyboard tab stop, and focusing it lights its
line as hovering does, through the entry D4 amends the same day.)*

*Amended 2026-11-24: the series reads an explicit end as exclusive.* `to` is the first
instant the window does not count, as for every reader of a report's range (D5), so the
last period end is the last instant before it, clamped to the caller's now. The series had
read an explicit end as the last instant it counted, so a calendar year (`to` the next 1
January) had 13 month ends, the last at that midnight, counting that day's postings and
price; it now has 12, the last at December 31st's last instant, or 4 quarter ends, or 1
year end. With no `to` the series still ends at the caller's today, which it counts, and a
sliding window, which ends at the register's Scheduled boundary (D5), ends at that same
instant as before. The last point equals the scalar `returns` for the same `from` and `to`
when the window's last day is no later than the caller's today. A window that ends later
stops at the caller's now, while `returns` values its end itself, and so also counts what
is dated between today and that end, scheduled rows included. A window with both ends
that opens after now, or whose end is its start, has its start as its one and only point.
A start after now with no end is read as the window from now to that start, so its one
point is now. (Since [ADR-0118](0118-investment-balance-and-loan-reports.md) D2, a window
that opens after now, with an end or none, has no point and no summary; one whose end is
its start still has its start as its one point.)

*Amended 2026-11-28 ([ADR-0118](0118-investment-balance-and-loan-reports.md) D1 and D10):
seven more kinds, and Returns for a group.* The `kind` marker takes seven more values, each a
catalog entry with a view of its own on the same route: `net-worth`, `balances`,
`portfolio`, `allocation`, `gains`, `investment-income` and `loan-schedule`. The catalog
lists ten reports (Amended 2026-12-14, [ADR-0127](0127-holdings-performance-report.md) D1:
eleven, with `holdings-performance`), and no longer says that net worth, balances and gains
are not in Reports yet. Net worth draws the time series as bars, assets above zero and liabilities below, and
Asset allocation the composition as ranked bars, so both shapes this decision held back
have their surfaces. Returns follows any brokerages: one is that brokerage's line, several
one combined line in the reporting currency, and "Show each account" draws each chosen one
beside it, where the spec named one account or none (`accountIds` and `showEachAccount`
replace `accountId` and `includeAccounts`, still read). Its series carries the range's
summary.

**Hand-rolled SVG, generalised from
[`SpendCurve`](../../src/Web/src/routes/ledgers/budget/SpendCurve.tsx) — not a
charting library** such as Apache ECharts. `SpendCurve` is a real chart — cumulative
line, shaded normal band, projection split at the ceiling, today marker — and it is a
house idiom with three deliberate properties a canvas library would give up:

1. **It colours itself with theme classes** (`stroke-accent`, `stroke-state-danger`,
   `fill-surface-hover/40`), so both themes follow the tokens and the contrast audit
   can see it. Canvas text is not in the DOM and no DOM-based check reaches it.
2. **It does not measure its container.** One `viewBox` with
   `preserveAspectRatio="none"` fills the space without a ResizeObserver — and its own
   comment says why: the test environment stubs ResizeObserver to a no-op, so *a
   measuring chart renders 0×0 while every assertion passes*. A library that measures
   would ship every chart unverified in this repo's harness.
3. **Its 1px rules do not scale.** The ceiling is drawn as HTML over the SVG precisely
   so the same component is a hairline in a table row and a hairline in the hero, where
   a scaled SVG stroke would be neither.

**The ceiling is interaction, not shapes.** Against the shapes this feature wants —
area fills, zero-baseline lines, sparklines, stacked and grouped bars — SpendCurve's
approach already does the work. Donut and gauge arcs are one piece of path maths used
twice; a candlestick is rects and lines. What is genuinely expensive to hand-roll is
`dataZoom`, brush selection and crosshair tooltips. **That is the trigger for
revisiting this**: an interaction we actually want and cannot reasonably build — not a
shape.

**What the library would have cost, measured, so the decision is not re-litigated from
guesses.** Lazily imported, ECharts moves the main bundle 273.55 KB → 274.27 KB gzip and
puts 216.28 KB gzip in its own chunk. The fixed cost dominates: bar + line alone is
180 KB, and pie + gauge + candlestick + dataZoom add 31 KB. So the bundle was never the
argument against it — the three properties above are.

The kit lives in `src/Web/src/components/chart/`, and `SpendCurve` refactors onto it
rather than sitting beside it. One idiom, or this decision has bought nothing.

*Amended 2026-11-06: period labels thin by the width of their columns, still without
measuring.* Each period label sits centred under its own column, and no two labels ever
overlap. Each column and the axis row are CSS containers, and a label is drawn only
while its column is wide enough for its text plus a gap, at the widest spacing it
belongs to (`components/chart/axisLabels.ts`). As a chart narrows, the labels thin to
every second, fourth and so on from the first. Each spacing divides the next, so one
threshold per label suffices. The first label is always drawn, and the last while the
axis can hold it beside the first, moved back inside the plot when it is wider than its
column. This replaces the count-based thinning that stopped at twelve labels, so a wide
chart labels every period that fits. Gridlines are drawn under the marks and the zero
rule over them. The property in point 2 holds: nothing reads the container's size.

## Consequences

The SPA gains a route and two renderers; the API gains one table, its CRUD, and
`ReportGroupBy.Tag`. No existing query is rewritten, which is the point of sitting on
ADR-0063's layer.

`ReportGroupBy.Tag` inherits a question ADR-0103 created. Tags now exist at header and
posting level, so grouping by tag has to say which it means. A header-level grouping
cannot see "Project B" on one leg of a payment split across two projects, which is the exact case ADR-0103
was written for — so Tag Summary that groups only by header tags would ship already
unable to answer the question tags were extended to answer.

`ReportSpec` currently has `TagId` as a FILTER *(since 2026-11-25 `TagIds`, a list,
[ADR-0117](0117-a-figure-opens-its-transactions.md) D4)*, and ADR-0103 D5 settled that filtering
spans both levels. Grouping should follow the same rule, which means a tag group-by can
return a transaction under more than one tag and its column total will exceed the
transaction count. That is correct and has to be stated on the report, or it reads as a
bug. *(Amended 2026-10-27, ADR-0108 D2: ADR-0103 D5 is replaced. A report's tag filter
and tag grouping read the real account's perspective: a posting counts the tags in play
in the paying account's register, and on a split entered from that account the
transaction's tags count for every line. A tag group-by can still place one posting
under several tags.)*

FU-009 (a realistic anonymized demo import) stops being adjacent and becomes a
dependency: `data/samples/moneydance-export-demo.json` is all-uncleared and
investment-only, so every spending report renders empty against it. Without it the
work is verifiable only against someone's real ledger, and a feature checked only
against one person's data has not been shown to work on anyone else's install.
*(Noted 2026-11-18, ADR-0115: that file is gone. A Demo is generated when it is added: five
years of a household's bank, card, loan and investment history ending that day, its
spending posted to expense categories and its rows cleared or uncleared by a statement
rule, then given examples that include half of one statement reconciling and saved
reports of its own, so a spending report has rows to read.)*

Pins are per-user while saved reports may be ledger-wide, so a ledger-wide report that
its author deletes has to deal with other users' pins to it. Deleting the row and
leaving dangling pins is the shape to avoid; a pin that resolves to nothing should
disappear from the rail rather than render an error.

## Alternatives considered

**Saved reports listed in the rail automatically (the "accounts treatment").** The
reasoning was that a named, returned-to report is the same kind of object as an
account, which is true. Rejected on scale: unbounded, user-grown, and competing with
the account list for the one surface that must always show accounts. D2 keeps the
benefit — one-click access to the reports you actually use — and pays for it with an
explicit act instead of a cap.

**No Reports destination: canned reports as Overview widgets, plus "save this view"
from the register's filter bar.** The cheapest path, and not absurd — the Overview
already renders six configurable widgets and the register already filters on search,
dates, amounts, counterparty and tag. Rejected because a widget is a fixed answer at a
fixed size. What a report does that a widget cannot is let the reader change the
question: swap the dimension, move the window, drill into a row. Collapsing reports
into widgets means every new question needs new code, which is the opposite of the
preset-`ReportSpec` model FU-008 chose.

**Reports as a cross-ledger surface.** Not considered seriously, and recorded only
because the home screen had to settle the same question and landed on per-ledger
([ADR-0109](0109-overview-is-an-attention-first-home.md)). Reports follow it; a cross-ledger report needs the FX work (FU-008's v3)
before it means anything.
