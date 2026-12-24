#!/usr/bin/env node
/**
 * CI-SPEED-1-B (owner 2026-12-13) — offline gate for the batched QA bank publish (scripts/live/_qa-mock.cjs
 * qaBankQuestions → _qa-course.cjs publishQaQuestions). No network, no DB: a recording stub client answers the statements.
 *   B-1 the same official path: per batch of <= 25 ONE fn_import_question_drafts (the bank topic, the QA exam or the given
 *       exam, origin / contract / item shape of publishQaQuestion), then IN_REVIEW, APPROVED (the review checklist) and
 *       fn_publish_question_version for all its versions — the same functions and actor as the per-question path
 *   B-2 the same questions: n results in tag order, stems `${tag} 1..n`, language passed through, { questionId, versionId }
 *   B-3 round trips: 1 topic read + 5 per batch of 25 (4 with an explicit exam; n = 1 → 6, 3 → 6, 30 → 11); the
 *       per-question path took 1 + 7 n
 *   B-5 the role helper of 20 DB gates (PAY-1 P1: + PAY1-P1-LIVE): savepoint + set local role + claims in ONE trip, reset role + release in ONE
 *       (the same statements, the same order; was 5 trips); no old form left
 *   B-6 connection reuse in 22 DB gates (PAY-1 P1: + PAY1-P1-LIVE): a chunk reuses the gate's connection after DISCARD ALL (the clean session a new
 *       connection had); a retry after a drop still opens a fresh connection; no per-chunk reconnect left
 *   B-8 the gate list is pinned (scripts/ci/ci-speed1-gate-pin.json, before = a9d30b6b / run 49024785999): the workflow's live
 *       gates = the pinned 105, offline = the pinned 188 (187 + ADMIN-UX-5 from main) + the 3 CI-SPEED-1 gates; compare-gate-counts flags a lower count,
 *       a missing gate and a red gate
 *   B-9 QF1-DB BF-3 diagnostic (owner 2026-12-13): runs only when BF-3 fails, BEFORE the two unchanged asserts; prints
 *       R6-DIAG lines only (8-char ids, no question text / stem / body columns); each line matches run-quiet's DIAG_RX
 *   B-4 negative controls: the per-question loop back, a stage dropped, a wrong stem, no batch cut at 25 → each FAILS
 * Run: node scripts/test_ci_speed1_b.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const MOCK = path.join(ROOT, 'scripts/live/_qa-mock.cjs');
const COURSE = path.join(ROOT, 'scripts/live/_qa-course.cjs');
let passed = 0;
let failed = 0;
const out = [];
const test = async (name, fn) => {
  try { const r = await fn(); passed++; out.push(`  PASS  ${name}${r ? ' — ' + r : ''}`); }
  catch (e) { failed++; out.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
class SetupError extends Error {}

// load _qa-mock.cjs with an optional source mutation (never on disk)
function loadMock(mutate) {
  const load = (file, src) => {
    const m = new Module(file, module);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m._compile(src, file);
    return m.exports;
  };
  let src = fs.readFileSync(MOCK, 'utf8');
  if (mutate) { const [a, b] = mutate; if (src.split(a).length !== 2) throw new SetupError(`anchor not found once: ${a.slice(0, 60)}`); src = src.replace(a, b); }
  return load(MOCK, src);
}
const TOPIC = '11111111-1111-4111-8111-111111111111';
const QA_EXAM = '22222222-2222-4222-8222-222222222222';
function stub() {
  const calls = [];
  let seq = 0;
  const q = async (sql, params = []) => {
    calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
    if (/from public\.canonical_taxonomy_nodes/.test(sql)) return [{ id: TOPIC }];
    if (/information_schema\.columns/.test(sql)) return [{ has: true }];
    if (/from public\.exams where slug = 'qa-syllabus-test'/.test(sql)) return [{ id: QA_EXAM }];
    if (/fn_import_question_drafts/.test(sql)) {
      const p = JSON.parse(params[0]);
      return [{ r: { items: p.items.map((it) => { seq++; return { client_ref: it.client_ref, question_id: `q${seq}`, version_id: `v${seq}` }; }) } }];
    }
    if (/from public\.question_versions where question_id/.test(sql)) return [{ id: `v${String(params[0]).slice(1)}` }];
    return [{ n: 1 }];
  };
  return { q, calls };
}
async function run(lib, n, opts) { const s = stub(); const r = await lib.qaBankQuestions(s.q, 'actor-1', n, 'GATE-X tag', opts); return { r, calls: s.calls }; }
function checkPath({ r, calls }, n, { examId = QA_EXAM, language = 'en' } = {}) {
  const imports = calls.filter((c) => /fn_import_question_drafts/.test(c.sql));
  const batches = Math.ceil(n / 25);
  assert(imports.length === batches, `${imports.length} import(s) for n=${n}, want ${batches}`);
  const items = imports.flatMap((c) => { const p = JSON.parse(c.params[0]); assert(p.target_topic_id === TOPIC && p.target_exam_id === examId && p.origin === 'AI_EXTERNAL' && p.contract_version === 'CL-QUESTION-AUTHOR-v1.0' && c.params[1] === 'actor-1', 'import payload / actor'); assert(p.items.length <= 25, 'batch > 25'); return p.items; });
  assert(items.length === n, `${items.length} items for n=${n}`);
  const stems = items.map((it) => JSON.stringify(it));
  for (let i = 1; i <= n; i++) assert(stems[i - 1].includes(`GATE-X tag ${i}`), `item ${i}: stem without "GATE-X tag ${i}"`);
  for (const stage of [/'IN_REVIEW'/, /'APPROVED'.*\$3::jsonb/, /fn_publish_question_version/]) {
    const st = calls.filter((c) => stage.test(c.sql));
    assert(st.length === batches && st.every((c) => /from unnest\(\$1::uuid\[\]\) v/.test(c.sql) && c.params[1] === 'actor-1'), `stage ${stage} not once per batch for all versions`);
  }
  assert(r.length === n && r.every((x, i) => x.questionId === `q${i + 1}` && x.versionId === `v${i + 1}`), 'results: n items in tag order with their version');
  if (language !== 'en') assert(items.every((it) => JSON.stringify(it).includes(`"${language}"`)), 'language not passed through');
  const trips = 1 + (examId === QA_EXAM ? 5 : 4) * batches; // an explicit exam skips the QA exam lookup
  assert(calls.length === trips, `${calls.length} round trips for n=${n}, want ${trips}`);
  return calls.length;
}

(async () => {
  const lib = loadMock();
  await test('B-1/B-2 the same official path and questions (n = 1, 3, 30; an explicit exam; hi)', async () => {
    checkPath(await run(lib, 1), 1);
    checkPath(await run(lib, 3), 3);
    checkPath(await run(lib, 30), 30);
    checkPath(await run(lib, 2, { examId: '33333333-3333-4333-8333-333333333333' }), 2, { examId: '33333333-3333-4333-8333-333333333333' });
    checkPath(await run(lib, 2, { language: 'hi' }), 2, { language: 'hi' });
    return 'import + 3 review stages per batch, stems in order';
  });
  await test('B-3 round trips: 1 + 5 per batch (was 1 + 7 per question)', async () => {
    const rows = [];
    for (const n of [1, 3, 5, 30]) { const x = await run(lib, n); rows.push(`n=${n}: ${x.calls.length} (was ${1 + 7 * n})`); assert(x.calls.length === 1 + 5 * Math.ceil(n / 25), rows[rows.length - 1]); }
    return rows.join(' · ');
  });
  await test('B-4 negative controls: each broken variant FAILS', async () => {
    const BODY = "    for (const x of await publishQaQuestions(q, topic, admin, tags, { language, examId })) out.push({ questionId: String(x.qid), versionId: String(x.vid) });";
    const fires = async (mutate, n = 3) => {
      try { const l = loadMock(mutate); checkPath(await run(l, n), n); return false; } catch (e) { if (e instanceof SetupError) throw e; return true; }
    };
    const fcourse = async (a, b) => { // a mutation of the shared publisher, loaded under the mock
      const orig = fs.readFileSync(COURSE, 'utf8');
      if (orig.split(a).length !== 2) throw new SetupError(`anchor not found once: ${a.slice(0, 60)}`);
      const cm = new Module(COURSE, module); cm.filename = COURSE; cm.paths = Module._nodeModulePaths(path.dirname(COURSE)); cm._compile(orig.replace(a, b), COURSE);
      const saved = require.cache[COURSE]; require.cache[COURSE] = cm; cm.loaded = true;
      try { return await fires(null); } finally { if (saved) require.cache[COURSE] = saved; else delete require.cache[COURSE]; }
    };
    const cases = [
      ['the per-question loop back', () => fires([BODY, "    for (const t of tags) { const [x] = await publishQaQuestions(q, topic, admin, [t], { language, examId }); await q(`select id::text id from public.question_versions where question_id = $1 and is_current`, [x.qid]); out.push({ questionId: String(x.qid), versionId: String(x.vid) }); }"])],
      ['a wrong stem', () => fires(['tags.push(`${tag} ${i}`);', 'tags.push(`${tag}-${i}`);'])],
      ['no batch cut at 25', () => fires(['for (let i = from; i <= Math.min(n, from + 24); i++)', 'for (let i = from; i <= n; i++)'], 30)],
      ['a review stage dropped (APPROVED)', () => fcourse("  await q(`select count(public.fn_transition_question_version(v, 'APPROVED', $2, null, $3::jsonb)) from unnest($1::uuid[]) v`, [vids, actorId, REVIEW_CHECKLIST]);\n", '')],
    ];
    const missed = [];
    for (const [n, fn] of cases) if (!(await fn())) missed.push(n);
    assert(missed.length === 0, `not caught: ${missed.join(', ')}`);
    return `${cases.length}/${cases.length} caught`;
  });
  const ROLE_FILES = ['test_ca1_taxonomy', 'test_ca2_intake', 'test_ca3_lessons', 'test_ca4_lessons', 'test_ca5_courses', 'test_ca7', 'test_course_ux1', 'test_exam_logo1', 'test_exam_note_prompt1', 'test_f9_pricing', 'test_intake_assist1', 'test_launch_mode1', 'test_lesson_prompt_2', 'test_pay1_b4', 'test_pay1_b5', 'test_pay1_b6', 'test_pay1_p1', 'test_publish_confirm', 'test_publish_impact', 'test_username1'].map((x) => `scripts/live/${x}.cjs`);
  const NEW1 = "await c.query(`savepoint s; set local role ${role}; select set_config('request.jwt.claims', ${lit(cl)}, true)`);";
  const NEW2 = "await c.query('reset role; release savepoint s');";
  const OLD1 = "await c.query('savepoint s'); await c.query(`set local role ${role}`)";
  const roleProblems = (read) => { const p = []; for (const f of ROLE_FILES) { const t = read(f); if (!t.includes(NEW1) || !t.includes(NEW2) || t.includes(OLD1) || !t.includes("await c.query('rollback to savepoint s')")) p.push(f); } return p; };
  const CONN_RE = /\n( +)if \(attempt > 1\) \{ await c\.end\(\)\.catch\(\(\) => \{\}\); c = [^\n]*await c\.connect\(\); \}\n\1else await c\.query\('discard all'\);\n/;
  const OLDCONN = /\n( +)await c\.end\(\)\.catch\(\(\) => \{\}\);\n\1c = [^\n]*await c\.connect\(\);\n/;
  const connFiles = () => [...fs.readdirSync(path.join(ROOT, 'scripts/live')).map((x) => `scripts/live/${x}`), ...fs.readdirSync(path.join(ROOT, 'scripts')).filter((x) => /^test_.*\.cjs$/.test(x)).map((x) => `scripts/${x}`)].filter((x) => x.endsWith('.cjs'));
  const connProblems = (read) => { const p = []; let n = 0; for (const f of connFiles()) { const t = read(f); if (CONN_RE.test(t)) n++; const m = t.match(OLDCONN); if (m && /for \(let attempt = 1; ; attempt\+\+\)/.test(t.slice(Math.max(0, m.index - 400), m.index))) p.push(`${f}: per-chunk reconnect`); } if (n !== 22) p.push(`${n} reusing gates (want 22)`); return p; };
  const disk = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  await test('B-5 role helper: 3 statements in one trip, teardown in one (20 gates; PAY-1 P1 + PAY1-P1-LIVE)', () => { const p = roleProblems(disk); assert(!p.length, `not in the one-trip form: ${p.join(', ')}`); return `${ROLE_FILES.length} gates`; });
  await test('B-6 connection reuse: DISCARD ALL per chunk, fresh connection on a retry (22 gates; PAY-1 P1 + PAY1-P1-LIVE)', () => { const p = connProblems(disk); assert(!p.length, p.join('; ')); return '22 gates'; });
  await test('B-7 negative controls (B-5 / B-6): each broken variant FAILS', () => {
    const over = (file, a, b) => (f) => { const t = disk(f); if (f !== file) return t; if (t.split(a).length < 2) throw new SetupError(`anchor missing in ${file}`); return t.replace(a, b); };
    const cases = [
      ['the claims statement dropped', () => roleProblems(over(ROLE_FILES[0], NEW1, "await c.query(`savepoint s; set local role ${role}`);")).length > 0],
      ['release without reset role', () => roleProblems(over(ROLE_FILES[3], NEW2, "await c.query('release savepoint s');")).length > 0],
      ['no DISCARD ALL on reuse', () => connProblems(over(ROLE_FILES[0], "else await c.query('discard all');", 'else {}')).length > 0],
      ['no fresh connection on a retry', () => connProblems(over(ROLE_FILES[0], 'if (attempt > 1) { await c.end()', 'if (false) { await c.end()')).length > 0],
    ];
    const missed = cases.filter(([, fn]) => !fn()).map(([n]) => n);
    assert(!missed.length, `not caught: ${missed.join(', ')}`);
    return `${cases.length}/${cases.length} caught`;
  });
  await test('B-8 the gate list = the pin (live 109, offline 217 + 3); compare-gate-counts catches drift', () => {
    const pin = JSON.parse(disk('scripts/ci/ci-speed1-gate-pin.json'));
    const wf = disk('.github/workflows/ci-gates.yml');
    // RBAC-FIX fix-forward (owner 2026-12-20): + the serial job's unquoted `$Q <ID> -- node` lines (FEEDBACK-1-LIVE, RBAC-SWITCH-LIVE)
    const live = [...new Set([...wf.matchAll(/(?:"\$Q|--id|^ {10}\$Q) ([A-Z0-9-]+)(?: --keep-log \S+)? -- node/gm)].map((m) => m[1]))].sort();
    const off = [...wf.matchAll(/^ {10}q ([A-Z0-9][A-Z0-9-]+) node /gm)].map((m) => m[1]).sort();
    const wantLive = Object.keys(pin.live).sort();
    const wantOff = [...pin.offline_before, ...pin.offline_added].sort();
    assert(JSON.stringify(live) === JSON.stringify(wantLive), `live gates differ from the pin: +[${live.filter((x) => !wantLive.includes(x))}] −[${wantLive.filter((x) => !live.includes(x))}]`);
    assert(JSON.stringify(off) === JSON.stringify(wantOff), `offline gates differ from the pin: +[${off.filter((x) => !wantOff.includes(x))}] −[${wantOff.filter((x) => !off.includes(x))}]`);
    assert(Object.values(pin.live).every((v) => v && Number.isInteger(v.passed)), 'a pinned live gate without a count');
    const { compare } = require(path.join(ROOT, 'scripts/ci/compare-gate-counts.cjs'));
    const good = Object.fromEntries(Object.entries(pin.live).map(([k, v]) => [k, [{ job: v.job, status: 'PASS', exit: 0, passed: pin.expected_changes[k] ? pin.expected_changes[k].passed : v.passed }]]));
    assert(compare(good, pin).problems.length === 0, 'compare: a matching run must PASS');
    const id = 'CA1-TAXONOMY-LIVE';
    const drop = { ...good, [id]: [{ ...good[id][0], passed: good[id][0].passed - 1 }] };
    const gone = { ...good }; delete gone[id];
    const red = { ...good, [id]: [{ ...good[id][0], status: 'FAIL', exit: 1 }] };
    assert(compare(drop, pin).problems.length && compare(gone, pin).problems.length && compare(red, pin).problems.length, 'compare: a lower count / missing / red gate must FAIL');
    return `live ${live.length}, offline ${off.length} (= ${pin.offline_before.length} + ${pin.offline_added.length}); 3/3 drifts caught`;
  });
  await test('B-9 QF1-DB BF-3 diagnostic: failure-only, asserts unchanged, safe DIAG lines', () => {
    const QF = disk('scripts/test_qf1_db.cjs');
    const { DIAG_RX } = require(path.join(ROOT, 'scripts/ci/run-quiet.cjs'));
    const bf3Problems = (t) => {
      const p = [];
      const call = "      if (r.fx !== 2 || r.n !== 0) await bf3Diag(r, mock.mockId); // CI-SPEED-1 (owner 2026-12-13): diagnostic only\n      assert(r.fx === 2, `${r.fx} of 2 fixture mock questions in scope`);\n      assert(r.n === 0, `${r.n} rows`);";
      if (!t.includes(call)) p.push('the failure-only call + the two unchanged asserts');
      const body = (t.match(/const bf3Diag = async[\s\S]*?\n  };\n/) || [''])[0];
      if (!body) p.push('bf3Diag missing');
      if (/\b(stem|body|question_text|content|options|explanation)\b/i.test(body.replace(/lifecycle_status/g, ''))) p.push('reads question text columns');
      // a SELECTED id (x.id::text, x.id AS, x.id,) other than left(…, 8); a join (x.id = …) selects nothing
      const sel = body.replace(/left\(\w+\.id::text, 8\)/g, '');
      if (/\b\w+\.id(::text|\s+AS\b|\s*,)/i.test(sel) || !/left\(m\.id::text, 8\) mock/.test(body)) p.push('ids not cut to 8 chars');
      if (/console\.log/.test(body)) p.push('prints outside the gate lines');
      return p;
    };
    const p = bf3Problems(QF);
    assert(!p.length, p.join('; '));
    const samples = ['DIAG BF-3 cond=n fx=2 fxwant=2 n=3 nwant=0', 'DIAG BF-3 row=1 mock=1a2b3c4d tpl=qa-fixture-run-e2e-journey-template status=DRAFT vat=20261213T061644Z mat=20261213T061644Z own=no', 'DIAG BF-3 rows=0', 'DIAG BF-3 diag=failed code=25P02'];
    assert(samples.every((l) => DIAG_RX.test(l)), 'a DIAG sample does not match DIAG_RX');
    const mutant = (a, b) => { if (QF.split(a).length < 2) throw new SetupError(`anchor missing: ${a.slice(0, 40)}`); return bf3Problems(QF.replace(a, b)).length > 0; };
    const cases = [
      ['an assert changed', () => mutant('assert(r.n === 0, `${r.n} rows`);', 'assert(r.n <= 1, `${r.n} rows`);')],
      ['the diagnostic on every run', () => mutant('if (r.fx !== 2 || r.n !== 0) await bf3Diag', 'if (true) await bf3Diag')],
      ['full ids printed', () => mutant('left(m.id::text, 8) mock', 'm.id::text mock')],
      ['question text read', () => mutant('qv.lifecycle_status st,', 'qv.lifecycle_status st, qv.stem,')],
    ];
    const missed = cases.filter(([, fn]) => !fn()).map(([n]) => n);
    assert(!missed.length, `not caught: ${missed.join(', ')}`);
    return `failure-only, asserts unchanged, 4 DIAG forms valid; ${cases.length}/${cases.length} caught`;
  });
  console.log(`CI-SPEED-1-B — ${passed}/${passed + failed} passed`);
  for (const l of out) console.log(l);
  process.exit(failed ? 1 : 0);
})();
