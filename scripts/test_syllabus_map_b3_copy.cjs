#!/usr/bin/env node
/**
 * SYLLABUS-MAP-1 B3 step 1 — offline gate for scripts/content/syllabus-map-b3-copy-outlines.cjs (no network, no DB).
 *   B-1 the script runs the REAL reader: services/lessons/lesson-authoring.service.ts unchanged + one appended export line
 *   B-2 that reader on fixtures (a fake client): PUBLISHED lines first, then DRAFT, case-insensitive de-duplication,
 *       ARCHIVED ignored, an unmapped node → nothing
 *   B-3 the plan check (C-1): a 147 / 512 plan of valid SUBTOPIC outlines passes; each broken plan fails
 *   B-4 the script's safety: the system actor (actor id NULL, "system:syllabus-map-b3", never a person); source
 *       MIGRATED_FROM_EXAM; ONE transaction through safeBegin; COMMIT only with --apply AND no failed check; no direct
 *       INSERT / UPDATE / DELETE (only the audited fn_taxonomy_outline_set); the expected totals 147 / 512 pinned
 *   N-1…N-4 negative controls: a reordering reader fails B-2; a person as actor, an unconditional COMMIT and a direct
 *       UPDATE each fail B-4
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const SCRIPT = 'scripts/content/syllabus-map-b3-copy-outlines.cjs';
const READER = 'services/lessons/lesson-authoring.service.ts';
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const B3 = require(path.join(ROOT, SCRIPT));

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

/** a fake supabase client over fixture tables: select / eq / in, awaited like the real builder */
function fakeClient(tables) {
  return {
    from(table) {
      let rows = [...(tables[table] || [])];
      const b = {
        select: () => b,
        eq: (k, v) => ((rows = rows.filter((r) => r[k] === v)), b),
        in: (k, vs) => ((rows = rows.filter((r) => vs.includes(r[k]))), b),
        then: (res, rej) => Promise.resolve({ data: rows, error: null }).then(res, rej),
      };
      return b;
    },
  };
}
const N = 'node-1';
const FIXTURE = {
  exam_syllabus_canonical_mappings: [
    { syllabus_node_id: 'u-pub', canonical_node_id: N },
    { syllabus_node_id: 'u-draft', canonical_node_id: N },
    { syllabus_node_id: 'u-arch', canonical_node_id: N },
  ],
  // the DRAFT unit comes first in storage order: the reader must still put PUBLISHED lines first
  exam_syllabus_nodes: [
    { id: 'u-draft', syllabus_version_id: 'v-draft', metadata: { outlines: { [N]: { subtopic: 'S', items: ['net change', 'Third line'] } } } },
    { id: 'u-pub', syllabus_version_id: 'v-pub', metadata: { outlines: { [N]: { subtopic: 'S', items: ['Net change', 'Second line'] } } } },
    { id: 'u-arch', syllabus_version_id: 'v-arch', metadata: { outlines: { [N]: { subtopic: 'S', items: ['Archived line'] } } } },
  ],
  exam_syllabus_versions: [
    { id: 'v-pub', status: 'PUBLISHED' },
    { id: 'v-draft', status: 'DRAFT' },
    { id: 'v-arch', status: 'ARCHIVED' },
  ],
};
const EXPECTED = ['Net change', 'Second line', 'Third line'];

(async () => {
  // ------------------------------------------------------------------ B-1
  {
    const s = read(SCRIPT);
    check('B-1 the script loads the REAL reader: the service file as it is + one appended "export { mustCoverFor, mustCoverFromUnits }" line; the copy reads with the legacy unit reader',
      /const src = \(overrideSource \?\? fs\.readFileSync\(file, 'utf8'\)\) \+ '\\nexport \{ mustCoverFor, mustCoverFromUnits \};\\n';/.test(s) && /function loadReader\(overrideSource, name = 'mustCoverFromUnits'\)/.test(s) && /const READER_FILE = 'services\/lessons\/lesson-authoring\.service\.ts';/.test(s) && /async function mustCoverFromUnits\(c: Ctx, nodeId: string\)/.test(read(READER)));
  }
  // ------------------------------------------------------------------ B-2
  const runReader = async (override) => B3.loadReader(override)({ supabase: fakeClient(FIXTURE) }, N);
  {
    const got = await runReader();
    const none = await B3.loadReader()({ supabase: fakeClient(FIXTURE) }, 'node-unmapped');
    check('B-2 the real reader on fixtures: PUBLISHED first, then DRAFT, de-duplicated case-insensitively, ARCHIVED ignored; unmapped → nothing', JSON.stringify(got) === JSON.stringify(EXPECTED) && Array.isArray(none) && none.length === 0, JSON.stringify(got));
  }
  // ------------------------------------------------------------------ B-3
  {
    const lines = (n, tag) => Array.from({ length: n }, (_, i) => `Line ${tag}.${i + 1}`);
    // 147 nodes, 512 lines: 71 × 4 + 76 × 3 = 284 + 228 = 512
    const good = Array.from({ length: 147 }, (_, i) => ({ nodeId: `n${i}`, nodeType: 'SUBTOPIC', active: true, internal: false, lines: lines(i < 71 ? 4 : 3, i), existing: null }));
    check('B-3 a 147-node / 512-line plan of valid SUBTOPIC outlines passes the plan check', B3.planProblems(good).length === 0, B3.planProblems(good).slice(0, 3).join(' | '));
    const broken = {
      'a 31-line outline': (p) => (p[0].lines = lines(31, 'x')),
      'an untrimmed line': (p) => (p[0].lines[0] = ' Line'),
      'a line over 200 characters': (p) => (p[0].lines[0] = 'x'.repeat(201)),
      'a tab inside a line': (p) => (p[0].lines[0] = 'a\tb'),
      'a duplicate line (case-insensitive)': (p) => (p[0].lines[1] = p[0].lines[0].toUpperCase()),
      'a CONCEPT node': (p) => (p[0].nodeType = 'CONCEPT'),
      'an inactive node': (p) => (p[0].active = false),
      'an internal node': (p) => (p[0].internal = true),
      'a node that already has a master outline': (p) => (p[0].existing = { source: 'OWNER' }),
      'one node too few': (p) => p.pop(),
      'one line too few': (p) => p[146].lines.pop(),
    };
    const missed = Object.entries(broken).filter(([, f]) => {
      const p = JSON.parse(JSON.stringify(good));
      f(p);
      return B3.planProblems(p).length === 0;
    }).map(([k]) => k);
    check(`B-3 each of ${Object.keys(broken).length} broken plans FAILS the plan check (≤ 30 lines, valid lines, TOPIC / SUBTOPIC, active, not internal, no existing outline, exact totals)`, missed.length === 0, missed.join(', '));
    check('B-3 the line rules mirror fn_outline_lines_valid (138)', /cardinality\(p_items\) BETWEEN 1 AND 30/.test(read('supabase/migrations/20261114000138_syllabus_map_b1.sql')) && /char_length\(l\.line\) NOT BETWEEN 1 AND 200/.test(read('supabase/migrations/20261114000138_syllabus_map_b1.sql')) && B3.linesValid(['a', 'b']) && !B3.linesValid([]));
  }
  // ------------------------------------------------------------------ B-4
  const safety = (s) => {
    const p = [];
    if (!/^#!\/usr\/bin\/env node[\s\S]*?\nrequire\('\.\.\/db\/safe-net\.cjs'\);/.test(s)) p.push('safe-net not first');
    if (!/const ACTOR = 'system:syllabus-map-b3';/.test(s)) p.push('actor constant');
    if (!/const SOURCE = 'MIGRATED_FROM_EXAM';/.test(s)) p.push('source constant');
    if (!/const EXPECT = \{ nodes: 147, lines: 512 \};/.test(s)) p.push('totals not pinned');
    const calls = s.match(/fn_taxonomy_outline_set\([^)]*\)/g) || [];
    if (calls.length < 2 || !calls.every((x) => x === 'fn_taxonomy_outline_set($1, $2::text[], $3, NULL, $4)')) p.push(`fn calls: ${calls.join(' ; ')}`);
    if ((s.match(/\[p\.nodeId, p\.lines, SOURCE, ACTOR\]/g) || []).length !== calls.length) p.push('fn arguments are not (node, lines, SOURCE, ACTOR)');
    if (!/await safeBegin\(c\);/.test(s)) p.push('no safeBegin');
    const commits = s.match(/c\.query\('COMMIT'\)/g) || [];
    if (commits.length !== 1 || !/if \(APPLY && fails === 0\) await c\.query\('COMMIT'\);\s*else await c\.query\('ROLLBACK'\);/.test(s)) p.push('COMMIT not guarded by --apply and no failure');
    if (/\b(insert\s+into|update\s+public\.|delete\s+from|truncate)\b/i.test(s)) p.push('a direct write statement');
    if (/\bfn_(syllabus|exam)_\w*\(|\bfn_\w*(publish|archive|discard|delete)\w*\(/i.test(s.replace(/^\s*\*.*$/gm, ''))) p.push('calls a syllabus / exam / publish function');
    return p;
  };
  const src = read(SCRIPT);
  check('B-4 safety: system actor (id NULL), source MIGRATED_FROM_EXAM, safeBegin, COMMIT only with --apply and no failure, no direct write, totals pinned', safety(src).length === 0, safety(src).join(' | '));

  // ------------------------------------------------------------------ negative controls
  {
    const rd = read(READER);
    const rev = rd.replace('const rank = new Map((versions || []).map((v) => [v.id, v.status === "PUBLISHED" ? 0 : 1]));', 'const rank = new Map((versions || []).map((v) => [v.id, v.status === "PUBLISHED" ? 1 : 0]));');
    check('N-1 setup: the reader mutation applies', rev !== rd);
    const got = await runReader(rev);
    check('N-1 negative control: a reader that puts DRAFT first FAILS B-2', JSON.stringify(got) !== JSON.stringify(EXPECTED), JSON.stringify(got));
    const muts = {
      'N-2 a person as actor': src.replace(/\$3, NULL, \$4\)/g, "$3, '00000000-0000-4000-8000-000000000001', $4)"),
      'N-3 an unconditional COMMIT': src.replace("if (APPLY && fails === 0) await c.query('COMMIT');", "await c.query('COMMIT');"),
      'N-4 a direct UPDATE': src.replace('const before = (await q(HASHES))[0];', "const before = (await q(HASHES))[0];\n    await q(`update public.taxonomy_node_outlines set source = 'OWNER'`);"),
    };
    for (const [name, m] of Object.entries(muts)) check(`${name}: the mutation applies and FAILS B-4`, m !== src && safety(m).length > 0, safety(m).join(' | '));
  }

  console.log(`\nSYLLABUS-MAP-B3-COPY: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.log(`FAIL  unexpected: ${e && e.stack}`);
  process.exit(1);
});
