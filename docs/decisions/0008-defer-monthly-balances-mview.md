# 0008 — Defer `monthly_account_balances` materialized view to Phase 8

* Status: Accepted
* Date: 2026-05-08

## Context

[architecture.md](../architecture.md) §6.5 sketches a materialized view that pre-aggregates per-account closing balances by month, so a 10-year net-worth chart hits 120 rows per account regardless of underlying transaction count.

The draft SQL provided in the architecture sketch does not compile in PostgreSQL. It mixes an aggregate with a window function inside the aggregate's `FILTER` clause:

```sql
MAX(balance_after) FILTER (
    WHERE posted_at = MAX(posted_at) OVER
        (PARTITION BY account_id, date_trunc('month', posted_at))
)
```

PostgreSQL rejects this — aggregates cannot take window-function results as arguments at the same query level. The fix is straightforward (a CTE that first marks the latest row per (account, month) using a window function, then aggregates against that flagged set), but the materialized view is not on the Phase 1 hot path. It's a Phase 8 (reports) artifact.

## Decision

- Phase 1 ships the schema, indexes, view, and trigger from the architecture doc, **excluding** the broken `monthly_account_balances` materialized view.
- The view was to be reintroduced in Phase 8 with a corrected definition (CTE-based) and accompanying refresh strategy. *(Since replaced: it was never built. Net-worth history aggregates live, and the measurement in `tests/Api.Tests/Integration/Stress/NetWorthHistoryCostTests.cs` decided against building it. See the amendment below.)*
- This decision is recorded so the deferral is intentional and revisitable.

## Consequences

**Positive**
- Phase 1 ships clean SQL that runs as written.
- The materialized-view design is revisited at the time it actually gets exercised, giving us a chance to look at refresh cadence, concurrency, and incremental-refresh trade-offs in context. *(Phase 8 reports shipped without it; see the amendment below.)*

**Negative**
- Net-worth-history reports aggregate live (they still do; see the amendment below). At single-user scale, live aggregation in Postgres is fast enough that this is not a real cost.

## Alternatives considered

- **Fix the SQL inline now and ship the materialized view in Phase 1.** Not wrong, but the view exists to serve a feature (net-worth charts) that doesn't exist yet. Pre-building it is a hack-shaped commitment to a refresh strategy we haven't designed. Rejected per the no-hacks charter.
- **Keep the broken SQL in the doc as a known TODO.** Misleading; the doc is the source of truth and shouldn't ship broken examples. Rejected. The doc has been updated to point at this ADR.

## Amendment, 2026-08-29 — measured, and not needed

Net-worth charts now exist, capped at 600 points, and the view was never built. The cap is not evidence it is needed. `Stress/NetWorthHistoryCostTests`, on the `Default` stress ledger (50k transactions, about 24 years of horizon, 200 securities), measured:

| series | points | wall | per point |
|---|---|---|---|
| monthly, full horizon | 289 | 1.2 s | 4.1 ms |
| yearly, full horizon | 25 | 0.2 s | 8.8 ms |

The full monthly series a chart asks for costs about a second, and the 600-point ceiling implies roughly 2.5 s at the very worst. A materialized view would add a refresh path, a staleness question, an RLS problem (a materialized view cannot carry RLS and is populated by its owner, so exposing it to `coffer_app` needs a wrapping `security_invoker` view) and a new drift surface owing a consistency projection, to speed up something that is not slow. **Do not build it.** The per-point figures run the wrong way (the yearly series costs more per point because fixed setup dominates over 25 points), so any future argument from cost per point must use total wall time.

The Net worth report now also offers a Day period (ADR-0118), but only on a range of 3 months or less (92 points at most, `DAY_PERIOD_MAX_DAYS`), under a third of the monthly series measured above. A Day series has not been measured itself. **Reopen if** the figures above change by an order of magnitude, or the 600-point cap is raised.
