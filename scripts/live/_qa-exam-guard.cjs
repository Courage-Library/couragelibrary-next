/**
 * QA-EXAM-GUARD (owner decision 2026-12-09): a live gate never writes a REAL exam's syllabus data — versions, nodes,
 * mappings, selection stages or cycles. SYLLABUS-MAP-B1-LIVE and EXAM-INTAKE-E1-LIVE crashed with
 * `SYLLABUS_IMMUTABLE: PUBLISHED syllabus version … is read-only (exam_syllabus_canonical_mappings)` once the owner
 * published SSC GD (ssc-gd-constable) v2 on 2026-12-08: the gates wrote real exams' syllabus rows inside their
 * rolled-back transactions. Gate fixtures live on a QA exam instead (the permanent, inactive `qa-syllabus-test`,
 * migration 081), and every write path asks this guard first.
 *
 * assertQaExam(client, examId) → the exam's slug, or throws `QA_EXAM_GUARD: …` unless the exam exists and its slug starts
 * with `qa-` (the repo's QA fixture marker: migration 081 reserves qa-syllabus-test; lib/admin/today.ts excludes it by
 * slug). `client` is a pg client (client.query → { rows }) or a q(sql, params) → rows function. Read-only.
 * Enforced offline by QA-EXAM-GUARD (scripts/test_qa_exam_guard.cjs, with negative controls and a stub-client self-test).
 */
'use strict';

const QA_PREFIX = 'qa-';
const QA_EXAM = 'qa-syllabus-test';

/** null when the exams row is a QA exam, else the reason */
function qaExamProblem(row, examId) {
  if (!row) return `exam ${examId} not found`;
  const slug = String(row.slug ?? '');
  if (!slug.startsWith(QA_PREFIX)) return `exam "${slug}" is not a QA exam (a gate writes syllabus data only on an exam whose slug starts with "${QA_PREFIX}")`;
  return null;
}

async function assertQaExam(client, examId) {
  if (!examId) throw new Error('QA_EXAM_GUARD: no exam id');
  const sql = 'select slug from public.exams where id = $1';
  const rows = typeof client === 'function' ? await client(sql, [examId]) : (await client.query(sql, [examId])).rows;
  const row = rows && rows[0];
  const problem = qaExamProblem(row, examId);
  if (problem) throw new Error(`QA_EXAM_GUARD: ${problem}`);
  return row.slug;
}

module.exports = { QA_PREFIX, QA_EXAM, qaExamProblem, assertQaExam };
