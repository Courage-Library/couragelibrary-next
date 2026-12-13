-- =====================================================================================================================
-- NNN KNOWLEDGE-APPROVE-FROM-STATE (lane ADMIN-SEC-1) — DRAFT, NOT APPLIED. The number is assigned at release.
-- At release (per owner release train): owner "go" → backup (--resilient, verified) + TLS → CI-DB-WAIT → move to
-- supabase/migrations/<ts>_<NNN>_knowledge_approve_from_state.sql → dry-run → apply (scripts/db/apply-migration.cjs) →
-- verify → ledger → ADMIN-SEC-1 live gate + changed live gates locally, one at a time.
--
-- Why: Exam Knowledge "Approve" was decided from values the browser sent (a 10-id checklist + bulkConfirmed) and moved any
-- non-published version (DRAFT, REJECTED, SUPERSEDED, an older revision, another document's version) to APPROVED; the
-- audit row was a separate, best-effort insert. Now the server decides from SAVED state, in ONE transaction:
--
--   1. public.exam_doc_review_checks — one row per (version, reviewer, point c1..c10): who checked which point and when,
--      and whether it came from "Mark all 10 as checked…" (via_bulk). RLS ENABLED with NO policies (deny by default) and NO
--      grants to anon / authenticated: only the service role (the server, after guardAdminAction) reads / writes it.
--   2. public.fn_exam_doc_review_check_set(version, actor, points[], checked, via_bulk) — saves / clears the actor's own
--      points; only while the version is IN_REVIEW and not published (row lock FOR SHARE: never during an approval).
--   3. public.fn_exam_doc_approve(version, document, actor, actor_email) — locks the version (FOR UPDATE) and approves
--      ONLY when: it belongs to that document; it is IN_REVIEW and not published; no newer version of the document exists;
--      the ACTOR saved all 10 points AFTER the version's last change (checked_at >= updated_at — a submit / edit after a
--      check voids it). Then IN_REVIEW → APPROVED (approved_by = actor) and ONE admin_audit_logs row
--      EXAM_KNOWLEDGE_APPROVE (reviewer, the 10 saved points with their times, bulkConfirmed = any point via bulk) in the
--      same transaction. Anything else raises KNOWLEDGE_APPROVE_<REASON> (P0001) and changes nothing.
--   Both functions: SECURITY INVOKER, search_path '', EXECUTE for service_role only (no SECURITY DEFINER added).
-- No existing table, function, policy or grant changes. Rollback: NNN_draft_knowledge_approve_from_state_rollback.sql.
-- =====================================================================================================================

BEGIN;

CREATE TABLE public.exam_doc_review_checks (
    version_id  uuid        NOT NULL REFERENCES public.exam_doc_versions (id) ON DELETE CASCADE,
    reviewer_id uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    point_id    text        NOT NULL CHECK (point_id IN ('c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10')),
    checked_at  timestamptz NOT NULL DEFAULT now(),
    via_bulk    boolean     NOT NULL DEFAULT false,
    PRIMARY KEY (version_id, reviewer_id, point_id)
);
COMMENT ON TABLE public.exam_doc_review_checks IS 'KNOWLEDGE-APPROVE-FROM-STATE: the saved 10-point review checklist of an exam knowledge version, per reviewer. Written only by fn_exam_doc_review_check_set (service role); read by fn_exam_doc_approve. RLS on, no policies, no client grants.';

-- deny by default: RLS on, NO policy; no client grants (Supabase default privileges grant ALL to anon / authenticated /
-- service_role on a new table — revoke them all, then grant the service role exactly what the functions need)
ALTER TABLE public.exam_doc_review_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.exam_doc_review_checks FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.exam_doc_review_checks TO service_role;

-- ---------------------------------------------------------------------------------------------------------------------
CREATE FUNCTION public.fn_exam_doc_review_check_set(
    p_version_id uuid, p_actor_id uuid, p_point_ids text[], p_checked boolean, p_via_bulk boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    v_status text;
    v_published boolean;
    v_count int;
BEGIN
    IF p_version_id IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'KNOWLEDGE_CHECK_BAD_INPUT' USING ERRCODE = 'P0001';
    END IF;
    IF p_point_ids IS NULL OR cardinality(p_point_ids) = 0
       OR EXISTS (SELECT 1 FROM unnest(p_point_ids) AS x(id)
                   WHERE x.id IS NULL OR x.id NOT IN ('c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10')) THEN
        RAISE EXCEPTION 'KNOWLEDGE_CHECK_BAD_POINT' USING ERRCODE = 'P0001';
    END IF;
    -- "Mark all 10" only as all 10 at once
    IF p_via_bulk AND (p_checked IS NOT TRUE OR (SELECT count(DISTINCT id) FROM unnest(p_point_ids) AS x(id)) <> 10) THEN
        RAISE EXCEPTION 'KNOWLEDGE_CHECK_BAD_BULK' USING ERRCODE = 'P0001';
    END IF;

    SELECT v.review_status, v.is_published INTO v_status, v_published
      FROM public.exam_doc_versions v WHERE v.id = p_version_id
       FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'KNOWLEDGE_CHECK_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v_published OR v_status <> 'IN_REVIEW' THEN
        RAISE EXCEPTION 'KNOWLEDGE_CHECK_NOT_IN_REVIEW' USING ERRCODE = 'P0001';
    END IF;

    IF p_checked THEN
        INSERT INTO public.exam_doc_review_checks (version_id, reviewer_id, point_id, checked_at, via_bulk)
        SELECT DISTINCT p_version_id, p_actor_id, x.id, now(), coalesce(p_via_bulk, false) FROM unnest(p_point_ids) AS x(id)
        ON CONFLICT (version_id, reviewer_id, point_id) DO UPDATE SET checked_at = EXCLUDED.checked_at, via_bulk = EXCLUDED.via_bulk;
    ELSE
        DELETE FROM public.exam_doc_review_checks c
         WHERE c.version_id = p_version_id AND c.reviewer_id = p_actor_id AND c.point_id = ANY (p_point_ids);
    END IF;

    SELECT count(*)::int INTO v_count FROM public.exam_doc_review_checks c
     WHERE c.version_id = p_version_id AND c.reviewer_id = p_actor_id;
    RETURN jsonb_build_object('checked', v_count);
END
$$;
COMMENT ON FUNCTION public.fn_exam_doc_review_check_set(uuid, uuid, text[], boolean, boolean) IS 'KNOWLEDGE-APPROVE-FROM-STATE: save / clear the actor''s own review points (c1..c10) of an IN_REVIEW, unpublished exam knowledge version. Service role only (the server passes the actor from the session).';
REVOKE ALL ON FUNCTION public.fn_exam_doc_review_check_set(uuid, uuid, text[], boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_exam_doc_review_check_set(uuid, uuid, text[], boolean, boolean) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------------
CREATE FUNCTION public.fn_exam_doc_approve(
    p_version_id uuid, p_document_id uuid, p_actor_id uuid, p_actor_email text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
    v public.exam_doc_versions%ROWTYPE;
    v_points jsonb;
    v_count int;
    v_bulk boolean;
BEGIN
    IF p_version_id IS NULL OR p_document_id IS NULL OR p_actor_id IS NULL THEN
        RAISE EXCEPTION 'KNOWLEDGE_APPROVE_BAD_INPUT' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v FROM public.exam_doc_versions WHERE id = p_version_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'KNOWLEDGE_APPROVE_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
    IF v.document_id <> p_document_id THEN
        RAISE EXCEPTION 'KNOWLEDGE_APPROVE_WRONG_DOCUMENT' USING ERRCODE = 'P0001';
    END IF;
    IF v.is_published OR v.review_status <> 'IN_REVIEW' THEN
        RAISE EXCEPTION 'KNOWLEDGE_APPROVE_NOT_IN_REVIEW' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM public.exam_doc_versions n WHERE n.document_id = v.document_id AND n.version_number > v.version_number) THEN
        RAISE EXCEPTION 'KNOWLEDGE_APPROVE_STALE' USING ERRCODE = 'P0001';
    END IF;

    -- the actor's OWN saved points, saved after the version's last change
    SELECT count(*)::int, coalesce(bool_or(c.via_bulk), false),
           coalesce(jsonb_agg(jsonb_build_object('point', c.point_id, 'checked_at', c.checked_at, 'via_bulk', c.via_bulk)
                              ORDER BY (substring(c.point_id FROM 2))::int), '[]'::jsonb)
      INTO v_count, v_bulk, v_points
      FROM public.exam_doc_review_checks c
     WHERE c.version_id = v.id AND c.reviewer_id = p_actor_id AND c.checked_at >= v.updated_at;
    IF v_count <> 10 THEN
        RAISE EXCEPTION 'KNOWLEDGE_APPROVE_CHECKLIST_INCOMPLETE' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.exam_doc_versions
       SET review_status = 'APPROVED', approved_by_user_id = p_actor_id, reviewed_at = now(), review_feedback = NULL, updated_at = now()
     WHERE id = v.id AND review_status = 'IN_REVIEW';

    INSERT INTO public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
    VALUES (p_actor_id, p_actor_email, 'EXAM_KNOWLEDGE_APPROVE', 'exam_doc_versions', v.id::text,
            jsonb_build_object('review_status', 'IN_REVIEW', 'document_id', v.document_id, 'version_number', v.version_number),
            jsonb_build_object('review_status', 'APPROVED', 'checklist', v_points, 'checklistComplete', true, 'bulkConfirmed', v_bulk,
                               'source', 'saved_review_checks'),
            NULL);

    RETURN jsonb_build_object('approved', true, 'version_id', v.id, 'bulkConfirmed', v_bulk);
END
$$;
COMMENT ON FUNCTION public.fn_exam_doc_approve(uuid, uuid, uuid, text) IS 'KNOWLEDGE-APPROVE-FROM-STATE: IN_REVIEW → APPROVED only from the saved checklist (the actor''s 10 points after the last change), same document, latest version, unpublished; writes EXAM_KNOWLEDGE_APPROVE in the same transaction. Service role only.';
REVOKE ALL ON FUNCTION public.fn_exam_doc_approve(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_exam_doc_approve(uuid, uuid, uuid, text) TO service_role;

COMMIT;
