#!/usr/bin/env node
/**
 * RBAC-FIX 179 GENERATOR (the 102 pattern): writes supabase/migrations/20261220000179_team_access_switch.sql and
 * docs/database/rollback/179_rollback.sql from the LIVE definitions of a LOCAL restore at migration 178
 * (scripts/db/local-pg.cjs up + apply 178). Connects to 127.0.0.1 only; reads definitions only; prints counts only.
 *
 * Every policy / function that asks `fn_jwt_is_admin_or_staff()` / `fn_jwt_is_admin()` (90 policies + 15 functions on
 * 20 Dec 2026, design §4b) gets the permission of its table family / function; the two-argument faculty helpers called
 * with auth.uid() become the one-argument *_self helpers (G6); institutes INSERT needs institutes.manage (G1). The
 * generator REFUSES to write when: a table or function is unmapped, an old check or an app_metadata read would remain,
 * a two-argument helper is still called by a policy or an INVOKER function, or the substitution is not reversible
 * (new text with the tokens put back must equal the old text exactly — the equivalence gate relies on it).
 * Usage: node scripts/db/gen-179-team-switch.cjs [--port=54329] [--check]   (--check: compare with the files on disk)
 */
'use strict';
require('./safe-net.cjs'); // SAFE-NET: masked output
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '--port=54329').slice(7));
const CHECK = process.argv.includes('--check');
const MIG = 'supabase/migrations/20261220000179_team_access_switch.sql';
const RB = 'docs/database/rollback/179_rollback.sql';
const fail = (m) => { console.log(`GEN-179: REFUSED — ${m}`); process.exit(1); };

// ------------------------------------------------------------------ the map (design §4b, owner 20 Dec 2026)
const ANY = (...k) => k;
const TABLES = {
  canonical_taxonomy_nodes: { read: ANY('questions.view', 'taxonomy.manage'), write: ANY('taxonomy.manage') },
  taxonomy_node_aliases: { read: ANY('questions.view', 'taxonomy.manage'), write: ANY('taxonomy.manage') },
  topics: { read: ANY('questions.view') },
  exam_posts: { read: ANY('exams.edit'), write: ANY('exams.edit') },
  ...Object.fromEntries(['exam_knowledge_documents', 'exam_doc_versions', 'exam_sources', 'exam_claims', 'exam_claim_sources'].map((t) => [t, { read: ANY('knowledge.edit', 'knowledge.review', 'knowledge.publish'), write: ANY('knowledge.edit') }])),
  ...Object.fromEntries(['exam_syllabus_versions', 'exam_syllabus_nodes', 'exam_syllabus_canonical_mappings'].map((t) => [t, { read: ANY('syllabus.edit', 'syllabus.intake', 'syllabus.publish'), write: ANY('syllabus.edit') }])),
  syllabus_intake_sessions: { read: ANY('syllabus.edit', 'syllabus.intake') },
  syllabus_intake_items: { read: ANY('syllabus.edit', 'syllabus.intake') },
  prompt_templates: { read: ANY('prompts.manage') },
  user_onboarding: { read: ANY('students.view_basic') },
  premium_system_configs: { read: ANY('pricing.manage') },
  admin_audit_logs: { read: 'AUDIT' },
  ...Object.fromEntries(['institutes', 'institute_batches', 'batch_memberships', 'batch_curriculum_assignments'].map((t) => [t, { read: ANY('institutes.manage'), write: ANY('institutes.manage') }])),
  descriptive_questions: { read: ANY('descriptive.manage'), write: ANY('descriptive.manage') },
  evaluation_rubrics: { read: ANY('descriptive.manage'), write: ANY('descriptive.manage') },
  user_descriptive_submissions: { read: ANY('descriptive.evaluate'), write: ANY('descriptive.evaluate') },
  submission_evaluations: { read: ANY('descriptive.evaluate'), write: ANY('descriptive.evaluate') },
  ...Object.fromEntries(['discussion_threads', 'discussion_messages', 'discussion_votes', 'discussion_moderation_flags'].map((t) => [t, { read: ANY('moderation.act'), write: ANY('moderation.act') }])),
  ...Object.fromEntries(['flashcard_decks', 'flashcards'].map((t) => [t, { read: ANY('flashcards.manage'), write: ANY('flashcards.manage') }])),
  ...Object.fromEntries(['quiz_battle_rooms', 'quiz_battle_participants', 'quiz_battle_round_answers'].map((t) => [t, { read: ANY('battles.manage'), write: ANY('battles.manage') }])),
  ...Object.fromEntries(['user_mistake_vault', 'user_mistake_occurrences', 'user_mistake_drills', 'user_deck_progress', 'user_flashcard_reviews', 'user_battle_stats', 'mistake_cognitive_types'].map((t) => [t, { read: ANY('student_progress.view'), write: ANY('student_progress.view') }])),
  ...Object.fromEntries(['search_indexes', 'search_query_logs', 'popular_search_terms'].map((t) => [t, { read: ANY('search.manage'), write: ANY('search.manage') }])),
};
const FUNCTIONS = {
  fn_syllabus__assert_role: 'SYLLABUS',
  fn_moderate_flagged_content: ANY('moderation.act'),
  fn_edit_discussion_message: ANY('moderation.act'),
  fn_mark_accepted_answer: ANY('moderation.act'),
  fn_verify_faculty_answer: ANY('community.verify_answers'),
  fn_can_evaluate_submission: ANY('descriptive.evaluate'),
  fn_evaluate_descriptive_submission: ANY('descriptive.evaluate'),
  fn_create_batch_assignment: ANY('institutes.manage'),
  fn_enroll_batch_student: ANY('institutes.manage'),
  fn_get_batch_assignment_progress: ANY('institutes.manage'),
  fn_record_mistake_occurrence: ANY('student_progress.view'),
  fn_recompute_mistake_profile: ANY('student_progress.view'),
  fn_revoke_mistakes_by_errata: ANY('student_progress.view'),
  fn_submit_flashcard_review: ANY('flashcards.manage'),
  fn_reconcile_search_indexes: ANY('search.manage'),
};
const SHIMS = ['fn_jwt_is_admin', 'fn_jwt_is_admin_or_staff'];

const perm = (k) => `(SELECT public.fn_has_permission('${k}'))`;
const anyOf = (keys) => (keys.length === 1 ? perm(keys[0]) : `(${keys.map(perm).join(' OR ')})`);
const AUDIT_READ = `(${perm('audit.view')} AND ((action_type !~~ 'TEAM\\_%'::text) OR ${perm('roles.manage')}))`;

// token ↔ replacement pairs are recorded so the rollback restores the exact old text and the gate can reverse them
const OLD_TOKEN = /(?:public\.)?fn_jwt_is_admin_or_staff\(\)|(?:public\.)?fn_jwt_is_admin\(\)/g;
// policies: helpers called with auth.uid() → the one-argument *_self versions (G6)
const HELPERS = [
  [/(?:public\.)?fn_has_batch_faculty_access\(([a-z_.]+), auth\.uid\(\)\)/g, 'public.fn_batch_faculty_access_self($1)'],
  [/(?:public\.)?fn_can_evaluate_submission\(([a-z_.]+), auth\.uid\(\)\)/g, 'public.fn_can_evaluate_submission_self($1)'],
  [/(?:public\.)?fn_is_batch_member\(([a-z_.]+), auth\.uid\(\)\)/g, 'public.fn_batch_member_self($1)'],
  [/(?:public\.)?fn_is_institute_member\(([a-z_.]+), auth\.uid\(\), (ARRAY\[[^\]]*\])\)/g, 'public.fn_institute_member_self($1, $2)'],
  [/(?:public\.)?fn_is_institute_member\(([a-z_.]+), auth\.uid\(\)\)/g, 'public.fn_institute_member_self($1)'],
];
const TWO_ARG = /\bfn_(has_batch_faculty_access|is_batch_member|is_institute_member|can_evaluate_submission)\(/;

function rewritePolicy(p) {
  const fam = TABLES[p.tablename];
  if (!fam) fail(`policy ${p.tablename}.${p.policyname}: table not mapped`);
  const sub = (expr, isWrite) => {
    if (expr == null) return null;
    let keys;
    if (fam.read === 'AUDIT') {
      if (isWrite || p.cmd !== 'SELECT') fail(`admin_audit_logs: only the read policy is mapped (${p.policyname} ${p.cmd})`);
      keys = 'AUDIT';
    } else keys = isWrite ? fam.write : fam.read;
    if (!keys) fail(`policy ${p.tablename}.${p.policyname}: no ${isWrite ? 'write' : 'read'} permission mapped`);
    let out = expr.replace(OLD_TOKEN, () => (keys === 'AUDIT' ? AUDIT_READ : anyOf(keys)));
    for (const [re, to] of HELPERS) out = out.replace(re, to);
    return out;
  };
  // SELECT → read keys; INSERT / UPDATE / DELETE / ALL → write keys (an ALL policy is the write path; reads have their own)
  const isWrite = p.cmd !== 'SELECT';
  return { qual: sub(p.qual, isWrite), with_check: sub(p.with_check, isWrite) };
}

function rewriteFunction(name, def) {
  const keys = FUNCTIONS[name];
  if (!keys) fail(`function ${name}: not mapped`);
  let out = def;
  if (keys === 'SYLLABUS') {
    out = out.replace(/public\.fn_jwt_is_admin\(\)/g, "public.fn_has_permission('syllabus.publish')").replace(/public\.fn_jwt_is_admin_or_staff\(\)/g, "public.fn_has_permission('syllabus.edit')");
    out = out.replace("'SYLLABUS_FORBIDDEN: admin role required'", "'SYLLABUS_FORBIDDEN: syllabus.publish required'").replace("'SYLLABUS_FORBIDDEN: admin or staff role required'", "'SYLLABUS_FORBIDDEN: syllabus.edit required'");
  } else {
    const call = keys.length === 1 ? `public.fn_has_permission('${keys[0]}')` : `(${keys.map((k) => `public.fn_has_permission('${k}')`).join(' OR ')})`;
    out = out.replace(/(?:public\.)?fn_jwt_is_admin_or_staff\(\)/g, call);
  }
  if (name === 'fn_verify_faculty_answer') out = out.replace(/\(public\.fn_has_permission\('community\.verify_answers'\) OR COALESCE\(auth\.jwt\(\)->'app_metadata'->>'role', ''\) = 'faculty'\)/, "public.fn_has_permission('community.verify_answers')");
  if (name === 'fn_record_mistake_occurrence') out = out.replace('-- Caller must be the target user, an admin/staff (app_metadata), or the service role (no JWT user).', '-- Caller must be the target user, a team member with student_progress.view, or the service role (no JWT user).');
  return out;
}

(async () => {
  const c = new Client({ host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' });
  await c.connect();
  const q = async (s, a) => (await c.query(s, a)).rows;
  const ledger = await q(`SELECT count(*)::int n FROM public.schema_migration_ledger WHERE status = 'APPLIED' AND filename LIKE '%000178_team_access_model%'`).catch(() => [{ n: 0 }]);
  if (!ledger[0].n) fail('the local database is not at migration 178');
  const policies = await q(`SELECT schemaname, tablename, policyname, cmd, permissive, roles::text[] AS roles, qual, with_check FROM pg_policies
                             WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ '(fn_jwt_is_|app_metadata)' ORDER BY tablename, policyname`);
  // (public only: the "retired" schema of GAP2-4c keeps its own policies on the fn_jwt_is_admin_or_staff shim, which this
  // migration narrows to fn_is_team(); found by the production --pre run, 2026-12-20 — a local restore has no such schema)
  const fns = await q(`SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_functiondef(p.oid) AS def, n.nspname
                         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                        WHERE p.prokind = 'f' AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND pg_get_functiondef(p.oid) ~ '(fn_jwt_is_|app_metadata)'
                        ORDER BY p.proname`);
  const otherSchemaPol = policies.filter((p) => p.schemaname !== 'public');
  const otherSchemaFn = fns.filter((f) => f.nspname !== 'public');
  if (otherSchemaPol.length || otherSchemaFn.length) fail(`outside public: ${otherSchemaPol.length} policies, ${otherSchemaFn.length} functions`);
  const mapped = fns.filter((f) => !SHIMS.includes(f.proname));
  if (policies.length !== 90 || mapped.length !== 15) fail(`expected 90 policies + 15 functions (design §4b), found ${policies.length} + ${mapped.length}`);
  for (const f of mapped) if (fns.filter((g) => g.proname === f.proname).length !== 1) fail(`${f.proname}: overloaded`);

  // ---- every policy (all of them, not only the 90) and every INVOKER function: no two-argument helper left
  const allPol = await q(`SELECT tablename, policyname, cmd, qual, with_check FROM pg_policies`);
  const out = { pol: [], fn: [] };
  for (const p of policies) {
    const n = rewritePolicy(p);
    for (const [k, v] of Object.entries(n)) {
      if (v == null) continue;
      if (/fn_jwt_is_|app_metadata/.test(v)) fail(`${p.tablename}.${p.policyname} ${k}: an old check remains`);
      if (TWO_ARG.test(v)) fail(`${p.tablename}.${p.policyname} ${k}: a two-argument helper remains`);
    }
    out.pol.push({ p, n });
  }
  // policies outside the 90 that call a two-argument helper with auth.uid(): the helper rewrite only (G6), no permission
  out.helperOnly = [];
  for (const p of allPol) {
    if (policies.some((x) => x.tablename === p.tablename && x.policyname === p.policyname)) continue;
    if (!TWO_ARG.test((p.qual || '') + (p.with_check || ''))) continue;
    const h = (e) => { if (e == null) return null; let o = e; for (const [re, to] of HELPERS) o = o.replace(re, to); return o; };
    const n = { qual: h(p.qual), with_check: h(p.with_check) };
    if (TWO_ARG.test((n.qual || '') + (n.with_check || ''))) fail(`${p.tablename}.${p.policyname}: a two-argument helper call that is not on auth.uid()`);
    out.helperOnly.push({ p, n });
  }
  if (out.helperOnly.length !== 2) fail(`expected 2 helper-only policies, found ${out.helperOnly.length}`);
  const invokers = await q(`SELECT p.proname, pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                             WHERE n.nspname = 'public' AND p.prokind = 'f' AND NOT p.prosecdef`);
  for (const f of invokers) if (TWO_ARG.test(f.def.replace(/^CREATE OR REPLACE FUNCTION public\.\w+/, ''))) fail(`INVOKER function ${f.proname} calls a two-argument helper`);
  for (const f of mapped) {
    const n = rewriteFunction(f.proname, f.def);
    if (/fn_jwt_is_|app_metadata/.test(n)) fail(`${f.proname}: an old check remains`);
    out.fn.push({ f, n });
  }
  const shimDefs = fns.filter((f) => SHIMS.includes(f.proname));
  if (shimDefs.length !== 2) fail('the two fn_jwt_is_* helpers were not found');
  const helperAcl = await q(`SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.proacl::text AS acl FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                              WHERE n.nspname = 'public' AND p.proname IN ('fn_has_batch_faculty_access','fn_is_batch_member','fn_is_institute_member','fn_can_evaluate_submission') ORDER BY 1`);
  if (helperAcl.length !== 4) fail(`two-argument helpers: ${helperAcl.length} (4)`);
  const g1 = policies.find((p) => p.tablename === 'institutes' && p.policyname === 'p_institutes_manage_owner');
  if (!g1 || g1.cmd !== 'ALL') fail('G1: p_institutes_manage_owner (ALL) not found');
  await c.end();

  // ---- the migration
  const L = [];
  const sqlLit = (s) => `'${s.replace(/'/g, "''")}'`;
  L.push(`-- =====================================================================================================================
-- 179 TEAM-ACCESS-SWITCH (RBAC-FIX; owner GO 20 Dec 2026; design docs/auth/RBAC_FIX_DESIGN.md §4b / §7)
-- Rollback: docs/database/rollback/179_rollback.sql (run it BEFORE the R-A app revert, then 178's rollback).
-- No BEGIN / COMMIT here: scripts/db/apply-migration.cjs runs the file and its ledger row in ONE transaction.
-- GENERATED by scripts/db/gen-179-team-switch.cjs from the live definitions (a local restore at 178); do not hand-edit.
--
-- The database now asks the team tables (178) instead of the app_metadata role:
--   90 RLS policies (ALTER POLICY, same name / command / roles): fn_jwt_is_admin_or_staff() / fn_jwt_is_admin()
--      → (SELECT public.fn_has_permission('<key>')) by table family (reads may accept any of the family's keys);
--      admin_audit_logs: audit.view, and TEAM_* rows also need roles.manage (owner)
--   15 functions (CREATE OR REPLACE, same signature, SECURITY, search_path and grants) → fn_has_permission('<key>');
--      fn_syllabus__assert_role: admin-only → syllabus.publish, else syllabus.edit; fn_verify_faculty_answer: the inline
--      app_metadata 'faculty' check goes (community.verify_answers)
--   G6: policies (the 90 + 2 descriptive policies) call the new one-argument *_self helpers (identity = auth.uid() only); the four two-argument helpers
--      lose client EXECUTE (the service role and SECURITY DEFINER callers keep them)
--   G1: institutes INSERT needs institutes.manage (was: any signed-in user naming themself as owner — latent, no grant)
--   fn_is_team() (new): the Owner or a member of a live role, MFA rule included
--   fn_jwt_is_admin_or_staff() → fn_is_team(), fn_jwt_is_admin() → fn_is_owner(): shims, nothing references them (180 drops)
--   catalog: + exams.branding, system.branding (Admin preset); Staff preset + tickets.reply (R-A, owner 20 Dec 2026)
-- Behaviour (equivalence gate RBAC-SWITCH-LIVE): the Staff and Admin presets keep every decision EXCEPT design §2/§4b:
--   Staff: taxonomy writes, institutes / batches, audit-log reads; both presets: premium_system_configs reads (owner-only).
-- =====================================================================================================================

-- ------------------------------------------------------------------ 0. preflight (fails closed)
DO $pre$
DECLARE n_pol int; n_fn int;
BEGIN
    IF to_regclass('public.permission_catalog') IS NULL OR (SELECT count(*) FROM public.permission_catalog) <> 61 THEN
        RAISE EXCEPTION 'RBAC_179_PREFLIGHT: migration 178 (61 catalog keys) is required';
    END IF;
    SELECT count(*) INTO n_pol FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ '(fn_jwt_is_|app_metadata)';
    SELECT count(*) INTO n_fn FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f' AND pg_get_functiondef(p.oid) ~ '(fn_jwt_is_|app_metadata)';
    IF n_pol <> 90 OR n_fn <> 17 THEN
        RAISE EXCEPTION 'RBAC_179_PREFLIGHT: expected 90 policies + 17 functions on the old checks, found % + %', n_pol, n_fn;
    END IF;
END
$pre$;

-- ------------------------------------------------------------------ 1. catalog + presets
INSERT INTO public.permission_catalog (key, area, label, owner_only) VALUES
    ('exams.branding', 'exams', 'Change exam and body logos and category icons', false),
    ('system.branding', 'system', 'Change brand assets and gallery photos', false);
INSERT INTO public.team_role_permissions (role_id, permission_key)
SELECT r.id, k FROM public.team_roles r CROSS JOIN unnest(ARRAY['exams.branding', 'system.branding']) k WHERE r.key = 'admin' AND r.builtin
ON CONFLICT DO NOTHING;
INSERT INTO public.team_role_permissions (role_id, permission_key)
SELECT r.id, 'tickets.reply' FROM public.team_roles r WHERE r.key = 'staff' AND r.builtin
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------------ 2. new checks (SECURITY DEFINER, identity = auth.uid() only)
CREATE FUNCTION public.fn_is_team()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT auth.uid() IS NOT NULL AND public.fn_team__mfa_ok() AND (
           EXISTS (SELECT 1 FROM public.team_owner o WHERE o.user_id = auth.uid())
        OR EXISTS (SELECT 1 FROM public.team_members m JOIN public.team_roles r ON r.id = m.role_id AND r.archived_at IS NULL
                    WHERE m.user_id = auth.uid()));
$$;
-- G6: the caller's own faculty / membership answers (faculty checks keep the MFA rule of the team checks)
CREATE FUNCTION public.fn_batch_faculty_access_self(p_batch_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT auth.uid() IS NOT NULL AND public.fn_team__mfa_ok() AND public.fn_has_batch_faculty_access(p_batch_id, auth.uid());
$$;
CREATE FUNCTION public.fn_can_evaluate_submission_self(p_submission_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT auth.uid() IS NOT NULL AND public.fn_team__mfa_ok() AND public.fn_can_evaluate_submission(p_submission_id, auth.uid());
$$;
CREATE FUNCTION public.fn_batch_member_self(p_batch_id uuid, p_roles text[] DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT auth.uid() IS NOT NULL AND public.fn_is_batch_member(p_batch_id, auth.uid(), p_roles);
$$;
CREATE FUNCTION public.fn_institute_member_self(p_institute_id uuid, p_roles text[] DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT auth.uid() IS NOT NULL AND public.fn_is_institute_member(p_institute_id, auth.uid(), p_roles);
$$;
REVOKE ALL ON FUNCTION public.fn_is_team(), public.fn_batch_faculty_access_self(uuid), public.fn_can_evaluate_submission_self(uuid),
    public.fn_batch_member_self(uuid, text[]), public.fn_institute_member_self(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_is_team(), public.fn_batch_faculty_access_self(uuid), public.fn_can_evaluate_submission_self(uuid),
    public.fn_batch_member_self(uuid, text[]), public.fn_institute_member_self(uuid, text[]) TO authenticated, service_role;
-- 4 of the policies below apply TO public (anonymous readers of threads, flashcards, decks, battle rooms): their
-- permission check must answer anon too (false: no auth.uid()), not raise "permission denied for function"
GRANT EXECUTE ON FUNCTION public.fn_has_permission(text) TO anon;
`);
  L.push('-- ------------------------------------------------------------------ 3. the 90 policies (ALTER POLICY, same name / command / roles)');
  for (const { p, n } of out.pol) {
    if (p === g1) continue;
    const parts = [`ALTER POLICY ${JSON.stringify(p.policyname)} ON public.${JSON.stringify(p.tablename)}`];
    if (n.qual != null) parts.push(`    USING (${n.qual})`);
    if (n.with_check != null) parts.push(`    WITH CHECK (${n.with_check})`);
    L.push(parts.join('\n') + ';\n');
  }
  const g1n = out.pol.find((x) => x.p === g1).n;
  const roles = g1.roles.join(', ');
  L.push(`-- G1: the owner's ALL policy becomes UPDATE + DELETE; INSERT needs institutes.manage (or the service role)
DROP POLICY "p_institutes_manage_owner" ON public."institutes";
CREATE POLICY "p_institutes_update_owner" ON public."institutes" AS PERMISSIVE FOR UPDATE TO ${roles}
    USING (${g1n.qual})
    WITH CHECK (${g1n.with_check});
CREATE POLICY "p_institutes_delete_owner" ON public."institutes" AS PERMISSIVE FOR DELETE TO ${roles}
    USING (${g1n.qual});
CREATE POLICY "p_institutes_insert_manage" ON public."institutes" AS PERMISSIVE FOR INSERT TO ${roles}
    WITH CHECK (((COALESCE((auth.jwt() ->> 'role'::text), ''::text) = 'service_role'::text) OR ${perm('institutes.manage')}));
`);
  L.push('-- G6: two policies outside the 90 call the faculty helpers on auth.uid() — the one-argument versions, nothing else');
  for (const { p, n } of out.helperOnly) {
    const parts = [`ALTER POLICY ${JSON.stringify(p.policyname)} ON public.${JSON.stringify(p.tablename)}`];
    if (n.qual != null) parts.push(`    USING (${n.qual})`);
    if (n.with_check != null) parts.push(`    WITH CHECK (${n.with_check})`);
    L.push(parts.join('\n') + ';\n');
  }
  L.push('-- ------------------------------------------------------------------ 4. the 15 functions (CREATE OR REPLACE, same signature / SECURITY / search_path; grants kept)');
  for (const { n } of out.fn) L.push(n.trimEnd() + ';\n');
  L.push(`-- ------------------------------------------------------------------ 5. shims (nothing references them any more; 180 drops them)
CREATE OR REPLACE FUNCTION public.fn_jwt_is_admin_or_staff()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    SELECT public.fn_is_team();
$function$;
CREATE OR REPLACE FUNCTION public.fn_jwt_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
    SELECT public.fn_is_owner();
$function$;

-- ------------------------------------------------------------------ 6. G6: the two-argument helpers lose client EXECUTE
REVOKE EXECUTE ON FUNCTION public.fn_has_batch_faculty_access(uuid, uuid), public.fn_can_evaluate_submission(uuid, uuid),
    public.fn_is_batch_member(uuid, uuid, text[]), public.fn_is_institute_member(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------ 7. postflight (fails closed)
DO $post$
DECLARE n_pol int; n_fn int; n_two int;
BEGIN
    SELECT count(*) INTO n_pol FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ '(fn_jwt_is_|app_metadata)';
    SELECT count(*) INTO n_fn FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.proname NOT IN ('fn_jwt_is_admin', 'fn_jwt_is_admin_or_staff')
       AND pg_get_functiondef(p.oid) ~ '(fn_jwt_is_|app_metadata)';
    SELECT count(*) INTO n_two FROM pg_policies
     WHERE coalesce(qual, '') || coalesce(with_check, '') ~ 'fn_(has_batch_faculty_access|is_batch_member|is_institute_member|can_evaluate_submission)\\(';
    IF n_pol <> 0 OR n_fn <> 0 OR n_two <> 0 THEN
        RAISE EXCEPTION 'RBAC_179_POSTFLIGHT: % policies / % functions on the old checks, % policies on two-argument helpers', n_pol, n_fn, n_two;
    END IF;
    IF (SELECT count(*) FROM public.permission_catalog) <> 63 OR (SELECT count(*) FROM public.permission_catalog WHERE owner_only) <> 11 THEN
        RAISE EXCEPTION 'RBAC_179_POSTFLIGHT: the catalog must hold 63 keys, 11 owner-only';
    END IF;
    IF NOT has_function_privilege('anon', 'public.fn_has_permission(text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'RBAC_179_POSTFLIGHT: anon must be able to evaluate fn_has_permission (policies TO public)';
    END IF;
    IF has_function_privilege('authenticated', 'public.fn_has_batch_faculty_access(uuid, uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'RBAC_179_POSTFLIGHT: a two-argument helper is still executable by authenticated';
    END IF;
END
$post$;
`);
  const mig = L.join('\n');

  // ---- the rollback (the exact old text)
  const R = [];
  R.push(`-- =====================================================================================================================
-- 179 ROLLBACK — TEAM-ACCESS-SWITCH. GENERATED by scripts/db/gen-179-team-switch.cjs (the exact definitions before 179).
-- Chain: this file FIRST, then the R-A app revert, then 178's rollback (178 drops the team tables).
-- Run with scripts/db/local-pg.cjs rollback (local) or the runbook's rollback path (one transaction).
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
`);
  R.push(`-- 1. G6 grants back (as before 179: authenticated + service_role)
GRANT EXECUTE ON FUNCTION public.fn_has_batch_faculty_access(uuid, uuid), public.fn_can_evaluate_submission(uuid, uuid),
    public.fn_is_batch_member(uuid, uuid, text[]), public.fn_is_institute_member(uuid, uuid, text[]) TO authenticated;
`);
  R.push('-- 2. the old function bodies (the two helpers first)');
  for (const f of shimDefs) R.push(f.def.trimEnd() + ';\n');
  for (const { f } of out.fn) R.push(f.def.trimEnd() + ';\n');
  R.push('-- 3. the old policies');
  for (const { p } of out.pol) {
    if (p === g1) continue;
    const parts = [`ALTER POLICY ${JSON.stringify(p.policyname)} ON public.${JSON.stringify(p.tablename)}`];
    if (p.qual != null) parts.push(`    USING (${p.qual})`);
    if (p.with_check != null) parts.push(`    WITH CHECK (${p.with_check})`);
    R.push(parts.join('\n') + ';\n');
  }
  for (const { p } of out.helperOnly) {
    const parts = [`ALTER POLICY ${JSON.stringify(p.policyname)} ON public.${JSON.stringify(p.tablename)}`];
    if (p.qual != null) parts.push(`    USING (${p.qual})`);
    if (p.with_check != null) parts.push(`    WITH CHECK (${p.with_check})`);
    R.push(parts.join('\n') + ';\n');
  }
  R.push(`DROP POLICY "p_institutes_update_owner" ON public."institutes";
DROP POLICY "p_institutes_delete_owner" ON public."institutes";
DROP POLICY "p_institutes_insert_manage" ON public."institutes";
CREATE POLICY "p_institutes_manage_owner" ON public."institutes" AS PERMISSIVE FOR ALL TO ${roles}
    USING (${g1.qual})
    WITH CHECK (${g1.with_check});

-- 4. the new functions (and the anon grant on fn_has_permission: 178 granted authenticated only)
REVOKE EXECUTE ON FUNCTION public.fn_has_permission(text) FROM anon;
DROP FUNCTION public.fn_batch_faculty_access_self(uuid);
DROP FUNCTION public.fn_can_evaluate_submission_self(uuid);
DROP FUNCTION public.fn_batch_member_self(uuid, text[]);
DROP FUNCTION public.fn_institute_member_self(uuid, text[]);
DROP FUNCTION public.fn_is_team();

-- 5. catalog + presets (permissions are never deleted by a client: the guard trigger is bypassed for this transaction only)
DELETE FROM public.team_role_permissions WHERE permission_key IN ('exams.branding', 'system.branding');
DELETE FROM public.team_role_permissions rp USING public.team_roles r WHERE rp.role_id = r.id AND r.key = 'staff' AND r.builtin AND rp.permission_key = 'tickets.reply';
ALTER TABLE public.permission_catalog DISABLE TRIGGER trg_permission_catalog_guard;
DELETE FROM public.permission_catalog WHERE key IN ('exams.branding', 'system.branding');
ALTER TABLE public.permission_catalog ENABLE TRIGGER trg_permission_catalog_guard;
`);
  const rb = R.join('\n');

  // ---- reversibility: the new text with each replacement put back must be the old text
  const back = (s) => s
    .replace(/\(\(SELECT public\.fn_has_permission\('audit\.view'\)\) AND \(\(action_type !~~ 'TEAM\\_%'::text\) OR \(SELECT public\.fn_has_permission\('roles\.manage'\)\)\)\)/g, 'TOKEN')
    .replace(/\((\(SELECT public\.fn_has_permission\('[a-z_.]+'\)\)( OR )?)+\)|\(SELECT public\.fn_has_permission\('[a-z_.]+'\)\)/g, 'TOKEN')
    .replace(/public\.fn_batch_faculty_access_self\(([a-z_.]+)\)/g, 'fn_has_batch_faculty_access($1, auth.uid())')
    .replace(/public\.fn_can_evaluate_submission_self\(([a-z_.]+)\)/g, 'fn_can_evaluate_submission($1, auth.uid())')
    .replace(/public\.fn_batch_member_self\(([a-z_.]+)\)/g, 'fn_is_batch_member($1, auth.uid())')
    .replace(/public\.fn_institute_member_self\(([a-z_.]+), (ARRAY\[[^\]]*\])\)/g, 'fn_is_institute_member($1, auth.uid(), $2)')
    .replace(/public\.fn_institute_member_self\(([a-z_.]+)\)/g, 'fn_is_institute_member($1, auth.uid())');
  const tok = (s) => s.replace(OLD_TOKEN, 'TOKEN');
  let rev = 0;
  for (const { p, n } of [...out.pol, ...out.helperOnly]) for (const k of ['qual', 'with_check']) {
    if (p[k] == null) continue;
    if (back(n[k]) !== tok(p[k])) fail(`${p.tablename}.${p.policyname} ${k}: not reversible`);
    rev++;
  }

  const stats = `${out.pol.length} policies + ${out.helperOnly.length} helper-only (${rev} expressions reversible), ${out.fn.length} functions, 2 shims, G1, G6 (4 helpers)`;
  if (CHECK) {
    const same = fs.existsSync(path.join(ROOT, MIG)) && fs.readFileSync(path.join(ROOT, MIG), 'utf8') === mig && fs.existsSync(path.join(ROOT, RB)) && fs.readFileSync(path.join(ROOT, RB), 'utf8') === rb;
    console.log(`GEN-179 --check: ${same ? 'files match the live definitions' : 'DIFFERENT from the live definitions'} — ${stats}`);
    process.exit(same ? 0 : 1);
  }
  fs.writeFileSync(path.join(ROOT, MIG), mig);
  fs.writeFileSync(path.join(ROOT, RB), rb);
  console.log(`GEN-179: wrote ${MIG} + ${RB} — ${stats}`);
})().catch((e) => fail(String(e.message).slice(0, 200)));
