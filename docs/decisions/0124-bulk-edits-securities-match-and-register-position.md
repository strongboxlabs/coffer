# 0124 — Bulk edits, a securities match in the OFX import, and the register's position

* Status: Accepted (extends [0024](0024-register-bulk-selection.md): five more bulk actions;
  extends [0038](0038-ingest-security-id-resolved-via-view.md): mappings recorded before an import);
  amended 2026-12-28: the position indicator is the readout alone, with no gutter marker (D6)
* Date: 2026-12-10
* Related: [0036](0036-originating-vs-target-register-entries.md) (a row another account owns is
  read-only), [0065](0065-transfer-shares-in-kind.md) (the in-kind lock),
  [0123](0123-bulk-approve-and-account-default-categories.md) (bulk approve)

## Context

The register's bulk bar could set a reconciliation status, delete, unhide, move and approve, but not
change what a transaction says. An OFX import asked for each new security's mapping one row at a time,
inside the editor. And a register sorted by a column other than date had a scrollbar whose thumb
only reflected the rows loaded, so it resized as pages loaded and evicted.

## Decision

**D1 — Five bulk edits.** `POST /transactions/bulk-set-payee`, `-memo`, `-date`, `-tags` and
`-category` take the ADR-0024 `SelectionRequest` and the value, and answer
`{ changed, unchanged, excluded, excludedBy }`. Each row is written by the same path the register's
editor uses, so balance guards, the in-kind lock, the merged-away refusal and the re-plan of later
transfers all apply. The batch is one write under one ledger lock, all-or-nothing.

**D2 — Rows that cannot take the edit.** Category is banking only: a split, a transfer and an
investment row have no single category to set. Payee and date are bank-shape only. Memo and tags are
written on the side of the register the request names, and a row that register shows read-only
cannot take them. A hand-picked selection holding any such row is refused whole (`bulk-edit-refused`,
naming the first rows and why, and listing all in `rows`); a select-all leaves them out and reports
how many, by reason. A blank payee or memo clears it, and an empty tag list clears the tags. A date
is never cleared.

**D3 — One Edit menu.** The bar gains an `Edit ▾` menu holding Payee, Memo, Date, Category and Tags;
each opens a small dialog, and a select-all confirms first. Category is not offered on an investment
register or a category's own register. The menu is absent in read-only mode.

**D4 — Securities are matched before an OFX import.** The preview lists, for each account block, the
securities its rows reference: the hint as import resolves it (so the key cannot differ), the name,
CUSIP, type, how many rows use it, and the ledger security an existing mapping already resolves it
to. The import takes an optional `securityMappings` list, validated whole and applied before
anything is parsed or written; a security from another ledger or an unknown one refuses the request
with nothing written. A skipped security keeps today's per-row resolution. QIF and CSV are unchanged.

**D5 — Suggestions are exact.** The dialog pre-selects an existing security only on an exact CUSIP
match, else an exact ticker match (case-insensitive). When more than one security matches the CUSIP,
nothing is suggested. The user confirms or changes every choice before importing.

**D6 — The register reports its position on a non-date sort.** A register page carries
`firstEntryRank` (how many entries come strictly before its first, under the active filter and sort)
and `totalEntries`, counted in entries, read in the same snapshot as the page. A date-sorted page
skips the count (both 0): the date order has its own month rail, and that is the hottest read. A
non-date sort shows a "first to last of total" readout. It is an indicator, not a seek; the native
scrollbar is kept, and `aria-rowcount` stays -1. *(Amended 2026-12-28: the gutter marker that
also drew the window's span is removed. It sat beside the native scrollbar and read as a second
scrollbar whose thumb disagreed with the first; the readout carries the same position as text.)*

## Consequences

* Every new bulk edit is in the fail-closed catalogs (balance guard, route guard, later transfers,
  in-kind lock, merged-away).
* The position count is a second grouped scan over the filtered scope, so a non-date-sorted page
  fetch costs about twice the database time it did. It is measured in the on-demand Stress lane
  (`RegisterPositionCostTests`), not asserted in the suite.
* A bulk edit writes row by row inside one lock, through the single-row path, and re-derives the
  stored balances once per account for the whole batch, so its time grows in proportion to the
  selection. Measured on a synthetic ledger (`BulkEditCostTests`, on demand): a select-all of 1000
  rows takes about 10 s for a payee, 7 s for a memo, 2 s for tags, 17 s for a date and 49 s for a
  category; 4000 rows take about 4x that. The lock is held for the whole call.
* A file that fails to parse after its mappings were applied leaves those mappings; they are
  idempotent and are what the user chose.
