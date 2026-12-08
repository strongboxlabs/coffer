-- Verify migration 314: a trade too small to pin a price prices no day.
--
-- The Moneydance importer derives a trade's price as |amount| / |quantity|, the quantity
-- at the security's decimals and the amount at the currency's minor units. On a few units
-- in the last place of the quantity it is rounding, and the derived price is a large
-- multiple of the real one. Only an imported header (import_source = 'moneydance_export')
-- carries a derived price; a trade typed in Coffer is never dust. The dust headers below
-- are marked as the importer marks its own.
--
-- Case 1: a dust sell alone on a day prices nothing.
-- Case 2: the same dust sorting LATER by seq than a real trade on its day, the order in
-- which it used to win the day: the real trade's price stands.
-- Case 3 is the boundary: a position of a few hundredths of a share is still a price when
-- its error is under the limit, and a money-market sweep at par is untouched.
-- Case 4 is the predicate itself, either side of the cut.
-- Case 5 is the writer: reseeding a dust-only day stores nothing.
-- Case 6 is what the upgrade leaves for the check (the migration deletes and rewrites
-- nothing): a trade-source price stored by the earlier rule on a day of dust alone is
-- listed by fn_dust_trade_price_days, and by the unbacked-price advisory NOT; the same
-- price on a day with a real execution is the check's ordinary value mismatch and not in
-- the dust list; a manual price on a dust day is in neither; a price whose trades are all
-- gone (hidden) stays in the advisory and is not in the dust list; every row is still
-- there afterwards.
-- Case 7: the resolutions are the recorded ones: a security kept to eight places and a
-- currency with three minor units (an imported trade that passes there is a price, and its
-- stored price no finding), a currency with none (a trade of rounding size there is
-- listed), a trade typed in Coffer of rounding size (never dust), and a share movement on
-- a dust day changing nothing.
--
-- Run with:
--   psql -U coffer -d coffer -v ON_ERROR_STOP=1 \
--        -f db/test/verify_dust_trades_price_no_day.sql
-- All assertions are plpgsql DO blocks; any failure aborts. ROLLBACK at the end.

BEGIN;

DO $$
DECLARE
    v_ledger  uuid := gen_random_uuid();
    v_acct    uuid := gen_random_uuid();
    v_fund    uuid := gen_random_uuid();
    v_mixed   uuid := gen_random_uuid();
    v_mmkt    uuid := gen_random_uuid();
    v_day     date := DATE '2026-03-31';
    v_got     numeric;
    v_rows    integer;
BEGIN
    INSERT INTO ledgers (id, name) VALUES (v_ledger, 'Dust Trade Test');
    INSERT INTO accounts (id, ledger_id, name, account_type, currency_code,
                          opening_balance, is_active)
         VALUES (v_acct, v_ledger, 'Brokerage Holdings', 'investment', 'USD', 0, TRUE);
    INSERT INTO securities (id, ledger_id, ticker, name, is_active, share_decimals)
         VALUES (v_fund,  v_ledger, 'FUND', 'A Fund Near 470',   TRUE, 4),
                (v_mixed, v_ledger, 'MIXD', 'A Fund With Both',  TRUE, 4),
                (v_mmkt,  v_ledger, 'MMKT', 'A Dollar Sweep',    TRUE, 4);

    -- CASE 1 — a dust sell alone on its day.
    INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                             import_source)
         VALUES (gen_random_uuid(), v_ledger, 'manual', 'sell', 'dust', v_day, v_day,
                 'moneydance_export');
    INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                          amount, security_id, quantity, unit_price, posting_role)
         SELECT gen_random_uuid(), h.id, v_ledger, v_acct, 0,
                0.07, v_fund, -0.0001, 700.0000, 'security'
           FROM txn_headers h WHERE h.ledger_id = v_ledger AND h.payee = 'dust';

    SELECT price INTO v_got FROM fn_trade_execution_for_day(v_ledger, v_fund, v_day);
    IF v_got IS NOT NULL THEN
        RAISE EXCEPTION 'A dust sell priced its day: got %', v_got;
    END IF;

    -- CASE 5 — the writer stores nothing for a dust-only day.
    PERFORM * FROM fn_trade_price_reseed(v_ledger, v_fund, v_day);
    SELECT count(*) INTO v_rows FROM security_prices
     WHERE security_id = v_fund AND price_date = v_day;
    IF v_rows <> 0 THEN
        RAISE EXCEPTION 'Reseeding a dust-only day stored % price row(s)', v_rows;
    END IF;

    -- CASE 2 — a real trade, then dust on the same day sorting later by seq.
    INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at)
         VALUES (gen_random_uuid(), v_ledger, 'manual', 'buy', 'real', v_day, v_day);
    INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                          amount, security_id, quantity, unit_price, posting_role)
         SELECT gen_random_uuid(), h.id, v_ledger, v_acct, 0,
                -4700.00, v_mixed, 10, 470.0000, 'security'
           FROM txn_headers h WHERE h.ledger_id = v_ledger AND h.payee = 'real';
    INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                             import_source)
         VALUES (gen_random_uuid(), v_ledger, 'manual', 'sell', 'later dust', v_day, v_day,
                 'moneydance_export');
    INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                          amount, security_id, quantity, unit_price, posting_role)
         SELECT gen_random_uuid(), h.id, v_ledger, v_acct, 0,
                0.07, v_mixed, -0.0001, 700.0000, 'security'
           FROM txn_headers h WHERE h.ledger_id = v_ledger AND h.payee = 'later dust';

    IF (SELECT seq FROM txn_headers WHERE ledger_id = v_ledger AND payee = 'later dust')
       <= (SELECT seq FROM txn_headers WHERE ledger_id = v_ledger AND payee = 'real') THEN
        RAISE EXCEPTION 'Premise: the dust trade must sort later by seq';
    END IF;

    SELECT price INTO v_got FROM fn_trade_execution_for_day(v_ledger, v_mixed, v_day);
    IF v_got IS DISTINCT FROM 470.0000 THEN
        RAISE EXCEPTION 'A later dust trade displaced the real trade: got % (expected 470.0000)', v_got;
    END IF;

    -- CASE 3 — a few hundredths of a share is still a price when its error is under
    -- the limit. And a sweep at par is untouched.
    INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at)
         VALUES (gen_random_uuid(), v_ledger, 'manual', 'buy', 'small', v_day + 1, v_day + 1);
    INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                          amount, security_id, quantity, unit_price, posting_role)
         SELECT gen_random_uuid(), h.id, v_ledger, v_acct, 0,
                -23.50, v_fund, 0.05, 470.0000, 'security'
           FROM txn_headers h WHERE h.ledger_id = v_ledger AND h.payee = 'small';
    SELECT price INTO v_got FROM fn_trade_execution_for_day(v_ledger, v_fund, v_day + 1);
    IF v_got IS DISTINCT FROM 470.0000 THEN
        RAISE EXCEPTION 'A 0.05-share buy at 470 did not price its day: got %', v_got;
    END IF;

    INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at)
         VALUES (gen_random_uuid(), v_ledger, 'manual', 'buy', 'sweep', v_day, v_day);
    INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                          amount, security_id, quantity, unit_price, posting_role)
         SELECT gen_random_uuid(), h.id, v_ledger, v_acct, 0,
                -250.00, v_mmkt, 250, 1.0, 'security'
           FROM txn_headers h WHERE h.ledger_id = v_ledger AND h.payee = 'sweep';
    SELECT price INTO v_got FROM fn_trade_execution_for_day(v_ledger, v_mmkt, v_day);
    IF v_got IS DISTINCT FROM 1.0000 THEN
        RAISE EXCEPTION 'A par money-market buy was excluded: got %', v_got;
    END IF;

    -- CASE 4 — the predicate, either side of the cut, and a sign-insensitive quantity
    -- (a sell is negative).
    IF fn_leg_price_is_precise(0.0001, 700, 4, 2) THEN
        RAISE EXCEPTION '0.0001 shares at 700 read as precise';
    END IF;
    IF fn_leg_price_is_precise(0.01, 470, 4, 2) THEN
        RAISE EXCEPTION '0.01 shares at 470 read as precise (error above 0.5%%)';
    END IF;
    IF NOT fn_leg_price_is_precise(0.0125, 470, 4, 2) THEN
        RAISE EXCEPTION '0.0125 shares at 470 read as imprecise (error below 0.5%%)';
    END IF;
    IF NOT fn_leg_price_is_precise(-12.5, 3.2, 4, 2) THEN
        RAISE EXCEPTION 'A negative quantity changed the verdict';
    END IF;
    IF fn_leg_price_is_precise(NULL, 470, 4, 2) OR fn_leg_price_is_precise(1, NULL, 4, 2)
       OR fn_leg_price_is_precise(1, 470, NULL, 2) OR fn_leg_price_is_precise(1, 470, 4, NULL) THEN
        RAISE EXCEPTION 'A NULL operand read as precise';
    END IF;
    -- The resolutions are the recorded ones. A security kept to eight places: a few
    -- thousandths of a unit at a high price is precise, and the same figures at four
    -- places are not.
    IF NOT fn_leg_price_is_precise(0.005, 20000, 8, 2) THEN
        RAISE EXCEPTION 'A small quantity of an 8-place security read as imprecise';
    END IF;
    IF fn_leg_price_is_precise(0.005, 20000, 4, 2) THEN
        RAISE EXCEPTION 'The same figures at 4 places read as precise';
    END IF;
    -- A currency with no minor unit: a whole unit at a low price passes at two places
    -- and not at none; one with three places passes where two do not.
    IF fn_leg_price_is_precise(1, 50, 4, 0) OR NOT fn_leg_price_is_precise(1, 50, 4, 2) THEN
        RAISE EXCEPTION 'The amount''s resolution did not follow the currency (0 places)';
    END IF;
    IF NOT fn_leg_price_is_precise(1, 1, 4, 3) OR fn_leg_price_is_precise(1, 1, 4, 2) THEN
        RAISE EXCEPTION 'The amount''s resolution did not follow the currency (3 places)';
    END IF;
    -- A trade of a share can still fail the test: it is the recorded figures, not the size.
    IF fn_leg_price_is_precise(1, 1, 4, 2) THEN
        RAISE EXCEPTION 'One share at a price of one read as precise at 2 places';
    END IF;

    -- CASE 6 — what the upgrade leaves for the check. The prices below are exactly what the
    -- earlier rule's writer stored (the derived price of the day's last execution, in the
    -- brokerage's currency); the migration under test has already run, so they are inserted.
    DECLARE
        v_dustonly uuid := gen_random_uuid();
        v_gone     uuid := gen_random_uuid();
        v_hdr      uuid;
    BEGIN
        INSERT INTO securities (id, ledger_id, ticker, name, is_active, share_decimals)
             VALUES (v_dustonly, v_ledger, 'DUST', 'A Fund Of Dust Days', TRUE, 4),
                    (v_gone,     v_ledger, 'GONE', 'A Fund Whose Trade Left', TRUE, 4);

        -- Dust alone on v_day, a trade-source price stored by the earlier rule; the next
        -- day carries a manual price on dust alone; a third day is a real execution.
        INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                 import_source)
             VALUES (gen_random_uuid(), v_ledger, 'manual', 'sell', 'dust a', v_day, v_day, 'moneydance_export'),
                    (gen_random_uuid(), v_ledger, 'manual', 'sell', 'dust b', v_day + 1, v_day + 1, 'moneydance_export'),
                    (gen_random_uuid(), v_ledger, 'manual', 'buy',  'real c', v_day + 2, v_day + 2, NULL);
        INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                              amount, security_id, quantity, unit_price, posting_role)
             SELECT gen_random_uuid(), h.id, v_ledger, v_acct, 0,
                    q.amt, v_dustonly, q.qty, q.px, 'security'
               FROM txn_headers h
               JOIN (VALUES ('dust a', 0.07, -0.0001, 700.0000),
                            ('dust b', 0.07, -0.0001, 700.0000),
                            ('real c', -4700.00, 10, 470.0000)) AS q(payee, amt, qty, px)
                 ON q.payee = h.payee
              WHERE h.ledger_id = v_ledger AND h.payee IN ('dust a', 'dust b', 'real c');
        INSERT INTO security_prices (id, ledger_id, security_id, price, currency_code,
                                     price_date, source)
             VALUES (gen_random_uuid(), v_ledger, v_dustonly, 700.0000, 'USD', v_day,     'trade'),
                    (gen_random_uuid(), v_ledger, v_dustonly, 650.0000, 'USD', v_day + 1, 'manual'),
                    (gen_random_uuid(), v_ledger, v_dustonly, 470.0000, 'USD', v_day + 2, 'trade');

        -- The mixed day: v_mixed's later dust (case 2) stored the dust price.
        INSERT INTO security_prices (id, ledger_id, security_id, price, currency_code,
                                     price_date, source)
             VALUES (gen_random_uuid(), v_ledger, v_mixed, 700.0000, 'USD', v_day, 'trade');

        -- A dust trade that is then hidden: no execution of any size stands behind its price.
        INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                 is_hidden, import_source)
             VALUES (gen_random_uuid(), v_ledger, 'manual', 'sell', 'dust gone', v_day, v_day,
                     TRUE, 'moneydance_export');
        INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                              amount, security_id, quantity, unit_price, posting_role)
             SELECT gen_random_uuid(), h.id, v_ledger, v_acct, 0,
                    0.07, v_gone, -0.0001, 700.0000, 'security'
               FROM txn_headers h WHERE h.ledger_id = v_ledger AND h.payee = 'dust gone';
        INSERT INTO security_prices (id, ledger_id, security_id, price, currency_code,
                                     price_date, source)
             VALUES (gen_random_uuid(), v_ledger, v_gone, 700.0000, 'USD', v_day, 'trade');

        -- The dust list: exactly the dust-only day's trade price (the manual one, the real
        -- day's, the mixed day's and the hidden trade's are not in it).
        SELECT count(*) INTO v_rows FROM fn_dust_trade_price_days(v_ledger);
        IF v_rows <> 1 THEN
            RAISE EXCEPTION 'The dust list holds % row(s), expected 1', v_rows;
        END IF;
        PERFORM 1 FROM fn_dust_trade_price_days(v_ledger) d
         WHERE d.security_id = v_dustonly AND d.price_date = v_day
           AND d.stored_price = 700.0000 AND d.account_id = v_acct;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The dust-only day is not in the dust list as stored';
        END IF;

        -- The advisory does not list the dust price a second time, and still lists the
        -- price whose trade is gone.
        IF EXISTS (SELECT 1 FROM fn_unbacked_price_dates(v_ledger, v_dustonly)) THEN
            RAISE EXCEPTION 'The advisory lists a price on a day of dust';
        END IF;
        PERFORM 1 FROM fn_unbacked_price_dates(v_ledger, v_gone) d WHERE d.price_date = v_day;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'A price with no trade left was dropped from the advisory';
        END IF;

        -- The mixed day is the check's ordinary value mismatch (the real trade's price),
        -- and not a dust finding.
        PERFORM 1 FROM fn_trade_price_check(v_ledger) c
         WHERE c.security_id = v_mixed AND c.price_date = v_day
           AND c.reason = 'value' AND c.expected_price = 470.0000
           AND c.stored_price = 700.0000;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'The mixed day is not a value mismatch to the real trade';
        END IF;

        -- Nothing here changed a price row: all five are still stored.
        SELECT count(*) INTO v_rows FROM security_prices
         WHERE security_id IN (v_dustonly, v_mixed, v_gone);
        IF v_rows <> 5 THEN
            RAISE EXCEPTION 'Expected 5 stored prices on the three securities, found %', v_rows;
        END IF;
    END;

    -- CASE 7 — the legs read the minor units of their own account's currency.
    DECLARE
        v_three uuid := gen_random_uuid();
        v_eight uuid := gen_random_uuid();
        v_typed uuid := gen_random_uuid();
        v_yen   uuid := gen_random_uuid();
        v_acct0 uuid := gen_random_uuid();
        v_acct3 uuid := gen_random_uuid();
        v_cp    uuid;
    BEGIN
        INSERT INTO accounts (id, ledger_id, name, account_type, currency_code,
                              opening_balance, is_active)
             VALUES (v_acct0, v_ledger, 'Brokerage Zero Places', 'investment', 'JPY', 0, TRUE),
                    (v_acct3, v_ledger, 'Brokerage Three Places', 'investment', 'KWD', 0, TRUE);
        INSERT INTO securities (id, ledger_id, ticker, name, is_active, share_decimals)
             VALUES (v_three, v_ledger, 'THRE', 'A Three Place Fund', TRUE, 4),
                    (v_yen,   v_ledger, 'YENF', 'A Zero Place Fund',  TRUE, 4);
        INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                 import_source)
             VALUES (gen_random_uuid(), v_ledger, 'manual', 'buy', 'three', v_day, v_day, 'moneydance_export'),
                    (gen_random_uuid(), v_ledger, 'manual', 'buy', 'yen',   v_day, v_day, 'moneydance_export');
        INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                              amount, security_id, quantity, unit_price, posting_role)
             SELECT gen_random_uuid(), h.id, v_ledger, q.acct, 0, q.amt, q.sec, q.qty, q.px, 'security'
               FROM txn_headers h
               JOIN (VALUES ('three', v_acct3, v_three, -1.000, 1::numeric, 1.0000::numeric),
                            ('yen',   v_acct0, v_yen,   -50,    1::numeric, 50.0000::numeric))
                    AS q(payee, acct, sec, amt, qty, px) ON q.payee = h.payee
              WHERE h.ledger_id = v_ledger AND h.payee IN ('three', 'yen');

        -- An imported trade of a security kept to eight places: a few thousandths of a unit
        -- at a high price is precise there (and is dust at four places); and a trade typed in
        -- Coffer of rounding size was not derived, so it is never dust.
        INSERT INTO securities (id, ledger_id, ticker, name, is_active, share_decimals)
             VALUES (v_eight, v_ledger, 'EGHT', 'An Eight Place Fund', TRUE, 8),
                    (v_typed, v_ledger, 'TYPD', 'A Typed Trade Fund',  TRUE, 4);
        INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                 import_source)
             VALUES (gen_random_uuid(), v_ledger, 'manual', 'buy', 'eight', v_day, v_day, 'moneydance_export'),
                    (gen_random_uuid(), v_ledger, 'manual', 'buy', 'typed', v_day, v_day, NULL);
        INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                              amount, security_id, quantity, unit_price, posting_role)
             SELECT gen_random_uuid(), h.id, v_ledger, v_acct, 0, q.amt, q.sec, q.qty, q.px, 'security'
               FROM txn_headers h
               JOIN (VALUES ('eight', v_eight, -100.00, 0.005::numeric,  20000.0000::numeric),
                            ('typed', v_typed, -0.07,   0.0001::numeric, 700.0000::numeric))
                    AS q(payee, sec, amt, qty, px) ON q.payee = h.payee
              WHERE h.ledger_id = v_ledger AND h.payee IN ('eight', 'typed');
        SELECT price INTO v_got FROM fn_trade_execution_for_day(v_ledger, v_eight, v_day);
        IF v_got IS DISTINCT FROM 20000.0000 THEN
            RAISE EXCEPTION 'An imported 8-place security''s small trade did not price its day: %', v_got;
        END IF;
        IF fn_leg_price_is_precise(0.005, 20000, 4, 2) THEN
            RAISE EXCEPTION 'The same figures at 4 places read as precise';
        END IF;
        SELECT price INTO v_got FROM fn_trade_execution_for_day(v_ledger, v_typed, v_day);
        IF v_got IS DISTINCT FROM 700.0000 THEN
            RAISE EXCEPTION 'A trade typed in Coffer was read as dust: %', v_got;
        END IF;

        -- A share at a price of one passes at three places, as it does not at two.
        SELECT price INTO v_got FROM fn_trade_execution_for_day(v_ledger, v_three, v_day);
        IF v_got IS DISTINCT FROM 1.0000 THEN
            RAISE EXCEPTION 'A 3-place currency trade that passes at its resolution did not price its day: %', v_got;
        END IF;
        -- A whole unit at a low price in a currency with no minor unit does not.
        SELECT price INTO v_got FROM fn_trade_execution_for_day(v_ledger, v_yen, v_day);
        IF v_got IS NOT NULL THEN
            RAISE EXCEPTION 'A 0-place currency trade of rounding size priced its day: %', v_got;
        END IF;

        -- A price stored by the earlier rule from the 3-place trade is no finding.
        INSERT INTO security_prices (id, ledger_id, security_id, price, currency_code,
                                     price_date, source)
             VALUES (gen_random_uuid(), v_ledger, v_three, 1.0000, 'KWD', v_day, 'trade'),
                    (gen_random_uuid(), v_ledger, v_eight, 20000.0000, 'USD', v_day, 'trade'),
                    (gen_random_uuid(), v_ledger, v_typed, 700.0000, 'USD', v_day, 'trade'),
                    (gen_random_uuid(), v_ledger, v_yen, 50.0000, 'JPY', v_day, 'trade');
        IF EXISTS (SELECT 1 FROM fn_dust_trade_price_days(v_ledger) d
                    WHERE d.security_id IN (v_eight, v_typed)) THEN
            RAISE EXCEPTION 'A price from an 8-place or a typed trade was listed as set by dust';
        END IF;
        IF EXISTS (SELECT 1 FROM fn_dust_trade_price_days(v_ledger) d WHERE d.security_id = v_three) THEN
            RAISE EXCEPTION 'A price from a 3-place currency''s trade was listed as set by dust';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM fn_dust_trade_price_days(v_ledger) d WHERE d.security_id = v_yen) THEN
            RAISE EXCEPTION 'A price from a 0-place currency''s rounding-size trade was not listed';
        END IF;

        -- A dust day with a ShrsIn leg on it: the share movement is no execution, so the
        -- day's only execution is the dust, and the price is listed once.
        v_cp := gen_random_uuid();
        INSERT INTO txn_headers (id, ledger_id, origin, action, payee, posted_at, created_at,
                                 provider_raw_payload)
             VALUES (v_cp, v_ledger, 'manual', 'buyx', 'shrsin', v_day, v_day,
                     '{"qif_invst_action": "ShrsIn"}'::jsonb);
        INSERT INTO txn_legs (id, header_id, ledger_id, account_id, posting_index,
                              amount, security_id, quantity, unit_price, posting_role)
             VALUES (gen_random_uuid(), v_cp, v_ledger, v_acct, 0, 5000.00, v_yen, 100, 50.0000, 'security');
        IF (SELECT count(*) FROM fn_dust_trade_price_days(v_ledger) d WHERE d.security_id = v_yen) <> 1 THEN
            RAISE EXCEPTION 'A ShrsIn on a dust day changed the dust list';
        END IF;
    END;

    RAISE NOTICE 'verify_dust_trades_price_no_day: 7 cases OK';
END;
$$;

ROLLBACK;
