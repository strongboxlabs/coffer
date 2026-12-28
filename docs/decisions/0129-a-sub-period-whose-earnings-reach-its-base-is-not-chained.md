# 0129 — A sub-period whose earnings reach its base is not chained

* Status: Accepted (amends [0063](0063-mcp-server.md) v2: the chain skips a second kind of
  sub-period; applies to [0127](0127-holdings-performance-report.md) D2 and to the Returns
  report, [0114](0114-benchmarks-and-currency-conversion.md) D3)
* Date: 2026-12-15
* Related: [0118](0118-investment-balance-and-loan-reports.md) D10 (the time-weighted figures),
  [0114](0114-benchmarks-and-currency-conversion.md) D9 (a missing rate)

## Context

The time-weighted chain multiplies each sub-period's growth, its end value before the flow over
its base. Growth is a ratio, so it is only a return while the base is the capital that earned
it. A position sold down to a residual, then credited with income or charged fees larger than
the residual, has a base that is a remainder: the same few dollars of income read as +150% of
it, and the chain multiplies that into the cumulative return while the money that moved is
that income alone. The dollar figures (gain, income, net bought, end value) are right; only
the compounded percentage and the annualized rate are wrong, and so is every chart line and
benchmark comparison built on the chain.

The chain already skips a sub-period with no base (ADR-0063 v2). It did not skip one whose base
was too small to be the thing that earned the period's income.

## Decision

### D1 — The rule (decided by the owner, 2026-12-15)

- **A sub-period is not chained when its earnings are at least its base.** Earnings are the
  income less fees posted in the sub-period (either sign); the base is the value the sub-period
  starts from, as before. A sub-period that is not chained is skipped as a stretch with no base
  is: its growth factor is 1, its days are not covered days, a reading inside or at the end of
  it is "no invested base", and a benchmark pauses across it. The next sub-period starts from
  the value where it ended.
- **Exactly one times the base.** At that point the base stops being the capital at risk. There
  is no tuned size: a residual of any magnitude is judged the same, and a rule that fails open
  below a threshold is avoided.
- **Only earnings count, not gross activity.** A purchase or sale is valued at the same-day
  price on both sides of the ratio and moves nothing, so a sale of the whole position, or a
  purchase that doubles it, carries a flow as large as its base and is chained. Condition on
  flows and the last sub-period of every sold-out holding would be dropped.
- **Carried on the boundary.** `ReturnsCalculator.Boundary` takes an optional `Earnings` (the
  income less fees of the sub-period it ends; 0 when the caller has none), so one rule in
  `TwrChain.Build` and `ReadAt` covers every report.

### D2 — Holdings performance (settled by Claude, 2026-12-15)

Every income or fee event is already a boundary there, so a sub-period holds one instant's
events: `HoldingBoundaries.Build` sets `Earnings` to the instant's net income. A reinvested
distribution (income and a purchase on one day) is an earning of the income, which is the
amount that would otherwise read as return on the residual.

### D3 — Returns (decided by the owner, 2026-12-15)

A Returns sub-period runs from one external flow to the next, so it can hold years of income,
and its total says nothing about whether one payment overwhelmed its base: an account left
alone for years pays out more than it opened with. So:

- The earnings are the brokerages' `income` and `fee` posting-role legs (the ones the flow
  classification leaves inside the return), one row per leg, each converted at its own date's
  rate like a flow. A missing rate leaves the chain unbuilt (ADR-0114 D9).
- A sub-period whose earnings, summed without sign, reach its base is the only one in which one
  payment can reach the value it was paid on. Those sub-periods, and only those, are also cut
  at each earnings instant (a boundary with no flow, which changes no return) and valued there
  in a second valuation read, so the rule judges one payment against the value just before it,
  as Holdings performance does. A report with no such period reads once, as before.
- The scalar report (`ReturnsAsync`), the series and the series summary use the same instants.
  A benchmark in another currency converts at them as it does at a flow.

### D4 — What it does not do (settled by Claude, 2026-12-15)

- It does not change any dollar figure: gain, income, contributions and end value are as they
  were.
- It does not remove a step that has no earnings in it. A sale priced off the valuation price
  moves the ratio on a residual base the same way, and the rule does not see it.
- A position that grows by more than the inverse of its yield between two events, and then
  pays one distribution at least as large as the value it started from, is skipped for that
  sub-period. A residual that is the whole of a long-held position is not distinguishable from
  one by its base alone.
- The Returns cost estimate counts flow instants only, so it is a lower bound: which
  sub-periods are suspect is known only once they are valued, and the extra instants are not
  in it. Its documentation says so.
- A skipped stretch carries the existing reason `no_invested_base` (settled by Claude,
  2026-12-15): it is the same state to a reader, a stretch with no return to show, and a new
  reason would change the API contract, the saved reports' sentences and the MCP schema for no
  new behaviour. The web sentences read "no invested balance" and "nothing was held"; the MCP
  tool description names the residual case. A reason of its own is open if the wording proves
  to mislead.

## Consequences

- A holding or account sold down to a residual and then credited or charged reads the return it
  earned while it was held in size, and a gap over the residual stretch.
- Cumulative and annualized figures can change for ledgers with such a stretch; nothing else
  does. There is no migration and no stored figure: every report reads the chain on demand.
- Tests: the chain's rule and readings, the holdings boundaries at three magnitudes, and each
  report path (Holdings performance, the Returns scalar and series) at the boundary matrix of
  engineering standards 5.2.1, plus an account whose total income exceeds its opening deposit
  and still keeps its return.

## Alternatives considered

- **A size threshold on the base** (a small fraction of the period's flows or the prior peak).
  Rejected: a tuned number that fails open just above it.
- **Activity at least the base** (flows and income). Rejected: drops every full sale and every
  doubling purchase.
- **The rule on a Returns sub-period's summed earnings.** Rejected: blanks a legitimate return
  for an account whose total income over a long stretch exceeds what it opened with.
- **Guard Holdings performance only.** Rejected: the Returns report reaches the same pattern for
  an account emptied out of its scope and then credited.
