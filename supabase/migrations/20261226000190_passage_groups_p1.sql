-- =====================================================================================================================
-- 190 PASSAGE-GROUPS P1 (owner "go", 26 Dec 2026; Step 0 docs/ops/PASSAGE_GROUPS_STEP0.md §2 + owner decisions §9).
--   One passage (a reading-comprehension or cloze text) saved ONCE and shared by a set of 2–10 questions.
--   NEW   passages            the set's identity (exam, kind, status). No topic column: the topic is its questions' own
--                             (questions.canonical_topic_id), so a taxonomy merge moves a set with its questions and 190 adds
--                             no foreign key into the tree (fn_taxonomy_merge_nodes stays as 168 left it)
--         passage_versions    the passage's immutable versions (text 100–6,000 characters, language, the CSV's passage_key,
--                             the past paper it came from — its questions inherit it — review record)
--         question_versions.passage_version_id + passage_position   a question version belongs to ONE passage version, at a
--                             position 1–10 (immutable once written)
--         fn_import_passage_set      a set imports whole or not at all (one transaction)
--         fn_transition_passage_set  review moves the whole set (send, approve, send back, reject)
--         fn_publish_passage_set     the whole set publishes together
--         fn_save_passage_set        edit: a draft set in place; a published set → a NEW version of the whole set
--         two guard triggers: a question of a set changes ONLY through these functions; a passage version is frozen
--         outside DRAFT / CHANGES_REQUESTED exactly like a question version
--   CHANGED (one body) fn_qf_version_is_servable: a question of a passage set is not servable in P1 — mocks, practice
--         answers, Memory Lock, drills and battles never take one (P2 = migration 192 lifts this with the passage display)
--   UNCHANGED: the one-question import function (its migrations stay as CF-IMAGES-HEALTH U-14 pins them), fn_update_question_draft, fn_create_question_revision, fn_transition_question_version,
--         fn_publish_question_version, fn_qf_assert_item_shape (the 2,000-character limit of a normal question), the checksum
--         function and every existing row. NO existing row is written.
--   Security: RLS ON for both tables with NO policy; anon + authenticated have no privilege; service_role only. Every new
--         function is SECURITY INVOKER (no new SECURITY DEFINER), search_path pinned, EXECUTE for service_role only.
--   Duplicates: a passage is refused when the same passage text (the checksum's normalisation) is already in the bank (any
--         exam, not REJECTED). A question of a set is checked with its passage: checksum = fn_question_stem_checksum(stem ||
--         E'\nqfpassage\n' || passage text), so "Blank 1" of another passage is never its duplicate; inside one passage the
--         175 rule applies (same options + same right answer = duplicate; another right answer = conflicting answer).
-- Order: SIGNED-IN-DEVICES (189) applied first (one DB lane at a time) → backup (--resilient) → TLS check → CI-DB-WAIT →
--   --pre gates incl. GATE-SEARCH-WIDE → dry-run → owner "go DB" → apply → verify → ledger → THEN push the code (the code reads
--   the new columns: 190 must be live before the deploy).
-- Rollback: docs/database/rollback/190_rollback.sql (refuses while any passage row exists; restores the 174 servable body).
-- No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: PASSAGE-GROUPS-P1 (offline), scripts/db/test-passage-groups-local.cjs (local PostgreSQL), PASSAGE-GROUPS-P1-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF to_regclass('public.passages') IS NOT NULL OR to_regclass('public.passage_versions') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'question_versions'
                  AND column_name IN ('passage_version_id', 'passage_position')) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_PREFLIGHT: 190 is already (partly) applied';
    END IF;
    -- the one body 190 replaces is the 174 definition (md5 of pg_get_functiondef)
    IF to_regprocedure('public.fn_qf_version_is_servable(uuid)') IS NULL
       OR md5(pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) <> 'fd44ee47aa0981d9b678ab9cbc03babf' THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_PREFLIGHT: fn_qf_version_is_servable is not the 174 definition';
    END IF;
    -- the functions 190 calls are there
    IF to_regprocedure('public.fn_transition_question_version(uuid,text,uuid,text,jsonb)') IS NULL
       OR to_regprocedure('public.fn_publish_question_version(uuid,uuid)') IS NULL
       OR to_regprocedure('public.fn_qf_assert_item_shape(jsonb,text)') IS NULL
       OR to_regprocedure('public.fn_question_stem_checksum(text)') IS NULL THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_PREFLIGHT: a Question Factory function is missing';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. tables
CREATE TABLE public.passages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE RESTRICT,
    kind TEXT NOT NULL CHECK (kind IN ('reading', 'cloze')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'published', 'archived')),
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.passage_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    passage_id UUID NOT NULL REFERENCES public.passages(id) ON DELETE RESTRICT,
    version_number INTEGER NOT NULL CHECK (version_number >= 1),
    lifecycle_status TEXT NOT NULL DEFAULT 'DRAFT'
        CHECK (lifecycle_status IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'PUBLISHED', 'REJECTED', 'SUPERSEDED')),
    is_current BOOLEAN NOT NULL DEFAULT false,
    language TEXT NOT NULL CHECK (language IN ('en', 'hi')),
    source_key TEXT NOT NULL CHECK (source_key ~ '^[A-Za-z0-9_-]{1,32}$'),
    title TEXT CHECK (title IS NULL OR char_length(title) <= 200),
    passage_text TEXT NOT NULL CHECK (char_length(btrim(passage_text)) BETWEEN 100 AND 6000),
    question_count SMALLINT NOT NULL CHECK (question_count BETWEEN 2 AND 10),
    content_checksum TEXT NOT NULL,
    pyq_exam_name TEXT,
    pyq_year INTEGER,
    pyq_shift SMALLINT CHECK (pyq_shift IS NULL OR pyq_shift BETWEEN 1 AND 6),
    pyq_exam_date DATE,
    pyq_tier TEXT,
    reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    review_notes TEXT,
    review_checklist JSONB,
    published_at TIMESTAMPTZ,
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_passage_versions_number UNIQUE (passage_id, version_number),
    CONSTRAINT ck_passage_versions_current_published CHECK (NOT is_current OR lifecycle_status = 'PUBLISHED'),
    CONSTRAINT ck_passage_versions_pyq_pair CHECK ((pyq_exam_name IS NULL) = (pyq_year IS NULL))
);
CREATE UNIQUE INDEX uq_passage_versions_one_current ON public.passage_versions (passage_id) WHERE is_current;
CREATE INDEX idx_passage_versions_checksum ON public.passage_versions (content_checksum);
CREATE INDEX idx_passages_exam ON public.passages (exam_id);

ALTER TABLE public.question_versions
    ADD COLUMN passage_version_id UUID REFERENCES public.passage_versions(id) ON DELETE RESTRICT,
    ADD COLUMN passage_position SMALLINT CHECK (passage_position IS NULL OR passage_position BETWEEN 1 AND 10),
    ADD CONSTRAINT ck_question_versions_passage_pair CHECK ((passage_version_id IS NULL) = (passage_position IS NULL));
CREATE UNIQUE INDEX uq_question_versions_passage_position
    ON public.question_versions (passage_version_id, passage_position) WHERE passage_version_id IS NOT NULL;

-- least privilege: RLS on, NO policy, nothing for anon / authenticated (Supabase's default grants are taken back)
ALTER TABLE public.passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.passage_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.passages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.passage_versions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.passages TO service_role;
GRANT ALL ON public.passage_versions TO service_role;

-- ------------------------------------------------------------------ 2. guards
-- a question version of a set: written and moved ONLY by the set functions (app.qf_passage_set_write); its link is immutable;
-- a question that has a set version never gets a version outside the set (fn_create_question_revision is refused for it)
CREATE FUNCTION public.fn_qf_passage_link_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_set_write BOOLEAN := COALESCE(current_setting('app.qf_passage_set_write', true), '') = 'on';
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.passage_version_id IS NOT NULL AND NOT v_set_write THEN
            RAISE EXCEPTION 'QF_PASSAGE_SET_ONLY: a question of a passage set is written only with its whole set';
        END IF;
        IF NEW.passage_version_id IS NULL AND EXISTS (
            SELECT 1 FROM public.question_versions o WHERE o.question_id = NEW.question_id AND o.passage_version_id IS NOT NULL
        ) THEN
            RAISE EXCEPTION 'QF_PASSAGE_SET_ONLY: this question belongs to a passage set; edit the set';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE
    IF NEW.passage_version_id IS DISTINCT FROM OLD.passage_version_id OR NEW.passage_position IS DISTINCT FROM OLD.passage_position THEN
        RAISE EXCEPTION 'QF_PASSAGE_SET_ONLY: the passage of a question version cannot change';
    END IF;
    IF NEW.passage_version_id IS NOT NULL AND NOT v_set_write AND (
           NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status
        OR NEW.is_current IS DISTINCT FROM OLD.is_current
        OR NEW.published_at IS DISTINCT FROM OLD.published_at
        OR NEW.question_text IS DISTINCT FROM OLD.question_text
        OR NEW.difficulty IS DISTINCT FROM OLD.difficulty
        OR NEW.language IS DISTINCT FROM OLD.language
        OR NEW.options_type IS DISTINCT FROM OLD.options_type
        OR NEW.question_image_url IS DISTINCT FROM OLD.question_image_url
        OR NEW.content_checksum IS DISTINCT FROM OLD.content_checksum) THEN
        RAISE EXCEPTION 'QF_PASSAGE_SET_ONLY: a question of a passage set is reviewed, published and edited with its whole set';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_qf_passage_link_guard
    BEFORE INSERT OR UPDATE ON public.question_versions
    FOR EACH ROW EXECUTE FUNCTION public.fn_qf_passage_link_guard();

-- a passage version: the same lifecycle rules as a question version (063 / 167)
CREATE FUNCTION public.fn_passage_versions_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_set_write BOOLEAN := COALESCE(current_setting('app.qf_passage_set_write', true), '') = 'on';
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NOT v_set_write OR NEW.lifecycle_status <> 'DRAFT' OR NEW.is_current OR NEW.published_at IS NOT NULL THEN
            RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: a passage version starts as DRAFT, written by the set functions';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        IF OLD.lifecycle_status IN ('IN_REVIEW', 'APPROVED', 'PUBLISHED', 'SUPERSEDED') THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % passage version % cannot be deleted', OLD.lifecycle_status, OLD.id;
        END IF;
        RETURN OLD;
    END IF;

    -- UPDATE
    IF NEW.passage_id IS DISTINCT FROM OLD.passage_id OR NEW.version_number IS DISTINCT FROM OLD.version_number
       OR NEW.question_count IS DISTINCT FROM OLD.question_count OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
        RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: passage version % cannot move', OLD.id;
    END IF;
    IF NOT v_set_write AND (NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status OR NEW.is_current IS DISTINCT FROM OLD.is_current) THEN
        RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: a passage version changes stage only through the set functions';
    END IF;
    IF OLD.lifecycle_status NOT IN ('DRAFT', 'CHANGES_REQUESTED') THEN
        IF NEW.passage_text IS DISTINCT FROM OLD.passage_text OR NEW.title IS DISTINCT FROM OLD.title
           OR NEW.language IS DISTINCT FROM OLD.language OR NEW.source_key IS DISTINCT FROM OLD.source_key
           OR NEW.content_checksum IS DISTINCT FROM OLD.content_checksum
           OR NEW.pyq_exam_name IS DISTINCT FROM OLD.pyq_exam_name OR NEW.pyq_year IS DISTINCT FROM OLD.pyq_year
           OR NEW.pyq_shift IS DISTINCT FROM OLD.pyq_shift OR NEW.pyq_exam_date IS DISTINCT FROM OLD.pyq_exam_date
           OR NEW.pyq_tier IS DISTINCT FROM OLD.pyq_tier THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: content of % passage version % is frozen', OLD.lifecycle_status, OLD.id;
        END IF;
    END IF;
    IF OLD.lifecycle_status IN ('PUBLISHED', 'SUPERSEDED') THEN
        IF NEW.published_at IS DISTINCT FROM OLD.published_at THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % passage version % is frozen', OLD.lifecycle_status, OLD.id;
        END IF;
        IF NEW.lifecycle_status IS DISTINCT FROM OLD.lifecycle_status
           AND NOT (OLD.lifecycle_status = 'PUBLISHED' AND NEW.lifecycle_status = 'SUPERSEDED') THEN
            RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: % -> % is not allowed', OLD.lifecycle_status, NEW.lifecycle_status;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_passage_versions_integrity
    BEFORE INSERT OR UPDATE OR DELETE ON public.passage_versions
    FOR EACH ROW EXECUTE FUNCTION public.fn_passage_versions_integrity();

-- a passage: its exam and topic never move; its status follows its versions (set functions only)
CREATE FUNCTION public.fn_passages_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF COALESCE(current_setting('app.qf_passage_set_write', true), '') <> 'on' THEN
            RAISE EXCEPTION 'QF_PASSAGE_SET_ONLY: a passage is created by the set import';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.exam_id IS DISTINCT FROM OLD.exam_id OR NEW.kind IS DISTINCT FROM OLD.kind THEN
        RAISE EXCEPTION 'QF_IMMUTABLE_VERSION: the exam and kind of a passage cannot change';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND COALESCE(current_setting('app.qf_passage_set_write', true), '') <> 'on' THEN
        RAISE EXCEPTION 'QF_LIFECYCLE_VIOLATION: a passage changes status only through the set functions';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_passages_integrity
    BEFORE INSERT OR UPDATE ON public.passages
    FOR EACH ROW EXECUTE FUNCTION public.fn_passages_integrity();

-- ------------------------------------------------------------------ 3. helpers (internal)
-- the checksum of a question of a set: its wording WITH its passage (a set row carries no image in P1)
CREATE FUNCTION public.fn_qf_passage_question_checksum(p_stem TEXT, p_passage TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT public.fn_question_stem_checksum(COALESCE(p_stem, '') || E'\nqfpassage\n' || COALESCE(p_passage, ''));
$$;

-- the 175 rule for a question of a set: NULL = not a duplicate; 'DUPLICATE <id8>' / 'CONFLICT <id8>' otherwise
CREATE FUNCTION public.fn_qf_passage_item_duplicate(p_topic_id UUID, p_checksum TEXT, p_item JSONB, p_exclude_question_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_options TEXT[];
    v_answer TEXT;
    v_dup UUID;
    v_same BOOLEAN;
BEGIN
    v_options := (SELECT array_agg(i.id ORDER BY i.id COLLATE "C") FROM (SELECT public.fn_question_stem_checksum(COALESCE(o->>'text', '')) || ':' AS id FROM jsonb_array_elements(p_item->'options') o) i);
    v_answer := (SELECT public.fn_question_stem_checksum(COALESCE(o->>'text', '')) || ':' FROM jsonb_array_elements(p_item->'options') o WHERE o->>'key' = p_item->>'correct_key' LIMIT 1);
    SELECT qv.id,
           (SELECT public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '')
              FROM public.question_options so
              JOIN public.question_answers sa ON sa.question_version_id = so.question_version_id AND sa.correct_option_key = so.option_key
             WHERE so.question_version_id = qv.id LIMIT 1) IS NOT DISTINCT FROM v_answer
      INTO v_dup, v_same
      FROM public.question_versions qv
      JOIN public.questions q ON q.id = qv.question_id
     WHERE q.canonical_topic_id = p_topic_id
       AND qv.content_checksum = p_checksum
       AND qv.lifecycle_status <> 'REJECTED'
       AND (p_exclude_question_id IS NULL OR qv.question_id <> p_exclude_question_id)
       AND (SELECT array_agg(public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '') ORDER BY public.fn_question_stem_checksum(COALESCE(so.option_text, '')) || ':' || COALESCE(substring(so.option_image_url from '([0-9a-f]{64})\.webp$'), '') COLLATE "C") FROM public.question_options so WHERE so.question_version_id = qv.id) IS NOT DISTINCT FROM v_options
     ORDER BY 2 DESC
     LIMIT 1;
    IF v_dup IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN CASE WHEN v_same THEN 'DUPLICATE ' ELSE 'CONFLICT ' END || left(v_dup::text, 8);
END;
$$;

-- the set is whole: question_count versions, positions 1..n, every one in the passage version's stage
CREATE FUNCTION public.fn_qf_passage_set_whole(p_passage_version_id UUID)
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pv RECORD;
BEGIN
    SELECT * INTO v_pv FROM public.passage_versions WHERE id = p_passage_version_id;
    IF v_pv IS NULL THEN
        RAISE EXCEPTION 'QF_VERSION_NOT_FOUND: no such passage set';
    END IF;
    IF (SELECT count(*) FROM public.question_versions WHERE passage_version_id = p_passage_version_id) <> v_pv.question_count
       OR EXISTS (SELECT 1 FROM generate_series(1, v_pv.question_count) g(n)
                   WHERE NOT EXISTS (SELECT 1 FROM public.question_versions WHERE passage_version_id = p_passage_version_id AND passage_position = g.n))
       OR EXISTS (SELECT 1 FROM public.question_versions WHERE passage_version_id = p_passage_version_id AND lifecycle_status <> v_pv.lifecycle_status) THEN
        RAISE EXCEPTION 'QF_PASSAGE_SET_BROKEN: set % is not whole (% questions expected, all at the stage %)', v_pv.source_key, v_pv.question_count, v_pv.lifecycle_status;
    END IF;
END;
$$;

-- ------------------------------------------------------------------ 4. import a set (whole or not at all)
-- p_set: { origin, contract_version, exam_id, submitted_count, gate_report,
--          passage: { key, kind, title, text, language, pyq: { exam_id, year, shift, exam_date, tier } | null },
--          items: [ { client_ref, target_topic_id, target_subtopic_id, stem, difficulty, options[4], correct_key, explanation_md,
--                     time_sensitive, authoring_metadata } ] }   (2–10 items, in the set's order)
CREATE FUNCTION public.fn_import_passage_set(p_set JSONB, p_actor UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_origin TEXT := p_set->>'origin';
    v_exam_id UUID := NULLIF(p_set->>'exam_id', '')::uuid;
    v_passage JSONB := p_set->'passage';
    v_items JSONB := p_set->'items';
    v_count INTEGER;
    v_text TEXT;
    v_language TEXT;
    v_kind TEXT;
    v_key TEXT;
    v_topic_id UUID;
    v_pyq JSONB;
    v_pyq_title TEXT;
    v_pyq_year INTEGER;
    v_pyq_shift SMALLINT;
    v_pyq_date DATE;
    v_p_checksum TEXT;
    v_dup_passage TEXT;
    v_batch_id UUID;
    v_passage_id UUID;
    v_pv_id UUID;
    v_idx INTEGER;
    v_item JSONB;
    v_label TEXT;
    v_item_topic UUID;
    v_item_subtopic UUID;
    v_checksum TEXT;
    v_dup TEXT;
    v_question_id UUID;
    v_version_id UUID;
    v_results JSONB := '[]'::jsonb;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;
    IF v_origin IS NULL OR v_origin NOT IN ('CSV_IMPORT', 'MANUAL') THEN
        RAISE EXCEPTION 'QF_INVALID_ORIGIN: %', COALESCE(v_origin, 'null');
    END IF;
    IF v_passage IS NULL OR jsonb_typeof(v_passage) <> 'object' OR v_items IS NULL OR jsonb_typeof(v_items) <> 'array' THEN
        RAISE EXCEPTION 'QF_BATCH_INVALID: a passage set needs its passage and its questions';
    END IF;
    v_count := jsonb_array_length(v_items);
    IF v_count < 2 OR v_count > 10 THEN
        RAISE EXCEPTION 'QF_PASSAGE_SET_SIZE: a passage set has 2 to 10 questions (this one has %)', v_count;
    END IF;
    v_text := btrim(COALESCE(v_passage->>'text', ''));
    IF char_length(v_text) < 100 OR char_length(v_text) > 6000 THEN
        RAISE EXCEPTION 'QF_PASSAGE_LENGTH: the passage has % characters; it needs 100 to 6,000', char_length(v_text);
    END IF;
    v_language := COALESCE(v_passage->>'language', 'en');
    v_kind := v_passage->>'kind';
    v_key := v_passage->>'key';
    IF v_language NOT IN ('en', 'hi') OR v_kind IS NULL OR v_kind NOT IN ('reading', 'cloze') OR COALESCE(v_key, '') !~ '^[A-Za-z0-9_-]{1,32}$' THEN
        RAISE EXCEPTION 'QF_BATCH_INVALID: the passage needs a language (en / hi), a kind (reading / cloze) and a key of up to 32 letters, digits, - or _';
    END IF;

    -- the exam: required, existing; an internal exam takes QA fixture questions only (175)
    v_topic_id := NULLIF(v_items->0->>'target_topic_id', '')::uuid;
    IF v_exam_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.exams WHERE id = v_exam_id) THEN
        RAISE EXCEPTION 'QF_EXAM_REQUIRED: every question needs its exam';
    END IF;
    IF EXISTS (SELECT 1 FROM public.exams e JOIN public.exam_categories ec ON ec.id = e.category_id WHERE e.id = v_exam_id AND ec.is_internal)
       AND NOT EXISTS (SELECT 1 FROM public.canonical_taxonomy_nodes n WHERE n.id = v_topic_id AND n.metadata->>'source' = 'QA_FIXTURE') THEN
        RAISE EXCEPTION 'QF_EXAM_INTERNAL: an internal exam takes QA fixture questions only';
    END IF;

    -- the past paper of the passage (its questions inherit it): the 174 rules
    v_pyq := v_passage->'pyq';
    IF v_pyq IS NOT NULL AND jsonb_typeof(v_pyq) = 'object' THEN
        SELECT title INTO v_pyq_title FROM public.exams WHERE id = NULLIF(v_pyq->>'exam_id', '')::uuid;
        v_pyq_year := NULLIF(v_pyq->>'year', '')::int;
        IF v_pyq_title IS NULL OR v_pyq_year IS NULL OR v_pyq_year < 1950 OR v_pyq_year > EXTRACT(YEAR FROM now())::int THEN
            RAISE EXCEPTION 'QF_PYQ_INVALID: the passage has an unknown exam or implausible year';
        END IF;
        IF COALESCE(btrim(v_pyq->>'shift'), '') <> '' THEN
            v_pyq_shift := substring(lower(btrim(v_pyq->>'shift')) from '^(?:shift[ -]?)?([1-6])$')::smallint;
            IF v_pyq_shift IS NULL THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: the passage has a shift that is not a number from 1 to 6';
            END IF;
        END IF;
        IF COALESCE(v_pyq->>'exam_date', '') <> '' THEN
            IF v_pyq->>'exam_date' !~ '^\d{4}-\d{2}-\d{2}$' THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: the passage has an exam date that is not YYYY-MM-DD';
            END IF;
            v_pyq_date := (v_pyq->>'exam_date')::date;
            IF v_pyq_date > (now() AT TIME ZONE 'Asia/Kolkata')::date
               OR EXTRACT(YEAR FROM v_pyq_date)::int NOT BETWEEN v_pyq_year AND v_pyq_year + 1 THEN
                RAISE EXCEPTION 'QF_PYQ_INVALID: the passage has an exam date in the future or outside the paper''s year';
            END IF;
        END IF;
    ELSIF v_pyq IS NOT NULL AND jsonb_typeof(v_pyq) <> 'null' THEN
        RAISE EXCEPTION 'QF_PYQ_INVALID: the passage''s past paper is not readable';
    END IF;

    -- the passage once in the bank (any exam, not rejected); serialized on its checksum
    v_p_checksum := public.fn_question_stem_checksum(v_text);
    PERFORM pg_advisory_xact_lock(hashtextextended('passage:' || v_p_checksum, 0));
    SELECT pv.source_key || ' (exam: ' || COALESCE(e.title, 'no exam') || ')' INTO v_dup_passage
      FROM public.passage_versions pv
      JOIN public.passages p ON p.id = pv.passage_id
      LEFT JOIN public.exams e ON e.id = p.exam_id
     WHERE pv.content_checksum = v_p_checksum AND pv.lifecycle_status <> 'REJECTED'
     ORDER BY pv.created_at
     LIMIT 1;
    IF v_dup_passage IS NOT NULL THEN
        RAISE EXCEPTION 'QF_PASSAGE_DUPLICATE: this passage is already in the bank: set %', v_dup_passage;
    END IF;

    PERFORM set_config('app.qf_passage_set_write', 'on', true);

    IF v_topic_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.topics WHERE id = v_topic_id AND is_active = true) THEN
        RAISE EXCEPTION 'QF_TOPIC_NOT_FOUND: target topic does not exist or is inactive';
    END IF;
    INSERT INTO public.question_import_batches (
        origin, contract_version, context_hash, target_topic_id, target_exam_id,
        submitted_count, accepted_count, rejected_count, gate_report, created_by
    ) VALUES (
        v_origin, p_set->>'contract_version', NULL, v_topic_id, v_exam_id,
        GREATEST(COALESCE((p_set->>'submitted_count')::int, v_count), v_count), v_count, 0,
        COALESCE(p_set->'gate_report', '{}'::jsonb) || jsonb_build_object('passage_key', v_key), p_actor
    ) RETURNING id INTO v_batch_id;

    INSERT INTO public.passages (exam_id, kind, status, created_by)
    VALUES (v_exam_id, v_kind, 'draft', p_actor)
    RETURNING id INTO v_passage_id;

    INSERT INTO public.passage_versions (
        passage_id, version_number, lifecycle_status, language, source_key, title, passage_text, question_count,
        content_checksum, pyq_exam_name, pyq_year, pyq_shift, pyq_exam_date, pyq_tier, created_by
    ) VALUES (
        v_passage_id, 1, 'DRAFT', v_language, v_key, NULLIF(btrim(COALESCE(v_passage->>'title', '')), ''), v_text, v_count,
        v_p_checksum, v_pyq_title, v_pyq_year, v_pyq_shift, v_pyq_date, NULLIF(v_pyq->>'tier', ''), p_actor
    ) RETURNING id INTO v_pv_id;

    FOR v_idx IN 0 .. v_count - 1 LOOP
        v_item := v_items -> v_idx;
        v_label := format('question %s of set %s (%s)', v_idx + 1, v_key, COALESCE(v_item->>'client_ref', '?'));
        PERFORM public.fn_qf_assert_item_shape(v_item, v_label);
        IF COALESCE(v_item->>'question_image_url', '') <> ''
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_item->'options') o WHERE COALESCE(o->>'option_image_url', '') <> '') THEN
            RAISE EXCEPTION 'QF_ITEM_INVALID: % has a picture; a passage set has no pictures yet', v_label;
        END IF;
        IF COALESCE(v_item->>'language', v_language) <> v_language THEN
            RAISE EXCEPTION 'QF_ITEM_INVALID: % is in another language than its passage', v_label;
        END IF;
        IF COALESCE(jsonb_typeof(v_item->'time_sensitive'), 'null') NOT IN ('null', 'boolean') THEN
            RAISE EXCEPTION 'QF_ITEM_INVALID: % time_sensitive must be true or false', v_label;
        END IF;
        v_item_topic := NULLIF(v_item->>'target_topic_id', '')::uuid;
        v_item_subtopic := NULLIF(v_item->>'target_subtopic_id', '')::uuid;
        IF v_item_topic IS NULL OR NOT EXISTS (SELECT 1 FROM public.topics WHERE id = v_item_topic AND is_active = true) THEN
            RAISE EXCEPTION 'QF_TOPIC_NOT_FOUND: % has a topic that does not exist or is inactive', v_label;
        END IF;
        IF v_item_subtopic IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.subtopics WHERE id = v_item_subtopic AND topic_id = v_item_topic AND is_active = true
        ) THEN
            RAISE EXCEPTION 'QF_SUBTOPIC_INVALID: % has a subtopic that does not belong to its topic', v_label;
        END IF;

        v_checksum := public.fn_qf_passage_question_checksum(v_item->>'stem', v_text);
        PERFORM pg_advisory_xact_lock(hashtextextended(v_item_topic::text || ':' || v_checksum, 0));
        v_dup := public.fn_qf_passage_item_duplicate(v_item_topic, v_checksum, v_item, NULL);
        IF v_dup LIKE 'DUPLICATE %' THEN
            RAISE EXCEPTION 'QF_DUPLICATE: % duplicates existing question version % of the same passage', v_label, substr(v_dup, 11);
        ELSIF v_dup LIKE 'CONFLICT %' THEN
            RAISE EXCEPTION 'QF_CONFLICTING_ANSWER: % has the same question, passage and options as existing question version % but another right answer', v_label, substr(v_dup, 10);
        END IF;

        INSERT INTO public.questions (canonical_topic_id, subtopic_id, status, exam_id, time_sensitive)
        VALUES (v_item_topic, v_item_subtopic, 'draft', v_exam_id, COALESCE((v_item->>'time_sensitive')::boolean, false))
        RETURNING id INTO v_question_id;

        INSERT INTO public.question_versions (
            question_id, version_number, question_text, difficulty, language, options_type,
            is_current, lifecycle_status, content_checksum, question_image_url, passage_version_id, passage_position
        ) VALUES (
            v_question_id, 1, v_item->>'stem', COALESCE(v_item->>'difficulty', 'medium'), v_language, 'text',
            false, 'DRAFT', v_checksum, NULL, v_pv_id, v_idx + 1
        ) RETURNING id INTO v_version_id;

        INSERT INTO public.question_version_authoring (
            version_id, origin, contract_version, context_hash, authoring_metadata, import_batch_id, created_by
        ) VALUES (
            v_version_id, v_origin, p_set->>'contract_version', NULL,
            COALESCE(v_item->'authoring_metadata', '{}'::jsonb) || jsonb_build_object('passageKey', v_key), v_batch_id, p_actor
        );

        INSERT INTO public.question_options (question_version_id, option_key, option_text, order_index, option_image_url)
        SELECT v_version_id, o->>'key', COALESCE(o->>'text', ''), ascii(o->>'key') - 64, NULL
        FROM jsonb_array_elements(v_item->'options') o;

        INSERT INTO public.question_answers (question_version_id, correct_option_key, explanation_md)
        VALUES (v_version_id, v_item->>'correct_key', v_item->>'explanation_md');

        IF v_pyq_title IS NOT NULL THEN
            INSERT INTO public.question_sources (question_id, source_type, exam_name, year, shift, tier_stage, exam_date)
            VALUES (v_question_id, 'PYQ', v_pyq_title, v_pyq_year, v_pyq_shift, NULLIF(v_pyq->>'tier', ''), v_pyq_date);
        END IF;

        v_results := v_results || jsonb_build_array(jsonb_build_object(
            'client_ref', v_item->>'client_ref', 'question_id', v_question_id, 'version_id', v_version_id, 'position', v_idx + 1));
    END LOOP;

    PERFORM set_config('app.qf_passage_set_write', 'off', true);
    RETURN jsonb_build_object('success', true, 'batch_id', v_batch_id, 'passage_id', v_passage_id, 'passage_version_id', v_pv_id, 'items', v_results);
END;
$$;

-- ------------------------------------------------------------------ 5. review: the whole set moves
CREATE FUNCTION public.fn_transition_passage_set(p_passage_version_id UUID, p_to TEXT, p_actor UUID, p_notes TEXT DEFAULT NULL, p_checklist JSONB DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pv RECORD;
    v_qv RECORD;
    v_status TEXT;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;
    SELECT * INTO v_pv FROM public.passage_versions WHERE id = p_passage_version_id FOR UPDATE;
    IF v_pv IS NULL THEN
        RAISE EXCEPTION 'QF_VERSION_NOT_FOUND: no such passage set';
    END IF;
    IF NOT (
        (v_pv.lifecycle_status = 'DRAFT' AND p_to = 'IN_REVIEW')
        OR (v_pv.lifecycle_status = 'IN_REVIEW' AND p_to IN ('CHANGES_REQUESTED', 'APPROVED', 'REJECTED'))
        OR (v_pv.lifecycle_status = 'CHANGES_REQUESTED' AND p_to = 'DRAFT')
    ) THEN
        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: % -> % is not allowed', v_pv.lifecycle_status, COALESCE(p_to, 'null');
    END IF;
    IF p_to = 'APPROVED' AND COALESCE((p_checklist->>'passage_checked')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'QF_CHECKLIST_REQUIRED: checklist item "passage_checked" must be confirmed';
    END IF;
    IF p_to IN ('CHANGES_REQUESTED', 'REJECTED') AND COALESCE(btrim(p_notes), '') = '' THEN
        RAISE EXCEPTION 'QF_NOTES_REQUIRED: % requires reviewer notes', p_to;
    END IF;
    PERFORM public.fn_qf_passage_set_whole(p_passage_version_id);

    PERFORM set_config('app.qf_passage_set_write', 'on', true);
    -- every question through the UNCHANGED question transition (its checklist, key and notes rules apply to each one)
    FOR v_qv IN SELECT id FROM public.question_versions WHERE passage_version_id = p_passage_version_id ORDER BY passage_position LOOP
        PERFORM public.fn_transition_question_version(v_qv.id, p_to, p_actor, p_notes,
            CASE WHEN p_checklist IS NULL THEN NULL ELSE p_checklist - 'passage_checked' END);
    END LOOP;

    UPDATE public.passage_versions
       SET lifecycle_status = p_to,
           is_current = false,
           reviewed_by = CASE WHEN p_to IN ('APPROVED', 'REJECTED', 'CHANGES_REQUESTED') THEN p_actor ELSE reviewed_by END,
           reviewed_at = CASE WHEN p_to IN ('APPROVED', 'REJECTED', 'CHANGES_REQUESTED') THEN now() ELSE reviewed_at END,
           review_notes = CASE WHEN p_notes IS NOT NULL THEN p_notes ELSE review_notes END,
           review_checklist = CASE WHEN p_to = 'APPROVED' THEN p_checklist ELSE review_checklist END,
           updated_at = now()
     WHERE id = p_passage_version_id;

    SELECT status INTO v_status FROM public.passages WHERE id = v_pv.passage_id FOR UPDATE;
    IF v_status IS DISTINCT FROM 'published' THEN
        UPDATE public.passages
           SET status = CASE WHEN p_to IN ('IN_REVIEW', 'APPROVED') THEN 'review' ELSE 'draft' END, updated_at = now()
         WHERE id = v_pv.passage_id;
    END IF;
    PERFORM set_config('app.qf_passage_set_write', 'off', true);

    RETURN jsonb_build_object('success', true, 'passage_version_id', p_passage_version_id, 'from', v_pv.lifecycle_status, 'to', p_to,
        'questions', v_pv.question_count);
END;
$$;

-- ------------------------------------------------------------------ 6. publish: the whole set together
CREATE FUNCTION public.fn_publish_passage_set(p_passage_version_id UUID, p_actor UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pv RECORD;
    v_qv RECORD;
    v_previous UUID;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;
    SELECT * INTO v_pv FROM public.passage_versions WHERE id = p_passage_version_id FOR UPDATE;
    IF v_pv IS NULL THEN
        RAISE EXCEPTION 'QF_VERSION_NOT_FOUND: no such passage set';
    END IF;
    IF v_pv.lifecycle_status <> 'APPROVED' THEN
        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: only an APPROVED set can be published (current: %)', v_pv.lifecycle_status;
    END IF;
    PERFORM public.fn_qf_passage_set_whole(p_passage_version_id);
    PERFORM 1 FROM public.passages WHERE id = v_pv.passage_id FOR UPDATE;

    PERFORM set_config('app.qf_passage_set_write', 'on', true);
    -- every question through the UNCHANGED publish (its key check, subtopic rule and past paper apply to each one)
    FOR v_qv IN SELECT id FROM public.question_versions WHERE passage_version_id = p_passage_version_id ORDER BY passage_position LOOP
        PERFORM public.fn_publish_question_version(v_qv.id, p_actor);
    END LOOP;

    UPDATE public.passage_versions
       SET is_current = false,
           lifecycle_status = CASE WHEN lifecycle_status = 'PUBLISHED' THEN 'SUPERSEDED' ELSE lifecycle_status END,
           updated_at = now()
     WHERE passage_id = v_pv.passage_id AND id <> p_passage_version_id AND is_current
    RETURNING id INTO v_previous;

    UPDATE public.passage_versions
       SET lifecycle_status = 'PUBLISHED', is_current = true, published_at = now(), updated_at = now()
     WHERE id = p_passage_version_id;
    UPDATE public.passages SET status = 'published', updated_at = now() WHERE id = v_pv.passage_id;
    PERFORM set_config('app.qf_passage_set_write', 'off', true);

    RETURN jsonb_build_object('success', true, 'passage_version_id', p_passage_version_id, 'passage_id', v_pv.passage_id,
        'superseded_passage_version_id', v_previous, 'questions', v_pv.question_count);
END;
$$;

-- ------------------------------------------------------------------ 7. edit: a draft set in place, a published set → a new set version
-- p_payload: { title, text, items: [ { position, stem, difficulty, options[4], correct_key, explanation_md } ] }  (every position once)
CREATE FUNCTION public.fn_save_passage_set(p_passage_version_id UUID, p_actor UUID, p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_pv RECORD;
    v_text TEXT;
    v_title TEXT;
    v_p_checksum TEXT;
    v_dup_passage TEXT;
    v_new_pv UUID;
    v_target UUID;
    v_item JSONB;
    v_pos INTEGER;
    v_old RECORD;
    v_label TEXT;
    v_checksum TEXT;
    v_dup TEXT;
    v_version_id UUID;
    v_next INTEGER;
    v_mode TEXT;
BEGIN
    IF p_actor IS NULL THEN
        RAISE EXCEPTION 'QF_ACTOR_REQUIRED: an authenticated admin actor is required';
    END IF;
    SELECT * INTO v_pv FROM public.passage_versions WHERE id = p_passage_version_id FOR UPDATE;
    IF v_pv IS NULL THEN
        RAISE EXCEPTION 'QF_VERSION_NOT_FOUND: no such passage set';
    END IF;
    IF v_pv.lifecycle_status IN ('DRAFT', 'CHANGES_REQUESTED') THEN
        v_mode := 'draft';
    ELSIF v_pv.lifecycle_status = 'PUBLISHED' AND v_pv.is_current THEN
        v_mode := 'revision';
    ELSE
        RAISE EXCEPTION 'QF_ILLEGAL_TRANSITION: a % set cannot be edited; send it back for changes first', v_pv.lifecycle_status;
    END IF;
    PERFORM public.fn_qf_passage_set_whole(p_passage_version_id);

    v_text := btrim(COALESCE(p_payload->>'text', ''));
    v_title := NULLIF(btrim(COALESCE(p_payload->>'title', '')), '');
    IF char_length(v_text) < 100 OR char_length(v_text) > 6000 THEN
        RAISE EXCEPTION 'QF_PASSAGE_LENGTH: the passage has % characters; it needs 100 to 6,000', char_length(v_text);
    END IF;
    IF jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'items') <> v_pv.question_count
       OR (SELECT count(DISTINCT (i->>'position')::int) FROM jsonb_array_elements(p_payload->'items') i
            WHERE (i->>'position') ~ '^\d+$' AND (i->>'position')::int BETWEEN 1 AND v_pv.question_count) <> v_pv.question_count THEN
        RAISE EXCEPTION 'QF_PASSAGE_SET_SIZE: send every question of the set once (% questions)', v_pv.question_count;
    END IF;

    v_p_checksum := public.fn_question_stem_checksum(v_text);
    PERFORM pg_advisory_xact_lock(hashtextextended('passage:' || v_p_checksum, 0));
    SELECT pv.source_key INTO v_dup_passage
      FROM public.passage_versions pv
     WHERE pv.content_checksum = v_p_checksum AND pv.lifecycle_status <> 'REJECTED' AND pv.passage_id <> v_pv.passage_id
     LIMIT 1;
    IF v_dup_passage IS NOT NULL THEN
        RAISE EXCEPTION 'QF_PASSAGE_DUPLICATE: this passage is already in the bank: set %', v_dup_passage;
    END IF;

    PERFORM set_config('app.qf_passage_set_write', 'on', true);
    PERFORM set_config('app.qf_lifecycle_write', 'on', true);

    IF v_mode = 'draft' THEN
        UPDATE public.passage_versions
           SET passage_text = v_text, title = v_title, content_checksum = v_p_checksum, lifecycle_status = 'DRAFT', updated_at = now()
         WHERE id = p_passage_version_id;
        v_target := p_passage_version_id;
    ELSE
        IF EXISTS (SELECT 1 FROM public.passage_versions WHERE passage_id = v_pv.passage_id AND lifecycle_status IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED'))
           OR EXISTS (SELECT 1 FROM public.question_versions o
                       WHERE o.question_id IN (SELECT question_id FROM public.question_versions WHERE passage_version_id = p_passage_version_id)
                         AND o.lifecycle_status IN ('DRAFT', 'IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED')) THEN
            RAISE EXCEPTION 'QF_REVISION_EXISTS: this set already has an open version; edit that instead';
        END IF;
        INSERT INTO public.passage_versions (
            passage_id, version_number, lifecycle_status, language, source_key, title, passage_text, question_count,
            content_checksum, pyq_exam_name, pyq_year, pyq_shift, pyq_exam_date, pyq_tier, created_by
        ) VALUES (
            v_pv.passage_id, (SELECT max(version_number) + 1 FROM public.passage_versions WHERE passage_id = v_pv.passage_id),
            'DRAFT', v_pv.language, v_pv.source_key, v_title, v_text, v_pv.question_count,
            v_p_checksum, v_pv.pyq_exam_name, v_pv.pyq_year, v_pv.pyq_shift, v_pv.pyq_exam_date, v_pv.pyq_tier, p_actor
        ) RETURNING id INTO v_new_pv;
        v_target := v_new_pv;
    END IF;

    FOR v_item IN SELECT i FROM jsonb_array_elements(p_payload->'items') i ORDER BY (i->>'position')::int LOOP
        v_pos := (v_item->>'position')::int;
        SELECT qv.*, q.canonical_topic_id AS topic_id INTO v_old
          FROM public.question_versions qv JOIN public.questions q ON q.id = qv.question_id
         WHERE qv.passage_version_id = p_passage_version_id AND qv.passage_position = v_pos;
        v_label := format('question %s of set %s', v_pos, v_pv.source_key);
        PERFORM public.fn_qf_assert_item_shape(v_item, v_label);
        IF COALESCE(v_item->>'question_image_url', '') <> ''
           OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_item->'options') o WHERE COALESCE(o->>'option_image_url', '') <> '') THEN
            RAISE EXCEPTION 'QF_ITEM_INVALID: % has a picture; a passage set has no pictures yet', v_label;
        END IF;
        v_checksum := public.fn_qf_passage_question_checksum(v_item->>'stem', v_text);
        PERFORM pg_advisory_xact_lock(hashtextextended(v_old.topic_id::text || ':' || v_checksum, 0));
        v_dup := public.fn_qf_passage_item_duplicate(v_old.topic_id, v_checksum, v_item, v_old.question_id);
        IF v_dup LIKE 'DUPLICATE %' THEN
            RAISE EXCEPTION 'QF_DUPLICATE: % duplicates existing question version % of the same passage', v_label, substr(v_dup, 11);
        ELSIF v_dup LIKE 'CONFLICT %' THEN
            RAISE EXCEPTION 'QF_CONFLICTING_ANSWER: % has the same question, passage and options as existing question version % but another right answer', v_label, substr(v_dup, 10);
        END IF;

        IF v_mode = 'draft' THEN
            UPDATE public.question_versions
               SET question_text = v_item->>'stem', difficulty = COALESCE(v_item->>'difficulty', difficulty),
                   content_checksum = v_checksum, lifecycle_status = 'DRAFT', is_current = false
             WHERE id = v_old.id;
            UPDATE public.question_options o
               SET option_text = COALESCE(n->>'text', '')
              FROM jsonb_array_elements(v_item->'options') n
             WHERE o.question_version_id = v_old.id AND o.option_key = n->>'key';
            UPDATE public.question_answers
               SET correct_option_key = v_item->>'correct_key', explanation_md = v_item->>'explanation_md', updated_at = now()
             WHERE question_version_id = v_old.id;
            UPDATE public.question_version_authoring SET updated_at = now() WHERE version_id = v_old.id;
            UPDATE public.questions SET status = CASE WHEN status = 'published' THEN status ELSE 'draft' END, updated_at = now() WHERE id = v_old.question_id;
        ELSE
            SELECT COALESCE(max(version_number), 0) + 1 INTO v_next FROM public.question_versions WHERE question_id = v_old.question_id;
            INSERT INTO public.question_versions (
                question_id, version_number, question_text, difficulty, language, options_type,
                is_current, lifecycle_status, content_checksum, question_image_url, passage_version_id, passage_position
            ) VALUES (
                v_old.question_id, v_next, v_item->>'stem', COALESCE(v_item->>'difficulty', v_old.difficulty), v_pv.language, 'text',
                false, 'DRAFT', v_checksum, NULL, v_new_pv, v_pos
            ) RETURNING id INTO v_version_id;
            INSERT INTO public.question_version_authoring (version_id, origin, authoring_metadata, created_by)
            SELECT v_version_id, 'MANUAL', COALESCE(a.authoring_metadata, '{}'::jsonb) - 'review_checklist', p_actor
              FROM (SELECT 1) one LEFT JOIN public.question_version_authoring a ON a.version_id = v_old.id;
            INSERT INTO public.question_options (question_version_id, option_key, option_text, order_index, option_image_url)
            SELECT v_version_id, o->>'key', COALESCE(o->>'text', ''), ascii(o->>'key') - 64, NULL
              FROM jsonb_array_elements(v_item->'options') o;
            INSERT INTO public.question_answers (question_version_id, correct_option_key, explanation_md)
            VALUES (v_version_id, v_item->>'correct_key', v_item->>'explanation_md');
        END IF;
    END LOOP;

    IF v_mode = 'draft' THEN
        UPDATE public.passages SET status = CASE WHEN status = 'published' THEN status ELSE 'draft' END, updated_at = now() WHERE id = v_pv.passage_id;
    END IF;
    PERFORM set_config('app.qf_lifecycle_write', 'off', true);
    PERFORM set_config('app.qf_passage_set_write', 'off', true);
    PERFORM public.fn_qf_passage_set_whole(v_target);

    RETURN jsonb_build_object('success', true, 'mode', v_mode, 'passage_version_id', v_target, 'passage_id', v_pv.passage_id);
END;
$$;

-- ------------------------------------------------------------------ 8. P1: a question of a passage set is served nowhere yet
-- (the 174 body + one condition; P2 = 192 lifts it together with the passage display)
CREATE OR REPLACE FUNCTION public.fn_qf_version_is_servable(p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT public.fn_qf_version_key_problem(p_version_id) IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.question_versions v
                       JOIN public.questions q ON q.id = v.question_id
                      WHERE v.id = p_version_id AND (q.time_sensitive OR v.passage_version_id IS NOT NULL));
$function$;

-- ------------------------------------------------------------------ 9. grants: service_role only (no anon, no authenticated)
DO $grants$
DECLARE
    f TEXT;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'public.fn_qf_passage_link_guard()', 'public.fn_passage_versions_integrity()', 'public.fn_passages_integrity()',
        'public.fn_qf_passage_question_checksum(text,text)', 'public.fn_qf_passage_item_duplicate(uuid,text,jsonb,uuid)',
        'public.fn_qf_passage_set_whole(uuid)', 'public.fn_import_passage_set(jsonb,uuid)',
        'public.fn_transition_passage_set(uuid,text,uuid,text,jsonb)', 'public.fn_publish_passage_set(uuid,uuid)',
        'public.fn_save_passage_set(uuid,uuid,jsonb)'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END LOOP;
END
$grants$;

DO $proof$
DECLARE
    f TEXT;
BEGIN
    -- no new SECURITY DEFINER; every new function: search_path pinned, no anon / authenticated EXECUTE
    FOREACH f IN ARRAY ARRAY[
        'public.fn_qf_passage_link_guard()', 'public.fn_passage_versions_integrity()', 'public.fn_passages_integrity()',
        'public.fn_qf_passage_question_checksum(text,text)', 'public.fn_qf_passage_item_duplicate(uuid,text,jsonb,uuid)',
        'public.fn_qf_passage_set_whole(uuid)', 'public.fn_import_passage_set(jsonb,uuid)',
        'public.fn_transition_passage_set(uuid,text,uuid,text,jsonb)', 'public.fn_publish_passage_set(uuid,uuid)',
        'public.fn_save_passage_set(uuid,uuid,jsonb)'
    ] LOOP
        IF (SELECT prosecdef FROM pg_proc WHERE oid = f::regprocedure)
           OR NOT (SELECT proconfig @> ARRAY['search_path=public, pg_temp'] FROM pg_proc WHERE oid = f::regprocedure)
           OR has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
           OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
            RAISE EXCEPTION 'PASSAGE_GROUPS_190_PROOF: % has the wrong security settings', f;
        END IF;
    END LOOP;
    -- the tables: RLS on, no policy, nothing for anon / authenticated
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.passages'::regclass)
       OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.passage_versions'::regclass)
       OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('passages', 'passage_versions'))
       OR has_table_privilege('anon', 'public.passages', 'SELECT') OR has_table_privilege('authenticated', 'public.passages', 'SELECT')
       OR has_table_privilege('anon', 'public.passage_versions', 'SELECT') OR has_table_privilege('authenticated', 'public.passage_versions', 'SELECT')
       OR has_table_privilege('anon', 'public.passages', 'INSERT') OR has_table_privilege('authenticated', 'public.passage_versions', 'INSERT') THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_PROOF: a passage table is readable or writable by a client';
    END IF;
    -- the servable check kept its settings (invoker, search_path '') and knows the passage link
    IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.fn_qf_version_is_servable(uuid)'::regprocedure)
       OR position('v.passage_version_id IS NOT NULL' IN pg_get_functiondef('public.fn_qf_version_is_servable(uuid)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_PROOF: fn_qf_version_is_servable is not the 190 definition';
    END IF;
    -- no existing row became part of a set
    IF EXISTS (SELECT 1 FROM public.question_versions WHERE passage_version_id IS NOT NULL) THEN
        RAISE EXCEPTION 'PASSAGE_GROUPS_190_PROOF: an existing question version was linked to a passage';
    END IF;
END
$proof$;
