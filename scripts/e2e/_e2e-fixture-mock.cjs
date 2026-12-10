#!/usr/bin/env node
/**
 * E2E-FIXTURE-MOCK (owner decision E2, 2026-12-10; LIVE-REAL-ROW-WRITES before CONTENT-PURGE-1) — the ONE committed QA
 * fixture mock of a live-journeys run. The owner deletes every question, mock, attempt, result and Mistake Vault row, so
 * the journeys (JOURNEY, LINEAGE, DRILL1, STUDENT-DRILL, FIXTURE, SMOKE-STUDENT-MISTAKE ×3, VAULT-HEALTH) no longer use
 * a real mock: each run builds its own at the start and deletes it at the end.
 *
 *   create  ONE committed transaction (safeBegin … COMMIT): scripts/live/_qa-mock.cjs qaFixtureMockWithQuestions(q,
 *           'E2E-JOURNEY', <qa-admin id>, { count: 12, sections: 2, publish: true, isFree: true, slugSuffix: <run tag> })
 *           — 12 bank questions (2 sections × 6: the journey answers Q1–Q6 of section 1, 3 wrong → LINEAGE's 3
 *           occurrences / 3 vault rows; the smoke fixture answers Q1–Q5, 2 wrong), PUBLISHED, on the INACTIVE QA exam
 *           (qa-syllabus-test) under an INACTIVE template, mock slug qa-fixture-run-e2e-journey-<tag>: fn_public_mock_counts
 *           / fn_public_exam_mocks (145) never list it (inactive template + the qa-fixture-run- slug filter), /mock-tests
 *           lists active templates of active exams only. Explicit FREE access policy (trg_mock_tests_default_access writes
 *           it for is_free; create re-asserts it). Refuses when an earlier E2E-JOURNEY fixture is still there (the gate's
 *           cycle year / template slug are fixed: sweep first). Writes the state file (run tag + mock id, mode 0600) and,
 *           in CI, E2E_MOCK_ID / E2E_FIXTURE_RUN to $GITHUB_ENV.
 *   delete [--run <tag>]   ONE committed transaction: exactly that run's rows, bottom-up (deleteRunRows). Default run =
 *           the state file's. A run that is already gone → exit 0 ("nothing to delete").
 *   sweep [--older-than <minutes>] [--dry-run]   the same delete for every E2E-JOURNEY fixture mock created more than
 *           <minutes> (default 120) ago — a run killed before its delete — plus ONE QA_FIXTURE_SWEEP audit row.
 *
 * QA-fixture proof before ANY delete (fixtureMockProblem / fixtureQuestionProblem; a failure rolls everything back):
 *   the mock slug starts with qa-fixture-run-e2e-journey- and carries a valid run tag; its template is
 *   qa-fixture-run-e2e-journey-template, INACTIVE, on the QA exam (assertQaExam + slug qa-syllabus-test); every question of
 *   the mock is on the permanent QA fixture bank topic (166), on the QA exam, with the run's stem tag
 *   ("E2E-JOURNEY <tag> <n> …"), and in no other mock; every user with an attempt / occurrence / vault / practice /
 *   bookmark row on it is a permanent QA identity (docs/testing/QA_IDENTITIES.md). Any other row → refused.
 *
 * Delete order (deleteRunRows): occurrences → vault → practice answers → bookmarks → section results → test results →
 *   attempts (attempt_answers / attempt_proctor_events cascade) → mock_questions → mock_sections → the mock's access
 *   policy → mock_tests → (when no other mock uses them) template → pattern → cycle → the questions. Before each parent
 *   delete every remaining foreign-key reference is counted (catalog-driven): an unexpected one → refused, by table name.
 *
 * QUESTIONS CANNOT BE DELETED (trg_qf_question_version_integrity, 063: a PUBLISHED / SUPERSEDED / IN_REVIEW / APPROVED
 *   version raises QF_IMMUTABLE_VERSION on DELETE — no exemption, app.qf_lifecycle_write does not apply to DELETE; the
 *   same for question_options / question_answers (trg_qf_question_*_integrity) and question_version_authoring). No
 *   sanctioned delete path exists, and this script never disables a trigger. The questions are therefore ARCHIVED
 *   (questions.status = 'archived', the path migration 088 used for the CA-4 fixtures; trg_qf_question_publication_guard
 *   only guards a change TO 'published') — invisible to practice / mocks / counts, kept on the internal bank topic.
 *   Once migration 167 is applied, public.fn_qa_fixture_purge_questions(uuid[], text) exists: the questions are archived
 *   FIRST, then purged (purgeOrArchiveQuestions) — the function deletes only archived, unreferenced questions of the QA
 *   exam on a QA fixture topic (is_qa_fixture). The purge runs in a SAVEPOINT: a refusal (e.g. a reference the run did
 *   not create) rolls back to it and the questions stay archived; the run's other deletes are kept.
 *
 * Every SQL write is pinned to bound ids (LIVE-WRITE-SCOPE, scripts/lib/write-scope-scan.cjs). SAFE-NET: output masked.
 * CLI: node scripts/e2e/_e2e-fixture-mock.cjs create | delete [--run <tag>] | sweep [--older-than 120] [--dry-run]
 *      node scripts/e2e/_e2e-fixture-mock.cjs with -- <command …>   a manual local run: create, the command with E2E_MOCK_ID,
 *      then the delete in `finally` (also when the command fails) — CI does the same with steps (delete: if: always())
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { safeBegin } = require('../db/live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN (timeouts + rollback on stop)
const { QA_EXAM, assertQaExam } = require('../live/_qa-exam-guard.cjs');
const { permanentIdentityEmails } = require('../qa/qa-identity-guard.cjs');

const GATE = 'E2E-JOURNEY';
const MOCK_PREFIX = 'qa-fixture-run-e2e-journey-';
const TEMPLATE_SLUG = 'qa-fixture-run-e2e-journey-template';
const CYCLE_YEAR = 2050; // scripts/live/_qa-mock.cjs CYCLE_YEARS['E2E-JOURNEY']
const COUNT = 12;
const SECTIONS = 2;
const ADMIN_EMAIL = 'qa-admin@courage-library.test';
const SWEEP_ACTOR = 'qa-fixture-sweeper@courage-library.test';
const DEFAULT_OLDER_THAN = 120;
const TAG_RX = /^[a-z0-9]{4,20}$/;
const PURGE_FN = 'public.fn_qa_fixture_purge_questions(uuid[], text)';

const statePath = () => process.env.E2E_FIXTURE_STATE || path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'e2e-fixture-mock.json');
const newRunTag = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, 20);
const tagOfSlug = (slug) => (String(slug || '').startsWith(MOCK_PREFIX) ? String(slug).slice(MOCK_PREFIX.length) : null);
const stemPrefix = (tag) => `${GATE} ${tag} `;

/** null when the mock row (+ its template and exam) is this run's QA fixture, else the reason. Pure. */
function fixtureMockProblem(m, tag) {
  if (!m) return 'mock not found';
  if (!TAG_RX.test(String(tag || ''))) return 'bad run tag';
  if (m.slug !== MOCK_PREFIX + tag) return `mock slug "${m.slug}" is not ${MOCK_PREFIX}<tag>`;
  if (m.template_slug !== TEMPLATE_SLUG) return `template "${m.template_slug}" is not the E2E-JOURNEY fixture template`;
  if (m.template_active !== false) return 'the template is ACTIVE (a fixture template is always inactive)';
  if (m.exam_slug !== QA_EXAM) return `exam "${m.exam_slug}" is not the QA exam`;
  if (m.is_dynamic === true) return 'a dynamic mock is never a fixture';
  return null;
}

/** null when the question row is a QA fixture question of this run, else the reason. Pure. */
function fixtureQuestionProblem(r, { bankTopic, qaExamId, tag }) {
  if (!r) return 'question not found';
  if (r.topic !== bankTopic) return 'not on the QA fixture bank topic (166)';
  if (r.exam !== qaExamId) return 'not on the QA exam';
  if (!(Number(r.versions) >= 1) || Number(r.tagged) !== Number(r.versions)) return `a version stem lacks the run tag "${stemPrefix(tag).trim()}"`;
  if (Number(r.other_mocks) !== 0) return 'used by another mock';
  return null;
}

/** null when every user e-mail is a permanent QA identity, else the reason (no e-mail printed). Pure. */
function usersProblem(emails, allowed = permanentIdentityEmails()) {
  const bad = emails.filter((e) => !e || !allowed.includes(String(e).toLowerCase()));
  return bad.length ? `${bad.length} user(s) with rows on the fixture are not permanent QA identities` : null;
}

const quoteIdent = (s) => `"${String(s).replace(/"/g, '""')}"`;

/** every single-column FK into public.<table> with rows still pointing at ids (except `skip` tables) → ['tbl.col=n'] */
async function remainingRefs(q, table, ids, skip = []) {
  if (!ids.length) return [];
  const fks = await q(`select cl.relname tbl, a.attname col from pg_constraint con
      join pg_class cl on cl.oid = con.conrelid join pg_namespace n on n.oid = cl.relnamespace
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
     where con.contype = 'f' and con.confrelid = $1::regclass and array_length(con.conkey, 1) = 1 and n.nspname = 'public'`, [`public.${table}`]);
  const out = [];
  for (const f of fks) {
    if (skip.includes(f.tbl)) continue;
    const [{ n }] = await q(`select count(*)::int n from public.${quoteIdent(f.tbl)} where ${quoteIdent(f.col)}::text = any($1::text[])`, [ids.map(String)]);
    if (n) out.push(`${f.tbl}.${f.col}=${n}`);
  }
  return out;
}

async function assertNoRefs(q, table, ids, skip) {
  const left = await remainingRefs(q, table, ids, skip);
  if (left.length) throw new Error(`E2E_FIXTURE_REFUSED: unexpected rows still reference ${table}: ${left.join(', ')}`);
}

async function qaContext(q) {
  const [ex] = await q(`select id::text id from public.exams where slug = $1`, [QA_EXAM]);
  if (!ex) throw new Error(`the QA exam (${QA_EXAM}) is missing`);
  await assertQaExam(q, ex.id);
  const { qaBankTopic } = require('../live/_qa-mock.cjs');
  return { qaExamId: ex.id, bankTopic: await qaBankTopic(q) };
}

/** archive the run's fixture questions, then (migration 167 applied) purge them; a refused purge keeps the archive */
async function purgeOrArchiveQuestions(q, ids, reason) {
  if (!ids.length) return { archived: 0, purged: 0 };
  const n = (await q(`update public.questions set status = 'archived', updated_at = now()
      where id = any($1::uuid[]) and status <> 'archived' returning id`, [ids])).length;
  const [{ fn }] = await q(`select to_regprocedure($1) is not null fn`, [PURGE_FN]);
  if (!fn) return { archived: n, purged: 0 };
  await q('SAVEPOINT qa_fixture_purge');
  try {
    const [{ r }] = await q(`select public.fn_qa_fixture_purge_questions($1::uuid[], $2) r`, [ids, reason]);
    await q('RELEASE SAVEPOINT qa_fixture_purge');
    return { archived: n, purged: Number((r && r.purged) || 0) };
  } catch (e) {
    await q('ROLLBACK TO SAVEPOINT qa_fixture_purge');
    console.log(`WARN  QA fixture purge refused — the questions stay archived (${String(e.message).slice(0, 160)})`);
    return { archived: n, purged: 0, purgeRefused: true };
  }
}

/**
 * Inside the CALLER's open transaction: deletes exactly run `tag`'s fixture rows (see the header), after proving every
 * one is QA fixture data. `q(sql, params) → rows`. Returns counts, or { found: false } when the run's mock is gone.
 */
async function deleteRunRows(q, tag, ctx = null) {
  if (!TAG_RX.test(String(tag || ''))) throw new Error('E2E_FIXTURE_REFUSED: bad run tag');
  const { qaExamId, bankTopic } = ctx || (await qaContext(q));
  const [m] = await q(`select m.id::text id, m.slug, m.is_dynamic, t.id::text template_id, t.slug template_slug, t.is_active template_active,
         t.exam_id::text exam_id, t.exam_cycle_id::text cycle_id, t.pattern_id::text pattern_id, e.slug exam_slug
      from public.mock_tests m join public.mock_templates t on t.id = m.template_id join public.exams e on e.id = t.exam_id
     where m.slug = $1`, [MOCK_PREFIX + tag]);
  if (!m) return { found: false };
  const pm = fixtureMockProblem(m, tag);
  if (pm) throw new Error(`E2E_FIXTURE_REFUSED: ${pm}`);
  await assertQaExam(q, m.exam_id);

  const qs = await q(`select x.qid::text id, q.canonical_topic_id::text topic, to_jsonb(q) ->> 'exam_id' exam,
         (select count(*)::int from public.question_versions v where v.question_id = x.qid) versions,
         (select count(*)::int from public.question_versions v where v.question_id = x.qid and v.question_text like $2 || '%') tagged,
         (select count(*)::int from public.mock_questions o join public.question_versions ov on ov.id = o.question_version_id
           where ov.question_id = x.qid and o.mock_test_id <> $1::uuid) other_mocks
      from (select distinct qv.question_id qid from public.mock_questions mq join public.question_versions qv on qv.id = mq.question_version_id
             where mq.mock_test_id = $1::uuid) x join public.questions q on q.id = x.qid`, [m.id, stemPrefix(tag)]);
  for (const r of qs) {
    const p = fixtureQuestionProblem(r, { bankTopic, qaExamId, tag });
    if (p) throw new Error(`E2E_FIXTURE_REFUSED: question ${r.id.slice(0, 8)}: ${p}`);
  }
  const qids = qs.map((r) => r.id);
  const vids = (await q(`select id::text id from public.question_versions where question_id = any($1::uuid[])`, [qids])).map((r) => r.id);
  const aids = (await q(`select id::text id from public.test_attempts where mock_test_id = $1::uuid`, [m.id])).map((r) => r.id);
  const aaids = (await q(`select id::text id from public.attempt_answers where attempt_id = any($1::uuid[])`, [aids])).map((r) => r.id);

  const users = await q(`select u.email from (
        select user_id from public.test_attempts where id = any($1::uuid[])
        union select user_id from public.user_mistake_occurrences where question_id = any($2::uuid[]) or attempt_answer_id = any($3::uuid[])
        union select user_id from public.user_mistake_vault where question_id = any($2::uuid[])
        union select user_id from public.practice_answers where question_id = any($2::uuid[])
        union select user_id from public.user_question_bookmarks where question_id = any($2::uuid[])) x
      left join auth.users u on u.id = x.user_id`, [aids, qids, aaids]);
  const pu = usersProblem(users.map((u) => u.email));
  if (pu) throw new Error(`E2E_FIXTURE_REFUSED: ${pu}`);

  const n = {};
  const del = async (label, sql, params) => { n[label] = (await q(`${sql} returning 1`, params)).length; };
  await del('user_mistake_occurrences', `delete from public.user_mistake_occurrences where question_id = any($1::uuid[]) or attempt_answer_id = any($2::uuid[])`, [qids, aaids]);
  await del('user_mistake_vault', `delete from public.user_mistake_vault where question_id = any($1::uuid[])`, [qids]);
  await del('practice_answers', `delete from public.practice_answers where question_id = any($1::uuid[])`, [qids]);
  await del('user_question_bookmarks', `delete from public.user_question_bookmarks where question_id = any($1::uuid[])`, [qids]);
  await del('section_results', `delete from public.section_results where test_result_id in (select id from public.test_results where attempt_id = any($1::uuid[]) or mock_test_id = $2::uuid)`, [aids, m.id]);
  await del('test_results', `delete from public.test_results where attempt_id = any($1::uuid[]) or mock_test_id = $2::uuid`, [aids, m.id]);
  await assertNoRefs(q, 'test_attempts', aids, ['attempt_answers', 'attempt_proctor_events']); // both ON DELETE CASCADE
  await del('test_attempts', `delete from public.test_attempts where id = any($1::uuid[]) and mock_test_id = $2::uuid`, [aids, m.id]);
  await del('mock_questions', `delete from public.mock_questions where mock_test_id = $1::uuid`, [m.id]);
  const sids = (await q(`select id::text id from public.mock_sections where mock_test_id = $1::uuid`, [m.id])).map((r) => r.id);
  await assertNoRefs(q, 'mock_sections', sids);
  await del('mock_sections', `delete from public.mock_sections where mock_test_id = $1::uuid`, [m.id]);
  await del('access_policies', `delete from public.access_policies where item_kind = 'MOCK_TEST' and item_key = $1`, [m.id]);
  await assertNoRefs(q, 'mock_tests', [m.id]);
  await del('mock_tests', `delete from public.mock_tests where id = $1::uuid and slug = $2`, [m.id, m.slug]);
  // the gate's template / pattern / cycle: only when no other mock / template / pattern still uses them
  n.mock_templates = 0; n.exam_patterns = 0; n.exam_cycles = 0;
  const [{ c: others }] = await q(`select count(*)::int c from public.mock_tests where template_id = $1::uuid`, [m.template_id]);
  if (others === 0) {
    await assertNoRefs(q, 'mock_templates', [m.template_id]);
    await del('mock_templates', `delete from public.mock_templates where id = $1::uuid and slug = $2 and not is_active`, [m.template_id, TEMPLATE_SLUG]);
    const [{ c: pUse }] = await q(`select count(*)::int c from public.mock_templates where pattern_id = $1::uuid`, [m.pattern_id]);
    if (pUse === 0) {
      await assertNoRefs(q, 'exam_patterns', [m.pattern_id]);
      await del('exam_patterns', `delete from public.exam_patterns where id = $1::uuid and exam_cycle_id = $2::uuid`, [m.pattern_id, m.cycle_id]);
    }
    const [{ c: cUse }] = await q(`select (select count(*) from public.exam_patterns where exam_cycle_id = $1::uuid)
        + (select count(*) from public.mock_templates where exam_cycle_id = $1::uuid) c`, [m.cycle_id]);
    if (Number(cUse) === 0) {
      await assertNoRefs(q, 'exam_cycles', [m.cycle_id]);
      await del('exam_cycles', `delete from public.exam_cycles where id = $1::uuid and exam_id = $2::uuid and cycle_year = $3`, [m.cycle_id, qaExamId, CYCLE_YEAR]);
    }
  }
  // the questions: the mock_questions / attempt_answers / occurrences of their versions are gone (above) → archived / purged
  n.question_versions = vids.length;
  const qr = await purgeOrArchiveQuestions(q, qids, `E2E-JOURNEY fixture run ${tag}`);
  return { found: true, tag, mockId: m.id, questions: qids.length, ...qr, ...n };
}

/** Inside the caller's open transaction: every E2E-JOURNEY fixture run older than the limit → deleteRunRows + ONE audit row */
async function sweepRuns(q, { olderThanMinutes = DEFAULT_OLDER_THAN, actorEmail = SWEEP_ACTOR } = {}) {
  if (!(Number.isInteger(olderThanMinutes) && olderThanMinutes >= 0)) throw new Error('sweep: --older-than must be a whole number of minutes');
  const doomed = await q(`select m.slug from public.mock_tests m where m.slug like $1 and m.created_at < now() - make_interval(mins => $2)
      order by m.created_at`, [`${MOCK_PREFIX}%`, olderThanMinutes]);
  if (!doomed.length) return [];
  const ctx = await qaContext(q);
  const out = [];
  for (const d of doomed) {
    const tag = tagOfSlug(d.slug);
    if (!TAG_RX.test(String(tag))) throw new Error('E2E_FIXTURE_REFUSED: a qa-fixture-run-e2e-journey- mock with a malformed run tag');
    out.push(await deleteRunRows(q, tag, ctx));
  }
  await q(`insert into public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
      values (null, $1, 'QA_FIXTURE_SWEEP', 'mock_test', null, jsonb_build_object('runs', $2::jsonb, 'mocks', $3::int, 'questions_archived', $4::int, 'questions_purged', $5::int), null, $6)`,
  [actorEmail, JSON.stringify(out.map((r) => r.tag)), out.length, out.reduce((s, r) => s + (r.archived || 0), 0), out.reduce((s, r) => s + (r.purged || 0), 0),
    `E2E-JOURNEY fixture mocks older than ${olderThanMinutes} min (a run that did not clean up)`]);
  return out;
}

/** create, inside the caller's open transaction: refuses a leftover fixture, builds the mock, asserts it is hidden + FREE */
async function createRunRows(q, tag) {
  if (!TAG_RX.test(String(tag || ''))) throw new Error('E2E_FIXTURE_REFUSED: bad run tag');
  const [left] = await q(`select (select count(*)::int from public.mock_tests where slug like $1) mocks,
      (select count(*)::int from public.mock_templates where slug = $2) templates`, [`${MOCK_PREFIX}%`, TEMPLATE_SLUG]);
  if (left.mocks || left.templates) {
    throw new Error(`E2E_FIXTURE_LEFTOVER: ${left.mocks} earlier E2E-JOURNEY fixture mock(s) / ${left.templates} template(s) still exist — `
      + 'their delete did not run; the sweep removes them after 2 h, or run: node scripts/e2e/_e2e-fixture-mock.cjs sweep --older-than 0');
  }
  const [adm] = await q(`select id::text id from auth.users where email = $1`, [ADMIN_EMAIL]);
  if (!adm) throw new Error('the QA admin identity is missing (it is the actor of the fixture questions)');
  const { qaFixtureMockWithQuestions } = require('../live/_qa-mock.cjs');
  const fx = await qaFixtureMockWithQuestions(q, GATE, adm.id, { count: COUNT, sections: SECTIONS, publish: true, isFree: true, slugSuffix: tag });
  // explicit FREE policy (trg_mock_tests_default_access already wrote it for is_free = true; never a PRO fixture)
  await q(`insert into public.access_policies (item_kind, item_key, tier) values ('MOCK_TEST', $1, 'FREE') on conflict (item_kind, item_key) do nothing`, [fx.mockId]);
  const [chk] = await q(`select m.status, m.is_dynamic, t.is_active, t.slug tslug,
         (select tier from public.access_policies where item_kind = 'MOCK_TEST' and item_key = m.id::text) tier,
         (select count(*)::int from public.mock_questions where mock_test_id = m.id) n_q
      from public.mock_tests m join public.mock_templates t on t.id = m.template_id where m.id = $1::uuid`, [fx.mockId]);
  const bad = [];
  if (chk.status !== 'published') bad.push(`status ${chk.status}`);
  if (chk.is_active !== false) bad.push('template active');
  if (chk.tslug !== TEMPLATE_SLUG) bad.push('template slug');
  if (chk.tier !== 'FREE') bad.push(`tier ${chk.tier}`);
  if (chk.n_q !== COUNT) bad.push(`${chk.n_q} questions`);
  if (fx.slug !== MOCK_PREFIX + tag) bad.push('mock slug');
  if (bad.length) throw new Error(`E2E_FIXTURE_CREATE: the built mock is not the expected hidden FREE fixture (${bad.join(', ')})`);
  return { tag, mockId: fx.mockId, slug: fx.slug, questions: fx.questions.length };
}

function writeState(state) {
  const p = statePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(state), { mode: 0o600 });
  if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, `E2E_MOCK_ID=${state.mockId}\nE2E_FIXTURE_RUN=${state.tag}\n`);
  return p;
}
function readState() {
  try { return JSON.parse(fs.readFileSync(statePath(), 'utf8')); } catch { return null; }
}

module.exports = {
  GATE, MOCK_PREFIX, TEMPLATE_SLUG, CYCLE_YEAR, COUNT, SECTIONS, TAG_RX, DEFAULT_OLDER_THAN, PURGE_FN,
  statePath, newRunTag, tagOfSlug, stemPrefix, fixtureMockProblem, fixtureQuestionProblem, usersProblem,
  remainingRefs, purgeOrArchiveQuestions, deleteRunRows, sweepRuns, createRunRows, writeState, readState,
};

/** one CLI action in its own transaction on a fresh connection; returns true on success (FAIL line printed otherwise) */
async function runAction(cmd, { tag = null, dry = false, olderThan = DEFAULT_OLDER_THAN } = {}) {
  const { Client } = require('pg');
  const { dbTarget, redactor } = require('../db/_db-env.cjs');
  const target = dbTarget();
  const red = redactor(target);
  const c = new Client(target.pg);
  c.on('error', () => {});
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  try {
    await safeBegin(c);
    if (cmd === 'create') {
      const r = await createRunRows(q, tag);
      await c.query('COMMIT');
      writeState({ tag: r.tag, mockId: r.mockId, createdAt: new Date().toISOString() });
      console.log(`PASS  E2E-FIXTURE-CREATE committed: run ${r.tag}, mock ${r.mockId.slice(0, 8)} (${r.questions} questions, published, FREE, inactive template on ${QA_EXAM})`);
      return r;
    }
    if (cmd === 'delete') {
      const r = await deleteRunRows(q, tag);
      await c.query(dry ? 'ROLLBACK' : 'COMMIT');
      if (!r.found) console.log(`PASS  E2E-FIXTURE-DELETE run ${tag}: already gone`);
      else console.log(`PASS  E2E-FIXTURE-DELETE ${dry ? 'DRY-RUN (rolled back)' : 'committed'}: run ${tag} — ${JSON.stringify({ ...r, mockId: r.mockId.slice(0, 8) })}`);
      return r;
    }
    const out = await sweepRuns(q, { olderThanMinutes: olderThan });
    await c.query(dry ? 'ROLLBACK' : 'COMMIT');
    console.log(`PASS  E2E-FIXTURE-SWEEP ${dry ? 'DRY-RUN (rolled back)' : 'committed'}: ${out.length} fixture run(s) older than ${olderThan} min deleted${out.length ? ` (${out.map((r) => r.tag).join(', ')}; questions archived ${out.reduce((s, r) => s + (r.archived || 0), 0)})` : ''}`);
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    console.log(`  FAIL  E2E-FIXTURE-${cmd.toUpperCase()} rolled back — ${red(String(e.message)).slice(0, 300)}`);
    return null;
  } finally {
    await c.end().catch(() => {});
  }
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const arg = (name) => { const i = argv.indexOf(name); return i > 0 ? argv[i + 1] : null; };
  if (!['create', 'delete', 'sweep', 'with'].includes(cmd)) {
    console.log('usage: node scripts/e2e/_e2e-fixture-mock.cjs create | delete [--run <tag>] | sweep [--older-than 120] [--dry-run]\n'
      + '       node scripts/e2e/_e2e-fixture-mock.cjs with -- <command …>   (manual run: create → command with E2E_MOCK_ID → delete in finally)');
    process.exit(2);
  }
  (async () => {
    const dry = argv.includes('--dry-run');
    if (cmd === 'create') { if (!(await runAction('create', { tag: newRunTag() }))) process.exitCode = 1; return; }
    if (cmd === 'sweep') {
      const mins = Number(arg('--older-than') ?? DEFAULT_OLDER_THAN);
      if (!(await runAction('sweep', { olderThan: mins, dry }))) process.exitCode = 1;
      return;
    }
    if (cmd === 'delete') {
      const tag = arg('--run') || process.env.E2E_FIXTURE_RUN || (readState() || {}).tag || null;
      if (!tag) { console.log('PASS  E2E-FIXTURE-DELETE nothing to delete (no run tag: create never ran)'); return; }
      if (!(await runAction('delete', { tag, dry }))) process.exitCode = 1;
      return;
    }
    // with -- <command>: the local equivalent of the CI steps; the delete runs in `finally`, also when the command fails
    const sep = argv.indexOf('--');
    const command = sep > 0 ? argv.slice(sep + 1) : [];
    if (!command.length) { console.log('usage: … with -- <command …>'); process.exitCode = 2; return; }
    const made = await runAction('create', { tag: newRunTag() });
    if (!made) { process.exitCode = 1; return; }
    let status = 1;
    try {
      const { spawnSync } = require('child_process');
      const r = spawnSync(command[0], command.slice(1), { stdio: 'inherit', env: { ...process.env, E2E_MOCK_ID: made.mockId, E2E_FIXTURE_RUN: made.tag } });
      status = r.status === null ? 1 : r.status;
    } finally {
      const del = await runAction('delete', { tag: made.tag });
      if (!del) status = 1;
    }
    process.exitCode = status;
  })();
}
