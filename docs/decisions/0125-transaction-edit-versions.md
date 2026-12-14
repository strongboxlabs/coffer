# 0125 — Transaction edit versions

* Status: Accepted (first slice of the version check FU-100 asks for: transactions only)
* Date: 2026-12-11
* Related: [0024](0024-register-bulk-selection.md) (the selection a bulk write takes),
  [0065](0065-transfer-shares-in-kind.md) (the in-kind convert),
  [0068](0068-mcp-write-surface.md) (the MCP write tools),
  [0119](0119-the-balance-guard-and-the-in-kind-convert.md) (the ledger write lock and the catalogs that hold its writers)

## Context

Every transaction write was last-write-wins: two tabs, two devices or two people editing one
transaction each saved a full copy of what they loaded, and the later save silently discarded the
earlier one. Neither was told.

## Decision

**D1 — One version per header.** `txn_headers.version` (`bigint NOT NULL DEFAULT 1`, migration 316)
counts the user-visible writes to a transaction. A header with its legs, tags and reconciliation
overlay is one aggregate, so a split has one version, shared by all its rows. The column reaches
every register row through the `resolved_transactions` view chain: `RegisterRowDto.Version`, on bank
and investment rows alike, in register pages, in save responses and in `GET /transactions/{id}/legs`.
It is a plain column, not an EF concurrency token: the check is made by the repository under the
ledger write lock, so a system write, which names none, never trips it (the HTTP routes require one, D3).

**D2 — Bumped once per user write, inside the lock.** The repository's entry methods (bank and
investment patch, approve, merge, delete, recategorize, split recategorize, set tags, the in-kind
convert, bulk approve, unhide, delete, move and the five bulk edits) check the version, then add one to
every header they write, in the save that writes it, however many fields changed. A merge bumps both
rows. The shared cores take an `EditStamp` or `BatchStamp` and do what it says; the default stamp is a
system write, so a caller that passes none neither checks nor bumps.

**D3 — The HTTP routes require the version; the MCP tools do not.** The HTTP API is the editors' own
surface, and they always hold the row they edit, so concurrency handling either exists or it does not:
a route that names no version is refused with `422` `transaction-version-required` before anything is
read or written (a malformed one is `422` `transaction-version-invalid`). On an explicit bulk selection
the map must cover every header id and name no other: otherwise `422` `bulk-version-required`, with
`missingHeaderIds` (the first fifty), `missingCount` and `unexpectedHeaderIds`. A version different from
the stored one is refused and nothing is written. The check runs after the lock is taken, so it sees what
the write will see. The one deliberate exception is the MCP tools: an external agent writes without a
loaded row and has no version to send, so its `versions` array is optional. A call without it is
unconditional and still bumps, so it cannot hide its write from a client that checks. Merge candidates
carry the survivor's `version`, which is what the merge's `fromVersion` is checked against.

**D4 — Transport.** A JSON `version` on the bank and investment patch bodies; on a merge, `version`
(the row at the route, which is folded) and `fromVersion` (the survivor); `If-Match: "<n>"` (quoted,
bare or weak; absent or `*` is `422 transaction-version-required`; anything else is
`422 transaction-version-invalid`) on delete and approve, bank and investment;
`selection.headerVersions`, a map of header id to version, on an explicit selection of the bulk routes
(select-all and the reconciliation routes are exempt); and an optional `versions` array on the MCP tools
`set_transaction_category`, `set_split_posting_category`, `set_transaction_tags` and
`convert_in_kind_transfer`, parallel to the ids the tool names (for the convert, the sale first, then
the buys). A length mismatch is refused.

**D5 — The refusal.** `409` `application/problem+json`, code `transaction-version-conflict`, with
`headerId`, `currentVersion` and `currentEntries` (the entries the editor reloads from, in the shape of a
save response; empty when the row is gone). A bulk write refuses the whole batch if any named version is
stale: code `bulk-version-conflict`, `staleCount` and `staleHeaderIds` (the first fifty), nothing written.
A bulk edit that loops over single-row paths checks every named version once, up front, under the lock,
then runs the rows without versions. Over MCP the refusal is an error result beginning with the code. A
delete of a row that is already gone keeps its not-in-ledger answer.

**D6 — Background writers: bump when they change what an editor loads, never check.** The rule
(amended): every write that changes a field a transaction editor loads and can send back (payee, memo,
tax date, check number, posted date, amounts and legs, category, shares and lots, the pending, approved
and needs-review flags, tags) raises the header's version, whether a person made it or a background
writer did. A background writer checks nothing, since it has no copy to compare; it bumps once per header
per operation, in the same save and under the same ledger write lock, and only when it actually changed
something, so a run that finds nothing to do bumps nothing. A field no editor shows or sends back does not
bump. Outcome per writer:

* Bumps: ingest on rows that already exist (a promotion on clear, which clears the pending flag and takes
  the bank's figure; the payee and memo backfill of a pre-split row; the review hold a promotion puts on a
  row or on the winner of a merge it was folded into; an ingest hint that arrives on a row that lacked it,
  which the editor pre-fills from); the re-plan of later transfers (each transfer it plans again, whichever
  writer asked, a repair included); the category-amounts repair (each header whose category lines it
  mirrors); the stored-notes repair (each header whose stored memo and tags had drifted); and the
  merges and edits of shared entities that rewrite a transaction's rows (a tag merge or delete for each
  header carrying the tag, a category merge for each header with a leg on it, a security merge for each
  header with a leg on it, other than the transfers its own re-plan already bumped), through
  `TransactionBackgroundBumps`. The stamp is `EditStamp.Background` where a shared core writes the row
  (the re-plan), a direct bump on the tracked header where the writer holds it (ingest), and the
  set-based helper where it rewrites rows without the tracker (repairs and merges).
* Exempt, with the reason held in `TransactionVersionLockSiteCatalogTests`: the raw payload an ingest
  stores (an archive no editor loads) and the originals it restates; reconciliation status toggles, single
  and bulk, and the repair of reconciliation marks on lines no register reconciles (the registers show the
  mark, but neither editor's save carries it, so a stale copy cannot be sent back); the holdings-currency
  repair (an account's currency only; the transfers it re-plans are bumped by the re-plan); the stored
  posting-count, trade-price and reminder-schedule repairs; the tag clean-up of unused tags (no header
  carries them); an import's undo (it deletes its rows, which leave no version to go stale, and answers a
  save of a gone row as not in the ledger); snapshot restore (the floor below); the Moneydance importer and
  demo seeding (they create rows, which start at version 1).

A select-all is exempt from the check too: its rows are resolved from
a predicate at apply time, so there is no list a client could have read versions for. A version is never
reused for other content within a ledger. Undoing an in-kind conversion (the delete of its transfer, a
user write) bumps the originals it brings back, since they were hidden at the version they held. A
snapshot restore re-inserts each header at the version it was captured with, which a tab opened before the
capture may still hold for content the restore has put back; so the restore raises every restored header's
version by the highest version the ledger held before it (read before the delete, written in the restore's
own transaction, ahead of the digest comparison, which sums balances and does not read the version), and
every restored version exceeds every version the ledger issued before the restore for the headers it still
held. A header that was deleted before the restore and is brought back by it has no live version to
measure, so for it the floor is the ledger's highest live version, not its own last one.

**D7 — Gated.** `TransactionVersionCatalogTests` lists every route and tool that names a transaction by id
as versioned (with the transport it claims, which the test checks on the handler or body type) or exempt
with a reason, and every request type that carries a selection likewise. It also sends each versioned
HTTP route a request with no version and asserts the `422` code above, and names the MCP tools as the
only entries whose version is optional, with the reason in D3.
`TransactionVersionLockSiteCatalogTests` classifies every site that takes the ledger write lock as
versioned (it must check and bump), background-bump (it must bump and not check) or system (it must do
neither, and names the reason), so a new writer fails until it is placed. A test per path asserts the refusal, the body and that nothing changed.

## Consequences

* A client that sends the version it read gets a conflict instead of a lost update; one that sends none
  behaves as before.
* An editor open on a row a background writer then changes (a feed that clears a pending row, a
  re-plan, a repair, a merge of a tag or category) meets the conflict dialog when it saves, and
  reloads the row, where it used to overwrite the change silently.
* The editors, which now hold the version, need a conflict experience (reload and reapply). That is the
  web half of this slice.
* Accounts, categories, reminders, budget lines, tags and securities follow in
  [0126](0126-edit-versions-for-the-rest.md), which also raises their versions on a snapshot restore
  as D6 does for headers.
