-- Verify the permanent objects of migration 306: saved_reports.description, the spec
-- id parsers (saved_report_spec_uuid, saved_report_spec_ids,
-- saved_report_spec_fold_tag_id, saved_report_spec_tag_ids) and their one rewrite
-- (saved_report_spec_repoint), the two merges' repoints (saved_reports_repoint_tag on
-- lists, saved_reports_repoint_category) and a removed member's hand-over
-- (saved_reports_hand_over).
--
-- 306's one-off steps (the stored tagId moved into tagIds, members removed before it
-- handed over) run once over existing data; the C# upgrade rehearsal drives them over
-- fixtures. What stays behind is checked here, because every merge and every member
-- removal relies on it:
--
--   * the parsers read a hyphenated uuid string in either case and nothing else, never
--     casting a malformed value; a legacy tagId reads as one more tag;
--   * a repoint replaces one id, keeps each id once and in order, and leaves every
--     other element and key as stored;
--   * both repoints run as their owner, past RLS, so their own grant check is the only
--     access control they have: every refusal is exercised, and their one UPDATE is
--     pinned to one ledger, one id and one field, with updated_at left alone;
--   * the hand-over never takes a current member's reports, never hands them to the
--     system user or to a remover who is not an owner, and renames on a clash until
--     the name is free.
--
-- Run with:
--   psql -U coffer -d coffer -v ON_ERROR_STOP=1 \
--        -f db/test/verify_saved_report_lists_and_hand_over.sql
-- All assertions are plpgsql DO blocks; any failure aborts. ROLLBACK at the end.

BEGIN;

-- ---------------------------------------------------------------------------
-- saved_reports.description
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_ledger uuid := gen_random_uuid();
    v_user   uuid := gen_random_uuid();
BEGIN
    INSERT INTO ledgers (id, name) VALUES (v_ledger, 'Description Test');
    INSERT INTO users (id, display_name) VALUES (v_user, 'author');

    INSERT INTO saved_reports (ledger_id, owner_user_id, name, spec, description)
         VALUES (v_ledger, v_user, 'none', '{}'::jsonb, NULL),
                (v_ledger, v_user, 'longest', '{}'::jsonb, repeat('d', 500));

    BEGIN
        INSERT INTO saved_reports (ledger_id, owner_user_id, name, spec, description)
             VALUES (v_ledger, v_user, 'too long', '{}'::jsonb, repeat('d', 501));
        RAISE EXCEPTION 'FAIL: a 501-character description was stored';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    -- An empty description is NULL; the column holds one way to say "none".
    BEGIN
        INSERT INTO saved_reports (ledger_id, owner_user_id, name, spec, description)
             VALUES (v_ledger, v_user, 'empty', '{}'::jsonb, '');
        RAISE EXCEPTION 'FAIL: an empty description was stored';
    EXCEPTION WHEN check_violation THEN NULL;
    END;

    RAISE NOTICE 'OK: saved_reports.description';
END $$;

-- ---------------------------------------------------------------------------
-- The parsers and the rewrite
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_a uuid := '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
    v_b uuid := '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
    v_c uuid := '9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';
    v_got jsonb;
BEGIN
    -- saved_report_spec_uuid: a hyphenated uuid string in either case, and nothing else.
    IF public.saved_report_spec_uuid(to_jsonb(v_a::text)) IS DISTINCT FROM v_a
       OR public.saved_report_spec_uuid(to_jsonb(upper(v_a::text))) IS DISTINCT FROM v_a THEN
        RAISE EXCEPTION 'FAIL: saved_report_spec_uuid did not read a uuid string';
    END IF;
    IF public.saved_report_spec_uuid('5'::jsonb) IS NOT NULL
       OR public.saved_report_spec_uuid('null'::jsonb) IS NOT NULL
       OR public.saved_report_spec_uuid('"not-a-uuid"'::jsonb) IS NOT NULL
       OR public.saved_report_spec_uuid(to_jsonb(replace(v_a::text, '-', ''))) IS NOT NULL
       OR public.saved_report_spec_uuid(jsonb_build_array(v_a::text)) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: saved_report_spec_uuid read an id from a value that is none';
    END IF;

    -- saved_report_spec_ids: in order, each once, ids only; none when absent or not a list.
    IF public.saved_report_spec_ids(
           jsonb_build_object('categoryIds', jsonb_build_array(v_b::text, 'x', 7, upper(v_a::text), v_b::text)),
           'categoryIds') IS DISTINCT FROM ARRAY[v_b, v_a] THEN
        RAISE EXCEPTION 'FAIL: saved_report_spec_ids did not list each id once, in order';
    END IF;
    IF public.saved_report_spec_ids('{}'::jsonb, 'categoryIds') <> '{}'::uuid[]
       OR public.saved_report_spec_ids(jsonb_build_object('categoryIds', v_a::text), 'categoryIds') <> '{}'::uuid[] THEN
        RAISE EXCEPTION 'FAIL: saved_report_spec_ids listed ids under a key that holds no list';
    END IF;

    -- saved_report_spec_fold_tag_id: a uuid joins the list, null goes, anything else stays.
    v_got := public.saved_report_spec_fold_tag_id(jsonb_build_object('tagId', upper(v_a::text), 'kind', 'x'));
    IF v_got IS DISTINCT FROM jsonb_build_object('tagIds', jsonb_build_array(v_a::text), 'kind', 'x') THEN
        RAISE EXCEPTION 'FAIL: a legacy tagId was not folded into tagIds: %', v_got;
    END IF;
    v_got := public.saved_report_spec_fold_tag_id(
        jsonb_build_object('tagId', v_a::text, 'tagIds', jsonb_build_array(v_b::text)));
    IF v_got IS DISTINCT FROM jsonb_build_object('tagIds', jsonb_build_array(v_b::text, v_a::text)) THEN
        RAISE EXCEPTION 'FAIL: a legacy tagId was not appended to the list: %', v_got;
    END IF;
    v_got := public.saved_report_spec_fold_tag_id(
        jsonb_build_object('tagId', v_a::text, 'tagIds', jsonb_build_array(upper(v_a::text))));
    IF v_got IS DISTINCT FROM jsonb_build_object('tagIds', jsonb_build_array(upper(v_a::text))) THEN
        RAISE EXCEPTION 'FAIL: a legacy tagId the list already holds was not just removed: %', v_got;
    END IF;
    IF public.saved_report_spec_fold_tag_id('{"tagId": null, "kind": "x"}'::jsonb) IS DISTINCT FROM '{"kind": "x"}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: a null tagId was not removed';
    END IF;
    IF public.saved_report_spec_fold_tag_id('{"tagId": 5}'::jsonb) IS DISTINCT FROM '{"tagId": 5}'::jsonb
       OR public.saved_report_spec_fold_tag_id('{"tagId": "not-a-uuid"}'::jsonb) IS DISTINCT FROM '{"tagId": "not-a-uuid"}'::jsonb
       OR public.saved_report_spec_fold_tag_id(jsonb_build_object('tagId', v_a::text, 'tagIds', 'x'))
          IS DISTINCT FROM jsonb_build_object('tagId', v_a::text, 'tagIds', 'x')
       OR public.saved_report_spec_fold_tag_id('{"kind": "x"}'::jsonb) IS DISTINCT FROM '{"kind": "x"}'::jsonb THEN
        RAISE EXCEPTION 'FAIL: a spec with no foldable tagId was changed';
    END IF;

    -- saved_report_spec_tag_ids: the list, a legacy tagId included.
    IF public.saved_report_spec_tag_ids(jsonb_build_object('tagIds', jsonb_build_array(v_b::text), 'tagId', v_a::text))
       IS DISTINCT FROM ARRAY[v_b, v_a] THEN
        RAISE EXCEPTION 'FAIL: saved_report_spec_tag_ids left out the legacy tagId';
    END IF;

    -- saved_report_spec_repoint: the one id replaced, each id once where it first
    -- appeared, every other element exactly as stored, every other key untouched.
    v_got := public.saved_report_spec_repoint(
        jsonb_build_object('tagIds', jsonb_build_array(v_c::text, upper(v_a::text), 'x', v_b::text, v_a::text),
                           'categoryIds', jsonb_build_array(v_a::text)),
        'tagIds', v_a, v_b);
    IF v_got IS DISTINCT FROM jsonb_build_object(
           'tagIds', jsonb_build_array(v_c::text, v_b::text, 'x'),
           'categoryIds', jsonb_build_array(v_a::text)) THEN
        RAISE EXCEPTION 'FAIL: saved_report_spec_repoint wrote %', v_got;
    END IF;
    IF public.saved_report_spec_repoint(jsonb_build_object('tagIds', v_a::text), 'tagIds', v_a, v_b)
       IS DISTINCT FROM jsonb_build_object('tagIds', v_a::text) THEN
        RAISE EXCEPTION 'FAIL: saved_report_spec_repoint changed a key that holds no list';
    END IF;

    RAISE NOTICE 'OK: the spec parsers and saved_report_spec_repoint';
END $$;

-- ---------------------------------------------------------------------------
-- saved_reports_repoint_tag and saved_reports_repoint_category
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_ledger    uuid := gen_random_uuid();
    v_other     uuid := gen_random_uuid();
    v_editor    uuid := gen_random_uuid();
    v_viewer    uuid := gen_random_uuid();
    v_member    uuid := gen_random_uuid();
    v_from      uuid := gen_random_uuid();
    v_to        uuid := gen_random_uuid();
    v_unrelated uuid := gen_random_uuid();
    v_foreign   uuid := gen_random_uuid();
    v_cat_from  uuid := gen_random_uuid();
    v_cat_to    uuid := gen_random_uuid();
    v_cat_kept  uuid := gen_random_uuid();
    v_bank      uuid := gen_random_uuid();
    v_cat_away  uuid := gen_random_uuid();
    v_stamp     timestamptz := TIMESTAMPTZ '2026-01-02 03:04:05+00';
    v_before    jsonb;
    v_repointed integer;
    v_visible   integer;
BEGIN
    INSERT INTO ledgers (id, name) VALUES (v_ledger, 'Repoint Test'), (v_other, 'Repoint Other');
    INSERT INTO users (id, display_name)
         VALUES (v_editor, 'editor'), (v_viewer, 'viewer'), (v_member, 'member');
    INSERT INTO user_ledger_grants (user_id, ledger_id, role)
         VALUES (v_member, v_ledger, 'owner'), (v_editor, v_ledger, 'editor'),
                (v_viewer, v_ledger, 'viewer'), (v_member, v_other, 'owner');
    INSERT INTO tags (id, ledger_id, name)
         VALUES (v_from, v_ledger, 'from'), (v_to, v_ledger, 'to'),
                (v_unrelated, v_ledger, 'unrelated'), (v_foreign, v_other, 'foreign');
    INSERT INTO accounts (id, ledger_id, name, account_type, category_kind) VALUES
        (v_cat_from, v_ledger, 'category from', 'category', 'expense'),
        (v_cat_to,   v_ledger, 'category to',   'category', 'expense'),
        (v_cat_kept, v_ledger, 'category kept', 'category', 'expense'),
        (v_cat_away, v_other,  'category away', 'category', 'expense');
    INSERT INTO accounts (id, ledger_id, name, account_type) VALUES (v_bank, v_ledger, 'bank', 'bank');

    INSERT INTO saved_reports (ledger_id, owner_user_id, name, spec, visibility, updated_at) VALUES
        (v_ledger, v_editor, 'editor own',
            jsonb_build_object('tagIds', jsonb_build_array(v_from::text), 'kind', 'spending',
                               'categoryIds', jsonb_build_array(v_cat_from::text, v_cat_kept::text)),
            'private', v_stamp),
        -- Both tags listed: after the merge the target is listed once, where it was first.
        (v_ledger, v_member, 'member private',
            jsonb_build_object('tagIds', jsonb_build_array(v_to::text, v_from::text),
                               'categoryIds', jsonb_build_array(v_cat_to::text, v_cat_from::text)),
            'private', v_stamp),
        -- A legacy tagId, saved by an SPA older than tagIds: folded when rewritten.
        (v_ledger, v_member, 'member shared', jsonb_build_object('tagId', v_from::text), 'ledger', v_stamp),
        (v_ledger, v_member, 'other ids',
            jsonb_build_object('tagIds', jsonb_build_array(v_unrelated::text),
                               'categoryIds', jsonb_build_array(v_cat_kept::text)),
            'ledger', v_stamp),
        -- Another ledger's report naming this ledger's ids: never this ledger's.
        (v_other, v_member, 'cross ledger',
            jsonb_build_object('tagIds', jsonb_build_array(v_from::text),
                               'categoryIds', jsonb_build_array(v_cat_from::text)),
            'ledger', v_stamp);

    SELECT jsonb_object_agg(name, spec) INTO v_before
      FROM saved_reports WHERE ledger_id IN (v_ledger, v_other);

    -- No caller, a viewer: both refused, by both repoints.
    PERFORM set_config('app.user_id', '', true);
    BEGIN
        PERFORM public.saved_reports_repoint_tag(v_ledger, v_from, v_to);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_tag ran with no caller';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.saved_reports_repoint_category(v_ledger, v_cat_from, v_cat_to);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_category ran with no caller';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    PERFORM set_config('app.user_id', v_viewer::text, true);
    BEGIN
        PERFORM public.saved_reports_repoint_tag(v_ledger, v_from, v_to);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_tag ran for a viewer';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.saved_reports_repoint_category(v_ledger, v_cat_from, v_cat_to);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_category ran for a viewer';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;

    PERFORM set_config('app.user_id', v_editor::text, true);

    -- The same id twice, an id of another ledger, or not a category: refused.
    BEGIN
        PERFORM public.saved_reports_repoint_tag(v_ledger, v_from, v_from);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_tag repointed a tag onto itself';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.saved_reports_repoint_tag(v_ledger, v_from, v_foreign);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_tag repointed onto another ledger''s tag';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.saved_reports_repoint_category(v_ledger, v_cat_from, v_cat_from);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_category repointed a category onto itself';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.saved_reports_repoint_category(v_ledger, v_cat_from, v_cat_away);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_category repointed onto another ledger''s category';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.saved_reports_repoint_category(v_ledger, v_cat_from, v_bank);
        RAISE EXCEPTION 'FAIL: saved_reports_repoint_category repointed onto an account that is no category';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    IF (SELECT jsonb_object_agg(name, spec) FROM saved_reports WHERE ledger_id IN (v_ledger, v_other))
       IS DISTINCT FROM v_before THEN
        RAISE EXCEPTION 'FAIL: a refused repoint changed a report';
    END IF;

    -- The tag merge.
    SELECT r.repointed, r.repointed_visible INTO v_repointed, v_visible
      FROM public.saved_reports_repoint_tag(v_ledger, v_from, v_to) r;
    -- Three reports of this ledger named the tag; the editor sees its own and the shared
    -- one, never the other member's private one.
    IF v_repointed <> 3 OR v_visible <> 2 THEN
        RAISE EXCEPTION 'FAIL: tag repoint reported % changed, % visible (expected 3, 2)', v_repointed, v_visible;
    END IF;
    IF (SELECT spec -> 'tagIds' FROM saved_reports WHERE name = 'editor own') IS DISTINCT FROM jsonb_build_array(v_to::text)
       OR (SELECT spec -> 'tagIds' FROM saved_reports WHERE name = 'member private') IS DISTINCT FROM jsonb_build_array(v_to::text)
       OR (SELECT spec FROM saved_reports WHERE name = 'member shared')
          IS DISTINCT FROM jsonb_build_object('tagIds', jsonb_build_array(v_to::text)) THEN
        RAISE EXCEPTION 'FAIL: the tag repoint did not leave each list naming the target once';
    END IF;

    -- The category merge.
    SELECT r.repointed, r.repointed_visible INTO v_repointed, v_visible
      FROM public.saved_reports_repoint_category(v_ledger, v_cat_from, v_cat_to) r;
    IF v_repointed <> 2 OR v_visible <> 1 THEN
        RAISE EXCEPTION 'FAIL: category repoint reported % changed, % visible (expected 2, 1)', v_repointed, v_visible;
    END IF;
    IF (SELECT spec -> 'categoryIds' FROM saved_reports WHERE name = 'editor own')
          IS DISTINCT FROM jsonb_build_array(v_cat_to::text, v_cat_kept::text)
       OR (SELECT spec -> 'categoryIds' FROM saved_reports WHERE name = 'member private')
          IS DISTINCT FROM jsonb_build_array(v_cat_to::text) THEN
        RAISE EXCEPTION 'FAIL: the category repoint did not leave each list naming the target once';
    END IF;

    -- Nothing else: another ledger, other ids, other keys, updated_at.
    IF (SELECT spec FROM saved_reports WHERE name = 'cross ledger') IS DISTINCT FROM
           jsonb_build_object('tagIds', jsonb_build_array(v_from::text),
                              'categoryIds', jsonb_build_array(v_cat_from::text)) THEN
        RAISE EXCEPTION 'FAIL: a repoint reached a report of another ledger';
    END IF;
    IF (SELECT spec FROM saved_reports WHERE name = 'other ids') IS DISTINCT FROM
           jsonb_build_object('tagIds', jsonb_build_array(v_unrelated::text),
                              'categoryIds', jsonb_build_array(v_cat_kept::text)) THEN
        RAISE EXCEPTION 'FAIL: a repoint changed a report on other ids';
    END IF;
    IF (SELECT spec ->> 'kind' FROM saved_reports WHERE name = 'editor own') IS DISTINCT FROM 'spending' THEN
        RAISE EXCEPTION 'FAIL: a repoint changed another field of the spec';
    END IF;
    IF EXISTS (SELECT 1 FROM saved_reports WHERE ledger_id IN (v_ledger, v_other) AND updated_at <> v_stamp) THEN
        RAISE EXCEPTION 'FAIL: a repoint moved a report''s updated_at';
    END IF;

    RAISE NOTICE 'OK: saved_reports_repoint_tag and saved_reports_repoint_category';
END $$;

-- ---------------------------------------------------------------------------
-- saved_reports_hand_over
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_system  uuid := '00000000-0000-0000-0000-000000000001';
    v_ledger  uuid := gen_random_uuid();
    v_owner   uuid := gen_random_uuid();
    v_elder   uuid := gen_random_uuid();
    v_editor  uuid := gen_random_uuid();
    v_member  uuid := gen_random_uuid();
    v_leaver  uuid := gen_random_uuid();
    v_shared  uuid := gen_random_uuid();
    v_mine    uuid := gen_random_uuid();
    v_stamp   timestamptz := TIMESTAMPTZ '2026-01-02 03:04:05+00';
    v_result  record;
    v_names   text[];
BEGIN
    INSERT INTO ledgers (id, name) VALUES (v_ledger, 'Hand-over Test');
    INSERT INTO users (id, display_name) VALUES
        (v_owner, 'Owner A'), (v_elder, 'Owner B'), (v_editor, 'Editor C'),
        (v_member, 'Member D'), (v_leaver, 'Owner E');
    -- The system user's grant is the oldest; it is still never an heir.
    INSERT INTO user_ledger_grants (user_id, ledger_id, role, granted_at) VALUES
        (v_system, v_ledger, 'owner',  TIMESTAMPTZ '2025-01-01 00:00:00+00'),
        (v_elder,  v_ledger, 'owner',  TIMESTAMPTZ '2025-02-01 00:00:00+00'),
        (v_owner,  v_ledger, 'owner',  TIMESTAMPTZ '2025-03-01 00:00:00+00'),
        (v_editor, v_ledger, 'editor', TIMESTAMPTZ '2025-04-01 00:00:00+00'),
        (v_member, v_ledger, 'viewer', TIMESTAMPTZ '2025-05-01 00:00:00+00'),
        (v_leaver, v_ledger, 'owner',  TIMESTAMPTZ '2025-06-01 00:00:00+00');

    -- The owner already uses "Report B" and "Report B (from Member D)".
    INSERT INTO saved_reports (ledger_id, owner_user_id, name, spec, visibility, updated_at) VALUES
        (v_ledger, v_owner, 'Report B', '{}'::jsonb, 'private', v_stamp),
        (v_ledger, v_owner, 'Report B (from Member D)', '{}'::jsonb, 'private', v_stamp);
    INSERT INTO saved_reports (id, ledger_id, owner_user_id, name, spec, visibility, updated_at) VALUES
        (v_shared, v_ledger, v_member, 'Report B', '{"kind": "x"}'::jsonb, 'ledger', v_stamp),
        (gen_random_uuid(), v_ledger, v_member, 'Report A', '{}'::jsonb, 'ledger', v_stamp),
        (v_mine, v_ledger, v_member, 'Mine alone', '{}'::jsonb, 'private', v_stamp),
        (gen_random_uuid(), v_ledger, v_leaver, 'Report C', '{}'::jsonb, 'ledger', v_stamp);
    INSERT INTO report_pins (user_id, ledger_id, saved_report_id, catalog_key, sort_order) VALUES
        (v_member, v_ledger, v_mine, NULL, 0),
        (v_member, v_ledger, NULL, 'income-and-expenses', 1),
        (v_editor, v_ledger, v_shared, NULL, 0);

    -- A current member's reports are never taken.
    BEGIN
        PERFORM public.saved_reports_hand_over(v_ledger, v_member, v_owner);
        RAISE EXCEPTION 'FAIL: the hand-over took the reports of a member who still holds a grant';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    DELETE FROM user_ledger_grants WHERE ledger_id = v_ledger AND user_id IN (v_member, v_leaver);

    -- A remover who is not an owner of the ledger is no heir.
    BEGIN
        PERFORM public.saved_reports_hand_over(v_ledger, v_member, v_editor);
        RAISE EXCEPTION 'FAIL: the hand-over gave the reports to an editor';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    SELECT * INTO v_result FROM public.saved_reports_hand_over(v_ledger, v_member, v_owner);
    IF v_result.heir_user_id IS DISTINCT FROM v_owner OR v_result.handed_over <> 2 OR v_result.renamed <> 1
       OR v_result.deleted <> 1 OR v_result.unpinned <> 2 THEN
        RAISE EXCEPTION 'FAIL: the hand-over reported %', v_result;
    END IF;

    SELECT array_agg(name ORDER BY name COLLATE "C") INTO v_names
      FROM saved_reports WHERE ledger_id = v_ledger AND owner_user_id = v_owner;
    IF v_names IS DISTINCT FROM ARRAY['Report A', 'Report B', 'Report B (from Member D)', 'Report B (from Member D) 2'] THEN
        RAISE EXCEPTION 'FAIL: the heir holds %', v_names;
    END IF;
    IF (SELECT name FROM saved_reports WHERE id = v_shared) IS DISTINCT FROM 'Report B (from Member D) 2'
       OR (SELECT spec FROM saved_reports WHERE id = v_shared) IS DISTINCT FROM '{"kind": "x"}'::jsonb
       OR (SELECT visibility FROM saved_reports WHERE id = v_shared) IS DISTINCT FROM 'ledger' THEN
        RAISE EXCEPTION 'FAIL: the renamed report changed more than its owner and name';
    END IF;
    IF EXISTS (SELECT 1 FROM saved_reports WHERE id = v_mine) THEN
        RAISE EXCEPTION 'FAIL: the member''s private report was kept';
    END IF;
    IF EXISTS (SELECT 1 FROM report_pins WHERE ledger_id = v_ledger AND user_id = v_member) THEN
        RAISE EXCEPTION 'FAIL: the member''s pins were kept';
    END IF;
    -- Another member's pin on a shared report that passed on still opens it.
    IF NOT EXISTS (SELECT 1 FROM report_pins WHERE user_id = v_editor AND saved_report_id = v_shared) THEN
        RAISE EXCEPTION 'FAIL: another member''s pin on a handed-over report was deleted';
    END IF;
    IF EXISTS (SELECT 1 FROM saved_reports WHERE ledger_id = v_ledger AND updated_at <> v_stamp) THEN
        RAISE EXCEPTION 'FAIL: the hand-over moved a report''s updated_at';
    END IF;

    -- An owner who removed themselves: the longest-standing other human owner inherits,
    -- not the system user, whose grant is older.
    SELECT * INTO v_result FROM public.saved_reports_hand_over(v_ledger, v_leaver, v_leaver);
    IF v_result.heir_user_id IS DISTINCT FROM v_elder THEN
        RAISE EXCEPTION 'FAIL: a self-removal handed the reports to %', v_result.heir_user_id;
    END IF;
    IF (SELECT owner_user_id FROM saved_reports WHERE ledger_id = v_ledger AND name = 'Report C') IS DISTINCT FROM v_elder THEN
        RAISE EXCEPTION 'FAIL: the self-removed owner''s report did not pass to the longest-standing owner';
    END IF;

    -- Named as the remover, the system user is no heir either.
    INSERT INTO saved_reports (ledger_id, owner_user_id, name, spec, visibility)
         VALUES (v_ledger, v_member, 'Late', '{}'::jsonb, 'ledger');
    SELECT * INTO v_result FROM public.saved_reports_hand_over(v_ledger, v_member, v_system);
    IF v_result.heir_user_id IS DISTINCT FROM v_elder THEN
        RAISE EXCEPTION 'FAIL: the system user as remover made % the heir', v_result.heir_user_id;
    END IF;

    RAISE NOTICE 'OK: saved_reports_hand_over';
END $$;

ROLLBACK;
