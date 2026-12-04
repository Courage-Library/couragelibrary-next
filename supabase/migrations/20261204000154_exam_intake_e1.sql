-- =====================================================================================================================
-- 154 EXAM-INTAKE-1 E1 (owner GO 2026-12-04, option A; decision #88): a syllabus is added exam by exam, ONE PASTE PER
-- SUBJECT, into ONE exam DRAFT; the master grows only through these pastes. Database layer only (no UI in E1).
--   1. fn_syllabus_exam_draft_open — the exam / cycle / tier DRAFT with its papers (the pattern, entered once). An OLDER
--      draft (e.g. the SSC GD LEGACY_MIGRATION draft) is never reused: it must be archived first (owner decision).
--   2. syllabus_intake_sessions contract 4: subject_node_id + target_version_id + target_paper_node_id; items carry
--      their lesson outline (outline text[], NOT counted as items) and outline_action (REPLACE / KEEP).
--      fn_syllabus_exam_intake_create stores one subject paste (the SUBJECT root item is pre-linked and fixed by
--      trg_guard_exam_intake_items); the v3 decide / bulk / undo / discard functions are reused unchanged.
--      A subject paste is imported ONLY by fn_syllabus_exam_intake_import into its exam draft (trg_guard_exam_intake_sessions;
--      the v3 import would build a paper-less DRAFT).
--   3. fn_syllabus_exam_intake_import — adds (or replaces) THIS subject's SECTION in the same DRAFT: one UNIT per
--      topic, mapped to its subtopics (or to the topic itself when it has none) with mappings.position; outlines go to
--      the MASTER through fn_taxonomy_outline_set (source EXAM_INTAKE): empty → set; same → kept; different → the
--      owner's REPLACE (set) or KEEP (untouched). Never unit metadata (153).
--   4. fn_syllabus_exam_intake_set_outline_action, fn_syllabus_exam_intake_summary (reused / new to master / close /
--      shared outline changes), fn_taxonomy_node_used_by ("Used by": mappings on the node AND its ancestors in
--      PUBLISHED and DRAFT versions; decision #87 rule 4).
--   5. exam_syllabus_canonical_mappings.position (rule 5) — the course orders by the exam (paper, section, unit,
--      position) when positions exist, else the master order exactly as before. anon reads the mapping table by a column
--      list: GRANT SELECT (position) TO anon (the invoker course outline reads it).
--   6. fn_exam_course_outline + fn_exam_syllabus_read_model (owner rule 2, 2026-12-04): an exam shows ONLY its explicitly
--      mapped nodes + their CONCEPT children; a TOPIC mapping no longer pulls in its descendants.
--   7. taxonomy_node_outlines.source + fn_taxonomy_outline_set accept EXAM_INTAKE.
-- No SECURITY DEFINER added; fn_exam_syllabus_read_model stays DEFINER (body change only, same ACL: CREATE OR REPLACE).
-- New functions: INVOKER, search_path '', service_role only. Rollback: docs/database/rollback/154_rollback.sql.
-- Gates: EXAM-INTAKE-E1 (offline) + EXAM-INTAKE-E1-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261203000153_single_source_outlines.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'EXAM_INTAKE_E1_PREFLIGHT: 153 is not applied';
    END IF;
    IF to_regprocedure('public.fn_syllabus_exam_draft_open(uuid, uuid, text, jsonb, uuid, text)') IS NOT NULL THEN
        RAISE EXCEPTION 'EXAM_INTAKE_E1_PREFLIGHT: 154 is already applied';
    END IF;
    IF to_regprocedure('public.fn_syllabus_map__outline_conflict(uuid, text[])') IS NULL OR to_regprocedure('public.fn_syllabus_intake_audit(uuid, text, text, text, uuid, jsonb)') IS NULL
       OR to_regprocedure('public.fn_syllabus__insert_node(uuid, uuid, text, text, text, integer, text, text, integer, integer, boolean)') IS NULL
       OR to_regprocedure('public.fn_syllabus__create_version(uuid, uuid, text, text, uuid, text, jsonb)') IS NULL
       OR to_regprocedure('public.fn_syllabus__import_is_plain(text)') IS NULL OR to_regprocedure('public.fn_outline_lines_valid(text[])') IS NULL THEN
        RAISE EXCEPTION 'EXAM_INTAKE_E1_PREFLIGHT: a helper 154 uses is missing';
    END IF;
    IF md5(pg_get_functiondef('public.fn_exam_course_outline(uuid,uuid,text)'::regprocedure)) <> 'e66f97ba687e01ee77f5bd0cb9fd5ee3' THEN
        RAISE EXCEPTION 'EXAM_INTAKE_E1_PREFLIGHT: public.fn_exam_course_outline(uuid,uuid,text) is not the definition 154 was written against';
    END IF;
    IF md5(pg_get_functiondef('public.fn_exam_syllabus_read_model(uuid,uuid)'::regprocedure)) <> '4ed74a4de2c88e615796e1e1cf369cc0' THEN
        RAISE EXCEPTION 'EXAM_INTAKE_E1_PREFLIGHT: public.fn_exam_syllabus_read_model(uuid,uuid) is not the definition 154 was written against';
    END IF;
    IF md5(pg_get_functiondef('public.fn_taxonomy_outline_set(uuid,text[],text,uuid,text)'::regprocedure)) <> '1de3c8cc3369746536c389d417e2243d' THEN
        RAISE EXCEPTION 'EXAM_INTAKE_E1_PREFLIGHT: public.fn_taxonomy_outline_set(uuid,text[],text,uuid,text) is not the definition 154 was written against';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 5. per-exam order (rule 5)
ALTER TABLE public.exam_syllabus_canonical_mappings
    ADD COLUMN position integer CHECK (position IS NULL OR position BETWEEN 1 AND 10000);
COMMENT ON COLUMN public.exam_syllabus_canonical_mappings.position IS 'EXAM-INTAKE-1 (154, rule 5): the exam''s own order of the mapped nodes inside a unit (1 = first). NULL = master order (every mapping before 154).';
-- anon reads this table through a COLUMN list (the invoker course outline reads position): grant the new column too
GRANT SELECT (position) ON public.exam_syllabus_canonical_mappings TO anon;

-- ------------------------------------------------------------------ 2. contract 4: one subject paste
ALTER TABLE public.syllabus_intake_sessions
    ADD COLUMN subject_node_id uuid REFERENCES public.canonical_taxonomy_nodes (id) ON DELETE RESTRICT,
    ADD COLUMN target_version_id uuid REFERENCES public.exam_syllabus_versions (id) ON DELETE SET NULL,
    ADD COLUMN target_paper_node_id uuid REFERENCES public.exam_syllabus_nodes (id) ON DELETE SET NULL;
CREATE INDEX idx_intake_sessions_target ON public.syllabus_intake_sessions (target_version_id, status);
ALTER TABLE public.syllabus_intake_sessions DROP CONSTRAINT chk_intake_session_contract;
ALTER TABLE public.syllabus_intake_sessions ADD CONSTRAINT chk_intake_session_contract CHECK (
    (contract_version = 2 AND source_url IS NOT NULL AND as_of_date IS NOT NULL)
    OR (contract_version = 3 AND based_on IS NOT NULL)
    OR (contract_version = 4 AND based_on IS NOT NULL AND subject_node_id IS NOT NULL));
COMMENT ON COLUMN public.syllabus_intake_sessions.subject_node_id IS 'EXAM-INTAKE-1 (154): contract 4 — the master SUBJECT this paste covers (one paste per subject).';
COMMENT ON COLUMN public.syllabus_intake_sessions.target_version_id IS 'EXAM-INTAKE-1 (154): contract 4 — the exam DRAFT the subject is added to (fn_syllabus_exam_draft_open).';
COMMENT ON COLUMN public.syllabus_intake_sessions.target_paper_node_id IS 'EXAM-INTAKE-1 (154): contract 4 — the PAPER of that draft the subject sits under.';

ALTER TABLE public.syllabus_intake_items
    ADD COLUMN outline text[] CHECK (outline IS NULL OR public.fn_outline_lines_valid(outline)),
    ADD COLUMN outline_action text;
ALTER TABLE public.syllabus_intake_items ADD CONSTRAINT chk_intake_item_outline_level CHECK (outline IS NULL OR level IN ('TOPIC', 'SUBTOPIC'));
ALTER TABLE public.syllabus_intake_items ADD CONSTRAINT chk_intake_item_outline_action
    CHECK (outline_action IS NULL OR (outline_action IN ('REPLACE', 'KEEP') AND outline IS NOT NULL));
COMMENT ON COLUMN public.syllabus_intake_items.outline IS 'EXAM-INTAKE-1 (154): contract 4 — the lesson outline the paste proposes for this topic / subtopic (1–30 lines; not counted as items). Goes to the MASTER on import (taxonomy_node_outlines).';
COMMENT ON COLUMN public.syllabus_intake_items.outline_action IS 'EXAM-INTAKE-1 (154): the owner''s choice when the master already has a DIFFERENT outline: REPLACE (for every exam) or KEEP.';

-- the SUBJECT root of a subject paste is fixed; a changed decision node clears the outline choice
CREATE FUNCTION public.fn_guard_exam_intake_items()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
    IF OLD.level = 'SUBJECT' AND (NEW.decision IS DISTINCT FROM OLD.decision OR NEW.decision_node_id IS DISTINCT FROM OLD.decision_node_id)
       AND EXISTS (SELECT 1 FROM public.syllabus_intake_sessions s WHERE s.id = OLD.session_id AND s.contract_version = 4) THEN
        RAISE EXCEPTION 'EXAM_INTAKE: the subject of a subject paste is fixed; discard the paste to choose another subject' USING ERRCODE = '22023';
    END IF;
    IF NEW.decision_node_id IS DISTINCT FROM OLD.decision_node_id OR NEW.decision IS DISTINCT FROM OLD.decision THEN
        NEW.outline_action := NULL;
    END IF;
    RETURN NEW;
END
$fn$;
CREATE TRIGGER trg_guard_exam_intake_items
    BEFORE UPDATE OF decision, decision_node_id ON public.syllabus_intake_items
    FOR EACH ROW EXECUTE FUNCTION public.fn_guard_exam_intake_items();

-- a subject paste is imported ONLY by fn_syllabus_exam_intake_import into its exam draft: the v3 import
-- (fn_syllabus_intake_import, which would create a new paper-less DRAFT) is refused for contract 4
CREATE FUNCTION public.fn_guard_exam_intake_sessions()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
    IF OLD.contract_version = 4 AND NEW.status = 'IMPORTED' AND OLD.status IS DISTINCT FROM 'IMPORTED'
       AND (NEW.imported_version_id IS DISTINCT FROM OLD.target_version_id
            OR NOT EXISTS (SELECT 1 FROM public.exam_syllabus_versions v WHERE v.id = NEW.imported_version_id AND v.metadata ? 'exam_intake')) THEN
        RAISE EXCEPTION 'EXAM_INTAKE: a subject paste is imported only into its exam draft (the exam-by-exam import)' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
END
$fn$;
CREATE TRIGGER trg_guard_exam_intake_sessions
    BEFORE UPDATE OF status ON public.syllabus_intake_sessions
    FOR EACH ROW EXECUTE FUNCTION public.fn_guard_exam_intake_sessions();

-- ------------------------------------------------------------------ 1. the exam DRAFT + its papers (the pattern, once)
CREATE FUNCTION public.fn_syllabus_exam_draft_open(
    p_exam_id uuid, p_exam_cycle_id uuid, p_tier text, p_papers jsonb, p_actor_id uuid, p_actor_email text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
    v_tier  text := NULLIF(btrim(coalesce(p_tier, '')), '');
    v_open  public.exam_syllabus_versions;
    v_ver   public.exam_syllabus_versions;
    r       record;
    v_name  text;
    v_pid   uuid;
    v_n     integer := 0;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'EXAM_INTAKE: an actor is required' USING ERRCODE = '22023'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exams WHERE id = p_exam_id) THEN RAISE EXCEPTION 'EXAM_INTAKE: exam not found' USING ERRCODE = 'P0002'; END IF;
    IF p_exam_cycle_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.exam_cycles WHERE id = p_exam_cycle_id AND exam_id = p_exam_id) THEN
        RAISE EXCEPTION 'EXAM_INTAKE: the cycle does not belong to the exam' USING ERRCODE = '22023';
    END IF;
    IF v_tier IS NOT NULL AND (v_tier !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(v_tier) > 40) THEN
        RAISE EXCEPTION 'EXAM_INTAKE: the tier must be a short slug' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('exam_syllabus:' || p_exam_id::text, 0));
    SELECT * INTO v_open FROM public.exam_syllabus_versions
     WHERE exam_id = p_exam_id AND exam_cycle_id IS NOT DISTINCT FROM p_exam_cycle_id AND tier IS NOT DISTINCT FROM v_tier AND status = 'DRAFT'
     ORDER BY version_number DESC LIMIT 1;
    IF FOUND THEN
        IF v_open.metadata ? 'exam_intake' THEN
            RETURN jsonb_build_object('version_id', v_open.id, 'version_number', v_open.version_number, 'created', false,
                'papers', (SELECT count(*)::int FROM public.exam_syllabus_nodes WHERE syllabus_version_id = v_open.id AND node_kind = 'PAPER'));
        END IF;
        RAISE EXCEPTION 'EXAM_INTAKE: an older DRAFT (version %) is open for this exam / cycle / tier. Archive it first (it is never published as it is), then start the exam-by-exam import.',
            v_open.version_number USING ERRCODE = 'P0001';
    END IF;
    IF p_papers IS NULL OR jsonb_typeof(p_papers) <> 'array' OR jsonb_array_length(p_papers) NOT BETWEEN 1 AND 10 THEN
        RAISE EXCEPTION 'EXAM_INTAKE: 1 to 10 papers are required' USING ERRCODE = '22023';
    END IF;
    FOR r IN SELECT e.value AS p FROM jsonb_array_elements(p_papers) e LOOP
        v_name := NULLIF(btrim(coalesce(r.p ->> 'name', '')), '');
        IF jsonb_typeof(r.p) <> 'object' OR v_name IS NULL OR char_length(v_name) > 200 OR NOT public.fn_syllabus__import_is_plain(v_name)
           OR (r.p ? 'questions' AND NOT coalesce((r.p ->> 'questions') ~ '^\d{1,4}$' AND (r.p ->> 'questions')::integer <= 1000, false))
           OR (r.p ? 'marks' AND NOT coalesce((r.p ->> 'marks') ~ '^\d{1,5}(\.\d{1,2})?$' AND (r.p ->> 'marks')::numeric <= 10000, false))
           OR (r.p ? 'duration_minutes' AND NOT coalesce((r.p ->> 'duration_minutes') ~ '^\d{1,4}$' AND (r.p ->> 'duration_minutes')::integer <= 1440, false))
           OR (r.p ? 'negative_marking' AND NOT coalesce(char_length(btrim(r.p ->> 'negative_marking')) BETWEEN 1 AND 200 AND public.fn_syllabus__import_is_plain(r.p ->> 'negative_marking'), false)) THEN
            RAISE EXCEPTION 'EXAM_INTAKE: paper % needs a plain name (≤ 200) and valid questions / marks / duration / negative marking', v_n + 1 USING ERRCODE = '22023';
        END IF;
        v_n := v_n + 1;
    END LOOP;

    v_ver := public.fn_syllabus__create_version(p_exam_id, p_exam_cycle_id, NULL, 'IMPORT', NULL, NULL,
        jsonb_build_object('exam_intake', jsonb_build_object('contract_version', 4)));
    UPDATE public.exam_syllabus_versions SET tier = v_tier, created_by = p_actor_id WHERE id = v_ver.id;
    v_n := 0;
    FOR r IN SELECT e.value AS p, e.ordinality AS o FROM jsonb_array_elements(p_papers) WITH ORDINALITY e ORDER BY e.ordinality LOOP
        v_pid := public.fn_syllabus__insert_node(v_ver.id, NULL, 'PAPER', btrim(r.p ->> 'name'), NULL, r.o::integer, NULL, NULL,
                                                 (r.p ->> 'questions')::integer, (r.p ->> 'questions')::integer, true);
        UPDATE public.exam_syllabus_nodes SET metadata = jsonb_strip_nulls(jsonb_build_object(
                   'marks', (r.p ->> 'marks')::numeric, 'duration_minutes', (r.p ->> 'duration_minutes')::integer,
                   'negative_marking', NULLIF(btrim(coalesce(r.p ->> 'negative_marking', '')), '')))
         WHERE id = v_pid;
        v_n := v_n + 1;
    END LOOP;
    PERFORM public.fn_syllabus_intake_audit(p_actor_id, p_actor_email, 'SYLLABUS_EXAM_DRAFT_OPEN', 'exam_syllabus_version', v_ver.id,
        jsonb_build_object('exam_id', p_exam_id, 'exam_cycle_id', p_exam_cycle_id, 'tier', v_tier, 'version_number', v_ver.version_number,
                           'papers', p_papers));
    RETURN jsonb_build_object('version_id', v_ver.id, 'version_number', v_ver.version_number, 'created', true, 'papers', v_n);
END
$fn$;

-- ------------------------------------------------------------------ 2. store one subject paste (items built by the TS matcher)
CREATE FUNCTION public.fn_syllabus_exam_intake_create(
    p_version_id uuid, p_paper_node_id uuid, p_subject_node_id uuid, p_payload jsonb, p_items jsonb, p_actor_id uuid, p_actor_email text)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
    v        public.exam_syllabus_versions;
    v_subj   public.canonical_taxonomy_nodes%ROWTYPE;
    v_node   public.canonical_taxonomy_nodes%ROWTYPE;
    v_parent public.syllabus_intake_items%ROWTYPE;
    v_id     uuid;
    v_root   uuid;
    v_new    uuid;
    v_based  text;
    v_item   record;
    v_text   text;
    v_outline text[];
    v_keys   jsonb := '{}'::jsonb;
    v_lines  integer := 0;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'EXAM_INTAKE: an actor is required' USING ERRCODE = '22023'; END IF;
    SELECT * INTO v FROM public.exam_syllabus_versions WHERE id = p_version_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_INTAKE: the exam draft does not exist' USING ERRCODE = 'P0002'; END IF;
    IF v.status <> 'DRAFT' OR NOT (v.metadata ? 'exam_intake') THEN
        RAISE EXCEPTION 'EXAM_INTAKE: subjects are added only to an open exam-intake DRAFT (open it first)' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exam_syllabus_nodes WHERE id = p_paper_node_id AND syllabus_version_id = v.id AND node_kind = 'PAPER') THEN
        RAISE EXCEPTION 'EXAM_INTAKE: the paper is not a paper of this draft' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_subj FROM public.canonical_taxonomy_nodes WHERE id = p_subject_node_id;
    IF NOT FOUND OR v_subj.node_type <> 'SUBJECT' OR v_subj.parent_id IS NOT NULL OR NOT v_subj.is_active OR v_subj.is_internal THEN
        RAISE EXCEPTION 'EXAM_INTAKE: choose an active master subject' USING ERRCODE = '22023';
    END IF;
    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' OR (p_payload -> 'contract_version') IS DISTINCT FROM '4'::jsonb THEN
        RAISE EXCEPTION 'EXAM_INTAKE: the paste must be a subject paste (contract_version 4)' USING ERRCODE = '22023';
    END IF;
    IF octet_length(p_payload::text) > 262144 THEN RAISE EXCEPTION 'EXAM_INTAKE: the paste is larger than 256 KB' USING ERRCODE = '22023'; END IF;
    v_based := NULLIF(btrim(coalesce(p_payload ->> 'based_on', '')), '');
    IF v_based IS NULL OR char_length(v_based) > 500 OR NOT public.fn_syllabus__import_is_plain(v_based) THEN
        RAISE EXCEPTION 'EXAM_INTAKE: "based_on" is required plain text (at most 500 characters)' USING ERRCODE = '22023';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'EXAM_INTAKE: 1 to 1000 items are required (outline lines do not count)' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.syllabus_intake_sessions WHERE contract_version = 4 AND status = 'REVIEW'
                 AND target_version_id = v.id AND target_paper_node_id = p_paper_node_id AND subject_node_id = p_subject_node_id) THEN
        RAISE EXCEPTION 'EXAM_INTAKE: a review of this subject is already open; finish or discard it first' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.syllabus_intake_sessions (exam_id, exam_cycle_id, tier, contract_version, based_on, payload, payload_sha256,
                                                 created_by, created_by_email, subject_node_id, target_version_id, target_paper_node_id)
    VALUES (v.exam_id, v.exam_cycle_id, v.tier, 4, v_based, p_payload, encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex'),
            p_actor_id, p_actor_email, p_subject_node_id, v.id, p_paper_node_id)
    RETURNING id INTO v_id;
    -- the root: the chosen subject, linked and fixed (trg_guard_exam_intake_items)
    INSERT INTO public.syllabus_intake_items (session_id, parent_item_id, item_key, level, position, raw_name, match_status, matched_node_id,
                                              decision, decision_node_id, decided_by, decided_by_email, decided_at)
    VALUES (v_id, NULL, 's', 'SUBJECT', 0, v_subj.name, 'EXACT', v_subj.id, 'LINK', v_subj.id, p_actor_id, p_actor_email, now())
    RETURNING id INTO v_root;

    -- items arrive parents first: TOPIC (under the subject) → SUBTOPIC (under its topic)
    FOR v_item IN SELECT e.value AS v FROM jsonb_array_elements(p_items) e LOOP
        IF jsonb_typeof(v_item.v) <> 'object' OR coalesce(v_item.v ->> 'level', '') NOT IN ('TOPIC', 'SUBTOPIC') THEN
            RAISE EXCEPTION 'EXAM_INTAKE: item % must be a TOPIC or a SUBTOPIC', coalesce(v_item.v ->> 'key', '?') USING ERRCODE = '22023';
        END IF;
        IF coalesce(v_item.v ->> 'key', '') = 's' THEN RAISE EXCEPTION 'EXAM_INTAKE: the key "s" is reserved' USING ERRCODE = '22023'; END IF;
        FOREACH v_text IN ARRAY ARRAY[v_item.v ->> 'name', v_item.v ->> 'name_hi', v_item.v ->> 'uncertain_reason']
                              || coalesce(ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_item.v -> 'aliases') = 'array' THEN v_item.v -> 'aliases' ELSE '[]'::jsonb END)), '{}')
                              || coalesce(ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(v_item.v -> 'outline') = 'array' THEN v_item.v -> 'outline' ELSE '[]'::jsonb END)), '{}') LOOP
            IF v_text IS NOT NULL AND NOT public.fn_syllabus__import_is_plain(v_text) THEN
                RAISE EXCEPTION 'EXAM_INTAKE: item % contains markup or control characters', v_item.v ->> 'key' USING ERRCODE = '22023';
            END IF;
        END LOOP;
        IF v_item.v ->> 'level' = 'TOPIC' THEN
            IF v_item.v ->> 'parent_key' IS NOT NULL THEN RAISE EXCEPTION 'EXAM_INTAKE: a topic sits directly under the subject (%)', v_item.v ->> 'key' USING ERRCODE = '22023'; END IF;
            SELECT * INTO v_parent FROM public.syllabus_intake_items WHERE id = v_root;
        ELSE
            IF v_item.v ->> 'parent_key' IS NULL OR NOT v_keys ? (v_item.v ->> 'parent_key') THEN
                RAISE EXCEPTION 'EXAM_INTAKE: subtopic % comes before its topic (or has none)', v_item.v ->> 'key' USING ERRCODE = '22023';
            END IF;
            SELECT * INTO v_parent FROM public.syllabus_intake_items WHERE id = (v_keys ->> (v_item.v ->> 'parent_key'))::uuid;
            IF v_parent.level <> 'TOPIC' THEN RAISE EXCEPTION 'EXAM_INTAKE: a subtopic sits under a topic (%)', v_item.v ->> 'key' USING ERRCODE = '22023'; END IF;
        END IF;
        -- an EXACT / ALIAS claim is re-checked: an active node of the item's level under the parent's matched node
        IF v_item.v ->> 'match_status' IN ('EXACT', 'ALIAS') THEN
            SELECT * INTO v_node FROM public.canonical_taxonomy_nodes WHERE id = (v_item.v ->> 'matched_node_id')::uuid;
            IF NOT FOUND OR v_node.node_type <> v_item.v ->> 'level' OR NOT v_node.is_active OR v_node.parent_id IS DISTINCT FROM v_parent.matched_node_id THEN
                RAISE EXCEPTION 'EXAM_INTAKE: the match of item % is not an active % under its matched parent', v_item.v ->> 'key', lower(v_item.v ->> 'level')
                    USING ERRCODE = '22023';
            END IF;
        ELSIF coalesce(v_item.v ->> 'match_status', '') NOT IN ('CLOSE', 'NEW') THEN
            RAISE EXCEPTION 'EXAM_INTAKE: item % has no valid match status', v_item.v ->> 'key' USING ERRCODE = '22023';
        ELSIF (v_item.v ->> 'matched_node_id') IS NOT NULL THEN
            RAISE EXCEPTION 'EXAM_INTAKE: only EXACT / ALIAS items carry a matched node (%)', v_item.v ->> 'key' USING ERRCODE = '22023';
        END IF;
        v_outline := NULL;
        IF jsonb_typeof(v_item.v -> 'outline') = 'array' AND jsonb_array_length(v_item.v -> 'outline') > 0 THEN
            v_outline := ARRAY(SELECT jsonb_array_elements_text(v_item.v -> 'outline'));
            IF NOT public.fn_outline_lines_valid(v_outline) THEN
                RAISE EXCEPTION 'EXAM_INTAKE: the outline of % must be 1–30 lines, each 1–200 characters, no duplicate line', v_item.v ->> 'key' USING ERRCODE = '22023';
            END IF;
            v_lines := v_lines + cardinality(v_outline);
        ELSIF (v_item.v -> 'outline') IS NOT NULL AND jsonb_typeof(v_item.v -> 'outline') NOT IN ('array', 'null') THEN
            RAISE EXCEPTION 'EXAM_INTAKE: the outline of % must be a list of lines', v_item.v ->> 'key' USING ERRCODE = '22023';
        END IF;
        INSERT INTO public.syllabus_intake_items
            (session_id, parent_item_id, item_key, level, position, raw_name, raw_name_hi, aliases, questions, weightage_tier,
             uncertain, uncertain_reason, match_status, matched_node_id, candidates, origin, avg_questions, outline)
        VALUES (v_id, v_parent.id, v_item.v ->> 'key', v_item.v ->> 'level', coalesce((v_item.v ->> 'position')::integer, 0),
                btrim(v_item.v ->> 'name'), NULLIF(btrim(coalesce(v_item.v ->> 'name_hi', '')), ''),
                coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(v_item.v -> 'aliases', '[]'::jsonb))), '{}'),
                (v_item.v ->> 'questions')::integer, v_item.v ->> 'weightage_tier',
                coalesce((v_item.v ->> 'uncertain')::boolean, false), v_item.v ->> 'uncertain_reason',
                v_item.v ->> 'match_status', (v_item.v ->> 'matched_node_id')::uuid, coalesce(v_item.v -> 'candidates', '[]'::jsonb),
                v_item.v ->> 'origin', (v_item.v ->> 'avg_questions')::numeric, v_outline)
        RETURNING id INTO v_new;
        v_keys := v_keys || jsonb_build_object(v_item.v ->> 'key', v_new);
    END LOOP;
    IF v_lines > 6000 THEN RAISE EXCEPTION 'EXAM_INTAKE: % outline lines; at most 6000 per subject paste', v_lines USING ERRCODE = '22023'; END IF;

    PERFORM public.fn_syllabus_intake_audit(p_actor_id, p_actor_email, 'SYLLABUS_EXAM_INTAKE_CREATE', 'syllabus_intake_session', v_id,
        jsonb_build_object('exam_id', v.exam_id, 'version_id', v.id, 'paper_node_id', p_paper_node_id, 'subject_node_id', p_subject_node_id,
                           'items', jsonb_array_length(p_items), 'outline_lines', v_lines, 'based_on', v_based,
                           'payload_sha256', encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex')));
    RETURN v_id;
END
$fn$;

-- ------------------------------------------------------------------ 4. "Used by" (#87 rule 4): the node AND its ancestors
CREATE FUNCTION public.fn_taxonomy_node_used_by(p_node_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
    WITH RECURSIVE anc AS (
        SELECT n.id, n.parent_id, 0 AS hop FROM public.canonical_taxonomy_nodes n WHERE n.id = p_node_id
        UNION ALL
        SELECT p.id, p.parent_id, a.hop + 1 FROM public.canonical_taxonomy_nodes p JOIN anc a ON p.id = a.parent_id WHERE a.hop < 6),
    hits AS (
        SELECT DISTINCT e.id AS exam_id, e.slug, e.title, v.id AS version_id, v.version_number, v.status, v.tier, v.exam_cycle_id,
               CASE WHEN a.hop = 0 THEN 'NODE' ELSE 'ANCESTOR' END AS via, a.id AS via_node_id, a.hop
          FROM anc a
          JOIN public.exam_syllabus_canonical_mappings m ON m.canonical_node_id = a.id
          JOIN public.exam_syllabus_nodes sn ON sn.id = m.syllabus_node_id
          JOIN public.exam_syllabus_versions v ON v.id = sn.syllabus_version_id AND v.status IN ('PUBLISHED', 'DRAFT') AND v.is_active
          JOIN public.exams e ON e.id = v.exam_id)
    SELECT coalesce(jsonb_agg(jsonb_build_object('exam_id', h.exam_id, 'exam_slug', h.slug, 'exam_title', h.title, 'version_id', h.version_id,
                                                 'version_number', h.version_number, 'status', h.status, 'tier', h.tier,
                                                 'exam_cycle_id', h.exam_cycle_id, 'via', h.via, 'via_node_id', h.via_node_id)
                              ORDER BY (h.status = 'PUBLISHED') DESC, h.title, h.version_number, h.hop), '[]'::jsonb)
      FROM hits h
$fn$;

-- ------------------------------------------------------------------ 4. review counts
CREATE FUNCTION public.fn_syllabus_exam_intake_summary(p_session_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $fn$
    SELECT jsonb_build_object(
        'items', count(*)::int,
        'reused', count(*) FILTER (WHERE i.decision IN ('LINK', 'ALIAS') OR (i.decision IS NULL AND i.match_status IN ('EXACT', 'ALIAS')))::int,
        'new_to_master', count(*) FILTER (WHERE i.decision = 'APPROVE_NEW' OR (i.decision IS NULL AND i.match_status = 'NEW'))::int,
        'close', count(*) FILTER (WHERE i.decision IS NULL AND i.match_status = 'CLOSE')::int,
        'ignored', count(*) FILTER (WHERE i.decision = 'IGNORE')::int,
        'undecided', count(*) FILTER (WHERE i.decision IS NULL)::int,
        'shared_outline_changes', count(*) FILTER (WHERE i.outline IS NOT NULL AND i.decision IS DISTINCT FROM 'IGNORE' AND i.decision_node_id IS NOT NULL
                                                     AND public.fn_syllabus_map__outline_conflict(i.decision_node_id, i.outline))::int,
        'shared_outline_open', count(*) FILTER (WHERE i.outline IS NOT NULL AND i.decision IS DISTINCT FROM 'IGNORE' AND i.decision_node_id IS NOT NULL
                                                  AND public.fn_syllabus_map__outline_conflict(i.decision_node_id, i.outline) AND i.outline_action IS NULL)::int,
        'outline_lines', coalesce(sum(cardinality(i.outline)), 0)::int)
      FROM public.syllabus_intake_items i
     WHERE i.session_id = p_session_id AND i.level <> 'SUBJECT'
$fn$;

-- ------------------------------------------------------------------ 4. Keep or Replace a shared outline
CREATE FUNCTION public.fn_syllabus_exam_intake_set_outline_action(p_item_id uuid, p_action text, p_actor_id uuid, p_actor_email text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
    v_item public.syllabus_intake_items%ROWTYPE;
    s      public.syllabus_intake_sessions%ROWTYPE;
    v_used jsonb;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'EXAM_INTAKE: an actor is required' USING ERRCODE = '22023'; END IF;
    IF p_action IS NULL OR p_action NOT IN ('REPLACE', 'KEEP') THEN RAISE EXCEPTION 'EXAM_INTAKE: the choice is REPLACE or KEEP' USING ERRCODE = '22023'; END IF;
    SELECT * INTO v_item FROM public.syllabus_intake_items WHERE id = p_item_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_INTAKE: item not found' USING ERRCODE = 'P0002'; END IF;
    SELECT * INTO s FROM public.syllabus_intake_sessions WHERE id = v_item.session_id FOR UPDATE;
    IF s.contract_version <> 4 THEN RAISE EXCEPTION 'EXAM_INTAKE: not a subject paste' USING ERRCODE = '22023'; END IF;
    IF s.status <> 'REVIEW' THEN RAISE EXCEPTION 'EXAM_INTAKE: the paste is % and can no longer change', s.status USING ERRCODE = 'P0001'; END IF;
    IF v_item.outline IS NULL THEN RAISE EXCEPTION 'EXAM_INTAKE: "%" has no outline', v_item.raw_name USING ERRCODE = '22023'; END IF;
    IF v_item.decision IS NULL OR v_item.decision = 'IGNORE' OR v_item.decision_node_id IS NULL THEN
        RAISE EXCEPTION 'EXAM_INTAKE: decide "%" first', v_item.raw_name USING ERRCODE = 'P0001';
    END IF;
    IF NOT public.fn_syllabus_map__outline_conflict(v_item.decision_node_id, v_item.outline) THEN
        RAISE EXCEPTION 'EXAM_INTAKE: "%" has no shared-outline conflict (the master outline is empty or the same)', v_item.raw_name USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.syllabus_intake_items SET outline_action = p_action WHERE id = p_item_id;
    UPDATE public.syllabus_intake_sessions SET updated_at = now() WHERE id = s.id;
    v_used := public.fn_taxonomy_node_used_by(v_item.decision_node_id);
    PERFORM public.fn_syllabus_intake_audit(p_actor_id, p_actor_email, 'SYLLABUS_EXAM_INTAKE_OUTLINE_ACTION', 'syllabus_intake_item', p_item_id,
        jsonb_build_object('session_id', s.id, 'node_id', v_item.decision_node_id, 'action', p_action, 'previous', v_item.outline_action,
                           'used_by', v_used));
    RETURN jsonb_build_object('item_id', p_item_id, 'action', p_action, 'used_by', v_used);
END
$fn$;

-- ------------------------------------------------------------------ 3. import ONE subject into the SAME exam draft
CREATE FUNCTION public.fn_syllabus_exam_intake_import(p_session_id uuid, p_actor_id uuid, p_actor_email text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
    s         public.syllabus_intake_sessions%ROWTYPE;
    v         public.exam_syllabus_versions;
    v_root    public.syllabus_intake_items%ROWTYPE;
    v_subj    public.canonical_taxonomy_nodes%ROWTYPE;
    v_old_sec uuid;
    v_old_ord integer;
    v_sec     uuid;
    v_uid     uuid;
    rt        record;
    rs        record;
    r         record;
    v_old     text[];
    v_pos     integer;
    v_units   integer := 0;
    v_maps    integer := 0;
    v_removed integer := 0;
    v_set     integer := 0;
    v_replaced integer := 0;
    v_same    integer := 0;
    v_kept    integer := 0;
    v_n       integer;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'EXAM_INTAKE: an actor is required' USING ERRCODE = '22023'; END IF;
    SELECT * INTO s FROM public.syllabus_intake_sessions WHERE id = p_session_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EXAM_INTAKE: paste not found' USING ERRCODE = 'P0002'; END IF;
    IF s.contract_version <> 4 THEN RAISE EXCEPTION 'EXAM_INTAKE: not a subject paste' USING ERRCODE = '22023'; END IF;
    IF s.status <> 'REVIEW' THEN RAISE EXCEPTION 'EXAM_INTAKE: the paste is %', s.status USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_n FROM public.syllabus_intake_items WHERE session_id = s.id AND level <> 'SUBJECT' AND decision IS NULL;
    IF v_n > 0 THEN RAISE EXCEPTION 'EXAM_INTAKE: % items are not decided yet', v_n USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_n FROM public.syllabus_intake_items
     WHERE session_id = s.id AND outline IS NOT NULL AND decision <> 'IGNORE' AND decision_node_id IS NOT NULL AND outline_action IS NULL
       AND public.fn_syllabus_map__outline_conflict(decision_node_id, outline);
    IF v_n > 0 THEN RAISE EXCEPTION 'EXAM_INTAKE: % shared outlines need Keep or Replace', v_n USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('exam_syllabus:' || s.exam_id::text, 0));
    SELECT * INTO v FROM public.exam_syllabus_versions WHERE id = s.target_version_id FOR UPDATE;
    IF NOT FOUND OR v.status <> 'DRAFT' OR NOT (v.metadata ? 'exam_intake') THEN
        RAISE EXCEPTION 'EXAM_INTAKE: the exam draft is no longer open' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exam_syllabus_nodes WHERE id = s.target_paper_node_id AND syllabus_version_id = v.id AND node_kind = 'PAPER') THEN
        RAISE EXCEPTION 'EXAM_INTAKE: the paper is no longer in the draft' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_root FROM public.syllabus_intake_items WHERE session_id = s.id AND level = 'SUBJECT';
    SELECT * INTO v_subj FROM public.canonical_taxonomy_nodes WHERE id = s.subject_node_id;

    -- re-import: THIS subject's earlier section under this paper is replaced (other subjects untouched)
    SELECT id, display_order INTO v_old_sec, v_old_ord FROM public.exam_syllabus_nodes
     WHERE syllabus_version_id = v.id AND parent_node_id = s.target_paper_node_id AND node_kind = 'SECTION'
       AND metadata ->> 'subject_id' = s.subject_node_id::text
     ORDER BY display_order LIMIT 1;
    IF v_old_sec IS NOT NULL THEN
        DELETE FROM public.exam_syllabus_canonical_mappings
         WHERE syllabus_node_id IN (SELECT id FROM public.exam_syllabus_nodes WHERE parent_node_id = v_old_sec);
        DELETE FROM public.exam_syllabus_nodes WHERE parent_node_id = v_old_sec;
        GET DIAGNOSTICS v_removed = ROW_COUNT;
        DELETE FROM public.exam_syllabus_nodes WHERE id = v_old_sec;
    END IF;
    v_sec := public.fn_syllabus__insert_node(v.id, s.target_paper_node_id, 'SECTION', v_subj.name, NULL, v_old_ord, NULL, NULL, NULL, NULL, true);
    UPDATE public.exam_syllabus_nodes
       SET metadata = jsonb_build_object('subject_id', s.subject_node_id, 'exam_intake_session_id', s.id)
     WHERE id = v_sec;

    FOR rt IN SELECT * FROM public.syllabus_intake_items WHERE parent_item_id = v_root.id AND decision <> 'IGNORE' ORDER BY position, item_key LOOP
        v_units := v_units + 1;
        v_uid := public.fn_syllabus__insert_node(v.id, v_sec, 'UNIT', rt.raw_name, NULL, v_units, NULL, rt.weightage_tier, rt.questions, rt.questions, true);
        UPDATE public.exam_syllabus_nodes SET metadata = jsonb_strip_nulls(jsonb_build_object(
                   'intake_item_id', rt.id, 'origin', rt.origin, 'avg_questions', rt.avg_questions,
                   'uncertain', CASE WHEN rt.uncertain THEN true END, 'uncertain_reason', rt.uncertain_reason))
         WHERE id = v_uid;
        -- rule 2: the unit maps its subtopics explicitly, in the paste's order (position); a topic without subtopics maps itself
        v_pos := 0;
        FOR rs IN SELECT * FROM public.syllabus_intake_items WHERE parent_item_id = rt.id AND decision <> 'IGNORE' ORDER BY position, item_key LOOP
            v_pos := v_pos + 1;
            INSERT INTO public.exam_syllabus_canonical_mappings
                (syllabus_node_id, canonical_node_id, match_status, match_confidence, match_method, reviewed_by, reviewed_at, position)
            VALUES (v_uid, rs.decision_node_id, CASE WHEN rs.decision = 'ALIAS' THEN 'ALIAS_MATCH' ELSE 'MANUALLY_MAPPED' END, 1.00, 'EXAM_INTAKE',
                    p_actor_id, now(), v_pos);
        END LOOP;
        IF v_pos = 0 THEN
            INSERT INTO public.exam_syllabus_canonical_mappings
                (syllabus_node_id, canonical_node_id, match_status, match_confidence, match_method, reviewed_by, reviewed_at, position)
            VALUES (v_uid, rt.decision_node_id, CASE WHEN rt.decision = 'ALIAS' THEN 'ALIAS_MATCH' ELSE 'MANUALLY_MAPPED' END, 1.00, 'EXAM_INTAKE',
                    p_actor_id, now(), 1);
            v_pos := 1;
        END IF;
        v_maps := v_maps + v_pos;
    END LOOP;
    IF v_units = 0 THEN RAISE EXCEPTION 'EXAM_INTAKE: every topic is ignored; nothing to add' USING ERRCODE = 'P0001'; END IF;

    -- outlines go to the MASTER only (153: never unit metadata)
    FOR r IN SELECT i.* FROM public.syllabus_intake_items i
              WHERE i.session_id = s.id AND i.outline IS NOT NULL AND i.decision <> 'IGNORE' AND i.decision_node_id IS NOT NULL
              ORDER BY i.level, i.position, i.item_key LOOP
        v_old := NULL;
        SELECT o.items INTO v_old FROM public.taxonomy_node_outlines o WHERE o.node_id = r.decision_node_id;
        IF v_old IS NULL THEN
            PERFORM public.fn_taxonomy_outline_set(r.decision_node_id, r.outline, 'EXAM_INTAKE', p_actor_id, p_actor_email);
            v_set := v_set + 1;
        ELSIF v_old = r.outline THEN
            v_same := v_same + 1;
        ELSIF r.outline_action = 'REPLACE' THEN
            PERFORM public.fn_taxonomy_outline_set(r.decision_node_id, r.outline, 'EXAM_INTAKE', p_actor_id, p_actor_email);
            v_replaced := v_replaced + 1;
        ELSE
            v_kept := v_kept + 1;
        END IF;
    END LOOP;

    UPDATE public.syllabus_intake_sessions SET status = 'IMPORTED', imported_version_id = v.id, updated_at = now() WHERE id = s.id;
    PERFORM public.fn_syllabus_intake_audit(p_actor_id, p_actor_email, 'SYLLABUS_EXAM_INTAKE_IMPORT', 'exam_syllabus_version', v.id,
        jsonb_build_object('session_id', s.id, 'exam_id', s.exam_id, 'subject_node_id', s.subject_node_id, 'paper_node_id', s.target_paper_node_id,
                           'section_id', v_sec, 'replaced_section', v_old_sec IS NOT NULL, 'removed_units', v_removed, 'units', v_units,
                           'mappings', v_maps, 'outlines_set', v_set, 'outlines_replaced', v_replaced, 'outlines_same', v_same,
                           'outlines_kept', v_kept, 'payload_sha256', s.payload_sha256));
    RETURN jsonb_build_object('version_id', v.id, 'section_id', v_sec, 'units', v_units, 'mappings', v_maps, 'replaced_section', v_old_sec IS NOT NULL,
                              'outlines_set', v_set, 'outlines_replaced', v_replaced, 'outlines_same', v_same, 'outlines_kept', v_kept);
END
$fn$;

-- ------------------------------------------------------------------ grants: service_role only (the server, after the admin guard)
REVOKE ALL ON FUNCTION public.fn_guard_exam_intake_items() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_guard_exam_intake_sessions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_syllabus_exam_draft_open(uuid, uuid, text, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_syllabus_exam_intake_create(uuid, uuid, uuid, jsonb, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_taxonomy_node_used_by(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_syllabus_exam_intake_summary(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_syllabus_exam_intake_set_outline_action(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_syllabus_exam_intake_import(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_syllabus_exam_draft_open(uuid, uuid, text, jsonb, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_syllabus_exam_intake_create(uuid, uuid, uuid, jsonb, jsonb, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_taxonomy_node_used_by(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_syllabus_exam_intake_summary(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_syllabus_exam_intake_set_outline_action(uuid, text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_syllabus_exam_intake_import(uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------------ 7. EXAM_INTAKE as an outline source (constraint)
ALTER TABLE public.taxonomy_node_outlines DROP CONSTRAINT taxonomy_node_outlines_source_check;
ALTER TABLE public.taxonomy_node_outlines ADD CONSTRAINT taxonomy_node_outlines_source_check
    CHECK (source IN ('MASTER_INTAKE', 'MIGRATED_FROM_EXAM', 'OWNER', 'EXAM_INTAKE'));

-- ------------------------------------------------------------------ 6. the exam shows only its explicitly mapped nodes
CREATE OR REPLACE FUNCTION public.fn_exam_course_outline(p_exam_id uuid, p_exam_cycle_id uuid DEFAULT NULL::uuid, p_language text DEFAULT 'en'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
    v_cycle   uuid;
    v_found   boolean;
    v_out     jsonb;
BEGIN
    IF p_language IS NULL OR p_language NOT IN ('en', 'hi') THEN
        RAISE EXCEPTION 'COURSE: language must be en or hi' USING ERRCODE = '22023';
    END IF;
    -- the cycle: the requested one when it has a published syllabus, else the exam-wide one, else the latest published
    SELECT exam_cycle_id, true INTO v_cycle, v_found
      FROM public.exam_syllabus_versions
     WHERE exam_id = p_exam_id AND status = 'PUBLISHED' AND is_active
     ORDER BY (exam_cycle_id IS NOT DISTINCT FROM p_exam_cycle_id) DESC, (exam_cycle_id IS NULL) DESC, published_at DESC
     LIMIT 1;
    IF NOT coalesce(v_found, false) THEN
        RETURN jsonb_build_object('state', 'NO_SYLLABUS', 'exam_id', p_exam_id, 'exam_cycle_id', NULL, 'language', p_language,
                                  'chapters', '[]'::jsonb, 'totals', NULL);
    END IF;

    WITH RECURSIVE
    vs AS (SELECT id, tier FROM public.exam_syllabus_versions
            WHERE exam_id = p_exam_id AND status = 'PUBLISHED' AND is_active AND exam_cycle_id IS NOT DISTINCT FROM v_cycle),
    -- EXAM-INTAKE-1 (154, rule 5): exam_order = (paper, section, unit) display order, used only with a mapping position
    units AS (SELECT n.id, n.weightage_tier, n.expected_questions_min, n.expected_questions_max,
                     ARRAY[coalesce(pp.display_order, 0), coalesce(sp.display_order, 0), coalesce(n.display_order, 0)] AS exam_order
                FROM public.exam_syllabus_nodes n JOIN vs ON vs.id = n.syllabus_version_id
                LEFT JOIN public.exam_syllabus_nodes sp ON sp.id = n.parent_node_id
                LEFT JOIN public.exam_syllabus_nodes pp ON pp.id = sp.parent_node_id),
    mapped AS (SELECT DISTINCT mp.canonical_node_id AS node_id, mp.syllabus_node_id,
                      CASE WHEN mp.position IS NOT NULL THEN u.exam_order || mp.position END AS exam_key
                 FROM public.exam_syllabus_canonical_mappings mp JOIN units u ON u.id = mp.syllabus_node_id
                WHERE mp.canonical_node_id IS NOT NULL),
    -- EXAM-INTAKE-1 (154, owner rule 2): ONLY the explicitly mapped nodes and their active CONCEPT children; a TOPIC
    -- mapping no longer pulls in its subtopics (before 154: every active descendant, depth < 3)
    covered AS (
        SELECT m.node_id AS id, m.syllabus_node_id, m.exam_key FROM mapped m
        UNION
        SELECT c.id, m.syllabus_node_id, m.exam_key
          FROM public.canonical_taxonomy_nodes c JOIN mapped m ON c.parent_id = m.node_id
         WHERE c.is_active AND c.node_type = 'CONCEPT'),
    lessons AS (SELECT s.*, (SELECT array_agg(DISTINCT cv.syllabus_node_id) FROM covered cv WHERE cv.id = s.node_id) AS via,
                       (SELECT min(cv.exam_key) FROM covered cv WHERE cv.id = s.node_id) AS exam_key
                  FROM public.fn_servable_node_lessons() s
                 WHERE s.node_id IN (SELECT id FROM covered)),
    chapter_weight AS (
        SELECT l.topic_id,
               (array_agg(u.weightage_tier ORDER BY array_position(ARRAY['HIGH_YIELD', 'CORE', 'MODERATE', 'LOW', 'OPTIONAL'], u.weightage_tier)) FILTER (WHERE u.weightage_tier IS NOT NULL))[1] AS weightage_tier,
               max(u.expected_questions_max) AS expected_questions_max
          FROM (SELECT DISTINCT topic_id, unnest(via) AS unit_id FROM lessons) l
          JOIN units u ON u.id = l.unit_id
         GROUP BY l.topic_id),
    chapters AS (
        SELECT t.id AS topic_id, t.name, t.slug, t.display_order AS topic_order, s.id AS subject_id, s.name AS subject_name,
               coalesce(s.display_order, 0) AS subject_order,
               jsonb_agg(jsonb_build_object(
                   'document_id', l.document_id, 'slug', l.canonical_slug, 'node_id', l.node_id, 'node_type', l.node_type,
                   'name', nd.name, 'position', l.chapter_position, 'hi_available', l.hi_current,
                   'available_in_language', (p_language = 'en' OR l.hi_current))
                 ORDER BY l.exam_key NULLS LAST, l.chapter_position) AS lessons,
               count(*)::int AS n, min(l.exam_key) AS exam_key
          FROM lessons l
          JOIN public.canonical_taxonomy_nodes t ON t.id = l.topic_id
          JOIN public.canonical_taxonomy_nodes nd ON nd.id = l.node_id
          LEFT JOIN public.canonical_taxonomy_nodes s ON s.id = t.root_subject_id
         GROUP BY t.id, t.name, t.slug, t.display_order, s.id, s.name, s.display_order)
    SELECT jsonb_build_object(
             'state', 'AVAILABLE', 'exam_id', p_exam_id, 'exam_cycle_id', v_cycle, 'language', p_language,
             'versions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'tier', tier) ORDER BY tier NULLS FIRST), '[]'::jsonb) FROM vs),
             'chapters', coalesce((SELECT jsonb_agg(jsonb_build_object(
                     'topic_id', c.topic_id, 'name', c.name, 'slug', c.slug, 'subject_id', c.subject_id, 'subject_name', c.subject_name,
                     'weightage_tier', w.weightage_tier, 'expected_questions_max', w.expected_questions_max, 'lessons', c.lessons)
                   ORDER BY c.exam_key NULLS LAST, c.subject_order, c.subject_name, c.topic_order, c.name, c.topic_id)
                 FROM chapters c LEFT JOIN chapter_weight w ON w.topic_id = c.topic_id), '[]'::jsonb),
             'totals', jsonb_build_object(
                 'mapped_nodes', (SELECT count(DISTINCT node_id) FROM mapped),
                 'covered_nodes', (SELECT count(DISTINCT id) FROM covered),
                 'chapters', (SELECT count(*) FROM chapters),
                 'lessons', (SELECT count(*) FROM lessons),
                 'lessons_in_language', (SELECT count(*) FROM lessons WHERE p_language = 'en' OR hi_current)))
      INTO v_out;
    RETURN v_out;
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_exam_syllabus_read_model(p_exam_id uuid, p_exam_cycle_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v public.exam_syllabus_versions;
  v_nodes jsonb;
  v_totals jsonb;
BEGIN
  -- the cycle's own published version, else the exam-wide one (no cycle), else the latest published version;
  -- CA-2: with several tiers, the all-tiers version (tier NULL) first, then the lowest tier
  SELECT * INTO v FROM public.exam_syllabus_versions
   WHERE exam_id = p_exam_id AND status = 'PUBLISHED' AND is_active
   ORDER BY (exam_cycle_id IS NOT DISTINCT FROM p_exam_cycle_id) DESC, (exam_cycle_id IS NULL) DESC, (tier IS NULL) DESC, tier, published_at DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'NO_SYLLABUS', 'exam_id', p_exam_id, 'version', NULL, 'nodes', '[]'::jsonb, 'totals', NULL);
  END IF;

  WITH RECURSIVE
  n AS (SELECT * FROM public.exam_syllabus_nodes WHERE syllabus_version_id = v.id),
  m AS (SELECT mp.syllabus_node_id, mp.topic_id, mp.canonical_node_id AS node_id, mp.canonical_node_type AS node_type, mp.mapping_weight
          FROM public.exam_syllabus_canonical_mappings mp JOIN n ON n.id = mp.syllabus_node_id
         WHERE mp.canonical_node_id IS NOT NULL),
  t AS (SELECT DISTINCT topic_id FROM m),
  -- derived from live rows only (no defaults, no estimates)
  tq AS (SELECT q.canonical_topic_id AS topic_id, count(*)::int AS c FROM public.questions q
          WHERE q.status = 'published' AND q.canonical_topic_id IN (SELECT topic_id FROM t) GROUP BY 1),
  -- servable = LearningResolverService.isServableDocumentRow: document PUBLISHED, its current published version
  -- is_published and review_status PUBLISHED, unit active; CA-5: + node lessons (fn_servable_node_lessons), each
  -- counted under its master chapter (its TOPIC)
  td AS (SELECT x.topic_id, count(*)::int AS c FROM (
           SELECT u.topic_id FROM public.learning_documents d
             JOIN public.learning_units u ON u.id = d.learning_unit_id
             JOIN public.document_versions dv ON dv.id = d.current_published_version_id
            WHERE d.status = 'PUBLISHED' AND dv.is_published AND dv.review_status = 'PUBLISHED' AND u.is_active
           UNION ALL
           SELECT s.topic_id FROM public.fn_servable_node_lessons() s
            -- EXAM-INTAKE-1 (154, owner rule 2): only lessons on the explicitly mapped nodes (+ their CONCEPT children)
            WHERE s.node_id IN (SELECT m.node_id FROM m
                                UNION
                                SELECT c.id FROM public.canonical_taxonomy_nodes c JOIN m ON c.parent_id = m.node_id
                                 WHERE c.is_active AND c.node_type = 'CONCEPT')) x
          WHERE x.topic_id IN (SELECT topic_id FROM t) GROUP BY 1),
  closure(anc, des) AS (
    SELECT id, id FROM n
    UNION ALL
    SELECT c.anc, n.id FROM closure c JOIN n ON n.parent_node_id = c.des),
  sub AS (
    SELECT x.anc, count(*)::int AS topics, COALESCE(sum(tq.c), 0)::int AS published_questions,
           COALESCE(sum(td.c), 0)::int AS servable_documents,
           count(*) FILTER (WHERE tq.c > 0)::int AS topics_with_questions,
           count(*) FILTER (WHERE td.c > 0)::int AS topics_with_documents
      FROM (SELECT DISTINCT c.anc, m.topic_id FROM closure c JOIN m ON m.syllabus_node_id = c.des) x
      LEFT JOIN tq ON tq.topic_id = x.topic_id
      LEFT JOIN td ON td.topic_id = x.topic_id
     GROUP BY x.anc),
  topics_json AS (
    SELECT m.syllabus_node_id,
           jsonb_agg(jsonb_build_object('topic_id', c.id, 'name', c.name, 'slug', c.slug, 'subject_id', c.root_subject_id,
                                        'node_id', m.node_id, 'node_type', m.node_type, 'node_name', nd.name,
                                        'weight', m.mapping_weight, 'published_questions', COALESCE(tq.c, 0),
                                        'servable_documents', COALESCE(td.c, 0)) ORDER BY c.name, nd.name) AS topics
      FROM m JOIN public.canonical_taxonomy_nodes c ON c.id = m.topic_id
      JOIN public.canonical_taxonomy_nodes nd ON nd.id = m.node_id
      LEFT JOIN tq ON tq.topic_id = m.topic_id
      LEFT JOIN td ON td.topic_id = m.topic_id
     GROUP BY m.syllabus_node_id)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', n.id, 'parent_id', n.parent_node_id, 'kind', n.node_kind, 'title', n.raw_title, 'slug', n.raw_slug,
           'description', n.description, 'order', n.display_order, 'depth', n.node_depth,
           'weightage_tier', n.weightage_tier, 'expected_questions_min', n.expected_questions_min,
           'expected_questions_max', n.expected_questions_max, 'is_mandatory', n.is_mandatory,
           'topics', COALESCE(tj.topics, '[]'::jsonb),
           'counts', jsonb_build_object(
             'topics', COALESCE(s.topics, 0), 'published_questions', COALESCE(s.published_questions, 0),
             'servable_documents', COALESCE(s.servable_documents, 0),
             'topics_with_questions', COALESCE(s.topics_with_questions, 0),
             'topics_with_documents', COALESCE(s.topics_with_documents, 0)))
         ORDER BY n.node_depth, n.display_order, n.raw_title), '[]'::jsonb)
    INTO v_nodes
    FROM n LEFT JOIN sub s ON s.anc = n.id LEFT JOIN topics_json tj ON tj.syllabus_node_id = n.id;

  SELECT jsonb_build_object(
           'nodes', (SELECT count(*) FROM public.exam_syllabus_nodes WHERE syllabus_version_id = v.id),
           'topics', count(*),
           'published_questions', COALESCE(sum((SELECT count(*) FROM public.questions q WHERE q.canonical_topic_id = x.topic_id AND q.status = 'published')), 0),
           'servable_documents', COALESCE(sum((SELECT count(*) FROM public.learning_documents d
                                                 JOIN public.learning_units u ON u.id = d.learning_unit_id
                                                 JOIN public.document_versions dv ON dv.id = d.current_published_version_id
                                                WHERE u.topic_id = x.topic_id AND d.status = 'PUBLISHED' AND dv.is_published
                                                  AND dv.review_status = 'PUBLISHED' AND u.is_active)
                                              + (SELECT count(*) FROM public.fn_servable_node_lessons() s WHERE s.topic_id = x.topic_id)), 0))
    INTO v_totals
    FROM (SELECT DISTINCT mp.topic_id
            FROM public.exam_syllabus_canonical_mappings mp
            JOIN public.exam_syllabus_nodes x ON x.id = mp.syllabus_node_id
           WHERE x.syllabus_version_id = v.id AND mp.canonical_node_id IS NOT NULL) x;

  RETURN jsonb_build_object(
    'state', 'AVAILABLE', 'exam_id', p_exam_id,
    'version', jsonb_build_object('id', v.id, 'version_number', v.version_number, 'version_tag', v.version_tag,
                                  'exam_cycle_id', v.exam_cycle_id, 'tier', v.tier, 'published_at', v.published_at),
    'nodes', v_nodes, 'totals', v_totals);
END;
$function$;

-- ------------------------------------------------------------------ 7. EXAM_INTAKE as an outline source
CREATE OR REPLACE FUNCTION public.fn_taxonomy_outline_set(p_node_id uuid, p_items text[], p_source text, p_actor_id uuid, p_actor_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
    v_node public.canonical_taxonomy_nodes%ROWTYPE;
    v_old  public.taxonomy_node_outlines%ROWTYPE;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'TAXONOMY_OUTLINE: an actor is required' USING ERRCODE = '22023'; END IF;
    IF p_source IS NULL OR p_source NOT IN ('MASTER_INTAKE', 'MIGRATED_FROM_EXAM', 'OWNER', 'EXAM_INTAKE') THEN
        RAISE EXCEPTION 'TAXONOMY_OUTLINE: unknown source %', p_source USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_node FROM public.canonical_taxonomy_nodes WHERE id = p_node_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'TAXONOMY_OUTLINE: node not found' USING ERRCODE = 'P0002'; END IF;
    IF v_node.node_type NOT IN ('TOPIC', 'SUBTOPIC') THEN RAISE EXCEPTION 'TAXONOMY_OUTLINE: only a topic or a subtopic has an outline' USING ERRCODE = '22023'; END IF;
    IF NOT v_node.is_active OR v_node.is_internal THEN RAISE EXCEPTION 'TAXONOMY_OUTLINE: the node is inactive or internal' USING ERRCODE = '22023'; END IF;

    SELECT * INTO v_old FROM public.taxonomy_node_outlines WHERE node_id = p_node_id FOR UPDATE;

    -- NULL / empty = remove the outline
    IF p_items IS NULL OR cardinality(p_items) = 0 THEN
        IF v_old.node_id IS NULL THEN RETURN jsonb_build_object('node_id', p_node_id, 'changed', false, 'lines', 0); END IF;
        DELETE FROM public.taxonomy_node_outlines WHERE node_id = p_node_id;
        INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
        VALUES (p_actor_id, p_actor_email, 'TAXONOMY_OUTLINE_CLEAR', 'canonical_taxonomy_node', p_node_id,
                jsonb_build_object('items', to_jsonb(v_old.items), 'source', v_old.source), NULL);
        RETURN jsonb_build_object('node_id', p_node_id, 'changed', true, 'lines', 0);
    END IF;

    IF NOT public.fn_outline_lines_valid(p_items) THEN
        RAISE EXCEPTION 'TAXONOMY_OUTLINE: 1–30 lines, each 1–200 characters, trimmed, on one line, no duplicate line' USING ERRCODE = '22023';
    END IF;
    -- idempotent: the same lines again change nothing and write no audit row
    IF v_old.node_id IS NOT NULL AND v_old.items = p_items THEN
        RETURN jsonb_build_object('node_id', p_node_id, 'changed', false, 'lines', cardinality(p_items));
    END IF;

    INSERT INTO public.taxonomy_node_outlines (node_id, node_type, items, source, updated_at, updated_by, updated_by_email)
    VALUES (p_node_id, v_node.node_type, p_items, p_source, now(), p_actor_id, p_actor_email)
    ON CONFLICT (node_id) DO UPDATE SET items = EXCLUDED.items, source = EXCLUDED.source, updated_at = now(),
                                        updated_by = EXCLUDED.updated_by, updated_by_email = EXCLUDED.updated_by_email;
    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
    VALUES (p_actor_id, p_actor_email, 'TAXONOMY_OUTLINE_SET', 'canonical_taxonomy_node', p_node_id,
            CASE WHEN v_old.node_id IS NULL THEN NULL ELSE jsonb_build_object('items', to_jsonb(v_old.items), 'source', v_old.source) END,
            jsonb_build_object('items', to_jsonb(p_items), 'source', p_source));
    RETURN jsonb_build_object('node_id', p_node_id, 'changed', true, 'lines', cardinality(p_items));
END
$function$;
