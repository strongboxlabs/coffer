-- =============================================================================
-- 305 — txn_headers.transacted_at holds only a tax date someone entered
-- =============================================================================
--
-- WHY
-- ---
-- Migration 189 made the column NOT NULL and filled "no distinct tax date" with the
-- posted date, so a stored value stopped saying whether anyone entered it. The
-- register then hid every value on the posted day as noise, and a tax date typed on
-- the same day as the transaction disappeared. The model now is:
--
--   * stored transacted_at = the tax date as entered; NULL = not entered. Any
--     entered value is kept, one on the posted day included.
--   * implied tax date = COALESCE(transacted_at, posted_at), compared on the UTC
--     calendar day. It is derived, never written back.
--
-- WHAT
-- ----
-- The column becomes nullable, and every value that only stands in for "not
-- entered" becomes NULL. A header's tax date is cleared when any of these holds:
--
--   1. SAME UTC DAY. It falls on the UTC calendar day of posted_at. That is the
--      189 fallback, the Moneydance td that copies the posting day, and a feed date
--      on the posted day: none of them is an entry. A same-day date someone did type
--      cannot be told from these, so it is cleared too; the upgrade note asks for it
--      to be entered again.
--   2. A REMINDER TEMPLATE. A series carries no tax date: no write path stores one
--      on a template, and an occurrence takes its own when it is posted.
--   3. A STAND-IN LEFT BY A MOVED POSTED DATE. A merge that moves a posted
--      date captures the row's original posted and tax dates first, and leaves the
--      tax date where it was. When the tax date is still the captured one, the
--      captured tax and posted dates were the same day, and the posted date has
--      since moved to another day, the value is the old posted day's stand-in.
--   4. AN OFX SETTLEMENT DATE. The OFX investment parser stored DTSETTLE as the
--      tax date; for a trade the trade date (posted_at) is the tax event. Cleared on
--      a row the user has not changed it on since import: no originals row, or the
--      originals hold a tax date on the same UTC day. The day, not the instant: an
--      investment save once stored the editor's date as midnight UTC rather than
--      keeping the stored timestamp, so an untouched save can differ from the
--      captured settlement instant in its time of day only. Such a row is identified
--      by what Coffer's own OFX ingest writes and nothing else does (a QIF
--      investment import writes the same origin and a hint, under provider_key 'qif'):
--        provider_key = 'ofx' AND origin = 'file_import'   -- the OFX file provider
--        AND import_source IS NULL                         -- not a Moneydance row,
--                                                          --   which can also carry
--                                                          --   provider_key 'ofx'
--        AND ingest_action_hint IS NOT NULL                -- the investment-shape
--                                                          --   mapper; the bank
--                                                          --   shape writes none
--
-- txn_header_originals holds what the source supplied, and the same rules make it
-- say what the source would supply now: its tax date is cleared when it falls on its
-- own posted_at's UTC day, and on every OFX investment row (rule 4's predicate on
-- its header), since DTSETTLE is never a tax date.
--
-- ORDER. Rules 3 and 4 read the originals as they were captured, so the headers are
-- updated before the originals. Each table is updated once, so a row is rewritten at
-- most once.
--
-- DETERMINISTIC. Every day is taken AT TIME ZONE 'UTC', so the result depends neither
-- on the clock nor on the session's TimeZone. An install upgraded now and an older
-- backup restored and upgraded later end with the same rows. Nothing but
-- transacted_at changes.
--
-- RERUNNABLE OVER ITS OWN RESULT. The runner journals the script after the COMMIT
-- below, so a stop between the two runs it again. The data step is gated on the
-- column still being NOT NULL, which the same transaction drops: a run that finds it
-- nullable changes nothing, so a tax date entered after the upgrade is never cleared
-- by a second run.
--
-- SNAPSHOTS are not rewritten. A restore refuses a snapshot whose schema version is
-- not the live one, so none taken before this migration can bring a stand-in back.
-- =============================================================================

BEGIN;

DO $tax_date$
DECLARE
    v_headers   bigint;
    v_originals bigint;
BEGIN
    IF NOT (SELECT a.attnotnull
              FROM pg_catalog.pg_attribute a
             WHERE a.attrelid = 'public.txn_headers'::regclass
               AND a.attname = 'transacted_at') THEN
        RAISE NOTICE '305: txn_headers.transacted_at is already nullable; nothing to do';
        RETURN;
    END IF;

    ALTER TABLE public.txn_headers ALTER COLUMN transacted_at DROP NOT NULL;

    UPDATE public.txn_headers h
       SET transacted_at = NULL
     WHERE h.transacted_at IS NOT NULL
       AND (
            -- 1. On the posted UTC day.
            (h.transacted_at AT TIME ZONE 'UTC')::date = (h.posted_at AT TIME ZONE 'UTC')::date
            -- 2. A reminder template.
            OR h.is_recurring_template
            -- 3. The stand-in a moved posted date left behind.
            OR EXISTS (
                SELECT 1
                  FROM public.txn_header_originals o
                 WHERE o.header_id = h.id
                   AND (h.transacted_at AT TIME ZONE 'UTC')::date = (o.transacted_at AT TIME ZONE 'UTC')::date
                   AND (o.transacted_at AT TIME ZONE 'UTC')::date = (o.posted_at AT TIME ZONE 'UTC')::date
                   AND (h.posted_at AT TIME ZONE 'UTC')::date <> (o.posted_at AT TIME ZONE 'UTC')::date)
            -- 4. An OFX settlement date the user has not changed since import.
            OR (h.provider_key = 'ofx'
                AND h.origin = 'file_import'
                AND h.import_source IS NULL
                AND h.ingest_action_hint IS NOT NULL
                AND NOT EXISTS (
                    SELECT 1
                      FROM public.txn_header_originals o
                     WHERE o.header_id = h.id
                       AND (o.transacted_at AT TIME ZONE 'UTC')::date
                           IS DISTINCT FROM (h.transacted_at AT TIME ZONE 'UTC')::date))
       );
    GET DIAGNOSTICS v_headers = ROW_COUNT;

    UPDATE public.txn_header_originals o
       SET transacted_at = NULL
      FROM public.txn_headers h
     WHERE h.id = o.header_id
       AND o.transacted_at IS NOT NULL
       AND (
            (o.transacted_at AT TIME ZONE 'UTC')::date = (o.posted_at AT TIME ZONE 'UTC')::date
            OR (h.provider_key = 'ofx'
                AND h.origin = 'file_import'
                AND h.import_source IS NULL
                AND h.ingest_action_hint IS NOT NULL)
       );
    GET DIAGNOSTICS v_originals = ROW_COUNT;

    RAISE NOTICE '305: % header tax date(s) and % original tax date(s) now read as not entered',
        v_headers, v_originals;
END $tax_date$;

COMMENT ON COLUMN txn_headers.transacted_at IS
    'Tax date as entered; NULL = not entered. Implied = COALESCE(transacted_at, posted_at), UTC day.';

COMMIT;
