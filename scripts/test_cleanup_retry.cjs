#!/usr/bin/env node
/**
 * CLEANUP-2-FIX (owner GO 2026-12-06) — offline gate CLEANUP-RETRY (no network, no DB): the QA-student cleanup retries
 * only transient failures, never masks a real leftover, and always says why it failed (names only).
 *   R-1 a row committed by another session during attempt 1 (LEFT) → attempt 2 passes; one WARN line; waited 3 s
 *   R-2 a table the cleanup forgot (LEFT every time) → FAILS after 3 attempts, 3 DIAG lines naming the table
 *   R-3 a lock wait (55P03) / deadlock (40P01) → retried and passes
 *   R-4 NOT retried: a battle room with other players (REFUSED), a statement timeout (57014), an unknown error
 *   R-5 the time budget: slow attempts → no attempt starts after 75 s (cap 120 s)
 *   R-6 the DIAG lines pass run-quiet's strict format + log scan (echoed for a failing gate); no ids / e-mails
 *   R-7 the final FAIL line's first word is run-quiet's failing check ID (failing [LEFT]); a retried pass → warns 1
 *   W-1 wiring: cleanup-student.cjs runs ONE transaction per attempt on a fresh connection through runWithRetry; the
 *       "nothing references the student" check is unchanged and throws CLEANUP_LEFT with the leftovers; the battle-room
 *       refusal is CLEANUP_REFUSED; the cap of CLEANUP-1 / CLEANUP-2 covers the budget + one attempt
 *   G-1 registered in the CI offline list
 *   N-1…N-7 negative controls (each must FAIL)
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const RQ = require(path.join(ROOT, 'scripts/ci/run-quiet.cjs'));

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 500)}`}`);
};

const F = { retry: 'scripts/e2e/cleanup-retry.cjs', cleanup: 'scripts/e2e/cleanup-student.cjs', caps: 'scripts/ci/live-gate-caps.json', ci: '.github/workflows/ci-gates.yml' };
const SRC = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, read(f)]));
const loadRetry = (text) => {
  const f = path.join(ROOT, F.retry);
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(text, f);
  return m.exports;
};
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const left = (...items) => Object.assign(new Error(`rows still reference the student: ${items.join(', ')}`), { code: 'CLEANUP_LEFT', left: items });
const pgErr = (code, msg) => Object.assign(new Error(msg), { code });

/** run fn-script (list of outcomes per attempt) through runWithRetry with a fake clock */
async function scenario(R, outcomes, { attemptMs = 25000 } = {}) {
  const logs = [];
  const sleeps = [];
  let t = 0;
  let calls = 0;
  const now = () => t;
  const sleep = async (ms) => { sleeps.push(ms); t += ms; };
  let result = null;
  let error = null;
  try {
    result = await R.runWithRetry(async () => {
      const o = outcomes[Math.min(calls, outcomes.length - 1)];
      calls++;
      t += attemptMs;
      if (o instanceof Error) throw o;
      return o;
    }, { sleep, now, log: (l) => logs.push(l) });
  } catch (e) {
    error = e;
  }
  return { result, error, logs, sleeps, calls, diag: logs.filter((l) => l.startsWith('DIAG ')), warns: logs.filter((l) => /\bWARN\b/.test(l)) };
}

async function rules(src) {
  const bad = [];
  const rule = (name, ok, detail = '') => { if (!ok) bad.push(`${name}${detail ? ` (${String(detail).slice(0, 300)})` : ''}`); };
  let R;
  try { R = loadRetry(src.retry); } catch (e) { return [`load: ${e.message}`]; }

  const r1 = await scenario(R, [left('learning_activity_events.user_id=1'), { ok: 1 }]);
  rule('R-1 transient LEFT → passes on attempt 2, one WARN, waited 3 s', !r1.error && r1.result && r1.calls === 2 && r1.warns.length === 1 && r1.sleeps.join() === '3000' && r1.diag.length === 1, JSON.stringify({ e: r1.error && r1.error.message, calls: r1.calls, warns: r1.warns, sleeps: r1.sleeps }));

  const r2 = await scenario(R, [left('forgotten_table.user_id=2')]);
  rule('R-2 a forgotten table fails after 3 attempts, never masked', !!r2.error && r2.calls === 3 && r2.diag.length === 3 && r2.diag.every((l) => /reason=LEFT/.test(l) && /tables=forgotten_table/.test(l)) && r2.error.cleanup && r2.error.cleanup.attempts === 3 && r2.error.cleanup.reason === 'LEFT', JSON.stringify({ calls: r2.calls, diag: r2.diag, c: r2.error && r2.error.cleanup }));

  const r3a = await scenario(R, [pgErr('55P03', 'canceling statement due to lock timeout'), { ok: 1 }]);
  const r3b = await scenario(R, [pgErr('40P01', 'deadlock detected'), pgErr('40P01', 'deadlock detected'), { ok: 1 }]);
  rule('R-3 lock timeout / deadlock retried and pass', !r3a.error && r3a.calls === 2 && !r3b.error && r3b.calls === 3 && r3b.sleeps.join() === '3000,6000');

  const r4 = await Promise.all([
    scenario(R, [Object.assign(new Error('battle room has other participants — refusing to delete'), { code: 'CLEANUP_REFUSED' }), { ok: 1 }]),
    scenario(R, [pgErr('57014', 'canceling statement due to statement timeout'), { ok: 1 }]),
    scenario(R, [new Error('something odd'), { ok: 1 }]),
  ]);
  rule('R-4 refused / statement timeout / unknown → one attempt only', r4.every((x) => x.error && x.calls === 1 && x.sleeps.length === 0) && r4[0].error.cleanup.reason === 'REFUSED' && r4[1].error.cleanup.reason === 'STATEMENT_TIMEOUT', JSON.stringify(r4.map((x) => [x.calls, x.error && x.error.cleanup])));

  const r5 = await scenario(R, [left('a.user_id=1')], { attemptMs: 40000 });
  rule('R-5 budget: no attempt starts after 75 s', !!r5.error && r5.calls === 2, `calls ${r5.calls}`);

  const echoed = RQ.diagLines(['  FAIL  LEFT x', ...r2.diag].join('\n'), 1, ['FAKE_SECRET_VALUE_0123456789']);
  rule('R-6 DIAG lines pass run-quiet format + scan (echoed); names only', echoed.length === 3 && r2.diag.every((l) => RQ.DIAG_RX.test(l)) && !r2.diag.some((l) => /@|[0-9a-f]{8}-[0-9a-f]{4}/.test(l)), JSON.stringify({ echoed, diag: r2.diag }));

  // R-7: the cleanup's final FAIL line → run-quiet's failing check ID; a retried pass → warns 1
  const failLine = (src.cleanup.match(/console\.log\(`  FAIL  \$\{info\.reason\}[^`]*`\)/) || [''])[0];
  const sample = failLine ? `  FAIL  LEFT the cleanup rolled back after 3 attempt(s): LEFT(forgotten_table)` : '';
  const s1 = RQ.summarize([...r2.diag, sample].join('\n'));
  const s2 = RQ.summarize(r1.logs.join('\n'));
  rule('R-7 failing [LEFT] in the summary; a retried pass shows warns 1', !!failLine && s1.ids.join() === 'LEFT' && s1.failLines === 1 && s2.warns === 1 && s2.failLines === 0, JSON.stringify({ failLine: !!failLine, s1, s2 }));

  // W-1 wiring
  const cl = strip(src.cleanup);
  const onceStart = cl.indexOf('const once = async () => {');
  const runIdx = cl.indexOf('counts = await runWithRetry(once)');
  const body = onceStart > 0 && runIdx > onceStart ? cl.slice(onceStart, runIdx) : '';
  rule('W-1a one transaction per attempt on a fresh connection, through runWithRetry', !!body && /new Client\(pgConfig\(\)\)/.test(body) && /await c\.connect\(\)/.test(body) && /await safeBegin\(c\)/.test(body) && /await c\.query\('COMMIT'\)/.test(body) && /await c\.query\('ROLLBACK'\)/.test(body) && /throw e;/.test(body) && /return counts;/.test(body) && /require\('\.\/cleanup-retry\.cjs'\)/.test(cl));
  rule('W-1b the "nothing references the student" check unchanged; it throws CLEANUP_LEFT with the leftovers', /information_schema\.columns WHERE table_schema = 'public' AND column_name = 'user_id'/.test(body) && /if \(left\.length\) throw Object\.assign\(new Error\('rows still reference the student: ' \+ left\.join\(', '\)\), \{ code: 'CLEANUP_LEFT', left \}\)/.test(body));
  rule('W-1c battle-room refusal is CLEANUP_REFUSED (never retried)', /code: 'CLEANUP_REFUSED'/.test(body));
  rule('W-1d the permanent-identity refusal still runs before any connection', cl.indexOf('if (!KEEP_USER && isPermanentIdentity(EMAIL))') > 0 && cl.indexOf('if (!KEEP_USER && isPermanentIdentity(EMAIL))') < cl.indexOf('await c.connect()'));
  const caps = JSON.parse(src.caps).gates;
  const budget = Number((src.retry.match(/budgetMs = (\d+)/) || [])[1]);
  rule('W-1e CLEANUP-1 / CLEANUP-2 caps cover the budget + one attempt', budget > 0 && ['CLEANUP-1', 'CLEANUP-2'].every((k) => caps[k] && caps[k].cap * 1000 >= budget + caps[k].measured * 1000 + 6000), JSON.stringify({ budget, c1: caps['CLEANUP-1'], c2: caps['CLEANUP-2'] }));
  return bad;
}

(async () => {
  const real = await rules(SRC);
  for (const id of ['R-1', 'R-2', 'R-3', 'R-4', 'R-5', 'R-6', 'R-7', 'W-1']) {
    const mine = real.filter((b) => b.startsWith(id) || b.startsWith('load'));
    check(id, mine.length === 0, mine.join('; '));
  }
  check('G-1 registered in the CI offline list', /node scripts\/test_cleanup_retry\.cjs/.test(SRC.ci));

  const mutate = (key, from, to) => (SRC[key].includes(from) ? { ...SRC, [key]: SRC[key].replace(from, to) } : null);
  const NEG = [
    ['N-1 a LEFT is not retried', mutate('retry', "return { reason: 'LEFT', retry: true,", "return { reason: 'LEFT', retry: false,")],
    ['N-2 everything retried (a refused battle room too)', mutate('retry', 'if (!cls.retry || i === attempts', 'if (i === attempts')],
    ['N-3 a persistent leftover swallowed after the last attempt', mutate('retry', '        e.cleanup = { attempts: i, reasons, reason: cls.reason };\n        throw e;', '        return null;')],
    ['N-4 no DIAG line', mutate('retry', '      log(diagLine(i, cls, now() - t0));', '')],
    ['N-5 no WARN after a retried pass', mutate('retry', "      if (reasons.length) log(`  WARN  CLEANUP passed on attempt ${i} after ${reasons.join(', ')}`);", '')],
    ['N-6 no time budget', mutate('retry', ' || now() - start + wait > budgetMs', '')],
    ['N-7 the cleanup without the retry', mutate('cleanup', 'counts = await runWithRetry(once)', 'counts = await once()')],
  ];
  for (const [name, src] of NEG) {
    if (!src) { check(`${name} → caught`, false, 'mutation target not found'); continue; }
    check(`${name} → caught`, (await rules(src)).length > 0, 'not caught');
  }
  console.log(`\nCLEANUP-RETRY: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
