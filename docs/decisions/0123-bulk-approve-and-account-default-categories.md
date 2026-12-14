# 0123 — Bulk approve, and an investment account's default dividend and fee categories

* Status: Accepted (extends [0024](0024-register-bulk-selection.md): one more bulk action)
* Date: 2026-12-09
* Related: [0036](0036-originating-vs-target-register-entries.md) (a row another account owns is
  read-only), [0065](0065-transfer-shares-in-kind.md) (the in-kind lock),
  [0023](0023-ui-ux-interaction-conventions.md) (confirm before a select-all)

## Context

Approving a transaction that waits in the review queue was one row at a time, though every other
register action had a bulk form over a selection. And a dividend's income category and a fee's
expense category were chosen by hand on every investment transaction.

## Decision

**D1 — Approve is a bulk action.** `POST /transactions/bulk-approve` takes the ADR-0024
`SelectionRequest` (hand-picked ids, or a select-all over a view) and answers `{ approved: n }`.
It clears the review flag and nothing else, in one write that is all-or-nothing. A row that is
not waiting for review, is hidden, or was merged away is not counted, so a second approve of the
same selection answers 0.

**D2 — The register reloads its window.** The answer carries a count, not rows: the register
refetches the window, as it does after every other bulk action.

**D3 — A select-all asks first.** "Approve N transactions? They leave the review queue." A
hand-picked selection approves at once. Uncategorized rows are approved as they are.

**D4 — The refusals are the other bulk actions'.** A selection with a row the register shows
read-only is refused whole (`selection-includes-read-only`), and so is one naming a row an
in-kind transfer holds (`in-kind-row-locked`). The button is disabled for such a selection with the
reason on hover. A viewer's bar has no Approve button; the server refuses a viewer too.

**D5 — Two defaults on an investment account.** `accounts.default_dividend_category_id` and
`default_fee_category_id` (migration 315), both nullable, set on investment accounts only
(`account-defaults-not-allowed` otherwise). Each must be a category of the ledger
(`account-defaults-invalid`). They are composite foreign keys on `(id, ledger_id)` with
`ON DELETE SET NULL (column)`: deleting a category clears that default and leaves the other and the
account's own `ledger_id` alone. A category merge repoints a default from the source to the
survivor. Existing accounts start with both empty.

**D6 — Account create and edit carry them as an object.** `defaults: { dividendCategoryId,
feeCategoryId }` replaces both on an edit, as `loanTerms` does; an id left null clears it; omitting
the object leaves them. The detail and list read them back, `null` when neither is set. No MCP
tool sets them.

**D7 — They prefill the editor for a new transaction, and only the editor.** Choosing a dividend
action (cash, reinvested, or DIVX) fills an empty Category with the dividend default; the first fee
amount typed fills an empty fee category with the fee default. A category already chosen is never
replaced, an edit of a saved transaction and a reminder's occurrence keep what they hold, and a
default whose category is inactive is not filled in. The server derives nothing from them: a
dividend with no category is still refused.

## Consequences

- One migration, additive; a rehearsal on an existing install is part of the release.
- A default on a deactivated category stays stored and shows in the account editor until changed;
  it is simply not proposed.
- Similar-payee suggestions remain the answer for the other categories: a rule engine on sync
  (the retired FU-031) is not built.
