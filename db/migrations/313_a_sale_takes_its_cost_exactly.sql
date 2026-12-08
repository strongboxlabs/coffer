-- =============================================================================
-- 313 — a sale's cost is taken exactly, and the lot preview reads the walk's own cost
-- =============================================================================
--
-- WHY
-- ---
-- 1. holdings_fifo_walk kept a bought lot's cost per share as one quotient, the amount
--    over the shares at the scale Postgres gives a division (about 16 significant
--    digits), and priced each take of a sale as its shares times that quotient. A take
--    whose exact cost lands on half a minor unit (half a lot of an odd-cent basis) then
--    came out a hair either side of the half, and the cost basis sold rounded whichever
--    way the quotient's last digit fell, not half away from zero (ADR-0114 D15).
-- 2. holdings_fifo_open_lots answered each lot's cost rounded at 12 places, so a sale's
--    preview totalled a basis a minor unit off the one the save stored where a large take
--    of a cost running past 12 places landed near half a minor unit.
-- 3. Answered unrounded, a cost can carry more digits than a C# decimal holds (a
--    fractional cost after a large split carries the division's long scale through every
--    later one), and the read would throw rather than answer.
--
-- WHAT CHANGES
-- ------------
--   1. holdings_fifo_walk, the body migration 312 left, with these edits and nothing
--      else: beside each lot it keeps that lot's cost exactly, as the amount (with a
--      folded fee) and the shares it was bought for, or a moved lot's carried cost over
--      one, the shares scaled by every split since; a take's cost is its shares times
--      that amount over those shares, multiplied before the one division. A cost that is
--      exact (one that lands on half a minor unit always is) is exact; one that does not
--      end is carried at the division's scale, as before. Every take of a sale, its
--      long-term share and its lots (o_gain_lots) are priced this way. The lot itself,
--      its shares and the cost it is shown at (unit_cost) are unchanged. Signature
--      unchanged, so it is replaced in place.
--   2. holdings_fifo_open_lots answers two costs: unit_cost, the walk's own, unrounded
--      unless it carries more than 28 significant digits, when it is rounded to 28 (only
--      its last places past what a C# decimal holds), the cost a sale's preview prices
--      at; and lot_unit_cost, at 12 places, the figure every planner of a transfer of
--      shares and the Transfer lots finding read before (unit_cost then), the places a
--      moved lot's cost is stored at. Its result columns change, so it is dropped and
--      created again.
--
-- No row is written. A realized gain the app stored before this, whose cost landed on
-- half a minor unit and rounded the other way, differs from the walk by that minor unit
-- until its position is next recomputed: the consistency check's realized-gains finding
-- lists it, and its Repair writes the walk's figure.
--
-- DETERMINISTIC. Functions only: no clock, no session setting, no data.
--
-- RERUNNABLE OVER ITS OWN RESULT. The walk is replaced in place; the open-lots read is
-- dropped if it exists and created again.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) The walk.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.holdings_fifo_walk(p_account_id uuid, p_security_id uuid, p_as_of timestamp with time zone DEFAULT NULL::timestamp with time zone, p_exclude_header_id uuid DEFAULT NULL::uuid, p_before_header_id uuid DEFAULT NULL::uuid, p_before_leg_id uuid DEFAULT NULL::uuid, OUT o_quantity numeric, OUT o_cost_basis numeric, OUT o_lots holdings_fifo_lot[], OUT o_gains holdings_fifo_gain[], OUT o_shortfall numeric, OUT o_gain_lots holdings_fifo_gain_lot[])
 RETURNS record
 LANGUAGE plpgsql
 STABLE PARALLEL SAFE
AS $function$
DECLARE
    v_include_fees BOOLEAN;
    v_event        RECORD;
    v_fee          NUMERIC;
    v_remaining    NUMERIC;
    v_consumed     NUMERIC;
    v_take         NUMERIC;
    v_proceeds     NUMERIC;
    v_i            INT;
    v_n            INT;
    v_lot          holdings_fifo_lot;
    -- ADR-0064 ST/LT split (mig 169), accumulated per sell.
    v_consumed_lt  NUMERIC;
    v_qty_lt       NUMERIC;
    v_consumed_qty NUMERIC;
    v_proceeds_lt  NUMERIC;
    -- mig 282: the lots one disposal consumed, kept only when it is a sale.
    v_takes        holdings_fifo_gain_lot[];
    -- mig 313: each lot's cost per share exactly, as v_cost_num[i] / v_cost_den[i] for
    -- o_lots[i]: a buy's amount (and fee) over its shares, a moved lot's carried cost over
    -- one, the shares scaled by every split since. A take's cost is take × num / den,
    -- multiplied first, so a cost that is exact is exact; unit_cost, the quotient, is
    -- kept only for the lot as shown.
    v_cost_num     NUMERIC[];
    v_cost_den     NUMERIC[];
    v_num          NUMERIC;
    v_den          NUMERIC;
    v_take_cost    NUMERIC;
BEGIN
    v_cost_num   := ARRAY[]::NUMERIC[];
    v_cost_den   := ARRAY[]::NUMERIC[];
    o_quantity   := 0;
    o_cost_basis := 0;
    o_lots       := ARRAY[]::holdings_fifo_lot[];
    o_gains      := ARRAY[]::holdings_fifo_gain[];
    o_shortfall  := 0;
    o_gain_lots  := ARRAY[]::holdings_fifo_gain_lot[];

    -- Does this brokerage fold trade commissions into basis (mig 056)?
    SELECT COALESCE(b.is_trade_commission, FALSE)
    INTO v_include_fees
    FROM accounts b
    WHERE b.holdings_account_id = p_account_id;
    v_include_fees := COALESCE(v_include_fees, FALSE);

    FOR v_event IN
        SELECT e.*
        FROM (
            SELECT 'leg'::TEXT AS kind,
                   hd.posted_at AS event_at,
                   hd.action    AS action,
                   l.id         AS leg_id,
                   l.header_id,
                   l.amount,
                   l.quantity,
                   NULL::NUMERIC AS ratio,
                   -- mig 309: a transfer of shares leaving the position sorts after
                   -- every other event at its instant.
                   CASE WHEN l.quantity > 0 THEN 1
                        WHEN hd.action = 'transfer_shares' THEN 3
                        ELSE 2 END AS sort_class,
                   l.carried_acquired_at,
                   l.carried_unit_cost
            FROM txn_legs l
            JOIN live_txn_headers hd ON hd.id = l.header_id   -- excludes recurring templates (mig 124)
            WHERE l.security_id = p_security_id
              AND l.account_id  = p_account_id
              AND l.quantity   IS NOT NULL
              AND hd.is_hidden  = FALSE
              AND hd.is_merged_into IS NULL                   -- mig 163
              AND (p_as_of IS NULL OR hd.posted_at <= p_as_of)
              AND (p_exclude_header_id IS NULL OR l.header_id <> p_exclude_header_id)  -- mig 256
              AND (p_before_header_id IS NULL OR l.header_id <> p_before_header_id)    -- mig 309

            UNION ALL

            SELECT 'split'::TEXT, ss.split_at, NULL::TEXT, NULL::UUID, NULL::UUID,
                   NULL::NUMERIC, NULL::NUMERIC, ss.ratio, 0, NULL::TIMESTAMPTZ, NULL::NUMERIC
            FROM security_splits ss
            WHERE ss.security_id = p_security_id
              AND (p_as_of IS NULL OR ss.split_at <= p_as_of)
        ) e
        -- mig 309: where a transfer of shares stands. At its instant, every event that
        -- sorts before it: each split, acquisition and other disposal, and each transfer
        -- whose header sorts before its own.
        WHERE (p_before_header_id IS NULL
               OR p_as_of IS NULL
               OR e.event_at < p_as_of
               OR e.sort_class < 3
               OR e.header_id < p_before_header_id)
          -- mig 312: where a disposal that is not a transfer stands. At its instant, each
          -- split and acquisition, and each other such disposal whose leg sorts before
          -- its own; no transfer, which sorts after every one of them.
          AND (p_before_leg_id IS NULL
               OR p_as_of IS NULL
               OR e.event_at < p_as_of
               OR e.sort_class < 2
               OR (e.sort_class = 2 AND e.leg_id < p_before_leg_id))
        ORDER BY e.event_at, e.sort_class,
                 CASE WHEN e.sort_class = 3 THEN e.header_id END,
                 e.leg_id
    LOOP
        IF v_event.kind = 'split' THEN
            o_quantity := o_quantity * v_event.ratio;
            -- Quantity scales up, unit_cost down, so lot COST is unchanged — required
            -- where basis = Σ open-lot cost (ADR-0064).
            FOR v_i IN 1 .. COALESCE(array_length(o_lots, 1), 0) LOOP
                IF NOT o_lots[v_i].is_closed THEN
                    o_lots[v_i].quantity := o_lots[v_i].quantity * v_event.ratio;
                    IF v_event.ratio <> 0 THEN
                        o_lots[v_i].unit_cost := o_lots[v_i].unit_cost / v_event.ratio;
                        -- mig 313: the exact cost's shares scale with the split.
                        v_cost_den[v_i] := v_cost_den[v_i] * v_event.ratio;
                    END IF;
                END IF;
            END LOOP;

        ELSIF v_event.quantity > 0 THEN
            v_lot.leg_id    := v_event.leg_id;
            v_lot.quantity  := v_event.quantity;
            v_lot.is_closed := FALSE;
            IF v_event.action = 'transfer_shares' AND v_event.carried_acquired_at IS NOT NULL THEN
                -- mig 309: a lot moved in kind keeps its purchase instant and its cost
                -- (ADR-0065 D2), so the basis the source gave up is the basis it brings.
                v_lot.unit_cost   := v_event.carried_unit_cost;
                v_lot.acquired_at := v_event.carried_acquired_at;
                o_cost_basis := o_cost_basis + v_event.quantity * v_event.carried_unit_cost;
                v_num := v_event.carried_unit_cost;
                v_den := 1;
            ELSE
                -- Buy / reinvest: one new lot, cost including the fee when folded.
                IF v_include_fees THEN
                    v_fee := COALESCE((
                        SELECT SUM(fl.amount) FROM txn_legs fl
                        WHERE fl.header_id = v_event.header_id
                          AND fl.posting_role = 'fee' AND fl.amount > 0), 0);
                ELSE
                    v_fee := 0;
                END IF;
                v_lot.unit_cost   := (v_event.amount + v_fee) / v_event.quantity;
                v_lot.acquired_at := v_event.event_at;
                o_cost_basis := o_cost_basis + v_event.amount + v_fee;
                v_num := v_event.amount + v_fee;
                v_den := v_event.quantity;
            END IF;

            -- mig 309: the lots stay in the order a disposal consumes them, purchase
            -- instant then arrival. A lot bought here is purchased at its own event, no
            -- earlier than any lot already held, so it goes last; a lot moved in kind
            -- goes in before the first lot purchased after it.
            v_n := COALESCE(array_length(o_lots, 1), 0);
            v_i := v_n;
            WHILE v_i >= 1 AND o_lots[v_i].acquired_at > v_lot.acquired_at LOOP
                v_i := v_i - 1;
            END LOOP;
            IF v_i = v_n THEN
                o_lots := o_lots || v_lot;
                v_cost_num := v_cost_num || v_num;
                v_cost_den := v_cost_den || v_den;
            ELSE
                o_lots := o_lots[1:v_i] || v_lot || o_lots[v_i + 1:v_n];
                v_cost_num := v_cost_num[1:v_i] || v_num || v_cost_num[v_i + 1:v_n];
                v_cost_den := v_cost_den[1:v_i] || v_den || v_cost_den[v_i + 1:v_n];
            END IF;

            o_quantity := o_quantity + v_event.quantity;

        ELSIF v_event.quantity < 0 THEN
            -- Sell: consume lots FIFO, in the array's order: purchase instant, then
            -- arrival (mig 309).
            v_remaining   := ABS(v_event.quantity);
            v_consumed    := 0;
            v_consumed_lt := 0;
            v_qty_lt      := 0;
            v_takes       := ARRAY[]::holdings_fifo_gain_lot[];
            FOR v_i IN 1 .. COALESCE(array_length(o_lots, 1), 0) LOOP
                EXIT WHEN v_remaining <= 0;
                CONTINUE WHEN o_lots[v_i].is_closed OR o_lots[v_i].quantity <= 0;

                IF o_lots[v_i].quantity <= v_remaining THEN
                    v_take := o_lots[v_i].quantity;
                    o_lots[v_i].quantity  := 0;
                    o_lots[v_i].is_closed := TRUE;
                ELSE
                    v_take := v_remaining;
                    o_lots[v_i].quantity := o_lots[v_i].quantity - v_remaining;
                END IF;
                -- mig 313: the take's cost exactly, its shares times the lot's cost
                -- multiplied out before the one division, so a take whose cost lands on
                -- half a minor unit is that half, not a hair either side of it.
                v_take_cost := COALESCE(v_take * v_cost_num[v_i] / NULLIF(v_cost_den[v_i], 0), 0);
                v_consumed := v_consumed + v_take_cost;
                -- mig 282: which lot this take came from, and what it cost, so a cost
                -- sold can be read at each lot's acquisition date (ADR-0114 D7).
                v_takes := v_takes || ROW(
                    v_event.leg_id, o_lots[v_i].acquired_at, v_take,
                    v_take_cost)::holdings_fifo_gain_lot;

                -- Long-term iff the sale is more than a year after acquisition.
                -- Splits preserve acquired_at, so the clock runs from the first buy,
                -- and a lot moved in kind keeps its purchase instant (mig 309).
                IF v_event.event_at > o_lots[v_i].acquired_at + INTERVAL '1 year' THEN
                    v_consumed_lt := v_consumed_lt + v_take_cost;
                    v_qty_lt      := v_qty_lt + v_take;
                END IF;

                v_remaining := v_remaining - v_take;
            END LOOP;

            -- mig 256: what this disposal could not match. It was dropped here,
            -- silently: o_quantity below still takes the FULL sale, so the
            -- holding goes short, and the gain row books the unmatched shares
            -- at zero cost. Reported so a writer can refuse to make it worse.
            o_shortfall  := o_shortfall + GREATEST(v_remaining, 0);
            o_cost_basis := o_cost_basis - v_consumed;
            o_quantity   := o_quantity + v_event.quantity;

            -- A transfer_shares disposal consumes lots but is NOT a sale, so it
            -- records no realized gain (ADR-0065 D1).
            IF v_event.action IS DISTINCT FROM 'transfer_shares' THEN
                IF v_include_fees THEN
                    v_fee := COALESCE((
                        SELECT SUM(fl.amount) FROM txn_legs fl
                        WHERE fl.header_id = v_event.header_id
                          AND fl.posting_role = 'fee' AND fl.amount > 0), 0);
                ELSE
                    v_fee := 0;
                END IF;
                v_proceeds := (-v_event.amount) - v_fee;

                -- Apportion proceeds to the long-term bucket by consumed-share share.
                -- Multiply before dividing so an exactly divisible split stays exact
                -- (v_proceeds * v_qty_lt / v_consumed_qty is exact whenever the
                -- product divides evenly; taking the share ratio first would round
                -- a repeating fraction such as two-thirds before multiplying).
                v_consumed_qty := ABS(v_event.quantity) - v_remaining;
                IF v_consumed_qty > 0 THEN
                    v_proceeds_lt := v_proceeds * v_qty_lt / v_consumed_qty;
                ELSE
                    v_proceeds_lt := 0;
                END IF;

                o_gains := o_gains || ROW(
                    v_event.leg_id, v_event.event_at, ABS(v_event.quantity),
                    v_proceeds, v_consumed, v_proceeds - v_consumed,
                    v_proceeds_lt, v_consumed_lt,
                    v_proceeds_lt - v_consumed_lt)::holdings_fifo_gain;
                -- mig 282: the gain's lots, beside the gain they make up.
                o_gain_lots := o_gain_lots || v_takes;
            END IF;
        END IF;
    END LOOP;
END;
$function$;

GRANT EXECUTE ON FUNCTION holdings_fifo_walk(uuid, uuid, timestamp with time zone, uuid, uuid, uuid)
    TO coffer_app;

COMMENT ON FUNCTION holdings_fifo_walk(uuid, uuid, timestamp with time zone, uuid, uuid, uuid) IS
    'ADR-0064 FIFO walk, pure (mig 202). The ONE implementation of the FIFO rules; '
    'recompute_holdings_cost_basis persists it, the *_as_of readers ask it about an '
    'instant. Mig 256: o_shortfall = shares disposals could not match; '
    'p_exclude_header_id leaves one header out of the stream. Mig 282: o_gain_lots = '
    'each lot every sale consumed, with its acquisition instant and cost. Mig 309: a lot '
    'moved in kind opens at its carried purchase instant and cost (ADR-0065 D2); lots are '
    'kept and consumed in purchase order, then arrival; a transfer of shares leaving the '
    'position sorts after every other event at its instant, transfers by header; '
    'p_before_header_id stops at that header''s place in the order, without it. Mig 312: '
    'p_before_leg_id stops at the place of that disposal that is not a transfer, at '
    'p_as_of: after each acquisition and each such disposal whose leg sorts before it, '
    'before every transfer. Mig 313: a take''s cost is its shares times the lot''s cost '
    'exactly (amount over shares, multiplied before dividing), so a cost sold that lands on '
    'half a minor unit is exactly that half and rounds half away from zero.';

-- ---------------------------------------------------------------------------
-- 2) The open lots at a place in the order, in the order a disposal takes them.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS holdings_fifo_open_lots(uuid, uuid, timestamp with time zone, uuid, uuid, uuid);

CREATE FUNCTION public.holdings_fifo_open_lots(
    p_account_id        uuid,
    p_security_id       uuid,
    p_as_of             timestamp with time zone,
    p_exclude_header_id uuid,
    p_before_header_id  uuid DEFAULT NULL::uuid,
    p_before_leg_id     uuid DEFAULT NULL::uuid
) RETURNS TABLE (
    ord           bigint,
    leg_id        uuid,
    acquired_at   timestamp with time zone,
    quantity      numeric,
    unit_cost     numeric,
    lot_unit_cost numeric
)
LANGUAGE sql
STABLE
AS $$
    SELECT l.ord,
           l.leg_id,
           l.acquired_at,
           ROUND(l.quantity, 12),
           -- At most 28 significant digits, what a C# decimal holds: the whole number,
           -- then as many of the places as fit.
           ROUND(l.unit_cost, LEAST(scale(l.unit_cost),
               28 - CASE WHEN trunc(abs(l.unit_cost)) = 0 THEN 0
                         ELSE length(trunc(abs(l.unit_cost))::text) END)),
           ROUND(l.unit_cost, 12)
    FROM holdings_fifo_walk(p_account_id, p_security_id, p_as_of, p_exclude_header_id, p_before_header_id, p_before_leg_id) w,
         unnest(w.o_lots) WITH ORDINALITY AS l(leg_id, quantity, unit_cost, acquired_at, is_closed, ord)
    WHERE NOT l.is_closed
      AND l.quantity > 0
    ORDER BY l.ord
$$;

GRANT EXECUTE ON FUNCTION holdings_fifo_open_lots(uuid, uuid, timestamp with time zone, uuid, uuid, uuid)
    TO coffer_app;

COMMENT ON FUNCTION holdings_fifo_open_lots(uuid, uuid, timestamp with time zone, uuid, uuid, uuid) IS
    'Mig 256. Open FIFO lots of one (holdings account, security) as of an instant, '
    'optionally without one header, which drives the editor''s lot preview. Mig 309: '
    'p_before_header_id, the lots held where that transfer of shares stands in the order '
    '(the planner''s question), and ord, the order a disposal consumes them in. Mig 312: '
    'p_before_leg_id, the lots held where that sale stands, which a sale''s preview asks '
    'with its header left out. Mig 313: unit_cost is the walk''s own, at most 28 '
    'significant digits, the cost a sale''s preview prices at; lot_unit_cost is it at 12 '
    'places, the cost a planner of a transfer moves a lot at. The lots table is drained in '
    'place and holds only the current position, so all of them read the walk instead.';

COMMIT;
