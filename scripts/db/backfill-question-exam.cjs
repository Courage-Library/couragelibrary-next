#!/usr/bin/env node
/**
 * EXAM-QUESTION-LINK-1 backfill (owner decision #91, 2026-12-06): give every existing question its ONE exam.
 * Rules (owner-approved; each question must match EXACTLY one, the counts must equal the approved ones, else REFUSED):
 *   GD_PYQ_SOURCE      a question_sources row with exam_name = 'SSC GD Constable' (the Oct-2026 CSV PYQs) → ssc-gd-constable  682
 *   CGL_LEGACY_AUG     created before 2026-09-01, no GD source (the 100 CGL-mock questions + 3)       → ssc-cgl            103
 *   CGL_NO_EVIDENCE    status archived, created from 2026-09-01, no GD source; note "no_evidence_default" → ssc-cgl          10
 *   total 795; any other question (none expected) → REFUSED, nothing written.
 * Modes:
 *   (default)  DRY RUN, read-only: classification counts per rule / exam; if questions.exam_id exists (158 applied) the
 *              UPDATE is also run inside the transaction, verified, and ROLLED BACK
 *   --sample=N read-only: N random GD_PYQ_SOURCE questions — stem (first 80 chars), subject, source row — for the owner
 *   --apply    ONE transaction: exam_id set where NULL (the 158 trigger allows NULL → exam only), one
 *              QUESTION_EXAM_BACKFILL audit row per rule (counts; the CGL_NO_EVIDENCE ids + note), verified, COMMIT
 * Before --apply (owner rules): 158 applied; node scripts/db/backup.cjs pre-question-exam-backfill --resilient (100%)
 * + one TLS check + CI idle + the owner's "go". Never edits question content, status or versions.
 * --local=<port>: run against the throwaway LOCAL-PG on 127.0.0.1 (scripts/db/local-pg.cjs) instead of production.
 * Usage: node scripts/db/backfill-question-exam.cjs [--sample=10] [--apply] [--local=54329]
 */
require('./safe-net.cjs'); // SAFE-NET
const path = require('path');
const { Client } = require('pg');
const { dbTarget, redactor } = require(path.join(__dirname, '_db-env.cjs'));
const { safeBegin } = require(path.join(__dirname, 'live-safety.cjs'));

const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3);
const APPLY = process.argv.includes('--apply');
const SAMPLE = Number(arg('sample') || 0);
const LOCAL = Number(arg('local') || 0);
const EXPECT = { GD_PYQ_SOURCE: 682, CGL_LEGACY_AUG: 103, CGL_NO_EVIDENCE: 10, TOTAL: 795 };
const RULE_EXAM = { GD_PYQ_SOURCE: 'ssc-gd-constable', CGL_LEGACY_AUG: 'ssc-cgl', CGL_NO_EVIDENCE: 'ssc-cgl' };
const GD_SOURCE_NAME = 'SSC GD Constable';
const CUTOFF = '2026-09-01T00:00:00Z';

/** pure: one rule per question, or a list of problems (exported for the offline gate) */
function classify(rows) {
  const byRule = { GD_PYQ_SOURCE: [], CGL_LEGACY_AUG: [], CGL_NO_EVIDENCE: [] };
  const problems = [];
  for (const r of rows) {
    const hits = [];
    if (r.gd_source) hits.push('GD_PYQ_SOURCE');
    if (!r.gd_source && new Date(r.created_at) < new Date(CUTOFF)) hits.push('CGL_LEGACY_AUG');
    if (!r.gd_source && new Date(r.created_at) >= new Date(CUTOFF) && r.status === 'archived') hits.push('CGL_NO_EVIDENCE');
    if (hits.length !== 1) problems.push(`${String(r.id).slice(0, 8)}: ${hits.length ? hits.join('+') : 'no rule'} (status ${r.status})`);
    else byRule[hits[0]].push(r.id);
  }
  const counts = Object.fromEntries(Object.entries(byRule).map(([k, v]) => [k, v.length]));
  counts.TOTAL = rows.length;
  for (const k of Object.keys(EXPECT)) if (counts[k] !== EXPECT[k]) problems.push(`${k}: ${counts[k]} (approved ${EXPECT[k]})`);
  return { byRule, counts, problems };
}

async function main() {
  const target = LOCAL ? null : dbTarget();
  const red = target ? redactor(target) : (m) => String(m);
  const c = new Client(LOCAL ? { host: '127.0.0.1', port: LOCAL, user: 'postgres', database: 'postgres' } : target.pg);
  c.on('error', () => {});
  await c.connect();
  let committed = false;
  try {
    const hasCol = (await c.query(`select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'questions' and column_name = 'exam_id') x`)).rows[0].x;
    // a dry run / sample before 158 is READ ONLY; a dry run after 158 runs the update and rolls it back
    await safeBegin(c, { readOnly: !APPLY && (!hasCol || SAMPLE > 0) });
    const exams = Object.fromEntries((await c.query(`select slug, id from public.exams where slug in ('ssc-cgl', 'ssc-gd-constable')`)).rows.map((r) => [r.slug, r.id]));
    if (!exams['ssc-cgl'] || !exams['ssc-gd-constable']) throw new Error('REFUSED: ssc-cgl / ssc-gd-constable not found');

    if (SAMPLE) {
      const s = (await c.query(`
        select left(regexp_replace(v.question_text, '\\s+', ' ', 'g'), 80) stem, coalesce(r.name, '(none)') subject,
               src.exam_name, src.year, src.shift, src.tier_stage, q.status
          from public.questions q
          join lateral (select * from public.question_sources s where s.question_id = q.id and s.exam_name = $1 order by s.created_at limit 1) src on true
          left join lateral (select question_text from public.question_versions v where v.question_id = q.id order by v.is_current desc, v.version_number desc limit 1) v on true
          left join public.canonical_taxonomy_nodes t on t.id = q.canonical_topic_id
          left join public.canonical_taxonomy_nodes r on r.id = t.root_subject_id
         order by random() limit $2`, [GD_SOURCE_NAME, SAMPLE])).rows;
      s.forEach((r, i) => console.log(`${i + 1}. [${r.subject}] ${r.stem}${r.stem && r.stem.length >= 80 ? '…' : ''}\n   source: ${r.exam_name} ${r.year ?? ''}${r.shift ? ` shift ${r.shift}` : ''}${r.tier_stage ? ` ${r.tier_stage}` : ''} · status ${r.status}`));
      return;
    }

    const rows = (await c.query(`
      select q.id, q.status, q.created_at,
             exists (select 1 from public.question_sources s where s.question_id = q.id and s.exam_name = $1) gd_source
        from public.questions q order by q.created_at, q.id`, [GD_SOURCE_NAME])).rows;
    const { byRule, counts, problems } = classify(rows);
    for (const k of Object.keys(byRule)) console.log(`RULE ${k} → ${RULE_EXAM[k]}: ${counts[k]} (approved ${EXPECT[k]})`);
    console.log(`PER EXAM: ssc-cgl ${counts.CGL_LEGACY_AUG + counts.CGL_NO_EVIDENCE} · ssc-gd-constable ${counts.GD_PYQ_SOURCE} · total ${counts.TOTAL} (approved ${EXPECT.TOTAL})`);
    if (problems.length) throw new Error(`REFUSED: ${problems.slice(0, 20).join('; ')}`);

    if (!hasCol) {
      if (APPLY) throw new Error('REFUSED: questions.exam_id does not exist — apply migration 158 first');
      console.log('DRY RUN: questions.exam_id does not exist yet (158 not applied) — classification only, nothing written');
      return;
    }
    const already = (await c.query(`select count(*)::int n from public.questions where exam_id is not null`)).rows[0].n;
    if (already) throw new Error(`REFUSED: ${already} question(s) already have an exam — stop and report`);

    for (const k of Object.keys(byRule)) {
      const r = await c.query(`update public.questions set exam_id = $1 where id = any($2::uuid[]) and exam_id is null`, [exams[RULE_EXAM[k]], byRule[k]]);
      if (r.rowCount !== byRule[k].length) throw new Error(`REFUSED: ${k} updated ${r.rowCount} of ${byRule[k].length}`);
      await c.query(`insert into public.admin_audit_logs (actor_id, actor_email, action_type, target_entity, target_id, old_value, new_value, reason)
          values (null, 'script:backfill-question-exam', 'QUESTION_EXAM_BACKFILL', 'exam', $1, null, $2::jsonb, $3)`, [exams[RULE_EXAM[k]], JSON.stringify({
        rule: k, exam: RULE_EXAM[k], questions: byRule[k].length,
        ...(k === 'CGL_NO_EVIDENCE' ? { note: 'no_evidence_default', question_ids: byRule[k] } : {}),
      }), 'EXAM-QUESTION-LINK-1 backfill (owner decision #91)']);
    }
    const v = (await c.query(`select count(*) filter (where exam_id is null)::int nulls,
        count(*) filter (where exam_id = $1)::int cgl, count(*) filter (where exam_id = $2)::int gd, count(*)::int total from public.questions`, [exams['ssc-cgl'], exams['ssc-gd-constable']])).rows[0];
    console.log(`VERIFY: no exam ${v.nulls} · ssc-cgl ${v.cgl} · ssc-gd-constable ${v.gd} · total ${v.total}`);
    if (v.nulls !== 0 || v.cgl !== EXPECT.CGL_LEGACY_AUG + EXPECT.CGL_NO_EVIDENCE || v.gd !== EXPECT.GD_PYQ_SOURCE || v.total !== EXPECT.TOTAL) throw new Error('REFUSED: verification failed');
    if (APPLY) {
      await c.query('COMMIT');
      committed = true;
      console.log('APPLIED: every question has its exam (one transaction, audited QUESTION_EXAM_BACKFILL)');
    } else console.log('DRY RUN: the update verified and was ROLLED BACK — nothing written');
  } catch (e) {
    console.log(red(e.message));
    process.exitCode = 1;
  } finally {
    if (!committed) await c.query('ROLLBACK').catch(() => {});
    await c.end().catch(() => {});
  }
}

if (require.main === module) main();
module.exports = { classify, main, EXPECT, RULE_EXAM, CUTOFF };
