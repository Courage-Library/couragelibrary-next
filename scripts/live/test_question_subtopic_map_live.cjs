#!/usr/bin/env node
/**
 * QUESTION-SUBTOPIC-MAP-LIVE (migration 164; owner Step 0 decisions 2026-12-09) — one rolled-back transaction.
 * Fixtures (all rolled back): QA fixture topics T (two subtopics S1, S2) and T2 (one subtopic X1) under the QA lesson
 * topics' subjects (metadata.source = QA_FIXTURE); questions imported through the official path (fn_import_question_drafts
 * → IN_REVIEW → APPROVED) on the REAL ssc-gd-constable exam (flagged by 164) and on ssc-cgl (not flagged) — a QA_FIXTURE
 * topic is allowed on any non-internal exam; the QA admin identity as the actor.
 *   QSM-0  (--pre) the preflight md5 pin holds (the migration applies) and the rollback restores fn_publish_question_version
 *          byte-exactly (md5 = the 087 definition) and drops the table, the 3 functions and the column (in a savepoint)
 *   QSM-0b grants: fn_question_subtopic_apply SECURITY DEFINER, search_path "", service_role only (authenticated → 42501);
 *          the rule + the trigger function INVOKER, no client grant; the table RLS on, no policy, authenticated SELECT →
 *          42501, service_role SELECT + INSERT but UPDATE → 42501; fn_publish_question_version keeps DEFINER + grants;
 *          exactly ssc-gd-constable is flagged
 *   QSM-1  approving N = 3 pending suggestions writes N admin_audit_logs rows (QUESTION_SUBTOPIC_SET, one per question,
 *          the actor), sets the N subtopics, marks the suggestions approved (reviewed_by = the actor); a change (S2 instead
 *          of S1) and a skip are audited too (one row each); the skip leaves the question untouched
 *   QSM-2  a subtopic of ANOTHER topic is refused: apply change X1 on a T question → SUBTOPIC_NOT_IN_TOPIC (23514), the
 *          whole batch (with a valid item before it) writes nothing (no subtopic, no audit row); a direct suggestion insert
 *          with X1 as service_role → SUBTOPIC_NOT_IN_TOPIC; an inactive / a non-SUBTOPIC node → refused too
 *   QSM-3  an AI suggestion is never applied without approval: a pending "ai" row inserted as service_role leaves
 *          questions.subtopic_id NULL; service_role cannot UPDATE it to approved (42501) nor insert it as approved
 *          (SUGGESTION_NOT_PENDING); a GD publish of that question is still QF_SUBTOPIC_REQUIRED; only the apply approves it
 *   QSM-4  publish: a GD question without a subtopic → QF_SUBTOPIC_REQUIRED (nothing published); the same CGL question
 *          publishes; the GD question with its subtopic (set through the apply) publishes
 *   QSM-5  flag off (exams.require_subtopic_on_publish = false for GD, in an undone savepoint) → the GD question without a
 *          subtopic publishes
 *   QSM-6  cleanup: after the rolled-back transaction no fixture node / audit row of this run is left (read-only check)
 *   QSM-7  (165, TAXONOMY-MERGE-164) a merge of QA subtopic M1 (a pending suggestion of a QA question points at it; another
 *          QA question has it set) into QA subtopic M2 as service_role SUCCEEDS (no 42501): M1 inactive + merged into M2;
 *          the question that had M1 now has M2 (UPDATE); the suggestion still points at M1, pending (SKIP); approving it
 *          through fn_question_subtopic_apply is refused (SUBTOPIC_NOT_IN_TOPIC, 23514) and changes nothing (no subtopic,
 *          no audit row, still pending). Needs 165 (applied, or --pre165)
 * Negative controls (each in a savepoint, undone; each must make its check FAIL):
 *   NC-1 the audit row of a set written with another action type → QSM-1 FAILS
 *   NC-2 the rule accepts any subtopic (fn_question_subtopic_fits: OR true) → QSM-2 FAILS
 *   NC-3 an AFTER INSERT trigger that applies every new suggestion → QSM-3 FAILS
 *   NC-4 the publish guard a NOTICE (QF_SUBTOPIC_REQUIRED not raised) → QSM-4 FAILS
 *   NC-5 the flag left ON → QSM-5 FAILS
 *   NC-7 the merge reverted to the 153 definition (165's rollback text) → QSM-7 FAILS (the merge hits 42501)
 * Run: node scripts/live/test_question_subtopic_map_live.cjs [--pre] | --local=<port> [--pre]
 *   --pre      164 is not applied yet: the transaction first runs the migration
 *   --pre165   165 is not applied yet: the transaction runs 165 first (after 164), so QSM-7 / NC-7 can run before the apply
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { qaTopic } = require(path.join(ROOT, 'scripts/live/_qa-course.cjs'));

const PRE = process.argv.includes('--pre');
const PRE165 = process.argv.includes('--pre165');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261209000164_question_subtopic_map.sql'), 'utf8');
const RB = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/164_rollback.sql'), 'utf8');
const SQL165 = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20261209000165_merge_skip_subtopic_suggestions.sql'), 'utf8').replace(/\r\n/g, '\n');
const RB165 = fs.readFileSync(path.join(ROOT, 'docs/database/rollback/165_rollback.sql'), 'utf8').replace(/\r\n/g, '\n');
/** the 153 merge, byte-exactly (165's rollback) — NC-7 puts it back inside an undone savepoint */
const MERGE_153 = RB165.slice(RB165.indexOf('CREATE OR REPLACE FUNCTION public.fn_taxonomy_merge_nodes('), RB165.indexOf('$function$;', RB165.indexOf('AS $function$')) + '$function$;'.length);
const MERGE = 'public.fn_taxonomy_merge_nodes(uuid,uuid,uuid,text,text)';
const PIN = (SQL.match(/'public\.fn_publish_question_version\(uuid,uuid\)'::regprocedure\)\) <> '([0-9a-f]{32})'/) || [])[1];
const APPLY = 'public.fn_question_subtopic_apply(jsonb,uuid,text)';
const FITS = 'public.fn_question_subtopic_fits(uuid,uuid)';
const GUARD = 'public.fn_question_subtopic_suggestions_guard()';
const PUBLISH = 'public.fn_publish_question_version(uuid,uuid)';
const RUN = `qsm-${Date.now().toString(36)}`;
const REVIEW_CHECKLIST = JSON.stringify({ correct_key_verified: true, explanation_correct: true, no_ambiguity: true, topic_correct: true, difficulty_sensible: true, provenance_verified: true });

let ok = true;
let n = 0;
const chk = (name, cond, info) => {
  n++;
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + String(info ?? '').slice(0, 600)}`);
};
function client() {
  if (!LOCAL) return pgClient();
  if (!/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
  const c = new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  return c;
}

(async () => {
  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  let sp = 0;
  const inSp = async (fn, { undo = false } = {}) => {
    const name = `s${++sp}`;
    await c.query(`SAVEPOINT ${name}`);
    try {
      const v = await fn();
      await c.query(undo ? `ROLLBACK TO SAVEPOINT ${name}` : `RELEASE SAVEPOINT ${name}`);
      return { ok: true, v };
    } catch (e) {
      await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
      return { ok: false, code: e.code, msg: String(e.message) };
    }
  };
  /** as a role (service_role / authenticated with JWT claims); undone with the savepoint on an error, reset on success */
  const as = async (role, claims, s, p) => inSp(async () => {
    await c.query(`SET LOCAL ROLE ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const r = await c.query(s, p);
    await c.query('RESET ROLE');
    await c.query(`select set_config('request.jwt.claims', '', true)`);
    return r;
  });
  const SVC = ['service_role', { role: 'service_role' }];
  const redefine = async (sig, edits) => {
    let d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
    for (const [a, b] of edits) {
      if (!d.includes(a)) throw new Error(`negative control did not change ${sig}: ${a.slice(0, 60)}`);
      d = d.split(a).join(b);
    }
    await c.query(d);
  };
  const md5def = async (sig) => (await one(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig])).m;

  try {
    await withLiveTransaction(c, async () => {
      const present = Boolean((await one(`select to_regclass('public.question_subtopic_suggestions') r`)).r);
      if (PRE && present) throw Object.assign(new Error('--pre but question_subtopic_suggestions exists (164 applied?) — run without --pre'), { code: 'PRE_BUT_PRESENT' });
      if (!PRE && !present) {
        chk('QSM-0 migration 164 present', false, 'question_subtopic_suggestions absent (164 not applied) — run with --pre');
        return;
      }

      // ---------- QSM-0 (--pre): apply, then the rollback restores byte-exactly (undone)
      if (PRE) {
        const before = await md5def(PUBLISH);
        const applied = await inSp(() => c.query(SQL));
        if (!applied.ok) {
          chk('QSM-0 the migration applies (preflight md5 pin = the live definition)', false, `${applied.code} ${applied.msg} · live md5 ${before} · pinned ${PIN}`);
          return;
        }
        const rb = await inSp(async () => {
          await c.query(RB);
          const left = (await one(`select (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'exams' and column_name = 'require_subtopic_on_publish')
              + (select count(*)::int from unnest($1::text[]) f where to_regprocedure(f) is not null)
              + (case when to_regclass('public.question_subtopic_suggestions') is null then 0 else 1 end) n`, [[APPLY, FITS, GUARD]])).n;
          return { publish: await md5def(PUBLISH), left };
        }, { undo: true });
        chk('QSM-0 (--pre) the migration applies; the rollback restores fn_publish_question_version byte-exactly (087) and drops the table, the 3 functions and the column',
          before === PIN && rb.ok && rb.v.publish === before && rb.v.left === 0, JSON.stringify({ before, PIN, rb }));
      }

      // ---------- QSM-0b grants / RLS / flag
      const g = await q(`select f, (select prosecdef from pg_proc where oid = f::regprocedure) d, (select proconfig from pg_proc where oid = f::regprocedure) cfg,
          has_function_privilege('anon', f, 'EXECUTE') a, has_function_privilege('authenticated', f, 'EXECUTE') u, has_function_privilege('service_role', f, 'EXECUTE') s
          from unnest($1::text[]) f`, [[APPLY, FITS, GUARD, PUBLISH]]);
      const G = Object.fromEntries(g.map((r) => [r.f, r]));
      const t = await one(`select c.relrowsecurity rls, (select count(*)::int from pg_policy where polrelid = c.oid) pol,
          has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE') anon, has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE') auth,
          has_table_privilege('service_role', c.oid, 'SELECT') ss, has_table_privilege('service_role', c.oid, 'INSERT') si, has_table_privilege('service_role', c.oid, 'UPDATE, DELETE, TRUNCATE') sw
          from pg_class c where c.oid = 'public.question_subtopic_suggestions'::regclass`);
      const flagged = (await q(`select slug from exams where require_subtopic_on_publish order by slug`)).map((r) => r.slug).join(',');
      const authApply = await as('authenticated', { sub: '00000000-0000-0000-0000-000000000001', role: 'authenticated' }, `select public.fn_question_subtopic_apply('[]'::jsonb, gen_random_uuid(), 'x')`, []);
      const authRead = await as('authenticated', { sub: '00000000-0000-0000-0000-000000000001', role: 'authenticated' }, `select count(*) from public.question_subtopic_suggestions`, []);
      chk('QSM-0b grants: apply DEFINER + search_path "" + service_role only (authenticated → 42501); rule / trigger INVOKER, no client grant; table RLS on, no policy, no client privilege (authenticated → 42501), service_role SELECT + INSERT only; publish keeps DEFINER + grants; only ssc-gd-constable flagged',
        G[APPLY].d && JSON.stringify(G[APPLY].cfg) === '["search_path=\\"\\""]' && !G[APPLY].a && !G[APPLY].u && G[APPLY].s
          && [FITS, GUARD].every((f) => !G[f].d && !G[f].a && !G[f].u) && G[FITS].s
          && G[PUBLISH].d && !G[PUBLISH].a && !G[PUBLISH].u && G[PUBLISH].s
          && t.rls && t.pol === 0 && !t.anon && !t.auth && t.ss && t.si && !t.sw
          && flagged === 'ssc-gd-constable' && !authApply.ok && authApply.code === '42501' && !authRead.ok && authRead.code === '42501',
        JSON.stringify({ g, t, flagged, authApply: authApply.code, authRead: authRead.code }));

      // ---------- fixtures
      let admin = (await one(`select id::text id from auth.users where email = 'qa-admin@courage-library.test'`))?.id;
      if (!admin && LOCAL) admin = (await one(`insert into auth.users (id, email, aud, role) values (gen_random_uuid(), 'qa-admin@courage-library.test', 'authenticated', 'authenticated') returning id::text id`)).id;
      if (!admin) throw new Error('the QA admin identity is missing');
      const gd = (await one(`select id::text id from exams where slug = 'ssc-gd-constable'`)).id;
      const cgl = (await one(`select id::text id from exams where slug = 'ssc-cgl'`)).id;
      const seeds = await q(`select distinct on (r.id) t.id::text topic from canonical_taxonomy_nodes t join canonical_taxonomy_nodes r on r.id = t.root_subject_id
          where t.node_type = 'TOPIC' and t.is_active and not t.is_internal order by r.id, t.name limit 2`);
      if (seeds.length < 2) throw new Error('two subjects with an active topic are needed');
      const T = await qaTopic(q, seeds[0].topic, `${RUN}-t`, `QSM QA topic T ${RUN}`);
      const T2 = await qaTopic(q, seeds[1].topic, `${RUN}-t2`, `QSM QA topic T2 ${RUN}`);
      const sub = async (parent, slug, name, active = true) => (await one(`insert into canonical_taxonomy_nodes (parent_id, node_type, name, slug, is_active, metadata)
          values ($1, 'SUBTOPIC', $2, $3, $4, '{"source":"QA_FIXTURE"}'::jsonb) returning id::text id`, [parent, name, slug, active])).id;
      const S1 = await sub(T, `${RUN}-s1`, `QSM S1 ${RUN}`);
      const S2 = await sub(T, `${RUN}-s2`, `QSM S2 ${RUN}`);
      const SOFF = await sub(T, `${RUN}-soff`, `QSM inactive ${RUN}`, false);
      const X1 = await sub(T2, `${RUN}-x1`, `QSM X1 ${RUN}`);
      const M1 = await sub(T, `${RUN}-m1`, `QSM M1 ${RUN}`);
      const M2 = await sub(T, `${RUN}-m2`, `QSM M2 ${RUN}`);
      let k = 0;
      /** a question up to APPROVED (not published) through the official import + review path */
      const approved = async (examId, topicId) => {
        const tag = `${RUN} QSM ${++k}`;
        const [{ r }] = await q(`select public.fn_import_question_drafts($1::jsonb, $2::uuid) r`, [JSON.stringify({
          origin: 'AI_EXTERNAL', contract_version: 'CL-QUESTION-AUTHOR-v1.0', context_hash: 'f'.repeat(64), target_topic_id: topicId, target_exam_id: examId,
          items: [{ client_ref: 'qsm1', stem: `${tag} QA fixture question stem for the subtopic live gate`, difficulty: 'medium', language: 'en',
            options: [{ key: 'A', text: 'alpha' }, { key: 'B', text: 'beta' }, { key: 'C', text: 'gamma' }, { key: 'D', text: 'delta' }],
            correct_key: 'B', explanation_md: 'Option B is correct by the fixture rule; option A is the trap.', source_type: 'ORIGINAL',
            authoring_metadata: { clientRef: 'qsm1', sourceType: 'ORIGINAL', distractorRationale: { A: 'trap' } } }],
        }), admin]);
        const v = r.items[0].version_id;
        await q(`select public.fn_transition_question_version($1, 'IN_REVIEW', $2, null, null)`, [v, admin]);
        await q(`select public.fn_transition_question_version($1, 'APPROVED', $2, null, $3::jsonb)`, [v, admin, REVIEW_CHECKLIST]);
        return { qid: r.items[0].question_id, vid: v };
      };
      const suggest = async (qid, sid, source = 'keyword') => (await one(`insert into question_subtopic_suggestions (question_id, subtopic_id, source, evidence) values ($1, $2, $3, '{"fixture":true}'::jsonb) returning id::text id`, [qid, sid, source])).id;
      const apply = (items) => inSp(async () => (await one(`select public.fn_question_subtopic_apply($1::jsonb, $2::uuid, 'qa-admin@courage-library.test') r`, [JSON.stringify(items), admin])).r);
      const audits = async (ids, type) => (await one(`select count(*)::int n from admin_audit_logs where target_entity = 'questions' and target_id = any($1::text[]) and action_type = $2 and actor_id = $3`, [ids, type, admin])).n;
      const subOf = async (qid) => (await one(`select subtopic_id::text s from questions where id = $1`, [qid])).s;
      const publish = (vid) => inSp(() => q(`select public.fn_publish_question_version($1, $2) r`, [vid, admin]));

      // ---------- QSM-1 approve N writes N audit rows (+ change / skip)
      const qsm1 = async () => {
        const qs = [];
        for (let i = 0; i < 3; i++) qs.push(await approved(gd, T));
        const sug = [];
        for (const x of qs) sug.push(await suggest(x.qid, S1));
        const ids = qs.map((x) => x.qid);
        const before = await audits(ids, 'QUESTION_SUBTOPIC_SET');
        const r = await apply(qs.map((x, i) => ({ question_id: x.qid, action: 'approve', suggestion_id: sug[i] })));
        const after = await audits(ids, 'QUESTION_SUBTOPIC_SET');
        const subs = await Promise.all(ids.map(subOf));
        const st = await q(`select status, reviewed_by::text by from question_subtopic_suggestions where id = any($1::uuid[])`, [sug]);
        // change + skip on two more questions
        const c1 = await approved(gd, T);
        const c1s = await suggest(c1.qid, S1);
        const s1 = await approved(gd, T);
        const s1s = await suggest(s1.qid, S2, 'ai');
        const r2 = await apply([{ question_id: c1.qid, action: 'change', suggestion_id: c1s, subtopic_id: S2 }, { question_id: s1.qid, action: 'skip', suggestion_id: s1s }]);
        const cSet = await audits([c1.qid], 'QUESTION_SUBTOPIC_SET');
        const sSkip = await audits([s1.qid], 'QUESTION_SUBTOPIC_SKIP');
        const cRow = await one(`select status, applied_subtopic_id::text a from question_subtopic_suggestions where id = $1`, [c1s]);
        return {
          ok: r.ok && r.v.set === 3 && r.v.audited === 3 && after - before === 3 && subs.every((s) => s === S1)
            && st.length === 3 && st.every((x) => x.status === 'approved' && x.by === admin)
            && r2.ok && r2.v.set === 1 && r2.v.skipped === 1 && cSet === 1 && sSkip === 1 && (await subOf(c1.qid)) === S2 && cRow.status === 'changed' && cRow.a === S2 && (await subOf(s1.qid)) === null,
          detail: { r: r.v ?? r.msg, before, after, subs, st, r2: r2.v ?? r2.msg, cSet, sSkip, cRow },
        };
      };
      const r1 = await inSp(qsm1, { undo: true });
      chk('QSM-1 approving 3 suggestions writes 3 audit rows (one per question, the actor), sets the 3 subtopics, marks them approved; a change and a skip are audited once each; the skip leaves the question untouched', r1.ok && r1.v.ok, JSON.stringify(r1.v?.detail ?? r1.msg));
      const nc1 = await inSp(async () => {
        await redefine(APPLY, [["VALUES ('QUESTION_SUBTOPIC_SET',", "VALUES ('QSM_NC_OTHER',"]]);
        return (await qsm1()).ok;
      }, { undo: true });
      chk('NC-1 the set audited with another action type → QSM-1 FAILS', nc1.ok && nc1.v === false, JSON.stringify(nc1));

      // ---------- QSM-2 another topic's subtopic is refused
      const qsm2 = async () => {
        const a = await approved(gd, T);
        const b = await approved(gd, T);
        const before = await audits([a.qid, b.qid], 'QUESTION_SUBTOPIC_SET');
        const r = await apply([{ question_id: a.qid, action: 'change', subtopic_id: S1 }, { question_id: b.qid, action: 'change', subtopic_id: X1 }]);
        const after = await audits([a.qid, b.qid], 'QUESTION_SUBTOPIC_SET');
        const subA = await subOf(a.qid);
        const subB = await subOf(b.qid);
        const ins = await as(...SVC, `insert into public.question_subtopic_suggestions (question_id, subtopic_id, source) values ($1, $2, 'ai')`, [b.qid, X1]);
        const off = await apply([{ question_id: b.qid, action: 'change', subtopic_id: SOFF }]);
        const notSub = await apply([{ question_id: b.qid, action: 'change', subtopic_id: T }]);
        const good = await apply([{ question_id: b.qid, action: 'change', subtopic_id: S2 }]); // positive control
        return {
          ok: !r.ok && r.code === '23514' && /SUBTOPIC_NOT_IN_TOPIC/.test(r.msg) && after === before && subA === null && subB === null
            && !ins.ok && ins.code === '23514' && /SUBTOPIC_NOT_IN_TOPIC/.test(ins.msg)
            && !off.ok && /SUBTOPIC_NOT_IN_TOPIC/.test(off.msg) && !notSub.ok && /SUBTOPIC_NOT_IN_TOPIC/.test(notSub.msg) && good.ok && good.v.set === 1,
          detail: { r: r.msg ?? r.v, before, after, subA, subB, ins: ins.msg ?? 'accepted', off: off.msg ?? 'accepted', notSub: notSub.msg ?? 'accepted', good: good.msg ?? good.v },
        };
      };
      const r2 = await inSp(qsm2, { undo: true });
      chk('QSM-2 another topic\'s subtopic → SUBTOPIC_NOT_IN_TOPIC (23514), the whole batch writes nothing; the same on a suggestion insert (service_role); an inactive / a non-SUBTOPIC node refused; a fitting subtopic accepted', r2.ok && r2.v.ok, JSON.stringify(r2.v?.detail ?? r2.msg));
      const nc2 = await inSp(async () => {
        await redefine(FITS, [['           AND s.is_active);', '           AND s.is_active) OR true;']]);
        return (await qsm2()).ok;
      }, { undo: true });
      chk('NC-2 the rule accepts any subtopic → QSM-2 FAILS', nc2.ok && nc2.v === false, JSON.stringify(nc2));

      // ---------- QSM-3 an AI suggestion is never applied without approval
      const qsm3 = async () => {
        const a = await approved(gd, T);
        const ins = await as(...SVC, `insert into public.question_subtopic_suggestions (question_id, subtopic_id, source, evidence) values ($1, $2, 'ai', '{"rationale":"fixture"}'::jsonb) returning id::text id`, [a.qid, S1]);
        const sid = ins.ok ? ins.v.rows[0].id : null;
        const subAfterInsert = await subOf(a.qid);
        const upd = await as(...SVC, `update public.question_subtopic_suggestions set status = 'approved', reviewed_at = now() where id = $1`, [sid]);
        const insApproved = await as(...SVC, `insert into public.question_subtopic_suggestions (question_id, subtopic_id, source, status, reviewed_at) values ($1, $2, 'ai', 'approved', now())`, [a.qid, S2]);
        const pub = await publish(a.vid);
        const status = (await one(`select status from question_subtopic_suggestions where id = $1`, [sid]))?.status;
        const approve = await apply([{ question_id: a.qid, action: 'approve', suggestion_id: sid }]);
        return {
          ok: ins.ok && subAfterInsert === null && !upd.ok && upd.code === '42501' && !insApproved.ok && /SUGGESTION_NOT_PENDING/.test(insApproved.msg)
            && !pub.ok && /QF_SUBTOPIC_REQUIRED/.test(pub.msg) && status === 'pending' && approve.ok && (await subOf(a.qid)) === S1,
          detail: { ins: ins.msg ?? 'ok', subAfterInsert, upd: upd.code ?? 'updated', insApproved: insApproved.msg ?? 'accepted', pub: pub.msg ?? 'published', status, approve: approve.msg ?? approve.v },
        };
      };
      const r3 = await inSp(qsm3, { undo: true });
      chk('QSM-3 a pending AI suggestion changes nothing: subtopic stays NULL, service_role cannot UPDATE it (42501) nor insert it approved (SUGGESTION_NOT_PENDING), GD publish still QF_SUBTOPIC_REQUIRED; only the apply approves it', r3.ok && r3.v.ok, JSON.stringify(r3.v?.detail ?? r3.msg));
      const nc3 = await inSp(async () => {
        await c.query(`create function pg_temp.qsm_nc_autoapply() returns trigger language plpgsql as $f$ begin update public.questions set subtopic_id = new.subtopic_id where id = new.question_id; return new; end $f$`);
        await c.query(`create trigger qsm_nc_autoapply after insert on public.question_subtopic_suggestions for each row execute function pg_temp.qsm_nc_autoapply()`);
        return (await qsm3()).ok;
      }, { undo: true });
      chk('NC-3 a trigger applying every new suggestion → QSM-3 FAILS', nc3.ok && nc3.v === false, JSON.stringify(nc3));

      // ---------- QSM-4 GD publish needs the subtopic; CGL does not
      const qsm4 = async () => {
        const g1 = await approved(gd, T);
        const p1 = await publish(g1.vid);
        const st1 = (await one(`select q.status, v.lifecycle_status l from questions q join question_versions v on v.id = $2 where q.id = $1`, [g1.qid, g1.vid]));
        const c1 = await approved(cgl, T);
        const pc = await publish(c1.vid);
        const set = await apply([{ question_id: g1.qid, action: 'change', subtopic_id: S1 }]);
        const p2 = await publish(g1.vid);
        return {
          ok: !p1.ok && /QF_SUBTOPIC_REQUIRED/.test(p1.msg) && st1.status !== 'published' && st1.l === 'APPROVED' && pc.ok && set.ok && p2.ok,
          detail: { p1: p1.msg ?? 'published', st1, pc: pc.msg ?? 'published', set: set.msg ?? 'set', p2: p2.msg ?? 'published' },
        };
      };
      const r4 = await inSp(qsm4, { undo: true });
      chk('QSM-4 GD without a subtopic → QF_SUBTOPIC_REQUIRED (nothing published); CGL without a subtopic publishes; GD with its subtopic publishes', r4.ok && r4.v.ok, JSON.stringify(r4.v?.detail ?? r4.msg));
      const nc4 = await inSp(async () => {
        await redefine(PUBLISH, [["RAISE EXCEPTION 'QF_SUBTOPIC_REQUIRED", "RAISE NOTICE 'QF_SUBTOPIC_REQUIRED"]]);
        return (await qsm4()).ok;
      }, { undo: true });
      chk('NC-4 the publish guard a NOTICE → QSM-4 FAILS', nc4.ok && nc4.v === false, JSON.stringify(nc4));

      // ---------- QSM-5 flag off → GD publishes without a subtopic
      const qsm5 = async (flagOff) => {
        if (flagOff) await q(`update exams set require_subtopic_on_publish = false where id = $1`, [gd]);
        const g1 = await approved(gd, T);
        const p = await publish(g1.vid);
        return { ok: p.ok && (await subOf(g1.qid)) === null, detail: { p: p.msg ?? 'published' } };
      };
      const r5 = await inSp(() => qsm5(true), { undo: true });
      chk('QSM-5 flag off (undone) → a GD question without a subtopic publishes', r5.ok && r5.v.ok, JSON.stringify(r5.v?.detail ?? r5.msg));
      const nc5 = await inSp(async () => (await qsm5(false)).ok, { undo: true });
      chk('NC-5 the flag left on → QSM-5 FAILS', nc5.ok && nc5.v === false, JSON.stringify(nc5));

      // ---------- QSM-7 (165) a merge skips the suggestions; a suggestion on the merged source is refused at approval
      const has165 = async () => (await one(`select position('is not classified UPDATE/SKIP in fn_taxonomy_merge_nodes' in prosrc) > 0 p from pg_proc where oid = $1::regprocedure`, [MERGE])).p;
      if (PRE165) {
        if (await has165()) throw Object.assign(new Error('--pre165 but the merge is already the 165 definition (165 applied?) — run without --pre165'), { code: 'PRE_BUT_PRESENT' });
        const a165 = await inSp(() => c.query(SQL165));
        if (!a165.ok) throw Object.assign(new Error(`--pre165: 165 does not apply: ${a165.code} ${a165.msg}`), { code: a165.code });
      }
      if (!(await has165())) {
        chk('QSM-7 a merge of a subtopic with a pending suggestion succeeds (165)', false, 'fn_taxonomy_merge_nodes is not the 165 definition (165 not applied) — run with --pre165');
        chk('NC-7 the 153 merge → QSM-7 FAILS', false, 'not run (165 not applied)');
      } else {
        const qsm7 = async () => {
          const a = await approved(gd, T);
          const sid = await suggest(a.qid, M1);
          const b = await approved(gd, T);
          const setB = await apply([{ question_id: b.qid, action: 'change', subtopic_id: M1 }]);
          const m = await as(...SVC, `select public.fn_taxonomy_merge_nodes($1, $2, $3, $4, 'QSM-7 merge of QA fixture subtopics') r`, [M1, M2, admin, 'qa-admin@courage-library.test']);
          const src = await one(`select is_active, metadata->>'merged_into' mi from canonical_taxonomy_nodes where id = $1`, [M1]);
          const sug = await one(`select subtopic_id::text s, status from question_subtopic_suggestions where id = $1`, [sid]);
          const subB = await subOf(b.qid);
          const before = await audits([a.qid], 'QUESTION_SUBTOPIC_SET');
          const appr = await apply([{ question_id: a.qid, action: 'approve', suggestion_id: sid }]);
          const after = await audits([a.qid], 'QUESTION_SUBTOPIC_SET');
          const subA = await subOf(a.qid);
          const sug2 = await one(`select subtopic_id::text s, status from question_subtopic_suggestions where id = $1`, [sid]);
          return {
            ok: setB.ok && m.ok && src.is_active === false && src.mi === M2 && subB === M2 && sug.s === M1 && sug.status === 'pending'
              && !appr.ok && appr.code === '23514' && /SUBTOPIC_NOT_IN_TOPIC/.test(appr.msg) && subA === null && after === before && sug2.s === M1 && sug2.status === 'pending',
            detail: { setB: setB.msg ?? setB.v, m: m.ok ? m.v.rows[0].r : `${m.code} ${m.msg}`, src, subB, sug, appr: appr.ok ? appr.v : `${appr.code} ${appr.msg}`, before, after, subA, sug2 },
          };
        };
        const r7 = await inSp(qsm7, { undo: true });
        chk('QSM-7 (165) merging QA subtopic M1 (a pending suggestion points at it) into M2 as service_role succeeds (no 42501): M1 inactive + merged into M2, a question on M1 re-pointed to M2, the suggestion still on M1 and pending; approving it → SUBTOPIC_NOT_IN_TOPIC (23514), nothing changed',
          r7.ok && r7.v.ok, JSON.stringify(r7.v?.detail ?? r7.msg));
        const nc7 = await inSp(async () => {
          await c.query(MERGE_153);
          return qsm7();
        }, { undo: true });
        chk('NC-7 the merge reverted to the 153 definition → QSM-7 FAILS (the merge hits 42501)',
          nc7.ok && nc7.v.ok === false && /^42501 /.test(String(nc7.v.detail.m)), JSON.stringify(nc7.v?.detail ?? nc7.msg));
      }
    });
  } catch (e) {
    chk('QUESTION-SUBTOPIC-MAP-LIVE ran', false, `${e.code || ''} ${e.message}`);
  }

  // ---------- QSM-6 cleanup: the transaction was rolled back — nothing of this run is left (read-only)
  try {
    const left = await one(`select (select count(*)::int from canonical_taxonomy_nodes where slug like $1) nodes,
        (select count(*)::int from question_versions where question_text like $2) versions`, [`${RUN}%`, `${RUN} QSM %`]);
    chk('QSM-6 cleanup: no fixture node or question of this run is left after the rollback', left.nodes === 0 && left.versions === 0, JSON.stringify(left));
  } catch (e) {
    chk('QSM-6 cleanup check ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nQUESTION-SUBTOPIC-MAP-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${PRE ? ' (--pre)' : ''}${LOCAL ? ' (local)' : ''}`);
  process.exit(ok ? 0 : 1);
})();
