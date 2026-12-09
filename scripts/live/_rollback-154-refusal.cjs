/**
 * ROLLBACK-154 REFUSAL (owner decision 2026-12-09): on the PROJECT database SYLLABUS-MAP-B1-LIVE D-7 and
 * EXAM-INTAKE-E1-LIVE E-12 / E-13 prove that rollback 154 REFUSES while a PUBLISHED syllabus version holds mapping
 * positions — with NO write: nothing is cleared, and the attempt runs in a READ ONLY transaction (any write the rollback
 * reached would fail with 25006, so a missing guard can never change a row, not even inside the rolled-back block).
 * The full rollback (positions cleared → rollback runs → schema state) is proven on a throwaway local PostgreSQL only
 * (--local; clear154Guarded in scripts/live/_rollback-prep.cjs; ROLLBACK-154-LOCAL-PROOF in docs/ops/BACKLOG.md).
 *
 * refusal154(c, { chain, rb154 }) → { ok, precondition, pre, full, stage, why }
 *   precondition  at least one PUBLISHED version has a mapping with a position (pre: versions / exams / positions). When
 *                 none does — or the position column does not exist — ok is false and `why` says PRECONDITION NOT MET:
 *                 the refusal is then unproven on that database, never passed vacuously (decision: FAIL, not skip — on
 *                 the project database SSC GD v2 holds positions; if that ever changes, the owner looks at it).
 *   full          the gate's real chain (its texts unchanged, in order) must stop with P0001 "ROLLBACK_154: …". On the
 *                 project database an EARLIER 154 guard may fire first (subject pastes / EXAM_INTAKE outlines exist).
 *   stage         therefore the position guard is also run on its own: rollback 154 with ONLY its two earlier data
 *                 guards cut out (positionStage) must stop with "ROLLBACK_154: mappings with a position exist".
 *   ok            precondition && full refused (P0001 ROLLBACK_154) && stage refused with the position message.
 * Negative control (NC-D7 / NC-E12 / NC-E13 in the gates): the same call with rb154 = withoutPositionGuard(rb154) (and
 * that mutant in the chain) must give ok === false — the stage then reaches its first DROP and fails with 25006.
 * c is a pg client (c.query → { rows }). Enforced offline by QA-EXAM-GUARD Q-8 (stub client, text edits, negative controls).
 */
'use strict';

const REFUSAL_RX = /^ROLLBACK_154: /;
const POSITION_RX = /^ROLLBACK_154: mappings with a position exist/;

/** the three data guards of 154_rollback.sql (each an IF … RAISE … END IF; inside its DO block) */
const GUARDS = {
  pastes: /\n[ \t]*IF EXISTS \(SELECT 1 FROM public\.syllabus_intake_sessions WHERE contract_version = 4\) THEN\r?\n[ \t]*RAISE EXCEPTION 'ROLLBACK_154: subject pastes[^\n]*\r?\n[ \t]*END IF;/g,
  outlines: /\n[ \t]*IF EXISTS \(SELECT 1 FROM public\.taxonomy_node_outlines WHERE source = 'EXAM_INTAKE'\) THEN\r?\n[ \t]*RAISE EXCEPTION 'ROLLBACK_154: master outlines[^\n]*\r?\n[ \t]*END IF;/g,
  position: /\n[ \t]*IF v_pos THEN\r?\n[ \t]*RAISE EXCEPTION 'ROLLBACK_154: mappings with a position exist[^\n]*\r?\n[ \t]*END IF;/g,
};

/** the text with ONE guard cut out — throws unless that guard occurs exactly once */
function cut(rb, name) {
  const n = (String(rb).match(GUARDS[name]) || []).length;
  if (n !== 1) throw new Error(`rollback 154 text: guard "${name}" found ${n} time(s), expected 1`);
  return String(rb).replace(GUARDS[name], '');
}

/** rollback 154 with only its position guard left among the data guards (the pastes and outlines guards cut out) */
const positionStage = (rb) => cut(cut(rb, 'pastes'), 'outlines');
/** the negative-control mutant: rollback 154 with its position guard removed */
const withoutPositionGuard = (rb) => cut(rb, 'position');

const rowsOf = async (c, sql, p) => (await c.query(sql, p)).rows;

/** PUBLISHED versions / exams / mappings with a position (column missing → has: false) */
async function publishedPositions(c) {
  const [col] = await rowsOf(c, `select exists (select 1 from information_schema.columns where table_schema = 'public'
      and table_name = 'exam_syllabus_canonical_mappings' and column_name = 'position') as has`);
  if (!col || !col.has) return { has: false, versions: 0, exams: 0, positions: 0 };
  const [r] = await rowsOf(c, `select count(distinct v.id)::int versions, count(distinct v.exam_id)::int exams, count(*)::int positions
      from public.exam_syllabus_canonical_mappings m join public.exam_syllabus_nodes sn on sn.id = m.syllabus_node_id
      join public.exam_syllabus_versions v on v.id = sn.syllabus_version_id
     where v.status = 'PUBLISHED' and m.position is not null`);
  return { has: true, versions: r.versions, exams: r.exams, positions: r.positions };
}

/** run the texts in order under a savepoint that is always rolled back → { refused, code, msg } */
async function attempt(c, sqls) {
  await c.query('SAVEPOINT r154');
  let out = { refused: false, code: null, msg: null };
  try {
    for (const s of sqls) await c.query(s);
  } catch (e) {
    out = { refused: true, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
  }
  await c.query('ROLLBACK TO SAVEPOINT r154');
  await c.query('RELEASE SAVEPOINT r154');
  return out;
}

async function refusal154(c, { chain, rb154 }) {
  if (!Array.isArray(chain) || !chain.length || typeof rb154 !== 'string') throw new Error('refusal154: chain (texts) and rb154 (text) are required');
  const [ro] = await rowsOf(c, `select current_setting('transaction_read_only') = 'on' as ro`);
  if (!ro || !ro.ro) throw new Error('refusal154 needs a READ ONLY transaction (withLiveTransaction(c, fn, { readOnly: true }))');
  const pre = await publishedPositions(c);
  if (!pre.has || pre.versions === 0) {
    return { ok: false, precondition: false, pre, full: null, stage: null,
      why: `PRECONDITION NOT MET: ${pre.has ? 'no PUBLISHED syllabus version holds a mapping position' : 'exam_syllabus_canonical_mappings.position does not exist (154 not applied)'} — the refusal is unproven on this database (not passed vacuously)` };
  }
  const full = await attempt(c, chain);
  const stage = await attempt(c, [positionStage(rb154)]);
  const fullOk = full.refused && full.code === 'P0001' && REFUSAL_RX.test(full.msg);
  const stageOk = stage.refused && stage.code === 'P0001' && POSITION_RX.test(stage.msg);
  return { ok: fullOk && stageOk, precondition: true, pre, full, stage,
    why: fullOk && stageOk ? null : `${fullOk ? '' : `the chain did not stop with ROLLBACK_154 (${full.code} ${full.msg})`}${!fullOk && !stageOk ? '; ' : ''}${stageOk ? '' : `the position guard did not refuse (${stage.code} ${stage.msg})`}` };
}

/** one line for the gate's PASS / FAIL text */
const describe = (r) => (r.precondition
  ? `${r.pre.versions} PUBLISHED version(s) of ${r.pre.exams} exam(s) hold ${r.pre.positions} mapping position(s)`
  : r.why);

module.exports = { REFUSAL_RX, POSITION_RX, GUARDS, cut, positionStage, withoutPositionGuard, publishedPositions, attempt, refusal154, describe };
