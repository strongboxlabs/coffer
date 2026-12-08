-- =============================================================================
-- 314 — an imported trade too small for its recorded figures to give its price prices no day
-- =============================================================================
--
-- WHY
-- ---
-- The Moneydance importer does not read a trade's unit price; it derives it:
-- |amount| / |quantity|, from a quantity the export holds as whole units of the
-- security's last decimal place (securities.share_decimals) and an amount held to the
-- minor units of the brokerage's currency (currency_minor_units, migration 301). On a
-- trade of a few units in the last place of the quantity that arithmetic is dominated by
-- rounding: the derived price can be a large multiple of the security's real price, and
-- it was stored as the day's trade-source price. Valuation reads the latest price on or
-- before its as-of date, so every month-end from that day until the next real quote
-- carried the wrong price into net worth history, holdings, allocation and returns.
--
-- THE RULE
-- --------
-- A leg whose unit price was DERIVED prices a day only when that price is precise enough
-- to be an observation. The worst-case relative error of amount / quantity, given the
-- rounding resolution of each operand (half a unit in the last place of the security's
-- share_decimals for the quantity, half a minor unit of the amount's currency for the
-- amount, the amount being quantity * price), is
--
--     q_res / |quantity|  +  a_res / (|quantity| * price)
--
-- The leg prices a day only when that is under one half of one percent. The function
-- states it without a division, so no evaluation order can divide by zero. The two
-- resolutions are the RECORDED ones, never constants: the quantity's from the security,
-- the amount's from the currency of the brokerage that made the trade
-- (fn_trade_currency, migration 274: the importer scales the amount by the brokerage, and
-- the holdings account's own currency is never read, as it can drift from the brokerage's).
--
-- A price that was not derived is never subject to it: a trade entered in Coffer takes
-- the price its user typed, and a trade ingested from an OFX or QIF file takes the file's
-- unit price, so rounding cannot have distorted it. The only derivation by division is
-- the Moneydance importer's, and the one thing that marks its trades is
-- txn_headers.import_source = 'moneydance_export', which every trade it writes carries.
-- A trade of an imported header that was edited afterwards keeps that marker and so
-- still counts as derived: nothing in the row says its price was retyped, and the
-- consequence of the call is the safe one (a day not priced, ADR-0084 D6).
--
-- Two predicates, one rule. fn_leg_is_execution (new) is what fn_leg_prices_a_day
-- (migration 238) was: whether a leg is an execution at all. fn_leg_prices_a_day is that
-- AND, for a derived price, fn_leg_price_is_precise. It now takes the header's
-- import_source, the security's share_decimals and the amount's minor units, so each
-- statement of the rule reads them and is re-issued here: fn_trade_day_executions (the
-- rule and the accounts the writers lock), fn_trade_price_check (the checker) and
-- fn_last_trade_price (the valuation fallback to the last trade); the importer's seed
-- states them in its own SQL. The four-argument fn_leg_prices_a_day is DROPPED, so a
-- caller not re-issued fails instead of keeping a constant resolution. A dust trade is
-- still a trade for holdings and cost basis; it only stops being a price.
-- fn_leg_is_execution exists so the two places that must tell a trade too small to price
-- a day from no trade (below) can.
--
-- EXISTING INSTALLS
-- -----------------
-- THIS MIGRATION DELETES AND REWRITES NO PRICE (ADR-0084 D4, "No more DELETEs in
-- migrations"). It only changes the rule. What the new rule leaves behind is reported
-- by the consistency check ("Prices from trades") and fixed by its repair:
--
--   * A day on which every execution is too small and a trade-source price stands: the
--     price is not derived by any execution, and not unbacked either (a trade stands
--     behind the day). fn_dust_trade_price_days (new) lists it; the check reports it as a
--     price "set by a trade too small to set one", and the repair removes it, so the day
--     takes the previous price, as it did before the trade existed. The unbacked-price
--     advisory (fn_unbacked_price_dates, redefined here) does not list it, so it does not
--     appear twice. A price whose trades are all gone stays in the advisory, as before.
--
--   * A day with a real execution and a too-small one, where the small one sorted later
--     by seq and won: the stored price now disagrees with the rule, which the check
--     already reports as a trade-price value mismatch, and the repair writes the price
--     of the real execution.
--
-- A fetch, manual, import or simplefin price on any such day is untouched by both.
-- =============================================================================

BEGIN;

CREATE FUNCTION fn_leg_price_is_precise(
    p_quantity       numeric,
    p_unit_price     numeric,
    p_share_decimals integer,
    p_minor_units    integer)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_quantity IS NOT NULL AND p_unit_price IS NOT NULL
       AND p_share_decimals IS NOT NULL AND p_minor_units IS NOT NULL
       AND 0.5 * power(10::numeric, -p_share_decimals) * p_unit_price
         + 0.5 * power(10::numeric, -p_minor_units)
           < 0.005 * abs(p_quantity) * p_unit_price;
$$;

COMMENT ON FUNCTION fn_leg_price_is_precise(numeric, numeric, integer, integer) IS
    'Mig 314. Whether a price derived as amount / quantity is within one half of one '
    'percent of the true price given the recorded resolutions: the quantity to '
    'share_decimals places, the amount to minor_units places. Worst-case relative '
    'error q_res/|quantity| + a_res/(|quantity|*price) < 0.005, as the cross-multiplied '
    'form, with each resolution half a unit in its last place. False for a trade of a '
    'few units in the last place of the quantity, whose derived price is rounding. Asked '
    'of a derived price only (fn_leg_prices_a_day).';

GRANT EXECUTE ON FUNCTION fn_leg_price_is_precise(numeric, numeric, integer, integer)
    TO coffer_app, coffer_service;

-- Migration 238's rule, unchanged: is this leg an execution, whatever its price's precision.
CREATE FUNCTION fn_leg_is_execution(
    p_quantity        numeric,
    p_unit_price      numeric,
    p_action          text,
    p_provider_action text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_quantity   IS NOT NULL AND p_quantity   <> 0
       AND p_unit_price IS NOT NULL AND p_unit_price > 0
       -- An execution, and nothing else (migration 238).
       AND coalesce(p_action, '') IN ('buy', 'buyx', 'sell', 'sellx',
                                      'dividend_reinvest')
       AND coalesce(p_provider_action, '') NOT IN ('ShrsIn', 'ShrsOut');
$$;

COMMENT ON FUNCTION fn_leg_is_execution(numeric, numeric, text, text) IS
    'Mig 314. Whether a security leg is an execution: an allow-list, buy/buyx/sell/sellx/'
    'dividend_reinvest, minus the Moneydance ShrsIn/ShrsOut that map onto them, with a '
    'quantity and a positive price. Says nothing of the price''s precision '
    '(fn_leg_price_is_precise); fn_leg_prices_a_day is both.';

GRANT EXECUTE ON FUNCTION fn_leg_is_execution(numeric, numeric, text, text)
    TO coffer_app, coffer_service;

-- The rule's statements run as the service role too (the importer's seed reads the
-- same function), and migration 301 granted this one to the app role alone.
GRANT EXECUTE ON FUNCTION currency_minor_units(text) TO coffer_service;

-- (Migration 301's comment on currency_minor_units names two users; the trade-price rule
-- reads it too since this migration. That comment is migration 301's and is not restated.)

-- The accounts the rule reads the currency of are those of every execution of a day that
-- can be asked, whether or not it prices the day: the rule reads fn_trade_currency for each
-- one (migration 314), so a dust leg's brokerage is read as well as a pricing leg's. The
-- writers lock these (fn_lock_trade_price_accounts), so migration 274's account is true again.
CREATE OR REPLACE FUNCTION fn_trade_price_accounts(
    p_ledger_id uuid, p_security_ids uuid[], p_days date[])
RETURNS TABLE (account_id uuid)
LANGUAGE sql
STABLE
AS $$
    SELECT DISTINCT c.account_id
    FROM unnest(p_security_ids, p_days) AS k(security_id, on_day)
    CROSS JOIN LATERAL (
        SELECT l.account_id
        FROM txn_legs l
        JOIN live_txn_headers h ON h.id = l.header_id
        WHERE l.ledger_id    = p_ledger_id
          AND l.security_id  = k.security_id
          AND (h.posted_at AT TIME ZONE 'UTC')::date = k.on_day
          AND h.is_hidden    = FALSE
          AND h.is_merged_into IS NULL
          AND fn_leg_is_execution(l.quantity, l.unit_price, h.action,
                                  h.provider_raw_payload->>'qif_invst_action')
    ) d
    CROSS JOIN LATERAL fn_trade_currency_accounts(d.account_id) c;
$$;

COMMENT ON FUNCTION fn_trade_price_accounts(uuid, uuid[], date[]) IS
    'Mig 274, 314. Every account whose currency the trade-price rule can read for the given '
    '(security, UTC day) pairs, the arrays read in step: for each EXECUTION of each day '
    '(fn_leg_is_execution, whether or not it prices the day, since mig 314 reads the '
    'brokerage''s currency of every one for the precision test), the accounts '
    'fn_trade_currency chooses among. A superset of those of fn_trade_day_executions. What '
    'every writer of a trade price into a committed ledger, or of a currency the rule reads, '
    'locks before it reads (fn_lock_trade_price_accounts).';

COMMENT ON FUNCTION fn_trade_day_executions(uuid, uuid, date) IS
    'Mig 274, 314. The executions of a security on a UTC day that the trade-price rule picks '
    'from (fn_leg_prices_a_day; hidden, merged and template headers are not trades, as '
    'for fn_last_trade_price), with what the pick orders by. Read by the rule '
    '(fn_trade_execution_for_day). fn_trade_price_accounts reads every execution instead '
    '(mig 314), a superset, so the accounts locked cover every line this function reads a '
    'currency for.';

-- Every statement of the rule is re-issued below; none may keep the four-argument form.
DROP FUNCTION fn_leg_prices_a_day(numeric, numeric, text, text);

CREATE FUNCTION fn_leg_prices_a_day(
    p_quantity        numeric,
    p_unit_price      numeric,
    p_action          text,
    p_provider_action text,
    p_import_source   text,
    p_share_decimals  integer,
    p_minor_units     integer)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT fn_leg_is_execution(p_quantity, p_unit_price, p_action, p_provider_action)
       -- A price derived by division (the Moneydance importer's, which stamps its headers
       -- import_source = 'moneydance_export') must be precise enough to be an observation
       -- at the resolutions its figures were recorded at (migration 314). A price typed in
       -- Coffer, or read from an OFX or QIF file, was not derived and is taken as it is.
       AND (p_import_source IS DISTINCT FROM 'moneydance_export'
            OR fn_leg_price_is_precise(p_quantity, p_unit_price, p_share_decimals, p_minor_units));
$$;

COMMENT ON FUNCTION fn_leg_prices_a_day(numeric, numeric, text, text, text, integer, integer) IS
    'Whether a security leg is a genuine price observation: an execution '
    '(fn_leg_is_execution, an allow-list, migration 238) and, when its price was derived '
    'by division (import_source moneydance_export), one that is precise '
    '(fn_leg_price_is_precise, mig 314: an imported trade too small for its recorded '
    'figures prices no day), given the security''s share_decimals and the minor units of '
    'the brokerage''s currency that made the trade (fn_trade_currency). Anything not named prices no day until it is '
    'named there. Fails closed on purpose: a missing price is a stale valuation, a wrong '
    'one silently mis-values a holding.';

GRANT EXECUTE ON FUNCTION fn_leg_prices_a_day(numeric, numeric, text, text, text, integer, integer)
    TO coffer_app, coffer_service;

-- Migration 274's body, with the rule's three recorded inputs.
CREATE OR REPLACE FUNCTION fn_trade_day_executions(
    p_ledger_id uuid, p_security_id uuid, p_day date)
RETURNS TABLE (leg_id uuid, account_id uuid, price numeric, seq bigint, value numeric)
LANGUAGE sql
STABLE
AS $$
    SELECT l.id, l.account_id, round(l.unit_price, 4), h.seq, abs(l.amount)
    FROM txn_legs l
    JOIN live_txn_headers h ON h.id = l.header_id
    JOIN securities s ON s.id = l.security_id
    CROSS JOIN LATERAL fn_trade_currency(l.account_id) tc
    WHERE l.ledger_id    = p_ledger_id
      AND l.security_id  = p_security_id
      AND (h.posted_at AT TIME ZONE 'UTC')::date = p_day
      -- A hidden or merged-away row is no trade, as for fn_last_trade_price.
      AND h.is_hidden    = FALSE
      AND h.is_merged_into IS NULL
      AND fn_leg_prices_a_day(l.quantity, l.unit_price, h.action,
                              h.provider_raw_payload->>'qif_invst_action',
                              h.import_source, s.share_decimals,
                              currency_minor_units(tc.currency_code));
$$;

-- Migration 274's body, with the rule's three recorded inputs.
CREATE OR REPLACE FUNCTION fn_trade_price_check(p_ledger_id uuid)
RETURNS TABLE (
    security_id       uuid,
    price_date        date,
    expected_price    numeric,
    stored_price      numeric,
    stored_source     text,
    reason            text,
    account_id        uuid,
    header_id         uuid,
    expected_currency text,
    stored_currency   text
)
LANGUAGE sql
STABLE
AS $$
    WITH expected AS (
        SELECT DISTINCT ON (l.security_id, (h.posted_at AT TIME ZONE 'UTC')::date)
               l.security_id,
               (h.posted_at AT TIME ZONE 'UTC')::date AS price_date,
               round(l.unit_price, 4)                 AS price,
               l.account_id,
               h.id                                   AS header_id
        FROM txn_legs l
        JOIN live_txn_headers h ON h.id = l.header_id
        JOIN securities s ON s.id = l.security_id
        CROSS JOIN LATERAL fn_trade_currency(l.account_id) tc
        WHERE l.ledger_id = p_ledger_id
          AND l.security_id IS NOT NULL
          -- The rule's own filter (fn_trade_execution_for_day), stated set-wide.
          AND h.is_hidden = FALSE
          AND h.is_merged_into IS NULL
          AND fn_leg_prices_a_day(l.quantity, l.unit_price, h.action,
                                  h.provider_raw_payload->>'qif_invst_action',
                                  h.import_source, s.share_decimals,
                                  currency_minor_units(tc.currency_code))
        ORDER BY l.security_id,
                 (h.posted_at AT TIME ZONE 'UTC')::date,
                 h.seq DESC, abs(l.amount) DESC, l.id DESC
    )
    SELECT e.security_id,
           e.price_date,
           e.price,
           p.price,
           p.source,
           CASE
               WHEN p.security_id IS NULL THEN 'missing'
               WHEN p.source IN ('import', 'simplefin', 'trade')
                    AND (p.price <> e.price OR p.currency_code <> a.currency_code) THEN 'value'
               ELSE NULL
           END AS reason,
           e.account_id,
           e.header_id,
           a.currency_code,
           p.currency_code
    FROM expected e
    -- The currency of the brokerage that made the picked trade (fn_trade_currency, the
    -- rule's), joined after the pick: one row per day.
    CROSS JOIN LATERAL fn_trade_currency(e.account_id) a
    LEFT JOIN security_prices p
           ON p.security_id = e.security_id
          AND p.price_date  = e.price_date;
$$;

-- Migration 281's body, with the rule's three recorded inputs.
CREATE OR REPLACE FUNCTION public.fn_last_trade_price(p_ledger_id uuid, p_security_id uuid, p_as_of timestamp with time zone)
 RETURNS TABLE(price numeric, traded_at timestamp with time zone, currency_code text)
 LANGUAGE sql
 STABLE PARALLEL SAFE
AS $function$
SELECT t.price,
       t.traded_at,
       -- The currency migration 274 writes a trade price in: the brokerage's that made
       -- the trade, read for the one picked line only.
       (SELECT c.currency_code FROM fn_trade_currency(t.account_id) c) AS currency_code
  FROM (
      SELECT round(l.unit_price, 4) AS price,
             h.posted_at            AS traded_at,
             l.account_id
        FROM txn_legs l
        JOIN live_txn_headers h ON h.id = l.header_id
        JOIN securities s ON s.id = l.security_id
        CROSS JOIN LATERAL fn_trade_currency(l.account_id) tc
       WHERE l.ledger_id    = p_ledger_id
         AND l.security_id  = p_security_id
         AND h.posted_at   <= p_as_of
         AND h.is_hidden    = FALSE
         AND h.is_merged_into IS NULL
         -- What ADR-0084 lets price a day: an execution, never a share movement.
         AND fn_leg_prices_a_day(l.quantity, l.unit_price, h.action,
                                 h.provider_raw_payload->>'qif_invst_action',
                                 h.import_source, s.share_decimals,
                                 currency_minor_units(tc.currency_code))
       -- ADR-0084's total order (mig 234), behind the date: the latest trade, and within
       -- a header the largest leg, so the answer cannot vary between runs.
       ORDER BY h.posted_at DESC, h.seq DESC, abs(l.amount) DESC, l.id DESC
       LIMIT 1) t;
$function$;

-- The advisory's dates (migration 274's body). A day with an execution of any size is
-- not "unbacked": a price on a day of trades too small to price it is the consistency
-- check's finding, not an advisory (migration 314), so it is listed once. A price whose
-- trades are all gone still is.
CREATE OR REPLACE FUNCTION fn_unbacked_price_dates(
    p_ledger_id uuid, p_security_id uuid)
RETURNS TABLE (price_date date)
LANGUAGE sql
STABLE
AS $$
    WITH derived AS (
        SELECT DISTINCT (h.posted_at AT TIME ZONE 'UTC')::date AS d
        FROM txn_legs l
        JOIN live_txn_headers h ON h.id = l.header_id
        WHERE l.ledger_id   = p_ledger_id
          AND l.security_id = p_security_id
          -- The rule's own filter (fn_trade_execution_for_day), in one pass; a trade too
          -- small to price its day is still a trade standing behind it.
          AND h.is_hidden = FALSE
          AND h.is_merged_into IS NULL
          AND fn_leg_is_execution(l.quantity, l.unit_price, h.action,
                                  h.provider_raw_payload->>'qif_invst_action')
    )
    SELECT p.price_date
    FROM security_prices p
    WHERE p.ledger_id   = p_ledger_id
      AND p.security_id = p_security_id
      AND p.source = 'trade'
      AND NOT EXISTS (SELECT 1 FROM derived d WHERE d.d = p.price_date);
$$;

COMMENT ON FUNCTION fn_unbacked_price_dates(uuid, uuid) IS
    'Mig 314. Dates on which this security has a trade-source price and no execution of '
    'any size on the day (hidden, merged and template headers are not trades). One pass '
    'over the security''s legs: a per-row test rescans them once per price row, a cost '
    'that grows with the length of the price history. A day whose executions are all '
    'too small to price it is not here: the consistency check reports that price '
    '(fn_dust_trade_price_days, ADR-0084 D7). '
    'Advisory: such a price may still be correct (ADR-0084 D4).';

-- Kind A of the check's "Prices from trades": a trade-source price on a day whose
-- executions exist and NONE of which prices the day. fn_trade_price_check cannot see it
-- (it reads the days the rule prices), nor can the advisory (a trade stands behind the
-- day), so this reads the executions and asks the rule of each at the recorded
-- resolutions. account_id is the account of the day's last execution, for naming it in
-- the finding.
CREATE FUNCTION fn_dust_trade_price_days(p_ledger_id uuid)
RETURNS TABLE (
    security_id     uuid,
    price_date      date,
    stored_price    numeric,
    stored_currency text,
    account_id      uuid
)
LANGUAGE sql
STABLE
AS $$
    WITH days AS (
        SELECT l.security_id,
               (h.posted_at AT TIME ZONE 'UTC')::date AS d,
               bool_or(fn_leg_prices_a_day(l.quantity, l.unit_price, h.action,
                                           h.provider_raw_payload->>'qif_invst_action',
                                           h.import_source, s.share_decimals,
                                           currency_minor_units(tc.currency_code))) AS prices,
               (array_agg(l.account_id ORDER BY h.seq DESC, abs(l.amount) DESC, l.id DESC))[1]
                   AS account_id
        FROM txn_legs l
        JOIN live_txn_headers h ON h.id = l.header_id
        JOIN securities s ON s.id = l.security_id
        CROSS JOIN LATERAL fn_trade_currency(l.account_id) tc
        WHERE l.ledger_id = p_ledger_id
          AND l.security_id IS NOT NULL
          AND h.is_hidden = FALSE
          AND h.is_merged_into IS NULL
          AND fn_leg_is_execution(l.quantity, l.unit_price, h.action,
                                  h.provider_raw_payload->>'qif_invst_action')
        GROUP BY l.security_id, (h.posted_at AT TIME ZONE 'UTC')::date
    )
    SELECT p.security_id, p.price_date, p.price, p.currency_code, g.account_id
    FROM days g
    JOIN security_prices p
      ON p.ledger_id   = p_ledger_id
     AND p.security_id = g.security_id
     AND p.price_date  = g.d
    WHERE p.source = 'trade'
      AND NOT g.prices;
$$;

COMMENT ON FUNCTION fn_dust_trade_price_days(uuid) IS
    'Mig 314. Every trade-source price on a day whose executions exist and none of which '
    'prices the day: each is an imported trade too small for its recorded figures '
    '(fn_leg_prices_a_day false at the security''s share_decimals and the minor units of '
    'the brokerage''s currency), with the account of the day''s last execution. The '
    'consistency check reports each ("price set by a trade too small to set one"), and '
    'the trade-price repair removes it so the day takes the previous price (ADR-0084 D7). '
    'Only trade-source rows: a manual, fetch, import or simplefin price is never listed.';

GRANT EXECUTE ON FUNCTION fn_dust_trade_price_days(uuid) TO coffer_app, coffer_service;

COMMIT;
