/**
 * ROLLBACK-DATA-GUARDS (RELEASE-1 live dispatch 47969043741, 2026-12-08): some rollbacks REFUSE while real data their
 * migration made exists — on purpose (154: "those are real decisions — handle them first").
 *
 * LIVE-WRITE-SCOPE (owner decision 2026-12-09): on the PROJECT database a gate never clears that data, not even inside a
 * rolled-back transaction — it proves the REFUSAL instead, in a READ ONLY transaction (scripts/live/_rollback-154-refusal.cjs:
 * SYLLABUS-MAP-B1-LIVE D-7, EXAM-INTAKE-E1-LIVE E-12 / E-13). Until 2026-12-09 this helper nulled every mapping position
 * database-wide, which crashed on SSC GD v2 (PUBLISHED 2026-12-08, immutable) with SYLLABUS_IMMUTABLE.
 *
 * clear154Guarded(q) is now LOCAL-ONLY: the full rollback-154 proof (D-7L, E-12a/b, E-13L) runs on a throwaway local
 * PostgreSQL (--local; docs/database/LOCAL_PG_TEST.md), where it removes exactly what
 * docs/database/rollback/154_rollback.sql guards on:
 *   - syllabus_intake_items / syllabus_intake_sessions with contract_version = 4 (subject pastes)
 *   - taxonomy_node_outlines with source = 'EXAM_INTAKE'
 *   - exam_syllabus_canonical_mappings.position (set back to NULL; only while the column exists). The local copy holds the
 *     real PUBLISHED versions too, so the draft-only trigger is disabled for that one UPDATE (inside the transaction).
 * It REFUSES outside an open transaction block (now() < statement_timestamp() inside one; equal in autocommit) and on any
 * server that is not a throwaway local one (assertLocalThrowaway, scripts/live/_local-throwaway.cjs: superuser, listening
 * on 127.0.0.1 only, loopback connection) — BEFORE any write. Callers wrap it in their rolled-back block.
 * Enforced by ROLLBACK-CHAIN --check (scripts/db/rollback-chain.cjs › data guards) and QA-EXAM-GUARD Q-2 / Q-6
 * (scripts/test_qa_exam_guard.cjs), each with negative controls.
 */
'use strict';

const { assertLocalThrowaway } = require('./_local-throwaway.cjs');

/** the rollback files whose guards this module clears, and the guard conditions it covers (checked offline) */
const GUARDED = {
  '154_rollback.sql': {
    fn: 'clear154Guarded',
    conditions: ["contract_version = 4", "source = 'EXAM_INTAKE'", 'position IS NOT NULL'],
  },
};

/** the trigger that keeps a PUBLISHED version's mappings read-only (migration 078) */
const DRAFT_ONLY_TRIGGER = 'trg_guard_exam_syllabus_mappings_draft_only';

async function inTransaction(q) {
  const [r] = await q('select now() < statement_timestamp() as in_tx');
  return Boolean(r && r.in_tx);
}

/** q(sql, params) → rows. LOCAL-ONLY. Returns how many rows / positions it cleared (counts only). */
async function clear154Guarded(q) {
  if (!(await inTransaction(q))) throw new Error('clear154Guarded refuses outside an open transaction (it must be rolled back)');
  await assertLocalThrowaway(q, 'clear154Guarded'); // LIVE-WRITE-SCOPE: never on the project database
  const n = async (sql) => (await q(sql))[0].n;
  const items = await n(`with d as (delete from public.syllabus_intake_items where session_id in (select id from public.syllabus_intake_sessions where contract_version = 4) returning 1) select count(*)::int n from d`);
  const sessions = await n(`with d as (delete from public.syllabus_intake_sessions where contract_version = 4 returning 1) select count(*)::int n from d`);
  const outlines = await n(`with d as (delete from public.taxonomy_node_outlines where source = 'EXAM_INTAKE' returning 1) select count(*)::int n from d`);
  const [col] = await q(`select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'exam_syllabus_canonical_mappings' and column_name = 'position') as has`);
  let positions = 0;
  if (col && col.has) {
    await q(`alter table public.exam_syllabus_canonical_mappings disable trigger ${DRAFT_ONLY_TRIGGER}`);
    positions = await n(`with d as (update public.exam_syllabus_canonical_mappings set position = null where position is not null returning 1) select count(*)::int n from d`);
    await q(`alter table public.exam_syllabus_canonical_mappings enable trigger ${DRAFT_ONLY_TRIGGER}`);
  }
  return { items, sessions, outlines, positions };
}

module.exports = { GUARDED, DRAFT_ONLY_TRIGGER, clear154Guarded, inTransaction };
