-- =====================================================================================================================
-- 196 CA-8.4 — time-sensitive questions with a freshness date (owner decisions 31 Dec 2026: D3 "stale_after = news date
--   + 365 days, the 365 as admin config"; "time-sensitive rule now = excluded only after stale_after").
--   NEW      questions.stale_after date NULL — the first IST day on which a time-sensitive question is no longer served.
--            The app sets it for Current Affairs questions (news date + CA_STALE_AFTER_DAYS, default 365). No default,
--            no backfill: every existing row stays NULL.
--   CHANGED  fn_qf_version_is_servable (the 190 body + ONE condition): a time-sensitive question is servable only while
--            stale_after is set AND later than today's IST date. time_sensitive with stale_after NULL = served nowhere,
--            exactly as before (IMPORTER-POLISH-B); a non-time-sensitive question ignores stale_after; a question of a
--            passage set is still not servable on its own (190). Same signature, language, volatility (STABLE — now()
--            is stable within a statement), search_path '' and ACL (CREATE OR REPLACE keeps it; proved
--            below: the ACL is identical before and after, and anon / authenticated / PUBLIC have no EXECUTE — since 087
--            only the owner may run it; no grant is added).
--            Not SECURITY DEFINER (SECDEF count unchanged).
--   Every reader of the function inherits the rule: the mock builder and the mock_questions guard (so a fresh CA
--   question may enter the CA10 Daily 10Q), fn_memory_lock_add / fn_memory_lock_answer (bodies UNCHANGED, owner D5),
--   practice answers, battles. App-side readers that filter time_sensitive = false stay as they are (they exclude more).
--   No new table, no trigger, no policy, no function besides the one above. No row is changed.
-- Order: CI-DB-WAIT → backup (--resilient, 100%) → TLS → --pre gates (CA84-LIVE --pre and every live gate naming
--   fn_qf_version_is_servable, one at a time) → dry run → owner "go DB" → apply → verify → ledger → types → the CA-8.4
--   code on the owner's "release" (the code reads stale_after, so it ships AFTER this migration).
-- Rollback: docs/database/rollback/196_rollback.sql (restores the 190 body byte-exactly, then drops the column; roll the
--   CA-8.4 code back FIRST — it reads questions.stale_after).
-- No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: CA-8-4 (offline), CA84-LIVE (--pre and post-apply), EXAM-INTAKE-E2-LIVE L-0a lists 196.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF to_regclass('public.ca_sync_runs') IS NULL THEN
        RAISE EXCEPTION 'CA_FRESH_196_PREFLIGHT: 195 is not applied (ca_sync_runs missing)';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'stale_after') THEN
        RAISE EXCEPTION 'CA_FRESH_196_PREFLIGHT: questions.stale_after exists already (applied, or made by hand)';
    END IF;
    IF md5(pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) <> '7626d8dc49bb32f095e6f89826a42042' THEN
        RAISE EXCEPTION 'CA_FRESH_196_PREFLIGHT: fn_qf_version_is_servable is not the 190 body';
    END IF;
    -- the ACL before the replace, for the proof (transaction-local; the runner applies the file in one transaction)
    PERFORM set_config('app.ca_fresh_servable_acl', (SELECT coalesce(proacl::text, '<default>') FROM pg_proc
                                               WHERE oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure), true);
END
$pre$;

-- ------------------------------------------------------------------ 1. the column
ALTER TABLE public.questions ADD COLUMN stale_after date;
COMMENT ON COLUMN public.questions.stale_after IS
    'CA-8.4 (196): for a time-sensitive question, the first IST day on which it is no longer served (mocks, Daily 10Q, Memory Lock, practice answers). NULL on a time-sensitive question = never served. Ignored when time_sensitive is false.';
COMMENT ON COLUMN public.questions.time_sensitive IS
    'IMPORTER-POLISH-B (174) + CA-8.4 (196): a time-sensitive question is served only while stale_after is set and later than today (IST); with stale_after NULL it is never selected for mocks, practice or Daily 10Q.';

-- ------------------------------------------------------------------ 2. the servable rule (the 190 body + the freshness condition)
CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable(p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT public.fn_qf_version_key_problem(p_version_id) IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.question_versions v
                       JOIN public.questions q ON q.id = v.question_id
                      WHERE v.id = p_version_id
                        AND (v.passage_version_id IS NOT NULL
                             OR (q.time_sensitive AND (q.stale_after IS NULL OR q.stale_after <= (now() AT TIME ZONE 'Asia/Kolkata')::date))));
$function$;

-- ------------------------------------------------------------------ 3. proof
DO $proof$
DECLARE
    v_def text := pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure);
BEGIN
    IF v_def NOT LIKE '%q.stale_after IS NULL OR q.stale_after <= (now() AT TIME ZONE ''Asia/Kolkata'')::date%' THEN
        RAISE EXCEPTION 'CA_FRESH_196_PROOF: the new servable body is not in place';
    END IF;
    IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure) THEN
        RAISE EXCEPTION 'CA_FRESH_196_PROOF: fn_qf_version_is_servable became SECURITY DEFINER';
    END IF;
    IF coalesce(current_setting('app.ca_fresh_servable_acl', true), '') = ''
       OR (SELECT coalesce(proacl::text, '<default>') FROM pg_proc WHERE oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure)
          IS DISTINCT FROM current_setting('app.ca_fresh_servable_acl', true) THEN
        RAISE EXCEPTION 'CA_FRESH_196_PROOF: fn_qf_version_is_servable ACL changed by the replace';
    END IF;
    IF has_function_privilege('anon', 'public.fn_qf_version_is_servable(uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_qf_version_is_servable(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'CA_FRESH_196_PROOF: fn_qf_version_is_servable is executable by anon / authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM public.questions WHERE stale_after IS NOT NULL) THEN
        RAISE EXCEPTION 'CA_FRESH_196_PROOF: a row has stale_after (no backfill expected)';
    END IF;
END
$proof$;
