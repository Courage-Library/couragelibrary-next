-- =====================================================================================================================
-- 157 PATTERN-INTAKE-1 P1 (owner GO 2026-12-05): "Pattern from AI" — database layer (no UI in P1).
--   1. pattern_sections.choice_group — sections of one stage that share a group are ALTERNATIVES (the candidate takes
--      one, e.g. SSC GD English OR Hindi). Lower-case key (^[a-z][a-z0-9_]{0,39}$) or NULL (every section before 157).
--      The mock runtime that honours it is SECTION-CHOICE-GROUP (later, before GD mocks).
--   2. prompt_templates: + 'PATTERN' (CHECK replaced, same name); fn_prompt_template_problems: the LIVE body + a PATTERN
--      branch (= lib/prompts/template.ts TEMPLATE_PLACEHOLDERS.PATTERN): allowed EXAM_NAME EXAM_SLUG CYCLE SUBJECTS
--      EXISTING_TIERS; required EXAM_NAME EXAM_SLUG CYCLE SUBJECTS; fn_prompt_template_save_draft: the LIVE body, its
--      type list + 'PATTERN'. NO template row is seeded here (DEPLOY-BEFORE-ACTIVATE, as 127): the code v1
--      (lib/prompts/pattern-prompt.ts) serves "Generate prompt" until v1 is saved + activated through the audited RPCs
--      AFTER production runs the code that reads it.
--   3. fn_exam_pattern_intake_create — re-checks a reviewed pattern and creates the stage pattern(s) INACTIVE + their
--      sections (+ the selection process as a DRAFT via fn_selection_stages_save_draft) in ONE transaction; audited
--      PATTERN_INTAKE_CREATE. An existing tier of the cycle is refused (edited by hand). INVOKER, search_path '',
--      service_role only. No SECURITY DEFINER added; the 2 re-created functions keep their mode and grants.
-- Rollback: docs/database/rollback/157_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: PATTERN-INTAKE-P1 (offline) + PATTERN-INTAKE-P1-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261204000156_visitor_feedback.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'PATTERN_INTAKE_P1_PREFLIGHT: 156 is not applied';
    END IF;
    IF to_regprocedure('public.fn_exam_pattern_intake_create(uuid, uuid, jsonb, uuid, text)') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pattern_sections' AND column_name = 'choice_group') THEN
        RAISE EXCEPTION 'PATTERN_INTAKE_P1_PREFLIGHT: 157 is already applied';
    END IF;
    IF EXISTS (SELECT 1 FROM public.prompt_templates WHERE template_type = 'PATTERN') THEN
        RAISE EXCEPTION 'PATTERN_INTAKE_P1_PREFLIGHT: PATTERN template rows already exist';
    END IF;
    IF md5(pg_get_functiondef('public.fn_prompt_template_problems(text,text)'::regprocedure)) <> '58844c52e9e00f0a00007b77bbc1f173' THEN
        RAISE EXCEPTION 'PATTERN_INTAKE_P1_PREFLIGHT: fn_prompt_template_problems is not the definition 157 was written against';
    END IF;
    IF md5(pg_get_functiondef('public.fn_prompt_template_save_draft(text,text,text,uuid,text)'::regprocedure)) <> '61e8a3468008170efd72a238ecdbbb33' THEN
        RAISE EXCEPTION 'PATTERN_INTAKE_P1_PREFLIGHT: fn_prompt_template_save_draft is not the definition 157 was written against';
    END IF;
    IF md5(pg_get_functiondef('public.fn_selection_stages_save_draft(uuid,uuid,jsonb,text,date,uuid,text)'::regprocedure)) <> '059367899a74570554515da4f8a0fec9' THEN
        RAISE EXCEPTION 'PATTERN_INTAKE_P1_PREFLIGHT: fn_selection_stages_save_draft is not the definition 157 calls';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. "choose one" groups
ALTER TABLE public.pattern_sections
    ADD COLUMN choice_group text CONSTRAINT chk_pattern_sections_choice_group CHECK (choice_group IS NULL OR choice_group ~ '^[a-z][a-z0-9_]{0,39}$');
COMMENT ON COLUMN public.pattern_sections.choice_group IS 'PATTERN-INTAKE-1 (157): sections of one pattern with the same choice_group are alternatives — the candidate takes ONE (e.g. "language": English OR Hindi). NULL = a normal section. Honoured by mocks from SECTION-CHOICE-GROUP.';

-- ------------------------------------------------------------------ 2. the PATTERN prompt type
ALTER TABLE public.prompt_templates DROP CONSTRAINT prompt_templates_template_type_check;
ALTER TABLE public.prompt_templates ADD CONSTRAINT prompt_templates_template_type_check
    CHECK (template_type = ANY (ARRAY['SYLLABUS'::text, 'LESSON'::text, 'QUESTION'::text, 'TRANSLATE_HI'::text, 'EXAM_NOTE'::text, 'PATTERN'::text]));

CREATE OR REPLACE FUNCTION public.fn_prompt_template_problems(p_type text, p_body text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_allowed  text[];
    v_required text[];
    v_any      text[] := '{}';  -- LESSON-PROMPT-2: groups "A|B" — at least one of each must appear
    v_p        text[] := '{}';
    v_slots    text[];
    v_open     text;
    m          record;
    s          text;
BEGIN
    IF p_body IS NULL OR btrim(p_body) = '' THEN RETURN ARRAY['The template is empty.']; END IF;
    CASE p_type
        WHEN 'SYLLABUS' THEN
            v_allowed := ARRAY['EXAM_NAME', 'EXAM_SLUG', 'CYCLE', 'TIER', 'TIER_JSON'];
            v_required := ARRAY['EXAM_NAME', 'EXAM_SLUG', 'CYCLE', 'TIER_JSON'];
        WHEN 'LESSON' THEN
            v_allowed := ARRAY['NODE_NAME', 'NODE_PATH', 'NODE_LEVEL', 'SUBJECT_NAME', 'SUBJECT_TYPE', 'EXAM_COVERAGE', 'CHILD_NODES', 'ALIASES', 'EXISTING_LESSONS',
                               'BLOCK_SPEC', 'EXAMPLE_JSON', 'MIN_EXAMPLES', 'MAX_EXAMPLES', 'MIN_QUICK_CHECKS', 'CHILDREN', 'EXAM_LINES', 'EXAMPLE_FOR_SUBJECT_TYPE',
                               'APTITUDE', 'REASONING', 'LANGUAGE', 'GK_GA', 'TECHNICAL', 'PEDAGOGY'];
            v_required := ARRAY['NODE_NAME', 'NODE_PATH', 'BLOCK_SPEC'];
            v_any := ARRAY['EXAM_COVERAGE|EXAM_LINES', 'EXAMPLE_JSON|EXAMPLE_FOR_SUBJECT_TYPE'];
        WHEN 'QUESTION' THEN
            v_allowed := ARRAY['TOPIC_NAME', 'TOPIC_PATH', 'EXAM_COVERAGE', 'QUESTION_SPEC', 'COUNT'];
            v_required := ARRAY['TOPIC_NAME', 'QUESTION_SPEC'];
        WHEN 'TRANSLATE_HI' THEN
            v_allowed := ARRAY['LESSON_TITLE', 'GLOSSARY', 'EN_JSON', 'BLOCK_RULES'];
            v_required := ARRAY['GLOSSARY', 'EN_JSON', 'BLOCK_RULES'];
        WHEN 'EXAM_NOTE' THEN
            v_allowed := ARRAY['EXAM_NAME', 'EXAM_SLUG', 'NODE_NAME', 'NODE_PATH', 'NODE_LEVEL', 'SUBJECT_NAME', 'EXAM_LINES', 'MASTER_LESSON',
                               'BLOCK_SPEC', 'EXAMPLE_JSON', 'MAX_BLOCKS'];
            v_required := ARRAY['EXAM_NAME', 'NODE_NAME', 'NODE_PATH', 'EXAM_LINES', 'BLOCK_SPEC', 'EXAMPLE_JSON'];
        WHEN 'PATTERN' THEN
            v_allowed := ARRAY['EXAM_NAME', 'EXAM_SLUG', 'CYCLE', 'SUBJECTS', 'EXISTING_TIERS'];
            v_required := ARRAY['EXAM_NAME', 'EXAM_SLUG', 'CYCLE', 'SUBJECTS'];
        ELSE
            RETURN ARRAY['Unknown template type.'];
    END CASE;
    IF char_length(p_body) > 20000 THEN v_p := v_p || 'At most 20000 characters.'::text; END IF;
    IF p_body ~ ('[' || chr(1) || '-' || chr(8) || chr(11) || '-' || chr(31) || chr(127) || ']') THEN
        v_p := v_p || 'Control characters are not allowed.'::text;
    END IF;
    v_slots := ARRAY(SELECT DISTINCT x[2] FROM regexp_matches(p_body, '\{\{([#/]?)([A-Za-z_]+)\}\}', 'g') AS x);
    FOREACH s IN ARRAY v_slots LOOP
        IF NOT s = ANY (v_allowed) THEN v_p := v_p || format('Unknown placeholder {{%s}} for %s.', s, p_type); END IF;
    END LOOP;
    FOREACH s IN ARRAY v_required LOOP
        IF NOT s = ANY (v_slots) THEN v_p := v_p || format('Required placeholder {{%s}} is missing.', s); END IF;
    END LOOP;
    FOREACH s IN ARRAY v_any LOOP
        IF NOT (string_to_array(s, '|') && v_slots) THEN
            v_p := v_p || format('One of %s is required.', (SELECT string_agg('{{' || x || '}}', ' / ' ORDER BY o) FROM unnest(string_to_array(s, '|')) WITH ORDINALITY AS u(x, o)));
        END IF;
    END LOOP;
    FOR m IN SELECT x[1] AS kind, x[2] AS name FROM regexp_matches(p_body, '\{\{([#/]?)([A-Za-z_]+)\}\}', 'g') WITH ORDINALITY AS t(x, n) ORDER BY n LOOP
        IF m.kind = '#' THEN
            IF v_open IS NOT NULL THEN v_p := v_p || format('Section {{#%s}} is inside {{#%s}} (no nesting).', m.name, v_open); END IF;
            v_open := m.name;
        ELSIF m.kind = '/' THEN
            IF v_open IS DISTINCT FROM m.name THEN v_p := v_p || format('{{/%s}} closes nothing.', m.name); END IF;
            v_open := NULL;
        END IF;
    END LOOP;
    IF v_open IS NOT NULL THEN v_p := v_p || format('Section {{#%s}} is not closed.', v_open); END IF;
    RETURN v_p;
END
$function$;

CREATE OR REPLACE FUNCTION public.fn_prompt_template_save_draft(p_type text, p_body text, p_notes text, p_actor_id uuid, p_actor_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_row public.prompt_templates%ROWTYPE;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'PROMPT_TEMPLATE: an actor is required' USING ERRCODE = '22023'; END IF;
    IF p_type NOT IN ('SYLLABUS', 'LESSON', 'QUESTION', 'TRANSLATE_HI', 'EXAM_NOTE', 'PATTERN') THEN RAISE EXCEPTION 'PROMPT_TEMPLATE: unknown template type' USING ERRCODE = '22023'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('prompt_template:' || p_type, 0));
    UPDATE public.prompt_templates SET body = p_body, notes = NULLIF(btrim(coalesce(p_notes, '')), '')
     WHERE template_type = p_type AND status = 'DRAFT'
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
        INSERT INTO public.prompt_templates (template_type, version, body, status, notes, created_by, created_by_email)
        SELECT p_type, coalesce(max(version), 0) + 1, p_body, 'DRAFT', NULLIF(btrim(coalesce(p_notes, '')), ''), p_actor_id, p_actor_email
          FROM public.prompt_templates WHERE template_type = p_type
        RETURNING * INTO v_row;
    END IF;
    PERFORM public.fn_prompt_template_audit(p_actor_id, p_actor_email, 'PROMPT_TEMPLATE_DRAFT_SAVE', v_row.id,
        jsonb_build_object('template_type', p_type, 'version', v_row.version, 'body_sha256', v_row.body_sha256, 'chars', char_length(p_body)));
    RETURN jsonb_build_object('id', v_row.id, 'version', v_row.version, 'body_sha256', v_row.body_sha256);
END
$function$;

-- ------------------------------------------------------------------ 3. the audited create (one transaction)
-- The server checks a pasted pattern (lib/patterns/pattern-intake-contract.ts), resolves every subject NAME to its
-- master SUBJECT id, and the owner reviews every value; this function checks EVERYTHING again and then creates the
-- stage pattern(s) INACTIVE + their sections (+ the selection process as a DRAFT) in one transaction, audited.
-- p_payload (normalised by the server):
--   { "source": { "notification", "date"?, "url"? },
--     "stages": [ { "tier", "name"?, "questions", "marks", "duration_minutes",
--                   "negative_marking": { "type": none | fixed | fractional, "value" }, "uncertain"?, "uncertain_reason"?,
--                   "sections": [ { "subject_id", "name", "questions", "marks_per_question", "negative_mark",
--                                   "duration_minutes"?, "choice_group"? } ] } ],
--     "selection_process"?: [ { stage, name, nature, paper?, details?, uncertain?, uncertain_reason? } ] }
CREATE FUNCTION public.fn_exam_pattern_intake_create(p_exam_id uuid, p_cycle_id uuid, p_payload jsonb, p_actor_id uuid, p_actor_email text)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
DECLARE
    v_src        jsonb;
    v_notice     text;
    v_date       date;
    v_url        text;
    v_stage      jsonb;
    v_sec        jsonb;
    v_ord        bigint;
    v_sord       bigint;
    v_tier       text;
    v_tiers      text[] := '{}';
    v_q          integer;
    v_marks      numeric;
    v_dur        integer;
    v_neg_type   text;
    v_neg        numeric;
    v_sq         integer;
    v_mpq        numeric;
    v_sneg       numeric;
    v_sdur       integer;
    v_group      text;
    v_subjects   uuid[];
    v_names      text[];
    v_sum_q      numeric;
    v_sum_m      numeric;
    v_bad        text;
    v_pattern    uuid;
    v_patterns   jsonb := '[]'::jsonb;
    v_sections   integer := 0;
    v_stages     integer := 0;
    v_where      text;
BEGIN
    IF p_actor_email IS NULL OR btrim(p_actor_email) = '' THEN RAISE EXCEPTION 'PATTERN_INTAKE: an actor is required' USING ERRCODE = '22023'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.exams WHERE id = p_exam_id) THEN RAISE EXCEPTION 'PATTERN_INTAKE: exam not found' USING ERRCODE = 'P0002'; END IF;
    IF p_cycle_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.exam_cycles WHERE id = p_cycle_id AND exam_id = p_exam_id) THEN
        RAISE EXCEPTION 'PATTERN_INTAKE: the cycle does not belong to this exam' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('pattern_intake:' || p_cycle_id::text, 0));

    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN RAISE EXCEPTION 'PATTERN_INTAKE: the payload must be an object' USING ERRCODE = '22023'; END IF;
    SELECT string_agg(k, ', ') INTO v_bad FROM jsonb_object_keys(p_payload) AS k WHERE k NOT IN ('source', 'stages', 'selection_process');
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'PATTERN_INTAKE: unknown key(s): %', v_bad USING ERRCODE = '22023'; END IF;

    -- source: the notification is required (owner: every number traces to it)
    v_src := p_payload -> 'source';
    IF v_src IS NULL OR jsonb_typeof(v_src) <> 'object' THEN RAISE EXCEPTION 'PATTERN_INTAKE: the source (notification) is required' USING ERRCODE = '22023'; END IF;
    SELECT string_agg(k, ', ') INTO v_bad FROM jsonb_object_keys(v_src) AS k WHERE k NOT IN ('notification', 'date', 'url');
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'PATTERN_INTAKE: unknown source key(s): %', v_bad USING ERRCODE = '22023'; END IF;
    v_notice := btrim(COALESCE(v_src ->> 'notification', ''));
    IF char_length(v_notice) NOT BETWEEN 2 AND 300 THEN RAISE EXCEPTION 'PATTERN_INTAKE: the notification name is required (2–300 characters)' USING ERRCODE = '22023'; END IF;
    IF NULLIF(btrim(COALESCE(v_src ->> 'date', '')), '') IS NOT NULL THEN
        IF (v_src ->> 'date') !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'PATTERN_INTAKE: the notification date must be YYYY-MM-DD' USING ERRCODE = '22023'; END IF;
        v_date := (v_src ->> 'date')::date;
    END IF;
    v_url := NULLIF(btrim(COALESCE(v_src ->> 'url', '')), '');
    IF v_url IS NOT NULL AND (v_url !~ '^https://[^\s<>"]+$' OR char_length(v_url) > 500) THEN
        RAISE EXCEPTION 'PATTERN_INTAKE: the source link must be https:// (at most 500 characters)' USING ERRCODE = '22023';
    END IF;

    IF jsonb_typeof(p_payload -> 'stages') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload -> 'stages') NOT BETWEEN 1 AND 5 THEN
        RAISE EXCEPTION 'PATTERN_INTAKE: 1–5 written stages are required' USING ERRCODE = '22023';
    END IF;

    FOR v_stage, v_ord IN SELECT s.v, s.o FROM jsonb_array_elements(p_payload -> 'stages') WITH ORDINALITY AS s(v, o) LOOP
        v_where := format('stage %s', v_ord);
        IF jsonb_typeof(v_stage) <> 'object' THEN RAISE EXCEPTION 'PATTERN_INTAKE: % is not an object', v_where USING ERRCODE = '22023'; END IF;
        SELECT string_agg(k, ', ') INTO v_bad FROM jsonb_object_keys(v_stage) AS k
         WHERE k NOT IN ('tier', 'name', 'questions', 'marks', 'duration_minutes', 'negative_marking', 'uncertain', 'uncertain_reason', 'sections');
        IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: unknown key(s): %', v_where, v_bad USING ERRCODE = '22023'; END IF;

        v_tier := btrim(COALESCE(v_stage ->> 'tier', ''));
        IF char_length(v_tier) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: the tier name is required (1–80 characters)', v_where USING ERRCODE = '22023'; END IF;
        v_where := format('stage "%s"', v_tier);
        IF lower(v_tier) = ANY (v_tiers) THEN RAISE EXCEPTION 'PATTERN_INTAKE: % appears twice', v_where USING ERRCODE = '22023'; END IF;
        v_tiers := v_tiers || lower(v_tier);
        IF EXISTS (SELECT 1 FROM public.exam_patterns WHERE exam_cycle_id = p_cycle_id AND lower(btrim(tier_name)) = lower(v_tier)) THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: the cycle already has a pattern for % — edit it in Mock Tests › Patterns', v_where USING ERRCODE = '23505';
        END IF;
        IF char_length(btrim(COALESCE(v_stage ->> 'name', v_tier))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: the name is 1–120 characters', v_where USING ERRCODE = '22023'; END IF;

        IF jsonb_typeof(v_stage -> 'questions') IS DISTINCT FROM 'number' OR jsonb_typeof(v_stage -> 'marks') IS DISTINCT FROM 'number'
           OR jsonb_typeof(v_stage -> 'duration_minutes') IS DISTINCT FROM 'number' THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: questions, marks and duration_minutes are numbers', v_where USING ERRCODE = '22023';
        END IF;
        IF (v_stage ->> 'questions')::numeric <> trunc((v_stage ->> 'questions')::numeric) OR (v_stage ->> 'duration_minutes')::numeric <> trunc((v_stage ->> 'duration_minutes')::numeric) THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: questions and duration_minutes are whole numbers', v_where USING ERRCODE = '22023';
        END IF;
        v_q := (v_stage ->> 'questions')::numeric;
        v_marks := (v_stage ->> 'marks')::numeric;
        v_dur := (v_stage ->> 'duration_minutes')::numeric;
        IF v_q NOT BETWEEN 1 AND 500 OR v_marks <= 0 OR v_marks > 2000 OR v_dur NOT BETWEEN 1 AND 600 OR v_marks <> round(v_marks, 2) THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: questions 1–500, marks above 0 to 2000 (2 decimals), duration 1–600 minutes', v_where USING ERRCODE = '22023';
        END IF;
        IF jsonb_typeof(v_stage -> 'negative_marking') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: negative_marking { type, value } is required', v_where USING ERRCODE = '22023'; END IF;
        v_neg_type := v_stage -> 'negative_marking' ->> 'type';
        IF jsonb_typeof(v_stage -> 'negative_marking' -> 'value') IS DISTINCT FROM 'number' OR v_neg_type IS NULL OR v_neg_type NOT IN ('none', 'fixed', 'fractional') THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: negative_marking type none / fixed / fractional and a number value', v_where USING ERRCODE = '22023';
        END IF;
        v_neg := (v_stage -> 'negative_marking' ->> 'value')::numeric;
        IF (v_neg_type = 'none' AND v_neg <> 0) OR (v_neg_type <> 'none' AND (v_neg <= 0 OR v_neg > 10)) OR v_neg <> round(v_neg, 2) THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: negative marking "none" has value 0; fixed / fractional above 0 to 10', v_where USING ERRCODE = '22023';
        END IF;
        IF COALESCE(v_stage ->> 'uncertain_reason', '') <> '' AND char_length(v_stage ->> 'uncertain_reason') > 500 THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: the uncertain reason is at most 500 characters', v_where USING ERRCODE = '22023';
        END IF;

        IF jsonb_typeof(v_stage -> 'sections') IS DISTINCT FROM 'array' OR jsonb_array_length(v_stage -> 'sections') NOT BETWEEN 1 AND 20 THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: 1–20 sections are required', v_where USING ERRCODE = '22023';
        END IF;
        v_subjects := '{}';
        v_names := '{}';
        FOR v_sec, v_sord IN SELECT s.v, s.o FROM jsonb_array_elements(v_stage -> 'sections') WITH ORDINALITY AS s(v, o) LOOP
            IF jsonb_typeof(v_sec) <> 'object' THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: section % is not an object', v_where, v_sord USING ERRCODE = '22023'; END IF;
            SELECT string_agg(k, ', ') INTO v_bad FROM jsonb_object_keys(v_sec) AS k
             WHERE k NOT IN ('subject_id', 'name', 'questions', 'marks_per_question', 'negative_mark', 'duration_minutes', 'choice_group');
            IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: section %: unknown key(s): %', v_where, v_sord, v_bad USING ERRCODE = '22023'; END IF;
            IF COALESCE(v_sec ->> 'subject_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               OR NOT EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes WHERE id = (v_sec ->> 'subject_id')::uuid AND node_type = 'SUBJECT' AND is_active) THEN
                RAISE EXCEPTION 'PATTERN_INTAKE: %: section % is not an active master SUBJECT', v_where, v_sord USING ERRCODE = '22023';
            END IF;
            IF (v_sec ->> 'subject_id')::uuid = ANY (v_subjects) THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: a subject appears twice', v_where USING ERRCODE = '22023'; END IF;
            v_subjects := v_subjects || (v_sec ->> 'subject_id')::uuid;
            IF char_length(btrim(COALESCE(v_sec ->> 'name', ''))) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: section % needs a name (1–120 characters)', v_where, v_sord USING ERRCODE = '22023'; END IF;
            IF lower(btrim(v_sec ->> 'name')) = ANY (v_names) THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: section "%" appears twice', v_where, btrim(v_sec ->> 'name') USING ERRCODE = '22023'; END IF;
            v_names := v_names || lower(btrim(v_sec ->> 'name'));
            IF jsonb_typeof(v_sec -> 'questions') IS DISTINCT FROM 'number' OR jsonb_typeof(v_sec -> 'marks_per_question') IS DISTINCT FROM 'number'
               OR jsonb_typeof(v_sec -> 'negative_mark') IS DISTINCT FROM 'number'
               OR (v_sec -> 'duration_minutes' IS NOT NULL AND jsonb_typeof(v_sec -> 'duration_minutes') NOT IN ('number', 'null')) THEN
                RAISE EXCEPTION 'PATTERN_INTAKE: %: section "%": questions, marks_per_question and negative_mark are numbers', v_where, btrim(v_sec ->> 'name') USING ERRCODE = '22023';
            END IF;
            IF (v_sec ->> 'questions')::numeric <> trunc((v_sec ->> 'questions')::numeric)
               OR (jsonb_typeof(v_sec -> 'duration_minutes') = 'number' AND (v_sec ->> 'duration_minutes')::numeric <> trunc((v_sec ->> 'duration_minutes')::numeric)) THEN
                RAISE EXCEPTION 'PATTERN_INTAKE: %: section "%": questions and duration_minutes are whole numbers', v_where, btrim(v_sec ->> 'name') USING ERRCODE = '22023';
            END IF;
            v_sq := (v_sec ->> 'questions')::numeric;
            v_mpq := (v_sec ->> 'marks_per_question')::numeric;
            v_sneg := (v_sec ->> 'negative_mark')::numeric;
            v_sdur := CASE WHEN jsonb_typeof(v_sec -> 'duration_minutes') = 'number' THEN (v_sec ->> 'duration_minutes')::numeric END;
            IF v_sq NOT BETWEEN 1 AND 500 OR v_mpq <= 0 OR v_mpq > 10 OR v_mpq <> round(v_mpq, 2) OR v_sneg < 0 OR v_sneg > v_mpq OR v_sneg <> round(v_sneg, 2)
               OR (v_sdur IS NOT NULL AND (v_sdur NOT BETWEEN 1 AND 600 OR v_sdur > v_dur)) THEN
                RAISE EXCEPTION 'PATTERN_INTAKE: %: section "%": questions 1–500, marks per question above 0 to 10, negative mark 0 to the marks per question, section time 1 to the stage duration', v_where, btrim(v_sec ->> 'name') USING ERRCODE = '22023';
            END IF;
            IF v_neg_type = 'none' AND v_sneg <> 0 THEN RAISE EXCEPTION 'PATTERN_INTAKE: %: no negative marking, but section "%" has one', v_where, btrim(v_sec ->> 'name') USING ERRCODE = '22023'; END IF;
            v_group := NULLIF(v_sec ->> 'choice_group', '');
            IF v_group IS NOT NULL AND v_group !~ '^[a-z][a-z0-9_]{0,39}$' THEN
                RAISE EXCEPTION 'PATTERN_INTAKE: %: section "%": choice_group is lower-case letters, digits and _ (1–40)', v_where, btrim(v_sec ->> 'name') USING ERRCODE = '22023';
            END IF;
        END LOOP;

        -- a "choose one" group: at least 2 sections, all the same size and marks
        SELECT string_agg(g, ', ') INTO v_bad FROM (
            SELECT x ->> 'choice_group' g FROM jsonb_array_elements(v_stage -> 'sections') AS x WHERE NULLIF(x ->> 'choice_group', '') IS NOT NULL
             GROUP BY x ->> 'choice_group'
            HAVING count(*) < 2 OR count(DISTINCT (x ->> 'questions')::numeric) > 1 OR count(DISTINCT (x ->> 'marks_per_question')::numeric) > 1
                OR count(DISTINCT (x ->> 'negative_mark')::numeric) > 1) b;
        IF v_bad IS NOT NULL THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: choice group(s) % need at least 2 sections with the same questions, marks and negative mark', v_where, v_bad USING ERRCODE = '22023';
        END IF;
        -- the stage totals = the sections, counting ONE section per choice group
        SELECT COALESCE(sum(q), 0), COALESCE(sum(q * m), 0) INTO v_sum_q, v_sum_m FROM (
            SELECT (x ->> 'questions')::numeric q, (x ->> 'marks_per_question')::numeric m FROM jsonb_array_elements(v_stage -> 'sections') AS x
             WHERE NULLIF(x ->> 'choice_group', '') IS NULL
            UNION ALL
            SELECT DISTINCT ON (x ->> 'choice_group') (x ->> 'questions')::numeric, (x ->> 'marks_per_question')::numeric FROM jsonb_array_elements(v_stage -> 'sections') AS x
             WHERE NULLIF(x ->> 'choice_group', '') IS NOT NULL) t;
        IF v_sum_q <> v_q OR abs(v_sum_m - v_marks) > 0.005 THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: %: the sections give % questions / % marks, the stage says % / %', v_where, v_sum_q, round(v_sum_m, 2), v_q, v_marks USING ERRCODE = '22023';
        END IF;

        INSERT INTO public.exam_patterns (exam_cycle_id, name, description, tier_name, duration_minutes, total_questions, total_marks,
                                          negative_marking_type, negative_mark_value, is_active)
        VALUES (p_cycle_id, btrim(COALESCE(v_stage ->> 'name', v_tier)),
                left(format('From the notification: %s%s', v_notice, CASE WHEN v_date IS NOT NULL THEN format(' (%s)', v_date) ELSE '' END), 500),
                v_tier, v_dur, v_q, v_marks, v_neg_type, v_neg, false)
        RETURNING id INTO v_pattern;
        INSERT INTO public.pattern_sections (pattern_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark,
                                             section_duration_minutes, is_optional, choice_group)
        SELECT v_pattern, (x.v ->> 'subject_id')::uuid, btrim(x.v ->> 'name'), x.o::integer, (x.v ->> 'questions')::integer,
               (x.v ->> 'marks_per_question')::numeric, (x.v ->> 'negative_mark')::numeric,
               CASE WHEN jsonb_typeof(x.v -> 'duration_minutes') = 'number' THEN (x.v ->> 'duration_minutes')::integer END,
               false, NULLIF(x.v ->> 'choice_group', '')
          FROM jsonb_array_elements(v_stage -> 'sections') WITH ORDINALITY AS x(v, o);
        v_sections := v_sections + jsonb_array_length(v_stage -> 'sections');
        v_patterns := v_patterns || jsonb_build_object('id', v_pattern, 'tier', v_tier, 'uncertain', COALESCE((v_stage ->> 'uncertain')::boolean, false));
    END LOOP;

    -- the non-written stages: the selection process as a DRAFT (published later by the owner); never over an open draft
    IF p_payload ? 'selection_process' AND jsonb_typeof(p_payload -> 'selection_process') <> 'null' THEN
        IF EXISTS (SELECT 1 FROM public.exam_selection_stages WHERE exam_id = p_exam_id AND exam_cycle_id = p_cycle_id AND status = 'DRAFT') THEN
            RAISE EXCEPTION 'PATTERN_INTAKE: this cycle already has a draft selection process — publish or discard it first' USING ERRCODE = '22023';
        END IF;
        v_stages := (public.fn_selection_stages_save_draft(p_exam_id, p_cycle_id, p_payload -> 'selection_process', v_url, v_date, p_actor_id, p_actor_email) ->> 'stages')::integer;
    END IF;

    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value)
    VALUES (p_actor_id, p_actor_email, 'PATTERN_INTAKE_CREATE', 'exam', p_exam_id, NULL,
            jsonb_build_object('exam_cycle_id', p_cycle_id, 'patterns', v_patterns, 'sections', v_sections, 'selection_stages', v_stages,
                               'source', jsonb_build_object('notification', v_notice, 'date', v_date, 'url', v_url), 'active', false));
    RETURN jsonb_build_object('patterns', v_patterns, 'sections', v_sections, 'selection_stages', v_stages);
END
$fn$;
COMMENT ON FUNCTION public.fn_exam_pattern_intake_create(uuid, uuid, jsonb, uuid, text) IS 'PATTERN-INTAKE-1 (157): checks a reviewed AI pattern again and creates the stage pattern(s) INACTIVE + sections (+ the selection process as a DRAFT) in one transaction; audited PATTERN_INTAKE_CREATE. service_role only.';

REVOKE ALL ON FUNCTION public.fn_exam_pattern_intake_create(uuid, uuid, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_exam_pattern_intake_create(uuid, uuid, jsonb, uuid, text) TO service_role;

DO $proof$
DECLARE
    ok_body text := '{{EXAM_NAME}} {{EXAM_SLUG}} {{CYCLE}} {{SUBJECTS}} {{EXISTING_TIERS}}';
BEGIN
    IF cardinality(public.fn_prompt_template_problems('PATTERN', ok_body)) <> 0
       OR cardinality(public.fn_prompt_template_problems('PATTERN', replace(ok_body, '{{SUBJECTS}}', ''))) <> 1          -- required
       OR cardinality(public.fn_prompt_template_problems('PATTERN', ok_body || ' {{NODE_NAME}}')) <> 1                -- unknown
       OR cardinality(public.fn_prompt_template_problems('EXAM_NOTE', '{{EXAM_NAME}} {{NODE_NAME}} {{NODE_PATH}} {{EXAM_LINES}} {{BLOCK_SPEC}} {{EXAMPLE_JSON}}')) <> 0  -- EXAM_NOTE unchanged
       OR EXISTS (SELECT 1 FROM public.prompt_templates t WHERE cardinality(public.fn_prompt_template_problems(t.template_type, t.body)) <> 0)
       OR position('''PATTERN''' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.fn_prompt_template_save_draft(text, text, text, uuid, text)'::regprocedure)) = 0
       OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'prompt_templates_template_type_check' AND pg_get_constraintdef(oid) LIKE '%PATTERN%')
       OR EXISTS (SELECT 1 FROM public.prompt_templates WHERE template_type = 'PATTERN')
       OR EXISTS (SELECT 1 FROM public.pattern_sections WHERE choice_group IS NOT NULL)
       OR (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_exam_pattern_intake_create(uuid, uuid, jsonb, uuid, text)'::regprocedure)
       OR has_function_privilege('anon', 'public.fn_exam_pattern_intake_create(uuid, uuid, jsonb, uuid, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_exam_pattern_intake_create(uuid, uuid, jsonb, uuid, text)', 'EXECUTE')
       OR NOT has_function_privilege('service_role', 'public.fn_exam_pattern_intake_create(uuid, uuid, jsonb, uuid, text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'PATTERN_INTAKE_P1_PROOF: the template checker / type list / create function grants do not behave';
    END IF;
END
$proof$;
