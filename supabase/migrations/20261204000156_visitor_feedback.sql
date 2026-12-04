-- =====================================================================================================================
-- 156 FEEDBACK-1 (owner / architect, 2026-12-04): public.visitor_feedback — anonymous visitor feedback from the /expo
-- story page (AI NEXUS 2026). One row per submit; the ONLY writer is the server action
-- app/(site)/expo/actions.ts through the service-role client.
--   Columns: allowlisted enums (source, visitor_role, liked, would_use), rating 1–5, optional comment (trimmed 1–500),
--   ref (^[a-z0-9_-]{1,32}$), user_id (server session only; ON DELETE SET NULL), device_hash / ip_hash (sha256 hex of a
--   random httpOnly device cookie / the IP with a daily-rotating salt — the raw IP is never stored). No e-mail, no name.
--   Indexes for the server-side rate limits (device, IP) and the per-source daily cap.
--   Security: RLS ON with ZERO policies; REVOKE ALL from PUBLIC / anon / authenticated / service_role, then
--   GRANT INSERT, SELECT to service_role only (no UPDATE / DELETE / TRUNCATE for anyone but the table owner).
--   No SECURITY DEFINER function (SECDEF ratchet unchanged). No existing table, policy or grant is touched.
-- Rollback: docs/database/rollback/156_rollback.sql. Gates: FEEDBACK-1 (offline) + FEEDBACK-1-LIVE.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261204000155_test_content_public_count.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'FEEDBACK_1_PREFLIGHT: 155 is not applied';
    END IF;
    IF to_regclass('public.visitor_feedback') IS NOT NULL THEN
        RAISE EXCEPTION 'FEEDBACK_1_PREFLIGHT: public.visitor_feedback already exists';
    END IF;
END
$pre$;

CREATE TABLE public.visitor_feedback (
    id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    source       text        NOT NULL CHECK (source IN ('ainexus-2026')),
    ref          text        NULL CHECK (ref IS NULL OR ref ~ '^[a-z0-9_-]{1,32}$'),
    visitor_role text        NOT NULL CHECK (visitor_role IN ('STUDENT', 'FACULTY', 'JUDGE', 'INDUSTRY', 'ASPIRANT')),
    rating       smallint    NOT NULL CHECK (rating BETWEEN 1 AND 5),
    liked        text        NULL CHECK (liked IS NULL OR liked IN ('LEARNING_LOOP', 'EXAM_ENGINE', 'RESPONSIBLE_AI', 'GAMIFICATION', 'DESIGN')),
    would_use    text        NOT NULL CHECK (would_use IN ('YES', 'MAYBE', 'NO')),
    comment      text        NULL CHECK (comment IS NULL OR length(btrim(comment)) BETWEEN 1 AND 500),
    user_id      uuid        NULL REFERENCES auth.users (id) ON DELETE SET NULL,
    device_hash  text        NOT NULL CHECK (device_hash ~ '^[0-9a-f]{64}$'),
    ip_hash      text        NOT NULL CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX visitor_feedback_device_created_idx ON public.visitor_feedback (device_hash, created_at DESC);
CREATE INDEX visitor_feedback_ip_created_idx     ON public.visitor_feedback (ip_hash, created_at DESC);
CREATE INDEX visitor_feedback_source_created_idx ON public.visitor_feedback (source, created_at DESC);

ALTER TABLE public.visitor_feedback ENABLE ROW LEVEL SECURITY;

-- the platform's default privileges grant new public tables to the API roles: take everything back, then grant exactly
REVOKE ALL ON TABLE public.visitor_feedback FROM PUBLIC, anon, authenticated, service_role;
GRANT INSERT, SELECT ON TABLE public.visitor_feedback TO service_role;

COMMENT ON TABLE public.visitor_feedback IS
    'FEEDBACK-1 (156): anonymous /expo visitor feedback. RLS on, no policies; service_role INSERT + SELECT only. Hashes only (no raw IP, no e-mail, no name).';
