#!/usr/bin/env node
/**
 * PASSAGE-GROUPS P1 (owner decision 6, 26 Dec 2026): a READ-ONLY count of the questions already in the bank that carry
 * their passage inside the question text (cloze / comprehension written before passage sets existed). P1 leaves them
 * exactly as they are; the count goes into docs/ops/PASSAGE_GROUPS_STEP0.md so the owner can decide later.
 *
 * The rule is the importer's own: hasPassage() of lib/admin/check-groups.ts (it says passage / cloze / comprehension /
 * paragraph, or it has two or more numbered blanks). Counts only: no question text, id, e-mail or host is printed.
 * One read-only transaction (safeBegin readOnly: lock and statement timeouts), paged by id.
 *
 * Run (after CI-DB-WAIT; from a worktree through the in-memory env wrapper, never a copied .env.local):
 *   node scripts/db/passage-embedded-count.cjs
 */
require('./safe-net.cjs'); // SAFE-NET: masked output
const { safeBegin } = require('./live-safety.cjs');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const { Client } = require('pg');
const { ROOT, dbTarget } = require('./_db-env.cjs');

function loadHasPassage() {
  const file = path.join(ROOT, 'lib/admin/check-groups.ts');
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (id === '@/lib/admin/bulk-check') return {}; // type-only import
    return require(id);
  };
  m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
  if (typeof m.exports.hasPassage !== 'function') throw new Error('hasPassage is missing from lib/admin/check-groups.ts');
  return m.exports.hasPassage;
}

(async () => {
  const hasPassage = loadHasPassage();
  const c = new Client({ ...dbTarget().pg, port: 6543 });
  c.on('error', () => {});
  await c.connect();
  await safeBegin(c, { readOnly: true });
  const stages = {};
  const buckets = { 'under 500': 0, '500–999': 0, '1,000–1,499': 0, '1,500–2,000': 0 };
  let scanned = 0;
  let found = 0;
  let fixtures = 0;
  let after = '00000000-0000-0000-0000-000000000000';
  try {
    for (;;) {
      const rows = (
        await c.query(
          `select v.id, v.lifecycle_status, v.question_text, coalesce(n.metadata->>'source', '') = 'QA_FIXTURE' fixture
             from public.question_versions v
             join public.questions q on q.id = v.question_id
             left join public.canonical_taxonomy_nodes n on n.id = q.canonical_topic_id
            where v.id > $1 and v.lifecycle_status not in ('REJECTED', 'SUPERSEDED')
            order by v.id limit 1000`,
          [after],
        )
      ).rows;
      if (rows.length === 0) break;
      for (const r of rows) {
        scanned++;
        if (!hasPassage(r.question_text)) continue;
        if (r.fixture) {
          fixtures++;
          continue;
        }
        found++;
        stages[r.lifecycle_status] = (stages[r.lifecycle_status] || 0) + 1;
        const len = (r.question_text || '').length;
        buckets[len < 500 ? 'under 500' : len < 1000 ? '500–999' : len < 1500 ? '1,000–1,499' : '1,500–2,000']++;
      }
      after = rows[rows.length - 1].id;
    }
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }
  console.log(`PASSAGE-EMBEDDED-COUNT (read-only): ${scanned} open or published question versions scanned (rejected and replaced ones left out)`);
  console.log(`  with a passage in the question text: ${found} (QA fixtures left out: ${fixtures})`);
  for (const [k, v] of Object.entries(stages).sort()) console.log(`    ${k}: ${v}`);
  console.log(`  by length of the question text: ${Object.entries(buckets).map(([k, v]) => `${k}: ${v}`).join(' · ')}`);
})().catch((e) => {
  console.error('PASSAGE-EMBEDDED-COUNT failed:', e.message);
  process.exit(1);
});
