-- =============================================================================
-- 306 — saved reports: a description, tag filters as lists, a category merge's
--       repoint, and a removed member's reports handed over
-- =============================================================================
--
-- WHY
-- ---
-- Reports now carry several values per filter (ADR-0117 D4; ADR-0104 D3, amended
-- 2026-11-25): a saved spec names its tags in "tagIds", a list, where it named one
-- tag in "tagId", and its categories in "categoryIds". Ids inside a spec are the one
-- reference to tags and categories no foreign key covers, so every merge that retires
-- an id must rewrite them, or a saved report silently matches nothing once its id is
-- gone. A member removed from a ledger also left their reports behind: the shared ones
-- stayed visible to everyone and nobody could rename or delete them, since only an
-- owner may write a saved report (254).
--
-- WHAT
-- ----
--   1. saved_reports.description: optional text of 1 to 500 characters. NULL is "none";
--      the API stores an empty description as NULL, so there is one way to say it.
--
--   2. The spec's id lists are read by one set of parsers: saved_report_spec_uuid
--      (one value), saved_report_spec_ids (a list under a key) and
--      saved_report_spec_tag_ids (the tag filter, a legacy "tagId" included), and
--      rewritten by one, saved_report_spec_repoint. 263's saved_report_spec_tag_id,
--      which read only the scalar, is dropped: it has no caller left.
--
--   3. Every stored spec's "tagId" moves into "tagIds" (saved_report_spec_fold_tag_id):
--        * a uuid string: appended to "tagIds" as its lower-case form, unless the list
--          already holds it; "tagId" is removed;
--        * JSON null: removed (both readers read null as no filter);
--        * anything else (a number, a malformed string, or a "tagIds" that is not a
--          list beside it): left as it is. The API refuses such a spec as it did
--          before; dropping it would turn a report that was refused into one that runs
--          unfiltered, an answer to a question nobody asked.
--      updated_at is not touched: no owner edited the report.
--
--   4. saved_reports_repoint_tag (263) keeps its signature, checks and result, and now
--      rewrites the "tagIds" list: the merged-away tag becomes the target, and a list
--      that then names the target twice keeps it once, where it first appeared. A row
--      it rewrites that still held a legacy "tagId" (an SPA tab older than this
--      release can still save one) is folded first, so it leaves the stored shape.
--
--   5. saved_reports_repoint_category: the same for "categoryIds" on a category merge,
--      SECURITY DEFINER for the same reason as the tag repoint, with the same checks.
--
--   6. saved_reports_hand_over: a member's removal, in the removal's own transaction.
--      Their ledger-visible reports pass to an heir, the owner who removed them (or,
--      when they removed themselves, the ledger's longest-standing other human owner),
--      renamed "<name> (from <member's display name>)" where the heir already uses the
--      name, then "... 2", "... 3" until free. Their private reports are deleted, and
--      their pins on the ledger. Not a definer: the removal runs as the service role,
--      which owns the function and bypasses RLS, and no request may call it.
--
--   7. saved_reports_hand_over_former_members: every user who owns a report or keeps a
--      pin on one ledger without a grant on it is handed over as in 6, to the ledger's
--      longest-standing human owner, since who removed them is not known there.
--
--   8. Members removed before this release are handed over now, through 7.
--
--   9. A snapshot restore hands over, through 7, the reports and pins it puts back of
--      anyone who holds no grant on the ledger any more (see SNAPSHOTS).
--
-- DETERMINISTIC. Every value is derived from the rows: no clock, no session setting.
-- The heir is ordered by grant time, then user id; former members are handed over in
-- ledger, then user id order; renames go in name order under the "C" collation, then
-- id. An install upgraded now and a backup restored and upgraded later end with the
-- same rows.
--
-- RERUNNABLE OVER ITS OWN RESULT. The runner journals the script after the COMMIT
-- below, so a stop between the two runs it again. Each step is idempotent by
-- construction: the column is added if missing, functions are replaced, a spec with a
-- foldable "tagId" no longer has one after step 3, and a member handed over in step 8
-- owns nothing on that ledger any more.
--
-- SNAPSHOTS capture saved_reports and report_pins whole-row, the new column with them,
-- and are not rewritten. A restore refuses a snapshot whose schema version is not the
-- live one, so none taken before this migration can bring a "tagId" back. A snapshot
-- does not capture the grants (access, ADR-0083: a data rollback does not wipe who can
-- see the ledger), so one taken while
-- a member held a grant and restored after their removal puts their reports and pins
-- back under a user with no grant: the shared ones visible to every member and
-- writable by none, the defect 6 ends. So the restore's fix-up
-- (fn_ledger_snapshot_reconcile_external_refs, 302) hands them over again, as the
-- removal did, before the restore checks its counts (step 9).
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) saved_reports.description
-- ---------------------------------------------------------------------------
ALTER TABLE public.saved_reports
    ADD COLUMN IF NOT EXISTS description text NULL
        CONSTRAINT ck_saved_reports_description
        CHECK (char_length(description) BETWEEN 1 AND 500);

COMMENT ON COLUMN public.saved_reports.description IS
    'What the report is for, in its owner''s words (mig 306): 1 to 500 characters, or NULL '
    'for none. The API stores an empty description as NULL.';

-- ---------------------------------------------------------------------------
-- 2) The spec's id lists: one reader of a value, of a list, of the tag filter, and
--    one rewrite of a list.
--
-- All IMMUTABLE STRICT with a pinned search_path and pg_catalog-qualified calls, like
-- 263's parser. Each test that guards a cast sits in a CASE: PostgreSQL does not order
-- the operands of an AND, but it evaluates a CASE in order, so a malformed value is
-- never cast. Only their owner calls them: the definers below run as the owner, and so
-- does the hand-over's caller, so PUBLIC's EXECUTE is revoked.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saved_report_spec_uuid(p_value jsonb) RETURNS uuid
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
SET search_path = pg_catalog, public
AS $fn$
    SELECT CASE
             WHEN pg_catalog.jsonb_typeof(p_value) = 'string'
              AND (p_value #>> '{}')
                  ~ '^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$'
             THEN (p_value #>> '{}')::uuid
           END;
$fn$;

COMMENT ON FUNCTION public.saved_report_spec_uuid(jsonb) IS
    'One id in a saved report''s spec: the uuid when the JSON value is a hyphenated uuid '
    'string, in either case, else NULL (mig 306). The only parser of an id in a spec.';

REVOKE ALL ON FUNCTION public.saved_report_spec_uuid(jsonb) FROM PUBLIC;

-- The ids a spec lists under a key, in order, each once. A key that is absent or not a
-- list lists none; an element that is not an id is skipped.
CREATE OR REPLACE FUNCTION public.saved_report_spec_ids(p_spec jsonb, p_key text) RETURNS uuid[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
SET search_path = pg_catalog, public
AS $fn$
    SELECT COALESCE(pg_catalog.array_agg(f.id ORDER BY f.ord), '{}')
      FROM (SELECT DISTINCT ON (x.id) x.id, x.ord
              FROM (SELECT public.saved_report_spec_uuid(e.value) AS id, e.ord
                      FROM pg_catalog.jsonb_array_elements(
                               CASE WHEN pg_catalog.jsonb_typeof(p_spec -> p_key) = 'array'
                                    THEN p_spec -> p_key
                                    ELSE '[]'::jsonb
                               END) WITH ORDINALITY AS e(value, ord)) x
             WHERE x.id IS NOT NULL
             ORDER BY x.id, x.ord) f;
$fn$;

COMMENT ON FUNCTION public.saved_report_spec_ids(jsonb, text) IS
    'The ids a saved report''s spec lists under a key (tagIds, categoryIds, accountIds), '
    'in order, each once; none when the key is absent or not a list (mig 306).';

REVOKE ALL ON FUNCTION public.saved_report_spec_ids(jsonb, text) FROM PUBLIC;

-- A spec with its legacy "tagId" moved into "tagIds" (see step 3 in the header): the
-- shape every spec is stored in from this release on.
CREATE OR REPLACE FUNCTION public.saved_report_spec_fold_tag_id(p_spec jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
SET search_path = pg_catalog, public
AS $fn$
    SELECT CASE
             WHEN p_spec -> 'tagId' IS NULL THEN p_spec
             WHEN pg_catalog.jsonb_typeof(p_spec -> 'tagId') = 'null' THEN p_spec - 'tagId'
             WHEN public.saved_report_spec_uuid(p_spec -> 'tagId') IS NULL THEN p_spec
             WHEN pg_catalog.jsonb_typeof(p_spec -> 'tagIds') NOT IN ('array', 'null') THEN p_spec
             WHEN public.saved_report_spec_uuid(p_spec -> 'tagId')
                  = ANY (public.saved_report_spec_ids(p_spec, 'tagIds'))
             THEN p_spec - 'tagId'
             ELSE (p_spec - 'tagId' - 'tagIds')
                  || pg_catalog.jsonb_build_object('tagIds',
                         CASE WHEN pg_catalog.jsonb_typeof(p_spec -> 'tagIds') = 'array'
                              THEN p_spec -> 'tagIds'
                              ELSE '[]'::jsonb
                         END
                         || pg_catalog.jsonb_build_array(public.saved_report_spec_uuid(p_spec -> 'tagId')::text))
           END;
$fn$;

COMMENT ON FUNCTION public.saved_report_spec_fold_tag_id(jsonb) IS
    'A saved report''s spec with a legacy tagId moved into the tagIds list: a uuid appended '
    'unless listed, JSON null removed, anything else left (mig 306).';

REVOKE ALL ON FUNCTION public.saved_report_spec_fold_tag_id(jsonb) FROM PUBLIC;

-- The tags a saved report filters on, a legacy "tagId" included.
CREATE OR REPLACE FUNCTION public.saved_report_spec_tag_ids(p_spec jsonb) RETURNS uuid[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
SET search_path = pg_catalog, public
AS $fn$
    SELECT public.saved_report_spec_ids(public.saved_report_spec_fold_tag_id(p_spec), 'tagIds');
$fn$;

COMMENT ON FUNCTION public.saved_report_spec_tag_ids(jsonb) IS
    'The tags a saved report filters on: its tagIds, a legacy tagId folded in (mig 306). '
    'Replaces 263''s saved_report_spec_tag_id; both tag merges read a report''s tags here.';

REVOKE ALL ON FUNCTION public.saved_report_spec_tag_ids(jsonb) FROM PUBLIC;

-- A spec with one id of the list under a key replaced by another. The list keeps its
-- order; an id it then holds twice is kept once, where it first appeared, and every
-- element that is not the replaced id stays exactly as stored. A key that is not a list
-- leaves the spec as it is.
CREATE OR REPLACE FUNCTION public.saved_report_spec_repoint(
    p_spec jsonb, p_key text, p_from uuid, p_to uuid) RETURNS jsonb
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
SET search_path = pg_catalog, public
AS $fn$
    SELECT CASE
             WHEN pg_catalog.jsonb_typeof(p_spec -> p_key) IS DISTINCT FROM 'array' THEN p_spec
             ELSE pg_catalog.jsonb_set(p_spec, ARRAY[p_key], (
                 SELECT COALESCE(pg_catalog.jsonb_agg(k.value ORDER BY k.ord), '[]'::jsonb)
                   FROM (SELECT DISTINCT ON (m.key) m.value, m.ord
                           FROM (SELECT CASE WHEN x.id = p_from THEN pg_catalog.to_jsonb(p_to::text)
                                             ELSE x.value
                                        END AS value,
                                        x.ord,
                                        -- An id by its uuid, so two spellings of one id are
                                        -- one; anything else by its JSON text, which keeps
                                        -- its quotes and so never equals a uuid's text.
                                        CASE WHEN x.id = p_from THEN p_to::text
                                             WHEN x.id IS NOT NULL THEN x.id::text
                                             ELSE x.value::text
                                        END AS key
                                   FROM (SELECT e.value, e.ord, public.saved_report_spec_uuid(e.value) AS id
                                           FROM pg_catalog.jsonb_array_elements(p_spec -> p_key)
                                                WITH ORDINALITY AS e(value, ord)) x) m
                          ORDER BY m.key, m.ord) k))
           END;
$fn$;

COMMENT ON FUNCTION public.saved_report_spec_repoint(jsonb, text, uuid, uuid) IS
    'A saved report''s spec with one id of the list under a key replaced by another, the '
    'list then holding each id once, in order (mig 306). Both merges'' repoints write it.';

REVOKE ALL ON FUNCTION public.saved_report_spec_repoint(jsonb, text, uuid, uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 3) Stored specs: "tagId" becomes "tagIds".
-- ---------------------------------------------------------------------------
DO $fold$
DECLARE
    v_folded bigint;
BEGIN
    UPDATE public.saved_reports r
       SET spec = public.saved_report_spec_fold_tag_id(r.spec)
     WHERE r.spec -> 'tagId' IS NOT NULL
       AND public.saved_report_spec_fold_tag_id(r.spec) IS DISTINCT FROM r.spec;
    GET DIAGNOSTICS v_folded = ROW_COUNT;

    RAISE NOTICE '306: % saved report tag filter(s) now stored as a list', v_folded;
END $fold$;

-- ---------------------------------------------------------------------------
-- 4) saved_reports_repoint_tag — the tag merge, on lists
--
-- Unchanged from 263 but for its UPDATE: the same caller check (an owner or editor
-- grant on the ledger, the predicate of every role-gated write policy; it must change
-- with that predicate), the same tag check, the same result (the reports changed and,
-- of those, the ones the caller can see, so a merge never reveals how many private
-- reports another member keeps on the tag). The one field it writes is the tag filter;
-- updated_at stays.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saved_reports_repoint_tag(
    p_ledger_id uuid, p_from_tag_id uuid, p_to_tag_id uuid)
RETURNS TABLE (repointed integer, repointed_visible integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    v_user uuid := public.current_app_user_id();
BEGIN
    IF v_user IS NULL OR NOT EXISTS (
           SELECT 1
             FROM public.user_ledger_grants g
            WHERE g.ledger_id = p_ledger_id
              AND g.user_id = v_user
              AND g.role IN ('owner', 'editor')) THEN
        RAISE EXCEPTION 'saved_reports_repoint_tag: the caller holds no owner or editor grant on this ledger'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_from_tag_id IS NULL OR p_to_tag_id IS NULL OR p_from_tag_id = p_to_tag_id
       OR (SELECT count(*)
             FROM public.tags t
            WHERE t.ledger_id = p_ledger_id
              AND t.id IN (p_from_tag_id, p_to_tag_id)) <> 2 THEN
        RAISE EXCEPTION 'saved_reports_repoint_tag: the two tags must differ and both belong to the ledger'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    RETURN QUERY
    WITH changed AS (
        UPDATE public.saved_reports r
           SET spec = public.saved_report_spec_repoint(
                          public.saved_report_spec_fold_tag_id(r.spec), 'tagIds', p_from_tag_id, p_to_tag_id)
         WHERE r.ledger_id = p_ledger_id
           AND p_from_tag_id = ANY (public.saved_report_spec_tag_ids(r.spec))
        RETURNING r.owner_user_id, r.visibility
    )
    SELECT count(*)::integer,
           (count(*) FILTER (WHERE c.owner_user_id = v_user OR c.visibility = 'ledger'))::integer
      FROM changed c;
END;
$fn$;

COMMENT ON FUNCTION public.saved_reports_repoint_tag(uuid, uuid, uuid) IS
    'SECURITY DEFINER (mig 263, lists since 306): rewrites the merged-away tag to the target '
    'in saved_reports.spec.tagIds across members on a tag merge, after the caller''s '
    'owner/editor grant check; the only field it writes. Returns the reports changed and '
    'those the caller can see. A second ledger-access check beside RLS: it must follow any '
    'change to the write-role predicate.';

REVOKE ALL ON FUNCTION public.saved_reports_repoint_tag(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.saved_reports_repoint_tag(uuid, uuid, uuid) TO coffer_app;

DROP FUNCTION IF EXISTS public.saved_report_spec_tag_id(jsonb);

-- ---------------------------------------------------------------------------
-- 5) saved_reports_repoint_category — the category merge, as the tag merge
--
-- A merge deactivates the source and keeps its row, so a saved report filtering on it
-- would match nothing from then on; a category filter covers the subtree, and the
-- source's children move under the target, so the target's filter covers everything
-- the source's did. SECURITY DEFINER for the tag repoint's reason (other members'
-- private reports are out of the merging member's reach under RLS), so it checks the
-- caller itself, as the tag repoint does: an owner or editor grant on the ledger, and
-- two different categories of that ledger. The one field it writes is "categoryIds";
-- updated_at stays.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saved_reports_repoint_category(
    p_ledger_id uuid, p_from_category_id uuid, p_to_category_id uuid)
RETURNS TABLE (repointed integer, repointed_visible integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    v_user uuid := public.current_app_user_id();
BEGIN
    IF v_user IS NULL OR NOT EXISTS (
           SELECT 1
             FROM public.user_ledger_grants g
            WHERE g.ledger_id = p_ledger_id
              AND g.user_id = v_user
              AND g.role IN ('owner', 'editor')) THEN
        RAISE EXCEPTION 'saved_reports_repoint_category: the caller holds no owner or editor grant on this ledger'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_from_category_id IS NULL OR p_to_category_id IS NULL OR p_from_category_id = p_to_category_id
       OR (SELECT count(*)
             FROM public.accounts a
            WHERE a.ledger_id = p_ledger_id
              AND a.account_type = 'category'
              AND a.id IN (p_from_category_id, p_to_category_id)) <> 2 THEN
        RAISE EXCEPTION 'saved_reports_repoint_category: the two categories must differ and both belong to the ledger'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    RETURN QUERY
    WITH changed AS (
        UPDATE public.saved_reports r
           SET spec = public.saved_report_spec_repoint(r.spec, 'categoryIds', p_from_category_id, p_to_category_id)
         WHERE r.ledger_id = p_ledger_id
           AND p_from_category_id = ANY (public.saved_report_spec_ids(r.spec, 'categoryIds'))
        RETURNING r.owner_user_id, r.visibility
    )
    SELECT count(*)::integer,
           (count(*) FILTER (WHERE c.owner_user_id = v_user OR c.visibility = 'ledger'))::integer
      FROM changed c;
END;
$fn$;

COMMENT ON FUNCTION public.saved_reports_repoint_category(uuid, uuid, uuid) IS
    'SECURITY DEFINER (mig 306): rewrites the merged-away category to the target in '
    'saved_reports.spec.categoryIds across members on a category merge, after the caller''s '
    'owner/editor grant check; the only field it writes. Returns the reports changed and '
    'those the caller can see. A second ledger-access check beside RLS: it must follow any '
    'change to the write-role predicate.';

REVOKE ALL ON FUNCTION public.saved_reports_repoint_category(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.saved_reports_repoint_category(uuid, uuid, uuid) TO coffer_app;

-- ---------------------------------------------------------------------------
-- 6) saved_reports_hand_over — a removed member's reports
--
-- Called by the member removal, in its transaction, after the member's grant is gone;
-- it refuses (invalid_parameter_value) while the member still holds one, so it can
-- never take a current member's reports. The heir is p_removed_by when that is someone
-- else, who must hold an owner grant on the ledger; otherwise (a member who removed
-- themselves, or nobody named) the ledger's longest-standing other human owner, by
-- grant time, then user id. The system user is never an heir: nobody can sign in as it
-- to rename or delete what it would own. With no heir it refuses.
--
-- Then, in this order: the member's pins on the ledger are deleted; their private
-- reports are deleted (a pin another member kept from when one was shared goes with it,
-- by the foreign key); their shared reports pass to the heir. A shared report keeps its
-- name when the heir has no report of that name; the others, in name order ("C"
-- collation, then id), take "<name> (from <member's display name>)", then that name
-- followed by " 2", " 3", ... until the heir has none of it. The names that keep their
-- name are reserved first, so a report the member had already named "X (from M)" keeps
-- that name and the renamed "X" becomes "X (from M) 2". updated_at stays: neither owner
-- edited the report.
--
-- Not a definer: its callers are the removal, which runs as the service role, and 7,
-- whose callers run as the owner too. PUBLIC's EXECUTE is revoked and nobody is granted
-- it, so a request can never reach it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saved_reports_hand_over(
    p_ledger_id uuid, p_member_user_id uuid, p_removed_by uuid)
RETURNS TABLE (heir_user_id uuid, handed_over integer, renamed integer, deleted integer, unpinned integer)
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    -- The bootstrap service identity (migration 014): it holds owner grants for
    -- service-role flows, and is no person.
    v_system   constant uuid := '00000000-0000-0000-0000-000000000001';
    v_heir     uuid;
    v_member   text;
    v_taken    text[];
    v_report   record;
    v_name     text;
    v_n        integer;
    v_handed   integer;
    v_renamed  integer := 0;
    v_deleted  integer;
    v_unpinned integer;
BEGIN
    IF p_ledger_id IS NULL OR p_member_user_id IS NULL THEN
        RAISE EXCEPTION 'saved_reports_hand_over: a ledger and a member are required'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF EXISTS (SELECT 1
                 FROM public.user_ledger_grants g
                WHERE g.ledger_id = p_ledger_id
                  AND g.user_id = p_member_user_id) THEN
        RAISE EXCEPTION 'saved_reports_hand_over: the member still holds a grant on this ledger'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_removed_by IS NOT NULL AND p_removed_by NOT IN (p_member_user_id, v_system) THEN
        IF NOT EXISTS (SELECT 1
                         FROM public.user_ledger_grants g
                        WHERE g.ledger_id = p_ledger_id
                          AND g.user_id = p_removed_by
                          AND g.role = 'owner') THEN
            RAISE EXCEPTION 'saved_reports_hand_over: the member was not removed by an owner of this ledger'
                USING ERRCODE = 'invalid_parameter_value';
        END IF;
        v_heir := p_removed_by;
    ELSE
        SELECT g.user_id INTO v_heir
          FROM public.user_ledger_grants g
         WHERE g.ledger_id = p_ledger_id
           AND g.role = 'owner'
           AND g.user_id <> v_system
         ORDER BY g.granted_at, g.user_id
         LIMIT 1;
        IF v_heir IS NULL THEN
            RAISE EXCEPTION 'saved_reports_hand_over: the ledger has no other human owner to hand the reports to'
                USING ERRCODE = 'invalid_parameter_value';
        END IF;
    END IF;

    DELETE FROM public.report_pins p
     WHERE p.ledger_id = p_ledger_id
       AND p.user_id = p_member_user_id;
    GET DIAGNOSTICS v_unpinned = ROW_COUNT;

    DELETE FROM public.saved_reports r
     WHERE r.ledger_id = p_ledger_id
       AND r.owner_user_id = p_member_user_id
       AND r.visibility = 'private';
    GET DIAGNOSTICS v_deleted = ROW_COUNT;

    SELECT u.display_name INTO v_member FROM public.users u WHERE u.id = p_member_user_id;

    SELECT COALESCE(pg_catalog.array_agg(r.name), '{}') INTO v_taken
      FROM public.saved_reports r
     WHERE r.ledger_id = p_ledger_id
       AND r.owner_user_id = v_heir;

    -- The reports whose name is free keep it. One statement: their names are unique
    -- among themselves (one owner's) and none is the heir's.
    WITH kept AS (
        UPDATE public.saved_reports r
           SET owner_user_id = v_heir
         WHERE r.ledger_id = p_ledger_id
           AND r.owner_user_id = p_member_user_id
           AND NOT (r.name = ANY (v_taken))
        RETURNING r.name
    )
    SELECT v_taken || COALESCE(pg_catalog.array_agg(k.name), '{}'), count(*)::integer
      INTO v_taken, v_handed
      FROM kept k;

    -- The rest are renamed, one at a time, each name reserved before the next is chosen.
    FOR v_report IN
        SELECT r.id, r.name
          FROM public.saved_reports r
         WHERE r.ledger_id = p_ledger_id
           AND r.owner_user_id = p_member_user_id
         ORDER BY r.name COLLATE "C", r.id
    LOOP
        v_name := v_report.name || ' (from ' || v_member || ')';
        v_n := 1;
        WHILE v_name = ANY (v_taken) LOOP
            v_n := v_n + 1;
            v_name := v_report.name || ' (from ' || v_member || ') ' || v_n;
        END LOOP;

        UPDATE public.saved_reports r
           SET owner_user_id = v_heir,
               name = v_name
         WHERE r.id = v_report.id;

        v_taken := v_taken || v_name;
        v_handed := v_handed + 1;
        v_renamed := v_renamed + 1;
    END LOOP;

    RETURN QUERY SELECT v_heir, v_handed, v_renamed, v_deleted, v_unpinned;
END;
$fn$;

COMMENT ON FUNCTION public.saved_reports_hand_over(uuid, uuid, uuid) IS
    'A removed member''s saved reports on one ledger (mig 306): the shared ones pass to the '
    'owner who removed them (else the longest-standing other human owner), renamed '
    '"<name> (from <member>)" then " 2", " 3" on a clash; the private ones and the member''s '
    'pins are deleted. Refuses while the member holds a grant. Owner-only: the removal calls '
    'it as the service role, in its transaction.';

REVOKE ALL ON FUNCTION public.saved_reports_hand_over(uuid, uuid, uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 7) saved_reports_hand_over_former_members — everyone on one ledger without a grant
--
-- Each user who owns a saved report or keeps a pin on the ledger and holds no grant on
-- it is handed over by 6, in user id order, with no remover named: who removed them is
-- not known to either caller, so the heir is the ledger's longest-standing human owner.
-- A ledger with no human owner (none can be made by the app) keeps them; the result
-- counts them as skipped. One user's hand-over can delete a private report another
-- such user kept a pin on (by the foreign key); that user is still handed over, with
-- nothing left to move.
--
-- Its callers are this migration (8) and a snapshot restore (9), both as the owner.
-- Not a definer, like 6: PUBLIC's EXECUTE is revoked and nobody is granted it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saved_reports_hand_over_former_members(p_ledger_id uuid)
RETURNS TABLE (members integer, handed_over integer, deleted integer, unpinned integer, skipped integer)
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public
AS $fn$
DECLARE
    v_user   uuid;
    v_result record;
BEGIN
    members := 0;
    handed_over := 0;
    deleted := 0;
    unpinned := 0;
    skipped := 0;

    FOR v_user IN
        SELECT o.user_id
          FROM (SELECT r.owner_user_id AS user_id FROM public.saved_reports r WHERE r.ledger_id = p_ledger_id
                UNION
                SELECT p.user_id FROM public.report_pins p WHERE p.ledger_id = p_ledger_id) o
         WHERE NOT EXISTS (SELECT 1
                             FROM public.user_ledger_grants g
                            WHERE g.ledger_id = p_ledger_id
                              AND g.user_id = o.user_id)
         ORDER BY o.user_id
    LOOP
        IF NOT EXISTS (SELECT 1
                         FROM public.user_ledger_grants g
                        WHERE g.ledger_id = p_ledger_id
                          AND g.role = 'owner'
                          AND g.user_id <> '00000000-0000-0000-0000-000000000001') THEN
            skipped := skipped + 1;
            CONTINUE;
        END IF;

        SELECT * INTO v_result
          FROM public.saved_reports_hand_over(p_ledger_id, v_user, NULL);
        members := members + 1;
        handed_over := handed_over + v_result.handed_over;
        deleted := deleted + v_result.deleted;
        unpinned := unpinned + v_result.unpinned;
    END LOOP;

    RETURN NEXT;
END;
$fn$;

COMMENT ON FUNCTION public.saved_reports_hand_over_former_members(uuid) IS
    'Every user owning a saved report or keeping a pin on one ledger without a grant on it, '
    'handed over by saved_reports_hand_over to the ledger''s longest-standing human owner, '
    'in user id order (mig 306). Called by mig 306''s heal and by a snapshot restore''s '
    'fix-up, both as the owner. A ledger with no human owner keeps them (skipped).';

REVOKE ALL ON FUNCTION public.saved_reports_hand_over_former_members(uuid) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 8) Members removed before this release: handed over now, ledger by ledger in id
--    order, through 7. A ledger with no human owner keeps them, and says so.
-- ---------------------------------------------------------------------------
DO $heal$
DECLARE
    v_ledger   uuid;
    v_result   record;
    v_members  integer := 0;
    v_handed   integer := 0;
    v_deleted  integer := 0;
    v_unpinned integer := 0;
    v_skipped  integer := 0;
BEGIN
    FOR v_ledger IN
        SELECT DISTINCT o.ledger_id
          FROM (SELECT r.ledger_id, r.owner_user_id AS user_id FROM public.saved_reports r
                UNION
                SELECT p.ledger_id, p.user_id FROM public.report_pins p) o
         WHERE NOT EXISTS (SELECT 1
                             FROM public.user_ledger_grants g
                            WHERE g.ledger_id = o.ledger_id
                              AND g.user_id = o.user_id)
         ORDER BY o.ledger_id
    LOOP
        SELECT * INTO v_result
          FROM public.saved_reports_hand_over_former_members(v_ledger);
        v_members := v_members + v_result.members;
        v_handed := v_handed + v_result.handed_over;
        v_deleted := v_deleted + v_result.deleted;
        v_unpinned := v_unpinned + v_result.unpinned;
        v_skipped := v_skipped + v_result.skipped;
    END LOOP;

    RAISE NOTICE '306: % former member(s) handed over: % shared report(s) passed on, % private '
                 'report(s) and % pin(s) deleted; % left on a ledger with no human owner',
        v_members, v_handed, v_deleted, v_unpinned, v_skipped;
END $heal$;

-- ---------------------------------------------------------------------------
-- 9) A snapshot restore hands over what it puts back of former members
--
-- fn_ledger_snapshot_reconcile_external_refs as 302 left it (same signature, same
-- statements), plus a last step: after the restore's inserts, and before its deferred
-- checks and its count check fire, the ledger's former members are handed over through
-- 7 (see SNAPSHOTS in the header). The counts it returns are lowered by the reports and
-- pins that went, taken from the tables rather than from 7's result: a private report
-- deleted takes with it, by the foreign key, any pin another member kept on it. So
-- fn_ledger_snapshot_verify_restored still holds the ledger to exactly the snapshot's
-- rows, less those, as it does for the promotions. Both restore paths call it, so
-- neither body changes.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_ledger_snapshot_reconcile_external_refs(p_ledger_id uuid, p_expected jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    v_dropped bigint;
    v_reports bigint;
    v_pins    bigint;
BEGIN
    -- accounts → feed_connections: ON DELETE SET NULL (feed_connection_id).
    -- Deleting a bank connection unlinks its accounts; restoring a snapshot
    -- taken before the delete must leave them unlinked, not fail.
    UPDATE accounts a
       SET feed_connection_id = NULL
     WHERE a.ledger_id = p_ledger_id
       AND a.feed_connection_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM feed_connections f
                        WHERE f.id = a.feed_connection_id
                          AND f.ledger_id = a.ledger_id);

    -- txn_headers → ledger_operations: ON DELETE SET NULL (ledger_operation_id).
    -- Audit retention prunes runs past its window, which unstamps the rows they
    -- wrote; a restored row whose run has gone is unstamped the same way.
    UPDATE txn_headers h
       SET ledger_operation_id = NULL
     WHERE h.ledger_id = p_ledger_id
       AND h.ledger_operation_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM ledger_operations o
                        WHERE o.id = h.ledger_operation_id);

    -- ledger_operation_promotions → ledger_operations: ON DELETE CASCADE, on both
    -- the run FK and the composite (run, ledger) FK. Audit retention deletes a
    -- run's promotions with it; a restored promotion whose run has gone goes too.
    DELETE FROM ledger_operation_promotions p
     WHERE p.ledger_id = p_ledger_id
       AND NOT EXISTS (SELECT 1 FROM ledger_operations o
                        WHERE o.id = p.ledger_operation_id
                          AND o.ledger_id = p.ledger_id);
    GET DIAGNOSTICS v_dropped = ROW_COUNT;

    -- saved_reports and report_pins → user_ledger_grants (no FK: a rule of 306). The
    -- grants are not in a snapshot, so a removal after it left the removed member's
    -- reports and pins in it; they are handed over now as the removal handed them over.
    SELECT count(*) INTO v_reports FROM saved_reports r WHERE r.ledger_id = p_ledger_id;
    SELECT count(*) INTO v_pins FROM report_pins p WHERE p.ledger_id = p_ledger_id;
    PERFORM * FROM saved_reports_hand_over_former_members(p_ledger_id);
    v_reports := v_reports - (SELECT count(*) FROM saved_reports r WHERE r.ledger_id = p_ledger_id);
    v_pins := v_pins - (SELECT count(*) FROM report_pins p WHERE p.ledger_id = p_ledger_id);

    RETURN p_expected || jsonb_build_object(
        'ledger_operation_promotions',
        COALESCE((p_expected ->> 'ledger_operation_promotions')::bigint, 0) - v_dropped,
        'saved_reports',
        COALESCE((p_expected ->> 'saved_reports')::bigint, 0) - v_reports,
        'report_pins',
        COALESCE((p_expected ->> 'report_pins')::bigint, 0) - v_pins);
END;
$$;

COMMIT;
