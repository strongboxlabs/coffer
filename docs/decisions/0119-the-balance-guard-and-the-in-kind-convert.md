# 0119 — The balance guard, and the in-kind convert rebuilt on it

* Status: Accepted (amends [0065](0065-transfer-shares-in-kind.md) D3 and D4: a convert is a
  unit with a correction per brokerage, its rows are locked, a moved lot keeps its purchase
  date, and a transfer's lots have a finding; amends [0027](0027-investment-action-catalog.md): a
  correction is a `transfer` that may carry fee and income postings; amends
  [0032](0032-triggers-as-last-resort.md): the guard is the API's validation of every write
  that rewrites transactions, and no trigger; amends
  [0082](0082-per-account-reconciliation-status.md): a status follows its account, a category
  or holdings account is never reconciled, and both status writers take the ledger write lock)
* Date: 2026-12-02
* Related: [0112](0112-one-write-lock-per-ledger.md) (the ledger write lock), [0037](0037-snapshots-and-backups.md)
  (snapshots), [0114](0114-benchmarks-and-currency-conversion.md) D5 and D15 (a category line's
  currency; minor units)

## Context

The in-kind convert (ADR-0065 D4) deleted a sale and its buy and wrote a transfer of shares
in their place. When the sale's cash had left by another row, a cash transfer to the other
brokerage, that row stayed and the sale's cash went, so both brokerages' cash balances moved
on a write that should have moved none. No check in the write path compared what a writer
stored with what it meant to store, so nothing refused it. The same review found that a
transfer's lots were planned from the lots open when it was entered, not on its own date;
that a moved lot was dated by its arrival; and that the editor opened a transfer of shares
blank.

## Decision

**D1 — One balance guard in every write that rewrites transactions.** Every leg falls in one
cell: a cash or category account on a UTC day, keyed by currency, or a holdings account and
security on a UTC day. A category line counts in the currency of the real account across from
it, the lowest of them when its posting has several (ADR-0114 D5). Each cell holds five sums:
live (not hidden, not merged away; a reminder template is never read), cleared (live, not
pending, marked cleared), stored (hidden and merged rows included), and the live and stored
share counts. After the
write every cell must equal what the writer declared, exactly. Lots, gains, running balances
and order within a day are not in it; the consistency check and the lot checks own those. It
is API validation, LINQ only, not a trigger (ADR-0032).

**D2 — How a writer uses it.** Take the ledger write lock, run its gates, then open the guard
with a declaration made of ids and request inputs, never a figure the writer computed. The
guard reads the before-state itself, under the lock. Write, verify, commit; a mismatch throws
and the transaction rolls back. The write scope refuses to commit while its guard is
unverified. A writer joined inside a guarded caller gets a handle that does nothing; one that
joins a transaction no guard covers throws. A save that changes a transaction's frame fields
(a leg's header, account, posting, amount, security and shares; a header's date and its
hidden, merged and pending flags; a cleared status) with no guard open throws, as does a
template row touched under a guard.

**D3 — Declarations.** `NotLive`, `Live`, `MovesTo`, `Losers` (a deleted winner's merged rows
come back, found by the guard), `Replace(row, rule)` (small rules restating each writer's
contract apart from its code), `RepointAccount`, `RepointSecurity`, `MirrorCategoryLines`,
`SetRecon`, `Inserts(n)` (a create's rows, taken as written, touching nothing else),
`NotLiveOperation` (an import's rows, found by its stamp), `FreeBasis` (a re-plan),
`LaterTransfers` (the later transfers a write may re-plan, their basis free and the step's run
checked, D13), and `InKindUnit` (D11). A single-row writer compares the cells its rows occupy. A writer whose
EF bulk update or delete is keyed by a selection of rows (bulk status, delete, unhide and move,
undo import, the stray-mark repair) compares every day of every account those rows are on:
such a statement, like the database's cascades from a delete, reaches no interceptor, so the
comparison is the only runtime check on what it hit. A merge keyed by a whole account or
security already reads every row of it. The whole-account read is the guard's slowest, and is
kept (the owner's decision, 2026-12-02, after the Stress suite timed it).

**D4 — Refusals.** A 500 with `balance-guard-refused` and "This change was not saved: the
amounts it would have written did not add up. Nothing was changed." Never the request's
fault. Over MCP a tool error in the same words; a bulk recategorize rejects that row only; a
sync run fails for its connection, which shows the failure. One error line per refusal: the
writer, the declaration and the first 20 differing cells, ids only.

**D5 — The writers.** In-kind convert and undo, transfer re-plan, investment and bank merge,
merge category, category-amounts repair, merge securities, bank and investment edit,
recategorize and split-line recategorize, bank and investment delete, bulk delete, undo
import, bulk unhide, bulk move, set and bulk-set cleared status, sync promote-on-clear, the
stray-mark repair (D7), the trade-commission switch and a brokerage's currency edit (D13; each
moves no leg but the later transfers' basis), and every create under `Inserts`. The balances
repair writes running balances only: a static check and a zero-change test hold it, not a
runtime guard.

**D6 — A status follows its account.** A leg that changes account loses its reconciliation status
(bank edit, bulk move, merge category). Both status writers take the ledger write lock and
refuse a category or holdings account.

**D7 — Stray reconciliation marks.** A consistency finding, "Reconciliation marks"
(`stray_cleared_marks`), lists every reconciliation row, of any status, on a
category's or a holdings account's line; its repair removes them under the guard. Earlier
versions left them two ways: migration 171's backfill copied each header's status onto every
leg that is not a category's, holdings legs included, and a line moved to another account
kept its status.

**D8 — Snapshots carry a digest.** The capture records a digest of the ledger's cells in its
own consistent read (migration 311), prefixed with its rule's version. The restore computes it
over what it wrote and refuses to commit unless they agree (`snapshot-restore-refused`, a
500). A snapshot from before has none, and one of another rule version cannot be compared:
each restores as before. The restore functions refresh table statistics after their bulk
insert (migration 310).

**D9 — Migrations.** A migration commits on its own, so no runtime guard can hold it. From
309 on, a migration may write transaction money only when the SQL catalog lists it with a
reason and an upgrade rehearsal; old bad data is fixed through a consistency finding and its
guarded repair. Twelve earlier migrations rewrite money, the newest in 0.128.0: an install
older than 0.128.0 is refused, before anything runs, and told to upgrade through 0.145.0
first (the owner's decision, 2026-12-01). A fresh install runs them on no data.

**D10 — The catalog keeps it complete.** Source and SQL scans, each failing closed both ways
and with a floor on what it finds: every site that takes the ledger write lock is guarded or
exempt with a reason; every set-based statement on a transaction table sits in a guarded
member or sets no frame field, and the guard in force over each guarded one (its own, or the
caller's it joins) declares the scope D3 gives it; every removal of a transaction declares its merged rows; every
writer is reached from the app, and the unchecked declaration and the tests' backstop only
from tests; every mapped function, live trigger and migration from 309 is classified by the
frame columns it writes, through the functions it calls; every route and tool that names a
transaction maps to its writer; the investment edit's rule covers every action. In tests
every guard compares the whole ledger, and each writer is named by a test that asserts its
effect through a real path. Each writer has a mutation that turns a test red.

**D11 — The in-kind convert is a unit (amends 0065 D4).** A sale (or sellx) and the buy or
buys of the same shares on one other brokerage, in one currency, exactly equal in shares,
become one transfer of shares. The originals are hidden, never deleted. Their cash is
carried by corrections, one per brokerage that has lines to carry, each owned by its
brokerage, at the sale's instant, each line keeping its cleared status (amends 0027: a
`transfer` may carry fee and income postings). The source's correction carries the sale's
non-share postings, copied, and the cash each line of shares was paired with, re-paired into
one transfer posting per buy; the destination's carries the buys' non-share postings. One
correction owned by the source could not carry a buy's fee: that posting has no line on the
source, and ADR-0108's invariant holds an actioned row's owner to a line in every posting,
which a later migration re-checking it over every row would refuse to upgrade past. A
re-paired posting goes on the source's correction when the source has a line in it, else
the destination's. Refused, with the reason, when a copied posting has no line on its own
brokerage (the original already breaks that invariant), or a re-paired one touches neither
brokerage. No correction when every account's cash, and its cleared cash,
already nets to zero, as when the cash sits inside the buy and both lines are cleared alike.
A pair on different days converts only when each account's cash and cleared cash net to zero
over the unit; the cash of the days between goes, as the shares move on the sale's day.
Refused, with the reason: shares that differ, cash
that does not net, two currencies, a line being reconciled, a posting that does not balance,
a row already in a conversion, a merged-away, hidden, pending or unreviewed row, and too few
shares held once the unit's rows are left out. A dry run writes and rolls back, returning the
lots, the corrections' lines (each naming its correction), each account's daily balance
before and after, and the gains that change. Deleting the transfer is the undo, which
removes both corrections. The REST convert route is removed (the app never
called it); the MCP tool takes the sale and its buys and a dry-run flag.

**D12 — A conversion's rows are locked.** Two link tables (migration 310), in the snapshot
scope, with deferred references that refuse any other delete; the conversion names its
transfer and each correction, the source's and the destination's, in a column of its own.
Every write by id refuses an original or either correction (`in-kind-row-locked`), saying to
delete the transfer first; each correction's cleared status stays its account's to set, and
a bulk status change refuses a selection that names an original. The transfer takes memo and
tag edits only (`in-kind-transfer-shape-locked` otherwise). A merge neither offers nor folds into a
linked row; a bulk action refuses a selection that names one and leaves them out of a
select-all; undo-import refuses an import one of whose rows a conversion holds.

**D13 — Lots and dates (amends 0065 D2 and D3).** An arriving leg carries its lot's purchase
date and unit cost (migration 309, backfilled from the stored lots, failing closed), and the
FIFO walk dates the lot from it. A transfer is planned from the walk's own open lots at its
own position, its own rows left out; a transfer's disposal sorts last at its instant. Every
writer of a transfer of shares checks its lots against that plan. A consistency finding,
"Transfer lots", lists a transfer out of step, and its repair re-plans it as of its date,
oldest first, under the guard. This replaces D3's known constraint.

A write that adds, removes or moves shares in a position changes the lots every later
transfer out of that position should hold. A position's walk orders its events by instant,
and at one instant every split, acquisition and other disposal before the transfers
leaving, which take their lots one after another by header id (migrations 309, 312).

**One step, every writer (FU-114).** Every writer that changes what the walk reads of a
position takes one shared step (`LaterTransfers`), so a write that changes a transfer's lots
re-plans it in the same transaction rather than leaving it to the finding. The walk reads a
leg's account, security, shares, amount, role (a positive fee leg folds into basis) and
carried lot; a header's instant, action, hidden and merged flags; the brokerage's
trade-commission flag; and the security's splits. The Transfer lots rule also reads each
holdings account's currency. The writers:
- the investment create, edit, merge and delete (a buy, sale, reinvestment or transfer of
  shares, a reminder posted as one included), and the in-kind convert and its undo;
- the bank merge, whose winner may be an investment row, and the bank delete of a merge
  winner whose merged row was edited into a trade while it awaited review (the investment
  merge takes any settled row as its winner);
- the bulk delete, bulk unhide and undo import, set-based statements no interceptor sees,
  which read their places explicitly before them, as their declarations read their rows;
- the security merge, which runs both positions' lots through one walk, the keeper's splits
  reaching the source's lots;
- the trade-commission switch, which changes the cost of every lot bought with a fee;
- a brokerage's currency edit, which changes whether a transfer into or out of it is in one
  currency, and so the cost its arrivals carry;
- the category-amounts repair, whose mirrored line may be a trade's fee folded into basis
  (it recomputes those positions too, which its save's interceptor does not);
- the holdings-currency repair, which relabels a holdings account to its brokerage's code
  and so can put a transfer planned across two currencies between two in one;
- the transfer re-plan run alone (the finding's repair), whose own arrival is its place.

A brokerage's currency edit and the holdings-currency repair find the set and open the guard
before the relabel, which the guard is told moves no figure (`BalanceEffect.Relabel`: every
leg on a relabelled account reads in its new code, and a category line across from one
follows it), so the transfers already out of step are read as the write found them. A
re-plan reads each side's brokerage from the transfer's own cash legs, paired by posting,
not from "the brokerage naming the holdings account", which two brokerages may share.

**The places.** Each writer reads, under the lock and before its guard opens, the places it
touches: each leg of shares of the rows it changes, at its old place and its new one (a
transfer's leaving leg among the transfers at its instant by header, every other leg before
them), each row merged into a winner it removes outright, at its own place, a restored or
returning row at its own place, and, for a write that changes what the whole walk reads (a
security merge, the trade-commission switch, a currency edit), the start of each position it
changes. A later transfer is every live transfer of the same security leaving one of those
positions after the earliest of its places there: a later instant, or the same instant where
the walk orders it after. A transfer whose own plan the write changes is judged itself: a
merge winner that is a transfer of shares, moved to the loser's date; a transfer restored
from hidden, or brought back from merged away, which no write re-planned while it was out of
the walk; a transfer into a brokerage whose currency changes.

**Chains.** A transfer's arrival is a place in its destination's walk, so the step follows
each found transfer's destination from its arrival to the transfers after it there, each
transfer once, so a cycle of transfers ends; a position reached again from an earlier place
is read again only for the range between. The whole set is found before the guard opens,
which declares their basis free (`BalanceEffect.LaterTransfers`, as `FreeBasis`), so a
transfer declared and left as it is costs nothing.

**The order.** After the writer's last write and recompute, before its guard verifies, the
step judges in the walk's order: by instant, and at one instant by header. A transfer is
judged only when its source changed at a place before it (the write's places, or a re-planned
transfer's arrival) or when the write judges it itself, so a chain stops at the first transfer
that still agrees, and a transfer that stands before every place, already out of step or not,
is left to the finding and never refuses the write. Each one whose lots no longer agree is
re-planned through the repair's own re-plan, checked as it is written. An arrival sorts before
every transfer at its instant, so each transfer leaving a re-planned transfer's destination at
that instant is judged after it: later in the same pass when its header sorts after, in the
next pass when before. At most one pass more than the transfers at the instant: a cycle there
that has not settled by then is left to the finding. An edit that leaves everything the walk
reads of the row as it was (its instant, action and every leg's account, security, shares,
amount, role and carried lot), such as a memo, payee or tag edit, judges none.

**Joined writers.** A writer joined inside a caller's guard finds nothing, and the caller,
whose guard checks the write, finds the set over the joined write's places and runs it once
the joined write returns: a reminder fire over the create it joins (taking a new transfer to
stand before every transfer at its instant), the convert over its transfer's create, undo
import over the bulk delete, and every writer over the re-plans its own step makes. A write
that touches a position and joins a caller's guard that declares no set is refused: it would
re-plan nothing, and nothing else would.

**Fails closed.** The guard refuses a write that declared the set and did not run the step. A
catalog (`LaterTransfersCatalogTests`) holds every member that takes the ledger write lock,
runs a set-based statement on the legs, headers or accounts, inserts or removes a leg,
removes a header, or sets a walk input to the step, or to a reason; a reason for a member that
writes a walk input names a test that runs it on a ledger with a transfer and reads the
Transfer lots finding. A member that takes the step names a health test of its own, which no
other member names, and every guard in it declares the set. Each repair that writes a walk
input is a member of its own, so the dispatch around it is held to writing none. The SQL
catalog lists every function, trigger and migration from 309 that writes a walk input. In
tests, every guard reads which transfers agree when it opens and refuses the write if one no
longer does, so a writer the scan misses fails on any test ledger with a transfer.

**Refusals.** A re-plan that needs an exchange rate missing for a lot's day across currencies
refuses the write as a 422 `rate-unavailable` naming each missing rate, from every writer: the
create, the edit, the convert and a reminder fire with their own answer, every other writer
with the later transfer's id beside the rates. A transfer across currencies that was out of
step before the write (judged when the set is found, before the write), and whose re-plan
still lacks a rate, is left as the write found it, listed by the finding, and never refuses
the write; the step asks the plan's rates before the re-plan, since a re-plan joined to the
writer's transaction drops the transfer's legs before it prices them and cannot roll that
back itself. A transfer of a holdings account a currency write relabels is judged before the
write whatever its currencies, since the write may put it across two. The category-amounts
repair, refused so, saves nothing of that pass, mirrors every other listed line without the
trades, and reports each listed trade line as not repaired (`rate-unavailable`, with the
missing rates), as the Transfer lots repair reports a transfer it cannot re-plan. Any other
refusal is a writer's defect, answered as the guard's.

**Cost.** One index-range read of the transfers out of each position the write touches
(again only for the range between when a chain reaches a position earlier), one read of the
reached transfers' slices per hop of a chain, one walk of the source position for each
transfer judged, and for each one out of step a re-plan: the repair's edit of that transfer (a
re-plan moves no share count, so it runs no shortfall walk). The one walk answers the judge,
the plan and the plan's check: the walk leaves the transfer's own header out, and the re-plan
writes only that transfer's rows, so the lots the walk gives at its place are the same before
and after it; each reader uses the walk only when it was taken at exactly the place it asks
(position, instant and header), and walks afresh otherwise. The stored derivations the
re-plans change (holdings, lots and realized gains per position, running balances per
account from the earliest instant touched, the trade price per security and day) are
recomputed once, after the last re-plan and before the guard verifies, rather than after each
re-plan's saves (`DerivedRecomputeDeferral`): no judge, plan or check reads them, only the walk
(legs and headers) and the guard (legs), and each is a full re-derivation, so one run over the
union stores what a run per save would have. A header's stored notes and tags are still
derived at each save, since a later re-plan of the same transfer (a cycle at one instant)
reads them, and so are its posting counts, a per-header count. And, before the write, one walk per declared transfer across
currencies (or of a relabelled holdings account), to know which were already out of step. The rows each re-plan
loads and leaves unchanged are let go after it, so a long chain does not grow the context's
tracked rows. A bulk
delete of N rows reads its places in two queries, whatever N, and reaches each position once
from the earliest place it touches there, so it costs a read per position and per chain
destination, a walk per transfer judged after those places and a re-plan per transfer out of
step: never rows times transfers. A row back-dated on a long-lived position walks it once per
later transfer out of it, and a back-dated buy at the start of the position, which puts every
later transfer out of step, pays the re-plan for each of them as well. A guard comparing whole
accounts (the bulk writers) reads the accounts of the declared transfers whole too. On the
Stress lane's worst case (`LaterTransfersCostTests`: a chain of sixty transfers between two
brokerages after twelve hundred buys, every one re-planned), a buy back-dated before the
history, the trade-commission switch and a security merge each held the ledger write lock
about six seconds, one sample each, against the lock waiters' fifteen; a re-plan's remaining
cost is the edit path itself, its two leg saves (the notes and tags each derives among them)
and its reads, about a tenth of a second per re-plan there.

**D14 — The editor.** The leg read returns each leg's own security, shares and price, so a
transfer of shares opens with its accounts, security and count. Saving one with no change to
date, accounts, security or shares never re-plans it. Its lot preview asks the planner's own
question (`transfer=true` on the open-lots read): the lots held at the transfer's place in the
walk, the transfer itself being that place, not merely the position without it. A sale's lot
preview is likewise the lots its save takes: those held at its own leg's place (migration
312's `before_leg_id`), after each sale at its instant whose leg sorts before it and before
every transfer there, not the position without it, which counted those that come after.
Either preview of a saved row stands at the instant its save keeps: the editor sends
midnight UTC of the picked day, and a save on the stored day keeps the stored time of day
(`HeaderDates`), so the read resolves the requested instant against the stored one the
same way.

The open-lots read answers `{ lots, mayDiffer }` only when asked (`detail=true`, which the
editor always sends); without it the reply is the plain array of lots it was before
`mayDiffer`. A browser tab still running the app from before an upgrade keeps calling the
new server, and a reply whose shape changed under it fails in that tab. The rule is general:
a reply's shape changes only behind an opt-in the new app sends (engineering standards, API
conventions).

A register row of a transfer of shares, and its MCP `activity` event, show every share it
moves on that brokerage, at the moved lots' weighted average cost, not the first lot's slice:
each slice is a leg of its own, and the projection sums the quantity legs of one security
(ADR-0080). The average is rounded half away from zero to the 12 places of the `unit_price`
column (`NUMERIC(25,12)`, migration 180), the most a slice's price carries: a slice is priced at
its lot's unrounded unit cost, not at the 6 places a trade's derived price is rounded to. The
register prints at most 6 of them, as it prints every price. A single leg is shown as stored;
legs that name different securities keep the first leg's figures.

The editor's figures for a transfer of shares and for its lot preview are exact. A JavaScript
number is a binary double, and a sum of many three-place counts as doubles can miss the
decimal sum by a hair: the Shares field then shows the hair, the preview's walk takes a
further lot for it (a reinvestment the same day), and an exact cover reads as a shortfall of
"0 sh". So every sum, product and
quotient of a share count, a unit cost or an amount in the editor runs on scaled integers
(`lib/decimal.ts`), and becomes a number again only at the end: the Shares field's count, the
preview's walk (each lot's take, the remainder and the shortfall), each lot's basis, and the
buy and sell link between shares, price and amount. A figure reaches the editor as a JSON
number, which carries any decimal of up to 15 significant digits exactly in its shortest text;
that text is what the editor reads. Money is rounded where the server rounds it, half away
from zero at the currency's places: a transfer's basis per lot, then summed, as the planner
carries it (`PriceMovedLotsAsync`, `TransferLots`); a sale's cost basis once, on the total,
as the walk rounds it (migration 301). The shortfall is exact, so lots that cover the shares
leave none, and the warning shows only when one is left. A share count in the preview is
printed as stored, every place it carries and no trailing zeros (a three-place count prints
with its three places, not padded to four).
A product or quotient that cannot be a field's figure, an input that is not finite or a result
past the largest number, derives nothing, and the field keeps what it had: no Infinity or NaN
reaches a field. A derived price or count is rounded at six places, the editor's own precision;
the server stores both at twelve and derives the price from the amount and the shares.

A sale's cost is taken exactly (migration 313). The walk keeps beside each lot its cost as the
amount (with a folded fee) and the shares it was bought for, or a moved lot's carried cost over
one, the shares scaled by each split since, and prices a take as its shares times that amount
over those shares, multiplied before the one division. It once took the take at the quotient,
cut at the division's 16 or so digits, so a take whose exact cost is half a minor unit (half a
lot of an odd number of cents) came out a hair either side of the half and rounded whichever
way the cut fell; now an exact cost is exact and rounds half away from zero (ADR-0114 D15). A
cost that does not end is carried at the division's scale, as before.

Each lot's unit cost in the open-lots read is the cost its save takes it at (migration 313):
for a sale, the walk's own cost (`unit_cost`), unrounded unless it carries more than the 28
significant digits a C# `decimal` holds, when it is rounded to 28 rather than throw on the
read (a fractional cost after a large split keeps the division's long scale through every
later split); for a transfer of shares, that cost at the 12 places a moved lot's is stored at
(`lot_unit_cost`, the figure the planner and the Transfer lots finding read before). Read at 12
places for a sale, a cost that does not end there put the preview's total a minor unit off
the save's where a large take landed near half a minor unit. A sale's rows each round their own basis while its total rounds once, so the rows
can miss the total by a minor unit; the preview then says so under the header, rather than
show rows that do not add up. The shortfall warning is read out as an error (`role="alert"`,
ADR-0023 §I), since the save refuses it, and the may-differ line as an advisory
(`role="status"`).

A register's share figure, wherever a transaction's, a holding's or a lot's count prints
(`formatShares`: the investment register's SECURITY · SHARES @ PRICE cell, holdings, the
portfolio and gains reports, the match picker, import warnings), is the exact count stored,
trimmed of trailing zeros (a six-place and a three-place count both print whole), not rounded to 4 places, so the
count a row shows is the count the editor opens.

Known limit: a JSON number carries about 15 significant digits. A figure of more than that,
such as a sale's unit cost past 12 places or a large count with 12 decimals, reaches the SPA as
the nearest double, its last digits gone before any code sees it. A count prints at its first
15 significant digits, never the double's binary tail, and a sale's preview works from that
nearest double, so where its total lands within that error of half a minor unit it can still
differ from the save's. The server's figures are the authority: the save rounds from the stored
values, and the API's tests compare the read with the save on the decimals themselves.
The web tests of these paths run over a fixture that mirrors `Boundary.cs` and the shapes of
`TransferShapes.cs` (`lib/boundaryTestFixtures.ts`): transfers of 1, 11 and 99 lots of
three-place counts at twelve-place costs, with a reinvestment the same day, and each again with
no lot after it. They include both ways double arithmetic fails such a transfer: counts whose
double sum misses their decimal sum (a field a hair off, a walk into the next lot), and 11
counts whose double sum is exact but which, subtracted one by one as doubles, leave a residue
(the "Exceeds the position held on this date by 0 sh" warning). The money dimension of
engineering standards 5.2.1 runs in the same fixture: shapes in a 0-, a 2- and a 3-place
currency, and lots whose bases land on half a minor unit.

The preview shows a loading line, and no warning and no "No open lots", until the open-lots
read has answered; a read that fails says the lots could not be read, and that Save still
checks them, rather than show a guess. Its layout: it sits left under the shares fields, at
most 560px wide, its four compact columns together, and narrower it fits the row, its table
scrolling sideways inside it; a header line holds "Will move N lots" (or "Will close N lots")
and "Total basis carried" (or "closed") with the total, and any warning sits right under it;
the lots are a table with column headings Acquired, Shares, Unit cost and Basis, one line per
lot, the figures right-aligned in tabular digits. Each column is at one count of places on
every row, the most any row needs: the shares (a lot taken in part reads as the part taken "of" the whole lot,
both counts counted) and the unit cost, capped at a price's 6 places and never under the
currency's. Ten lots show, the column headings stay in view while the rest scroll, and the
box's scrollbar is drawn in the theme's colours (`scrollbar-themed`, its track reserved): the
visible scrollbar is what says there are more. No line counts the lots (0.147.3 removed the
"Showing 10 of N lots, scroll for more" line 0.147.2 drew under the table past ten).

Opened from either brokerage's register, a transfer of shares is the source to the
destination, and every field reads that source, not the register's account: the lot preview,
the holdings ordering of the security picker, the frequent counterparties, the destination
picker (which leaves the source out and holds the destination) and the currency. Opened from
the destination, a read-only "From" names the source beside "Transfer shares to". The shares
hint says the count moved. The save sends the source as the brokerage and the destination as
the transfer account wherever it was opened; the register's account is only the save's
`?account_id=`, the register its entries are answered for. A body naming one account on both
sides is refused (`investment-txn-transfer-shares-to-self`). Its memo and tags are the event's
one value on the header, written through the source and shown on both registers, so an edit
from either register changes what both show and never moves it onto a side.

**Settled by Claude:** the carried unit cost is backfilled from `lots.unit_cost`; the lot
finding compares cost at the source currency's places; a convert of several buys takes its
notes from the sale and the first buy; a dry run's cells leave out stored-only changes; a
line being reconciled is refused rather than cleared; a locked row is refused in its own
words rather than as not found, and is locked to tag edits; a converted transfer is
read-only to bulk actions; a category line across several real lines counts in the lowest of
their currencies; the category-amounts repair mirrors a template's lines in a save of its own;
the old-install refusal applies only to an upgrade to a release that holds a guarded
migration, so an older release's rehearsal still runs, and a whole-database backup from before
0.128.0 is refused at restore with its own advice; the snapshot digest carries a rule version,
so a release that changes the rule restores an older snapshot without comparing rather than
refusing it; a refusal's log line names which sums differ, not their figures; a sync the guard
refuses marks its connection `error` and is saved nowhere, so "synced just now" means saved;
the migration scan pins the migrations that shipped before the guard by name, so one numbered
lower that lands later is scanned; the stray-mark repair, keyed by the rows its check lists,
compares whole accounts as the bulk writers do; that finding is named "Reconciliation marks",
since it lists a reconciling mark as well as a cleared one, and keeps its id
`stray_cleared_marks`; a transfer of shares opened from its destination shows its source
read-only, not as a picker, since the investment editor picks no brokerage anywhere (a new
transfer's source is the register it is entered in, and a Duplicate keeps the original's
source wherever it is duplicated from), and its shares hint reads "positive (shares moved)";
such a transfer changed to another action is the register's own (the brokerage follows the
action: a transfer of shares is its source's, every other action the register's), so it is
saved where the user is looking rather than silently on the source, which a save would
otherwise do since an edit can move a row between brokerages; a transfer account that would
become the brokerage itself takes the brokerage being left, so a cash transfer from the
destination reads destination to source, and changing back to a transfer of shares restores
the source; "Create reminder" on it opens the register's own reminder, its draft still reading
the source as "From": a transfer of shares is never stored as a series, so the reminder saves
only once its action is changed, and its brokerage then follows the action to the register the
dialog names; an undo-import that would hide a row instead of
removing it is refused before its commit, so nothing is undone; a convert whose re-paired
cash would touch neither brokerage is refused (`cash-off-both-brokerages`) rather than written
as a correction some third account owns. It is reached when the cash the sale's shares are
paired with, and the cash a buy's shares are paired with, both sit on accounts other than the
two brokerages. A sellx or buyx through a bank account is not that shape: it pairs its shares
with its own brokerage's cash and moves the cash to or from the bank on a line of its own, so
it converts with a correction per brokerage. The refusal says to edit each trade so its shares
are paired with cash on its own brokerage, with any move to or from another account on a line
of its own, then convert; a new transfer of shares, which has no header id until it is saved,
is previewed after every transfer leaving its source at its instant, and when another one does
the read returns `mayDiffer` and the editor says the lots saved may differ from those shown.
With none there, the preview is exactly the save's plan, since the walk orders transfers
among themselves only at one instant. Giving a new transfer a known place (an id chosen to
sort after the others) was not taken: it would bend id generation around one ordering rule for
a rare case the editor can state in a line; a sale follows the same rule: an edit keeps its
leg of shares, so its place is known, and a new sale, or one an edit moves onto other shares
(a new leg), is previewed after every other sale at its instant, with `mayDiffer` when another
is there, no transfer at its instant being counted since every one sorts after it; a write
re-plans from the earlier of the place it leaves and the place it takes, so an edit that
turns a transfer into a sale, which stands before every transfer at its instant, re-plans
all of them, and an edit that only moves a transfer re-plans those after the earlier of its
two places; a later transfer whose source holds too few shares there is an oversold
position, which the oversold finding lists, and is left as it is; the walk's order of two
transfers at one instant is the database's order of their ids, the order of their
hexadecimal text, which the writer compares as text; an instant a request carries is placed
at the column's scale, its ticks below the microsecond dropped toward the driver's epoch
(2000-01-01) as the driver drops them on the way in, so a row sent finer than the column
stands where it is stored; a deleted merge winner's merged rows are followed only when the
delete removes it outright, since a winner the delete only hides keeps them merged, and a
hidden merged row stays out of the walk; an edit is compared with what the walk read of
the row before it, after the save, since a transfer's own legs are planned only then, so
its guard declares the later transfers' basis free even when the edit turns out to change
nothing they hold; the sale preview's
shortfall warning still reads the lots at the sale's own place, not the shortfall guard's
judgement, which is whether the save deepens the shortfall anywhere in the position's walk:
answering that means walking the position with the draft in it, which is the save itself,
and the read writes nothing. A new sale short at its own place deepens the shortfall, so
the warning holds for it; an edit of a sale already short there can still be saved, and a
sale that leaves a later sale or transfer short is refused with no warning shown, the
save's refusal being the answer; a share count is printed exactly as stored, trimmed of
trailing zeros, everywhere `formatShares` prints one, rather than at the 4 places it was
capped at: a count rounded on a row does not match the count the editor opens or the lots
it adds up from, and every caller prints a count the API sent, so no column shows the binary
tail of a sum worked out in the browser; a sale's rows that miss its once-rounded total are
explained in a line, rather than dropping the per-lot basis or printing it unrounded; at one
instant the later transfers' step passes over the transfers there by header and judges again
those an arrival changed, rather than ordering them across positions first: the passes reach
what one order would, with no graph to build, and a cycle there is bounded at one pass more
than its transfers and then left to the finding; the step finds its whole set, chains
included, before the guard opens, which declares some transfers that turn out not to change
(each costs nothing but its legs in the before-image), since the guard takes its declaration
before the write; the step judges a transfer only when its source changed before it, so a
chain stops at the first one that still agrees; the bulk move takes no step, since it refuses
a selection with an actioned row (read-only on a category's register, refused on a
brokerage's); a sync, a file import and a promotion on clear take none, since they insert
bank-shaped rows and a promotion flips only the pending flag, which the walk does not read, on
a row with a holdings leg (whose amounts the guard holds as they were); the category merge
takes none, since a fee keeps its role and amount and the walk finds it by its header; the
holdings-currency repair takes the step, since an install whose brokerage changed currency,
under a release that neither aligned the holdings account nor re-planned, after its transfers
were planned, holds a transfer planned across two currencies that aligning puts in one; a
currency write opens its guard before the relabel and declares the relabel, rather than
opening after it, so the relabel is inside the guard and which transfers were already out of
step is read before the write; it judges before the write each transfer of the holdings
accounts it relabels, whatever its currencies, since the write may put one across two; a
guard comparing whole accounts reads the declared transfers' accounts whole as well, rather
than a scope per part; the category-amounts repair recomputes the positions of the trades
whose fee line it mirrors, which its save's interceptor does not; a missing rate on a later
transfer is the user's to mend, so every writer answers it as the investment writers do, a 422
naming the rates, never the guard's 500, and the answer adds the transfer's id, since the write
the user made is not that transfer; MCP answers it as a refusal in those words; only a
transfer across currencies, or of a relabelled holdings account, is judged before the write,
since a transfer in one currency is never refused for a rate, which keeps that cost to the
transfers that can block; a transfer already out of step and still unplannable is left listed
rather than refusing an unrelated write, as 0.147.1 left it, while one the write itself puts
out of step and cannot price refuses, so no write leaves behind a transfer it broke; the
category-amounts repair, when a later transfer refuses its re-plan for a rate, runs once more
without the trades rather than failing whole, so every line no transfer reads is still
mirrored and each trade line is reported with the missing rates; the holdings-currency repair
throws on a refused re-plan rather than reporting it, since aligning a holdings account can
only put a transfer in one currency, whose re-plan needs no rate, or across two, where only
shares and dates are judged; a re-plan whose transfer has no cash leg beside its shares (none
this release writes) takes the one brokerage naming each holdings account and is refused when
two do; a re-plan skips the shortfall walks and its second recompute, since it keeps the
transfer's accounts, security and shares, and keeps the written transfer's own check; the rows
a re-plan loads and leaves unchanged are detached after it, never the writer's own or a row it
changed, rather than clearing the context, which a caller may still be using; a joined write
that touches a position under a guard declaring no set is refused, and a test fixture that
calls the investment writer inside its own guard declares the later transfers of every
position, as a caller must; a test fixture's unchecked guard lets a joined write through, since
it checks nothing; the transfers out of a position are read by a range on the header's instant
before the join; the later transfers' step recomputes the stored holdings, lots, realized
gains, balances and trade prices once at its end rather than per re-plan, since no step of a
re-plan reads them, and inside it a write that binds lots to a position's holdings row creates
that row first when it is missing rather than waiting for the deferred recompute; the trade
prices are deferred too although a re-plan changes none (a transfer of shares prices no day,
migration 238), since each save's re-derivation of them is a statement per day; a refused or
failed step recomputes nothing, its transaction rolling back; a header's notes and tags and
its posting counts stay derived at each save, since a re-plan of the same transfer later in
the step reads its notes; the step walks a transfer once and hands that walk to the plan and
to the check after the write, rather than walking three times, since the re-plan writes only
the transfer's own rows and the walk leaves its header out, and each reader falls back to a
fresh walk when the place differs in any way; the check after a re-plan so judges the stored
slices against the walk taken before the write, while the tests' backstop still walks every
transfer afresh when the guard verifies; the recompute is not bounded: every transfer out of
step is still re-planned in the write, and a bound that would leave some for the finding is
the user's decision, not taken here.

## Consequences

- No writer can store a cell other than the one it declared; a defect is a refusal, not a
  wrong balance. A new writer fails the catalog until it opens a guard or says why not.
- No writer leaves a later transfer of shares out of step; the Transfer lots finding lists
  only what an earlier release left, or a cycle at one instant that did not settle, and its
  repair follows each re-plan's chain. A new
  writer of a walk input fails the later transfers' catalog until it takes the step or says
  why not.
- An install that ran the old convert is repaired by hand, with ordinary features under the
  guard: the "Transfer lots" repair re-plans lots, and a cash transfer typed between the two
  brokerages restores dropped cash ([upgrading.md](../upgrading.md)).
- Installs older than 0.128.0 must upgrade in two steps.
- Each guarded write reads its own rows and the cells they occupy; a bulk write reads the
  whole history of the accounts it touches. The Stress suite times them on demand.
