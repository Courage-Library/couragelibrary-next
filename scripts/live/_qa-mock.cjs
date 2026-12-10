/**
 * LIVE-REAL-ROW-WRITES (owner 2026-12-10) — QA fixture mocks for the live gates. The owner deletes the whole question bank
 * and every mock (CONTENT-PURGE-1), so no gate may pick "a real mock" or "a real question" any more: it builds its own,
 * on the QA exam, inside the caller's open, rolled-back live transaction. Nothing here commits.
 *
 *   qaFixtureMock(q, gate, { testType, isFree, duration, slugSuffix }?)
 *       → { examId, cycleId, patternId, templateId, mockId, slug }
 *     A DRAFT mock with no sections and no questions on the QA exam (qa-syllabus-test, asserted by assertQaExam): its own
 *     exam cycle, pattern, template and mock. `gate` must be a key of CYCLE_YEARS — each gate owns one cycle year, so two
 *     gates in shards that run at the same time never wait on uq_exam_cycles_year, and every slug carries the gate name
 *     (mock_templates_slug_key / mock_tests_slug_key). It writes no taxonomy and takes no advisory lock, so it is safe in a
 *     parallel shard (dbfree / security / journeys). Call it again with another slugSuffix for a second mock of the same
 *     gate (it re-uses the gate's cycle, pattern and template).
 *
 *   qaFixtureMockWithQuestion(q, gate, admin, topicId, opts?) → { …qaFixtureMock, sectionId, mockQuestionId, versionId, questionId }
 *     The same mock plus ONE published QA fixture question (publishQaQuestion on the QA_FIXTURE topic `topicId`) in one
 *     section. A QA_FIXTURE topic is a taxonomy write (advisory `taxonomy-scope:<parent>`), so a gate that needs a
 *     question runs in the sequential db / dbtail shards only (CI-SUPPORT C-19, CI-LEAN-2 D-3).
 *
 * Cycle years: 2060–2069 belong to this helper. Others in use: MOCK-MEDIUM 2080+, PATTERN-INTAKE-P1 2091+,
 * SECTION-CHOICE-GROUP 2096–2098, MOCK-SAFETY 2099.
 */
'use strict';

const path = require('path');
const { assertQaExam, QA_EXAM } = require(path.join(__dirname, '_qa-exam-guard.cjs'));
const { publishQaQuestion } = require(path.join(__dirname, '_qa-course.cjs'));

const CYCLE_YEARS = Object.freeze({
  'FLAGS-LIVE': 2060,
  'PAY1-B2A': 2061,
  'PAY1-B2B': 2062,
  'PAY1-B6': 2063,
  'PAY1-REVOKE': 2064,
  'PAY1-PUBLIC-READS': 2065,
});

const cache = new WeakMap(); // q → { [gate]: base rows } (one cycle / pattern / template per gate per transaction)

async function qaFixtureMock(q, gate, { testType = 'full_length', isFree = false, duration = 30, slugSuffix = 'mock' } = {}) {
  const year = CYCLE_YEARS[gate];
  if (!year) throw new Error(`qaFixtureMock: unknown gate "${gate}" (add it to CYCLE_YEARS with its own year)`);
  const tag = gate.toLowerCase();
  const perQ = cache.get(q) || {};
  cache.set(q, perQ);
  let base = perQ[gate];
  if (!base) {
    const [ex] = await q(`select id::text id from public.exams where slug = $1`, [QA_EXAM]);
    if (!ex) throw new Error(`qaFixtureMock: the QA exam (${QA_EXAM}) is missing`);
    await assertQaExam(q, ex.id);
    const [cy] = await q(`insert into public.exam_cycles (exam_id, cycle_year) values ($1, $2) returning id::text id`, [ex.id, year]);
    const [pt] = await q(`insert into public.exam_patterns (exam_cycle_id, name, duration_minutes, total_questions, total_marks)
        values ($1, $2, $3, 1, 2) returning id::text id`, [cy.id, `${gate} QA fixture pattern`, duration]);
    const [tp] = await q(`insert into public.mock_templates (exam_id, exam_cycle_id, pattern_id, title, slug, test_type, is_free)
        values ($1, $2, $3, $4, $5, $6, $7) returning id::text id`,
    [ex.id, cy.id, pt.id, `${gate} QA fixture template`, `${tag}-qa-fixture-template`, testType, isFree]);
    base = { examId: ex.id, cycleId: cy.id, patternId: pt.id, templateId: tp.id };
    perQ[gate] = base;
  }
  const slug = `${tag}-qa-fixture-${slugSuffix}`;
  const [m] = await q(`insert into public.mock_tests (template_id, title, slug, duration_minutes, total_questions, total_marks, is_free, status)
      values ($1, $2, $3, $4, 0, 0, $5, 'draft') returning id::text id`, [base.templateId, `${gate} QA fixture mock`, slug, duration, isFree]);
  return { ...base, mockId: m.id, slug };
}

async function qaFixtureMockWithQuestion(q, gate, admin, topicId, opts = {}) {
  const mock = await qaFixtureMock(q, gate, opts);
  const questionId = await publishQaQuestion(q, topicId, admin, `${gate} ${opts.slugSuffix || 'mock'}`);
  const [v] = await q(`select id::text id from public.question_versions where question_id = $1 and is_current`, [questionId]);
  const [t] = await q(`select root_subject_id::text s from public.canonical_taxonomy_nodes where id = $1`, [topicId]);
  const [sec] = await q(`insert into public.mock_sections (mock_test_id, subject_id, section_name, section_order, num_questions, marks_per_question, negative_mark)
      values ($1, $2, $3, 1, 1, 2, 0) returning id::text id`, [mock.mockId, t.s, `${gate} QA fixture section`]);
  const [mq] = await q(`insert into public.mock_questions (mock_test_id, mock_section_id, question_version_id, question_order, marks, negative_mark)
      values ($1, $2, $3, 1, 2, 0) returning id::text id`, [mock.mockId, sec.id, v.id]);
  await q(`update public.mock_tests set total_questions = 1, total_marks = 2 where id = $1`, [mock.mockId]);
  return { ...mock, sectionId: sec.id, mockQuestionId: mq.id, versionId: v.id, questionId };
}

/** Publish a fixture mock that holds its questions (the MOCK-SAFETY publish guard needs a complete build). */
async function publishFixtureMock(q, mockId) {
  await q(`update public.mock_tests set status = 'published', published_at = now() where id = $1`, [mockId]);
}

module.exports = { CYCLE_YEARS, qaFixtureMock, qaFixtureMockWithQuestion, publishFixtureMock };
