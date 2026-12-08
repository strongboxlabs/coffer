-- =============================================================================
-- 310 — what an in-kind conversion is made of, and a restore that reads what it
--       loaded
-- =============================================================================
--
-- WHY
-- ---
-- The in-kind convert (ADR-0065 D4) replaces a fake sale and its fake buy with one
-- transfer of shares. It used to delete both and keep nothing, so their cash went with
-- them. It now hides them, writes the transfer, and adds up to two corrections that carry
-- the pair's cash (ADR-0065 D4, amended; ADR-0119 D11): one owned by the source
-- brokerage, with the sale's lines and the re-paired cash it has a line in, and one owned
-- by the destination brokerage, with the buys' lines and any re-paired cash the source has
-- no line in. Each brokerage owns only rows it has a
-- line in on every posting (ADR-0108), which one correction carrying a buy's fee could
-- not be. Those rows belong together: an undo puts back exactly what the conversion took,
-- and no other write may separate them. Two tables record it; a column on the header
-- could not say which rows a conversion hid.
--
-- A snapshot restore loads a whole ledger in one transaction and then walks it to
-- recompute balances. The planner reads statistics taken before the load, so the walk
-- runs blind on tables that just changed size (the rule the project already applies to
-- every bulk load inside a transaction).
--
-- WHAT
-- ----
--   1. in_kind_conversions: one row per conversion, naming its transfer and, when the
--      pair's cash needed them, its source brokerage's correction and its destination
--      brokerage's, each NULL when that brokerage had no line to carry. Each header at
--      most once in each of those columns (UNIQUE), and a conversion's own headers
--      distinct from one another (CHECK). The references to
--      txn_headers are NO ACTION and deferred, as every
--      reference among the snapshot's tables is (mig 247): a header a conversion names
--      cannot be deleted while the conversion stands, whatever path tries, unless the
--      same transaction removes the conversion first, which only the undo does.
--   2. in_kind_conversion_originals: the rows a conversion hid, with their side (the
--      sale, or a buy). Removed with their conversion (CASCADE); each header an original
--      of at most one conversion (its primary key); the reference to the header as above.
--   3. Both tables are ledger rows, under the same row-level security as the rest
--      (read on any grant, written by an owner or editor), and in the snapshot: captured,
--      cleared and restored with the ledger's other rows, and deleted with the ledger.
--   4. Both restore paths ANALYZE the tables the balance recompute reads, after the load
--      and before the recompute.
--
-- DETERMINISTIC. No data is written; the functions are replaced.
--
-- RERUNNABLE. Tables, constraints, policies and grants are created if missing; the
-- functions are replaced.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The conversion.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS in_kind_conversions (
    id                               uuid        NOT NULL,
    ledger_id                        uuid        NOT NULL,
    transfer_header_id               uuid        NOT NULL,
    source_correction_header_id      uuid        NULL,
    destination_correction_header_id uuid        NULL,
    created_at                       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pk_in_kind_conversions PRIMARY KEY (id),
    CONSTRAINT uq_in_kind_conversions_id_ledger UNIQUE (id, ledger_id),
    CONSTRAINT uq_in_kind_conversions_transfer UNIQUE (transfer_header_id),
    CONSTRAINT uq_in_kind_conversions_source_correction UNIQUE (source_correction_header_id),
    CONSTRAINT uq_in_kind_conversions_destination_correction UNIQUE (destination_correction_header_id),
    -- Every header the row names is a different one: the transfer and each correction.
    CONSTRAINT ck_in_kind_conversions_distinct_headers CHECK (
            (source_correction_header_id IS NULL OR source_correction_header_id <> transfer_header_id)
        AND (destination_correction_header_id IS NULL OR destination_correction_header_id <> transfer_header_id)
        AND (source_correction_header_id IS NULL OR destination_correction_header_id IS NULL
             OR source_correction_header_id <> destination_correction_header_id)),
    CONSTRAINT fk_in_kind_conversions_ledger
        FOREIGN KEY (ledger_id) REFERENCES ledgers (id) ON DELETE RESTRICT,
    CONSTRAINT fk_in_kind_conversions_transfer
        FOREIGN KEY (transfer_header_id, ledger_id) REFERENCES txn_headers (id, ledger_id)
        ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT fk_in_kind_conversions_source_correction
        FOREIGN KEY (source_correction_header_id, ledger_id) REFERENCES txn_headers (id, ledger_id)
        ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT fk_in_kind_conversions_destination_correction
        FOREIGN KEY (destination_correction_header_id, ledger_id) REFERENCES txn_headers (id, ledger_id)
        ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS idx_in_kind_conversions_ledger ON in_kind_conversions (ledger_id);

COMMENT ON TABLE in_kind_conversions IS
    'Mig 310 (ADR-0065 D4 amended, ADR-0119 D11). One in-kind conversion: the transfer of '
    'shares it wrote and the corrections carrying the converted pair''s cash, one per '
    'brokerage that had a line to carry, each owned by its brokerage: the source''s (the '
    'sale''s lines and the re-paired cash it has a line in) and the destination''s (the '
    'buys'' lines and any re-paired cash the source has no line in), NULL '
    'when there was none. The rows it hid are in in_kind_conversion_originals. Deleting the '
    'transfer is the undo, which removes this row, the corrections and the transfer and '
    'unhides the originals; no other path may delete a header named here.';

-- ---------------------------------------------------------------------------
-- 2. The rows a conversion hid.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS in_kind_conversion_originals (
    header_id     uuid NOT NULL,
    ledger_id     uuid NOT NULL,
    conversion_id uuid NOT NULL,
    side          text NOT NULL,
    CONSTRAINT pk_in_kind_conversion_originals PRIMARY KEY (header_id),
    CONSTRAINT ck_in_kind_conversion_originals_side CHECK (side IN ('sell', 'buy')),
    CONSTRAINT fk_in_kind_conversion_originals_conversion
        FOREIGN KEY (conversion_id, ledger_id) REFERENCES in_kind_conversions (id, ledger_id)
        ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT fk_in_kind_conversion_originals_header
        FOREIGN KEY (header_id, ledger_id) REFERENCES txn_headers (id, ledger_id)
        ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS idx_in_kind_conversion_originals_conversion ON in_kind_conversion_originals (conversion_id);
CREATE INDEX IF NOT EXISTS idx_in_kind_conversion_originals_ledger ON in_kind_conversion_originals (ledger_id);

COMMENT ON TABLE in_kind_conversion_originals IS
    'Mig 310 (ADR-0065 D4 amended). A row an in-kind conversion hid, and which side of the '
    'pair it was: the sale, or one of the buys. Each header is an original of at most one conversion. '
    'While its conversion stands it is locked: no edit, unhide, merge, move or delete '
    'reaches it but the undo.';

-- ---------------------------------------------------------------------------
-- 3. Row-level security and grants, as the ledger's other rows.
-- ---------------------------------------------------------------------------
ALTER TABLE in_kind_conversions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS in_kind_conversions_read ON in_kind_conversions;
CREATE POLICY in_kind_conversions_read ON in_kind_conversions FOR SELECT TO coffer_app
    USING (ledger_id IN (SELECT ulg.ledger_id FROM user_ledger_grants ulg
                          WHERE ulg.user_id = current_app_user_id()));
DROP POLICY IF EXISTS in_kind_conversions_write ON in_kind_conversions;
CREATE POLICY in_kind_conversions_write ON in_kind_conversions FOR ALL TO coffer_app
    USING      (ledger_id IN (SELECT ulg.ledger_id FROM user_ledger_grants ulg
                               WHERE ulg.user_id = current_app_user_id()
                                 AND ulg.role IN ('owner', 'editor')))
    WITH CHECK (ledger_id IN (SELECT ulg.ledger_id FROM user_ledger_grants ulg
                               WHERE ulg.user_id = current_app_user_id()
                                 AND ulg.role IN ('owner', 'editor')));
GRANT SELECT, INSERT, DELETE ON in_kind_conversions TO coffer_app;

ALTER TABLE in_kind_conversion_originals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS in_kind_conversion_originals_read ON in_kind_conversion_originals;
CREATE POLICY in_kind_conversion_originals_read ON in_kind_conversion_originals FOR SELECT TO coffer_app
    USING (ledger_id IN (SELECT ulg.ledger_id FROM user_ledger_grants ulg
                          WHERE ulg.user_id = current_app_user_id()));
DROP POLICY IF EXISTS in_kind_conversion_originals_write ON in_kind_conversion_originals;
CREATE POLICY in_kind_conversion_originals_write ON in_kind_conversion_originals FOR ALL TO coffer_app
    USING      (ledger_id IN (SELECT ulg.ledger_id FROM user_ledger_grants ulg
                               WHERE ulg.user_id = current_app_user_id()
                                 AND ulg.role IN ('owner', 'editor')))
    WITH CHECK (ledger_id IN (SELECT ulg.ledger_id FROM user_ledger_grants ulg
                               WHERE ulg.user_id = current_app_user_id()
                                 AND ulg.role IN ('owner', 'editor')));
GRANT SELECT, INSERT, DELETE ON in_kind_conversion_originals TO coffer_app;

-- ---------------------------------------------------------------------------
-- 3b. A dry run's last statement before its rollback: every deferred check fires now,
--     so a dry run refuses what the real write's commit would.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_constraints_immediate()
 RETURNS TABLE (done boolean)
 LANGUAGE plpgsql
AS $function$
BEGIN
    SET CONSTRAINTS ALL IMMEDIATE;
    RETURN QUERY SELECT true;
END;
$function$;

GRANT EXECUTE ON FUNCTION fn_constraints_immediate() TO coffer_app;

COMMENT ON FUNCTION fn_constraints_immediate() IS
    'Mig 310. SET CONSTRAINTS ALL IMMEDIATE in the caller''s transaction: a dry run (the '
    'real write, rolled back) calls it last, so a deferred reference its commit would refuse '
    'refuses the dry run too.';

-- ---------------------------------------------------------------------------
-- 4. The snapshot: both tables captured, cleared, restored; each body is 280's
--    (part names, insert order, payload, clear) or 302's (both restores) with the two
--    tables added, and the restores' ANALYZE.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ledger_snapshot_part_names()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT ARRAY[
        'accounts', 'securities', 'security_components', 'account_folders',
        'account_external_ids', 'security_prices', 'security_splits', 'holdings',
        'account_folder_members', 'txn_headers', 'txn_legs', 'txn_leg_recon',
        'lots', 'realized_gains', 'txn_header_originals',
        'tags', 'txn_header_tags', 'txn_leg_tags', 'txn_leg_note_tags', 'provider_security_mappings',
        'recurring_transactions', 'recurring_occurrence_exceptions', 'loan_terms',
        'budget_targets', 'saved_reports', 'report_pins', 'ledger_operation_promotions',
        'ledger_benchmarks', 'benchmark_growth', 'benchmark_coverage', 'fx_rates', 'fx_pair_coverage',
        'in_kind_conversions', 'in_kind_conversion_originals'
    ];
$function$;

CREATE OR REPLACE FUNCTION public.fn_ledger_snapshot_insert_order()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT ARRAY[
        'accounts', 'loan_terms', 'budget_targets', 'securities',
        'security_components', 'tags',
        'account_external_ids', 'security_prices', 'security_splits', 'holdings',
        'account_folders', 'account_folder_members',
        'provider_security_mappings', 'recurring_transactions',
        'txn_headers', 'txn_legs', 'lots', 'txn_leg_recon', 'realized_gains',
        'recurring_occurrence_exceptions',
        'txn_header_originals', 'txn_header_tags', 'txn_leg_tags', 'txn_leg_note_tags',
        'saved_reports', 'report_pins', 'ledger_operation_promotions',
        'ledger_benchmarks', 'benchmark_growth', 'benchmark_coverage', 'fx_rates', 'fx_pair_coverage',
        'in_kind_conversions', 'in_kind_conversion_originals'
    ];
$function$;

CREATE OR REPLACE FUNCTION public.fn_ledger_snapshot_payload(p_ledger_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_result jsonb;
BEGIN
    SELECT jsonb_build_object(
        'accounts',                         (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM accounts t WHERE t.ledger_id = p_ledger_id),
        'securities',                       (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM securities t WHERE t.ledger_id = p_ledger_id),
        'security_components',              (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM security_components t WHERE t.ledger_id = p_ledger_id),
        'account_folders',                  (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM account_folders t WHERE t.ledger_id = p_ledger_id),
        'account_external_ids',             (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM account_external_ids t WHERE t.ledger_id = p_ledger_id),
        'security_prices',                  (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM security_prices t WHERE t.ledger_id = p_ledger_id),
        'security_splits',                  (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM security_splits t WHERE t.ledger_id = p_ledger_id),
        'holdings',                         (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM holdings t WHERE t.ledger_id = p_ledger_id),
        'account_folder_members',           (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM account_folder_members t WHERE t.ledger_id = p_ledger_id),
        'txn_headers',                      (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM txn_headers t WHERE t.ledger_id = p_ledger_id),
        'txn_legs',                         (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM txn_legs t WHERE t.ledger_id = p_ledger_id),
        'txn_leg_recon',                    (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM txn_leg_recon t WHERE t.ledger_id = p_ledger_id),
        'lots',                             (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM lots t WHERE t.ledger_id = p_ledger_id),
        -- mig 188: realized_gains is derived, but re-deriving it on restore walked
        -- the whole ledger and overwrote the holdings/lots restored above. Keys on
        -- sell_leg_id (a captured txn_legs row) so it round-trips 1:1.
        'realized_gains',                   (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM realized_gains t WHERE t.ledger_id = p_ledger_id),
        'txn_header_originals',             (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM txn_header_originals t WHERE t.ledger_id = p_ledger_id),
        'tags',                             (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM tags t WHERE t.ledger_id = p_ledger_id),
        'txn_header_tags',                  (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM txn_header_tags t WHERE t.ledger_id = p_ledger_id),
        'txn_leg_tags',                     (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM txn_leg_tags t WHERE t.ledger_id = p_ledger_id),
        'txn_leg_note_tags',                (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM txn_leg_note_tags t WHERE t.ledger_id = p_ledger_id),
        'saved_reports',                    (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM saved_reports t WHERE t.ledger_id = p_ledger_id),
        'report_pins',                      (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM report_pins t WHERE t.ledger_id = p_ledger_id),
        'provider_security_mappings',       (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM provider_security_mappings t WHERE t.ledger_id = p_ledger_id),
        'recurring_transactions',           (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM recurring_transactions t WHERE t.ledger_id = p_ledger_id),
        'recurring_occurrence_exceptions',  (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM recurring_occurrence_exceptions t WHERE t.ledger_id = p_ledger_id),
        'loan_terms',                       (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM loan_terms t WHERE t.ledger_id = p_ledger_id),
        'budget_targets',                   (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM budget_targets t WHERE t.ledger_id = p_ledger_id),
        'ledger_operation_promotions',      (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM ledger_operation_promotions t WHERE t.ledger_id = p_ledger_id),
        'ledger_benchmarks',                (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM ledger_benchmarks t WHERE t.ledger_id = p_ledger_id),
        'benchmark_growth',                 (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM benchmark_growth t WHERE t.ledger_id = p_ledger_id),
        'benchmark_coverage',               (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM benchmark_coverage t WHERE t.ledger_id = p_ledger_id),
        'fx_rates',                         (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM fx_rates t WHERE t.ledger_id = p_ledger_id),
        'fx_pair_coverage',                 (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM fx_pair_coverage t WHERE t.ledger_id = p_ledger_id),
        'in_kind_conversions',              (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM in_kind_conversions t WHERE t.ledger_id = p_ledger_id),
        'in_kind_conversion_originals',     (SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) FROM in_kind_conversion_originals t WHERE t.ledger_id = p_ledger_id)
    )
    INTO v_result;
    RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_ledger_snapshot_clear(p_ledger_id uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- loan_terms references accounts; must go before accounts.
    DELETE FROM loan_terms                 WHERE ledger_id = p_ledger_id;
    -- budget_targets references accounts; must go before accounts.
    DELETE FROM budget_targets             WHERE ledger_id = p_ledger_id;
    -- recurring_occurrence_exceptions references recurring_transactions; go first.
    DELETE FROM recurring_occurrence_exceptions WHERE ledger_id = p_ledger_id;
    -- recurring_transactions references accounts AND template headers (mig 183);
    -- must go before both accounts and txn_headers.
    DELETE FROM recurring_transactions     WHERE ledger_id = p_ledger_id;
    -- security_splits references securities; must go before securities.
    DELETE FROM security_splits            WHERE ledger_id = p_ledger_id;
    -- In-kind conversions (mig 310) reference txn_headers; their originals first.
    DELETE FROM in_kind_conversion_originals WHERE ledger_id = p_ledger_id;
    DELETE FROM in_kind_conversions        WHERE ledger_id = p_ledger_id;
    -- Children of txn_legs first: lots, realized gains, the recon overlay,
    -- override layers, tags.
    DELETE FROM lots                       WHERE ledger_id = p_ledger_id;
    DELETE FROM realized_gains             WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_leg_recon              WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_header_originals       WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_header_tags            WHERE ledger_id = p_ledger_id;
    DELETE FROM report_pins                WHERE ledger_id = p_ledger_id;
    DELETE FROM saved_reports              WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_leg_tags               WHERE ledger_id = p_ledger_id;
    -- Deleted in one statement rather than row by row through the cascades from
    -- its legs and tags.
    DELETE FROM txn_leg_note_tags          WHERE ledger_id = p_ledger_id;
    -- References txn_headers; captured since mig 247. Its parent run in
    -- ledger_operations is NOT cleared — the run log survives a rollback.
    DELETE FROM ledger_operation_promotions WHERE ledger_id = p_ledger_id;
    -- Transaction graph.
    DELETE FROM txn_legs                   WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_headers                WHERE ledger_id = p_ledger_id;
    -- Holdings / folders / per-security data. Folders are deleted explicitly:
    -- deleting accounts cascades only the members, and a folder left behind would
    -- sit beside its restored copy.
    DELETE FROM account_folder_members     WHERE ledger_id = p_ledger_id;
    DELETE FROM account_folders            WHERE ledger_id = p_ledger_id;
    DELETE FROM holdings                   WHERE ledger_id = p_ledger_id;
    DELETE FROM security_prices            WHERE ledger_id = p_ledger_id;
    DELETE FROM security_components        WHERE ledger_id = p_ledger_id;
    DELETE FROM account_external_ids       WHERE ledger_id = p_ledger_id;
    DELETE FROM provider_security_mappings WHERE ledger_id = p_ledger_id;
    DELETE FROM tags                       WHERE ledger_id = p_ledger_id;
    -- The outside market series (mig 280). They reference only the ledger and, for a
    -- hand-entered rate, its author, so nothing above or below depends on their order.
    DELETE FROM ledger_benchmarks          WHERE ledger_id = p_ledger_id;
    DELETE FROM benchmark_growth           WHERE ledger_id = p_ledger_id;
    DELETE FROM benchmark_coverage         WHERE ledger_id = p_ledger_id;
    DELETE FROM fx_rates                  WHERE ledger_id = p_ledger_id;
    DELETE FROM fx_pair_coverage           WHERE ledger_id = p_ledger_id;
    -- Roots last.
    DELETE FROM securities                 WHERE ledger_id = p_ledger_id;
    DELETE FROM accounts                   WHERE ledger_id = p_ledger_id;
    -- The materialised balance table.
    DELETE FROM txn_header_account_balances WHERE ledger_id = p_ledger_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_ledger_snapshot_restore(p_ledger_id uuid, p_payload text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_payload  jsonb := p_payload::jsonb;
    v_expected jsonb;
BEGIN
    PERFORM fn_snapshot_require_consistent_read('fn_ledger_snapshot_restore');

    SELECT COALESCE(jsonb_object_agg(t, jsonb_array_length(COALESCE(v_payload -> t, '[]'::jsonb))), '{}'::jsonb)
      INTO v_expected
      FROM unnest(fn_ledger_snapshot_part_names()) AS t;

    PERFORM fn_ledger_snapshot_clear(p_ledger_id);

    -- ----- Insert rows from the payload (forward-FK order) --------------
    INSERT INTO accounts                   SELECT * FROM jsonb_populate_recordset(NULL::accounts,                   v_payload->'accounts');
    INSERT INTO loan_terms                 SELECT * FROM jsonb_populate_recordset(NULL::loan_terms,                 v_payload->'loan_terms');
    INSERT INTO budget_targets             SELECT * FROM jsonb_populate_recordset(NULL::budget_targets,             v_payload->'budget_targets');
    INSERT INTO securities                 SELECT * FROM jsonb_populate_recordset(NULL::securities,                 v_payload->'securities');
    INSERT INTO security_components        SELECT * FROM jsonb_populate_recordset(NULL::security_components,        v_payload->'security_components');
    INSERT INTO tags                       SELECT * FROM jsonb_populate_recordset(NULL::tags,                       v_payload->'tags');
    INSERT INTO account_external_ids       SELECT * FROM jsonb_populate_recordset(NULL::account_external_ids,       v_payload->'account_external_ids');
    INSERT INTO security_prices            SELECT * FROM jsonb_populate_recordset(NULL::security_prices,            v_payload->'security_prices');
    INSERT INTO security_splits            SELECT * FROM jsonb_populate_recordset(NULL::security_splits,            v_payload->'security_splits');
    INSERT INTO holdings                   SELECT * FROM jsonb_populate_recordset(NULL::holdings,                   v_payload->'holdings');
    INSERT INTO account_folders            SELECT * FROM jsonb_populate_recordset(NULL::account_folders,            v_payload->'account_folders');
    INSERT INTO account_folder_members     SELECT * FROM jsonb_populate_recordset(NULL::account_folder_members,     v_payload->'account_folder_members');
    INSERT INTO provider_security_mappings SELECT * FROM jsonb_populate_recordset(NULL::provider_security_mappings, v_payload->'provider_security_mappings');
    INSERT INTO recurring_transactions     SELECT * FROM jsonb_populate_recordset(NULL::recurring_transactions,     v_payload->'recurring_transactions');
    INSERT INTO txn_headers                SELECT * FROM jsonb_populate_recordset(NULL::txn_headers,                v_payload->'txn_headers');
    INSERT INTO txn_legs                   SELECT * FROM jsonb_populate_recordset(NULL::txn_legs,                   v_payload->'txn_legs');
    INSERT INTO lots                       SELECT * FROM jsonb_populate_recordset(NULL::lots,                       v_payload->'lots');
    INSERT INTO txn_leg_recon              SELECT * FROM jsonb_populate_recordset(NULL::txn_leg_recon,              v_payload->'txn_leg_recon');
    INSERT INTO realized_gains             SELECT * FROM jsonb_populate_recordset(NULL::realized_gains,             v_payload->'realized_gains');
    INSERT INTO recurring_occurrence_exceptions SELECT * FROM jsonb_populate_recordset(NULL::recurring_occurrence_exceptions, v_payload->'recurring_occurrence_exceptions');
    INSERT INTO txn_header_originals       SELECT * FROM jsonb_populate_recordset(NULL::txn_header_originals,       v_payload->'txn_header_originals');
    INSERT INTO txn_header_tags            SELECT * FROM jsonb_populate_recordset(NULL::txn_header_tags,            v_payload->'txn_header_tags');
    INSERT INTO txn_leg_tags               SELECT * FROM jsonb_populate_recordset(NULL::txn_leg_tags,               v_payload->'txn_leg_tags');
    INSERT INTO txn_leg_note_tags          SELECT * FROM jsonb_populate_recordset(NULL::txn_leg_note_tags,          v_payload->'txn_leg_note_tags');
    INSERT INTO saved_reports              SELECT * FROM jsonb_populate_recordset(NULL::saved_reports,              v_payload->'saved_reports');
    INSERT INTO report_pins                SELECT * FROM jsonb_populate_recordset(NULL::report_pins,                v_payload->'report_pins');
    INSERT INTO ledger_operation_promotions SELECT * FROM jsonb_populate_recordset(NULL::ledger_operation_promotions, v_payload->'ledger_operation_promotions');
    INSERT INTO ledger_benchmarks          SELECT * FROM jsonb_populate_recordset(NULL::ledger_benchmarks,          v_payload->'ledger_benchmarks');
    INSERT INTO benchmark_growth           SELECT * FROM jsonb_populate_recordset(NULL::benchmark_growth,           v_payload->'benchmark_growth');
    INSERT INTO benchmark_coverage         SELECT * FROM jsonb_populate_recordset(NULL::benchmark_coverage,         v_payload->'benchmark_coverage');
    INSERT INTO fx_rates                   SELECT * FROM jsonb_populate_recordset(NULL::fx_rates,                   v_payload->'fx_rates');
    INSERT INTO fx_pair_coverage           SELECT * FROM jsonb_populate_recordset(NULL::fx_pair_coverage,           v_payload->'fx_pair_coverage');
    INSERT INTO in_kind_conversions        SELECT * FROM jsonb_populate_recordset(NULL::in_kind_conversions,        v_payload->'in_kind_conversions');
    INSERT INTO in_kind_conversion_originals SELECT * FROM jsonb_populate_recordset(NULL::in_kind_conversion_originals, v_payload->'in_kind_conversion_originals');

    v_expected := fn_ledger_snapshot_reconcile_external_refs(p_ledger_id, v_expected);
    -- Fire the deferred checks here, where a violation names this function,
    -- rather than at the caller's COMMIT.
    SET CONSTRAINTS ALL IMMEDIATE;
    PERFORM fn_ledger_snapshot_verify_restored(p_ledger_id, v_expected);

    -- mig 310: the recompute below walks what was just loaded; the planner reads it from
    -- statistics taken now, not before the load.
    ANALYZE txn_headers, txn_legs, txn_leg_recon, accounts;
    PERFORM fn_recompute_balances_for_ledger(p_ledger_id);
END;
$function$;

CREATE OR REPLACE FUNCTION fn_ledger_snapshot_restore_parts(
    p_ledger_id   uuid,
    p_snapshot_id uuid
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_table    text;
    v_expected jsonb := '{}'::jsonb;
BEGIN
    PERFORM fn_snapshot_require_consistent_read('fn_ledger_snapshot_restore_parts');

    -- The v3 form of mig 188's assertion. Capture always writes a seq=0 part for
    -- every table, so an absent realized_gains part means a payload captured
    -- before mig 188 or a partially written snapshot — either way, not restorable.
    PERFORM 1 FROM ledger_snapshot_parts
      WHERE snapshot_id = p_snapshot_id AND part_name = 'realized_gains';
    IF NOT FOUND THEN
        RAISE EXCEPTION
            'snapshot % has no realized_gains part; restore would leave realized '
            'gains empty. Recapture the snapshot.', p_snapshot_id;
    END IF;

    PERFORM fn_ledger_snapshot_clear(p_ledger_id);

    -- Chunks of one table are separate INSERTs. A reference to a row in a later
    -- chunk of the same table is legal only because every such FK is INITIALLY
    -- DEFERRED (mig 247; SchemaDriftGuardTests fails on one that is not).
    FOREACH v_table IN ARRAY fn_ledger_snapshot_insert_order() LOOP
        v_expected := v_expected
            || jsonb_build_object(v_table, fn_snapshot_restore_part(p_snapshot_id, v_table));
    END LOOP;

    v_expected := fn_ledger_snapshot_reconcile_external_refs(p_ledger_id, v_expected);
    SET CONSTRAINTS ALL IMMEDIATE;
    PERFORM fn_ledger_snapshot_verify_restored(p_ledger_id, v_expected);

    -- mig 310: as in fn_ledger_snapshot_restore.
    ANALYZE txn_headers, txn_legs, txn_leg_recon, accounts;
    PERFORM fn_recompute_balances_for_ledger(p_ledger_id);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. The ledger delete: 264's body with the conversions removed before the headers.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ledger_delete(p_ledger_id uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- Operational/audit (RESTRICT → ledgers). ledger_operations first so its
    -- CASCADE children (errors + promotions) — whose promotions.header_id
    -- references txn_headers — are gone before the financial block.
    DELETE FROM ledger_operations            WHERE ledger_id = p_ledger_id;

    -- Financial footprint — same child→parent order as the snapshot restore
    -- (db/migrations/127…), kept in lockstep.
    DELETE FROM loan_terms                   WHERE ledger_id = p_ledger_id;
    DELETE FROM recurring_occurrence_exceptions WHERE ledger_id = p_ledger_id;
    DELETE FROM recurring_transactions       WHERE ledger_id = p_ledger_id;
    DELETE FROM security_splits              WHERE ledger_id = p_ledger_id;
    -- In-kind conversions (mig 310) reference txn_headers; their originals first.
    DELETE FROM in_kind_conversion_originals WHERE ledger_id = p_ledger_id;
    DELETE FROM in_kind_conversions          WHERE ledger_id = p_ledger_id;
    DELETE FROM lots                         WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_header_originals         WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_header_tags              WHERE ledger_id = p_ledger_id;
    DELETE FROM report_pins                  WHERE ledger_id = p_ledger_id;
    DELETE FROM saved_reports                WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_leg_tags                 WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_leg_note_tags            WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_legs                     WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_headers                  WHERE ledger_id = p_ledger_id;
    DELETE FROM account_folder_members       WHERE ledger_id = p_ledger_id;
    DELETE FROM account_folders              WHERE ledger_id = p_ledger_id;
    DELETE FROM holdings                     WHERE ledger_id = p_ledger_id;
    DELETE FROM security_prices              WHERE ledger_id = p_ledger_id;
    DELETE FROM security_components          WHERE ledger_id = p_ledger_id;
    DELETE FROM account_external_ids         WHERE ledger_id = p_ledger_id;
    DELETE FROM provider_security_mappings   WHERE ledger_id = p_ledger_id;
    DELETE FROM tags                         WHERE ledger_id = p_ledger_id;
    DELETE FROM securities                   WHERE ledger_id = p_ledger_id;
    DELETE FROM accounts                     WHERE ledger_id = p_ledger_id;
    DELETE FROM txn_header_account_balances  WHERE ledger_id = p_ledger_id;

    -- feed_connections (RESTRICT → ledgers; cascades feed_connection_accounts).
    DELETE FROM feed_connections             WHERE ledger_id = p_ledger_id;

    -- The ledger row. CASCADEs user_ledger_grants, ledger_snapshots,
    -- scheduled_jobs, user_preferences.
    DELETE FROM ledgers                      WHERE id = p_ledger_id;
END;
$function$;

COMMIT;
