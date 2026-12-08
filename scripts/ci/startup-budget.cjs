#!/usr/bin/env node
/**
 * CF-STARTUP-CPU (owner, 2026-12-08) — the worker's startup budget, WARN-ONLY.
 *
 * Cloudflare refused an upload once because the worker's startup exceeded its CPU limit (code 10021, cloudflare-deploy
 * run 47965565077). This step profiles startup on the runner with `wrangler check startup` (a dry-run bundle profiled
 * locally — nothing is uploaded) and prints ONE line of numbers. Over the budget, or if the check cannot run, it prints
 * a WARN line. It NEVER fails the deploy (exit 0 always) and NEVER prints wrangler's own output (the repo is public).
 * The runner's CPU is not Cloudflare's: the number is a trend, not the limit itself.
 *
 *   node scripts/ci/startup-budget.cjs [--budget-ms 500]
 *   node scripts/ci/startup-budget.cjs --self-test
 */
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');

const DEFAULT_BUDGET_MS = 500; // owner target: ≤ 50 % of Cloudflare's 1 s startup limit

/** the numbers only — anything else in wrangler's output is ignored */
function parse(out) {
  const s = String(out || '');
  const a = /Active:\s*([0-9]+(?:\.[0-9]+)?)\s*ms/.exec(s);
  const b = /Bundle:\s*([0-9]+(?:\.[0-9]+)?)\s*KiB\s*\/\s*gzip:\s*([0-9]+(?:\.[0-9]+)?)\s*KiB/.exec(s);
  return { activeMs: a ? Number(a[1]) : null, bundleKiB: b ? Number(b[1]) : null, gzipKiB: b ? Number(b[2]) : null };
}

/** the lines this step prints, from the check's exit status and output */
function report(status, out, budgetMs) {
  const n = parse(out);
  if (status !== 0 || n.activeMs === null) {
    return [`WARN  CF-STARTUP-CPU the startup check could not run (exit ${status === null ? 'signal' : status}) — output withheld; the deploy continues`];
  }
  const size = n.bundleKiB === null ? 'script size unknown' : `script ${Math.round(n.bundleKiB)} KiB / gzip ${Math.round(n.gzipKiB)} KiB`;
  const lines = [`STARTUP  active ${Math.round(n.activeMs)} ms on the runner (budget ${budgetMs} ms, warn-only) · ${size}`];
  if (n.activeMs > budgetMs) lines.push(`WARN  CF-STARTUP-CPU startup ${Math.round(n.activeMs)} ms > budget ${budgetMs} ms (runner CPU; Cloudflare refuses an upload over its own limit — code 10021)`);
  return lines;
}

function run(budgetMs, exec = defaultExec) {
  const r = exec();
  for (const l of report(r.status, r.out, budgetMs)) console.log(l);
  return 0;
}

function defaultExec() {
  const prof = path.join(process.env.RUNNER_TEMP || require('os').tmpdir(), 'startup.cpuprofile');
  const r = spawnSync('npx', ['wrangler', 'check', 'startup', '--outfile', prof], { encoding: 'utf8', shell: process.platform === 'win32', timeout: 600000, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, out: `${r.stdout || ''}\n${r.stderr || ''}` };
}

function selfTest() {
  const PLANT = 'acct-9f8e7d6c5b4a39281706f5e4d3c2b1a0 https://x.workers.dev token_AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const OK = `Bundle: 21400.10 KiB / gzip: 5012.00 KiB\n Active: 412.7 ms (including 2 ms garbage collection)\n${PLANT}`;
  const OVER = `Bundle: 28423.00 KiB / gzip: 5565.71 KiB\n Active: 856.6 ms\n${PLANT}`;
  const cases = [
    ['under budget → one STARTUP line, no WARN', report(0, OK, 500), (l) => l.length === 1 && /^STARTUP  active 413 ms/.test(l[0]) && /21400 KiB \/ gzip 5012 KiB/.test(l[0])],
    ['over budget → STARTUP + WARN', report(0, OVER, 500), (l) => l.length === 2 && /^WARN  CF-STARTUP-CPU startup 857 ms > budget 500 ms/.test(l[1])],
    ['the check failed → one WARN, output withheld', report(1, PLANT, 500), (l) => l.length === 1 && /^WARN  CF-STARTUP-CPU the startup check could not run \(exit 1\)/.test(l[0])],
    ['no Active line → WARN, not a pass', report(0, `Bundle: 1 KiB / gzip: 1 KiB\n${PLANT}`, 500), (l) => l.length === 1 && /^WARN /.test(l[0])],
    ['killed → WARN', report(null, '', 500), (l) => /exit signal/.test(l[0])],
  ];
  let ok = true;
  for (const [name, lines, want] of cases) {
    const leaked = lines.some((l) => /acct-|workers\.dev|token_|9f8e7d6c/.test(l));
    if (!want(lines) || leaked) {
      ok = false;
      console.log(`startup-budget self-test FAIL: ${name}${leaked ? ' (wrangler output leaked)' : ''}`);
    }
  }
  // warn-only: an over-budget run and a failed check both exit 0
  // and what run() actually prints never carries wrangler's output
  const quiet = console.log;
  const printed = [];
  console.log = (...a) => printed.push(a.join(' '));
  let codes;
  try {
    codes = [run(500, () => ({ status: 0, out: OVER })), run(500, () => ({ status: 3, out: PLANT }))];
  } finally {
    console.log = quiet;
  }
  if (codes.some((c) => c !== 0)) {
    ok = false;
    console.log('startup-budget self-test FAIL: not warn-only (non-zero exit)');
  }
  if (printed.some((l) => /acct-|workers\.dev|token_|9f8e7d6c/.test(l)) || printed.length !== 3) {
    ok = false;
    console.log(`startup-budget self-test FAIL: run() printed ${printed.length} line(s) / wrangler output`);
  }
  console.log(`startup-budget self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length + 1} cases`);
  return ok;
}

module.exports = { parse, report, run, selfTest, DEFAULT_BUDGET_MS };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  const i = process.argv.indexOf('--budget-ms');
  const budget = i > 0 ? Number(process.argv[i + 1]) : DEFAULT_BUDGET_MS;
  if (!(budget > 0)) {
    console.log('WARN  CF-STARTUP-CPU bad --budget-ms — using the default');
  }
  process.exit(run(budget > 0 ? budget : DEFAULT_BUDGET_MS));
}
