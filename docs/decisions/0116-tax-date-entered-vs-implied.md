# 0116 — The tax date stores what was entered; the implied tax date is derived

* Status: Accepted (supersedes migration 189's representation of `txn_headers.transacted_at`;
  amends [0023](0023-ui-ux-interaction-conventions.md): Duplicate leaves the tax date
  blank on both registers; [0025](0025-transaction-as-postings-list.md): the tax date on the bank and
  investment writes; [0028](0028-investment-register-surface.md): the date cell shows any
  entered tax date; [0049](0049-reminders-spa.md): the bank fire carries a tax date and a
  series carries none; [0100](0100-canonical-holds-current-sidecar-holds-original.md): only
  `posted_at` refuses an explicit null); amended 2026-11-25 with
  [0104](0104-reports-are-a-place-you-go.md) D5 and [0117](0117-a-figure-opens-its-transactions.md)
  D9: the implied tax date has its first readers, through `ImpliedTaxDate`
* Date: 2026-11-24
* Related: [0022](0022-txn-headers-and-legs.md) (the header, whose `transacted_at` was
  nullable as first designed), [0029](0029-investment-transaction-editor.md) (the investment PATCH),
  FU-018 (the readers that use the implied tax date; closed 2026-11-25 by
  [0104](0104-reports-are-a-place-you-go.md) D5 and [0117](0117-a-figure-opens-its-transactions.md))

## Context

Migration 189 made `txn_headers.transacted_at` NOT NULL. Two forms meant "no distinct tax
date": NULL on rows Coffer created, and a copy of the posted date on most Moneydance rows,
because Moneydance writes `td` on every transaction, usually equal to `dt`. The migration kept the second
form and filled every NULL with `posted_at`, so the stored value meant "the tax date, or the
posted date standing in for one".

That representation cannot tell a tax date someone entered from one nobody entered when the
two fall on the posted day. The register's sub-label and both editors' seeds therefore
treated a same-day value as noise and hid it. A tax date typed on the posted day was saved,
then the register showed nothing and the editor opened blank, as if it had been lost.

The stand-in also went stale. When the posted date moved (a date edit, a merge adopting the
other side's date, a reminder start-date edit), the stand-in kept the old posted day and the
register showed a `tax` line that nobody entered.

Migration 189 chose its direction for fidelity: clearing same-day values would have added an
entry to the Moneydance fidelity inventory. That loss is not real. The raw `td` stays in
`provider_raw_payload` on every imported row, and the inventory now records the rule
([moneydance-import-fidelity.md](../moneydance-import-fidelity.md) §15).

Nothing on the server uses the tax date as a value. Reports, returns, sorting, FIFO and the
connected-app tools all read the posted date, and no tool takes or returns a tax date. The
only readers are the register sub-label and the editors.

## Decision

### D1 — Store what was entered; derive what is implied (decided by the owner, 2026-11-24)

- **`txn_headers.transacted_at` holds only what was entered.** NULL means not entered. An
  entered value is kept as entered, including one on the posted day, and the register and the
  editors show it.
- **The implied tax date is `COALESCE(transacted_at, posted_at)`, on the UTC calendar day.**
  It is derived and never written back. Any logic that needs a tax date uses this rule.
- **No helper is written for it yet.** It has no reader today. The helper is added with its
  first reader, the tax-year grouping or the CSV export of FU-018, so no dead code ships now.
  The rule is stated here, in the schema doc and in the column's comment.
- **The register row carries the raw stored value** (`transactedAt`, null when not entered).
  The SPA shows `tax <date>` whenever it is non-null. It computes no implied date.

### D2 — A Moneydance tax date on the posted day counts as not entered (decided by the owner, 2026-11-24)

The importer stores NULL when `td` falls on the same UTC day as `dt`, and `td` otherwise. The
raw `td` stays in `provider_raw_payload`. Moneydance writes `td` on every transaction, usually
equal to `dt`, so a same-day `td` says nothing the posted date does not.

### D3 — "Same day" means the same UTC calendar day, everywhere (settled by Claude, 2026-11-24)

This applies to the migration, the importer, the feeds and the editors. It matches
`HeaderDates.UtcDay` and the register's comparison. A rule on the ledger's local day would let
a row's tax date flip at midnight depending on who reads it. The migration spells out
`AT TIME ZONE 'UTC'`, so it does not depend on the session time zone. A feed timestamp on
another UTC day than its posted date is kept as entered, even where both fall on one local day.

### D4 — Feeds follow the Moneydance rule (settled by Claude, 2026-11-24)

SimpleFIN and OFX kept a tax date that differed from the posted date by any instant. Both now
store NULL when it falls on the posted UTC day. The rule is applied once, where ingested rows
are written (`IngestOrchestrator`, both its pull and file paths), not in each provider.
Otherwise a newly synced row and an upgraded row of the same shape would disagree.

### D5 — CSV import sends no tax date (defect, fixed here)

The generic CSV provider sent the posted date as the tax date. Under D1 every CSV row would
show a `tax` line. A CSV layout has no tax-date column, so the provider sends none.

### D6 — An OFX investment settlement date is not a tax date (defect, fixed here; the remedy settled by Claude, 2026-11-24)

The OFX investment parser stored the settlement date (`DTSETTLE`) as the tax date. For a trade
the trade date is the tax event, so a late-December trade settling in January would land in
the wrong tax year. New imports store NULL and keep `DTSETTLE` in the raw payload. Migration
305 clears existing OFX investment rows whose tax date is still the one the import wrote. How
often this occurs is not established: no test data carries `DTSETTLE`.

### D7 — Clearing a tax date (settled by Claude, 2026-11-24)

- **Bank PATCH decides by presence** (ADR-0100). An omitted `transactedAt` leaves the value
  alone. An explicit `null`, refused before with `transaction-date-null`, clears it. Clearing a
  stored value captures the originals first, as any first edit does. Clearing a NULL value is a
  no-op and captures nothing. A null `postedAt` is still refused with `transaction-date-null`,
  and the message names only that field.
- **A date sent on the stored UTC day keeps the stored timestamp**, as before (`HeaderDates`).
  Against a stored NULL, any date sent is an entry and is stored as sent.
- **Bank create:** a null or omitted `transactedAt` is not entered and is stored as NULL. Any
  value is stored as sent.
- **Investment create and PATCH:** a null or omitted `transactedAt` is stored as NULL. The
  investment PATCH replaces the whole record (ADR-0025, ADR-0029), so an omitted tax date means
  not entered, like its other fields. A client must carry an entered value on every save, as
  before, when omitting it reset the value to the posted date.

### D8 — Editors show any entered value, and a blank field sends null (settled by Claude, 2026-11-24)

The same-day filter goes from all three places: the register sub-label, the bank editor's seed
and the investment editor's seed. The two seeds share one helper. All four writers send null
for a blank field instead of the posted date: bank create and save, investment create and
save. That covers stored drafts and investment Post or skip too.

The seeds and the writers ship together. A writer that sends null while a seed still blanks a
same-day value would clear a real entry on a save that never touched the field. A test pins
that an entered same-day value survives an untouched save in both editors.

### D9 — An entered tax date stays put when the posted date moves (settled by Claude, 2026-11-24)

A date edit, a merge that adopts the other side's date and a reminder start-date edit leave an
entered tax date unchanged. A tax date that was not entered follows the posted date through
the implied rule. This also removes the stale `tax` line a merge used to leave.

### D10 — A merge's survivor keeps its own tax date (settled by Claude, 2026-11-24)

The merged-away row's tax date is not adopted, as before. Adopting a feed's date onto a user's
row would record a value nobody entered there.

### D11 — A reminder series carries no tax date (defect, fixed here; the remedy settled by Claude, 2026-11-24)

The bank and investment series editors showed a Tax date field that no template write saved.
The field is removed from both series editors. Templates store NULL, and the Moneydance
reminder's `txn.td` is not imported. An occurrence gets its tax date when it is posted (D12).
One the auto-post job posts has none.

### D12 — Bank Post or skip keeps a typed tax date (defect, fixed here)

The bank occurrence dialog showed a Tax date field, but `FireBankReminderRequest` had no field
for it, so the value was dropped. The request gains an optional `transactedAt`, with the bank
create's meaning. The investment fire embeds the investment create body and already kept it.

### D13 — An in-kind convert carries the sell's entered tax date (settled by Claude, 2026-11-24)

Converting a sell and buy pair into a share transfer dropped both tax dates. The transfer takes
the sell's entered value, if it has one.

### D14 — No consistency-check entry (settled by Claude, 2026-11-24)

An entered same-day value is now legitimate, so no rule over stored data can tell an old
stand-in from a real entry. Migration 305 is the only repair. Regression tests on the importer
and on ingest keep new same-day values from Moneydance or a feed stored as NULL.

### D15 — Browser tabs left open across the upgrade: accept and document (decided by the owner, 2026-11-24)

A tab still running the old page sends the posted date for a blank tax date. Saving from it
turns "not entered" into "entered on the posted day". The result is visible in the register and
can be cleared by hand. The upgrade note tells users to reload open tabs. No version check is
built.

### D16 — Stand-ins left behind by a moved posted date are cleared (decided by the owner, 2026-11-24)

Before a merge moves a posted date, it saves the row's original posted and tax dates to
`txn_header_originals`. Migration 305 clears a header's tax date when all three hold:

- it is on the same UTC day as the saved tax date;
- the saved tax date and the saved posted date were on the same UTC day;
- the posted date is now on another UTC day than the saved one.

The old representation could not tell a same-day date someone typed before the merge from a
stand-in either, so this loses nothing beyond what clearing same-day dates already loses.

### D17 — Duplicate dates the copy today and leaves the tax date blank, in both registers (decided by the owner, 2026-11-24)

The bank register already did this. The investment register kept the source's posted and tax
dates, and now matches the bank register. Create reminder keeps its own start-date handling and
carries no tax date (D11).

## Migration 305

Forward-only. Migration 189 is history and is not edited.

1. `ALTER COLUMN transacted_at DROP NOT NULL` on `txn_headers`.
2. Every header whose tax date is on the same UTC day as its posted date gets NULL.
3. Every reminder template gets NULL (D11).
4. Stand-ins left by a moved posted date get NULL (D16). This step reads the originals before
   step 6 clears theirs.
5. OFX investment rows whose tax date is still the settlement date the import wrote get NULL
   (D6). "Still" means no originals row, or originals whose tax date is on the same UTC day
   (D3): an investment save once stored the editor's date at midnight UTC instead of keeping
   the stored timestamp, so an untouched save can differ from the captured settlement
   instant in its time of day only.
6. Every `txn_header_originals` row whose tax date is on the same UTC day as its own posted
   date gets NULL, so a feed original reads the same way as the header. So does the
   originals row of every OFX investment row (step 5's predicate on its header), whatever
   the day: its tax date can only be the settlement date, which new imports no longer store
   there either (D6; settled by Claude, 2026-11-24).
7. The column comment is replaced: the tax date as entered, NULL means not entered, and the
   implied tax date is `COALESCE(transacted_at, posted_at)` on the UTC day.

It is deterministic: no clock and no session time zone. It gives the same rows on an upgrade
and on an older full backup migrated forward at restore, and a second run changes nothing. The
upgrade test checks every header and originals row and fails closed. The UTC day of the implied
tax date is unchanged, except on D6, D16 and reminder-template (D11) rows, where it moves to
the posted day by design.
Only `transacted_at` changes. A mutation run against a broken predicate proves the test can
fail.

It rewrites nearly every Moneydance-imported header, and those rows are wide. Its timing is
drilled at production scale on a clone (`clone-dev-db.sh`) before release.

## Consequences

**Positive**

- A tax date entered on the posted day is kept and shown.
- A tax date nobody entered follows the posted date. No stale `tax` line is left when it moves.
- Every writer has one rule: store what was entered, NULL otherwise. Moneydance, the feeds and
  the editors agree on what "same day" means.
- FU-018's readers get one named rule, the implied tax date, and the stored value says whether
  anyone entered it.

**Negative**

- **A same-day tax date typed before this release is cleared** by migration 305. It cannot be
  told apart from a stand-in, so the user re-enters it once. The upgrade note says so.
- A tab left open across the upgrade can store the posted date as an entered tax date until it
  is reloaded (D15).
- Snapshots taken before migration 305 cannot be restored after it, as with any schema change.
  Full backups migrate forward on restore.
- An investment PATCH that omits `transactedAt` still drops an entered tax date. Only the stored
  result changes: NULL instead of the posted date.
- **An OFX investment row whose tax date was edited before migration 230 is cleared as well.**
  Edits from before 230 captured no originals, and the raw payload holds no settlement date to
  compare against. Without one of those, step 5 cannot tell an edited value from the
  settlement date the import wrote. Keeping every row that has no originals would instead leave
  the settlement date as the tax date on every OFX investment row that was never edited. That is
  the defect D6 fixes, so the rare edited row is cleared and re-entered once. The upgrade note
  says so (settled by Claude, 2026-11-24).

## Amendment, 2026-11-25 — the first readers ([ADR-0104](0104-reports-are-a-place-you-go.md) D5, [ADR-0117](0117-a-figure-opens-its-transactions.md) D9)

D1 kept the helper back until the implied tax date had a reader. It has three, and the helper
is `ImpliedTaxDate` (`src/Api/Db/ImpliedTaxDate.cs`), with the rule in one place:

- **`ImpliedTaxDate.Of`**, the rule as an expression over `resolved_transactions` that a query
  composes: `transacted_at` when entered, else `posted_at`. The reports' tax-date basis
  (ADR-0104 D5) counts each posting on it: the range it falls in, the period it is grouped
  under and the day its exchange rate is read for. The Transactions report, the drill-down and
  MCP's `list_transactions` window, date and sort their lines on it under the same basis. It is
  an instant, compared and grouped as `posted_at` is; the session time zone is UTC, so a period
  key is the UTC day's, and a range bound at midnight UTC compares the day, as D3 asks.
- **`ImpliedTaxDate.Day`**, the UTC day of a row already read: what each report line and each
  MCP `list_transactions` line return as `taxDate`, the tax date used, beside `transactedAt`, the
  tax date entered or null, and what the Transactions CSV writes as "Tax date (used)" beside
  "Tax date (entered)" (ADR-0117 D9). Lines of `GET /budget/transactions` and of a tag's
  transactions carry the same two fields.

The Context's "Nothing on the server uses the tax date as a value" and "no tool takes or
returns a tax date" no longer hold: MCP's `transaction_summary` and `list_transactions` take
`dateBasis`, and `list_transactions` returns both dates ([ADR-0063](0063-mcp-server.md),
amended the same day). The register and the editors still read the stored value and compute no
implied date (D1).
