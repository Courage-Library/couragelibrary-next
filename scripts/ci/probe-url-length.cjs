#!/usr/bin/env node
/**
 * WORKER-SIZE-PREPUSH A2 + A3 (owner, 2026-12-31) — PROBE-URL-LENGTH: the push-CI worker probe builds with fake public
 * values (NEXT_PUBLIC_*) of the SAME LENGTH as production's, so its WORKER-SIZE / WORKER-SIZE-RATCHET numbers equal the
 * deploy's (proof A: within ±1 KiB per bucket — build noise).
 *
 * Why: Next inlines `process.env.NEXT_PUBLIC_*` into the route entries. The probe built with a 27-char fake URL against a
 * 40-char production URL and read 2–5 KiB under the deploy (A2 fixed the URL); with the URL fixed it still read 2 KiB under
 * (01e34ef4: route-entries 8582 vs 8584) because its fake Supabase keys were short placeholders (A3).
 *
 * How: reads the NEXT_PUBLIC_* names the deploy build sets (.github/workflows/cloudflare-deploy.yml, job `deploy`, env)
 * and the worker-probe job's literal values (.github/workflows/ci-gates.yml). For every name: the probe sets it; it is a
 * literal, never an expression; a value the deploy sets literally is copied exactly; a value the deploy takes from a
 * secret is obviously fake in the probe (`ci-fake` / `cifake` / `.invalid`, the URL an https .invalid host — the
 * Supabase blackhole); the deploy's value is present in this job; both have the same length. The probe sets no public
 * name the deploy does not.
 * Prints ONE line, PASS or FAIL (names only) — never a value, never a length, never a difference. Exit 1 on FAIL.
 *
 *   node scripts/ci/probe-url-length.cjs
 *   node scripts/ci/probe-url-length.cjs --self-test
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ID = 'PROBE-URL-LENGTH';
const PUBLIC = /^NEXT_PUBLIC_[A-Z0-9_]+$/;
const FAKE = /ci-fake|cifake|\.invalid$/;

/** the literal env block of one job (6-space entries before `steps:`) as { name: value }, quotes removed — pure */
function jobEnv(wf, jobName) {
  const t = String(wf || '').replace(/\r\n/g, '\n');
  const i = t.indexOf(`\n  ${jobName}:\n`);
  if (i < 0) return {};
  const rest = t.slice(i + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  const head = (end < 0 ? rest : rest.slice(0, end + 1)).split('\n    steps:\n')[0];
  const blk = head.split('\n    env:\n')[1];
  if (blk === undefined) return {};
  const out = {};
  for (const line of blk.split('\n')) {
    if (/^ {6}#/.test(line) || !line.trim()) continue;
    const m = line.match(/^ {6}([A-Za-z_][A-Za-z0-9_]*): (.*?)\s*$/);
    if (!m) break;
    out[m[1]] = m[2].replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
  }
  return out;
}

const pub = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => PUBLIC.test(k)));
/** the worker-probe job's NEXT_PUBLIC_* values — pure */
const probeEnv = (wf) => pub(jobEnv(wf, 'worker-probe'));
/** the deploy job's NEXT_PUBLIC_* entries (secret expressions or literals) — pure */
const deployEnv = (cf) => pub(jobEnv(cf, 'deploy'));
/** the worker-probe job's NEXT_PUBLIC_SUPABASE_URL, or '' — pure (kept for callers of A2) */
const probeUrl = (wf) => probeEnv(wf).NEXT_PUBLIC_SUPABASE_URL || '';

/** { code, line } — pure; the line names variables only, never a value or a length */
function verdict(probe, deploy, live) {
  const names = Object.keys(deploy || {});
  if (!names.length) return { code: 1, line: `FAIL  ${ID} no NEXT_PUBLIC_* value found in the deploy job of cloudflare-deploy.yml` };
  const bad = [];
  for (const n of names) {
    const p = (probe || {})[n];
    const d = deploy[n];
    const prod = (live || {})[n] || '';
    if (!p) { bad.push(`the worker-probe job sets no ${n}`); continue; }
    if (/\$\{\{/.test(p)) { bad.push(`the worker-probe value of ${n} is not a literal`); continue; }
    if (!/\$\{\{/.test(d)) { if (p !== d) bad.push(`the worker-probe value of ${n} is not the deploy's literal`); continue; }
    if (n === 'NEXT_PUBLIC_SUPABASE_URL' ? !/^https:\/\/[a-z0-9.-]+\.invalid$/.test(p) : !FAKE.test(p)) { bad.push(`the worker-probe value of ${n} is not an obvious fake`); continue; }
    if (!prod) { bad.push(`${n} is missing in this job`); continue; }
    if (p.length !== prod.length) bad.push(`the worker-probe value and the production value of ${n} differ in length`);
  }
  for (const n of Object.keys(probe || {})) if (!names.includes(n)) bad.push(`the worker-probe job sets ${n}, which the deploy build does not`);
  if (bad.length) return { code: 1, line: `FAIL  ${ID} ${bad.join('; ')} — push CI would measure the worker off; change the worker-probe values in ci-gates.yml + prepush.yml (named OK)` };
  return { code: 0, line: `PASS  ${ID} every public build value (NEXT_PUBLIC_*) of the worker probe has the production value's length (push-CI worker sizes = deploy sizes)` };
}

function run() {
  const rd = (f) => fs.readFileSync(path.join(ROOT, '.github', 'workflows', f), 'utf8');
  const v = verdict(probeEnv(rd('ci-gates.yml')), deployEnv(rd('cloudflare-deploy.yml')), process.env);
  console.log(v.line);
  return v.code;
}

function selfTest() {
  const U = 'https://cl0000000000.ciblackhole.invalid';
  const prodU = 'https://abcdefghijklmnopqrst.supabase.co'; // 40 chars, a made-up ref
  const wf = (extra = '') => `jobs:\n  server-checks:\n    env:\n      NEXT_PUBLIC_SUPABASE_URL: https://ciblackhole.invalid\n  worker-probe:\n    needs: scope\n    env:\n      # a comment\n      NODE_VERSION: '22.12.0'\n      NEXT_PUBLIC_SUPABASE_URL: ${U}\n      NEXT_PUBLIC_SUPABASE_ANON_KEY: ci-fake-anon-key-000\n      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n${extra}    steps:\n      - run: echo\n  live-queue:\n    env:\n      NEXT_PUBLIC_SUPABASE_URL: \${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}\n`;
  const cf = `jobs:\n  deploy:\n    env:\n      PAYLOAD_SHA: x\n      NEXT_PUBLIC_SUPABASE_URL: \${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}\n      NEXT_PUBLIC_SUPABASE_ANON_KEY: \${{ secrets.NEXT_PUBLIC_SUPABASE_ANON_KEY }}\n      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n    steps:\n      - run: echo\n  order:\n    env:\n      NEXT_PUBLIC_X: y\n`;
  const live = { NEXT_PUBLIC_SUPABASE_URL: prodU, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'realkeyrealkeyrealke' };
  const P = probeEnv(wf());
  const D = deployEnv(cf);
  const with_ = (o, k, v) => ({ ...o, [k]: v });
  const without = (o, k) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
  const lines = [];
  const cases = [
    ['reads the worker-probe job (not server-checks / live), public names only', probeUrl(wf()) === U && Object.keys(P).length === 3 && !('NODE_VERSION' in P)],
    ['reads the deploy job (not order)', Object.keys(D).join() === 'NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY,NEXT_PUBLIC_SITE_URL'],
    ['no worker-probe job → empty', probeUrl('jobs:\n  scope:\n    steps:\n') === ''],
    ['same lengths → PASS', verdict(P, D, live).code === 0],
    ['shorter probe URL (the old 27-char URL) → FAIL', verdict(with_(P, 'NEXT_PUBLIC_SUPABASE_URL', 'https://ciblackhole.invalid'), D, live).code === 1],
    ['a key of another length → FAIL', verdict(P, D, with_(live, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'realkey')).code === 1],
    ['production value missing → FAIL, not a pass', verdict(P, D, without(live, 'NEXT_PUBLIC_SUPABASE_ANON_KEY')).code === 1],
    ['probe URL not on the blackhole (.invalid) → FAIL', verdict(with_(P, 'NEXT_PUBLIC_SUPABASE_URL', prodU), D, live).code === 1],
    ['probe key not an obvious fake → FAIL', verdict(with_(P, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'realkeyrealkeyrealke'), D, live).code === 1],
    ['probe value is an expression → FAIL', verdict(with_(P, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', '${{ secrets.K }}'), D, live).code === 1],
    ['probe misses a public name the deploy sets → FAIL', verdict(without(P, 'NEXT_PUBLIC_SUPABASE_ANON_KEY'), D, live).code === 1],
    ['probe sets a public name the deploy does not → FAIL', verdict(with_(P, 'NEXT_PUBLIC_EXTRA', 'ci-fake'), D, live).code === 1],
    ['a deploy literal differs in the probe → FAIL', verdict(with_(P, 'NEXT_PUBLIC_SITE_URL', 'https://couragelibrary.ix'), D, live).code === 1],
    ['no public name in the deploy → FAIL', verdict(P, {}, live).code === 1],
    ['no line ever carries a value or a length', (() => {
      const vs = [verdict(P, D, live), verdict(P, D, with_(live, 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'realkey')), verdict(P, D, {}), verdict(with_(P, 'NEXT_PUBLIC_SUPABASE_URL', 'https://ciblackhole.invalid'), D, live)];
      for (const v of vs) {
        lines.push(v.line);
        if (/\d/.test(v.line.replace(ID, '')) || [U, prodU, 'realkey', 'ci-fake-anon-key-000', 'ciblackhole.invalid'].some((x) => v.line.includes(x))) return false;
      }
      return true;
    })()],
    ['the committed workflows: every public deploy value has an obvious-fake literal in the worker probe', (() => {
      const rd = (f) => fs.readFileSync(path.join(ROOT, '.github', 'workflows', f), 'utf8');
      const pp = probeEnv(rd('ci-gates.yml'));
      const dd = deployEnv(rd('cloudflare-deploy.yml'));
      const fakeLive = Object.fromEntries(Object.keys(dd).map((k) => [k, pp[k] || '']));
      return Object.keys(dd).length >= 6 && verdict(pp, dd, fakeLive).code === 0;
    })()],
  ];
  let ok = true;
  for (const [name, pass] of cases) if (!pass) { ok = false; console.log(`probe-url-length self-test FAIL: ${name}`); }
  console.log(`probe-url-length self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length} cases`);
  return ok;
}

module.exports = { jobEnv, probeEnv, deployEnv, probeUrl, verdict, run, selfTest };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  process.exit(run());
}
