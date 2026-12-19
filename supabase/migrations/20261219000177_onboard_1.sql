-- =====================================================================================================================
-- 177 ONBOARD-1 Phase A (decisions #119 / #120 as amended by the owner 19 Dec 2026: D1–D10, Q1–Q4; mockup approved #127)
--   1. username format: a–z 0–9 "_" only (the "." of 134 is gone — preflight: no stored name has one); starts with a
--      letter; no "__"; not ending with "_". Unique case-insensitively (134's index stays).
--   2. ONE rule function, fn_username_rule_check(text) → 'OK' | 'INVALID_FORMAT' | 'NOT_ALLOWED' (INVOKER, STABLE,
--      search_path ''; service_role + the definer functions only) — lib/profile/username.ts is the identical TS copy
--      (gate ONBOARD-1 compares the lists and runs the same cases):
--        RESERVED exact (also with "_" removed) · phone-like (a run of 6+ digits, or 8+ digits) · e-mail / link-like ·
--        IMPERSONATION (D5): 5+ letters anywhere, shorter only at the start followed by "_", a digit or the end (Q1);
--        look-alikes 0→o 1→i 3→e 4→a 5→s 7→t count · ALLOW words are taken out before the "anywhere" checks (Q2) ·
--        PROFANITY anywhere (folded) · PROFANITY_EXACT only as a whole word between "_" / digits (Q3).
--      username_blocklist.kind gains IMPERSONATION, PROFANITY_EXACT, ALLOW. The 12 D5 words already RESERVED move to
--      IMPERSONATION; "porn", "randi", "shit" move to PROFANITY_EXACT (they sit inside common names: Pornima, Randive,
--      Ishita, Harshit, Kshitij); the starter EN / HI / Hinglish list (D6) is added.
--   3. automatic usernames (D3): a random Courage animal + "_" + 4 digits (5 after 10 collisions), checked against the
--      rules, unique and outside the 30-day hold — fn_username_auto_pick() (INVOKER), used by the 134 trigger (replaced in
--      place, still SECURITY DEFINER) and by the force rename. Existing names (aspirant_NNNNNN) are NOT changed.
--   4. fn_set_username (replaced in place, same signature, class A): the rule function; first change free, then once
--      every 30 days; a released name is held for 30 days (D4, was 90); a forced rename lets the student pick at once.
--   5. username_history: kind FORCED + reason + actor_id. user_profiles.username_must_change.
--      username_reports (RLS on, no client grant) + fn_username_report / fn_username_report_close /
--      fn_admin_force_rename — INVOKER, EXECUTE service_role only (the server calls them after its own session / staff
--      check; UI = Phase C). Every report and force rename is logged.
--   6. onboarding (#119): user_profiles.qualification ('10th' | '12th' | 'graduate') + home_state (36 state / UT codes),
--      user_onboarding.exam_slugs (the ordered picks, ≤ 3, live or coming soon; [1] = the main exam).
--      fn_save_onboarding is DROPPED and re-created with the new signature (still SECURITY DEFINER, class A,
--      authenticated only): language 'en' | 'hi' REQUIRED (D1: Hinglish is no longer offered; old values are read
--      safely), no 'skip' (D2), exam picks optional ("Decide later", Q4), the attempt band / exam date / minutes are no
--      longer written (D10; Phase B asks the rest at the right moment). fn_get_my_onboarding (INVOKER) returns the new
--      fields too.
-- SECURITY DEFINER count unchanged (fn_save_onboarding re-created under a new signature: scripts/secdef/allowlist.json).
-- Rollback: docs/database/rollback/177_rollback.sql. No BEGIN / COMMIT (the runner owns the transaction).
-- Apply ONLY per docs/database/MIGRATION_RUNBOOK.md, after the LOCAL_PG_TEST cycle and the owner's "go DB".
-- =====================================================================================================================
DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261218000176_cycle_dates_tentative.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'ONBOARD_1_PREFLIGHT: 176 is not applied';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261102000134_username_1.sql' AND status = 'APPLIED')
       OR NOT EXISTS (SELECT 1 FROM public.schema_migration_ledger WHERE filename = '20261025000091_f0_onboarding.sql' AND status = 'APPLIED') THEN
        RAISE EXCEPTION 'ONBOARD_1_PREFLIGHT: 091 / 134 are not applied';
    END IF;
    IF to_regclass('public.username_reports') IS NOT NULL
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_profiles' AND column_name = 'username_must_change') THEN
        RAISE EXCEPTION 'ONBOARD_1_PREFLIGHT: 177 objects already exist';
    END IF;
    IF EXISTS (SELECT 1 FROM public.user_profiles WHERE username LIKE '%.%') THEN
        RAISE EXCEPTION 'ONBOARD_1_PREFLIGHT: a stored username contains "."';
    END IF;
    IF EXISTS (SELECT 1 FROM public.username_blocklist WHERE kind NOT IN ('RESERVED', 'PROFANITY')) THEN
        RAISE EXCEPTION 'ONBOARD_1_PREFLIGHT: unexpected blocklist kind';
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. format
ALTER TABLE public.user_profiles DROP CONSTRAINT chk_user_profiles_username_format;
ALTER TABLE public.user_profiles ADD CONSTRAINT chk_user_profiles_username_format CHECK (
    username IS NULL OR (username ~ '^[a-z][a-z0-9_]{2,19}$' AND position('__' in username) = 0 AND right(username, 1) <> '_'));

-- ------------------------------------------------------------------ 2. blocklist kinds + lists (lib/profile/username.ts)
DO $kind$
DECLARE
    c text;
BEGIN
    FOR c IN
        SELECT conname FROM pg_constraint
         WHERE conrelid = 'public.username_blocklist'::regclass AND contype = 'c'
           AND pg_get_constraintdef(oid) ILIKE '%kind%'
    LOOP
        EXECUTE format('ALTER TABLE public.username_blocklist DROP CONSTRAINT %I', c);
    END LOOP;
END
$kind$;
ALTER TABLE public.username_blocklist ADD CONSTRAINT username_blocklist_kind_check
    CHECK (kind IN ('RESERVED', 'IMPERSONATION', 'PROFANITY', 'PROFANITY_EXACT', 'ALLOW'));

-- D5: the 12 words already reserved become impersonation words (contains / start rule) …
UPDATE public.username_blocklist SET kind = 'IMPERSONATION'
 WHERE kind = 'RESERVED' AND term IN ('admin', 'courage', 'couragelibrary', 'ibps', 'moderator', 'official', 'police', 'rrb', 'ssc', 'staff', 'support', 'upsc');
-- … and the rest of the D5 list is added
INSERT INTO public.username_blocklist (term, kind) VALUES
    ('airforce', 'IMPERSONATION'),
    ('army', 'IMPERSONATION'),
    ('bsf', 'IMPERSONATION'),
    ('cisf', 'IMPERSONATION'),
    ('crpf', 'IMPERSONATION'),
    ('govt', 'IMPERSONATION'),
    ('itbp', 'IMPERSONATION'),
    ('navy', 'IMPERSONATION'),
    ('nta', 'IMPERSONATION'),
    ('railway', 'IMPERSONATION'),
    ('rbi', 'IMPERSONATION'),
    ('sarkari', 'IMPERSONATION'),
    ('sbi', 'IMPERSONATION'),
    ('veer', 'IMPERSONATION')
ON CONFLICT (term) DO UPDATE SET kind = EXCLUDED.kind;

-- whole-word only: short words that sit inside real names and words
UPDATE public.username_blocklist SET kind = 'PROFANITY_EXACT' WHERE kind = 'PROFANITY' AND term IN ('porn', 'randi', 'shit');
INSERT INTO public.username_blocklist (term, kind) VALUES
    ('anal', 'PROFANITY_EXACT'),
    ('ass', 'PROFANITY_EXACT'),
    ('bc', 'PROFANITY_EXACT'),
    ('bkc', 'PROFANITY_EXACT'),
    ('bkl', 'PROFANITY_EXACT'),
    ('bsdk', 'PROFANITY_EXACT'),
    ('butt', 'PROFANITY_EXACT'),
    ('chut', 'PROFANITY_EXACT'),
    ('cock', 'PROFANITY_EXACT'),
    ('cum', 'PROFANITY_EXACT'),
    ('fag', 'PROFANITY_EXACT'),
    ('lodu', 'PROFANITY_EXACT'),
    ('mc', 'PROFANITY_EXACT'),
    ('mkc', 'PROFANITY_EXACT'),
    ('rape', 'PROFANITY_EXACT'),
    ('sex', 'PROFANITY_EXACT'),
    ('tits', 'PROFANITY_EXACT')
ON CONFLICT (term) DO UPDATE SET kind = EXCLUDED.kind;

-- D6 starter list (anywhere, look-alikes folded); owner / staff maintain it later (Phase C admin screen)
INSERT INTO public.username_blocklist (term, kind) VALUES
    ('benchod', 'PROFANITY'),
    ('bhadva', 'PROFANITY'),
    ('bhadwa', 'PROFANITY'),
    ('bhenchod', 'PROFANITY'),
    ('bhosadi', 'PROFANITY'),
    ('bhosda', 'PROFANITY'),
    ('boobs', 'PROFANITY'),
    ('bullshit', 'PROFANITY'),
    ('chootiya', 'PROFANITY'),
    ('chutia', 'PROFANITY'),
    ('faggot', 'PROFANITY'),
    ('gaandu', 'PROFANITY'),
    ('haramjada', 'PROFANITY'),
    ('haramkhor', 'PROFANITY'),
    ('haramzada', 'PROFANITY'),
    ('jhaant', 'PROFANITY'),
    ('jhatu', 'PROFANITY'),
    ('lauda', 'PROFANITY'),
    ('lavda', 'PROFANITY'),
    ('lawda', 'PROFANITY'),
    ('maderchod', 'PROFANITY'),
    ('nigga', 'PROFANITY'),
    ('nigger', 'PROFANITY'),
    ('penis', 'PROFANITY'),
    ('pornhub', 'PROFANITY'),
    ('porno', 'PROFANITY'),
    ('rapist', 'PROFANITY'),
    ('retard', 'PROFANITY'),
    ('sexy', 'PROFANITY'),
    ('shithead', 'PROFANITY'),
    ('vagina', 'PROFANITY'),
    ('xxx', 'PROFANITY')
ON CONFLICT (term) DO UPDATE SET kind = EXCLUDED.kind;

-- Q2: allow-list (taken out of the name before the "anywhere" checks)
INSERT INTO public.username_blocklist (term, kind) VALUES
    ('badminton', 'ALLOW')
ON CONFLICT (term) DO UPDATE SET kind = EXCLUDED.kind;

CREATE FUNCTION public.fn_username_rule_check(p_name text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v         text := lower(btrim(coalesce(p_name, '')));
    v_plain   text;
    v_fold    text;
    v_plain_a text;
    v_fold_a  text;
    v_words   text[];
    v_head    text;
    v_next    text;
    r         record;
BEGIN
    IF v !~ '^[a-z][a-z0-9_]{2,19}$' OR position('__' in v) > 0 OR right(v, 1) = '_' THEN
        RETURN 'INVALID_FORMAT';
    END IF;
    v_plain := replace(v, '_', '');
    IF EXISTS (SELECT 1 FROM public.username_blocklist b WHERE b.kind = 'RESERVED' AND (b.term = v OR replace(b.term, '_', '') = v_plain)) THEN
        RETURN 'NOT_ALLOWED';
    END IF;
    IF v ~ '[0-9]{6,}' OR length(regexp_replace(v, '[^0-9]', '', 'g')) >= 8 THEN                       -- phone-like
        RETURN 'NOT_ALLOWED';
    END IF;
    IF v ~ '(gmail|yahoo|outlook|hotmail|rediffmail|icloud|protonmail|http|www)' THEN                    -- e-mail / link-like
        RETURN 'NOT_ALLOWED';
    END IF;
    v_fold := regexp_replace(translate(v, '013457', 'oieast'), '[^a-z]', '', 'g');
    v_plain_a := v_plain;
    v_fold_a := v_fold;
    FOR r IN SELECT b.term FROM public.username_blocklist b WHERE b.kind = 'ALLOW' ORDER BY length(b.term) DESC, b.term LOOP
        v_plain_a := replace(v_plain_a, r.term, '');
        v_fold_a := replace(v_fold_a, r.term, '');
    END LOOP;
    FOR r IN SELECT b.term FROM public.username_blocklist b WHERE b.kind = 'IMPERSONATION' LOOP
        IF length(r.term) >= 5 THEN
            IF position(r.term in v_plain_a) > 0 OR position(r.term in v_fold_a) > 0 THEN
                RETURN 'NOT_ALLOWED';
            END IF;
        ELSE
            v_head := translate(left(v, length(r.term)), '013457', 'oieast');
            v_next := substr(v, length(r.term) + 1, 1);
            IF v_head = r.term AND (v_next = '' OR v_next = '_' OR v_next ~ '[0-9]') THEN
                RETURN 'NOT_ALLOWED';
            END IF;
        END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.username_blocklist b WHERE b.kind = 'PROFANITY' AND position(b.term in v_fold_a) > 0) THEN
        RETURN 'NOT_ALLOWED';
    END IF;
    SELECT coalesce(array_agg(DISTINCT s.w), '{}'::text[]) INTO v_words FROM (
        SELECT regexp_replace(translate(p, '013457', 'oieast'), '[^a-z]', '', 'g') AS w FROM regexp_split_to_table(v, '_+') AS p
        UNION ALL
        SELECT q AS w FROM regexp_split_to_table(v, '[_0-9]+') AS q
    ) s WHERE s.w <> '';
    IF EXISTS (SELECT 1 FROM public.username_blocklist b WHERE b.kind = 'PROFANITY_EXACT' AND b.term = ANY (v_words)) THEN
        RETURN 'NOT_ALLOWED';
    END IF;
    RETURN 'OK';
END
$$;
REVOKE ALL ON FUNCTION public.fn_username_rule_check(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_username_rule_check(text) TO service_role;

-- ------------------------------------------------------------------ 3. history + flags + reports
DO $hk$
DECLARE
    c text;
BEGIN
    FOR c IN
        SELECT conname FROM pg_constraint
         WHERE conrelid = 'public.username_history'::regclass AND contype = 'c'
           AND pg_get_constraintdef(oid) ILIKE '%kind%'
    LOOP
        EXECUTE format('ALTER TABLE public.username_history DROP CONSTRAINT %I', c);
    END LOOP;
END
$hk$;
ALTER TABLE public.username_history ADD CONSTRAINT username_history_kind_check CHECK (kind IN ('AUTO', 'USER', 'FORCED'));
ALTER TABLE public.username_history
    ADD COLUMN reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 3 AND 300),
    ADD COLUMN actor_id uuid,
    ADD CONSTRAINT username_history_forced_logged CHECK (kind <> 'FORCED' OR (reason IS NOT NULL AND actor_id IS NOT NULL));

ALTER TABLE public.user_profiles
    ADD COLUMN username_must_change boolean NOT NULL DEFAULT false,
    ADD COLUMN qualification text CHECK (qualification IS NULL OR qualification IN ('10th', '12th', 'graduate')),
    ADD COLUMN home_state text CHECK (home_state IS NULL OR home_state IN (
        'AN', 'AP', 'AR', 'AS', 'BR', 'CG', 'CH', 'DH', 'DL', 'GA', 'GJ', 'HP', 'HR', 'JH', 'JK', 'KA', 'KL', 'LA', 'LD',
        'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'PB', 'PY', 'RJ', 'SK', 'TN', 'TR', 'TS', 'UK', 'UP', 'WB'));

ALTER TABLE public.user_onboarding
    ADD COLUMN exam_slugs text[] CHECK (exam_slugs IS NULL OR cardinality(exam_slugs) <= 3);

CREATE TABLE public.username_reports (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reported_user_id  uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    reported_username text NOT NULL,
    reporter_id       uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    reason            text NOT NULL CHECK (reason IN ('ABUSIVE', 'IMPERSONATION', 'PERSONAL_INFO', 'OTHER')),
    note              text CHECK (note IS NULL OR char_length(note) <= 300),
    status            text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACTIONED', 'DISMISSED')),
    reviewed_by       uuid,
    reviewed_at       timestamptz,
    review_note       text CHECK (review_note IS NULL OR char_length(review_note) <= 300),
    created_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT username_reports_not_self CHECK (reporter_id <> reported_user_id),
    CONSTRAINT username_reports_review_complete CHECK ((status = 'OPEN') = (reviewed_at IS NULL))
);
CREATE UNIQUE INDEX uq_username_reports_open ON public.username_reports (reporter_id, reported_user_id) WHERE status = 'OPEN';
CREATE INDEX idx_username_reports_status ON public.username_reports (status, created_at);
ALTER TABLE public.username_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.username_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.username_reports TO service_role;

-- ------------------------------------------------------------------ 4. automatic usernames (D3)
CREATE FUNCTION public.fn_username_auto_pick()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_animals constant text[] := ARRAY['lion', 'eagle', 'elephant', 'owl', 'peacock', 'horse', 'rhino', 'dolphin', 'fox', 'butterfly'];
    v_try    int := 0;
    v_digits int;
    v_name   text;
BEGIN
    LOOP
        v_try := v_try + 1;
        v_digits := CASE WHEN v_try > 10 THEN 5 ELSE 4 END;
        v_name := v_animals[1 + floor(random() * 10)::int] || '_'
                  || lpad(floor(random() * power(10, v_digits))::bigint::text, v_digits, '0');
        EXIT WHEN public.fn_username_rule_check(v_name) = 'OK'
              AND NOT EXISTS (SELECT 1 FROM public.user_profiles p WHERE lower(p.username) = v_name)
              AND NOT EXISTS (SELECT 1 FROM public.username_history h WHERE lower(h.username) = v_name
                                 AND (h.released_at IS NULL OR h.released_at > pg_catalog.now() - interval '30 days'));
        IF v_try > 60 THEN
            RAISE EXCEPTION 'USERNAME: no free automatic username' USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
    RETURN v_name;
END
$$;
REVOKE ALL ON FUNCTION public.fn_username_auto_pick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_username_auto_pick() TO service_role;

CREATE OR REPLACE FUNCTION public.fn_user_profiles_auto_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_name text;
BEGIN
    IF NEW.username IS NOT NULL THEN
        RETURN NEW;
    END IF;
    -- the app's ensureProfile runs INSERT … ON CONFLICT (id) DO NOTHING on every sign-in: when the profile already
    -- exists nothing is generated and NO history row is written
    IF EXISTS (SELECT 1 FROM public.user_profiles p WHERE p.id = NEW.id) THEN
        RETURN NEW;
    END IF;
    v_name := public.fn_username_auto_pick();
    NEW.username := v_name;
    NEW.username_changed_at := NULL; -- an automatic name never counts against the 30-day rule (the first change is free)
    INSERT INTO public.username_history (user_id, username, kind) VALUES (NEW.id, v_name, 'AUTO');
    RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.fn_user_profiles_auto_username() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ 5. setting a username (same signature, class A)
CREATE OR REPLACE FUNCTION public.fn_set_username(p_username text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid   uuid := auth.uid();
    v_name  text := lower(btrim(coalesce(p_username, '')));
    v_check text;
    v_prof  record;
BEGIN
    IF v_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_SIGNED_IN');
    END IF;
    v_check := public.fn_username_rule_check(v_name);
    IF v_check <> 'OK' THEN
        RETURN jsonb_build_object('success', false, 'code', v_check);
    END IF;

    SELECT p.username, p.username_changed_at, p.username_must_change INTO v_prof FROM public.user_profiles p WHERE p.id = v_uid FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'FAILED');
    END IF;
    IF v_prof.username = v_name THEN
        RETURN jsonb_build_object('success', true, 'code', 'UNCHANGED');
    END IF;
    -- the first change is free (changed_at NULL); then once every 30 days; after a forced rename the student picks at once
    IF NOT v_prof.username_must_change AND v_prof.username_changed_at IS NOT NULL
       AND v_prof.username_changed_at > pg_catalog.now() - interval '30 days' THEN
        RETURN jsonb_build_object('success', false, 'code', 'TOO_SOON', 'next_change_at', v_prof.username_changed_at + interval '30 days');
    END IF;
    -- the 30-day hold (D4): a name another user released less than 30 days ago is not available (same answer as taken)
    IF EXISTS (SELECT 1 FROM public.username_history h WHERE lower(h.username) = v_name AND h.user_id <> v_uid
                  AND (h.released_at IS NULL OR h.released_at > pg_catalog.now() - interval '30 days')) THEN
        RETURN jsonb_build_object('success', false, 'code', 'TAKEN');
    END IF;
    BEGIN
        UPDATE public.user_profiles
           SET username = v_name, username_changed_at = pg_catalog.now(), username_must_change = false, updated_at = pg_catalog.now()
         WHERE id = v_uid;
    EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('success', false, 'code', 'TAKEN');
    END;
    UPDATE public.username_history SET released_at = pg_catalog.now() WHERE user_id = v_uid AND released_at IS NULL;
    INSERT INTO public.username_history (user_id, username, kind) VALUES (v_uid, v_name, 'USER');
    RETURN jsonb_build_object('success', true, 'code', 'SET', 'username', v_name);
END
$$;
REVOKE ALL ON FUNCTION public.fn_set_username(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_set_username(text) TO authenticated;

-- ------------------------------------------------------------------ 6. report + force rename (service_role only)
CREATE FUNCTION public.fn_username_report(p_reporter_id uuid, p_username text, p_reason text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_name   text := lower(btrim(coalesce(p_username, '')));
    v_note   text := nullif(btrim(coalesce(p_note, '')), '');
    v_target uuid;
BEGIN
    IF left(v_name, 1) = '@' THEN
        v_name := substr(v_name, 2);
    END IF;
    IF p_reporter_id IS NULL OR v_name = '' OR p_reason IS NULL OR p_reason NOT IN ('ABUSIVE', 'IMPERSONATION', 'PERSONAL_INFO', 'OTHER') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;
    IF v_note IS NOT NULL AND char_length(v_note) > 300 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;
    SELECT p.id INTO v_target FROM public.user_profiles p WHERE lower(p.username) = v_name;
    IF v_target IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    IF v_target = p_reporter_id THEN
        RETURN jsonb_build_object('success', false, 'code', 'SELF');
    END IF;
    IF EXISTS (SELECT 1 FROM public.username_reports r WHERE r.reporter_id = p_reporter_id AND r.reported_user_id = v_target AND r.status = 'OPEN') THEN
        RETURN jsonb_build_object('success', true, 'code', 'ALREADY_REPORTED');
    END IF;
    IF (SELECT count(*) FROM public.username_reports r WHERE r.reporter_id = p_reporter_id AND r.created_at > pg_catalog.now() - interval '24 hours') >= 10 THEN
        RETURN jsonb_build_object('success', false, 'code', 'RATE_LIMITED');
    END IF;
    INSERT INTO public.username_reports (reported_user_id, reported_username, reporter_id, reason, note)
    VALUES (v_target, v_name, p_reporter_id, p_reason, v_note);
    RETURN jsonb_build_object('success', true, 'code', 'REPORTED');
END
$$;
REVOKE ALL ON FUNCTION public.fn_username_report(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_username_report(uuid, text, text, text) TO service_role;

CREATE FUNCTION public.fn_username_report_close(p_report_id bigint, p_actor_id uuid, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_note text := btrim(coalesce(p_note, ''));
BEGIN
    IF p_report_id IS NULL OR p_actor_id IS NULL OR char_length(v_note) NOT BETWEEN 3 AND 300 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;
    UPDATE public.username_reports
       SET status = 'DISMISSED', reviewed_by = p_actor_id, reviewed_at = pg_catalog.now(), review_note = v_note
     WHERE id = p_report_id AND status = 'OPEN';
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    RETURN jsonb_build_object('success', true, 'code', 'DISMISSED');
END
$$;
REVOKE ALL ON FUNCTION public.fn_username_report_close(bigint, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_username_report_close(bigint, uuid, text) TO service_role;

CREATE FUNCTION public.fn_admin_force_rename(p_user_id uuid, p_actor_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_reason text := btrim(coalesce(p_reason, ''));
    v_old    text;
    v_new    text;
BEGIN
    IF p_user_id IS NULL OR p_actor_id IS NULL OR char_length(v_reason) NOT BETWEEN 3 AND 300 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT');
    END IF;
    SELECT p.username INTO v_old FROM public.user_profiles p WHERE p.id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND');
    END IF;
    v_new := public.fn_username_auto_pick();
    -- a temporary automatic name; the student must pick a new one (free, at once — fn_set_username)
    UPDATE public.user_profiles
       SET username = v_new, username_changed_at = NULL, username_must_change = true, updated_at = pg_catalog.now()
     WHERE id = p_user_id;
    UPDATE public.username_history SET released_at = pg_catalog.now() WHERE user_id = p_user_id AND released_at IS NULL;
    INSERT INTO public.username_history (user_id, username, kind, reason, actor_id) VALUES (p_user_id, v_new, 'FORCED', v_reason, p_actor_id);
    UPDATE public.username_reports
       SET status = 'ACTIONED', reviewed_by = p_actor_id, reviewed_at = pg_catalog.now(), review_note = v_reason
     WHERE reported_user_id = p_user_id AND status = 'OPEN';
    RETURN jsonb_build_object('success', true, 'code', 'RENAMED');
END
$$;
REVOKE ALL ON FUNCTION public.fn_admin_force_rename(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_admin_force_rename(uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------------ 7. onboarding (#119)
DROP FUNCTION public.fn_save_onboarding(text, text, uuid[], date, text, integer, uuid[]);

CREATE FUNCTION public.fn_save_onboarding(
    p_language        text,
    p_exam_slugs      text[] DEFAULT NULL,
    p_remove_exam_ids uuid[] DEFAULT NULL,
    p_qualification   text   DEFAULT NULL,
    p_home_state      text   DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_slugs   text[] := '{}'::text[];
    v_slug    text;
    v_exam    uuid;
    v_cycle   uuid;
    v_rank    integer := 0;
    v_live    uuid[] := '{}'::uuid[];
    v_remove  uuid[] := '{}'::uuid[];
    v_removed uuid[] := '{}'::uuid[];
BEGIN
    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUTH_REQUIRED');
    END IF;
    -- D1: English or Hindi, required (Hinglish is no longer offered)
    IF p_language IS NULL OR p_language NOT IN ('en', 'hi') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'language');
    END IF;
    IF p_qualification IS NOT NULL AND p_qualification NOT IN ('10th', '12th', 'graduate') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'qualification');
    END IF;
    IF p_home_state IS NOT NULL AND p_home_state NOT IN (
        'AN', 'AP', 'AR', 'AS', 'BR', 'CG', 'CH', 'DH', 'DL', 'GA', 'GJ', 'HP', 'HR', 'JH', 'JK', 'KA', 'KL', 'LA', 'LD',
        'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'PB', 'PY', 'RJ', 'SK', 'TN', 'TR', 'TS', 'UK', 'UP', 'WB') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'home_state');
    END IF;

    -- the picks: distinct, first-seen order, NULLs dropped, ≤ 3, slug-shaped (live or coming soon; [1] = main)
    IF p_exam_slugs IS NOT NULL THEN
        SELECT coalesce(array_agg(d.s ORDER BY d.first_ord), '{}'::text[]) INTO v_slugs
          FROM (SELECT u.s, min(u.ord) AS first_ord
                  FROM unnest(p_exam_slugs) WITH ORDINALITY AS u(s, ord)
                 WHERE u.s IS NOT NULL
                 GROUP BY u.s) d;
        IF cardinality(v_slugs) > 3
           OR EXISTS (SELECT 1 FROM unnest(v_slugs) AS x(s) WHERE x.s !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(x.s) > 60) THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'exam_slugs');
        END IF;
    END IF;
    -- the live picks (an active exam WITH a cycle — no cycle is ever created here)
    SELECT coalesce(array_agg(e.id), '{}'::uuid[]) INTO v_live
      FROM public.exams e
     WHERE e.slug = ANY (v_slugs) AND e.is_active AND EXISTS (SELECT 1 FROM public.exam_cycles c WHERE c.exam_id = e.id);

    -- explicit unticks only (F0-a): distinct, at most 10, never also picked
    IF p_remove_exam_ids IS NOT NULL THEN
        SELECT coalesce(array_agg(DISTINCT r.id), '{}'::uuid[]) INTO v_remove
          FROM unnest(p_remove_exam_ids) AS r(id) WHERE r.id IS NOT NULL;
        IF cardinality(v_remove) > 10 OR v_remove && v_live THEN
            RETURN jsonb_build_object('success', false, 'code', 'INVALID_INPUT', 'field', 'remove_exam_ids');
        END IF;
    END IF;

    -- ---- writes (own rows only)
    UPDATE public.user_profiles
       SET language_preference = p_language,
           qualification = coalesce(p_qualification, qualification),
           home_state = coalesce(p_home_state, home_state),
           updated_at = now()
     WHERE id = v_user_id;

    -- NON-DESTRUCTIVE: only the caller's own ACTIVE goals the user explicitly unticked are deactivated; nothing else
    IF cardinality(v_remove) > 0 THEN
        WITH d AS (
            UPDATE public.user_exam_goals SET is_active = false, updated_at = now()
             WHERE user_id = v_user_id AND is_active AND exam_id = ANY (v_remove)
         RETURNING exam_id
        )
        SELECT coalesce(array_agg(DISTINCT d.exam_id), '{}'::uuid[]) INTO v_removed FROM d;
    END IF;

    -- live picks: upsert / activate in pick order (idempotent: the same input gives the same rows)
    FOREACH v_slug IN ARRAY v_slugs LOOP
        v_rank := v_rank + 1;
        SELECT e.id INTO v_exam FROM public.exams e WHERE e.slug = v_slug AND e.id = ANY (v_live);
        CONTINUE WHEN v_exam IS NULL;
        SELECT c.id INTO v_cycle FROM public.exam_cycles c
         WHERE c.exam_id = v_exam
         ORDER BY (c.status = 'active') DESC, c.cycle_year DESC, c.created_at DESC
         LIMIT 1;
        INSERT INTO public.user_exam_goals (user_id, exam_id, exam_cycle_id, priority_rank, daily_study_minutes, is_active)
        VALUES (v_user_id, v_exam, v_cycle, v_rank, 120, true)
        ON CONFLICT (user_id, exam_id, exam_cycle_id) DO UPDATE
           SET is_active = true, priority_rank = EXCLUDED.priority_rank, updated_at = now();
    END LOOP;

    INSERT INTO public.user_onboarding (user_id, exam_slugs, completed_at, updated_at)
    VALUES (v_user_id, v_slugs, now(), now())
    ON CONFLICT (user_id) DO UPDATE
       SET exam_slugs = EXCLUDED.exam_slugs, completed_at = now(), updated_at = now();

    RETURN jsonb_build_object('success', true, 'code', 'SAVED', 'removed', to_jsonb(v_removed),
                              'main_exam_slug', CASE WHEN cardinality(v_slugs) > 0 THEN v_slugs[1] END);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_save_onboarding(text, text[], uuid[], text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.fn_save_onboarding(text, text[], uuid[], text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_get_my_onboarding()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
    SELECT jsonb_build_object(
        'completed_at', o.completed_at,
        'skipped_at', o.skipped_at,
        'exam_date', o.exam_date,
        'attempt_band', o.attempt_band,
        'daily_minutes', o.daily_minutes,
        'exam_slugs', coalesce(to_jsonb(o.exam_slugs), '[]'::jsonb),
        'language', p.language_preference,
        'qualification', p.qualification,
        'home_state', p.home_state,
        'username', p.username,
        'exam_ids', (SELECT coalesce(jsonb_agg(g.exam_id ORDER BY g.priority_rank), '[]'::jsonb)
                       FROM public.user_exam_goals g
                      WHERE g.user_id = auth.uid() AND g.is_active),
        'goal_exam_slugs', (SELECT coalesce(jsonb_agg(e.slug ORDER BY g.priority_rank), '[]'::jsonb)
                       FROM public.user_exam_goals g
                       JOIN public.exams e ON e.id = g.exam_id
                      WHERE g.user_id = auth.uid() AND g.is_active)
    )
    FROM (SELECT auth.uid() AS uid) u
    LEFT JOIN public.user_onboarding o ON o.user_id = u.uid
    LEFT JOIN public.user_profiles p ON p.id = u.uid
    WHERE u.uid IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_my_onboarding() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_my_onboarding() TO authenticated;

-- ------------------------------------------------------------------ proof
DO $proof$
DECLARE
    a text;
BEGIN
    FOREACH a IN ARRAY ARRAY['lion', 'eagle', 'elephant', 'owl', 'peacock', 'horse', 'rhino', 'dolphin', 'fox', 'butterfly'] LOOP
        IF public.fn_username_rule_check(a) <> 'OK' OR public.fn_username_rule_check(a || '_4821') <> 'OK' THEN
            RAISE EXCEPTION 'ONBOARD_1_PROOF: the animal % is blocked', a;
        END IF;
    END LOOP;
    IF public.fn_username_rule_check('navya') <> 'OK' OR public.fn_username_rule_check('veerendra') <> 'OK'
       OR public.fn_username_rule_check('badminton_fan') <> 'OK' OR public.fn_username_rule_check('ishita') <> 'OK' THEN
        RAISE EXCEPTION 'ONBOARD_1_PROOF: an innocent name is blocked';
    END IF;
    IF public.fn_username_rule_check('veer_official') <> 'NOT_ALLOWED' OR public.fn_username_rule_check('upsc2027') <> 'NOT_ALLOWED'
       OR public.fn_username_rule_check('supp0rt_team') <> 'NOT_ALLOWED' OR public.fn_username_rule_check('rahul.k') <> 'INVALID_FORMAT' THEN
        RAISE EXCEPTION 'ONBOARD_1_PROOF: a blocked name passes';
    END IF;
    IF public.fn_username_auto_pick() !~ '^(lion|eagle|elephant|owl|peacock|horse|rhino|dolphin|fox|butterfly)_[0-9]{4,5}$' THEN
        RAISE EXCEPTION 'ONBOARD_1_PROOF: the automatic name has the wrong shape';
    END IF;
    IF has_table_privilege('authenticated', 'public.username_reports', 'SELECT') OR has_table_privilege('anon', 'public.username_reports', 'SELECT')
       OR has_table_privilege('authenticated', 'public.username_reports', 'INSERT') THEN
        RAISE EXCEPTION 'ONBOARD_1_PROOF: username reports are client-accessible';
    END IF;
    IF has_function_privilege('authenticated', 'public.fn_admin_force_rename(uuid, uuid, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_username_report(uuid, text, text, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_username_report_close(bigint, uuid, text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_username_rule_check(text)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.fn_username_auto_pick()', 'EXECUTE')
       OR has_function_privilege('anon', 'public.fn_save_onboarding(text, text[], uuid[], text, text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'ONBOARD_1_PROOF: a service-only function is client-executable';
    END IF;
    IF has_column_privilege('authenticated', 'public.user_profiles', 'username_must_change', 'UPDATE')
       OR has_column_privilege('authenticated', 'public.user_profiles', 'qualification', 'UPDATE')
       OR has_column_privilege('authenticated', 'public.user_profiles', 'home_state', 'UPDATE') THEN
        RAISE EXCEPTION 'ONBOARD_1_PROOF: a new profile column is client-writable';
    END IF;
END
$proof$;
