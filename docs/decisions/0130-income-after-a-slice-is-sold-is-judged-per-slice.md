# 0130 — Income after a slice is sold in full is judged per slice

* Status: Accepted (amends [0127](0127-holdings-performance-report.md) D2: the rule for money
  paid after a sale in full reads the slice that was paid, not the pooled holding). Amended by
  [0131](0131-payments-to-an-accruing-holding-are-spread-by-share-days.md): that rule now holds for
  record-date funds only; an accruing security's payment is spread by share-days
* Date: 2026-12-17
* Related: [0129](0129-a-sub-period-whose-earnings-reach-its-base-is-not-chained.md) (the
  residual rule, which this does not replace)

## Context

ADR-0127 D2 counts income or a fee that lands after a position was sold in full, with nothing
held, at the sale, so the percentage and the money describe the same stretch. A security held
in several selected accounts is one holding, its slices (a security in one account) pooled.
"Nothing held" was read off the pooled quantity.

So when one account's slice is sold in full and another account still holds the security, the
pool is never empty. Income paid to the emptied slice counted on its pay date, as a distribution
out of the pool, against a base that is the other account's value plus the payment. A money
market fund held at about a hundred dollars in one account, and bought and sold in full at a
hundred thousand in another, then paid ten dollars of interest, read about +10% for that
sub-period instead of about 0.01%, and the chain multiplied it into the cumulative figure for
good. The dollar figures (gain, income, net bought, end value) were right.

## Decision

### D1 — The slice paid is the one judged (decided by the owner, 2026-12-17)

An income or fee leg names a brokerage, and a brokerage has one holdings slice. The leg is
counted at the instant that slice was last sold in full, when the slice holds nothing at the pay
date and held before; otherwise on its pay date. The walk is the one it always was, over the
slice's own quantities instead of the pool's. A payment whose brokerage has no holdings slice is
judged on the pool, as before.

### D2 — The base needs nothing new (settled by Claude, 2026-12-17)

No last-valuation base is remembered per slice. The payment counts at the slice's sale instant,
where the chain's base is the pool's value before the sale (the sold slice included), as it is
for a single account. The ten dollars above reads against about a hundred thousand and a hundred.

### D3 — What does not change (settled by Claude, 2026-12-17)

- Quantity, value, flows, the roster, `SoldOn` and the row order stay pooled: a row is a
  holding.
- A slice that still holds a share when it is paid, or never held the security, counts on its
  pay date.
- No dollar figure changes. Only the compounded percentage and annualized rate of a holding
  whose slice was emptied and then paid change. There is no migration and no stored figure.

## Consequences

- A holding with an emptied slice and income or fees after it reads the return it earned while
  that slice was held. Cumulative and annualized figures can change for ledgers with that shape.
- Tests: the reported shape; the boundary matrix of engineering standards 5.2.1; a fee; a slice
  still held; a slice that never held.

## Alternatives considered

- **Chain each slice and combine by value weight.** Not chosen: it replaces the pooled model of
  ADR-0127 D2 and changes every pooled figure. It would not reach the single-account case
  (ADR-0131 does, and follows shares moving in kind between accounts of the selection).
- **Remember each slice's last valuation base.** Not needed (D2).
