-- =============================================================================
-- 309 — a lot moved in kind keeps its purchase date and its cost, and a transfer
--       of shares is planned from the lots held where it stands
-- =============================================================================
--
-- WHY
-- ---
-- ADR-0065 D2 says a lot moved in kind keeps its acquisition date, so the holding
-- period survives the move. The lots table did keep it, but the FIFO walk derives
-- every lot from the legs and dated an arriving lot at the transfer's own date
-- (mig 202, `acquired_at := event_at`). Every later sale of moved shares was split
-- into short and long term from the arrival, and the moved lots queued behind lots
-- bought at the destination before the move but after the moved shares were first
-- bought. The walk also took an arriving lot's unit cost from the leg's amount over
-- its shares, which is the source lot's cost rounded to the currency and divided
-- again: a few places off, so basis is made or lost on every move.
--
-- The planner of a transfer of shares read the lots open today, not the lots held on
-- the transfer's date. A transfer entered after a later one took lots that one had
-- already moved, so the same lots were carried twice.
--
-- WHAT CHANGES
-- ------------
--   1. txn_legs.carried_acquired_at and txn_legs.carried_unit_cost, both NULL except
--      on the arriving leg of a transfer of shares, where they hold the moved lot's
--      purchase instant and unit cost. Both or neither (CHECK), only on a leg that
--      acquires shares (CHECK), the cost not negative (CHECK).
--
--   2. holdings_fifo_walk, the one implementation of the FIFO rules (mig 202), with
--      these asserted edits to the body migration 282 left, nothing else:
--        * an arriving leg of a transfer of shares that carries a lot opens the lot
--          at the carried purchase instant and unit cost, and adds shares times that
--          cost to the basis;
--        * every lot is kept in the order a sale consumes it: purchase instant, then
--          arrival, then the walk's order of events. A lot that arrives carrying an
--          older purchase date goes in before every lot bought later;
--        * a transfer of shares leaving the position sorts after every other event
--          at its instant (sort class 3), transfers among themselves by header, so a
--          transfer's slices are one contiguous take of the position;
--        * p_before_header_id (new, last, default NULL): stop at that header's place
--          in the order, and leave it out. What the position held where the transfer
--          stands: every event before its instant, and at its instant every
--          acquisition, every disposal that is not a transfer, and every transfer
--          whose header sorts before it.
--      The signature changes, so it is dropped and created again; its callers
--      (recompute_holdings_cost_basis, plpgsql; the SQL readers) hold no dependency
--      on it and pass the arguments they passed before.
--
--   3. holdings_fifo_open_lots gains p_before_header_id and an ord column: the lots
--      in the order a disposal consumes them, which the planner and the editor's
--      preview follow. Dropped and created again for the new signature.
--
--   4. The backfill: every arriving leg of a transfer of shares that is not a
--      reminder's template gets its carried lot from its own row in lots, which has
--      held the source's purchase instant since the transfer was written. Refused
--      unless every such leg of a live transfer has exactly one lot row. A hidden or
--      merged-away transfer, which no walk reads and so holds no lot row, is filled
--      only from exactly one, else left without. The unit cost is the stored lot's, so
--      no cost changes; only the dates take effect.
--
--   5. Every position a transfer of shares moves shares on is recomputed, so the
--      stored lots, holdings and realized gains follow the walk.
--
-- DETERMINISTIC. Every value is derived from stored rows: no clock, no session setting.
--
-- RERUNNABLE OVER ITS OWN RESULT. The columns and constraints are added if missing,
-- the functions replaced, the backfill touches only legs not yet carrying a lot, and
-- the recompute is a full re-derivation.
--
-- SNAPSHOTS capture txn_legs whole-row, the new columns with it. A restore refuses a
-- snapshot whose schema version is not the live one, so none taken before this
-- migration is restored without them.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) The carried lot on the arriving leg.
-- ---------------------------------------------------------------------------
ALTER TABLE public.txn_legs
    ADD COLUMN IF NOT EXISTS carried_acquired_at timestamp with time zone,
    ADD COLUMN IF NOT EXISTS carried_unit_cost numeric(25,12);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'txn_legs_carried_lot_whole') THEN
        ALTER TABLE public.txn_legs ADD CONSTRAINT txn_legs_carried_lot_whole
            CHECK ((carried_acquired_at IS NULL) = (carried_unit_cost IS NULL));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'txn_legs_carried_lot_on_an_acquisition') THEN
        ALTER TABLE public.txn_legs ADD CONSTRAINT txn_legs_carried_lot_on_an_acquisition
            CHECK (carried_acquired_at IS NULL OR (security_id IS NOT NULL AND quantity > 0));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'txn_legs_carried_unit_cost_not_negative') THEN
        ALTER TABLE public.txn_legs ADD CONSTRAINT txn_legs_carried_unit_cost_not_negative
            CHECK (carried_unit_cost IS NULL OR carried_unit_cost >= 0);
    END IF;
END
$$;

COMMENT ON COLUMN public.txn_legs.carried_acquired_at IS
    'Mig 309 (ADR-0065 D2). On the arriving leg of a transfer of shares: the purchase '
    'instant of the lot it moves, which the FIFO walk dates the lot at. NULL on every '
    'other leg. Set with carried_unit_cost, never alone.';

COMMENT ON COLUMN public.txn_legs.carried_unit_cost IS
    'Mig 309 (ADR-0065 D2). On the arriving leg of a transfer of shares: the moved lot''s '
    'unit cost, which the FIFO walk opens the lot at and adds to basis as shares times '
    'cost, so the basis the source gives up is the basis the destination takes. NULL on '
    'every other leg.';

-- ---------------------------------------------------------------------------
-- 2) The walk.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS holdings_fifo_open_lots(uuid, uuid, timestamp with time zone, uuid);
DROP FUNCTION IF EXISTS holdings_fifo_walk(uuid, uuid, timestamp with time zone, uuid);

CREATE OR REPLACE FUNCTION public.holdings_fifo_walk(p_account_id uuid, p_security_id uuid, p_as_of timestamp with time zone DEFAULT NULL::timestamp with time zone, p_exclude_header_id uuid DEFAULT NULL::uuid, p_before_header_id uuid DEFAULT NULL::uuid, OUT o_quantity numeric, OUT o_cost_basis numeric, OUT o_lots holdings_fifo_lot[], OUT o_gains holdings_fifo_gain[], OUT o_shortfall numeric, OUT o_gain_lots holdings_fifo_gain_lot[])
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
BEGIN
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
        WHERE p_before_header_id IS NULL
           OR p_as_of IS NULL
           OR e.event_at < p_as_of
           OR e.sort_class < 3
           OR e.header_id < p_before_header_id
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
            ELSE
                o_lots := o_lots[1:v_i] || v_lot || o_lots[v_i + 1:v_n];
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
                v_consumed := v_consumed + v_take * COALESCE(o_lots[v_i].unit_cost, 0);
                -- mig 282: which lot this take came from, and what it cost, so a cost
                -- sold can be read at each lot's acquisition date (ADR-0114 D7).
                v_takes := v_takes || ROW(
                    v_event.leg_id, o_lots[v_i].acquired_at, v_take,
                    v_take * COALESCE(o_lots[v_i].unit_cost, 0))::holdings_fifo_gain_lot;

                -- Long-term iff the sale is more than a year after acquisition.
                -- Splits preserve acquired_at, so the clock runs from the first buy,
                -- and a lot moved in kind keeps its purchase instant (mig 309).
                IF v_event.event_at > o_lots[v_i].acquired_at + INTERVAL '1 year' THEN
                    v_consumed_lt := v_consumed_lt + v_take * COALESCE(o_lots[v_i].unit_cost, 0);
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

GRANT EXECUTE ON FUNCTION holdings_fifo_walk(uuid, uuid, timestamp with time zone, uuid, uuid)
    TO coffer_app;

COMMENT ON FUNCTION holdings_fifo_walk(uuid, uuid, timestamp with time zone, uuid, uuid) IS
    'ADR-0064 FIFO walk, pure (mig 202). The ONE implementation of the FIFO rules; '
    'recompute_holdings_cost_basis persists it, the *_as_of readers ask it about an '
    'instant. Mig 256: o_shortfall = shares disposals could not match; '
    'p_exclude_header_id leaves one header out of the stream. Mig 282: o_gain_lots = '
    'each lot every sale consumed, with its acquisition instant and cost. Mig 309: a lot '
    'moved in kind opens at its carried purchase instant and cost (ADR-0065 D2); lots are '
    'kept and consumed in purchase order, then arrival; a transfer of shares leaving the '
    'position sorts after every other event at its instant, transfers by header; '
    'p_before_header_id stops at that header''s place in the order, without it.';

-- ---------------------------------------------------------------------------
-- 3) The open lots at a place in the order, in the order a disposal takes them.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.holdings_fifo_open_lots(
    p_account_id        uuid,
    p_security_id       uuid,
    p_as_of             timestamp with time zone,
    p_exclude_header_id uuid,
    p_before_header_id  uuid DEFAULT NULL::uuid
) RETURNS TABLE (
    ord         bigint,
    leg_id      uuid,
    acquired_at timestamp with time zone,
    quantity    numeric,
    unit_cost   numeric
)
LANGUAGE sql
STABLE
AS $$
    SELECT l.ord,
           l.leg_id,
           l.acquired_at,
           ROUND(l.quantity, 12),
           ROUND(l.unit_cost, 12)
    FROM holdings_fifo_walk(p_account_id, p_security_id, p_as_of, p_exclude_header_id, p_before_header_id) w,
         unnest(w.o_lots) WITH ORDINALITY AS l(leg_id, quantity, unit_cost, acquired_at, is_closed, ord)
    WHERE NOT l.is_closed
      AND l.quantity > 0
    ORDER BY l.ord
$$;

GRANT EXECUTE ON FUNCTION holdings_fifo_open_lots(uuid, uuid, timestamp with time zone, uuid, uuid)
    TO coffer_app;

COMMENT ON FUNCTION holdings_fifo_open_lots(uuid, uuid, timestamp with time zone, uuid, uuid) IS
    'Mig 256. Open FIFO lots of one (holdings account, security) as of an instant, '
    'optionally without one header: what was available to a sale being edited, which '
    'drives the editor''s lot preview. Mig 309: p_before_header_id, the lots held where '
    'that transfer of shares stands in the order (the planner''s question), and ord, the '
    'order a disposal consumes them in. The lots table is drained in place and holds only '
    'the current position, so both read the walk instead.';

-- ---------------------------------------------------------------------------
-- 4) The backfill: each arriving leg's carried lot, from its own lot row.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_bad integer;
BEGIN
    SELECT count(*)
      INTO v_bad
      FROM txn_legs l
      JOIN txn_headers h ON h.id = l.header_id
     WHERE h.action = 'transfer_shares'
       AND NOT h.is_recurring_template
       -- A hidden or merged-away transfer is in no walk, so it holds no lot row of its
       -- own: it is left without a carried lot below, and a transfer brought back is
       -- listed by the transfer-lots finding, whose repair plans it again.
       AND NOT h.is_hidden
       AND h.is_merged_into IS NULL
       AND l.security_id IS NOT NULL
       AND l.quantity > 0
       AND l.carried_acquired_at IS NULL
       AND (SELECT count(*) FROM lots lo WHERE lo.leg_id = l.id) <> 1;
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'mig 309: % arriving leg(s) of a transfer of shares do not have exactly one lot row; nothing was changed', v_bad;
    END IF;
END
$$;

UPDATE txn_legs l
   SET carried_acquired_at = lo.acquired_at,
       carried_unit_cost   = lo.unit_cost
  FROM txn_headers h, lots lo
 WHERE h.id = l.header_id
   AND lo.leg_id = l.id
   AND h.action = 'transfer_shares'
   AND NOT h.is_recurring_template
   AND l.security_id IS NOT NULL
   AND l.quantity > 0
   AND l.carried_acquired_at IS NULL
   -- Only from a leg's one lot row: every live transfer's leg has exactly one (checked
   -- above), and a hidden or merged-away one is taken only when it has, so the value
   -- never depends on which of several rows a join returns.
   AND (SELECT count(*) FROM lots x WHERE x.leg_id = l.id) = 1;

-- ---------------------------------------------------------------------------
-- 5) Every position a transfer of shares moves shares on follows the walk.
-- ---------------------------------------------------------------------------
SELECT recompute_holdings_cost_basis(p.ledger_id, p.account_id, p.security_id)
  FROM (
      SELECT DISTINCT l.ledger_id, l.account_id, l.security_id
        FROM txn_legs l
        JOIN txn_headers h ON h.id = l.header_id
       WHERE h.action = 'transfer_shares'
         AND NOT h.is_recurring_template
         AND l.security_id IS NOT NULL
         AND l.quantity IS NOT NULL
       ORDER BY l.ledger_id, l.account_id, l.security_id
  ) p;

COMMIT;
