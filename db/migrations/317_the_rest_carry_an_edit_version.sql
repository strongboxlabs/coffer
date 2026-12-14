-- Migration 317: accounts, securities, reminder series, tags and budget targets carry an
-- edit version (FU-100 rest, ADR-0126; the rule is ADR-0125's).
--
-- Each table's version counts the writes a person or an API client makes to the row, plus
-- any background write that changes a field an editor loads and can send back. It starts at 1
-- and the API adds 1 in the same save as each such write, inside the ledger write lock. A
-- client that read version N and writes back with N is refused when the row has moved on, so
-- one tab cannot silently overwrite another's edit. A write that changes nothing an editor
-- shows (the feed's last-sync stamp) does not bump. The columns are checked and bumped by the
-- API only; nothing here is a trigger and none is an EF concurrency token.
--
-- accounts holds the categories too (a category is an account row), so one column serves
-- both. budget_targets carries one version per (category, month) row; a cell with no row has
-- no version, and a client reads that as 0, "must not exist".
--
-- No view or function lists these tables' columns explicitly (snapshot capture is
-- to_jsonb(row) and restore is jsonb_populate_recordset over the table, whole rows), so
-- nothing else changes here. A snapshot captured before this migration is refused by the
-- schema-version check, so a payload with no version key never reaches the restore.

ALTER TABLE accounts
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
ALTER TABLE securities
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
ALTER TABLE recurring_transactions
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
ALTER TABLE tags
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;
ALTER TABLE budget_targets
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;

COMMENT ON COLUMN accounts.version IS
    'The account''s (or category''s) edit version (ADR-0126): 1 when created, plus 1 for each '
    'write the API makes to a field an editor loads (checked against the version the client '
    'read, in the ledger write lock, and bumped in the same save). The feed''s last-sync stamp '
    'does not bump it.';
COMMENT ON COLUMN securities.version IS
    'The security''s edit version (ADR-0126): same rule as accounts.version.';
COMMENT ON COLUMN recurring_transactions.version IS
    'The reminder series'' edit version (ADR-0126): same rule as accounts.version; a fire, a '
    'skip and an auto-post change what the editor loads and bump it.';
COMMENT ON COLUMN tags.version IS
    'The tag''s edit version (ADR-0126): same rule as accounts.version.';
COMMENT ON COLUMN budget_targets.version IS
    'The edit version of one (category, month) budget cell (ADR-0126): 1 when created, plus 1 '
    'per write. A cell with no row has no version; the client reads it as 0, "must not exist".';
