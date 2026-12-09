/**
 * ROLLBACK-DATA-GUARDS (RELEASE-1 live dispatch 47969043741, 2026-12-08): some rollbacks REFUSE while real data their
 * migration made exists — on purpose (154: "those are real decisions — handle them first"). A live gate that proves a
 * rollback chain on the PROJECT database (inside a transaction that is always rolled back) must first do, in that same
 * transaction, what the refusal asks. Otherwise the gate crashes as soon as production holds such data:
 * SYLLABUS-MAP-B1-LIVE D-7 and EXAM-INTAKE-E1-LIVE E-12 crashed with
 * `ROLLBACK_154: subject pastes (contract 4) exist` once the owner's GD syllabus entry (5 Dec) was live.
 *
 * clear154Guarded(q) removes exactly what docs/database/rollback/154_rollback.sql guards on:
 *   - syllabus_intake_items / syllabus_intake_sessions with contract_version = 4 (subject pastes)
 *   - taxonomy_node_outlines with source = 'EXAM_INTAKE'
 *   - exam_syllabus_canonical_mappings.position (set back to NULL; only while the column exists)
 * QA-EXAM-GUARD (owner 2026-12-09): the positions are cleared only when every exam holding one is a QA exam (assertQaExam,
 * scripts/live/_qa-exam-guard.cjs); a real exam's positions make it throw QA_EXAM_GUARD before any write.
 * It REFUSES outside an open transaction block (now() < statement_timestamp() inside one; equal in autocommit), so it
 * can never delete anything for real. Callers wrap it in withLiveTransaction / their rolled-back block; the gates'
 * "whole table unchanged before / after the run" checks (D-0b, E-0c) prove nothing persisted.
 * Enforced by ROLLBACK-CHAIN --check (scripts/db/rollback-chain.cjs › data guards, with negative controls).
 */
'use strict';

const { assertQaExam } = require('./_qa-exam-guard.cjs');

/** the rollback files whose guards this module clears, and the guard conditions it covers (checked offline) */
const GUARDED = {
  '154_rollback.sql': {
    fn: 'clear154Guarded',
    conditions: ["contract_version = 4", "source = 'EXAM_INTAKE'", 'position IS NOT NULL'],
  },
};

async function inTransaction(q) {
  const [r] = await q('select now() < statement_timestamp() as in_tx');
  return Boolean(r && r.in_tx);
}

/** q(sql, params) → rows. Returns how many rows / positions it cleared (counts only). */
async function clear154Guarded(q) {
  if (!(await inTransaction(q))) throw new Error('clear154Guarded refuses outside an open transaction (it must be rolled back)');
  const n = async (sql) => (await q(sql))[0].n;
  const items = await n(`with d as (delete from public.syllabus_intake_items where session_id in (select id from public.syllabus_intake_sessions where contract_version = 4) returning 1) select count(*)::int n from d`);
  const sessions = await n(`with d as (delete from public.syllabus_intake_sessions where contract_version = 4 returning 1) select count(*)::int n from d`);
  const outlines = await n(`with d as (delete from public.taxonomy_node_outlines where source = 'EXAM_INTAKE' returning 1) select count(*)::int n from d`);
  const [col] = await q(`select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'exam_syllabus_canonical_mappings' and column_name = 'position') as has`);
  // QA-EXAM-GUARD (owner 2026-12-09): never write a REAL exam's mappings, not even inside a rolled-back block — every exam
  // whose mappings carry a position must be a QA exam (a real exam's PUBLISHED version is immutable: SYLLABUS_IMMUTABLE)
  if (col && col.has) {
    const held = await q(`select distinct v.exam_id id from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
        join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id where m.position is not null`);
    for (const e of held) await assertQaExam(q, e.id);
  }
  const positions = col && col.has ? await n(`with d as (update public.exam_syllabus_canonical_mappings set position = null where position is not null returning 1) select count(*)::int n from d`) : 0;
  return { items, sessions, outlines, positions };
}

module.exports = { GUARDED, clear154Guarded, inTransaction };
