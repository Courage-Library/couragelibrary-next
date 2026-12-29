-- =====================================================================================================================
-- 195 CA-8.1 Current Affairs scheduled fetch — the run log (owner 30 Dec 2026; former CA-7.5b; CA-7.5 Step 0 §2/§3,
--   owner decisions D2–D8 of 28 Dec and the CA-8.1 brief of 30 Dec: Option A review-first, DRAFT only).
--   Two ops-log tables. They hold COUNTS and CODES only: no headline, summary, link, host, key or person.
--     ca_sync_runs   one row per run of POST /api/cron/ca-sync (start / end, trigger, status, dry run, counts,
--                    rejects per gate, one stable error code).
--                    ca_sync_runs_one_running: a partial UNIQUE index → at most ONE row with status RUNNING (the
--                    single-run lock). The route marks a RUNNING row older than 10 minutes STALE before it tries the
--                    lock, so a crashed run never blocks the next one for longer than that.
--     ca_sync_items  one row per feed item a REAL run decided (dry runs write no item row).
--                    ca_sync_items_key: UNIQUE (feed, external_key, payload_checksum) for the final outcomes
--                    DRAFT_CREATED / REJECTED / DUPLICATE → the same feed item (same content) is decided once; a
--                    re-run writes 0 rows. FAILED items have no key: a later run tries them again.
--                    external_key = sha256 of the feed's item id (the id is a headline slug, so it is never stored);
--                    payload_checksum = sha256 of the feed item as received. article_id has NO foreign key on purpose:
--                    the log never blocks a content change and a content change never edits the log.
--   Security: RLS on, NO policy, no privilege for PUBLIC / anon / authenticated. service_role (the Worker's server-only
--     client) gets SELECT / INSERT / UPDATE / DELETE only (no TRUNCATE / REFERENCES / TRIGGER). No function, so no
--     SECURITY DEFINER; no existing SECDEF function may name the new tables (proved at the end; the SECDEF count
--     itself is checked by CA75-LIVE --pre L-1).
--   Retention (owner D8): 90 days. The route deletes runs older than 90 days after each real run (items follow by
--     ON DELETE CASCADE). These are ops logs, not content.
-- Order: CI-DB-WAIT → backup (--resilient, 100%) → TLS → --pre gates (CA75-LIVE --pre, GATE-SEARCH-WIDE) → dry run →
--   owner "go DB" → apply → verify → types → then the CA-8.1 code on the owner's "release". Both switches stay OFF.
-- Rollback: docs/database/rollback/195_rollback.sql (drops both tables; roll the CA-8.1 code back first, or the route
--   answers ABORTED / CONFIG on every run while a switch is on — with both switches off nothing reads the tables).
-- No BEGIN / COMMIT (the runner owns the transaction).
-- Gates: CA75-RESILIENCE (offline), CA75-LIVE (--pre and post-apply), EXAM-INTAKE-E2-LIVE L-0a lists 195.
-- =====================================================================================================================

DO $pre$
BEGIN
    IF to_regclass('public.ca_sync_runs') IS NOT NULL OR to_regclass('public.ca_sync_items') IS NOT NULL THEN
        RAISE EXCEPTION 'CA_SYNC_195_PREFLIGHT: ca_sync_runs / ca_sync_items exist already (applied, or made by hand)';
    END IF;
    IF to_regclass('public.current_affairs_articles') IS NULL THEN
        RAISE EXCEPTION 'CA_SYNC_195_PREFLIGHT: current_affairs_articles is missing';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. ca_sync_runs
CREATE TABLE public.ca_sync_runs (
    id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    started_at           timestamptz NOT NULL DEFAULT now(),
    ended_at             timestamptz,
    trigger              text        NOT NULL CHECK (trigger IN ('schedule', 'manual', 'qa')),
    status               text        NOT NULL CHECK (status IN ('RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'ABORTED', 'SKIPPED', 'STALE')),
    dry_run              boolean     NOT NULL,
    inspected            integer     NOT NULL DEFAULT 0 CHECK (inspected BETWEEN 0 AND 1000),
    drafted              integer     NOT NULL DEFAULT 0 CHECK (drafted BETWEEN 0 AND 1000),
    recovered            integer     NOT NULL DEFAULT 0 CHECK (recovered BETWEEN 0 AND 1000),
    duplicates           integer     NOT NULL DEFAULT 0 CHECK (duplicates BETWEEN 0 AND 1000),
    rejected             integer     NOT NULL DEFAULT 0 CHECK (rejected BETWEEN 0 AND 1000),
    failed               integer     NOT NULL DEFAULT 0 CHECK (failed BETWEEN 0 AND 1000),
    retries              integer     NOT NULL DEFAULT 0 CHECK (retries BETWEEN 0 AND 1000),
    rejected_adapter     integer     NOT NULL DEFAULT 0 CHECK (rejected_adapter BETWEEN 0 AND 1000),
    rejected_gate1       integer     NOT NULL DEFAULT 0 CHECK (rejected_gate1 BETWEEN 0 AND 1000),
    rejected_gate2       integer     NOT NULL DEFAULT 0 CHECK (rejected_gate2 BETWEEN 0 AND 1000),
    rejected_gate3       integer     NOT NULL DEFAULT 0 CHECK (rejected_gate3 BETWEEN 0 AND 1000),
    rejected_gate4       integer     NOT NULL DEFAULT 0 CHECK (rejected_gate4 BETWEEN 0 AND 1000),
    gate_read_failures   integer     NOT NULL DEFAULT 0 CHECK (gate_read_failures BETWEEN 0 AND 1000),
    feed_files_read      integer     NOT NULL DEFAULT 0 CHECK (feed_files_read BETWEEN 0 AND 10),
    error_code           text        CHECK (error_code ~ '^[A-Z0-9_]{1,64}$'),
    CONSTRAINT ca_sync_runs_end_matches_status CHECK ((status = 'RUNNING') = (ended_at IS NULL)),
    CONSTRAINT ca_sync_runs_end_after_start CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX ca_sync_runs_one_running ON public.ca_sync_runs ((true)) WHERE status = 'RUNNING';
CREATE INDEX ca_sync_runs_started_at_idx ON public.ca_sync_runs (started_at DESC);
COMMENT ON TABLE public.ca_sync_runs IS 'CA-8.1 (195): one row per Current Affairs scheduled-fetch run; counts and stable codes only (no article text, host or key); at most one RUNNING row (ca_sync_runs_one_running); kept 90 days.';

-- ------------------------------------------------------------------ 2. ca_sync_items
CREATE TABLE public.ca_sync_items (
    id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id            uuid        NOT NULL REFERENCES public.ca_sync_runs (id) ON DELETE CASCADE,
    created_at        timestamptz NOT NULL DEFAULT now(),
    feed              text        NOT NULL CHECK (feed ~ '^[a-z0-9-]{1,40}$'),
    external_key      text        NOT NULL CHECK (external_key ~ '^[0-9a-f]{64}$'),
    payload_checksum  text        NOT NULL CHECK (payload_checksum ~ '^[0-9a-f]{64}$'),
    outcome           text        NOT NULL CHECK (outcome IN ('DRAFT_CREATED', 'REJECTED', 'DUPLICATE', 'FAILED')),
    recovered         boolean     NOT NULL DEFAULT false,
    gate              text        CHECK (gate IN ('ADAPTER', 'GATE_1', 'GATE_2', 'GATE_3', 'GATE_4', 'GATE_5')),
    error_code        text        CHECK (error_code ~ '^[A-Z0-9_]{1,64}$'),
    attempts          integer     NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
    article_id        uuid,
    CONSTRAINT ca_sync_items_article_only_when_drafted CHECK (article_id IS NULL OR outcome = 'DRAFT_CREATED'),
    CONSTRAINT ca_sync_items_recovered_only_when_drafted CHECK (NOT recovered OR outcome = 'DRAFT_CREATED')
);
CREATE UNIQUE INDEX ca_sync_items_key ON public.ca_sync_items (feed, external_key, payload_checksum)
    WHERE outcome IN ('DRAFT_CREATED', 'REJECTED', 'DUPLICATE');
CREATE INDEX ca_sync_items_run_id_idx ON public.ca_sync_items (run_id);
CREATE INDEX ca_sync_items_created_at_idx ON public.ca_sync_items (created_at DESC);
COMMENT ON TABLE public.ca_sync_items IS 'CA-8.1 (195): one row per feed item a real run decided; external_key = sha256 of the feed id, payload_checksum = sha256 of the item; UNIQUE (feed, external_key, payload_checksum) for DRAFT_CREATED / REJECTED / DUPLICATE (ca_sync_items_key); no article text; kept 90 days with its run.';

-- ------------------------------------------------------------------ 3. RLS on, no policy, server-only grants
ALTER TABLE public.ca_sync_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ca_sync_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ca_sync_runs FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.ca_sync_items FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ca_sync_runs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ca_sync_items TO service_role;

-- ------------------------------------------------------------------ 4. proof (any failure rolls the migration back)
DO $post$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['ca_sync_runs', 'ca_sync_items'] LOOP
        IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = ('public.' || t)::regclass) THEN
            RAISE EXCEPTION '195: RLS is off on %', t;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = ('public.' || t)::regclass) THEN
            RAISE EXCEPTION '195: % has a policy', t;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.role_table_grants g
                    WHERE g.table_schema = 'public' AND g.table_name = t AND g.grantee IN ('PUBLIC', 'anon', 'authenticated')) THEN
            RAISE EXCEPTION '195: % has a privilege for PUBLIC / anon / authenticated', t;
        END IF;
        IF (SELECT string_agg(g.privilege_type, ',' ORDER BY g.privilege_type) FROM information_schema.role_table_grants g
             WHERE g.table_schema = 'public' AND g.table_name = t AND g.grantee = 'service_role') IS DISTINCT FROM 'DELETE,INSERT,SELECT,UPDATE' THEN
            RAISE EXCEPTION '195: service_role on % is not exactly SELECT, INSERT, UPDATE, DELETE', t;
        END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_indexes WHERE schemaname = 'public' AND indexname = 'ca_sync_runs_one_running' AND indexdef LIKE 'CREATE UNIQUE INDEX%WHERE (status = ''RUNNING''::text)')
       OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_indexes WHERE schemaname = 'public' AND indexname = 'ca_sync_items_key' AND indexdef LIKE 'CREATE UNIQUE INDEX%(feed, external_key, payload_checksum)%') THEN
        RAISE EXCEPTION '195: the single-RUNNING index or the item key is missing';
    END IF;
    -- 195 creates no function: no SECURITY DEFINER function may name the new tables (the SECDEF count is checked by
    -- CA75-LIVE --pre L-1 and the SECDEF ratchet)
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace AND prosecdef AND prosrc LIKE '%ca\_sync\_%') THEN
        RAISE EXCEPTION '195: a SECURITY DEFINER function names the run-log tables';
    END IF;
END
$post$;
