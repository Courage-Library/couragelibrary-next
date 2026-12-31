#!/usr/bin/env node
/**
 * WORKER-SIZE-PREPUSH A2 (owner, 2026-12-31) — PROBE-URL-LENGTH: the push-CI worker probe builds with a fake Supabase URL
 * of the SAME LENGTH as production's, so its WORKER-SIZE / WORKER-SIZE-RATCHET numbers equal the deploy's.
 *
 * Why: Next inlines NEXT_PUBLIC_SUPABASE_URL into every route entry. The probe built with a 27-char fake URL against a
 * 40-char production URL and read 2–5 KiB under the deploy; twice a release passed the probe at exactly the limit and
 * failed the deploy (33f0fa0f server-chunks 4842 vs 4843, 635120df route-entries 8581 vs 8584).
 *
 * How: reads the worker-probe job's NEXT_PUBLIC_SUPABASE_URL from .github/workflows/ci-gates.yml (it must end in
 * .invalid — the blackhole) and compares its length with process.env.NEXT_PUBLIC_SUPABASE_URL (the deploy's value).
 * Prints ONE line, PASS or FAIL — never the value, never its length, never the difference. Exit 1 on FAIL.
 *
 *   node scripts/ci/probe-url-length.cjs
 *   node scripts/ci/probe-url-length.cjs --self-test
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ID = 'PROBE-URL-LENGTH';

/** the worker-probe job's NEXT_PUBLIC_SUPABASE_URL from the workflow text, or '' — pure */
function probeUrl(wf) {
  const t = String(wf || '').replace(/\r\n/g, '\n');
  const i = t.indexOf('\n  worker-probe:\n');
  if (i < 0) return '';
  const rest = t.slice(i + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/);
  const job = (end < 0 ? rest : rest.slice(0, end + 1)).split('\n    steps:\n')[0];
  const m = job.match(/\n {6}NEXT_PUBLIC_SUPABASE_URL: ([^\s#]+)\s*(?:\n|$)/);
  return m ? m[1] : '';
}

/** { code, line } — pure; the line never carries either value or a length */
function verdict(probe, prod) {
  if (!probe) return { code: 1, line: `FAIL  ${ID} the worker-probe job sets no NEXT_PUBLIC_SUPABASE_URL in ci-gates.yml` };
  if (!/^https:\/\/[a-z0-9.-]+\.invalid$/.test(probe)) return { code: 1, line: `FAIL  ${ID} the worker-probe URL is not an https .invalid host (the Supabase blackhole)` };
  if (!prod) return { code: 1, line: `FAIL  ${ID} NEXT_PUBLIC_SUPABASE_URL is missing in this job` };
  if (probe.length !== prod.length) return { code: 1, line: `FAIL  ${ID} the worker-probe URL and the production URL differ in length — push CI would measure the worker off; change the worker-probe URL in ci-gates.yml (named OK)` };
  return { code: 0, line: `PASS  ${ID} the worker-probe URL has the production URL's length (push-CI worker sizes = deploy sizes)` };
}

function run() {
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci-gates.yml'), 'utf8');
  const v = verdict(probeUrl(wf), process.env.NEXT_PUBLIC_SUPABASE_URL || '');
  console.log(v.line);
  return v.code;
}

function selfTest() {
  const wf = (url) => `jobs:\n  server-checks:\n    env:\n      NEXT_PUBLIC_SUPABASE_URL: https://ciblackhole.invalid\n  worker-probe:\n    needs: scope\n    env:\n      NODE_VERSION: '22.12.0'\n      NEXT_PUBLIC_SUPABASE_URL: ${url}\n      NEXT_PUBLIC_SITE_URL: 'https://couragelibrary.in'\n    steps:\n      - run: echo\n  live-queue:\n    env:\n      NEXT_PUBLIC_SUPABASE_URL: \${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}\n`;
  const P = 'https://cl0000000000.ciblackhole.invalid';
  const same = 'https://abcdefghijklmnopqrst.supabase.co'; // 40 chars, a made-up ref
  const lines = [];
  const cases = [
    ['reads the worker-probe job (not server-checks / live)', probeUrl(wf(P)) === P],
    ['no worker-probe job → empty', probeUrl('jobs:\n  scope:\n    steps:\n') === ''],
    ['same length → PASS', verdict(P, same).code === 0],
    ['shorter probe (the old 27-char URL) → FAIL', verdict('https://ciblackhole.invalid', same).code === 1],
    ['longer production URL → FAIL', verdict(P, same + 'x').code === 1],
    ['production value missing → FAIL, not a pass', verdict(P, '').code === 1],
    ['probe not on the blackhole (.invalid) → FAIL', verdict('https://abcdefghijklmnopqrst.supabase.co', same).code === 1],
    ['probe URL missing → FAIL', verdict('', same).code === 1],
    ['no line ever carries a value or a length', (() => {
      for (const [a, b] of [[P, same], ['https://ciblackhole.invalid', same], [P, same + 'xyz'], [P, ''], ['', same]]) {
        const l = verdict(a, b).line;
        lines.push(l);
        if (/\d/.test(l.replace(ID, '')) || (b && l.includes(b)) || (a && l.includes(a)) || /supabase\.co/.test(l)) return false;
      }
      return true;
    })()],
    ['the committed ci-gates.yml has a worker-probe URL on the blackhole', /\.invalid$/.test(probeUrl(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci-gates.yml'), 'utf8')))],
  ];
  let ok = true;
  for (const [name, pass] of cases) if (!pass) { ok = false; console.log(`probe-url-length self-test FAIL: ${name}`); }
  console.log(`probe-url-length self-test: ${ok ? 'OK' : 'FAIL'} — ${cases.length} cases`);
  return ok;
}

module.exports = { probeUrl, verdict, run, selfTest };

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(selfTest() ? 0 : 1);
  process.exit(run());
}
