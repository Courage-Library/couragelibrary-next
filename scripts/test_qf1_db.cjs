/**
 * COURAGE LIBRARY — QF-1 DATABASE VERIFICATION SUITE (development DB: couragelibrary-next)
 *
 * Safety rules enforced by this script:
 * - Reads POSTGRES_URL_NON_POOLING / NEXT_PUBLIC_SUPABASE_URL / PROD_CA_PATH /
 *   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY from .env.local at runtime; never prints values.
 * - REFUSES to run unless the DB project ref equals the NEXT_PUBLIC_SUPABASE_URL ref.
 * - TLS verification always ON (CA from PROD_CA_PATH). No TLS bypass of any kind.
 * - Does NOT apply migrations. Every scenario runs inside a transaction that is ROLLED BACK.
 *   The only exception is IMP-3 (parallel duplicate), which must commit one import to
 *   prove the race guard; it deletes exactly the rows it created (DRAFTs) afterwards.
 * - Verifies baseline counts are identical before and after the run.
 * - LIVE-REAL-ROW-WRITES (owner 2026-12-10, CONTENT-PURGE-1): no check depends on a real question, mock or answer.
 *   Probe questions are QA fixtures (the permanent QA_FIXTURE topic of migration 166, on the QA exam); BF-1..3, SEL-1
 *   and RLS-API build their own fixture rows (questions, a QA fixture mock: gate key QF1-DB) inside rolled-back
 *   transactions so every "none violates" / "not readable" check has rows in scope. Nothing new is committed.
 *
 * Usage: node scripts/test_qf1_db.cjs
 */

require('./db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const { safeBegin } = require('./db/live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN (timeouts + rollback on stop)
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { qaBankTopic, qaBankQuestions, qaFixtureMockWithQuestions } = require('./live/_qa-mock.cjs');
const { QA_EXAM, assertQaExam } = require('./live/_qa-exam-guard.cjs');

const ROOT = path.resolve(__dirname, '..');
// CI-1 Stage 2: the shared helper (.env.local locally; process.env on CI when CI=true and the file is absent)
const env = require('./db/_db-env.cjs').readEnv();

function blocked(reason) {
  console.log(`QF-1 DB suite: BLOCKED — ${reason}`);
  process.exit(2);
}

const dbUrl = new URL(env('POSTGRES_URL_NON_POOLING') || blocked('POSTGRES_URL_NON_POOLING missing'));
const dbRef = decodeURIComponent(dbUrl.username).split('.')[1] || '';
const apiUrl = env('NEXT_PUBLIC_SUPABASE_URL') || blocked('NEXT_PUBLIC_SUPABASE_URL missing');
const apiRef = new URL(apiUrl).hostname.split('.')[0];
if (!dbRef || dbRef !== apiRef) blocked('target project ref does not match NEXT_PUBLIC_SUPABASE_URL — refusing to connect.');
const caPath = env('PROD_CA_PATH');
if (!caPath || !fs.existsSync(caPath)) blocked('PROD_CA_PATH missing or file not found.');

const pgConfig = {
  host: dbUrl.hostname,
  port: Number(dbUrl.port),
  user: decodeURIComponent(dbUrl.username),
  password: decodeURIComponent(dbUrl.password),
  database: dbUrl.pathname.slice(1) || 'postgres',
  ssl: { rejectUnauthorized: true, ca: fs.readFileSync(caPath, 'utf8'), servername: dbUrl.hostname },
};
const redact = (s) =>
  String(s)
    .replace(/postgres(ql)?:\/\/\S+/g, '[redacted]')
    .split(pgConfig.host).join('[host]')
    .split(pgConfig.user).join('[user]');

// GATE-SCOPE-SWEEP (2026-10-29): BASE-1 no longer compares whole-table counts — the owner imports questions and edits the
// master tree while CI runs. It counts what THIS suite could leave behind: rows carrying its stem tag (every run's
// 'QF1DBTEST-' prefix), its 'qf1-probe' practice sessions, and rows the suite's actor (the QA admin) created since start.
const LEFTOVER_SQL = `SELECT
    (SELECT count(*) FROM public.question_versions WHERE question_text LIKE 'QF1DBTEST-%')::int AS tagged_versions,
    (SELECT count(*) FROM public.question_options o JOIN public.question_versions v ON v.id = o.question_version_id WHERE v.question_text LIKE 'QF1DBTEST-%')::int AS tagged_options,
    (SELECT count(*) FROM public.custom_practice_sessions WHERE title = 'qf1-probe')::int AS probe_sessions,
    (SELECT count(*) FROM public.question_import_batches WHERE created_by = $1 AND created_at >= $2)::int AS actor_batches,
    (SELECT count(*) FROM public.test_attempts WHERE user_id = $1 AND created_at >= $2)::int AS actor_attempts,
    (SELECT count(*) FROM public.user_mistake_vault WHERE user_id = $1 AND created_at >= $2)::int AS actor_mistakes`;
const CHECKLIST = JSON.stringify({
  correct_key_verified: true, explanation_correct: true, no_ambiguity: true,
  topic_correct: true, difficulty_sensible: true, provenance_verified: true,
});

let passed = 0;
let failed = 0;
const lines = [];
// a dropped DB connection must FAIL the suite cleanly — never crash the process (unhandled 'error' event), never pass
const connLost = [];
const onConnError = (name) => (e) => { connLost.push(`${name}: ${e && e.code ? e.code : 'connection error'}`); };
async function test(name, fn) {
  try {
    await fn();
    passed++;
    lines.push(`  PASS  ${name}`);
  } catch (e) {
    failed++;
    lines.push(`  FAIL  ${name}\n        ${redact(e && e.message ? e.message : e)}`);
  }
}
function assert(c, m) {
  if (!c) throw new Error(m || 'assertion failed');
}

async function leftovers(c, actor, since) {
  return (await c.query(LEFTOVER_SQL, [actor, since])).rows[0];
}

(async () => {
  const c = new Client(pgConfig);
  c.on('error', onConnError('main client'));
  try {
    await c.connect();
  } catch (e) {
    blocked(`verified TLS connection failed (${e.code || 'error'}).`);
  }

  // Wrap: run fn in a transaction that is always rolled back.
  // CI-SPEED-1 (owner 2026-12-13): BF-3 failed once in CI (dispatch 49067528808) with no detail (run-quiet withholds it).
  // On a BF-3 failure ONLY, print R6-DIAG lines (scripts/ci/run-quiet.cjs DIAG_RX: ≤ 8 lines, key=value, no ":"): which
  // condition failed + its count, then up to 5 offending rows — mock id (8 chars), template slug (≤ 40 chars), version
  // status, version / mock created_at (UTC, no ":"). No full ids, no question text, no secrets. Changes no assertion.
  const diagTs = (d) => (d ? new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') : 'none');
  const diagVal = (s) => String(s == null ? 'none' : s).replace(/[^A-Za-z0-9/_.-]/g, '_').slice(0, 40) || 'none';
  const bf3Diag = async (r, mockId) => {
    try {
      const cond = r.fx !== 2 && r.n !== 0 ? 'both' : r.fx !== 2 ? 'fx' : 'n';
      lines.push(`DIAG BF-3 cond=${cond} fx=${r.fx} fxwant=2 n=${r.n} nwant=0`);
      const rows = (await c.query(`SELECT left(m.id::text, 8) mock, t.slug tslug, qv.lifecycle_status st, qv.created_at vat, m.created_at mat,
          (mq.mock_test_id = $1) own
        FROM public.mock_questions mq JOIN public.question_versions qv ON qv.id = mq.question_version_id
        JOIN public.mock_tests m ON m.id = mq.mock_test_id LEFT JOIN public.mock_templates t ON t.id = m.template_id
        WHERE qv.lifecycle_status NOT IN ('PUBLISHED','SUPERSEDED') OR (mq.mock_test_id = $1 AND $2)
        ORDER BY qv.created_at DESC LIMIT 5`, [mockId, r.fx !== 2])).rows;
      rows.forEach((x, i) => lines.push(`DIAG BF-3 row=${i + 1} mock=${diagVal(x.mock)} tpl=${diagVal(x.tslug)} status=${diagVal(x.st)} vat=${diagTs(x.vat)} mat=${diagTs(x.mat)} own=${x.own ? 'yes' : 'no'}`));
      if (!rows.length) lines.push('DIAG BF-3 rows=0');
    } catch (e) {
      lines.push(`DIAG BF-3 diag=failed code=${diagVal(e && e.code)}`);
    }
  };
  const rolledBack = async (fn) => {
    await safeBegin(c);
    try {
      return await fn();
    } finally {
      await c.query('ROLLBACK');
    }
  };
  const expectError = async (sql, params, code) => {
    await c.query('SAVEPOINT x');
    try {
      await c.query(sql, params);
      await c.query('RELEASE SAVEPOINT x');
      throw new Error(`expected ${code} but statement succeeded`);
    } catch (e) {
      if (/expected .* but statement succeeded/.test(e.message)) throw e;
      await c.query('ROLLBACK TO SAVEPOINT x');
      assert(e.message.includes(code) || e.code === code, `expected ${code}, got: ${e.code || ''} ${e.message}`);
    }
  };
  const asRole = async (role, sql, params = []) => {
    await c.query('SAVEPOINT r');
    try {
      await c.query(`SET LOCAL ROLE ${role}`);
      return await c.query(sql, params);
    } finally {
      await c.query('ROLLBACK TO SAVEPOINT r');
    }
  };

  // True when the role gets zero rows OR is denied table privilege (42501) — both mean unreadable.
  const unreadable = async (role, sql, params = []) => {
    try {
      return (await asRole(role, sql, params)).rows[0].n === 0;
    } catch (e) {
      return e.code === '42501';
    }
  };
  // PAY-1 B2b (146): refused outright (42501), not just empty
  const denied = async (role, sql, params = []) => {
    try {
      await asRole(role, sql, params);
      return false;
    } catch (e) {
      return e.code === '42501';
    }
  };

  // LIVE-REAL-ROW-WRITES (owner 2026-12-10, CONTENT-PURGE-1): every probe question is a QA fixture — imported under the
  // permanent QA_FIXTURE topic (migration 166) on the QA exam (qa-syllabus-test; 158 lets an internal exam take QA_FIXTURE
  // questions only). Was: "the first active topic" + "the first active non-internal exam" — a REAL exam (and IMP-3 commits
  // its probe there; an exam with require_subtopic_on_publish (164) would also refuse PUB-1). Fixture mocks: gate key QF1-DB.
  const q = async (s, p) => (await c.query(s, p)).rows;
  const txq = () => async (s, p) => (await c.query(s, p)).rows; // a FRESH q per transaction: _qa-mock caches per q function
  const fixture = async () => {
    const topicId = await qaBankTopic(q);
    // GATE-SCOPE-SWEEP: the QA admin, never "the first account" (a real person's account)
    const u = await c.query(`SELECT id FROM auth.users WHERE email = 'qa-admin@courage-library.test'`);
    const e = await c.query(`SELECT id FROM public.exams WHERE slug = $1`, [QA_EXAM]);
    const col = await c.query(`SELECT exists (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'exam_id') has`);
    assert(u.rows[0] && e.rows[0], 'need the QA admin and the QA exam');
    await assertQaExam(q, e.rows[0].id);
    return { topicId, actor: u.rows[0].id, examId: e.rows[0].id, examColumn: col.rows[0].has };
  };
  const tag = `QF1DBTEST-${Date.now()}`;
  const mkItem = (n, stem) => ({
    client_ref: `t${n}`,
    stem: stem || `${tag} probe ${n} unique stem text for verification`,
    difficulty: 'medium',
    language: 'en',
    options: [{ key: 'A', text: 'alpha' }, { key: 'B', text: 'beta' }, { key: 'C', text: 'gamma' }, { key: 'D', text: 'delta' }],
    correct_key: 'B',
    explanation_md: 'Option B is correct because of the probe rule; option A is the common trap.',
    source_type: 'ORIGINAL',
    authoring_metadata: { clientRef: `t${n}`, sourceType: 'ORIGINAL', distractorRationale: { A: 'trap' } },
  });
  const importBatch = async (client, f, items, extra = {}) =>
    (await client.query(`SELECT public.fn_import_question_drafts($1::jsonb, $2::uuid) AS r`, [
      JSON.stringify({ origin: 'AI_EXTERNAL', contract_version: 'CL-QUESTION-AUTHOR-v1.0', context_hash: 'f'.repeat(64), target_topic_id: f.topicId, target_exam_id: f.examId, items, ...extra }),
      f.actor,
    ])).rows[0].r;
  const reviewAndPublish = async (f, versionId) => {
    await c.query(`SELECT public.fn_transition_question_version($1, 'IN_REVIEW', $2, NULL, NULL)`, [versionId, f.actor]);
    await c.query(`SELECT public.fn_transition_question_version($1, 'APPROVED', $2, NULL, $3::jsonb)`, [versionId, f.actor, CHECKLIST]);
    return (await c.query(`SELECT public.fn_publish_question_version($1, $2) AS r`, [versionId, f.actor])).rows[0].r;
  };

  const suiteStart = (await c.query(`SELECT now() t`)).rows[0].t;
  const suiteActor = (await fixture()).actor;
  const before = await leftovers(c, suiteActor, suiteStart);

  // ---------------- Backfill ----------------
  // LIVE-REAL-ROW-WRITES: BF-1..3 still assert 0 violations over ALL rows, but each now runs in a rolled-back transaction
  // with QA fixture rows of its own kind in scope (asserted), so "every X has Y" is never proven over 0 rows after the purge.
  await test('BF-1 no NULL checksum; one authoring row per version (fixture versions in scope)', () =>
    rolledBack(async () => {
      const f = await fixture();
      const pub = await qaBankQuestions(q, f.actor, 1, `${tag} BF-1`);
      const dr = await importBatch(c, f, [mkItem(31)]);
      const mine = [pub[0].versionId, dr.items[0].version_id];
      const r = (await c.query(`SELECT (SELECT count(*) FROM public.question_versions WHERE content_checksum IS NULL)::int nullck,
        (SELECT count(*) FROM public.question_versions qv WHERE NOT EXISTS (SELECT 1 FROM public.question_version_authoring a WHERE a.version_id = qv.id))::int missing,
        (SELECT count(*) FROM public.question_versions)::int qv, (SELECT count(*) FROM public.question_version_authoring)::int auth,
        (SELECT count(*) FROM public.question_versions qv WHERE qv.id = ANY($1::uuid[]) AND qv.content_checksum IS NOT NULL
           AND EXISTS (SELECT 1 FROM public.question_version_authoring a WHERE a.version_id = qv.id))::int fx`, [mine])).rows[0];
      assert(r.fx === 2, `${r.fx} of 2 fixture versions (1 PUBLISHED, 1 DRAFT) in scope with a checksum + an authoring row`);
      assert(r.nullck === 0 && r.missing === 0 && r.qv === r.auth, JSON.stringify(r));
    }));
  await test('BF-2 legacy lifecycle rule (published_at OR question published ⇔ PUBLISHED; LEGACY_UNKNOWN fixtures in scope)', () =>
    rolledBack(async () => {
      const f = await fixture();
      // two QA fixture versions carry a LEGACY_UNKNOWN authoring row (a DRAFT's authoring row may be replaced; the
      // transition function itself writes LEGACY_UNKNOWN for a version without one): one is then published through the
      // official path, one stays DRAFT — both sides of the ⇔ are in scope
      const leg = await importBatch(c, f, [mkItem(41), mkItem(42)]);
      for (const it of leg.items) {
        await c.query(`DELETE FROM public.question_version_authoring WHERE version_id = $1`, [it.version_id]);
        await c.query(`INSERT INTO public.question_version_authoring (version_id, origin) VALUES ($1, 'LEGACY_UNKNOWN')`, [it.version_id]);
      }
      await reviewAndPublish(f, leg.items[0].version_id);
      const scope = (await c.query(`SELECT qv.lifecycle_status s, qv.published_at IS NOT NULL pub_at, q.status FROM public.question_versions qv
          JOIN public.questions q ON q.id = qv.question_id JOIN public.question_version_authoring a ON a.version_id = qv.id
          WHERE a.origin = 'LEGACY_UNKNOWN' AND qv.id = ANY($1::uuid[]) ORDER BY qv.lifecycle_status DESC`, [leg.items.map((i) => i.version_id)])).rows;
      assert(scope.length === 2 && scope[0].s === 'PUBLISHED' && scope[0].pub_at && scope[0].status === 'published' && scope[1].s === 'DRAFT' && !scope[1].pub_at && scope[1].status === 'draft',
        `LEGACY_UNKNOWN fixtures in scope: ${JSON.stringify(scope)} (want PUBLISHED + DRAFT)`);
      const r = await c.query(`SELECT count(*)::int n FROM public.question_versions qv JOIN public.questions q ON q.id = qv.question_id
        JOIN public.question_version_authoring a ON a.version_id = qv.id
        WHERE a.origin = 'LEGACY_UNKNOWN' AND ((qv.published_at IS NOT NULL OR q.status = 'published') <> (qv.lifecycle_status = 'PUBLISHED'))`);
      assert(r.rows[0].n === 0, `${r.rows[0].n} mismatched`);
    }));
  await test('BF-3 mock_questions reference only PUBLISHED/SUPERSEDED versions (a QA fixture mock in scope)', () =>
    rolledBack(async () => {
      const f = await fixture();
      const mock = await qaFixtureMockWithQuestions(txq(), 'QF1-DB', f.actor, { count: 2, slugSuffix: 'bf3' });
      const r = (await c.query(`SELECT count(*) FILTER (WHERE qv.lifecycle_status NOT IN ('PUBLISHED','SUPERSEDED'))::int n,
          count(*) FILTER (WHERE mq.mock_test_id = $1)::int fx
        FROM public.mock_questions mq JOIN public.question_versions qv ON qv.id = mq.question_version_id`, [mock.mockId])).rows[0];
      if (r.fx !== 2 || r.n !== 0) await bf3Diag(r, mock.mockId); // CI-SPEED-1 (owner 2026-12-13): diagnostic only
      assert(r.fx === 2, `${r.fx} of 2 fixture mock questions in scope`);
      assert(r.n === 0, `${r.n} rows`);
    }));

  // ---------------- Import ----------------
  await test('IMP-1 import 3 → 3 DRAFT, is_current=false, questions.status=draft, authoring rows', () =>
    rolledBack(async () => {
      const f = await fixture();
      const r = await importBatch(c, f, [mkItem(1), mkItem(2), mkItem(3)]);
      assert(r.success && r.items.length === 3);
      const ids = r.items.map((i) => i.version_id);
      const v = (await c.query(`SELECT qv.lifecycle_status, qv.is_current, q.status, a.origin, a.import_batch_id, a.created_by
        FROM public.question_versions qv JOIN public.questions q ON q.id = qv.question_id
        JOIN public.question_version_authoring a ON a.version_id = qv.id WHERE qv.id = ANY($1::uuid[])`, [ids])).rows;
      assert(v.length === 3 && v.every((x) => x.lifecycle_status === 'DRAFT' && x.is_current === false && x.status === 'draft' && x.origin === 'AI_EXTERNAL' && x.import_batch_id === r.batch_id && x.created_by === f.actor), JSON.stringify(v));
    }));
  await test('IMP-2 re-run same batch → QF_DUPLICATE, 0 new rows', () =>
    rolledBack(async () => {
      const f = await fixture();
      const items = [mkItem(1), mkItem(2)];
      await importBatch(c, f, items);
      // GATE-SCOPE-SWEEP: this run's tagged versions only (other sessions may import while the suite runs)
      const n1 = (await c.query(`SELECT count(*)::int n FROM public.question_versions WHERE question_text LIKE $1`, [`${tag}%`])).rows[0].n;
      await expectError(`SELECT public.fn_import_question_drafts($1::jsonb, $2::uuid)`, [JSON.stringify({ origin: 'AI_EXTERNAL', target_topic_id: f.topicId, target_exam_id: f.examId, items }), f.actor], 'QF_DUPLICATE');
      const n2 = (await c.query(`SELECT count(*)::int n FROM public.question_versions WHERE question_text LIKE $1`, [`${tag}%`])).rows[0].n;
      assert(n1 === n2, `${n1} → ${n2}`);
    }));
  await test('IMP-3 parallel imports of the same stem (2 connections) → exactly one succeeds', async () => {
    const f = await fixture();
    const c2 = new Client(pgConfig);
    c2.on('error', onConnError('second client (IMP-3)'));
    await c2.connect();
    const stem = `${tag} concurrency probe identical stem`;
    const payload = JSON.stringify({ origin: 'AI_EXTERNAL', target_topic_id: f.topicId, target_exam_id: f.examId, items: [mkItem(90, stem)] });
    let created = null;
    try {
      await safeBegin(c);
      const first = (await c.query(`SELECT public.fn_import_question_drafts($1::jsonb, $2::uuid) AS r`, [payload, f.actor])).rows[0].r;
      await safeBegin(c2);
      // c2 blocks on the advisory lock held by c's open transaction.
      const second = c2
        .query(`SELECT public.fn_import_question_drafts($1::jsonb, $2::uuid) AS r`, [payload, f.actor])
        .then(() => 'ok', (e) => (/QF_DUPLICATE/.test(e.message) ? 'dup' : `err:${e.message}`));
      await new Promise((r) => setTimeout(r, 1500));
      await c.query('COMMIT'); // unavoidable: the race guard is only observable against a committed row
      created = first;
      const outcome = await second;
      await c2.query('ROLLBACK').catch(() => undefined);
      assert(first.success && outcome === 'dup', `first=${first.success} second=${outcome}`);
    } finally {
      await c2.end().catch(() => undefined);
      if (created) {
        // Clean up exactly the committed DRAFT rows (allowed: DRAFT versions are not frozen).
        const vid = created.items[0].version_id;
        const qid = created.items[0].question_id;
        await safeBegin(c);
        await c.query(`DELETE FROM public.question_version_authoring WHERE version_id = $1`, [vid]);
        await c.query(`DELETE FROM public.question_options WHERE question_version_id = $1`, [vid]);
        await c.query(`DELETE FROM public.question_answers WHERE question_version_id = $1`, [vid]);
        await c.query(`DELETE FROM public.question_versions WHERE id = $1`, [vid]);
        await c.query(`DELETE FROM public.questions WHERE id = $1`, [qid]);
        await c.query(`DELETE FROM public.question_import_batches WHERE id = $1`, [created.batch_id]);
        await c.query('COMMIT');
        lines.push(`  INFO  IMP-3 committed then removed probe question ${qid.slice(0, 8)} / version ${vid.slice(0, 8)} / batch ${created.batch_id.slice(0, 8)}`);
      }
    }
  });

  // ---------------- Publish ----------------
  await test('PUB-1 publish v1 → revision v2 → publish: v1 SUPERSEDED, v2 PUBLISHED+current, question published', () =>
    rolledBack(async () => {
      const f = await fixture();
      const r = await importBatch(c, f, [mkItem(1)]);
      const v1 = r.items[0].version_id;
      const q = r.items[0].question_id;
      await reviewAndPublish(f, v1);
      const rev = (await c.query(`SELECT public.fn_create_question_revision($1, $2, $3::jsonb) AS r`, [q, f.actor, JSON.stringify(mkItem(2))])).rows[0].r;
      const pub2 = await reviewAndPublish(f, rev.version_id);
      const rows = (await c.query(`SELECT id, lifecycle_status, is_current FROM public.question_versions WHERE question_id = $1`, [q])).rows;
      const s1 = rows.find((x) => x.id === v1);
      const s2 = rows.find((x) => x.id === rev.version_id);
      assert(s1.lifecycle_status === 'SUPERSEDED' && !s1.is_current && s2.lifecycle_status === 'PUBLISHED' && s2.is_current, JSON.stringify(rows));
      assert(pub2.superseded_version_id === v1);
      assert((await c.query(`SELECT status FROM public.questions WHERE id = $1`, [q])).rows[0].status === 'published');
      const a = (await c.query(`SELECT reviewed_by, reviewed_at, authoring_metadata->'review_checklist' AS cl FROM public.question_version_authoring WHERE version_id = $1`, [rev.version_id])).rows[0];
      assert(a.reviewed_by === f.actor && a.reviewed_at && a.cl && a.cl.correct_key_verified === true, 'review record');
    }));
  await test('PUB-2 publish from DRAFT / approve without checklist / illegal transitions → error', () =>
    rolledBack(async () => {
      const f = await fixture();
      const v = (await importBatch(c, f, [mkItem(1)])).items[0].version_id;
      await expectError(`SELECT public.fn_publish_question_version($1, $2)`, [v, f.actor], 'QF_ILLEGAL_TRANSITION');
      await expectError(`SELECT public.fn_transition_question_version($1, 'APPROVED', $2, NULL, NULL)`, [v, f.actor], 'QF_ILLEGAL_TRANSITION');
      // REVIEW-STUDENT-FIXPACK (owner, 17 Dec 2026): even with all six checks confirmed, the DATABASE refuses a one-step
      // DRAFT → APPROVED; an admin's direct approve is the audited two-step (IN_REVIEW, then APPROVED) through the server
      await expectError(`SELECT public.fn_transition_question_version($1, 'APPROVED', $2, NULL, $3::jsonb)`, [v, f.actor, CHECKLIST], 'QF_ILLEGAL_TRANSITION');
      await c.query(`SELECT public.fn_transition_question_version($1, 'IN_REVIEW', $2, NULL, NULL)`, [v, f.actor]);
      await expectError(`SELECT public.fn_transition_question_version($1, 'APPROVED', $2, NULL, '{}'::jsonb)`, [v, f.actor], 'QF_CHECKLIST_REQUIRED');
      await expectError(`SELECT public.fn_transition_question_version($1, 'REJECTED', $2, NULL, NULL)`, [v, f.actor], 'QF_NOTES_REQUIRED');
    }));

  // ---------------- Immutability ----------------
  await test('IMM-1 published text/option/answer/authoring frozen; direct publish & lifecycle forgery blocked', () =>
    rolledBack(async () => {
      const f = await fixture();
      const r = await importBatch(c, f, [mkItem(1)]);
      const v = r.items[0].version_id;
      await reviewAndPublish(f, v);
      await expectError(`UPDATE public.question_versions SET question_text = 'tampered' WHERE id = $1`, [v], 'QF_IMMUTABLE_VERSION');
      await expectError(`UPDATE public.question_options SET option_text = 'tampered' WHERE question_version_id = $1`, [v], 'QF_IMMUTABLE_VERSION');
      await expectError(`UPDATE public.question_answers SET correct_option_key = 'A' WHERE question_version_id = $1`, [v], 'QF_IMMUTABLE_VERSION');
      await expectError(`DELETE FROM public.question_options WHERE question_version_id = $1`, [v], 'QF_IMMUTABLE_VERSION');
      await expectError(`UPDATE public.question_version_authoring SET review_notes = 'tampered' WHERE version_id = $1`, [v], 'QF_IMMUTABLE_VERSION');
      await expectError(`UPDATE public.question_version_authoring SET authoring_metadata = '{}'::jsonb WHERE version_id = $1`, [v], 'QF_IMMUTABLE_VERSION');
      await expectError(`DELETE FROM public.question_version_authoring WHERE version_id = $1`, [v], 'QF_IMMUTABLE_VERSION');
      await expectError(`UPDATE public.question_versions SET is_current = false WHERE id = $1`, [v], 'QF_IMMUTABLE_VERSION');
      const draft = await importBatch(c, f, [mkItem(7)]);
      await expectError(`UPDATE public.questions SET status = 'published' WHERE id = $1`, [draft.items[0].question_id], 'QF_PUBLICATION_VIOLATION');
      await expectError(`UPDATE public.question_versions SET lifecycle_status = 'PUBLISHED' WHERE id = $1`, [draft.items[0].version_id], 'QF_LIFECYCLE_VIOLATION');
      // FK cascade-style nulling of created_by on a frozen authoring row is allowed (auth user deletion).
      await c.query(`UPDATE public.question_version_authoring SET created_by = NULL WHERE version_id = $1`, [v]);
    }));

  // ---------------- Selection ----------------
  await test('SEL-1 drafts never selectable: mock_questions guard + practice-session generator', () =>
    rolledBack(async () => {
      const f = await fixture();
      const d = await importBatch(c, f, [mkItem(1)]);
      const draftV = d.items[0].version_id;
      // LIVE-REAL-ROW-WRITES: a QA fixture mock (gate QF1-DB) with one published fixture question takes the insert — was
      // "the first real mock_questions row"; 3 published fixture questions on the same topic make the probes below non-vacuous
      const mock = await qaFixtureMockWithQuestions(txq(), 'QF1-DB', f.actor, { count: 1, slugSuffix: 'sel1' });
      const pub = await qaBankQuestions(q, f.actor, 3, `${tag} SEL-1`);
      const pubVs = pub.map((x) => x.versionId);
      // control: a published fixture version IS accepted into the same mock section (undone), so the refusal below is real
      await c.query('SAVEPOINT ctl');
      await c.query(`INSERT INTO public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order) VALUES ($1, $2, $3, 99998)`, [mock.mockId, mock.sections[0].id, pubVs[0]]);
      await c.query('ROLLBACK TO SAVEPOINT ctl');
      await expectError(`INSERT INTO public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order) VALUES ($1, $2, $3, 99999)`, [mock.mockId, mock.sections[0].id, draftV], 'QF_UNPUBLISHED_VERSION_IN_TEST');
      // SECDEF-S2-2 (090): the practice generator is no longer client-callable — an authenticated caller gets 42501
      await c.query('SAVEPOINT p0');
      await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: f.actor, role: 'authenticated' })]);
      await c.query('SET LOCAL ROLE authenticated');
      let denied = 'ALLOWED';
      try { await c.query(`SELECT public.fn_generate_custom_practice_session('qf1-probe', 'MIXED', ARRAY[$1::uuid], 100, NULL)`, [f.topicId]); } catch (e) { denied = e.code; }
      await c.query('ROLLBACK TO SAVEPOINT p0');
      assert(denied === '42501', `practice generator as authenticated: ${denied} (want 42501 since 090)`);
      // Practice generator selection logic, as service_role with the same user claims (auth.uid() via JWT claims).
      await c.query('SAVEPOINT p');
      await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: f.actor, role: 'service_role' })]);
      await c.query('SET LOCAL ROLE service_role');
      const res = (await c.query(`SELECT public.fn_generate_custom_practice_session('qf1-probe', 'MIXED', ARRAY[$1::uuid], 100, NULL) AS r`, [f.topicId])).rows[0].r;
      await c.query('ROLLBACK TO SAVEPOINT p');
      const ids = (res && res.question_version_ids) || [];
      assert(!ids.includes(draftV), 'draft selected into practice session');
      // GATE-HYGIENE-1 / LIVE-REAL-ROW-WRITES: the topic is the QA fixture topic, which holds the 3 published fixtures of
      // this transaction — the topic probe must select ≥ 1 version now (was: may select nothing → WARN VACUOUS)
      assert(ids.length >= 1, `topic probe selected nothing although ${pubVs.length} published fixture questions are on the topic: ${JSON.stringify(res).slice(0, 160)}`);
      const nonPub = (await c.query(`SELECT count(*)::int n FROM public.question_versions WHERE id = ANY($1::uuid[]) AND NOT (lifecycle_status = 'PUBLISHED' AND is_current)`, [ids])).rows[0].n;
      assert(nonPub === 0, `${nonPub} non-published selected`);
      // a manual selection of the draft's question plus the 3 published fixture questions selects exactly those 3
      // versions, never the draft (was: "any 3 real published questions")
      const pubQs = pub.map((x) => x.questionId);
      await c.query('SAVEPOINT p2');
      await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: f.actor, role: 'service_role' })]);
      await c.query('SET LOCAL ROLE service_role');
      const man = (await c.query(`SELECT public.fn_generate_custom_practice_session('qf1-probe', 'MANUAL_SELECTION', '{}'::uuid[], 100, $1::uuid[]) AS r`, [[d.items[0].question_id, ...pubQs]])).rows[0].r;
      await c.query('ROLLBACK TO SAVEPOINT p2');
      const manIds = (man && man.question_version_ids) || [];
      assert(manIds.length === pubVs.length && pubVs.every((v) => manIds.includes(v)) && !manIds.includes(draftV), `manual selection: ${manIds.length} selected (want the ${pubVs.length} published fixtures), draft ${manIds.includes(draftV) ? 'SELECTED' : 'excluded'}`);
    }));

  // ---------------- RLS (SQL role simulation with real draft rows) ----------------
  await test('RLS-SQL anon: no versions/options at all (146), no answers, no authoring, no draft mappings; published mappings readable', () =>
    rolledBack(async () => {
      const f = await fixture();
      const d = await importBatch(c, f, [mkItem(1)]);
      const v = d.items[0].version_id;
      const q = d.items[0].question_id;
      // EXAM-QUESTION-LINK-1 (158): the exam is on the question row; exam_question_mappings is no longer written
      const mapsAfterPublish = f.examColumn ? 0 : 1;
      if (f.examColumn) {
        const own = (await c.query(`SELECT exam_id FROM public.questions WHERE id = $1`, [q])).rows[0];
        assert(own && own.exam_id === f.examId, 'the imported question does not carry its exam (158)');
      }
      for (const role of ['anon', 'authenticated']) {
        // PAY-1 B2b (146, owner GO 2026-11-15, D2): clients read NO version / option directly (draft or published) —
        // content reaches them only through the server
        assert(await unreadable(role, `SELECT count(*)::int n FROM public.question_versions WHERE id = $1`, [v]), `${role} reads question_versions (DRAFT)`);
        assert(await unreadable(role, `SELECT count(*)::int n FROM public.question_options WHERE question_version_id = $1`, [v]), `${role} reads question_options (DRAFT)`);
        // SECURITY-HARDENING 167: anon has no SELECT on exam_question_mappings any more (42501) — unreadable either way
        assert(await unreadable(role, `SELECT count(*)::int n FROM public.exam_question_mappings WHERE question_id = $1`, [q]), `${role} sees draft mapping`);
        assert(await unreadable(role, `SELECT count(*)::int n FROM public.question_answers`), `${role} reads answers`);
        await c.query('SAVEPOINT a');
        let denied = false;
        try {
          await c.query(`SET LOCAL ROLE ${role}`);
          await c.query(`SELECT count(*) FROM public.question_version_authoring`);
        } catch (e) {
          denied = e.code === '42501';
        }
        await c.query('ROLLBACK TO SAVEPOINT a');
        assert(denied, `${role} can read question_version_authoring`);
      }
      // Publish it: version/options/mapping become readable, answers & authoring still not.
      await reviewAndPublish(f, v);
      // PAY-1 B2b (146): published content is not directly readable either (served by the server only)
      assert(await denied('anon', `SELECT count(*)::int n FROM public.question_versions WHERE id = $1`, [v]), 'anon reads a PUBLISHED version directly');
      assert(await denied('anon', `SELECT count(*)::int n FROM public.question_options WHERE question_version_id = $1`, [v]), 'anon reads PUBLISHED options directly');
      // SECURITY-HARDENING 167: with no mapping row (158) anon must not see one — 0 rows, or 42501 once 167 revoked its SELECT
      assert(mapsAfterPublish === 0
        ? await unreadable('anon', `SELECT count(*)::int n FROM public.exam_question_mappings WHERE question_id = $1`, [q])
        : (await asRole('anon', `SELECT count(*)::int n FROM public.exam_question_mappings WHERE question_id = $1`, [q])).rows[0].n === mapsAfterPublish, `published mapping rows visible to anon ≠ ${mapsAfterPublish}`);
      assert(await unreadable('anon', `SELECT count(*)::int n FROM public.question_answers WHERE question_version_id = $1`, [v]), 'anon reads answer of published');
    }));
  await test('A1-DB question_versions exposes no authoring/review columns', async () => {
    const cols = (await c.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='question_versions'`)).rows.map((r) => r.column_name);
    const forbidden = ['origin', 'contract_version', 'context_hash', 'authoring_metadata', 'import_batch_id', 'created_by', 'reviewed_by', 'reviewed_at', 'review_notes'];
    assert(forbidden.every((f) => !cols.includes(f)), `found: ${forbidden.filter((f) => cols.includes(f))}`);
    assert(cols.includes('lifecycle_status') && cols.includes('content_checksum'));
  });
  // Amended by QB-KEY-1 to decision #54 (least privilege; architect ruling 2026-10-17). Previously every function had to be
  // SECURITY DEFINER with search_path exactly 'public, pg_temp'. Now:
  //   - search_path pinned to '' or 'public, pg_temp' (unpinned or anything else → FAIL);
  //   - SECURITY DEFINER required iff a client role (anon / authenticated / PUBLIC) has EXECUTE; INVOKER only without one;
  //   - not executable by anon / authenticated (unchanged) and not by PUBLIC (new).
  await test('SEC-DB all QF functions (#54): search_path pinned (\'\' or public, pg_temp); DEFINER required iff a client role has EXECUTE; not executable by anon/authenticated/PUBLIC', async () => {
    const rows = (await c.query(`SELECT p.proname, p.prosecdef, p.proconfig,
        has_function_privilege('anon', p.oid, 'EXECUTE') anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_x,
        has_function_privilege('public', p.oid, 'EXECUTE') public_x
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND (p.proname LIKE 'fn_qf_%' OR p.proname IN ('fn_question_stem_checksum','fn_import_question_drafts','fn_update_question_draft','fn_create_question_revision','fn_transition_question_version','fn_publish_question_version'))`)).rows;
    assert(rows.length >= 12, `found ${rows.length}`);
    rows.forEach((r) => {
      assert((r.proconfig || []).some((x) => x === 'search_path=public, pg_temp' || x === 'search_path=""'), `${r.proname} search_path not pinned to '' or public, pg_temp`);
      if (r.anon_x || r.auth_x || r.public_x) assert(r.prosecdef, `${r.proname} client-executable but not SECURITY DEFINER`);
      assert(!r.anon_x && !r.auth_x, `${r.proname} executable by anon/authenticated`);
      assert(!r.public_x, `${r.proname} executable by PUBLIC`);
    });
  });

  // ---------------- RLS via the public API (anon / publishable key) ----------------
  const anonKey = env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  if (anonKey) {
    await test('RLS-API anon client: no versions / options / mock questions / mock tests at all (146), no answers, no authoring, no batches', async () => {
      // supabase-js realtime needs a WebSocket global on Node < 22 (same stub as the other suites; realtime unused).
      if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};
      const { createClient } = require('@supabase/supabase-js');
      const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
      // GATE-HYGIENE-1: each "not readable" probe is only meaningful if such rows exist. LIVE-REAL-ROW-WRITES: after
      // CONTENT-PURGE-1 there may be no COMMITTED question rows at all, and the REST API sees committed rows only — this
      // suite commits nothing for it (the owner's rule: fixtures live in rolled-back transactions). So the non-vacuous
      // proof is the rolled-back fixture probe below: one QA fixture draft (version + options + answer + authoring row +
      // import batch) exists, the owner sees each, and the anon role — the role PostgREST switches to for this key, same
      // grants, same RLS — reads none of them. The REST probes keep proving the API path itself (42501 / nothing returned).
      const exist = (await c.query(`SELECT (SELECT count(*)::int FROM public.question_versions WHERE lifecycle_status NOT IN ('PUBLISHED', 'SUPERSEDED')) drafts,
          (SELECT count(*)::int FROM public.question_answers) answers, (SELECT count(*)::int FROM public.question_version_authoring) authoring,
          (SELECT count(*)::int FROM public.question_import_batches) batches`)).rows[0];
      const fx = await rolledBack(async () => {
        const f = await fixture();
        const d = await importBatch(c, f, [mkItem(61)]);
        const v = d.items[0].version_id;
        const own = (await c.query(`SELECT (SELECT count(*)::int FROM public.question_versions WHERE id = $1 AND lifecycle_status = 'DRAFT') drafts,
            (SELECT count(*)::int FROM public.question_options WHERE question_version_id = $1) options,
            (SELECT count(*)::int FROM public.question_answers WHERE question_version_id = $1) answers,
            (SELECT count(*)::int FROM public.question_version_authoring WHERE version_id = $1) authoring,
            (SELECT count(*)::int FROM public.question_import_batches WHERE id = $2) batches`, [v, d.batch_id])).rows[0];
        assert(own.drafts === 1 && own.options === 4 && own.answers === 1 && own.authoring === 1 && own.batches === 1, `fixture rows as the owner: ${JSON.stringify(own)} (want 1 / 4 / 1 / 1 / 1)`);
        const probes = {
          drafts: [`SELECT count(*)::int n FROM public.question_versions WHERE id = $1`, [v]],
          options: [`SELECT count(*)::int n FROM public.question_options WHERE question_version_id = $1`, [v]],
          answers: [`SELECT count(*)::int n FROM public.question_answers WHERE question_version_id = $1`, [v]],
          authoring: [`SELECT count(*)::int n FROM public.question_version_authoring WHERE version_id = $1`, [v]],
          batches: [`SELECT count(*)::int n FROM public.question_import_batches WHERE id = $1`, [d.batch_id]],
        };
        const seen = [];
        for (const [k, [sql, params]] of Object.entries(probes)) {
          await c.query('SAVEPOINT anonclaims');
          await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'anon' })]);
          const hidden = await unreadable('anon', sql, params);
          await c.query('ROLLBACK TO SAVEPOINT anonclaims');
          if (!hidden) seen.push(k);
        }
        assert(seen.length === 0, `anon (PostgREST role) reads fixture ${seen.join(', ')}`);
        return Object.keys(probes).length;
      });
      for (const [k, n] of Object.entries(exist)) if (n === 0) lines.push(`  INFO  RLS-API ${k}: 0 committed rows — the REST probe returns nothing either way; the rolled-back fixture probe (${fx} kinds, anon role) is the proof`);
      // PAY-1 B2b (146, owner GO 2026-11-15, D2): the anon API reads NO question / mock content directly (draft or
      // published) — refused outright (42501); content reaches visitors only through the server / the 145 public reads
      for (const t of ['question_versions', 'question_options', 'mock_questions', 'mock_tests']) {
        const r = await anon.from(t).select('id').limit(1);
        assert(r.error && r.error.code === '42501', `anon API reads ${t}: ${r.error ? r.error.code : `${r.data.length} row(s)`}`);
      }
      const ans = await anon.from('question_answers').select('question_version_id').limit(1);
      assert(ans.error || ans.data.length === 0, 'answers readable');
      const auth = await anon.from('question_version_authoring').select('version_id').limit(1);
      assert(auth.error || auth.data.length === 0, 'authoring readable');
      const batches = await anon.from('question_import_batches').select('id').limit(1);
      assert(batches.error || batches.data.length === 0, 'batches readable');
    });
  } else {
    // GATE-HYGIENE-1: a missing key must not turn the anon RLS proof into a silent skip
    await test('RLS-API anon client (requires the publishable / anon key)', async () => { throw new Error('no publishable/anon key in .env.local — the anon RLS proof cannot run'); });
  }

  let after = {};
  try { after = await leftovers(c, suiteActor, suiteStart); } catch (e) { after = null; }
  await test('BASE-1 nothing left behind: 0 tagged versions / options, 0 probe sessions, 0 batches / attempts / mistakes by the suite actor', async () => {
    assert(after, 'leftover counts could not be read after the suite (connection lost)');
    const bad = Object.entries(after).filter(([, n]) => n !== 0);
    assert(bad.length === 0 && Object.values(before).every((n) => n === 0), `left behind: ${JSON.stringify({ before, after })}`);
  });

  await c.end().catch(() => undefined);
  if (connLost.length) { failed++; lines.push(`  FAIL  CONN a DB connection was lost during the suite — results incomplete\n        ${connLost.join('; ')}`); }
  console.log(lines.join('\n'));
  console.log('Left behind by the suite (before → after):');
  Object.keys(before).forEach((t) => console.log(`  ${t}: ${before[t]} → ${after ? after[t] : '?'}`));
  console.log(`\nQF-1 DB suite: ${passed}/${passed + failed} passed`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => {
  console.error('Suite crashed:', redact(e && e.message ? e.message : e));
  process.exit(1);
});
