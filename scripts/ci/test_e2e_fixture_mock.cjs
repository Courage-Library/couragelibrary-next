#!/usr/bin/env node
/**
 * E2E-FIXTURE-MOCK (owner decision E2, 2026-12-10) — offline gate (no network, no DB). The live-journeys job runs on ONE
 * committed QA fixture mock per run (scripts/e2e/_e2e-fixture-mock.cjs) instead of a real mock (CONTENT-PURGE-1).
 *   F-1 workflow layout of live-journeys: SWEEP (--older-than 120) is the first fixture step and runs before CREATE;
 *       CREATE runs before the journeys step; E2E-FIXTURE-INVISIBLE is the chain's 2nd gate (right after the QA-session
 *       probe, before every journey gate); DELETE is its own step with `if: always()`, after the journeys step and after
 *       CLEANUP-FINAL, never `|| true`; the final fixture rebuild (FIXTURE-FINAL) is gone; the invisible check has a cap
 *   F-2 negative controls for F-1: delete step missing · delete not always() · sweep missing · sweep after create ·
 *       invisible check missing · invisible check after JOURNEY · FIXTURE-FINAL back
 *   F-3 QA-fixture proofs (pure): fixtureMockProblem / fixtureQuestionProblem / usersProblem accept the fixture and refuse
 *       every non-fixture shape
 *   F-4 deleteRunRows / sweepRuns / createRunRows on a stub q: bottom-up delete order, questions ARCHIVED (no question
 *       delete — QF_IMMUTABLE_VERSION); with the purge function (167) present: archived FIRST, then purged inside a
 *       SAVEPOINT (a refused purge rolls back to it and keeps the archive); ONE QA_FIXTURE_SWEEP audit row; refusals
 *       (active template, non-QA user, foreign question, leftover on create, malformed sweep tag) write NOTHING
 *   F-5 LIVE-WRITE-SCOPE: every write string of the new scripts is pinned to bound ids (scripts/lib/write-scope-scan.cjs)
 *   F-6 consumers: _e2e-env mockIdSource has no real-slug default (CI needs E2E_MOCK_ID); ensure-student-fixture reads
 *       E2E_MOCK_ID and accepts only a hidden QA fixture mock; VAULT-HEALTH VH-1 fails on 0 checked; PAY1-B6 builds its
 *       A-2 / B-4 mocks (no SKIP on the project database); CYCLE_YEARS holds E2E-JOURNEY = 2050 and PAY1-B6
 *   F-7 invisibility helpers: the leak detector and neutralizedBody (on the migrations' function bodies) + their refusals
 * Run: node scripts/ci/test_e2e_fixture_mock.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const WF = read('.github/workflows/ci-gates.yml');
const FX = require(path.join(ROOT, 'scripts/e2e/_e2e-fixture-mock.cjs'));
const INV = require(path.join(ROOT, 'scripts/e2e/assert-fixture-mock-invisible.cjs'));

let passed = 0;
let failed = 0;
const pending = [];
const test = (name, fn) => pending.push([name, fn]);
const assert = (c, m) => { if (!c) throw new Error(m); };

// ------------------------------------------------------------------ F-1 / F-2 workflow layout
function jobBlock(w, name) {
  const i = w.indexOf(`\n  ${name}:\n`);
  if (i < 0) return '';
  const rest = w.slice(i + 1);
  const next = rest.slice(1).search(/\n {2}(?:[a-z][\w-]*:\n|# -{10})/);
  return next > 0 ? rest.slice(0, next + 1) : rest;
}
function steps(job) {
  return job.split(/\n(?= {6}- (?:name|uses):)/).slice(1).map((s) => ({ name: (/- name: (.*)/.exec(s) || [])[1] || '', text: s }));
}
/** → list of problems with the live-journeys fixture-mock layout (empty = ok) */
function layoutProblems(w) {
  const p = [];
  const job = jobBlock(w, 'live-journeys');
  if (!job) return ['no live-journeys job'];
  const st = steps(job);
  const at = (rx) => st.findIndex((s) => rx.test(s.text));
  const sweep = at(/--id E2E-FIXTURE-SWEEP -- node scripts\/e2e\/_e2e-fixture-mock\.cjs sweep/);
  const create = at(/--id E2E-FIXTURE-CREATE -- node scripts\/e2e\/_e2e-fixture-mock\.cjs create/);
  const chain = at(/with-server\.cjs --port=3100 --log="\$RUNNER_TEMP\/server\/server\.log"/);
  const cleanup = at(/--id CLEANUP-FINAL /);
  const del = at(/--id E2E-FIXTURE-DELETE -- node scripts\/e2e\/_e2e-fixture-mock\.cjs delete/);
  if (sweep < 0) p.push('sweep step missing');
  if (create < 0) p.push('create step missing');
  if (chain < 0) p.push('journeys step missing');
  if (del < 0) p.push('delete step missing');
  if (sweep >= 0 && !/sweep --older-than 120\b/.test(st[sweep].text)) p.push('sweep must use --older-than 120 (owner: 2 hours)');
  const fixtureSteps = [sweep, create, del].filter((x) => x >= 0);
  if (sweep >= 0 && Math.min(...fixtureSteps) !== sweep) p.push('sweep is not the first fixture step');
  if (sweep >= 0 && create >= 0 && sweep > create) p.push('sweep runs after create');
  if (create >= 0 && chain >= 0 && create > chain) p.push('create runs after the journeys');
  if (create >= 0 && /\n\s+if:/.test(st[create].text)) p.push('create must run unconditionally (no if:)');
  if (del >= 0) {
    if (!/\n {8}if: always\(\)\n/.test(st[del].text)) p.push('delete step is not if: always()');
    if (/\|\|\s*true/.test(st[del].text)) p.push('delete step swallows its failure (|| true)');
    if (chain >= 0 && del < chain) p.push('delete runs before the journeys');
    if (cleanup >= 0 && del < cleanup) p.push('delete runs before CLEANUP-FINAL');
  }
  if (cleanup < 0) p.push('CLEANUP-FINAL missing');
  if (/FIXTURE-FINAL/.test(job)) p.push('FIXTURE-FINAL is back (it would leave an attempt on the deleted fixture mock)');
  if (chain >= 0) {
    const ids = [...st[chain].text.matchAll(/"\$Q ([A-Z0-9-]+)(?: --keep-log \S+)? -- /g)].map((m) => m[1]);
    if (ids[0] !== 'QA-SESSION-PROBE' || ids[1] !== 'E2E-FIXTURE-INVISIBLE') p.push(`invisible check is not right after the probe (chain starts ${ids.slice(0, 3).join(', ')})`);
    const inv = ids.indexOf('E2E-FIXTURE-INVISIBLE');
    const first = Math.min(...['CLEANUP-1', 'JOURNEY', 'FIXTURE'].map((x) => ids.indexOf(x)).filter((x) => x >= 0));
    if (inv < 0) p.push('invisible check missing');
    else if (inv > first) p.push('invisible check runs after a journey gate');
    if (!/"\$Q E2E-FIXTURE-INVISIBLE -- node scripts\/e2e\/assert-fixture-mock-invisible\.cjs \$B" \\/.test(st[chain].text)) p.push('invisible check line changed');
  }
  return p;
}
const mut = (s, a, b) => { if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 60)}`); return s.replace(a, b); };

test('F-1 live-journeys layout: SWEEP first → CREATE → journeys (INVISIBLE right after the probe) → CLEANUP-FINAL → DELETE (always); no FIXTURE-FINAL; cap present', () => {
  const p = layoutProblems(WF);
  assert(p.length === 0, p.join('; '));
  const caps = JSON.parse(read('scripts/ci/live-gate-caps.json')).gates;
  assert(caps['E2E-FIXTURE-INVISIBLE'] && caps['E2E-FIXTURE-INVISIBLE'].cap >= 120 && caps['E2E-FIXTURE-INVISIBLE'].cap <= 900, 'E2E-FIXTURE-INVISIBLE has no valid cap');
  return 'sweep → create → probe → invisible → journeys → CLEANUP-FINAL → delete (always)';
});

test('F-2 negative controls: each broken layout is caught', () => {
  const DEL = '      - name: QA fixture mock — delete this run\'s rows (always; after CLEANUP-FINAL; a failure fails the job)\n        if: always()\n        run: node scripts/ci/run-quiet.cjs --id E2E-FIXTURE-DELETE -- node scripts/e2e/_e2e-fixture-mock.cjs delete\n';
  const SWEEP = '      - name: QA fixture mock — sweep runs older than 2 h (first; committed, one QA_FIXTURE_SWEEP audit row)\n        run: node scripts/ci/run-quiet.cjs --id E2E-FIXTURE-SWEEP -- node scripts/e2e/_e2e-fixture-mock.cjs sweep --older-than 120\n';
  const CREATE = '      - name: QA fixture mock — create this run\'s (committed; E2E_MOCK_ID + E2E_FIXTURE_RUN to $GITHUB_ENV)\n        run: node scripts/ci/run-quiet.cjs --id E2E-FIXTURE-CREATE -- node scripts/e2e/_e2e-fixture-mock.cjs create\n';
  const INV = '            "$Q E2E-FIXTURE-INVISIBLE -- node scripts/e2e/assert-fixture-mock-invisible.cjs $B" \\\n';
  const JOURNEY = '            "$Q JOURNEY -- node scripts/e2e/student-journey.cjs" \\\n';
  const controls = [
    ['delete step missing', () => mut(WF, DEL, ''), /delete step missing/],
    ['delete step not always()', () => mut(WF, DEL, DEL.replace('        if: always()\n', '')), /not if: always\(\)/],
    ['delete step || true', () => mut(WF, DEL, DEL.replace(' delete\n', ' delete || true\n')), /swallows/],
    ['sweep missing', () => mut(WF, SWEEP, ''), /sweep step missing/],
    ['sweep after create', () => mut(mut(WF, SWEEP, ''), CREATE, CREATE + SWEEP), /sweep runs after create|not the first/],
    ['sweep with another age', () => mut(WF, '--older-than 120', '--older-than 600'), /--older-than 120/],
    ['invisible check missing', () => mut(WF, INV, ''), /invisible check (missing|is not right after)/],
    ['invisible check after JOURNEY', () => mut(mut(WF, INV, ''), JOURNEY, JOURNEY + INV), /invisible check/],
    ['FIXTURE-FINAL back', () => mut(WF, 'node scripts/ci/kill-leftover-server.cjs --port=3100 || true\n', 'node scripts/ci/kill-leftover-server.cjs --port=3100 || true\n          node scripts/ci/run-quiet.cjs --id FIXTURE-FINAL -- node scripts/e2e/ensure-student-fixture.cjs http://localhost:3100 || true\n'), /FIXTURE-FINAL/],
  ];
  const missed = controls.filter(([, f, rx]) => !layoutProblems(f()).some((x) => rx.test(x))).map(([n]) => n);
  assert(missed.length === 0, `not caught: ${missed.join(', ')}`);
  return `${controls.length} negative controls caught`;
});

// ------------------------------------------------------------------ F-3 pure proofs
const TAG = 'mabc123x9z';
const goodMock = { id: '11111111-1111-4111-8111-111111111111', slug: FX.MOCK_PREFIX + TAG, is_dynamic: false, template_id: 't1', template_slug: FX.TEMPLATE_SLUG, template_active: false, exam_id: 'E', cycle_id: 'C', pattern_id: 'P', exam_slug: 'qa-syllabus-test' };
test('F-3 fixtureMockProblem / fixtureQuestionProblem / usersProblem: accept the fixture, refuse everything else', () => {
  assert(FX.fixtureMockProblem(goodMock, TAG) === null, 'the fixture mock is refused');
  const badMocks = [
    [{ ...goodMock, slug: 'ssc-cgl-daily-monday-mock' }, 'real slug'], [{ ...goodMock, template_active: true }, 'active template'],
    [{ ...goodMock, exam_slug: 'ssc-cgl' }, 'real exam'], [{ ...goodMock, template_slug: 'ssc-cgl-template' }, 'other template'],
    [{ ...goodMock, is_dynamic: true }, 'dynamic'], [null, 'missing'],
  ];
  for (const [m, why] of badMocks) assert(FX.fixtureMockProblem(m, TAG) !== null, `mock accepted: ${why}`);
  assert(FX.fixtureMockProblem(goodMock, 'BAD TAG!') !== null, 'bad tag accepted');
  const ctx = { bankTopic: 'T', qaExamId: 'E', tag: TAG };
  const goodQ = { id: 'q', topic: 'T', exam: 'E', versions: 1, tagged: 1, other_mocks: 0 };
  assert(FX.fixtureQuestionProblem(goodQ, ctx) === null, 'the fixture question is refused');
  for (const [qq, why] of [[{ ...goodQ, topic: 'X' }, 'real topic'], [{ ...goodQ, exam: 'X' }, 'real exam'], [{ ...goodQ, tagged: 0 }, 'untagged stem'], [{ ...goodQ, versions: 2, tagged: 1 }, 'a second untagged version'], [{ ...goodQ, other_mocks: 1 }, 'in another mock']]) {
    assert(FX.fixtureQuestionProblem(qq, ctx) !== null, `question accepted: ${why}`);
  }
  const qa = ['qa-student@courage-library.test', 'qa-admin@courage-library.test'];
  assert(FX.usersProblem(['qa-student@courage-library.test'], qa) === null, 'a QA identity is refused');
  assert(FX.usersProblem(['someone@example.com'], qa) !== null && FX.usersProblem([null], qa) !== null, 'a real / unknown user is accepted');
  assert(FX.usersProblem(['qa-student@courage-library.test']) === null, 'the identities document does not list qa-student');
  return `${badMocks.length + 6} refusals`;
});

// ------------------------------------------------------------------ F-4 stub q
function stub({ mock = goodMock, qs = [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', topic: 'T', exam: 'E', versions: 1, tagged: 1, other_mocks: 0 }], users = [{ email: 'qa-student@courage-library.test' }], purgeFn = false, purgeRefuses = false, doomed = [], leftover = { mocks: 0, templates: 0 } } = {}) {
  const log = [];
  const q = async (sql, params = []) => {
    const s = sql.replace(/\s+/g, ' ').trim();
    log.push(s);
    if (/^select id::text id from public\.exams where slug = \$1/.test(s)) return [{ id: 'E' }];
    if (/^select slug from public\.exams where id = \$1/.test(s)) return [{ slug: 'qa-syllabus-test' }];
    if (/from public\.canonical_taxonomy_nodes/.test(s)) return [{ id: 'T' }];
    if (/from public\.mock_tests m join public\.mock_templates t on t\.id = m\.template_id join public\.exams e/.test(s)) return mock ? [mock] : [];
    if (/other_mocks/.test(s)) return qs;
    if (/^select id::text id from public\.question_versions/.test(s)) return [{ id: 'v1' }];
    if (/^select id::text id from public\.test_attempts/.test(s)) return [{ id: 'a1' }];
    if (/^select id::text id from public\.attempt_answers/.test(s)) return [{ id: 'aa1' }];
    if (/left join auth\.users/.test(s)) return users;
    if (/from pg_constraint/.test(s)) return [];
    if (/^select id::text id from public\.mock_sections/.test(s)) return [{ id: 's1' }];
    if (/^select count\(\*\)::int c from public\.mock_tests where template_id/.test(s)) return [{ c: 0 }];
    if (/^select count\(\*\)::int c from public\.mock_templates where pattern_id/.test(s)) return [{ c: 0 }];
    if (/exam_cycle_id = \$1::uuid\) \+/.test(s)) return [{ c: 0 }];
    if (/to_regprocedure/.test(s)) return [{ fn: purgeFn }];
    if (/fn_qa_fixture_purge_questions/.test(s)) {
      if (purgeRefuses) throw new Error('QA_FIXTURE_PURGE_REFUSED: a question is still referenced');
      return [{ r: { purged: params[0].length } }];
    }
    if (/^update public\.questions set status = 'archived'/.test(s)) return params[0].map((id) => ({ id }));
    if (/^select m\.slug from public\.mock_tests m where m\.slug like/.test(s)) return doomed;
    if (/^select \(select count\(\*\)::int from public\.mock_tests where slug like/.test(s)) return [leftover];
    if (/^(delete|insert)/.test(s)) return [{}];
    return [];
  };
  return { q, log, writes: () => log.filter((s) => /^(delete|update|insert)\b/i.test(s) || /fn_qa_fixture_purge_questions\(\$1/.test(s)) };
}

test('F-4 deleteRunRows / sweepRuns / createRunRows (stub): bottom-up order, questions archived, purge function when present, one sweep audit row; refusals write nothing', async () => {
  const a = stub();
  const r = await FX.deleteRunRows(a.q, TAG);
  const order = a.writes().map((s) => (/^delete from public\.(\w+)/.exec(s) || /^update public\.(\w+)/.exec(s) || [null, s.slice(0, 20)])[1]);
  const want = ['user_mistake_occurrences', 'user_mistake_vault', 'practice_answers', 'user_question_bookmarks', 'section_results', 'test_results', 'test_attempts', 'mock_questions', 'mock_sections', 'access_policies', 'mock_tests', 'mock_templates', 'exam_patterns', 'exam_cycles', 'questions'];
  assert(JSON.stringify(order) === JSON.stringify(want), `order ${order.join(' > ')}`);
  assert(!a.log.some((s) => /delete from public\.(questions|question_versions|question_options|question_answers|question_version_authoring)\b/.test(s)), 'a question row is DELETED (QF_IMMUTABLE_VERSION)');
  assert(r.found && r.archived === 1 && r.purged === 0 && r.mock_tests === 1, JSON.stringify(r));
  const b = stub({ purgeFn: true });
  const rb = await FX.deleteRunRows(b.q, TAG);
  const iUpd = b.log.findIndex((s) => /^update public\.questions set status = 'archived'/.test(s));
  const iSp = b.log.indexOf('SAVEPOINT qa_fixture_purge');
  const iPurge = b.log.findIndex((s) => /fn_qa_fixture_purge_questions\(\$1/.test(s));
  assert(rb.purged === 1 && rb.archived === 1 && iUpd >= 0 && iUpd < iSp && iSp < iPurge && b.log.includes('RELEASE SAVEPOINT qa_fixture_purge'),
    `with the purge function: archive first, then purge in a savepoint (${JSON.stringify(rb)} · upd ${iUpd} sp ${iSp} purge ${iPurge})`);
  const pr = stub({ purgeFn: true, purgeRefuses: true });
  const rr = await FX.deleteRunRows(pr.q, TAG);
  assert(rr.archived === 1 && rr.purged === 0 && rr.purgeRefused === true && pr.log.includes('ROLLBACK TO SAVEPOINT qa_fixture_purge') && !pr.log.includes('RELEASE SAVEPOINT qa_fixture_purge'),
    `a refused purge must roll back to the savepoint and keep the archive (${JSON.stringify(rr)})`);
  const gone = stub({ mock: null });
  assert((await FX.deleteRunRows(gone.q, TAG)).found === false && gone.writes().length === 0, 'a gone run must be a no-op');
  const refusals = [
    ['active template', { mock: { ...goodMock, template_active: true } }, /ACTIVE/],
    ['real exam', { mock: { ...goodMock, exam_slug: 'ssc-cgl' } }, /QA exam/],
    ['non-QA user', { users: [{ email: 'someone@example.com' }] }, /not permanent QA identities/],
    ['foreign question', { qs: [{ id: 'aaaaaaaa-0000-4000-8000-000000000002', topic: 'REAL', exam: 'E', versions: 1, tagged: 1, other_mocks: 0 }] }, /bank topic/],
  ];
  for (const [why, opts, rx] of refusals) {
    const s = stub(opts);
    let err = null;
    try { await FX.deleteRunRows(s.q, TAG); } catch (e) { err = e; }
    assert(err && rx.test(err.message) && s.writes().length === 0, `${why}: ${err ? err.message : 'not refused'} · writes ${s.writes().length}`);
  }
  const sw = stub({ doomed: [{ slug: FX.MOCK_PREFIX + TAG }] });
  const out = await FX.sweepRuns(sw.q, { olderThanMinutes: 120 });
  const audits = sw.log.filter((s) => /insert into public\.admin_audit_logs/.test(s) && /'QA_FIXTURE_SWEEP'/.test(s));
  assert(out.length === 1 && audits.length === 1, `sweep: ${out.length} run(s), ${audits.length} audit row(s)`);
  assert(sw.log.some((s) => /make_interval\(mins => \$2\)/.test(s)), 'sweep is not age-bounded');
  const none = stub();
  assert((await FX.sweepRuns(none.q)).length === 0 && none.writes().length === 0, 'an empty sweep writes');
  const badTag = stub({ doomed: [{ slug: `${FX.MOCK_PREFIX}NOT A TAG` }] });
  let e2 = null;
  try { await FX.sweepRuns(badTag.q); } catch (e) { e2 = e; }
  assert(e2 && badTag.writes().length === 0, 'a malformed fixture slug is swept');
  const lo = stub({ leftover: { mocks: 1, templates: 1 } });
  let e3 = null;
  try { await FX.createRunRows(lo.q, TAG); } catch (e) { e3 = e; }
  assert(e3 && /E2E_FIXTURE_LEFTOVER/.test(e3.message) && lo.writes().length === 0, 'create over a leftover is not refused');
  return `${want.length} steps in order; ${refusals.length + 3} refusals write nothing; sweep audit 1 row`;
});

// ------------------------------------------------------------------ F-5 write scope
test('F-5 LIVE-WRITE-SCOPE: every write of the new e2e scripts is pinned to bound ids', () => {
  const SCAN = require(path.join(ROOT, 'scripts/lib/write-scope-scan.cjs'));
  const files = ['scripts/e2e/_e2e-fixture-mock.cjs', 'scripts/e2e/assert-fixture-mock-invisible.cjs'];
  const found = SCAN.scan(Object.fromEntries(files.map((f) => [f, read(f)])));
  const wide = found.filter((x) => x.cls !== 'pinned');
  assert(found.length >= 10 && wide.length === 0, `${found.length} writes; not pinned: ${wide.map((x) => `${x.file}:${x.line}`).join(', ')}`);
  const inv = found.filter((x) => x.file.endsWith('invisible.cjs'));
  assert(inv.length === 0, 'the invisibility check writes');
  return `${found.length} pinned writes; the invisibility check writes nothing`;
});

// ------------------------------------------------------------------ F-6 consumers
test('F-6 consumers: no real-mock default anywhere; VAULT-HEALTH never vacuous; PAY1-B6 builds its mocks; cycle years', () => {
  const env = read('scripts/e2e/_e2e-env.cjs');
  assert(!/ssc-cgl-daily-monday-mock/.test(env.replace(/\/\*[\s\S]*?\*\//g, '')), '_e2e-env still defaults to a real mock');
  const src = /function mockIdSource\(get = env\) \{[\s\S]*?\n\}\n/.exec(env);
  assert(src, 'mockIdSource missing');
  const mockIdSource = new Function(`${src[0]}; return mockIdSource;`)();
  const g = (o) => (k) => o[k];
  const id = '11111111-1111-4111-8111-111111111111';
  const throws = (f) => { try { f(); return false; } catch { return true; } };
  assert(mockIdSource(g({ E2E_MOCK_ID: id })).id === id, 'E2E_MOCK_ID not used');
  assert(throws(() => mockIdSource(g({ CI: 'true' }))) && throws(() => mockIdSource(g({ CI: 'true', E2E_MOCK_SLUG: 'x' }))), 'CI without E2E_MOCK_ID did not fail');
  assert(throws(() => mockIdSource(g({}))), 'no id and no slug did not fail (a hidden default)');
  assert(throws(() => mockIdSource(g({ E2E_MOCK_ID: 'ssc-cgl' }))), 'a non-uuid E2E_MOCK_ID accepted');
  assert(mockIdSource(g({ E2E_MOCK_SLUG: 'manual' })).slug === 'manual', 'a manual local slug refused');
  assert(/const MOCK = await resolveMockId\(\);/.test(read('scripts/e2e/student-journey.cjs')), 'the journey does not resolve its mock through _e2e-env');
  const fixture = read('scripts/e2e/ensure-student-fixture.cjs');
  assert(/const MOCK_ID = process\.env\.E2E_MOCK_ID/.test(fixture) && !/e\.slug = 'ssc-cgl'|'ssc-cgl-daily-monday-mock'/.test(fixture), 'ensure-student-fixture still picks a real SSC CGL mock');
  assert(/r\.slug\.startsWith\(FIXTURE_PREFIX\) && r\.template_active === false && r\.exam_slug === 'qa-syllabus-test'/.test(fixture) && /r\.tier !== 'FREE'/.test(fixture), 'ensure-student-fixture accepts a non-fixture / non-FREE mock');
  const vh = read('scripts/live/test_vault_health.cjs');
  assert(/result\(r\.missing === 0 && r\.attempts_with_wrong >= 1,/.test(vh), 'VAULT-HEALTH VH-1 passes with 0 attempts checked');
  const b6 = read('scripts/live/test_pay1_b6.cjs');
  assert(!/no mock tests in this database|fewer than 3 mock tests/.test(b6) && /qaFixtureMock\(cq, 'PAY1-B6', \{ slugSuffix: 'a2' \}\)/.test(b6) && /for \(const sfx of \['b4-1', 'b4-2', 'b4-3'\]\)/.test(b6), 'PAY1-B6 A-2 / B-4 still pick real mocks or SKIP');
  const { CYCLE_YEARS } = require(path.join(ROOT, 'scripts/live/_qa-mock.cjs'));
  assert(CYCLE_YEARS['E2E-JOURNEY'] === FX.CYCLE_YEAR && CYCLE_YEARS['PAY1-B6'], `cycle years: E2E-JOURNEY ${CYCLE_YEARS['E2E-JOURNEY']} (want ${FX.CYCLE_YEAR}), PAY1-B6 ${CYCLE_YEARS['PAY1-B6']}`);
  assert(FX.COUNT >= 12 && FX.COUNT / FX.SECTIONS >= 6, 'the fixture mock must hold ≥ 6 questions in section 1 (the journey answers 6, 3 wrong)');
  return 'E2E_MOCK_ID required in CI; 0-checked VAULT-HEALTH fails; PAY1-B6 1 + 3 fixture mocks';
});

// ------------------------------------------------------------------ F-7 invisibility helpers
test('F-7 invisibility helpers: leak detector + neutralizedBody on the migrations\' bodies; refusals on a changed function', () => {
  const m = { id: '11111111-1111-4111-8111-111111111111', slug: `${FX.MOCK_PREFIX}${TAG}`, title: 'E2E-JOURNEY QA fixture mock' };
  const mk = INV.leakMarkers(m);
  assert(INV.leaks(`<a href="/mock-tests/${m.id}">`, mk).length === 1 && INV.leaks('<html>clean</html>', mk).length === 0, 'leak detector');
  const body = (file, name) => {
    const s = read(file);
    const defs = [...s.matchAll(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g'))];
    assert(defs.length, `${name} not defined in ${file}`);
    const i = defs[defs.length - 1].index;
    const j = s.indexOf('AS $$', i);
    const k = s.indexOf('$$;', j + 5);
    return `CREATE OR REPLACE FUNCTION public.${name}() AS $function$${s.slice(j + 5, k)}$function$`;
  };
  const em = body('supabase/migrations/20261209000163_mock_medium.sql', 'fn_public_exam_mocks');
  const mc = body('supabase/migrations/20261116000145_pay1_b2b_public_reads.sql', 'fn_public_mock_counts');
  const n1 = INV.neutralizedBody(em, { examParam: true });
  const n2 = INV.neutralizedBody(mc);
  assert(!/is_active = true|qa-fixture-run-/.test(n1 + n2) && /\$1::uuid/.test(n1) && !/p_exam_id/.test(n1), 'filters not neutralized');
  const throws = (f) => { try { f(); return false; } catch { return true; } };
  assert(throws(() => INV.neutralizedBody(em.replace("AND m.slug NOT LIKE 'qa-fixture-run-%'", ''), { examParam: true })), 'a removed filter is not reported');
  assert(throws(() => INV.neutralizedBody('no body')), 'a missing body is not reported');
  return 'detector + NC-1 body rewrite verified on 163 / 145';
});

(async () => {
  console.log('E2E-FIXTURE-MOCK — the live-journeys QA fixture mock (owner E2)');
  for (const [name, fn] of pending) {
    try {
      const info = await fn();
      passed++;
      console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name} — ${String(e && e.message).slice(0, 500)}`);
    }
  }
  console.log(`\nE2E-FIXTURE-MOCK: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
