# 0085 — Reporting values reality: `is_active` never gates a valuation aggregate

* Status: Accepted (amended 2026-11-24: a dated non-zero opening balance is held only from its arrival, by one shared rule that the returns engine, the net-worth history before the end of today, the Overview's comparison with a past day and allocation at a past instant apply, and that current figures, the managed loan split and the register do not; an undated one is still held at every instant)
* Date: 2026-07-25
* Related: ADR-0056 (Overview / net worth), ADR-0063 (`net_worth_history` / `returns` MCP reads), the inactive-account lifecycle (the sole intended use of `is_active`)

## Context

`accounts.is_active` exists for **one** purpose: the inactive-account lifecycle — hide closed accounts from pickers and the sidebar by default (a *presentation* concern). It leaked into reporting: the current net-worth (`OverviewRepository`) and `net_worth_history` (`AccountsReportingRepository`) queries filtered `WHERE is_active`, and `net_worth_history` compounded it by treating the *current* active set as static across the whole window.

Consequences:
- **Historical undercount.** An account open during period T but since closed was dropped from **every** historical point — the as-of feeder was never even asked to value it. Net-worth history understated reality for as long as the account had been closed (it shows as a spurious step at the point the closed account "disappears").
- **Current undercount.** A closed account still holding value was excluded from *current* net worth too.

There is no valid reason to exclude a closed account from a valuation: a report reflects what value existed (then or now); whether an account is currently surfaced in the UI is irrelevant to what it is worth.

## Decision

**Valuation / aggregate reporting never gates on `is_active`.** It is a UI-surfacing flag, not a correctness filter.

- **Current net worth** (`OverviewRepository`) values every real (asset/liability-typed, non-holdings-sibling) account regardless of `is_active`, except accounts whose `counts_in_net_worth` flag is false (since added: [ADR-0118](0118-investment-balance-and-loan-reports.md), migration 308; net worth and its history leave them out, and `is_active` is still never a gate); `GetCurrentBalancesAsync` is called with `activeOnly: false`. A closed-and-zeroed account contributes 0 anyway.
- **`net_worth_history`** values every real, non-category, non-sibling account at each point via the as-of feeder — no `is_active` filter, no static-current-membership assumption. The feeder already values each account by its state at T (nonzero while open, ~0 after liquidation). *(Amended 2026-11-24: at a point before the end of the caller's today, or of the server's UTC today with no caller's date, an account whose dated non-zero opening balance has not arrived holds nothing; from that instant on every account is held. See the amendment below.)*
- **`returns` / TWR and the investment tools** already do this (no `is_active` gate) — unchanged.

**Catalogs may still offer an opt-in `includeInactive`.** A *list* report (e.g. `list_accounts`) whose rows are self-contained (each carries its own balance + `is_active`) may hide closed accounts as a presentation convenience — there is no total to desync. `is_active` is surfaced as an **output field** for the consumer to filter on, never a query gate on an aggregate. `GetCurrentBalancesAsync`'s `activeOnly` parameter is documented as catalog-listing-only.

**Membership is not bounded by `created_at`.** An account "existed at T" cannot be derived from `accounts.created_at` — for an imported ledger that is the *import* timestamp, not the real open date, so a `created_at <= T` bound would wrongly drop every imported account from historical points. Membership is simply "every real account" (less those whose `counts_in_net_worth` flag is false, ADR-0118); the transaction stream (as-of balance / holdings ≤ T) drives the value, which is 0 before the account had any activity. *(Amended 2026-11-24: that holds for an account opened at zero. A non-zero opening balance with a start date is held from its arrival, and one with no start date at every instant; see the amendment below.)*

## Consequences

- Net-worth history and current net worth include closed accounts at their real (as-of) value; the historical understatement is fixed.
- A known, smaller residual (separate): the as-of feeder's `COALESCE(latest.balance_after, opening_balance)` counts a non-zero `opening_balance` at points before the account's first transaction (undated opening balances can't be bounded cleanly). Usually nil (feed/import accounts open at 0). Not addressed here. *(Addressed 2026-11-24 for a dated balance; an undated one is still held at every instant. See the amendment below.)*

## Amendment, 2026-11-24 — an opening balance counts from when it arrives

The as-of cash read (`account_balance_as_of_instants`, and `account_balances_as_of_now` for
a past day's end) answers an instant before an account's first posting with its opening
balance, before its start date (`opened_on`) too, so a non-zero opening balance counted at
every net-worth history point before that posting, and in the overview's net worth on a
past month-end, which migration 259 defines as the history's point there. The SQL functions
are unchanged. The readers listed below that value an account for a report at a past
instant apply one rule on top of them instead, `OpeningBalanceArrival`; a change in the
functions would take the balance out twice in the returns engine, which already
compensated in C#.

**The rule.** A non-zero opening balance with a start date, a funded one, arrives at the
start of that date, 00:00 UTC as the register stores a date, or at the account's (or its holdings
sibling's) first live posting when that is earlier: the running balance starts from the
opening balance whatever the dates, so a posting before the start date already stands on
it. Before it arrives the account holds exactly nothing, never less. A zero opening balance
has nothing to arrive. One with no start date has no day it arrived, so it is still held at
every instant, as before; for it the residual stays.

**Readers that apply it.**
- **The returns engine**, scalar and series (`GET /reports/returns`,
  `GET /reports/returns-series`, MCP `returns` and `returns_series`), at every instant, now
  included. A funded opening balance is a contribution there, dated at its arrival
  (ADR-0063, its 2026-11-21 amendment). The engine applied the rule already; it now reads
  it from the shared helper.
- **Net-worth history** (`GET /reports/net-worth-history`, MCP `net_worth_history`), at
  every point before the end of the caller's today, the last instant the register counts:
  an account whose balance has not arrived is left out of the point and needs no rate
  there. From that instant on every account is held, so the last point stays the
  overview's current figure. With no caller's date, as from MCP, the point at or after
  the end of the server's UTC today holds every account, as `net_worth` does, and earlier
  points apply the rule.
- **The overview's past-day comparison** (`GET /overview?since`): an account whose balance
  had not arrived by the end of that day is left out, so the figure stays the history's
  point for the same day.
- **Allocation at an instant before the caller's now** (MCP `allocation`'s `asOfUtc`,
  `GET /reports/allocation?asOf`): a brokerage whose balance has not arrived holds no cash
  and needs no rate, so the total stays the returns engine's portfolio value at that
  instant.

**Readers that deliberately do not.**
- **Current figures**: the overview's net worth for today, MCP `net_worth`, the sidebar and
  `list_accounts` balances, `account_portfolio`, the balance forecast's day 0, and
  allocation at or after the caller's now. Each counts the register's balance at the
  instant it values (the current balance at now; at a later instant, every row dated up to
  it, scheduled ones included), which stands on the opening balance whatever its start
  date.
- **The managed loan split** (ADR-0078 D3): owed is the register's running balance just
  before the payment, and that balance starts from the opening balance whatever `opened_on`
  says (`balance_walk`, migration 277), so the split counts it before the start date, as
  the register does.
- **The register and the paths that check its running balance**: they are that balance.
- **`holdings_snapshot`, and the market value of an in-kind transfer's shares**: they read
  positions, never cash, so no opening balance is in them.

**The exception at now.** The returns engine applies the rule at now too, because a balance
held without the contribution that brings it in would read as gain. So at now, a brokerage
whose funded opening balance has not arrived (its start date is after today, and no posting
by today brought it in) is in the overview's net worth, the history's point at the end of
today and allocation's cash, and not in the returns end value; allocation at a later
instant before the arrival differs from returns the same way. It is the one exception to
allocation's reconciliation with returns (ADR-0063, item 5), and to the returns end value
being the overview's investments value for the same date.
