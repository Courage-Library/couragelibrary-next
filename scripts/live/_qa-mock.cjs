/**
 * LIVE-REAL-ROW-WRITES (owner 2026-12-10) — QA fixture mocks and questions for the live gates and journeys. The owner
 * deletes the whole question bank and every mock (CONTENT-PURGE-1), so no check may pick "a real mock" or "a real
 * question" any more: it builds its own, on the QA exam. Gates call these INSIDE their open, rolled-back transaction
 * (nothing here commits); the journeys call them in a short committed setup and delete the rows in their cleanup
 * (scripts/e2e/_e2e-fixture-mock.cjs).
 *
 *   qaBankTopic(q) → id of the permanent QA fixture topic (migration 166: slug qa-fixture-run-permanent-bank, internal,
 *     metadata.source QA_FIXTURE). Importing a question under it is NOT a taxonomy write, so it takes no
 *     `taxonomy-scope:*` lock: safe in every shard, parallel ones included (CI-SUPPORT C-19).
 *   qaBankQuestions(q, admin, n, tag, { language, examId }?) → [{ questionId, versionId }] — n questions PUBLISHED through
 *     the official path (publishQaQuestion) on the bank topic. `tag` must be unique per gate: it is in every stem, so
 *     the import lock (topic + checksum) of two gates never collides.
 *   qaFixtureMock(q, gate, { testType, isFree, duration, slugSuffix, templateActive }?)
 *       → { examId, cycleId, patternId, templateId, mockId, slug }
 *     A DRAFT mock with no sections on the QA exam (asserted by assertQaExam): its own exam cycle, pattern, template and
 *     mock. `gate` must be a key of CYCLE_YEARS: each gate owns one cycle year (uq_exam_cycles_year) and every slug
 *     carries the gate name (mock_templates_slug_key / mock_tests_slug_key), so gates in parallel shards never wait on
 *     each other. templateActive defaults to FALSE: an inactive template keeps the mock out of every public list
 *     (fn_public_mock_counts / fn_public_exam_mocks read active templates only). Call it again with another slugSuffix
 *     for a second mock of the same gate (re-uses the gate's cycle, pattern and template).
 *   qaFixtureMockWithQuestions(q, gate, admin, { count = 1, sections = 1, publish = false, language, ...mockOpts }?)
 *       → { ...qaFixtureMock, sections: [{ id, mockQuestionIds }], questions: [{ questionId, versionId, mockQuestionId }] }
 *     The same mock, built: `count` bank questions spread over `sections` sections (subject = quantitative-aptitude, the
 *     bank topic's subject), totals set, and — with publish: true — published (the MOCK-SAFETY publish guard accepts a
 *     complete build: every section holds exactly its questions).
 *
 * Cycle years 2060–2069 and 2050–2059 belong to this helper. Others in use: MOCK-MEDIUM 2080+, PATTERN-INTAKE-P1 2091+,
 * SECTION-CHOICE-GROUP 2096–2098, MOCK-SAFETY 2099.
 */
'use strict';

const path = require('path');
const { kindSql } = require('./_mock-kind.cjs'); // MOCK-RULES 2a (193): mock_kind when the column exists
const { assertQaExam, QA_EXAM } = require(path.join(__dirname, '_qa-exam-guard.cjs'));
const { publishQaQuestions } = require(path.join(__dirname, '_qa-course.cjs'));

const BANK_SLUG = 'qa-fixture-run-permanent-bank';
const CYCLE_YEARS = Object.freeze({
  'FLAGS-LIVE': 2060,
  'PAY1-B2A': 2061,
  'PAY1-B2B': 2062,
  'PAY1-B6': 2063,
  'PAY1-REVOKE': 2064,
  'PAY1-PUBLIC-READS': 2065,
  'PAY1-B3': 2066,
  'QBKEY1': 2067,
  'QF1-DB': 2068,
  'SECDEF-S2-1': 2069,
  'E2E-JOURNEY': 2050,
  'MOCK-SAFETY-ML13': 2051,
  'VAULT-HEALTH': 2052,
  'SCG-SC7': 2053,
  'SEC-HARDEN-167': 2054,
  // PRIVACY-181-LIVE (dbfree, 23 Dec 2026): its own rolled-back cycle → pattern → template → mocks for E-2 (written inline,
  // not through qaFixtureMock); listed so no other gate takes the year (LIVE-ISOLATION-1 I-3)
  'PRIVACY-181': 2071,
  // PASSAGE-GROUPS-P2A-LIVE (dbtail, 27 Dec 2026): its own rolled-back cycle → pattern → template → mocks (written inline in
  // scripts/db/test-passage-groups-p2a-local.cjs, not through qaFixtureMock); listed so no other gate takes the year
  'PASSAGE-GROUPS-P2A': 2072,
  // MOCK-RULES2A-LIVE (migration 193, owner 27 Dec 2026): its own rolled-back cycle → pattern → one template per kind →
  // mocks (written inline, not through qaFixtureMock); listed so no other gate takes the year (LIVE-ISOLATION-1 I-3)
  'MOCK-RULES2A': 2055,
  // TOPIC-MASTERY-197-LIVE (migration 197, owner 31 Dec 2026): ONE rolled-back QA fixture mock through qaFixtureMock (its
  // own cycle → pattern → inactive template), 3 questions of 5 fixture topics, published inside the transaction
  'TOPIC-MASTERY': 2073,
});

async function qaBankTopic(q) {
  const [t] = await q(`select id::text id from public.canonical_taxonomy_nodes
      where slug = $1 and node_type = 'TOPIC' and is_internal and is_active and metadata->>'source' = 'QA_FIXTURE'`, [BANK_SLUG]);
  if (!t) throw new Error(`QA fixture topic missing (${BANK_SLUG}, migration 166)`);
  return t.id;
}

async function qaBankQuestions(q, admin, n, tag, { language = 'en', examId = null } = {}) {
  if (!admin) throw new Error('qaBankQuestions: no actor');
  const topic = await qaBankTopic(q);
  // CI-SPEED-1 B (owner 2026-12-13): ONE batched official publish per 25 questions (publishQaQuestions: one import, then
  // each review stage for all versions in one statement — the same functions, actor, checklist, item shape and stems
  // `${tag} ${i}`) instead of publishQaQuestion + a version read per question: 5 round trips per batch, was 7 per question.
  const out = [];
  for (let from = 1; from <= n; from += 25) {
    const tags = [];
    for (let i = from; i <= Math.min(n, from + 24); i++) tags.push(`${tag} ${i}`);
    for (const x of await publishQaQuestions(q, topic, admin, tags, { language, examId })) out.push({ questionId: String(x.qid), versionId: String(x.vid) });
  }
  return out;
}

const cache = new WeakMap(); // q → { [gate]: base rows } (one cycle / pattern / template per gate per transaction)

async function qaFixtureMock(q, gate, { testType = 'full_length', isFree = false, duration = 30, slugSuffix = 'mock', templateActive = false } = {}) {
  const year = CYCLE_YEARS[gate];
  if (!year) throw new Error(`qaFixtureMock: unknown gate "${gate}" (add it to CYCLE_YEARS with its own year)`);
  const tag = gate.toLowerCase();
  const perQ = cache.get(q) || {};
  cache.set(q, perQ);
  let base = perQ[gate];
  // a cached base from an earlier (rolled-back) transaction on the same q is gone: re-check before re-use
  if (base && !(await q(`select 1 from public.mock_templates where id = $1`, [base.templateId])).length) base = null;
  if (!base) {
    const [ex] = await q(`select id::text id from public.exams where slug = $1`, [QA_EXAM]);
    if (!ex) throw new Error(`qaFixtureMock: the QA exam (${QA_EXAM}) is missing`);
    await assertQaExam(q, ex.id);
    const [cy] = await q(`insert into public.exam_cycles (exam_id, cycle_year) values ($1, $2) returning id::text id`, [ex.id, year]);
    const [pt] = await q(`insert into public.exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks)
        values ($1, $2, $3, 1, 2) returning id::text id`, [cy.id, `${gate} QA fixture pattern`, duration]);
    const k = await kindSql(q, 'OTHER');
    const [tp] = await q(`insert into public.mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type, is_free, is_active${k.cols})
        values ($1, $2, $3, $4, $5, $6, $7, $8${k.vals}) returning id::text id`,
    [ex.id, cy.id, pt.id, `${gate} QA fixture template`, `qa-fixture-run-${tag}-template`, testType, isFree, templateActive]);
    base = { examId: ex.id, cycleId: cy.id, patternId: pt.id, templateId: tp.id };
    perQ[gate] = base;
  }
  const slug = `qa-fixture-run-${tag}-${slugSuffix}`; // the prefix fn_public_mock_counts already excludes (145)
  const [m] = await q(`insert into public.mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, is_free, status)
      values ($1, $2, $3, $4, 0, 0, $5, 'draft') returning id::text id`, [base.templateId, `${gate} QA fixture mock`, slug, duration, isFree]);
  return { ...base, mockId: m.id, slug };
}

async function qaFixtureMockWithQuestions(q, gate, admin, { count = 1, sections = 1, publish = false, language = 'en', ...mockOpts } = {}) {
  if (count < sections) throw new Error('qaFixtureMockWithQuestions: count < sections');
  const mock = await qaFixtureMock(q, gate, mockOpts);
  const qs = await qaBankQuestions(q, admin, count, `${gate} ${mockOpts.slugSuffix || 'mock'}`, { language });
  const [subj] = await q(`select root_subject_id::text s from public.canonical_taxonomy_nodes where slug = $1`, [BANK_SLUG]);
  const per = Math.floor(count / sections);
  const secs = [];
  const questions = [];
  let order = 0;
  for (let s = 0; s < sections; s++) {
    const n = s === sections - 1 ? count - per * (sections - 1) : per;
    const [sec] = await q(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark)
        values ($1, $2, $3, $4, $5, 2, 0.5) returning id::text id`, [mock.mockId, subj.s, `${gate} QA section ${s + 1}`, s + 1, n]);
    const ids = [];
    for (let i = 0; i < n; i++) {
      const x = qs[order];
      order++;
      const [mq] = await q(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark)
          values ($1, $2, $3, $4, 2, 0.5) returning id::text id`, [mock.mockId, sec.id, x.versionId, order]);
      ids.push(mq.id);
      questions.push({ ...x, mockQuestionId: mq.id });
    }
    secs.push({ id: sec.id, mockQuestionIds: ids });
  }
  await q(`update public.mock_tests set total_questions = $2, total_marks = $3 where id = $1`, [mock.mockId, count, count * 2]);
  if (publish) await q(`update public.mock_tests set status = 'published', published_at = now() where id = $1`, [mock.mockId]);
  return { ...mock, sections: secs, questions };
}

module.exports = { BANK_SLUG, CYCLE_YEARS, qaBankTopic, qaBankQuestions, qaFixtureMock, qaFixtureMockWithQuestions };
