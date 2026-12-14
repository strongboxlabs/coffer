# 0077 — Tag management surface (Tags v1)

Status: Accepted (amended 2026-10-27 by [ADR-0108](0108-memo-and-tags-per-side.md): per-side assignment, the name-key index, merge repoints saved reports; amended 2026-11-03 by [ADR-0111](0111-structure-is-one-page.md): D7's placement, Tags is the third tab of Structure, not a destination of its own, and `TagsPage` is gone; a tag can be created from that tab, the list counts distinct transactions, and a tag's name opens the lines it is in play for)
Date: 2026-07-15
Relates: [ADR-0009](0009-tags-at-txn-level.md), [ADR-0069](0069-category-management-surface.md), [ADR-0076](0076-register-filter-single-source-of-truth.md)

## Context

Tags existed only in fragments: the Moneydance importer unioned MD's
per-leg + per-txn tags into the `tags` table + `txn_header_tags` junction
(ADR-0009, header-level), the transaction editor could set them via a
free-text chip input, and the register filter accepted one exact tag
name. There was **no way to manage the dictionary** — rename a tag,
recolour it, merge two, delete one, or clear orphans — and no
autocomplete, so a typo minted a near-duplicate tag silently. The `tags`
table already carried an (unused) `color` column.

This is the tag analogue of the category-management surface (ADR-0069):
a per-ledger dictionary that was only reachable inline needs a management
home + a shared, discoverable picker.

## Decisions

### D1 — Scope: dictionary management + shared picker + coloured chips

A per-ledger `/api/ledgers/{id}/tags` REST surface (EF/LINQ repository,
no raw SQL) with: list-with-usage (`GET`), rename/recolour (`PATCH`),
merge (`POST …/{id}/merge`), delete (`DELETE …/{id}`), and cleanup-unused
(`DELETE …/tags/unused`). **Assigning** tags to a transaction is
unchanged — it stays on the transaction `PATCH` (ADR-0009), which already
does case-insensitive create-on-first-use. This ADR is dictionary admin
only. *(Amended 2026-10-27, ADR-0108 D1, D17: assignment is per side. A bank
write carries tags in its `notes` member, an investment write in its `tags`
field, and MCP `set_transaction_tags` names the register they are written
from (`accountId`).)*

*Amended 2026-10-27 (ADR-0108 D12): a merge also repoints saved reports.* A
saved report stores the tag it filters on by id inside its spec, which no
foreign key covers. The merge repoints every member's saved reports that
filter on the source to the target, in its own transaction, through
`saved_reports_repoint_tag`, a narrow `SECURITY DEFINER` function that checks
the caller's owner or editor grant on the ledger itself
([ADR-0083](0083-multi-user-management-invites.md), amendment of this date).
The response counts only the reports the caller can see, their own and the
ledger-shared ones, so it never reveals another member's private report.
The merge locks the source tag first and recomputes every header that
carried it.

*Amended 2026-11-03 (ADR-0111 D5, D6): two more routes, and a second count.*
`POST …/tags` makes a tag from the management tab (trimmed, 64 characters, one
name per ledger ignoring case, an optional `#rrggbb` colour), and
`GET …/tags/{id}/transactions` lists the lines the tag is in play for, across
every account, each read from its own side as its register shows it, through the
reporting query the budget's drill-down already uses *(since 2026-11-25 the budget's
drill-down reads the report's line engine instead,
[ADR-0117](0117-a-figure-opens-its-transactions.md) D3; this list stays on the query)*. The list read carries
`transactionCount` (the distinct transactions the tag is in play on a line of,
which is what that page lists; hidden, merged-away and template rows, and a tag
the line's own tags hide, are left out) beside `usageCount`; the panel and the
combobox show the first, and the second still decides whether a tag is unused.

The UI adds: a shared `TagCombobox` autocomplete (colour swatch + usage +
"Create '<new>'") replacing the free-text inputs in the editor and the
register filter; colour on the register's tag chips; and a Tags
management panel.

### D2 — Delete is allowed even in use (confirmed)

Unlike categories (which block a delete with references, ADR-0069),
deleting a tag is permitted while in use: the `txn_header_tags.tag_id` FK
is `ON DELETE CASCADE`, so the tag is removed from every transaction in
one statement (the transactions themselves are untouched). The UI shows a
confirm naming the usage count ("on N transactions; they'll be
untagged"). A tag is a label, not structure — losing it loses no
transaction data, so the friction of a mandatory merge-first isn't
warranted. *(Amended 2026-10-27, ADR-0108 D6, D12: the delete cascades the
tag's links at both levels (`txn_header_tags`, `txn_leg_tags`) and its stored
roles (`txn_leg_note_tags`). It locks the tag first (`fn_lock_tags`), so no
link is added between reading who carries it and deleting it, and recomputes
every header that carried it in the same transaction: a side whose own set
empties starts showing the other side's (`TagsRepository.DeleteAsync`).)*

### D3 — Rename-to-existing offers a merge

A rename whose new name matches another tag in the ledger
(case-insensitive) is rejected `422 tag-name-exists`; the edit dialog
then offers "Merge '<source>' into '<existing>' instead". A case-only
self-rename (`work` → `Work`) is allowed. Tag names are matched
case-insensitively everywhere (assignment's resolve and this rename
check), so **no writer can mint a case-only duplicate** — the DB unique
index stays `(ledger_id, name)` (case-sensitive) with no migration
needed, because the application layer is the effective guard.
*(Amended 2026-10-27, ADR-0108 D12: the database is now the guard too. "The
same name" is `tag_name_key(name)` (migration 263): lower() of the name with
leading and trailing white space removed, and every name lookup uses it, the
rename check and the Moneydance importer's included. Migration 264 merges the
existing case variants and creates `uq_tags_name_key_per_ledger` on
`(ledger_id, tag_name_key(name))`; the exact-name index
`uq_tags_name_per_ledger` stays. A rename refused by either index answers
`tag-name-exists`.)*

### D4 — Colours: gray default + fixed palette, set-only

A tag with `color = NULL` renders as the theme's default gray. The picker
offers a fixed 10-swatch palette (`src/Web/src/lib/tagPalette.ts`).
Recolour is **set-only in v1** — there's no "clear back to gray" action,
because `PATCH` treats an absent colour as "unchanged" and we didn't add
an absent-vs-null sentinel. The server validates the `#rrggbb` *shape*
(not palette membership, so the palette can evolve) and stores it
lower-cased. Register chips are coloured **client-side**: the resolved
view is unchanged (ADR-0076 keeps one filter definition and no view
churn), so a `TagColorsProvider` joins tag name → colour from the shared
`['tags', ledgerId]` query and a `TagChip` tints each chip.

**Amended 2026-09.** Tags render on investment rows too (ADR-0028's
2026-09 refinement), coloured by the same `TagColorsProvider` / `TagChip`
pair from the same `['tags', ledgerId]` query, so chip colour is not a
bank-register concern only. `InvestmentRegisterPage` wraps its
`MainArea` in the provider exactly as `BankRegisterPage` does; without
it the chips render, and render grey, so one tag would be two colours
depending on which register you were reading.

### D5 — Orphan cleanup is manual

Removing a tag from a transaction leaves the tag row in the dictionary
(it may be used elsewhere; and re-adding it should reuse the same row +
colour). The panel surfaces a "Remove N unused" action that deletes every
zero-usage tag on demand. No automatic/on-write cleanup.

### D6 — Filter stays single-tag

The register tag filter remains a single exact-match dimension, now with
autocomplete (existing tags only — no "create"). Multi-tag (`ANY`/`ALL`)
and an "untagged" filter are deferred (follow-ups).
*(Amended 2026-12-07: the filter takes several tags, OR'd within the
dimension, and an untagged option exists; see
[ADR-0076](0076-register-filter-single-source-of-truth.md) and
[ADR-0121](0121-multi-item-filters-are-checkbox-lists.md).)*

### D7 — Placement: a top-level destination, not a Settings tab

Tags is a top-level per-ledger nav destination (`/ledgers/{id}/tags`,
`TagsPage` → reused `TagsPanel`), sitting beside Categories in the
sidebar. It mirrors Categories, which itself graduated from a Settings tab
to a top-level destination in the ADR-0069 nav swap, and the other
dictionary/destination pages (Securities, Reminders). The panel component
is placement-agnostic, so moving it into Settings later is a one-line
change.

## Consequences

- **No migration.** The `tags` table, `txn_header_tags` junction (with
  the cascade FK), and the `color` column all pre-existed; `TagRow.Color`
  became mutable for the recolour path.
- The Tags dictionary is now the shared `['tags', ledgerId]` query behind
  the editor autocomplete, the filter autocomplete, the chip colours, and
  the management panel — one fetch, one cache, and a mutation there
  repaints all of them.
- **Deferred at the time, since shipped:** bulk-tag from the register
  selection (`bulk-set-tags`, FU-027) and multi-tag / untagged filtering
  (ADR-0076, ADR-0121). Clear-colour-to-gray is still deferred: a
  PATCH with no colour leaves the colour unchanged, and an invalid one is refused.
