# 0131 — Payments to an accruing holding are spread by share-days

* Status: Accepted (amends [0127](0127-holdings-performance-report.md) D2 and
  [0130](0130-income-after-a-slice-is-sold-is-judged-per-slice.md) D1: for an accruing security the
  payment is spread over its slice's interval; 0130's rule stays for record-date funds)
* Date: 2026-12-17
* Related: [0129](0129-a-sub-period-whose-earnings-reach-its-base-is-not-chained.md) (the
  residual rule, kept as the backstop)

## Context

Income and fees are counted in the time-weighted chain as a distribution out of the holding on
the day they post, against the capital held that day. A payment is earned by the capital held
before it, and Coffer stores no record date. ADR-0127 D2 counted a payment to a position sold in
full at the sale, and ADR-0130 judged that per slice. Both read one case, a slice empty on the
pay date.

Every other way the capital can differ from what is held on the pay date misreads the same way: a
slice sold down by 99.99% with a small balance bought back before the payment, a partial sell-down
in one account or in a pool, interest reinvested the day it is paid, and shares moved in kind to
another account of the selection. The payment lands on a small base and compounds into the
cumulative figure for good; a money market fund read +67% in a month. The dollar figures are right.

## Decision

### D1 — Spread by share-days (decided by the owner, 2026-12-17)

A payment to a slice (a security in one account) of an accruing security is split across the
slice's interval in proportion to the shares held times the calendar days they were held, and each
piece is counted where its segment ends. The pooled value there is the capital the segment held, so
a piece is measured against what earned it.

- **The interval** runs from the slice's previous payment of the same kind, or the window's start
  when there was none inside the window, to the pay date. It is cut at every instant the slice's
  shares changed, a move between two selected accounts included (it moves no value across the
  perimeter, so it stays no flow, but it is what each slice held).
- **Calendar dates, in a fixed order** (the owner, 2026-12-17). A date's quantity is what the slice
  held at the end of it, after every event of the date whatever time of day each carries; it is in
  force from that date to the next date with an event. A buy and a sale on one date leave no
  extra days, and mixed times of day change nothing. A piece lands at the first event instant of
  the date that ends its segment, and the last piece at the pay instant. An event of the slice on
  the pay date that is earlier in the day than the payment (a sale in full that morning) ends the
  last segment, so the capital that earned the payment is measured before it left.
- **Payments to a slice on one date are one payment** (an accruing security; a record-date
  security's payments stay one leg each on their own instants). A zero payment moves nothing and
  does not start an interval: the next payment is spread from the last positive one.
- **Exact, in whole minor units.** Each piece is rounded to the report currency's places by the
  largest remainder, so the pieces sum to the payment exactly, none is negative, and the result
  does not depend on the order anything was read in. A piece under one unit rounds to nothing
  and its unit goes to the larger remainder, so a payment dominated by one segment is counted
  there whole. Gain, income and net bought do not move for any holding, because only where a
  payment is counted changes, inside the window it was paid in.
- **No size threshold and no time cap.** The split is continuous: a payment moves by as much as
  the shares did, so a minor sale moves a minor part of it. ADR-0129 stays as the backstop.
- **A payment to a slice with nothing held** in its interval (no share-day weighs), or to a
  brokerage with no holdings slice, is counted as ADR-0130 does: at the slice's last sale in full,
  or on the pay date. A second payment to a slice emptied since the first is therefore counted
  where the first was.
- Fees follow the same rule.

### D2 — Which securities accrue (decided by the owner, 2026-12-17)

A money market fund, a bond (fund) and a CD earn day by day, so their payments are spread. A fund
that pays on a record date, shortly before the pay date, is earned by the shares held then, which
the pay date's base already is: equity, multi-asset, real-asset and alternative funds and stocks.
Those keep ADR-0130's rule (counted on the pay date, or at the sale when the slice is sold out by
then).

An unclassified security (no `asset_class` and no `vehicle_type`) accrues. A security with no class
is common (provider classification is FU-032), and the two errors are not alike: spreading a
record-date fund's payment errs by at most one period's yield, while measuring an accruing fund's
payment against the wrong date's capital errs without bound. A `money_market`, `bond` or `cd`
vehicle accrues whatever its class says. Classifying a record-date fund as equity (or the like)
restores its pay-date counting.

### D3 — What does not change (settled by Claude, 2026-12-17)

- No dollar figure of any holding or of the combined line. A holding with no share movement in a
  payment's interval is counted on its pay date, as before, and a record-date fund is as before.
- Quantity, value, flows, the roster, `SoldOn` and the row order stay pooled: a row is a holding.
- No migration and no stored figure: every report reads the chain on demand.

### D4 — Known limits (settled by Claude, 2026-12-17)

- **A window that opens inside an interval** (FU-121) sees only the capital held inside it, so a
  payment earned before it is measured against that. The money stays in the window as income; the
  percentage is over what the window held. A one-day window on a pay date can therefore still read
  a large figure when the capital that earned the payment left before it. Reading the history
  before the window would add a read to a report already close to its time budget (FU-115).
- A record-date fund is judged on its pay date, so a payment after a sell-down before its record
  date reads against the residual, which is correct; one after a sell-down after it does not
  (there is no record date to tell them apart).
- An unclassified record-date fund with a minor sale mid-interval counts part of its payment at the
  sale, earlier than it was paid, by about the share of days held before it.

## Consequences

- **Series values shift slightly for every accruing fund** (money market, bond, CD, unclassified)
  whose shares changed inside a payment's interval: a payment that was one step on its pay date
  becomes several steps, so cumulative, annualized and series values differ from before, by the
  compounding of the pieces and by the capital each was measured against. A fund with no share
  movement between payments is unchanged. A holding whose payment was measured against the wrong
  capital changes a lot, which is the fix. The release says so.
- A payment can show in a period before the one it was paid in, when the capital that earned it was
  held before: the same convention ADR-0127 D2 set for a sale in full.
- Tests: the allocation (unit, at the largest and smallest share counts), each shape at the
  boundary matrix of engineering standards 5.2.1, and a snapshot of Holdings performance over a
  ledger of every shape read before and after (no dollar figure moves; what the rule leaves alone
  is identical to the last bit).

## Alternatives considered

- **Count the payment at the first fall from the share peak.** Rejected: a cliff. A one-share sale
  moves the whole payment to the sale.
- **Scope to accruing funds only, unclassified left as before.** Rejected: it leaves the unclassified
  money market fund, the commonest case, with the defect.
- **A cap on the interval.** Not needed: the split is continuous and record-date funds are out.
- **Chain each slice and combine by value weight.** Rejected: it does not touch the single-account
  case, and replaces the pooled model of ADR-0127 D2.
- **Remember each slice's last valuation base** (ADR-0130's alternative). Not needed: the pooled
  value at the instant a piece lands on is already the capital the segment held.
