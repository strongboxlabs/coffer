# 0066 — Account tax status

* Status: Accepted — shipped v0.7.0 (mig 149); amended 2026-11-28 by
  [ADR-0118](0118-investment-balance-and-loan-reports.md) (realized gains are split by tax
  treatment, and no tax status is "Not set", never taxable)
* Date: 2026-06-26
* Related: ADR-0063/0064 (MCP reporting + FIFO, which need it), ADR-0002/0017
  (account model)

## Context

`account_type` ('investment', 'bank', …) can't distinguish a **taxable
brokerage** from a **401k/IRA** — both are `investment`. So realized gains,
dividends, and tax reporting can't be treated correctly (a 401k's realized gains
aren't 1099-B-reportable). The tax treatment of an account is orthogonal to its
type.

## Decision

Add **`accounts.tax_status`** — a nullable enum, `taxable | tax_deferred |
tax_free | other` (null = unknown). Orthogonal to `account_type`.

- Set in the account editor; the MD importer seeds a best-guess from the source
  account type, then Coffer owns it (ADR-0050 import-once).
- Consumers: MCP `list_accounts` + `net_worth` expose it; `realized_gains`
  distinguishes taxable (1099-B-relevant) from tax-deferred; dividend/interest
  tax treatment later. *(Amended 2026-11-28,
  [ADR-0118](0118-investment-balance-and-loan-reports.md) D8: `realized_gains` read no
  tax status until then (defect, fixed there). Each sale now counts under the tax
  treatment of the brokerage it was sold in, mapped from the holdings sibling the gain is
  recorded on; the Capital gains report groups and filters by it, and MCP
  `realized_gains` takes a `taxTreatments` filter and names each row's treatments. An
  account with no tax status is "Not set" (`NotSet`), a treatment of its own, never
  counted as taxable.)*
- Composes with the security-level `tax_character` (ADR-0067): *where* a security
  is held vs the security's *own* tax nature (e.g. a muni fund's tax-exemption is
  wasted in a tax-deferred account).

## Consequences

A small, additive attribute (column + editor + importer seed + reporting use); no
engine change. Enables tax-aware reporting that `account_type` alone can't.
