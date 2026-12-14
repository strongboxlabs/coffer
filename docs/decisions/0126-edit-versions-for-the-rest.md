# 0126 — Edit versions for accounts, categories, securities, reminders, tags and budget targets

* Status: Accepted (the rest of FU-100; the rule is [0125](0125-transaction-edit-versions.md)'s)
* Date: 2026-12-11
* Related: [0125](0125-transaction-edit-versions.md) (the transaction version this extends),
  [0112](0112-one-write-lock-per-ledger.md) (the ledger write lock),
  [0032](0032-triggers-as-last-resort.md) (no trigger: the API checks and bumps),
  [0099](0099-budget-as-guideposts-and-hand-rolled-charts.md) (a budget target and its category tree)

## Context

ADR-0125 gave a transaction an edit version and left accounts, categories, securities, reminders,
tags and budget targets last-write-wins: two tabs editing one of them each saved a full copy of what
they loaded, and the later save silently discarded the earlier one. Several of their writers took
no ledger write lock at all, so the tree rules of FU-108 (a category cycle, a name clash, a budget
target on both a node and its descendant) were checked before the write and could be broken by a
concurrent one.

## Decision

**D1 — One column per table, one rule.** Migration 317 adds `version bigint NOT NULL DEFAULT 1` to
`accounts` (a category is an account row, so one column serves both), `securities`,
`recurring_transactions` (the reminder series row), `tags` and `budget_targets`. The rule is
ADR-0125's: every user write takes the per-ledger write lock first (`BeginLedgerWriteAsync` is the
first statement of its transaction), checks the version it was sent after the lock, writes, and adds
one, in one transaction. A stale version is refused with nothing written. The column is a plain column,
not an EF concurrency token, and nothing is a trigger.

**D2 — Bumped by every write that changes what an editor loads.** Decision (b): a write that changes a
field an editor loads and can send back bumps, whoever makes it. A person's write, and a background
write such as a reminder's auto-post or a fire, which advances the series cursor the reminder editor
shows. A write that changes nothing the editor shows does not: the import-provider memory and a
security's quote-currency stamp. The feed's last-sync stamp is shown by the feed panel's sync-from
editor (it pre-fills the date from it and sends the date back), so a feed sync that moves it bumps the
account, set-based under the sync's lock. A merge, a tag delete or a repair that rewrites a reminder's
template (its legs, tags or notes) bumps the reminder's series too, once per series per operation,
through the shared header bump (`TransactionBackgroundBumps`): the reminder editor holds the series'
version and never the template header's, so without it a stale save would rebuild the template on the
merged-away entity. A no-op bumps nothing: a fire that leaves the series cursor where it was does not.
The two price writes named in D10 are a deliberate exception to the rule, pending the owner's decision. A create starts at 1 and
takes the lock but checks nothing. A merge checks the row acted on (the folded row) and also bumps the
survivor; a delete checks the row it deletes. Each background writer is classified in the catalog with
its reason (D6).

**D3 — Budget cells.** A budget target's version is per `(category, month)` row. A cell with no row has
no version, which a client reads as 0, "must not exist": a first set sends 0, and when another write
has created the cell since, the set is refused as stale. A concurrent first set that loses to the
unique key reports the same conflict. A delete checks the cell it deletes. A bulk fill (`POST
/budget/targets/fill`) sends `versions`, a map keyed `<categoryId>:<yyyy-MM>`; it must name every cell
the fill writes that already has a row and no cell the fill does not write (`422 bulk-version-required`,
with `missingKeys`, `missingCount` and `unexpectedKeys`; a key not of that form is `422
budget-targets-version-invalid`); a stale cell refuses the whole fill (`409 bulk-version-conflict`,
`staleKeys`, `staleCount`) and nothing is written.

**D4 — Transport.** A JSON `version` on the PATCH, PUT and POST bodies that act on a row; on a merge, the
folded row's `version` alone (the survivor is not checked, only bumped); `If-Match: "<n>"` (quoted, bare or weak) on DELETE routes; `versions` on the budget fill; and an optional
`versions` array on the MCP tools, parallel to the ids the tool names, as for transactions. The HTTP
routes require the version: absent is `422 <entity>-version-required`, malformed is `422
<entity>-version-invalid`. Only the MCP tools take it optionally: a call without it is unconditional and
still bumps, so it cannot hide its write from a client that checks.

**D5 — The refusal.** `409` `application/problem+json`, code `<entity>-version-conflict`, with `entity`,
`entityId`, `currentVersion` (0 for a budget cell with no row) and `current`: the entity as its editor
loads it (null when the row is gone). `entity` and the front of every code is one of `accounts`,
`categories`, `securities`, `reminders`, `tags`, `budget-targets`, so a category's refusal is
`categories-version-conflict` although it is an `accounts` row. A budget cell's refusal also carries
`month`. Each entity registers an `IEntityConflictReader` that produces `current`; the catalog fails an
entity with a versioned route and no reader. Over MCP the refusal is an error result beginning with the
code. The transaction codes and shapes are unchanged.

**D6 — Gated, with the list of what is not yet.** Two catalogs fail closed, as ADR-0125's do.
`EntityVersionWriterCatalogTests` scans `src/Api` for every member that writes one of the tables and
holds each classification to the source: **versioned** (it locks, checks after the lock, bumps),
**created** (it locks, checks nothing), **background-bump** (it bumps, never checks), **delegated** (a
core whose entry methods are versioned), or a system write with its reason (it neither checks nor bumps).
`EntityVersionRouteCatalogTests` scans the endpoint table and the MCP write tools for every route and
tool that writes one of them, classifies each as versioned (with the transport it claims, checked on the
body type or handler, and sent a request with no version, which must answer the 422 above) or exempt
with a reason. Anything not yet classified is listed in `tests/Api.Tests/Unit/Db/EntityVersionPending.txt`,
which both tests print on every run. It is empty now, and `EntityVersionPending.MustBeEmpty` makes any
entry a failure, so a new writer is classified in the catalog or the build fails.

**D7 — FU-108.** Every user write to a category or a budget target takes the ledger lock first and
re-reads and re-checks the tree after it: the reparent's cycle walk, the name clash count, the
descendant check of a budget target, the merge's checks.

**D8 — Snapshot restore.** As for headers (ADR-0125 D6), a restore re-inserts each row at the version it
was captured with. Each of the five tables is raised by the highest version the ledger's rows in that
table held before the restore (read before the delete, written in the restore's own transaction), so
every restored row ends above every version the table held before, and a tab opened before the restore
cannot match a restored row for content it never read. A row deleted before the restore and brought back
by it has no live version to measure, so for it the floor is the table's highest live version. A table
with no live row before the restore has no floor: its rows keep the versions they were captured with.

**D9 — Removed.** `PATCH /accounts/{id}/trade-commission` is removed: the SPA never called it, and the flag
it set has no editor. `AccountsRepository.SetIsTradeCommissionAsync` stays, as a system write, because the
Demo's seeding sets the flag through it and the guard's trade-commission writer is still a guarded writer.

## Accounts and categories

One table holds both, so a category row answers with the `categories` code and every other row with the
`accounts` code, whichever route reached it. The read DTOs (`AccountSummary`, `AccountDetail`,
`CategoryNode`, and `FeedConnectionAccountDto.BoundLedgerAccountVersion` for the feed panel) carry
`version`; the request bodies of PATCH `/accounts/{id}`, `/active`, `/feed-mapping`, `/sync-from-date` and
of PATCH `/categories/{id}/parent` and POST `/categories/{id}/merge` carry it; DELETE
`/accounts/{id}/feed-mapping` and DELETE `/categories/{id}` read it from `If-Match`. A refusal's `current`
is the entity's detail (an account) or tree node (a category).

* **Versioned** (lock, check, one bump): the account update, the active toggle, bind and unbind of a feed
  mapping, the sync-from-date, a category reparent, merge and delete, and the tools `rename_category`,
  `reparent_category`, `merge_category`, `delete_category`, `set_account_taxstatus` and
  `set_account_counts_in_net_worth`. A tool takes `versions` optionally; none means unconditional, and it
  still bumps.
* **Created**: an account or category create takes the lock first and starts at 1. The payment-reminder
  route is exempt: it creates a reminder and changes no field the account editor loads (the managed
  reminder is read-only there).
* **A merge checks the folded row only**, and bumps the rows it changes: the folded row, the survivor, each
  child it reparents, each account whose default dividend or fee category named the folded row, and each
  budget target it sums into or moves. A delete bumps the accounts whose defaults it clears. These are
  fields an editor loads and sends back, so they bump whoever writes them.
* **Not bumped**: the import-provider memory (no editor shows it). The feed's last-sync stamp is bumped (D2). A category
  rename or reparent does not check or bump a transaction header; a category merge, which moves every
  transaction's leg onto the survivor, bumps each such header once (ADR-0125 D6, amended: a tag merge or
  delete and a security merge do the same), and each reminder series whose template header it moved is bumped with it (D2, D11).

## Tags

`TagDto` carries `version`; PATCH `/tags/{id}` and POST `/tags/{id}/merge` carry it in the body (a merge
names the folded tag's), DELETE `/tags/{id}` in `If-Match`; the tools `rename_tag`, `merge_tags` and
`delete_tag` take it optionally. A merge bumps the survivor. A delete checks the version; the tag is gone, so
what it bumps is each transaction that carried it. A create starts at 1. The unused-tag
cleanup deletes only tags nothing references, re-checking the use under the lock, so there is no editor
session to be stale against: it is a system write. The tag dictionary only adds tags on an annotation, and
never changes an existing one.

## FU-108 for the category tree

A reparent, delete, merge and a create under a parent take the ledger lock before they read anything. The
reparent's cycle walk and budget-target clash count, the merge's descendant check and target plan, and the
delete's emptiness test all run after it, so two of them take turns and the second reads what the first
committed. A preview takes no lock.

## Securities, reminders and budget targets

**D10 — Securities.** The security's version covers its descriptive fields, its classification and its
components. `PATCH` and `PUT components` check and bump; the editor sends the PATCH then the PUT, and the
PATCH answers with the new version in the `ETag` header (the status codes are unchanged). A price write
(add, change, delete, delete many) changes what the security editor shows, so it checks and bumps the
SECURITY's version: a price route sends it in the body (`version`) or, on DELETE, in `If-Match`. A merge
checks both the source and the target and bumps both (the source is also deactivated). Background writers:
the currency confirmation writes a stamp no editor loads, so it does not bump; the re-import upsert changes
loaded fields, so it bumps. Two writers change price rows the price dialog does load and send back, and are
a deliberate exception to rule (b), kept for now and pending the owner's decision (not settled): the quote
orchestrator's fetched prices, and the trade-derived price rewrite of ADR-0084 (every trade save, a re-seed
after a merge or a currency edit, the trade-price repair). Neither bumps the security. What is not covered:
an open price dialog is not refused after one of these writes, so it can save over a price a trade or a
fetch has just written. What is covered: both writes are rank-gated and never replace a manual row, every
other price write (add, change, delete, delete many) checks and bumps, and the dialog's own save of such a
row makes it manual-owned. Why they do not bump today: the trade-derived write runs inside saves that may
not hold the ledger lock, and a security row lock taken after the price row's would deadlock with a price
write of the security editor, which takes them the other way round. Whether to accept that limit or take
the cost of bumping on these paths is the open question. Create takes the ledger lock and
checks nothing. Over MCP the `versions` array is optional; `merge_securities` takes `[source, target]`.

**D11 — Reminders.** The version is the series row's. Edit (bank and investment), the active flag, skip,
un-skip and both fires check and bump, because each changes a field an editor loads (the recurrence, the
cursor `NextDueDate`, the flag). Auto-post (the job and the on-import post) moves the cursor, so it bumps
and never checks when the cursor moves: an editor open across an auto-post then gets a 409 instead of
overwriting the new cursor. A fire that leaves the cursor where it was (an earlier occurrence still open
holds it) changes nothing the editor shows and bumps nothing. A merge, a tag delete or a repair that
rewrites the template bumps the series too (D2), because the editor never checks the template header.
Skip and un-skip now take the ledger lock first, then the occurrence slot lock, the order every fire uses.
The three create entries take the lock and check nothing. Un-skip sends the version in `If-Match`.

**D12 — Budget targets.** The version is the cell's (category and month); a cell with no row is version 0,
so a first set sends 0. `PUT` sends it in the body, `DELETE` in `If-Match`, and a fill sends a `versions`
map keyed `<categoryId>:<yyyy-MM>` for every cell it writes that already has a row, as D3 says (a cell with no
row may be left out; a copy of another month names the cells of the destination month). A missing key for a
cell with a row, or a key for a cell the fill does not write, is 422 `bulk-version-required`; any stale cell is 409
`bulk-version-conflict` and nothing is written. The read returns each cell's version. A cell deleted and
set again restarts at 1 (no tombstone): a tab holding version 1 from before the delete could match the new
cell. A category merge that moves or folds budget targets must bump the cells it changes (rule b).

## Consequences

* A client that sends the version it read gets a conflict instead of a lost update; an MCP call that sends
  none behaves as before and still bumps.
* The editors need the conflict experience of ADR-0125, per entity (the web half).
* A budget fill and a category merge are refused whole when any cell or the folded row is stale.
