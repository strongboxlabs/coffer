-- =============================================================================
-- 304 — a saved custom range keeps the last day its author picked
-- =============================================================================
--
-- WHY
-- ---
-- A report's `to` is an exclusive bound: the API counts what falls before it. The
-- custom range's To field stored the picked day itself, at midnight UTC
-- (`2025-03-31T00:00:00Z`). The SPA now stores the day after the picked one. A saved
-- report keeps its spec as the SPA sent it (mig 244), so every row saved before that
-- fix still holds the picked day until it is moved. What that did differs by report:
--
--   * the aggregation's rows ended a day early and left out the day their author
--     picked, since the summary has always read `to` as exclusive. The move gives
--     them that day back.
--   * the Returns report's rows did include the picked day, because the returns
--     series, the only thing the Returns view reads, took an explicit `to` as the
--     last instant it counted. In this same release it reads `to` as exclusive, as
--     every other reader does, so without the move these rows would lose their last
--     day. With it they keep the last day they showed before the upgrade.
--
-- WHAT
-- ----
-- spec.to moves one day later, in the same form, on every saved report, the
-- aggregation's and the Returns report's alike, where:
--
--   * the range is fixed: dateMode is Static, or absent, which the API reads as
--     Static;
--   * spec.to is a string in exactly the form the To field wrote,
--     YYYY-MM-DDT00:00:00Z, and names a real day; and
--   * the range is not one of the two whole periods below.
--
-- Two other writers stored an exclusive bound in that same form, already correct:
--
--   * a calendar-year preset: from = (Y-1)-01-01T00:00:00Z, to = Y-01-01T00:00:00Z;
--   * a month opened from the Overview's cash-flow chart and then saved: from = the
--     1st of a month, to = the 1st of the next.
--
-- Their authors picked the year or the month, and moving the bound would add the
-- next period's first day, so those rows keep their `to`. A custom range typed with
-- exactly those two bounds cannot be told from them and stays with them: it keeps the
-- whole period, without the next one's 1st. A range whose `from` was edited after a
-- preset no longer has the preset's shape and moves like any custom range.
--
-- Nothing else changes: not `from` or any other key, not a sliding spec, not
-- updated_at (no owner edited the report). Two values in the To field's form are left
-- as they are:
--
--   * a day that does not exist (2025-02-30, reachable only by editing a link by
--     hand). The API already refuses it; a cast of it would fail the upgrade, so the
--     day is tested with pg_input_is_valid and cast only inside the CASE that tests it.
--   * 9999-12-31. The day after it has a five-digit year, which the API cannot read,
--     so moving it would stop a report that runs today.
--
-- DETERMINISTIC. The new value is derived from the row alone. Nothing reads the clock
-- or the session's time zone: the day is read from its ISO form and written by to_char
-- from a timestamp without time zone. An install upgraded now and a backup restored
-- and upgraded later end with the same rows.
--
-- RERUNNABLE OVER ITS OWN RESULT. The runner journals the script after the COMMIT
-- below, so a stop between the two runs it again. A row moved by a day cannot be told
-- from one that was not, so the move is not repeatable by itself: the comment set on
-- saved_reports.spec in the same transaction marks it done, and a run that finds the
-- mark changes nothing.
--
-- SNAPSHOTS are not rewritten. A snapshot holds saved_reports as it was captured, and
-- a restore refuses a snapshot whose schema version is not the live one, so none taken
-- before this migration can bring an old `to` back.
--
-- No column, constraint or policy changes; the only DDL is the comment.
-- =============================================================================

BEGIN;

DO $move$
DECLARE
    v_moved bigint;
BEGIN
    IF COALESCE(pg_catalog.col_description(
                    'public.saved_reports'::regclass,
                    (SELECT a.attnum
                       FROM pg_catalog.pg_attribute a
                      WHERE a.attrelid = 'public.saved_reports'::regclass
                        AND a.attname = 'spec')),
                '') LIKE '%(mig 304)%' THEN
        RAISE NOTICE '304: saved report ranges were already moved; nothing to do';
        RETURN;
    END IF;

    WITH fixed AS (
        -- A fixed range whose `to` has the To field's form. The day is cast only when
        -- it is a real date: PostgreSQL evaluates a CASE in order, not an AND.
        SELECT r.id,
               r.spec ->> 'from' AS from_text,
               CASE WHEN pg_catalog.pg_input_is_valid(left(r.spec ->> 'to', 10), 'date')
                    THEN left(r.spec ->> 'to', 10)::date
               END AS to_day
          FROM public.saved_reports r
         WHERE COALESCE(r.spec ->> 'dateMode', 'Static') = 'Static'
           AND jsonb_typeof(r.spec -> 'to') = 'string'
           AND (r.spec ->> 'to') ~ '^\d{4}-\d{2}-\d{2}T00:00:00Z$'
    ), moving AS (
        -- Every such range but a whole month or a calendar year whose `to` is the 1st
        -- of the next one. COALESCE because a range with no `from` compares as NULL,
        -- and it is a custom range like any other.
        SELECT f.id, f.to_day
          FROM fixed f
         WHERE f.to_day IS NOT NULL
           AND f.to_day < DATE '9999-12-31'
           AND NOT COALESCE(
                   extract(day FROM f.to_day) = 1
                   AND (f.from_text = to_char(f.to_day - interval '1 month', 'YYYY-MM-DD') || 'T00:00:00Z'
                        OR (extract(month FROM f.to_day) = 1
                            AND f.from_text = to_char(f.to_day - interval '1 year', 'YYYY-MM-DD') || 'T00:00:00Z')),
                   false)
    )
    UPDATE public.saved_reports r
       SET spec = jsonb_set(r.spec, '{to}',
                            to_jsonb(to_char((m.to_day + 1)::timestamp, 'YYYY-MM-DD') || 'T00:00:00Z'))
      FROM moving m
     WHERE r.id = m.id;
    GET DIAGNOSTICS v_moved = ROW_COUNT;

    RAISE NOTICE '304: % saved report range(s) now end on the day their author picked', v_moved;
END $move$;

COMMENT ON COLUMN saved_reports.spec IS
    'The SPA''s ReportSpec, stored whole (mig 244). A fixed range''s to is an exclusive '
    'bound, the day after the last day it covers; custom ranges saved before that were '
    'moved a day later (mig 304).';

COMMIT;
