-- =============================================================================
-- 308 — an account left out of net worth, a security merge's saved-report repoint,
--       and the Returns report's account keys
-- =============================================================================
--
-- WHY
-- ---
-- Net worth summed every real account: an account an owner tracks but does not own
-- outright (a club's treasury, a relative's account kept for them) had no way out of
-- it (FU-113, ADR-0118). Reports now filter on securities (Portfolio, Capital gains,
-- Investment income), and an id inside a spec is the one reference no foreign key
-- covers: a security merge deactivates the source, so a saved report filtering on it
-- would silently match nothing from then on, as 306 found for tags and categories. And
-- the Returns report now follows a group of accounts (ADR-0118): its spec names them in
-- "accountIds", a list, where it named one in "accountId", and "showEachAccount"
-- replaces "includeAccounts".
--
-- WHAT
-- ----
--   1. accounts.counts_in_net_worth: boolean, NOT NULL, default true. Every existing
--      and imported account counts, as before; an owner unticks it in the account
--      editor. Read by net worth, its history and the Net worth reports; inert on a
--      category and on a holdings sibling, whose value folds into its brokerage.
--
--   2. saved_reports_repoint_security: the category repoint's twin (306) for
--      "securityIds", SECURITY DEFINER for the same reason, with the same checks (an
--      owner or editor grant on the ledger, 42501; two different securities of the
--      ledger, 22023) and the same result. Called by the security merge, inside its
--      transaction.
--
--   3. Every stored Returns spec (kind "returns") that holds "accountId" or
--      "includeAccounts", or gives no "showEachAccount", is rewritten into the new keys,
--      so it reads after this release exactly as it read before (the API read
--      "accountId" as the one brokerage the report follows, and "includeAccounts",
--      absent meaning true, as each brokerage's line beside the ledger's, never beside
--      one account's; "showEachAccount" absent now means false, so a spec with neither
--      legacy key gets it as true):
--        * a stored "accountIds" is dropped: the release before never read it on a Returns
--          spec (the old SPA's search kept it for every kind, so a carried-over link could
--          store one), so the accounts come from "accountId" alone;
--        * "accountId" one uuid string: "accountIds" becomes the list of that one id, in
--          lower case; "showEachAccount" is false unless the spec already gives it;
--        * "accountId" JSON null, empty text or absent (the API read empty text as
--          absent): "showEachAccount", unless the spec already gives it, is
--          "includeAccounts" as the API read it: off only when it holds the one value false
--          (JSON false, or the string in any case);
--        * "accountId" and "includeAccounts" are then removed;
--        * "accountId" anything else (a number, a malformed string): left as it is. The
--          API refuses such a spec as it did before (the 306 rule for a malformed
--          "tagId"), and still reads the legacy keys, so nothing changes for it.
--      A value counts as given when it holds a non-null value, as the API reads a
--      stored key (saved_report_spec_texts). updated_at is not touched: no owner
--      edited the report.
--
-- DETERMINISTIC. Every value is derived from the rows: no clock, no session setting.
--
-- RERUNNABLE OVER ITS OWN RESULT. The runner journals the script after the COMMIT
-- below, so a stop between the two runs it again. Each step is idempotent by
-- construction: the column is added if missing, functions are replaced, and a Returns
-- spec rewritten by step 3 holds no legacy key any more and gives "showEachAccount"
-- (one left as it is is left again).
--
-- SNAPSHOTS capture accounts and saved_reports whole-row, the new column with them,
-- and are not rewritten. A restore refuses a snapshot whose schema version is not the
-- live one, so none taken before this migration can bring a legacy Returns key back
-- or restore an account without the column.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) accounts.counts_in_net_worth
-- ---------------------------------------------------------------------------
ALTER TABLE public.accounts
    ADD COLUMN IF NOT EXISTS counts_in_net_worth boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.accounts.counts_in_net_worth IS
    'Whether the account counts in net worth (FU-113, ADR-0118, mig 308): false leaves it '
    'out of net worth, its history and the Net worth reports; its balance stays in its '
    'register and in the sidebar''s totals. Default true. Inert on a category and on a '
    'holdings sibling, whose value folds into its brokerage.';

-- ---------------------------------------------------------------------------
-- 2) saved_reports_repoint_security — the security merge, as the category merge
--
-- A merge deactivates the source and keeps its row, so a saved report filtering on it
-- would match nothing from then on; the merge moves the source's lots and trades to the
-- target, so the target's filter covers everything the source's did. SECURITY DEFINER
-- for the tag repoint's reason (other members' private reports are out of the merging
-- member's reach under RLS), so it checks the caller itself, as the other repoints do:
-- an owner or editor grant on the ledger, and two different securities of that ledger.
-- The one field it writes is "securityIds"; updated_at stays.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saved_reports_repoint_security(
    p_ledger_id uuid, p_from_security_id uuid, p_to_security_id uuid)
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
        RAISE EXCEPTION 'saved_reports_repoint_security: the caller holds no owner or editor grant on this ledger'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_from_security_id IS NULL OR p_to_security_id IS NULL OR p_from_security_id = p_to_security_id
       OR (SELECT count(*)
             FROM public.securities s
            WHERE s.ledger_id = p_ledger_id
              AND s.id IN (p_from_security_id, p_to_security_id)) <> 2 THEN
        RAISE EXCEPTION 'saved_reports_repoint_security: the two securities must differ and both belong to the ledger'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    RETURN QUERY
    WITH changed AS (
        UPDATE public.saved_reports r
           SET spec = public.saved_report_spec_repoint(r.spec, 'securityIds', p_from_security_id, p_to_security_id)
         WHERE r.ledger_id = p_ledger_id
           AND p_from_security_id = ANY (public.saved_report_spec_ids(r.spec, 'securityIds'))
        RETURNING r.owner_user_id, r.visibility
    )
    SELECT count(*)::integer,
           (count(*) FILTER (WHERE c.owner_user_id = v_user OR c.visibility = 'ledger'))::integer
      FROM changed c;
END;
$fn$;

COMMENT ON FUNCTION public.saved_reports_repoint_security(uuid, uuid, uuid) IS
    'SECURITY DEFINER (mig 308): rewrites the merged-away security to the target in '
    'saved_reports.spec.securityIds across members on a security merge, after the caller''s '
    'owner/editor grant check; the only field it writes. Returns the reports changed and '
    'those the caller can see. A second ledger-access check beside RLS: it must follow any '
    'change to the write-role predicate.';

REVOKE ALL ON FUNCTION public.saved_reports_repoint_security(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.saved_reports_repoint_security(uuid, uuid, uuid) TO coffer_app;

-- ---------------------------------------------------------------------------
-- 3) Stored Returns specs: "accountId" and "includeAccounts" become "accountIds" and
--    "showEachAccount"; a stored "accountIds", never read on a Returns spec, is dropped.
--
-- saved_report_spec_texts reads a key's value as the API reads a stored key
-- (ReportsEndpoints.StoredValues): an array as each of its elements, anything else as
-- itself, JSON null as nothing, each as its text. IMMUTABLE with a pinned search_path
-- like 306's parsers, and not STRICT: an absent key (SQL NULL) is nothing too. Only its
-- owner calls it, so PUBLIC's EXECUTE is revoked.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.saved_report_spec_texts(p_value jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, public
AS $fn$
    SELECT COALESCE(pg_catalog.array_agg(e.value #>> '{}' ORDER BY e.ord), '{}')
      FROM pg_catalog.jsonb_array_elements(
               CASE WHEN pg_catalog.jsonb_typeof(p_value) = 'array' THEN p_value
                    ELSE pg_catalog.jsonb_build_array(p_value)
               END) WITH ORDINALITY AS e(value, ord)
     WHERE pg_catalog.jsonb_typeof(e.value) <> 'null';
$fn$;

COMMENT ON FUNCTION public.saved_report_spec_texts(jsonb) IS
    'A saved report spec''s value as the API reads a stored key: an array as each element, '
    'anything else as itself, JSON null or absent as nothing, each as its text (mig 308).';

REVOKE ALL ON FUNCTION public.saved_report_spec_texts(jsonb) FROM PUBLIC;

DO $returns$
DECLARE
    v_rewritten bigint;
BEGIN
    WITH stored AS (
        SELECT r.id, r.spec,
               public.saved_report_spec_texts(r.spec -> 'accountId') AS account_texts
          FROM public.saved_reports r
    ),
    legacy AS (
        SELECT r.id,
               -- A Returns report never read "accountIds" before this release (the old SPA's
               -- search kept it for every kind, so a carried-over link could store one): the
               -- accounts come from the old keys alone, and a stored list is dropped.
               r.spec - 'accountId' - 'includeAccounts' - 'accountIds' AS rest,
               -- One value that is a uuid, as the API reads the key (TryGuid of its one value).
               CASE WHEN pg_catalog.cardinality(r.account_texts) = 1
                    THEN public.saved_report_spec_uuid(pg_catalog.to_jsonb(r.account_texts[1]))
               END AS account_id,
               -- No account: absent, JSON null, or empty text, which the API reads as absent.
               pg_catalog.cardinality(r.account_texts) = 0
                   OR (pg_catalog.cardinality(r.account_texts) = 1 AND r.account_texts[1] = '') AS no_account,
               pg_catalog.cardinality(public.saved_report_spec_texts(r.spec -> 'showEachAccount')) > 0 AS each_given,
               public.saved_report_spec_texts(r.spec -> 'includeAccounts') AS include_accounts
          FROM stored r
         -- The kind as the API matches it: exactly one value, "returns".
         WHERE public.saved_report_spec_texts(r.spec -> 'kind') = ARRAY['returns']
           AND (r.spec -> 'accountId' IS NOT NULL OR r.spec -> 'includeAccounts' IS NOT NULL
                -- Neither key: the ledger with each brokerage's line, which the new
                -- default (off) would no longer draw.
                OR pg_catalog.cardinality(public.saved_report_spec_texts(r.spec -> 'showEachAccount')) = 0)
    )
    UPDATE public.saved_reports r
       SET spec = l.rest
                  || CASE WHEN l.account_id IS NOT NULL
                          THEN pg_catalog.jsonb_build_object(
                                   'accountIds', pg_catalog.jsonb_build_array(l.account_id::text))
                          ELSE '{}'::jsonb
                     END
                  || CASE WHEN l.each_given THEN '{}'::jsonb
                          ELSE pg_catalog.jsonb_build_object(
                                   'showEachAccount',
                                   l.account_id IS NULL
                                   AND NOT (pg_catalog.cardinality(l.include_accounts) = 1
                                            AND pg_catalog.lower(l.include_accounts[1]) = 'false'))
                     END
      FROM legacy l
     WHERE r.id = l.id
       AND (l.account_id IS NOT NULL OR l.no_account);
    GET DIAGNOSTICS v_rewritten = ROW_COUNT;

    RAISE NOTICE '308: % saved Returns report(s) now name their accounts in accountIds and showEachAccount', v_rewritten;
END $returns$;

COMMIT;
