-- Verify the permanent objects of migration 263: tag_name_key / tag_name_keys,
-- transfer_shares_source_brokerages, and the originating-account reference.
-- 263's saved-report tag parser and repoint were replaced by migration 306, which
-- reads tag filters as lists; verify_saved_report_lists_and_hand_over.sql checks them.
--
-- 263's backfill runs once over existing data, and its end assertion fails the
-- upgrade on a broken result; the C# migration tests drive it over fixtures. What
-- stays behind is checked here, because every writer and every later migration
-- relies on it:
--
--   * tag_name_key is the one definition of "the same tag name": lower() of the
--     name with leading and trailing .NET white space removed, and nothing else.
--   * transfer_shares_source_brokerages names exactly one source brokerage, by
--     posting where a posting pairs it, else by the holdings link.
--   * originating_account_id references an account of the header's own ledger,
--     and refuses that account's delete.
--
-- Run with:
--   psql -U coffer -d coffer -v ON_ERROR_STOP=1 \
--        -f db/test/verify_originating_account_and_tag_name_key.sql
-- All assertions are plpgsql DO blocks; any failure aborts. ROLLBACK at the end.

BEGIN;

-- ---------------------------------------------------------------------------
-- tag_name_key / tag_name_keys
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_got text;
BEGIN
    IF public.tag_name_key('  Groceries ') IS DISTINCT FROM 'groceries' THEN
        RAISE EXCEPTION 'tag_name_key did not trim spaces and lower: got %', public.tag_name_key('  Groceries ');
    END IF;

    -- Every character of .NET's char.IsWhiteSpace set at either end goes: the
    -- C0 controls 0009-000D, 0085, 00A0, 1680, 2000-200A, 2028, 2029, 202F,
    -- 205F and 3000.
    v_got := public.tag_name_key(
        U&'\0009\000A\000B\000C\000D\0085\00A0\1680\2000\2005\200A\2028\2029\202F\205F\3000'
        || 'Food'
        || U&'\3000\205F\202F\2029\2028\200A\2005\2000\1680\00A0\0085\000D\000C\000B\000A\0009');
    IF v_got IS DISTINCT FROM 'food' THEN
        RAISE EXCEPTION 'tag_name_key left .NET white space at an end: got %', v_got;
    END IF;

    -- White space inside the name is part of the name.
    IF public.tag_name_key(U&' Home\00A0Office ') IS DISTINCT FROM U&'home\00A0office' THEN
        RAISE EXCEPTION 'tag_name_key changed white space inside a name';
    END IF;

    -- A character outside the set is kept, even where it looks blank: the zero
    -- width space (200B) is not white space to char.IsWhiteSpace.
    IF public.tag_name_key(U&'\200Bx') IS DISTINCT FROM U&'\200Bx' THEN
        RAISE EXCEPTION 'tag_name_key removed a character outside the white space set';
    END IF;

    IF public.tag_name_key(NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'tag_name_key(NULL) is not NULL';
    END IF;

    -- The list form keys each name with the same function, one row per name.
    IF (SELECT count(*) FROM public.tag_name_keys(ARRAY['A ', ' b', 'A '])) <> 3
       OR EXISTS (SELECT 1 FROM public.tag_name_keys(ARRAY['A ', ' b', 'A ']) k
                   WHERE k.key IS DISTINCT FROM public.tag_name_key(k.name)) THEN
        RAISE EXCEPTION 'tag_name_keys disagrees with tag_name_key';
    END IF;

    RAISE NOTICE 'OK: tag_name_key / tag_name_keys';
END $$;

-- ---------------------------------------------------------------------------
-- transfer_shares_source_brokerages, and the originating-account reference
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_ledger    uuid := gen_random_uuid();
    v_other     uuid := gen_random_uuid();
    v_src       uuid := gen_random_uuid();
    v_src_h     uuid := gen_random_uuid();
    v_dst       uuid := gen_random_uuid();
    v_dst_h     uuid := gen_random_uuid();
    v_twin      uuid := gen_random_uuid();
    v_cat       uuid := gen_random_uuid();
    v_unused    uuid := gen_random_uuid();
    v_foreign   uuid := gen_random_uuid();
    v_strict    uuid := gen_random_uuid();
    v_fallback  uuid := gen_random_uuid();
    v_sell       uuid := gen_random_uuid();
    v_legless   uuid := gen_random_uuid();
    v_sec       uuid := gen_random_uuid();
    v_day       timestamptz := TIMESTAMPTZ '2026-02-03 12:00:00+00';
    v_rows      integer;
BEGIN
    INSERT INTO ledgers (id, name) VALUES (v_ledger, 'Source Test'), (v_other, 'Source Other');
    INSERT INTO accounts (id, ledger_id, name, account_type) VALUES
        (v_src_h, v_ledger, 'source holdings', 'investment'),
        (v_dst_h, v_ledger, 'dest holdings',   'investment');
    -- Two brokerages name the source holdings account: holdings_account_id is
    -- not unique, and only the posting tells them apart.
    INSERT INTO accounts (id, ledger_id, name, account_type, holdings_account_id) VALUES
        (v_src,  v_ledger, 'source brokerage', 'investment', v_src_h),
        (v_twin, v_ledger, 'twin brokerage',   'investment', v_src_h),
        (v_dst,  v_ledger, 'dest brokerage',   'investment', v_dst_h);
    INSERT INTO accounts (id, ledger_id, name, account_type, category_kind)
         VALUES (v_cat, v_ledger, 'category', 'category', 'expense');
    INSERT INTO accounts (id, ledger_id, name, account_type)
         VALUES (v_unused, v_ledger, 'no legs', 'bank');
    INSERT INTO accounts (id, ledger_id, name, account_type)
         VALUES (v_foreign, v_other, 'foreign', 'bank');
    INSERT INTO securities (id, ledger_id, ticker, name) VALUES (v_sec, v_ledger, 'SECA', 'security');

    -- Strict form: the shares leave the source holdings in the posting that
    -- pairs them with the source brokerage.
    INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                             originating_account_id)
         VALUES (v_strict, v_ledger, 'manual', 'transfer_shares', 'in-kind', v_day, v_day, v_src);
    INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount, security_id, quantity) VALUES
        (gen_random_uuid(), v_strict, v_ledger, v_src_h, 0, -500, v_sec, -5),
        (gen_random_uuid(), v_strict, v_ledger, v_src,   0,  500, NULL,  NULL),
        (gen_random_uuid(), v_strict, v_ledger, v_dst_h, 1,  500, v_sec,  5),
        (gen_random_uuid(), v_strict, v_ledger, v_dst,   1, -500, NULL,  NULL);

    -- Fallback form: no posting pairs the source holdings leg with a brokerage
    -- (it faces a category); the source brokerage has a leg elsewhere on the
    -- header.
    INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                             originating_account_id)
         VALUES (v_fallback, v_ledger, 'manual', 'transfer_shares', 'in-kind', v_day, v_day, v_src);
    INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount, security_id, quantity) VALUES
        (gen_random_uuid(), v_fallback, v_ledger, v_src_h, 0, -300, v_sec, -3),
        (gen_random_uuid(), v_fallback, v_ledger, v_cat,   0,  300, NULL,  NULL),
        (gen_random_uuid(), v_fallback, v_ledger, v_src,   1,    0, NULL,  NULL),
        (gen_random_uuid(), v_fallback, v_ledger, v_dst,   1,    0, NULL,  NULL);

    -- Not an in-kind transfer: never listed, whatever its shape.
    INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                             originating_account_id)
         VALUES (v_sell, v_ledger, 'manual', 'sell', 'sell', v_day, v_day, v_src);
    INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index, amount, security_id, quantity) VALUES
        (gen_random_uuid(), v_sell, v_ledger, v_src_h, 0, -200, v_sec, -2),
        (gen_random_uuid(), v_sell, v_ledger, v_src,   0,  200, NULL,  NULL);

    IF (SELECT count(*) FROM public.transfer_shares_source_brokerages(v_ledger) s WHERE s.header_id = v_strict) <> 1
       OR NOT EXISTS (SELECT 1 FROM public.transfer_shares_source_brokerages(v_ledger) s
                       WHERE s.header_id = v_strict AND s.account_id = v_src) THEN
        RAISE EXCEPTION 'FAIL: the strict form did not name the source brokerage alone';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.transfer_shares_source_brokerages(v_ledger) s
                    WHERE s.header_id = v_fallback AND s.account_id = v_src)
       OR EXISTS (SELECT 1 FROM public.transfer_shares_source_brokerages(v_ledger) s
                   WHERE s.header_id = v_fallback AND s.account_id <> v_src) THEN
        RAISE EXCEPTION 'FAIL: the fallback form did not name the source brokerage alone';
    END IF;
    IF EXISTS (SELECT 1 FROM public.transfer_shares_source_brokerages(v_ledger) s WHERE s.header_id = v_sell) THEN
        RAISE EXCEPTION 'FAIL: a header that is not an in-kind transfer was listed';
    END IF;
    SELECT count(*) INTO v_rows FROM public.transfer_shares_source_brokerages(v_other);
    IF v_rows <> 0 THEN
        RAISE EXCEPTION 'FAIL: another ledger''s call listed % header(s)', v_rows;
    END IF;

    -- The reference is composite: an account of another ledger is refused.
    BEGIN
        UPDATE txn_headers SET originating_account_id = v_foreign WHERE id = v_sell;
        RAISE EXCEPTION 'FAIL: a header took an originating account of another ledger';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    -- RESTRICT: the originating account cannot be deleted from under its header.
    -- A header with no legs is the only way to see this constraint act alone
    -- (with legs, their own reference refuses first); no writer leaves a legless
    -- header naming an account, so this row exists only in this script.
    INSERT INTO txn_headers (id, ledger_id, origin, payee, posted_at, created_at,
                             originating_account_id)
         VALUES (v_legless, v_ledger, 'manual', 'legless', v_day, v_day, v_unused);
    BEGIN
        DELETE FROM accounts WHERE id = v_unused;
        RAISE EXCEPTION 'FAIL: a header''s originating account was deleted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;

    RAISE NOTICE 'OK: transfer_shares_source_brokerages and the originating-account reference';
END $$;

ROLLBACK;
