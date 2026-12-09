-- =====================================================================================================================
-- 164 QUESTION-SUBTOPIC-MAP (owner Step 0 decisions 2026-12-09: S-1 B AI paste flow for the remainder as UNTRUSTED input,
-- Hindi aliases over time; S-2 A the guard inside fn_publish_question_version; S-3 A SSC GD only, through a per-exam flag;
-- S-4 A the standard keyword threshold; S-5 A single-subtopic topics are SUGGESTIONS to approve, never auto-applied).
-- A question's subtopic lives on questions.subtopic_id (not frozen after publish: setting it needs no new version). The
-- FK checks only that the node is a SUBTOPIC — not that it belongs to the question's topic; every write path added here does.
--   1. exams.require_subtopic_on_publish boolean NOT NULL DEFAULT false — the per-exam flag (S-3).
--   2. question_subtopic_suggestions — one row per suggestion (source keyword / single_subtopic / ai; evidence jsonb =
--      matched keywords or the AI's rationale, stored as DATA, never executed or rendered as markup); status pending →
--      approved / changed / skipped only through the apply function. RLS on, NO policy; service_role SELECT + INSERT only
--      (no UPDATE / DELETE for any client role: a suggestion is never applied or edited outside the apply function).
--   3. fn_question_subtopic_fits(question, subtopic) — the ONE rule: an ACTIVE SUBTOPIC node whose parent is the
--      question's topic (questions.canonical_topic_id). INVOKER, search_path '', service_role only.
--   4. trg_question_subtopic_suggestions_guard (BEFORE INSERT) — a new suggestion is pending (no review fields) and its
--      subtopic fits the question (SUBTOPIC_NOT_IN_TOPIC, 23514): an AI paste can never store another topic's subtopic.
--   5. fn_question_subtopic_apply(items, actor, actor e-mail) — the ONE audited writer (SECURITY DEFINER, service_role
--      only; the app calls it after guardAdminAction({ allowStaff: true }) with the signed-in actor). Per item: approve
--      (a pending suggestion → its subtopic), change (any subtopic of the question's topic, with or without a suggestion)
--      or skip (a pending suggestion → skipped, the question untouched). Refuses an unfit subtopic (SUBTOPIC_NOT_IN_TOPIC,
--      23514), a non-pending / foreign suggestion (SUGGESTION_NOT_PENDING), a question listed twice. Writes
--      questions.subtopic_id, marks the suggestion (other pending suggestions of an updated question → skipped), and ONE
--      admin_audit_logs row per question. One transaction: any refusal → nothing written.
--   6. fn_publish_question_version — the 087 body (md5 pinned below) + ONE check after the row locks: the question's exam
--      (questions.exam_id, NOT NULL since 159, immutable since 158) has the flag and the question has no subtopic →
--      QF_SUBTOPIC_REQUIRED. SECURITY DEFINER, search_path and grants unchanged (CREATE OR REPLACE keeps the ACL).
--   7. DATA: the flag is set for ssc-gd-constable only (exactly one exam, else the migration stops). Active from the apply:
--      a NEW publish of an SSC GD question (first publish or a new version) then needs its subtopic; published questions
--      stay published (the guard runs on publish only). The guard is read by this migration's own function (the database
--      is the code that reads the flag, so DEPLOY-BEFORE-ACTIVATE holds); the review screen ships with the same release.
-- SECURITY DEFINER: +1 (fn_question_subtopic_apply, B-service, search_path '', service_role only — allow-list updated);
-- fn_publish_question_version replaced IN PLACE (B-service, public, pg_temp); the helper and the trigger function INVOKER.
-- Rollback: docs/database/rollback/164_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: QUESTION-SUBTOPIC-MAP (offline), QUESTION-SUBTOPIC-MAP-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261209000163_mock_medium.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PREFLIGHT: 163 is not applied';
    END IF;
    IF to_regclass('public.question_subtopic_suggestions') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'exams' AND column_name = 'require_subtopic_on_publish') THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PREFLIGHT: 164 is already applied';
    END IF;
    IF md5(pg_get_functiondef('public.fn_publish_question_version(uuid,uuid)'::regprocedure)) <> 'eb892c4e4c69ad9fab0a143d8599b9f6' THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PREFLIGHT: fn_publish_question_version is not the definition 164 was written against (087)';
    END IF;
    IF (SELECT count(*) FROM public.exams WHERE slug = 'ssc-gd-constable') <> 1 THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PREFLIGHT: expected exactly one exam ssc-gd-constable';
    END IF;
    IF (SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'exam_id') <> 'NO' THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PREFLIGHT: questions.exam_id is not NOT NULL (159)';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. the per-exam flag (S-3)
ALTER TABLE public.exams
    ADD COLUMN require_subtopic_on_publish boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.exams.require_subtopic_on_publish IS 'QUESTION-SUBTOPIC-MAP (164, S-3): a question of this exam is published only with a subtopic (fn_publish_question_version raises QF_SUBTOPIC_REQUIRED). Set on /admin/questions/subtopics through fn_question_subtopic_apply.';

-- ------------------------------------------------------------------ 3. the one rule (before the table: its trigger uses it)
CREATE FUNCTION public.fn_question_subtopic_fits(p_question_id uuid, p_subtopic_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    -- an ACTIVE SUBTOPIC node whose parent is the question's topic
    SELECT EXISTS (
        SELECT 1
          FROM public.questions q
          JOIN public.canonical_taxonomy_nodes s ON s.parent_id = q.canonical_topic_id
         WHERE q.id = p_question_id
           AND s.id = p_subtopic_id
           AND s.node_type = 'SUBTOPIC'
           AND s.is_active);
$function$;

-- ------------------------------------------------------------------ 2. the suggestions
CREATE TABLE public.question_subtopic_suggestions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
    subtopic_id uuid NOT NULL REFERENCES public.canonical_taxonomy_nodes(id) ON DELETE CASCADE,
    source text NOT NULL CONSTRAINT chk_qss_source CHECK (source IN ('keyword', 'single_subtopic', 'ai')),
    evidence jsonb NOT NULL DEFAULT '{}'::jsonb
        CONSTRAINT chk_qss_evidence CHECK (jsonb_typeof(evidence) = 'object' AND octet_length(evidence::text) <= 4096),
    status text NOT NULL DEFAULT 'pending' CONSTRAINT chk_qss_status CHECK (status IN ('pending', 'approved', 'changed', 'skipped')),
    applied_subtopic_id uuid REFERENCES public.canonical_taxonomy_nodes(id),
    reviewed_by uuid,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chk_qss_reviewed CHECK ((status = 'pending') = (reviewed_at IS NULL)),
    CONSTRAINT chk_qss_changed CHECK (status <> 'changed' OR applied_subtopic_id IS NOT NULL)
);
COMMENT ON TABLE public.question_subtopic_suggestions IS 'QUESTION-SUBTOPIC-MAP (164): subtopic suggestions for questions (keyword / single_subtopic / ai). evidence is untrusted DATA. A suggestion changes nothing until fn_question_subtopic_apply approves it. RLS on, no policy; service_role SELECT + INSERT only.';
CREATE UNIQUE INDEX uq_qss_pending_per_source ON public.question_subtopic_suggestions (question_id, source) WHERE status = 'pending';
CREATE INDEX idx_qss_status_question ON public.question_subtopic_suggestions (status, question_id);

ALTER TABLE public.question_subtopic_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.question_subtopic_suggestions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.question_subtopic_suggestions TO service_role;

-- ------------------------------------------------------------------ 4. a new suggestion: pending, and it fits the question
CREATE FUNCTION public.fn_question_subtopic_suggestions_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
    IF NEW.status IS DISTINCT FROM 'pending' OR NEW.reviewed_by IS NOT NULL OR NEW.reviewed_at IS NOT NULL OR NEW.applied_subtopic_id IS NOT NULL THEN
        RAISE EXCEPTION 'SUGGESTION_NOT_PENDING: a new suggestion is pending (it is reviewed only through fn_question_subtopic_apply)' USING ERRCODE = '22023';
    END IF;
    IF NOT public.fn_question_subtopic_fits(NEW.question_id, NEW.subtopic_id) THEN
        RAISE EXCEPTION 'SUBTOPIC_NOT_IN_TOPIC: the suggested subtopic is not an active subtopic of the question''s topic' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_question_subtopic_suggestions_guard
    BEFORE INSERT ON public.question_subtopic_suggestions
    FOR EACH ROW EXECUTE FUNCTION public.fn_question_subtopic_suggestions_guard();

-- ------------------------------------------------------------------ 5. the one audited writer
CREATE FUNCTION public.fn_question_subtopic_apply(p_items jsonb, p_actor_id uuid, p_actor_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_item jsonb;
    v_action text;
    v_qid uuid;
    v_sid uuid;
    v_sub uuid;
    v_old uuid;
    v_sug_sub uuid;
    v_sug_source text;
    v_closed int;
    v_set int := 0;
    v_skipped int := 0;
    v_audited int := 0;
BEGIN
    IF p_actor_id IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required' USING ERRCODE = '22023';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'SUBTOPIC_APPLY: between 1 and 500 items are needed' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'SUBTOPIC_APPLY: between 1 and 500 items are needed' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x
                WHERE jsonb_typeof(x) <> 'object'
                   OR EXISTS (SELECT 1 FROM jsonb_object_keys(x) k WHERE k NOT IN ('question_id', 'action', 'subtopic_id', 'suggestion_id'))
                   OR x ->> 'action' IS NULL OR x ->> 'action' NOT IN ('approve', 'change', 'skip')
                   OR x ->> 'question_id' IS NULL OR (x ->> 'question_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                   OR ((x ->> 'subtopic_id') IS NOT NULL AND (x ->> 'subtopic_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
                   OR ((x ->> 'suggestion_id') IS NOT NULL AND (x ->> 'suggestion_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')) THEN
        RAISE EXCEPTION 'SUBTOPIC_APPLY: every item is { question_id, action approve | change | skip, subtopic_id?, suggestion_id? }' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(DISTINCT lower(x ->> 'question_id')) FROM jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items) THEN
        RAISE EXCEPTION 'SUBTOPIC_APPLY: a question is listed twice' USING ERRCODE = '22023';
    END IF;

    -- the questions of the batch, locked in one order (two reviewers on the same questions run one after the other)
    PERFORM 1 FROM public.questions q
      WHERE q.id IN (SELECT (x ->> 'question_id')::uuid FROM jsonb_array_elements(p_items) x)
      ORDER BY q.id FOR UPDATE;

    FOR v_item IN SELECT x FROM jsonb_array_elements(p_items) x LOOP
        v_action := v_item ->> 'action';
        v_qid := (v_item ->> 'question_id')::uuid;
        v_sid := (v_item ->> 'suggestion_id')::uuid;
        v_sub := (v_item ->> 'subtopic_id')::uuid;

        SELECT q.subtopic_id INTO v_old FROM public.questions q WHERE q.id = v_qid;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'QUESTION_NOT_FOUND: question % does not exist', v_qid USING ERRCODE = 'P0002';
        END IF;

        v_sug_sub := NULL;
        v_sug_source := NULL;
        IF v_sid IS NOT NULL THEN
            SELECT s.subtopic_id, s.source INTO v_sug_sub, v_sug_source
              FROM public.question_subtopic_suggestions s
             WHERE s.id = v_sid AND s.question_id = v_qid AND s.status = 'pending'
               FOR UPDATE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'SUGGESTION_NOT_PENDING: suggestion % is not a pending suggestion of question %', v_sid, v_qid USING ERRCODE = 'P0001';
            END IF;
        ELSIF v_action IN ('approve', 'skip') THEN
            RAISE EXCEPTION 'SUBTOPIC_APPLY: % needs the suggestion it reviews (question %)', v_action, v_qid USING ERRCODE = '22023';
        END IF;

        IF v_action = 'skip' THEN
            IF v_sub IS NOT NULL THEN
                RAISE EXCEPTION 'SUBTOPIC_APPLY: skip takes no subtopic (question %)', v_qid USING ERRCODE = '22023';
            END IF;
            UPDATE public.question_subtopic_suggestions
               SET status = 'skipped', reviewed_by = p_actor_id, reviewed_at = now()
             WHERE id = v_sid;
            INSERT INTO public.admin_audit_logs (action_type, actor_id, actor_email, target_entity, target_id, old_value, new_value)
            VALUES ('QUESTION_SUBTOPIC_SKIP', p_actor_id, COALESCE(NULLIF(p_actor_email, ''), 'unknown'), 'questions', v_qid::text,
                    jsonb_build_object('subtopic_id', v_old),
                    jsonb_build_object('subtopic_id', v_old, 'action', 'skip', 'suggestion_id', v_sid, 'source', v_sug_source));
            v_skipped := v_skipped + 1;
            v_audited := v_audited + 1;
            CONTINUE;
        END IF;

        IF v_action = 'approve' THEN
            IF v_sub IS NOT NULL AND v_sub <> v_sug_sub THEN
                RAISE EXCEPTION 'SUBTOPIC_APPLY: approve keeps the suggested subtopic — use change for another one (question %)', v_qid USING ERRCODE = '22023';
            END IF;
            v_sub := v_sug_sub;
        ELSIF v_sub IS NULL THEN
            RAISE EXCEPTION 'SUBTOPIC_APPLY: change needs the subtopic (question %)', v_qid USING ERRCODE = '22023';
        END IF;

        -- the one rule: an active subtopic of THIS question's topic
        IF NOT public.fn_question_subtopic_fits(v_qid, v_sub) THEN
            RAISE EXCEPTION 'SUBTOPIC_NOT_IN_TOPIC: subtopic % is not an active subtopic of the topic of question %', v_sub, v_qid USING ERRCODE = '23514';
        END IF;

        UPDATE public.questions SET subtopic_id = v_sub, updated_at = now() WHERE id = v_qid;
        IF v_sid IS NOT NULL THEN
            UPDATE public.question_subtopic_suggestions
               SET status = CASE WHEN v_action = 'approve' THEN 'approved' ELSE 'changed' END,
                   applied_subtopic_id = CASE WHEN v_action = 'approve' THEN NULL ELSE v_sub END,
                   reviewed_by = p_actor_id, reviewed_at = now()
             WHERE id = v_sid;
        END IF;
        -- the question has its subtopic now: its other pending suggestions are closed (skipped), in this same audit row
        UPDATE public.question_subtopic_suggestions
           SET status = 'skipped', reviewed_by = p_actor_id, reviewed_at = now()
         WHERE question_id = v_qid AND status = 'pending';
        GET DIAGNOSTICS v_closed = ROW_COUNT;
        INSERT INTO public.admin_audit_logs (action_type, actor_id, actor_email, target_entity, target_id, old_value, new_value)
        VALUES ('QUESTION_SUBTOPIC_SET', p_actor_id, COALESCE(NULLIF(p_actor_email, ''), 'unknown'), 'questions', v_qid::text,
                jsonb_build_object('subtopic_id', v_old),
                jsonb_build_object('subtopic_id', v_sub, 'action', v_action, 'suggestion_id', v_sid, 'source', v_sug_source, 'closed_pending', v_closed));
        v_set := v_set + 1;
        v_audited := v_audited + 1;
    END LOOP;

    RETURN jsonb_build_object('set', v_set, 'skipped', v_skipped, 'audited', v_audited);
END;
$function$;

-- ------------------------------------------------------------------ 6. the publish guard (087 + one check)
CREATE OR REPLACE FUNCTION public.fn_publish_question_version(p_version_id uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_version RECORD;
    v_previous UUID;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;

    SELECT * INTO v_version FROM public.question_versions WHERE id = p_version_id FOR UPDATE;
    IF v_version IS NULL THEN
        RAISE EXCEPTION 'QF_VERSION_NOT_FOUND';
    END IF;
    IF v_version.lifecycle_status <> 'APPROVED' THEN
        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: only APPROVED versions can be published (current: %)', v_version.lifecycle_status;
    END IF;
    -- QB-KEY-1 (087): immediate, clear error; the deferred constraint trigger trg_qf_version_publishable is the authority.
    PERFORM public.fn_qf_assert_version_publishable(p_version_id);

    -- Lock the question and all its versions (deterministic order).
    PERFORM 1 FROM public.questions WHERE id = v_version.question_id FOR UPDATE;
    PERFORM 1 FROM public.question_versions WHERE question_id = v_version.question_id ORDER BY id FOR UPDATE;

    -- QUESTION-SUBTOPIC-MAP (164, S-2 / S-3): an exam with require_subtopic_on_publish publishes a question only with its
    -- subtopic (questions.subtopic_id is not frozen: set it on Questions > Subtopics, then publish again)
    IF EXISTS (SELECT 1 FROM public.questions q JOIN public.exams e ON e.id = q.exam_id
                WHERE q.id = v_version.question_id AND e.require_subtopic_on_publish AND q.subtopic_id IS NULL) THEN
        RAISE EXCEPTION 'QF_SUBTOPIC_REQUIRED: this exam needs a subtopic on every question before it is published (set it on Questions > Subtopics)';
    END IF;

    PERFORM set_config('app.qf_lifecycle_write', 'on', true);

    UPDATE public.question_versions
    SET is_current = false,
        lifecycle_status = CASE WHEN lifecycle_status = 'PUBLISHED' THEN 'SUPERSEDED' ELSE lifecycle_status END
    WHERE question_id = v_version.question_id
      AND id <> p_version_id
      AND is_current = true
    RETURNING id INTO v_previous;

    UPDATE public.question_versions
    SET lifecycle_status = 'PUBLISHED',
        published_at = now(),
        is_current = true
    WHERE id = p_version_id;

    UPDATE public.questions
    SET status = 'published',
        updated_at = now()
    WHERE id = v_version.question_id;

    PERFORM set_config('app.qf_lifecycle_write', 'off', true);

    RETURN jsonb_build_object(
        'success', true,
        'version_id', p_version_id,
        'question_id', v_version.question_id,
        'superseded_version_id', v_previous
    );
END;
$function$;

-- ------------------------------------------------------------------ grants: the writer + the rule service_role only; trigger none
REVOKE ALL ON FUNCTION public.fn_question_subtopic_fits(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_question_subtopic_suggestions_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_question_subtopic_apply(jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_question_subtopic_fits(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_question_subtopic_apply(jsonb, uuid, text) TO service_role;

-- ------------------------------------------------------------------ 7. DATA: SSC GD requires a subtopic (S-3)
DO $flag$
DECLARE
    v_n int;
BEGIN
    UPDATE public.exams SET require_subtopic_on_publish = true WHERE slug = 'ssc-gd-constable';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164: the flag must be set on exactly one exam (ssc-gd-constable), got %', v_n;
    END IF;
END
$flag$;

DO $proof$
DECLARE
    f text;
BEGIN
    -- the writer: SECURITY DEFINER, search_path '', service_role only
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_question_subtopic_apply(jsonb,uuid,text)'::regprocedure)
       OR (SELECT proconfig FROM pg_proc WHERE oid = 'public.fn_question_subtopic_apply(jsonb,uuid,text)'::regprocedure) IS DISTINCT FROM ARRAY['search_path=""']
       OR has_function_privilege('anon', 'public.fn_question_subtopic_apply(jsonb,uuid,text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_question_subtopic_apply(jsonb,uuid,text)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_question_subtopic_apply(jsonb,uuid,text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PROOF: fn_question_subtopic_apply is not DEFINER / search_path '''' / service_role only';
    END IF;
    -- the rule and the trigger function: INVOKER, no client grant
    FOREACH f IN ARRAY ARRAY['public.fn_question_subtopic_fits(uuid,uuid)', 'public.fn_question_subtopic_suggestions_guard()'] LOOP
        IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PROOF: % — INVOKER / no client grant not as specified', f;
        END IF;
    END LOOP;
    -- the table: RLS on, no policy, no client privilege, service_role SELECT + INSERT only
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.question_subtopic_suggestions'::regclass)
       OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.question_subtopic_suggestions'::regclass)
       OR has_table_privilege('anon', 'public.question_subtopic_suggestions', 'SELECT, INSERT, UPDATE, DELETE')
       OR has_table_privilege('authenticated', 'public.question_subtopic_suggestions', 'SELECT, INSERT, UPDATE, DELETE')
       OR has_table_privilege('service_role', 'public.question_subtopic_suggestions', 'UPDATE, DELETE, TRUNCATE')
       OR NOT has_table_privilege('service_role', 'public.question_subtopic_suggestions', 'SELECT')
       OR NOT has_table_privilege('service_role', 'public.question_subtopic_suggestions', 'INSERT') THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PROOF: the suggestions table grants / RLS are not as specified';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'trg_question_subtopic_suggestions_guard' AND tgrelid = 'public.question_subtopic_suggestions'::regclass) THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PROOF: the insert guard is missing';
    END IF;
    -- the publish function keeps its class and grants and carries the guard
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_publish_question_version(uuid,uuid)'::regprocedure)
       OR has_function_privilege('anon', 'public.fn_publish_question_version(uuid,uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_publish_question_version(uuid,uuid)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_publish_question_version(uuid,uuid)', 'EXECUTE')
       OR position('QF_SUBTOPIC_REQUIRED' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_publish_question_version(uuid,uuid)'::regprocedure)) = 0
       OR position('fn_qf_assert_version_publishable' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_publish_question_version(uuid,uuid)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PROOF: fn_publish_question_version changed class / grants or lacks the guard';
    END IF;
    -- the data: exactly SSC GD is flagged; nothing was suggested or applied by the migration
    IF (SELECT string_agg(slug, ',' ORDER BY slug) FROM public.exams WHERE require_subtopic_on_publish) IS DISTINCT FROM 'ssc-gd-constable'
       OR EXISTS (SELECT 1 FROM public.question_subtopic_suggestions) THEN
        RAISE EXCEPTION 'QUESTION_SUBTOPIC_MAP_164_PROOF: the flag is not on ssc-gd-constable only, or a suggestion exists';
    END IF;
END
$proof$;
