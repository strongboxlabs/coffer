-- Migration 316: a transaction carries an edit version (FU-100, ADR-0125).
--
-- txn_headers.version counts the user-visible writes to a header: it starts at 1 and the
-- API adds 1 in the same save as each write a person or an API client makes (an edit, an
-- approval, a recategorise, a tag change, a merge, a convert), inside the ledger write
-- lock. A client that read version N and writes back with N is refused when the row has
-- moved on, so one tab cannot silently overwrite another's edit. System writers (a
-- reconciliation toggle, an ingest, a re-plan, a consistency repair, an import, a restore)
-- do not bump it. The column is checked and bumped by the API only; nothing here is a
-- trigger and the column is not an EF concurrency token.
--
-- The views over txn_headers are dropped, each after the views that read it, and made
-- again with the column appended (migration 301's bodies, one column added to
-- live_txn_headers and resolved_transactions).

DROP VIEW IF EXISTS resolved_transactions;
DROP VIEW IF EXISTS balance_walk_headers;
DROP VIEW IF EXISTS live_txn_headers;
DROP VIEW IF EXISTS template_txn_headers;

ALTER TABLE txn_headers
    ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;

COMMENT ON COLUMN txn_headers.version IS
    'The header''s edit version (ADR-0125): 1 when created, plus 1 for each user-visible '
    'write the API makes to it (checked against the version the client read, in the ledger '
    'write lock, and bumped in the same save). System writers leave it alone. Read only for '
    'the optimistic check and the register''s Version.';

CREATE VIEW live_txn_headers AS
 SELECT id,
    ledger_id,
    origin,
    external_id,
    payee,
    posted_at,
    transacted_at,
    check_number,
    is_pending,
    is_hidden,
    is_merged_into,
    import_source,
    created_at,
    online_match_fitid,
    online_match_fi_id,
    needs_review,
    action,
    ingest_action_hint,
    provider_raw_payload,
    seq,
    provider_key,
    is_merge_winner,
    ingest_shares,
    ingest_unit_price,
    ingest_fee,
    ingest_security_ticker_hint,
    is_recurring_template,
    recurring_transaction_id,
    occurrence_date,
    ingest_amount,
    review_cleared_amount,
    review_cleared_by_match,
    version
   FROM txn_headers
  WHERE NOT is_recurring_template;

CREATE VIEW template_txn_headers AS
 SELECT id,
    ledger_id,
    origin,
    external_id,
    payee,
    posted_at,
    transacted_at,
    check_number,
    is_pending,
    is_hidden,
    is_merged_into,
    import_source,
    created_at,
    online_match_fitid,
    online_match_fi_id,
    needs_review,
    action,
    ingest_action_hint,
    provider_raw_payload,
    seq,
    provider_key,
    is_merge_winner,
    ingest_shares,
    ingest_unit_price,
    ingest_fee,
    ingest_security_ticker_hint,
    is_recurring_template,
    recurring_transaction_id,
    occurrence_date
   FROM txn_headers
  WHERE is_recurring_template;

-- Migration 277's body and comment, unchanged.
CREATE VIEW balance_walk_headers AS
 SELECT h.id,
        h.ledger_id,
        h.posted_at,
        h.seq
   FROM live_txn_headers h
  WHERE h.is_merged_into IS NULL
    AND COALESCE(h.is_hidden, FALSE) = FALSE;

COMMENT ON VIEW balance_walk_headers IS
    'The headers the balance walk counts (mig 277): not a recurring template '
    '(live_txn_headers), not hidden, not merged into another. balance_walk reads its '
    'headers from it, and fn_recompute_balances_for_account its seed, so the two cannot '
    'disagree about which headers carry a running balance.';

-- Migration 301's body, one column appended: header_version.
CREATE VIEW resolved_transactions WITH (security_invoker = true) AS
 SELECT l.id,
    l.account_id,
    h.payee AS payee,
    l.amount AS amount,
    h.posted_at AS posted_at,
    h.transacted_at AS transacted_at,
    COALESCE(lr.status, 'uncleared'::text) AS status,
    COALESCE(h.is_hidden, false) AS is_hidden,
    orig.header_id IS NOT NULL AS has_overrides,
    thab.balance_after,
    h.origin,
    h.is_pending,
    h.is_merged_into,
    h.action AS investment_action,
    h.external_id,
    l.created_at,
    h.check_number AS check_number,
    other.id AS counterparty_id,
        CASE
            WHEN l.header_total_postings > 1 THEN h.id
            ELSE NULL::uuid
        END AS txn_group_id,
    l.posting_index AS leg_index,
    other.account_id AS counterparty_account_id,
    account_path(other.account_id) AS counterparty_account_name,
    ca.account_type AS counterparty_account_type,
    h.id AS header_id,
    lr.cleared_at,
    lr.cleared_by_user_id,
    h.online_match_fitid,
    h.online_match_fi_id,
    h.needs_review,
    COALESCE(l.security_id, other.security_id) AS security_id,
    s.ticker AS security_ticker,
    s.name AS security_name,
    COALESCE(l.quantity, other.quantity) AS quantity,
    COALESCE(l.unit_price, other.unit_price) AS unit_price,
    l.posting_role,
    h.ingest_action_hint,
    psm.security_id AS ingest_security_id,
    h.ingest_shares,
    h.ingest_unit_price,
    h.ingest_fee,
    h.ingest_security_ticker_hint,
    h.provider_raw_payload,
    h.seq AS header_seq,
    thab.net_amount AS header_account_net_amount,
    h.provider_key,
    h.is_merge_winner,
    h.import_source,
    l.account_postings_on_header,
    l.header_total_postings,
    COALESCE(h.action,
        CASE
            WHEN this_account.account_type <> 'category'::text AND ca.account_type IS NOT NULL AND ca.account_type <> 'category'::text THEN 'Xfr'::text
            ELSE NULL::text
        END) AS derived_action,
    this_account.account_type,
    h.ingest_amount,
    l.notes_kind,
    l.notes_is_read_only,
    l.notes_groups_by_header,
    l.notes_memo,
    l.notes_memo_inherited,
    l.notes_inherited_memo,
    l.notes_inherit_from_account_id,
    l.notes_tags_inherited,
    l.notes_header_memo,
    l.notes_header_in_play,
    other.notes_kind AS counterparty_notes_kind,
    other.notes_is_read_only AS counterparty_notes_is_read_only,
    other.notes_groups_by_header AS counterparty_notes_groups_by_header,
    other.notes_memo AS counterparty_notes_memo,
    other.notes_memo_inherited AS counterparty_notes_memo_inherited,
    other.notes_inherited_memo AS counterparty_notes_inherited_memo,
    other.notes_inherit_from_account_id AS counterparty_notes_inherit_from_account_id,
    other.notes_tags_inherited AS counterparty_notes_tags_inherited,
    other.notes_header_memo AS counterparty_notes_header_memo,
    other.notes_header_in_play AS counterparty_notes_header_in_play,
    orig.amount AS original_amount,
    COALESCE(orig.rounded_at_import, false) AS amount_rounded_at_import,
    other.amount AS counterparty_amount,
    ca.currency_code AS counterparty_currency_code,
    h.review_cleared_amount,
    h.review_cleared_by_match,
    h.version AS header_version
   FROM txn_legs l
     JOIN live_txn_headers h ON h.id = l.header_id
     JOIN accounts this_account ON this_account.id = l.account_id
     LEFT JOIN txn_header_originals orig ON orig.header_id = h.id
     LEFT JOIN txn_leg_recon lr ON lr.leg_id = l.id
     LEFT JOIN txn_legs other ON other.header_id = l.header_id AND other.posting_index = l.posting_index AND other.id <> l.id
     LEFT JOIN accounts ca ON ca.id = other.account_id
     LEFT JOIN securities s ON s.id = COALESCE(l.security_id, other.security_id)
     LEFT JOIN txn_header_account_balances thab ON thab.header_id = h.id AND thab.account_id = l.account_id
     LEFT JOIN provider_security_mappings psm ON psm.ledger_id = h.ledger_id AND psm.provider_key = h.provider_key AND psm.provider_security_id = h.ingest_security_ticker_hint;

ALTER VIEW live_txn_headers      SET (security_invoker = true);
ALTER VIEW template_txn_headers  SET (security_invoker = true);
ALTER VIEW balance_walk_headers  SET (security_invoker = true);
ALTER VIEW resolved_transactions SET (security_invoker = true);

GRANT SELECT ON live_txn_headers, template_txn_headers, balance_walk_headers, resolved_transactions
    TO coffer_app;
