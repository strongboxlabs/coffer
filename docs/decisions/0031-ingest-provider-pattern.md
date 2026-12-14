# 0031 — Data ingest provider pattern

* Status: Accepted (direction locked; in §"Open decisions", D1, D2 and D4 are
  resolved in the body, D3 was settled by amendment, D5 is deferred); Phase 4 amended 2026-11-14 and §2, §4
  amended 2026-11-16 by [ADR-0114](0114-benchmarks-and-currency-conversion.md) (an OFX import whose statement currency differs from the
  target account's is refused before the run opens, as is a feed bound to an account in
  another currency; an ingested amount finer than its account's currency is rounded to
  the currency's places, the bank's figure is kept, and the row lands needing review,
  marked as rounded; a CSV layout carries a decimal separator, point or comma, required
  from mapping schema version 2, and the other character groups the whole part in
  thousands or lakh-style, the one grouping rule QIF reads by)
* Date: 2026-05-22
* Related: ADR-0006 (SimpleFIN over Plaid), ADR-0022 (postings model),
  ADR-0025 (transactions as postings list), ADR-0027 (investment
  action catalog), ADR-0028 (investment register surface),
  ADR-0029 (investment transaction editor)

## Context

There is one live ingest source — SimpleFIN — implemented
as a single 774-line `SimpleFinSyncService`
that interleaves HTTP fetch, parse, dedup, needs-review marking,
`sync_runs` lifecycle, and DB writes. The Moneydance JSON importer
exists as a separate CLI in [`src/Importer.Moneydance/`](../../src/Importer.Moneydance/)
with its own bespoke pipeline; that CLI is treated as transitional
(import / export / backup / restore should ultimately be user-bound
API endpoints, not operator-only CLI surfaces).

The roadmap queues three more ingest sources:

- SimpleFIN brokerage feed (extends the existing pull integration
  to investment accounts)
- Investment OFX file import (user-uploads `.ofx` / `.qfx`)
- Investment CSV file import (user-uploads `.csv` with per-institution
  column mappings)

Without an abstraction, each lands as another 500–800 line bespoke
service duplicating dedup keys, needs-review marking, sync_runs
lifecycle, and DB-write coupling. The cost of doing nothing
compounds with every new source.

The domain DB shape is stable (per ADR-0022 / 0025 / 0028): every
ingest source ultimately produces `txn_headers` + `txn_legs` rows
under the same posting rules. So the variability is **upstream of
the DB** — parse + classify + identity — and the downstream
write path is shared.

## Decision

Introduce an ingest provider pattern that splits parse/classify
(per-source) from write/dedup/sync_runs (shared).

### §1. Two provider interfaces — pure translators

Providers translate raw foreign data into typed records ONLY.
They do not write to the DB, do not own dedup, do not manage
`sync_runs`. That logic moves to a single shared orchestrator.

```csharp
namespace Coffer.Api.Ingest;

/// <summary>Pull-based provider — has a long-lived connection
/// (auth credentials, institution metadata) and is polled on a
/// schedule or on user demand. Examples: SimpleFIN, future Plaid.</summary>
public interface IPullProvider
{
    string ProviderKey { get; }                  // e.g. "simplefin"
    Task<PullResult> PullAsync(
        FeedConnection conn,
        CancellationToken cancellationToken);
}

/// <summary>File-based provider — stateless per upload. Accepts a
/// payload stream + parsing context (provider key, account binding,
/// optional per-institution mapping id). Examples: ofx, qfx,
/// csv-generic, csv-brokerage-a.</summary>
public interface IFileProvider
{
    string ProviderKey { get; }                  // e.g. "csv-generic"
    Task<FileResult> ParseAsync(
        Stream payload,
        FileIngestContext context,
        CancellationToken cancellationToken);
}
```

The asymmetry between pull (connection lifecycle) and file
(stateless) is honest — collapsing them into one interface with a
synthetic-connection-per-upload hack would muddy provider code.

### §2. Shared orchestrator owns the write path

```csharp
public sealed class IngestOrchestrator
{
    public Task<IngestRunOutcome> RunPullAsync(
        FeedConnection conn, CancellationToken ct);

    public Task<IngestRunOutcome> RunFileAsync(
        string providerKey, Stream payload, FileIngestContext ctx,
        CancellationToken ct);
}
```

The orchestrator handles:

- Picking the right provider from the registered set (DI-resolved)
- Calling the provider's translator
- Dedup against existing rows by `(ledger_id, origin, external_id)`
  (mig 105). `external_id` is the universal per-provider stable
  identifier — each provider writes its own id there. The OFX-protocol
  columns `(online_match_fi_id, online_match_fitid)` are reserved for
  the MD importer's preserved OFX state and future OFX/QFX direct
  importers; they are NOT a SimpleFIN dedup surface.
- Needs-review flag application per-row
  *(Amended 2026-11-16, [ADR-0114](0114-benchmarks-and-currency-conversion.md) D15: an amount with more places than its
  account's currency allows is rounded to the currency's places, half away from zero,
  before it is written. The bank's figure is kept exactly as sent, in the row's originals
  (`txn_header_originals.amount`, with its rounded-at-import flag, seeded at import;
  [ADR-0100](0100-canonical-holds-current-sidecar-holds-original.md)), and the row lands
  needing review, marked as rounded and showing that figure. This holds on every ingest
  path: SimpleFIN, OFX/QFX, QIF, CSV, the brokerage CSV shim
  ([ADR-0098](0098-brokerage-csv-is-a-shim-to-qif.md)) and a pending row that clears
  (promote-on-clear). The shim hands its cash amounts on exactly, so the one
  rounding is at the ingest write (settled by Claude, 2026-11-16).)*
- `sync_runs` row creation + closing (status, counters, errors)
- Mapping the provider's typed records → `txn_headers` + `txn_legs`
  writes via the existing `TransactionsRepository` and
  `InvestmentTransactionsRepository`

Providers never touch the repositories directly. Provider tests
mock the orchestrator boundary; orchestrator tests use real
repositories against a bootstrapped synthetic ledger (per the
project's API engineering standards — unit tests with mocks,
integration tests against a real per-test ledger, not the real
export).

### §3. SimpleFIN — full retrofit

The existing `SimpleFinSyncService` splits into:

- `SimpleFinPullProvider : IPullProvider` — the HTTP fetch + JSON
  parse + classification (free-text description → action where
  detectable). Roughly 300–400 lines once the orchestration
  scaffolding is gone.
- The orchestrator absorbs everything else.

The wire endpoint signature stays unchanged:
`POST /api/ledgers/{lid}/feed-connections/{cid}/sync` now
calls `IngestOrchestrator.RunPullAsync(conn)` instead of the bespoke
service. No external behavior change.

### §4. CSV — hybrid (metadata-driven + per-institution escape hatch)

CSV is the most format-variant source. We support two tiers:

- **`CsvGenericFileProvider : IFileProvider`** (provider key
  `"csv-generic"`) — driven by a saved `feed_csv_mappings` row
  containing: column-name → field map (date, amount, description,
  fitid?, security?, shares?, price?), date format string, header
  row count, sign convention (debit-positive vs credit-positive),
  amount split rule (single-column signed vs two-column
  debit/credit). The mapping is data, not code; user creates one
  per institution via a column-mapping wizard (queued for the CSV
  slice).
  *(Amended 2026-11-16, [ADR-0114](0114-benchmarks-and-currency-conversion.md) D15: a mapping also carries a decimal
  separator, point or comma, as a key of the layout's YAML, so the mapping schema,
  `CsvMappingValidator` and the MCP mapping tools' descriptions (`validate_csv_mapping`,
  `save_csv_mapping`) name it. The wizard guesses it from the sample only when a layout
  is first made, and shows the guess; a saved layout keeps the separator it was saved
  with and is never guessed again. The key is required in mapping schema version 2:
  `CsvMappingValidator.CurrentVersion` goes to 2, because a document valid before would
  now be rejected. A version-1 document, stored or sent, is still accepted and reads with
  a point, the only reading it ever had, and a layout written without a sample, by hand
  or through the MCP tools, must name the separator (settled by Claude, 2026-11-16).
  Each amount cell is read with the layout's separator. The other character may group
  the whole part, in thousands (a first group of one to three digits, then groups of
  three) or lakh-style (a first group of one or two digits, groups of two, then a last
  group of three, with two grouping characters at least), and the first group never
  starts with a zero: the one grouping rule QIF reads by (ADR-0114 D15). A version-1 layout reads
  lakh-grouped amounts under a point, as it always did.
  A cell that cannot be read with it is reported in the preview's warnings as
  `csv_row_unreadable`, naming the line, and only readable rows are counted. This fixes
  a defect: the provider read every comma as a thousands separator, so a file written
  with decimal commas was read a hundred times too large, with no warning.)*
- **Per-institution custom providers** (e.g.
  `BrokerageCsvProvider : IFileProvider`, provider key
  `"csv-brokerage-a"`) — hand-coded parsing for institutions whose
  format is too irregular for the metadata-driven path (multi-row
  headers, embedded summary rows, mid-file format changes). One
  class per institution, registered alongside the generic provider.

The user picks the provider key at upload time. The orchestrator
dispatches purely on `providerKey` lookup; CSV-generic-vs-per-institution
is no different from OFX-vs-SimpleFIN at the orchestrator layer.

### §5. `feed_connections.provider_key` replaces the SimpleFIN assumption

*(Never built: `feed_connections` keeps its `provider` column, and file
providers dispatch on `providerKey` with no connection row, per D4 below.)*

The current schema implicitly assumes every connection is
SimpleFIN. Add `feed_connections.provider_key TEXT NOT NULL`
(value `'simplefin'` for the existing rows in the migration).
Pull providers use this column to dispatch.

File-based providers do not necessarily need a `feed_connection`
row — see open decision §D4.

## Open decisions (TBD)

These resolve in implementing slices. Marked TBD so this ADR
stays honest about scope (an ADR documents only what's explicitly
agreed; unresolved decisions are surfaced, not papered over).

- **D1. Common typed-record DTO shape.** ~~Three candidates: (a) a
  single neutral `IngestedTxn` with optional investment fields,
  (b) a discriminated union `BankIngestedTxn | InvestmentIngestedTxn`
  matching ADR-0029's action × field matrix, or (c) the existing
  `txn_legs` write shape directly.~~ **Resolved per Phase 3:**
  option (a) — single `IngestedTransaction` record with optional
  nullable investment fields (`Action?`, `SecurityTickerHint?`).
  SimpleFIN's wire format doesn't discriminate bank vs investment
  per row — the same `{id, posted, amount, description, pending}`
  carries both — so forcing a discriminated union upstream would
  invent a distinction the source doesn't make. The investment
  fields are *classifier outputs* (provider-derived, not wire-
  provided); null on bank-shape rows + on rows the classifier
  couldn't read.
- **D2. Investment-action classification ownership.** ~~SimpleFIN
  sends free-text descriptions only (no Buy/Sell/Dividend field). Either
  the provider classifies and tags the action, or the orchestrator
  runs a shared classifier.~~ **Resolved per Phase 3:** the
  provider classifies. Description conventions are provider-
  specific (SimpleFIN's `"YOU BOUGHT ETFA"` vs OFX's `INVTRAN` type
  enum vs CSV's column map), so the regex / lookup table lives
  with the provider. `SimpleFinDescriptionClassifier` covers
  Buy / Sell / Dividend / Reinvest / Transfer; abstains on
  unrecognized descriptions. Orchestrator stays neutral —
  it sees `Action?` on the typed record and dispatches.
- **D3. Moneydance importer fate.** In-scope (becomes a batch
  provider; the CLI thins to a generic dispatcher invoking the
  orchestrator) or out-of-scope (stays transitional until a Phase-6
  user-bound import UI lands). The pattern itself doesn't depend on this; the CLI's
  refactor is independently scoped. *Amended 2026-10-25:* settled outside this ADR.
  The import is an in-app action ([ADR-0071](0071-install-provisioning-ui-import-authed-restore.md)),
  now the only import path; the CLI keeps only the read-only `audit` and
  `reconcile` diagnostics.
- **D4. File-provider connection lifecycle.** Either file uploads
  create a synthetic `feed_connection` row per upload (uniform
  `sync_runs.feed_connection_id` lineage), or `sync_runs` gains a
  nullable connection FK so file ingest skips the connection layer
  entirely. **Resolved in Phase 4:** the nullable-FK option;
  `ledger_operations.feed_connection_id` is nullable and file ingest has no
  connection row.
- **D5. Holdings projection.** SimpleFIN's `/accounts` response
  carries an undocumented `holdings[]` array (verified by external
  consumers; not in the [official protocol page](https://www.simplefin.org/protocol.html)).
  Decide whether `PullResult` exposes `Holdings` as a distinct
  array (provider produces aggregate-by-security records) or
  whether we ignore SimpleFIN's holdings and continue deriving our
  own from imported transactions.

## Phase 3 design — investment classification + per-provider security mapping

Phase 3 extends `SimpleFinPullProvider` to brokerage accounts. The
problem isn't translation (the wire format is identical for bank
+ brokerage on SimpleFIN); it's deciding what to do with cash-flow
rows that happen to land in an investment account. The scope:

### Description classifier

`SimpleFinDescriptionClassifier` runs regex passes on
`SimpleFinTransaction.Description`:

| Pattern | Action |
|---|---|
| `^YOU BOUGHT` | `buy` |
| `^YOU SOLD` / `^SOLD` | `sell` |
| `^DIVIDEND RECEIVED` / `^DIV` | `dividend_cash` |
| `^REINVESTMENT` / `^REINVEST` | `dividend_reinvest` |
| `^TRANSFER` | `transfer` |
| _no match_ | `null` (orchestrator falls back to cash-flow + needs_review) |

Ticker extraction: `\(([A-Z]{1,5})\)` from anywhere in the
description (e.g. `"YOU BOUGHT … (ETFA) (Cash) Cash"` → `ETFA`).
Both `Action` and `SecurityTickerHint` are added to
`IngestedTransaction` as nullable fields; bank-shape providers
leave them null.

### Per-provider security mapping (new table)

`provider_security_mappings` persists the link between a
provider's security identifier (SimpleFIN ticker, future OFX
CUSIP, future CSV ticker) and a `securities.id` in the user's
ledger. Once the user resolves a ticker once (by saving an
investment transaction with that security selected), every
subsequent sync of the same ticker auto-resolves to the same
`security_id` without re-prompting.

```sql
CREATE TABLE provider_security_mappings (
    id                   UUID PRIMARY KEY,
    ledger_id            UUID NOT NULL REFERENCES ledgers(id) ON DELETE CASCADE,
    provider_key         TEXT NOT NULL,           -- 'simplefin', future 'ofx', 'csv-brokerage-a'
    provider_security_id TEXT NOT NULL,           -- 'ETFA' for SimpleFIN, CUSIP for OFX
    security_id          UUID NOT NULL REFERENCES securities(id) ON DELETE RESTRICT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by_user_id   UUID NULL REFERENCES users(id),
    UNIQUE (ledger_id, provider_key, provider_security_id)
);
```

Row-level security: same per-ledger policy as other
ledger-scoped tables (the flattened-RLS pattern from migration
072 — `ledger_id IN (SELECT FROM user_ledger_grants WHERE user_id
= current_app_user_id())`).

### Sync-time write path (orchestrator brokerage branch)

For each ingested row with `Action != null`:

1. If `SecurityTickerHint != null`, look up
   `provider_security_mappings (ledger, 'simplefin', ticker)`.
2. **Mapping found**: insert investment-shape `txn_header` with
   `action` set, `origin='simplefin'`, `needs_review=true`, posting
   legs per ADR-0029 with `security_id` pre-filled, `quantity` /
   `unit_price` left null. User confirms shares + price.
3. **Mapping not found** (or no ticker hint): insert bank-shape
   cash-flow row (existing path) with `needs_review=true`. User
   reviews and picks the security manually via the editor.

For each ingested row with `Action == null`: bank-shape cash-flow
row (unchanged from Phase 2).

> **Superseded (2026-09-22). Step 2 never shipped, and nothing may be
> written against it.** Ingest writes the BANK shape for every row,
> mapped ticker or not, and carries the investment detail in the
> `ingest_*` header columns instead (migration 076 records the
> decision; migrations 113/114/228 are the columns). The reason is an
> invariant, not a preference: `txn_legs.posting_role` is set exactly
> when `txn_headers.action` is. No trigger enforces it (migration 084
> dropped `trg_validate_posting_role`); the repository code that writes
> investment rows upholds it (`InvestmentTransactionsRepository`
> create and patch, `IngestOrchestrator`), so an "investment-shape row with
> `needs_review=true`" cannot be written without also committing to an
> action the wire does not reliably carry. The investment shape
> therefore appears only at Accept, which clears `needs_review` in the
> same transaction.
>
> **Consequence.** `action IS NOT NULL` and `needs_review = true` are
> mutually exclusive on any real row. A merge-candidates query written
> against step 2 — demanding both, plus a holdings security leg —
> returns an empty list for every row a person could actually be
> reviewing, which is the only state it is ever invoked in, and only a
> test fixture's raw `UPDATE txn_headers SET needs_review = TRUE` can
> make it pass. The investment merge-candidates query anchors on what
> an unreviewed row has: the non-category leg
> for the account and date, and `ingest_amount` / `ingest_shares` /
> `ingest_security_id` for the money, the share count and the security
> — the same negative leg test the bank anchor has always used.
>
> `ingest_security_id` is required of a candidate only when it is
> non-NULL, i.e. when the ticker hint resolved through
> `provider_security_mappings`. For a security seen for the first time
> it is NULL, and requiring a match there would return nothing for
> exactly the rows most likely to be under review, so the security is
> disregarded and the amount, account and ±7-day window carry the
> match.
>
> **Anything reading an unreviewed row reads the `ingest_*` columns.**
> A predicate over `action` or a security leg is, by construction, a
> predicate that no unreviewed row can satisfy.

### Editor-time mapping record

The `/investment-transactions` create + PATCH endpoints accept an
optional `provider_security_hint = { providerKey, providerSecurityId }`
field on the request. When present AND `security_id` is set, the
endpoint upserts `provider_security_mappings`. Idempotent —
overwriting an existing mapping is the user explicitly re-linking
that ticker.

### Phase 3 phasing — 4 PRs

- **3a** — migration for `provider_security_mappings` + EF entity
  + repo. No callers yet.
- **3b** — `SimpleFinDescriptionClassifier` + `IngestedTransaction`
  extension + provider hints. Unit tests per regex branch.
- **3c** — orchestrator brokerage branch (mapping lookup,
  investment-shape insert). Integration test against synthetic
  brokerage payload.
- **3d** — editor mapping-record-on-save + brokerage register
  hint chip surfacing the detected action / ticker.

### D5 stays deferred

SimpleFIN's `holdings[]` block is not consumed in Phase 3. The
existing recompute trigger derives `holdings` from `txn_legs`
once the user upgrades each row. A future slice can add a
holdings-reconciliation panel without churning the contract decided
here.

## Consequences

- New namespace `Coffer.Api.Ingest` housing the two provider
  interfaces, the orchestrator, the typed-record DTOs (shape
  resolved per Phase 3 §D1 above), and the per-provider
  implementations as siblings: `SimpleFin/`, `Ofx/`, `Qfx/`,
  `Csv/`.
- New DB migration: add `feed_connections.provider_key` (NOT NULL,
  default `'simplefin'` for existing rows; never built, see §5) + new
  `feed_csv_mappings` table (columns TBD with the CSV slice).
- `SimpleFinSyncService` is deleted (PR \#123); the logic splits
  across `SimpleFinPullProvider` and `IngestOrchestrator`. The
  retrofit is a behavior-zero refactor — the existing sync
  endpoint still produces the same DB state from the same
  SimpleFIN payload.
- OFX, QFX, and CSV slices land as additional `IFileProvider`
  implementations + (for CSV) `feed_csv_mappings` config + (for
  CSV per-institution) a registry entry. Adding a new file-based
  source no longer requires touching the orchestrator.
- A future `IPushProvider` (webhook-based, e.g. for direct feeds
  that notify on new transactions) is a natural third interface
  without disrupting the two existing ones.
- Provider boundary is enforced structurally by interface
  visibility — providers cannot reach `TransactionsRepository`
  because the orchestrator owns the DI scope. Layer independence
  is a structural property, not a code-review convention.

## Implementation phasing

Each slice is an independent PR:

1. **Phase 1** — scaffold `Coffer.Api.Ingest` namespace + the two
   interfaces + an empty orchestrator. No behavior change.
2. **Phase 2** — full SimpleFIN retrofit. Delete
   `SimpleFinSyncService`; introduce `SimpleFinPullProvider` +
   orchestrator dedup / needs-review / sync_runs logic. Behavior
   zero from the user's perspective.
3. **Phase 3** — extend SimpleFIN provider to brokerage accounts
   (the original "SimpleFIN brokerage feed" roadmap item).
   Resolves D1 + D2 (DTO shape via optional investment fields;
   provider-owned regex classifier). Introduces
   `provider_security_mappings` so the user only resolves a ticker
   → security link once. D5 (holdings) stays deferred. See
   §"Phase 3 design" above for the four sub-PRs (3a–3d).
4. **Phase 4** — OFX / QFX file provider. Resolves D4 (file-provider
   connection lifecycle). **Fully shipped across three slices:**
   slice 1 (bank + credit-card statements via `OfxFileProvider`
   wrapping `OfxNet` 1.8.1 + per-ledger
   `POST /ingest/ofx/{preview,import}` endpoints); slice 2
   (investment statements — `INVSTMTMSGSRSV1` action-vocab mapper +
   SECLIST CUSIP→ticker, persisting `IngestActionHint` + the
   provider's ticker hint; `ingest_security_id` resolved at
   read time by the view per ADR-0038);
   slice 3 (SPA upload wizard on both bank and investment
   registers). Multi-account files are previewed in one call; the
   user imports one mapping at a time. Cross-source dedup
   against MD-imported rows whose preserved `(online_match_fi_id,
   online_match_fitid)` matches an incoming OFX row is implemented in
   `IngestOrchestrator` (OFX only).
   *(Amended 2026-11-14, [ADR-0114](0114-benchmarks-and-currency-conversion.md) D13: an OFX import whose statement currency
   differs from the target account's is refused before the run opens
   (`IngestOrchestrator.RunFileAsync`). Binding a SimpleFIN account whose currency
   differs from the Coffer account's is refused the same way. Both refusals were
   settled by Claude.)*
5. **Phase 5** — CSV generic provider + `feed_csv_mappings` schema
   + column-mapping wizard UI.
6. **Phase 6** — per-BROKERAGE CSV providers as needed. Shipped for
   the Fidelity CSV format 2026-09-12; see the amendment below, which
   changes what such a provider is.

Moneydance CLI (D3) reconsidered at the start of phase 4 or later;
not blocking.

---

## Amendment, 2026-09-12: what a Phase 6 provider is

Phase 6 above says "per-institution CSV providers", which reads as though each one
parses a file and emits `IngestedTransaction`s the way the Phase 5 generic provider
does. It does not. A brokerage provider converts its institution's CSV to QIF and
delegates to `QifFileProvider`, so the investment action vocabulary exists once rather
than once per brokerage.

That is a decision in its own right, with its own rejected alternatives, and it lives in
**[ADR-0098 — a brokerage CSV provider is a shim to QIF](0098-brokerage-csv-is-a-shim-to-qif.md)**
rather than here. Phase 5 and the generic mapping document are unaffected: bank CSV has
no shared vocabulary to protect and stays exactly as this ADR describes.
