#!/usr/bin/env node
/**
 * RELEASE-TRAIN-2 (owner, 1 Jan 2027; decisions D1–D8) — the release train for CODE-ONLY lanes (#141 v2).
 * DB / migration, auth / security / RLS, payment and CI / deploy lanes still release alone.
 *
 *   node scripts/ci/train.cjs --lanes <branch>,<branch>,… [--dir C:/cl-train] [--max-drops 2] [--build-only]
 *   node scripts/ci/train.cjs --check <branch>          the admission check of one lane only
 *   node scripts/ci/train.cjs --self-test
 *
 * 1. Admission (per lane, in the owner's order — D6): the lane's backlog entry carries ONE READY-TRAIN line (D5):
 *      - **READY-TRAIN** lane=<ID> branch=<branch> commit=<code sha> affected=<N>/<N> main=<sha> map=<sha|none>
 *        shots=<path|none> dispatch=<none|live|live-mfa> oks=<named gate OKs, or none>
 *    The branch tip adds nothing but docs/ops/BACKLOG.md on top of commit=; AFFECTED passed N/N; no merge commits; not
 *    on main yet; every changed path is code-only (D1): nothing under supabase/, scripts/db/, .github/, scripts/ci/,
 *    package files, Next / OpenNext / wrangler config, middleware, auth, payment, coins or privacy paths — EXCEPT the
 *    lane's own new gate line(s) in the Offline gates step of ci-gates.yml and the same id(s) added to offline_added in
 *    scripts/ci/ci-speed1-gate-pin.json (pure additions, oks= must then name the OK).
 * 2. Build: train/<date> from origin/main in its own worktree (default C:/cl-train). Lane branches never move: each
 *    lane's commits are cherry-picked (merge-base..tip). A conflict is resolved only when both sides purely ADD lines
 *    in docs/ops/BACKLOG.md or in the Offline gates list, or both only append to offline_added; any other conflict drops
 *    that lane and the train goes on with the next (D2). After each lane the train proves the lane's diff is unchanged.
 * 3. Checks, ONCE, on the whole train: delete .next → the FULL offline list (run-offline-local.cjs, HEAVY-LOCK offline slot)
 *    → prepush (prepush.cjs --lane train-<date>). TRAIN-SC-OPTIONAL (2027-01-02, LOCAL-SERVER-CHECKS-POLICY): no local
 *    server checks — the prepush run's prepush-server-checks job (the same job as push CI) is the server-checks proof; a
 *    red check there is classified by its id (auth modes / LOG-SCAN → #175 stop), and a red job that names no check stops
 *    the train too (fail closed).
 * 4. Red: a time-cap failure (exit 124 / timeout) with 0 FAIL lines gets ONE rerun of that gate. A FAIL of a security,
 *    auth, payment or data-integrity gate STOPS the train: report and ask the owner (#175) — no drop, no retry.
 *    Otherwise one lane drops (D3): the only lane whose affected gates include the red gates, else the only lane whose
 *    changed paths the red gates' logs name, else the last-added lane; the train is rebuilt and checked again. At most
 *    --max-drops (2) drops, then it stops and reports.
 * 5. Green: it prints the train sha, the lanes in and out, and the live dispatch the train needs (D4: none when every
 *    lane says dispatch=none; else ONE live dispatch, admin_mfa=true if any lane says live-mfa). It NEVER pushes main:
 *    one pusher ff-merges and pushes on the owner's "release" (docs/ops/RELEASE_RUNBOOK.md "Release train (#141 v2)").
 * A report goes to <notes>/runs/<train>.json (notes = E:\cl-tools\notes\train; TRAIN_NOTES_DIR overrides it).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const BACKLOG = 'docs/ops/BACKLOG.md';
const CI_YML = '.github/workflows/ci-gates.yml';
const PIN_JSON = 'scripts/ci/ci-speed1-gate-pin.json';
const GATE_LINE = /^\s*q [A-Z0-9][A-Z0-9-]* node scripts\/[^\s|]+(?: [^|]*)?\|\| fail=1\s*$/;

// D1 — never in a train (the two gate-list files are checked separately: pure additions only)
const DENY = [
  [/^supabase\//, 'database'], [/^scripts\/db\//, 'database tooling'],
  [/^\.github\//, 'CI / deploy'], [/^scripts\/ci\//, 'CI / deploy'], [/^ops\//, 'deploy'],
  [/^package(-lock)?\.json$/, 'packages'], [/^\.npmrc$/, 'packages'], [/^\.env/, 'secrets'],
  [/^next\.config\./, 'security headers / build config'], [/^open-next\.config\./, 'deploy'], [/^wrangler\.jsonc?$/, 'deploy'],
  [/^middleware\.ts$/, 'auth / security'], [/^lib\/auth\//, 'auth'], [/^lib\/access\//, 'auth / access'], [/^lib\/supabase\//, 'auth / session'],
  [/^app\/\(auth\)\//, 'auth'], [/^app\/\(site\)\/\(admin-auth\)\//, 'auth'], [/^app\/\(site\)\/auth\//, 'auth'], [/^app\/\(site\)\/verify\//, 'auth'],
  [/^app\/api\/auth\//, 'auth'], [/^services\/team-access\.service\.ts$/, 'auth / roles'],
  [/^lib\/payments\//, 'payments'], [/^app\/api\/(payments|billing|webhooks|coins|store)\//, 'payments'],
  [/^app\/\(site\)\/(billing|wallet|store|pricing)\//, 'payments'], [/^lib\/coins\//, 'payments'],
  [/^services\/(billing|admin-refunds|admin-premium)\.service\.ts$/, 'payments'],
  [/^lib\/privacy\//, 'privacy / security'], [/^services\/account-deletion\.service\.ts$/, 'privacy / security'],
  [/^services\/mdx-security-scanner\.ts$/, 'security'], [/^config\/live-cert-key\.ts$/, 'security'],
];

// #175 — a FAIL here stops the train (report + ask); broad on purpose (fail closed), matched per word of the gate id
// (words split at "-" and spaces). MODE = the server-check modes (auth probes); SCAN = LOG-SCAN (secrets in logs).
const SECURITY_WORD = /^(SEC\w*|AUTH\w*|MFA|RBAC|PAY\w*|PRIVACY\w*|PERSONAL|NPD|SAFE|CAPTCHA\w*|SERVICE|GRANTS?|OTP|SIGNIN|SIGNED|SIGNOUT|SIGNUP|SESSION|IDENTITY|FENCE|DB|KEY|GUARD|ENDPOINT|REDIRECTS?|COINS|ACCESS|ONLY|AGE|ROLLBACK|MIGRATION\w*|BACKUP|PURGE|MERGE|EXCLUSION|EXCLUDE|SAFETY|PROCTOR\w*|FINALIZE\d*|TIER|LOCK|RACES?|INTEGRITY|MODE|SCAN|QBKEY\d*)$/;
const isSecurityGate = (id) => String(id).toUpperCase().split(/[-\s]+/).some((w) => SECURITY_WORD.test(w));

const notesDir = () => process.env.TRAIN_NOTES_DIR || 'E:\\cl-tools\\notes\\train';
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : ''; };
const git = (args, cwd = ROOT) => spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const gitOut = (args, cwd = ROOT) => { const r = git(args, cwd); return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null; };
const must = (args, cwd) => { const r = git(args, cwd); if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim().slice(0, 300)}`); return r.stdout.replace(/\s+$/, ''); };

// ───────────────────────────── pure helpers ─────────────────────────────

/** the READY-TRAIN line in added backlog lines → fields, or { error } — pure */
function parseReady(addedLines) {
  const lines = addedLines.filter((l) => /READY-TRAIN/.test(l));
  if (lines.length !== 1) return { error: lines.length ? `${lines.length} READY-TRAIN lines (want exactly 1)` : 'no READY-TRAIN line in the lane\'s backlog entry' };
  const l = lines[0];
  const oksAt = l.indexOf(' oks=');
  const head = oksAt >= 0 ? l.slice(0, oksAt) : l;
  const oks = oksAt >= 0 ? l.slice(oksAt + 5).trim() : '';
  const kv = {};
  for (const m of head.matchAll(/\b([a-z]+)=(\S+)/g)) kv[m[1]] = m[2].replace(/[`*]+$/, '');
  const aff = /^(\d+)\/(\d+)$/.exec(kv.affected || '');
  const r = {
    lane: kv.lane || '', branch: kv.branch || '', commit: kv.commit || '', main: kv.main || '', map: kv.map || '',
    shots: kv.shots || '', dispatch: kv.dispatch || '', oks, affected: aff ? { pass: +aff[1], total: +aff[2] } : null,
  };
  const miss = ['lane', 'branch', 'commit', 'main', 'map', 'shots', 'dispatch'].filter((k) => !r[k]);
  if (!oks) miss.push('oks');
  if (!r.affected) miss.push('affected');
  if (miss.length) return { error: `READY-TRAIN line misses ${miss.join(', ')}` };
  if (!/^[0-9a-f]{7,40}$/.test(r.commit)) return { error: `READY-TRAIN commit=${r.commit} is not a sha` };
  if (!['none', 'live', 'live-mfa'].includes(r.dispatch)) return { error: `READY-TRAIN dispatch=${r.dispatch} (want none, live or live-mfa)` };
  if (r.affected.total < 1 || r.affected.pass !== r.affected.total) return { error: `READY-TRAIN affected=${r.affected.pass}/${r.affected.total} is not all green` };
  return r;
}

/** D1 — scope problems of a lane's changed paths (the gate-list files are judged by their content) — pure */
function scopeProblems(paths) {
  const out = [];
  for (const p of paths) {
    if (p === CI_YML || p === PIN_JSON) continue;
    const hit = DENY.find(([rx]) => rx.test(p));
    if (hit) out.push(`${p} (${hit[1]})`);
  }
  return out;
}

/** the gate ids of the Offline gates step — pure (no minimum count: also used on small test workflows) */
function offlineStepIds(yml) {
  const lines = String(yml).split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s*- name: Offline gates\b/.test(l));
  if (start < 0) return [];
  const indent = lines[start].search(/\S/);
  const ids = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() && l.search(/\S/) <= indent) break;
    const m = /^\s*q ([A-Z0-9][A-Z0-9-]*) /.exec(l);
    if (m) ids.push(m[1]);
  }
  return ids;
}

/** ci-gates.yml changed only by new gate lines inside the Offline gates step → the new ids, else null — pure */
function gateLinesOnlyAdded(oldYml, newYml) {
  const o = String(oldYml).split('\n');
  const n = String(newYml).split('\n');
  const oldSet = new Set(o);
  const added = n.filter((l) => GATE_LINE.test(l) && !oldSet.has(l));
  const rest = n.filter((l) => !(GATE_LINE.test(l) && !oldSet.has(l)));
  if (rest.join('\n') !== o.join('\n') || !added.length) return null;
  const ids = added.map((l) => /q ([A-Z0-9][A-Z0-9-]*) /.exec(l)[1]);
  const inStep = new Set(offlineStepIds(newYml));
  return ids.every((id) => inStep.has(id)) ? ids : null;
}

/** the pin JSON changed only by ids added to offline_added → the new ids, else null — pure */
function pinOnlyOfflineAdded(oldText, newText) {
  let o, n;
  try { o = JSON.parse(oldText); n = JSON.parse(newText); } catch { return null; }
  const oa = o.offline_added || [];
  const na = n.offline_added || [];
  const strip = (x) => JSON.stringify({ ...x, offline_added: null });
  if (strip(o) !== strip(n) || !Array.isArray(na) || new Set(na).size !== na.length) return null;
  let i = 0;
  for (const id of na) if (i < oa.length && id === oa[i]) i++;
  if (i !== oa.length) return null; // the old list must stay, in order
  const extra = na.filter((id) => !oa.includes(id));
  return extra.length ? extra : null;
}

/** the old lines must appear in order inside `lines` as one block; → { pre, post } or null — pure */
function around(lines, block) {
  if (!block.length) return null;
  for (let i = 0; i + block.length <= lines.length; i++) {
    let ok = true;
    for (let j = 0; j < block.length; j++) if (lines[i + j] !== block[j]) { ok = false; break; }
    if (ok) return { pre: lines.slice(0, i), post: lines.slice(i + block.length) };
  }
  return null;
}

/**
 * diff3 conflict markers → the text with every block resolved as "both sides only ADDED lines", or null — pure.
 * ours = the train (earlier lanes) goes first, then this lane. gateLinesOnly: every added line must be a gate line.
 */
function resolvePureAdditions(text, { gateLinesOnly = false } = {}) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let blocks = 0;
  while (i < lines.length) {
    if (!lines[i].startsWith('<<<<<<< ')) { out.push(lines[i++]); continue; }
    const ours = []; const base = []; const theirs = [];
    let j = i + 1;
    while (j < lines.length && !lines[j].startsWith('||||||| ') && !lines[j].startsWith('=======')) ours.push(lines[j++]);
    if (j >= lines.length || !lines[j].startsWith('||||||| ')) return null; // not diff3 style
    j++;
    while (j < lines.length && lines[j] !== '=======') base.push(lines[j++]);
    if (j >= lines.length) return null;
    j++;
    while (j < lines.length && !lines[j].startsWith('>>>>>>> ')) theirs.push(lines[j++]);
    if (j >= lines.length) return null;
    let merged;
    if (!base.length) merged = [...ours, ...theirs];
    else {
      const a = around(ours, base); const b = around(theirs, base);
      if (!a || !b) return null;
      merged = [...a.pre, ...b.pre, ...base, ...a.post, ...b.post];
    }
    if (gateLinesOnly) {
      const baseSet = new Set(base);
      if (![...ours, ...theirs].filter((l) => !baseSet.has(l)).every((l) => GATE_LINE.test(l) || !l.trim())) return null;
    }
    out.push(...merged);
    blocks++;
    i = j + 1;
  }
  return blocks ? out.join('\n') : null;
}

/**
 * pin JSON conflict from its three stages — pure. The lane (theirs) may only have appended ids to offline_added; the
 * train / main (ours) may have changed anything (new live pins, other lanes' ids). Result: ours with the lane's new ids
 * appended; null when the lane changed anything else, when ours dropped ids of the base's offline_added, or when ours'
 * formatting is not the known one.
 */
function resolvePinJson(baseText, oursText, theirsText) {
  const addTheirs = pinOnlyOfflineAdded(baseText, theirsText);
  if (!addTheirs) return null;
  let ours, base;
  try { ours = JSON.parse(oursText); base = JSON.parse(baseText); } catch { return null; }
  if (!Array.isArray(ours.offline_added) || !(base.offline_added || []).every((id) => ours.offline_added.includes(id))) return null;
  if (`${JSON.stringify(ours, null, 1)}\n` !== oursText.replace(/\r\n/g, '\n')) return null; // unknown formatting: no guess
  ours.offline_added = [...ours.offline_added, ...addTheirs.filter((id) => !ours.offline_added.includes(id))];
  return `${JSON.stringify(ours, null, 1)}\n`;
}

/** the +/- lines of a -U0 diff, per file, sorted — a position-free fingerprint of what a diff adds and removes — pure */
function changeFingerprint(diffText) {
  const per = {};
  let file = '';
  for (const l of String(diffText).split('\n')) {
    if (l.startsWith('diff --git ')) { file = l.split(' b/').slice(-1)[0]; per[file] = per[file] || []; continue; }
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if ((l.startsWith('+') || l.startsWith('-')) && file) per[file].push(l);
  }
  return Object.keys(per).sort().map((f) => `${f}\n${per[f].sort().join('\n')}`).join('\n');
}

/**
 * D3 — which lane drops — pure.
 * failing: red gate ids · lanes: [{ name, gates: Set|'full', paths: [] }] in train order · logs: { id: text }
 */
function pickDrop(failing, lanes, logs = {}) {
  if (!lanes.length) return null;
  const last = lanes[lanes.length - 1];
  if (!failing.length) return { lane: last.name, why: 'no gate id to attribute — the last-added lane drops' };
  const hit = lanes.filter((l) => l.gates === 'full' || failing.some((id) => l.gates.has(id)));
  if (hit.length === 1) return { lane: hit[0].name, why: `the only lane whose affected gates include ${failing.join(', ')}` };
  const text = failing.map((id) => logs[id] || '').join('\n');
  const named = (hit.length ? hit : lanes).filter((l) => l.paths.some((p) => p && text.includes(p)));
  if (named.length === 1) return { lane: named[0].name, why: `the only lane whose changed files the red gates' output names` };
  return { lane: last.name, why: 'not attributable to one lane — the last-added lane drops' };
}

/** D4 — the dispatch a train needs — pure */
function dispatchNeed(lanes) {
  const d = lanes.map((l) => l.ready.dispatch);
  if (!d.length || d.every((x) => x === 'none')) return { dispatch: false, admin_mfa: false, text: 'none (every lane is dispatch=none)' };
  const mfa = d.includes('live-mfa');
  return { dispatch: true, admin_mfa: mfa, text: `ONE live dispatch after the deploy: live=true admin_mfa=${mfa}` };
}

/** a time-cap flake from a run-offline-local failure log: exit 124 / timeout and 0 FAIL lines — pure */
function isTimeCapFlake(log) {
  const t = String(log || '');
  const head = t.split('\n')[0] || '';
  if (!/exit (124|null)\b/.test(head) && !/ETIMEDOUT/.test(head)) return false;
  return !t.split('\n').slice(2).some((l) => /(^|\s)FAIL\b/.test(l));
}

// ───────────────────────────── git work ─────────────────────────────

/** the admission check of one lane branch against main (origin/main sha) — { ok, problems, lane } */
function admit(branch, mainSha, cwd = ROOT) {
  const problems = [];
  const tip = gitOut(['rev-parse', '--verify', '-q', `refs/heads/${branch}`], cwd);
  if (!tip) return { ok: false, problems: [`no local branch ${branch}`] };
  const mb = gitOut(['merge-base', tip, mainSha], cwd);
  if (!mb) return { ok: false, problems: ['no merge-base with main'] };
  if (mb === tip) return { ok: false, problems: ['the branch has nothing that main lacks (already on main?)'] };
  if ((gitOut(['rev-list', '--merges', `${mb}..${tip}`], cwd) || '').trim()) problems.push('merge commits in the lane (rebase it linear)');
  const added = (gitOut(['diff', `${mb}..${tip}`, '--', BACKLOG], cwd) || '').split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
  const ready = parseReady(added);
  if (ready.error) return { ok: false, problems: [...problems, ready.error] };
  if (ready.branch !== branch) problems.push(`READY-TRAIN branch=${ready.branch} is not ${branch}`);
  const code = gitOut(['rev-parse', '--verify', '-q', `${ready.commit}^{commit}`], cwd);
  if (!code) problems.push(`READY-TRAIN commit=${ready.commit} does not exist`);
  else {
    if (git(['merge-base', '--is-ancestor', code, tip], cwd).status !== 0) problems.push(`commit ${ready.commit} is not on ${branch}`);
    const after = (gitOut(['diff', '--name-only', code, tip], cwd) || '').split('\n').filter(Boolean);
    const extra = after.filter((p) => p !== BACKLOG);
    if (extra.length) problems.push(`the tip changes more than ${BACKLOG} after commit ${ready.commit}: ${extra.slice(0, 5).join(', ')}`);
  }
  const paths = (gitOut(['diff', '--name-only', '--no-renames', `${mb}..${tip}`], cwd) || '').split('\n').filter(Boolean);
  const scope = scopeProblems(paths);
  if (scope.length) problems.push(`not code-only (D1): ${scope.slice(0, 6).join('; ')}${scope.length > 6 ? ` (+${scope.length - 6})` : ''}`);
  let gateIds = [];
  if (paths.includes(CI_YML)) {
    const ids = gateLinesOnlyAdded(gitOut(['show', `${mb}:${CI_YML}`], cwd) || '', gitOut(['show', `${tip}:${CI_YML}`], cwd) || '');
    if (!ids) problems.push(`${CI_YML}: only new lines in the Offline gates step are allowed (D1)`);
    else gateIds = ids;
  }
  if (paths.includes(PIN_JSON)) {
    const ids = pinOnlyOfflineAdded(gitOut(['show', `${mb}:${PIN_JSON}`], cwd) || '', gitOut(['show', `${tip}:${PIN_JSON}`], cwd) || '');
    if (!ids) problems.push(`${PIN_JSON}: only ids added to offline_added are allowed (D1)`);
    else if (gateIds.length && ids.slice().sort().join() !== gateIds.slice().sort().join()) problems.push(`offline_added adds ${ids.join(', ')} but the Offline gates step adds ${gateIds.join(', ')}`);
  }
  if ((paths.includes(CI_YML) || paths.includes(PIN_JSON)) && /^none$/i.test(ready.oks)) problems.push('gate-list change without a named OK in oks=');
  return { ok: problems.length === 0, problems, lane: { name: branch, tip, mb, ready, paths } };
}

/** cherry-pick one admitted lane onto the train worktree's HEAD — { ok, why } (on failure HEAD is back where it was) */
function applyLane(dir, trainBranch, lane) {
  const pre = must(['rev-parse', 'HEAD'], dir);
  const undo = (why) => {
    git(['cherry-pick', '--abort'], dir);
    if ((gitOut(['status', '--porcelain'], dir) || '').trim()) return { ok: false, why: `${why} — AND the train tree is not clean after the abort: stop`, fatal: true };
    if (gitOut(['rev-parse', 'HEAD'], dir) !== pre) must(['checkout', '-q', '-B', trainBranch, pre], dir);
    return { ok: false, why };
  };
  const cp = ['-c', 'merge.conflictStyle=diff3', '-c', 'core.editor=true', 'cherry-pick', '--allow-empty', '--keep-redundant-commits'];
  let r = git([...cp, `${lane.mb}..${lane.tip}`], dir);
  let rounds = 0;
  while (r.status !== 0) {
    if (++rounds > 200) return undo('too many conflict rounds');
    const conflicted = (gitOut(['diff', '--name-only', '--diff-filter=U'], dir) || '').split('\n').filter(Boolean);
    if (!conflicted.length) return undo(`cherry-pick stopped without a conflict: ${(r.stderr || r.stdout).trim().split('\n')[0].slice(0, 200)}`);
    for (const f of conflicted) {
      let resolved = null;
      if (f === BACKLOG) resolved = resolvePureAdditions(fs.readFileSync(path.join(dir, f), 'utf8'));
      else if (f === CI_YML) resolved = resolvePureAdditions(fs.readFileSync(path.join(dir, f), 'utf8'), { gateLinesOnly: true });
      else if (f === PIN_JSON) resolved = resolvePinJson(gitOut(['show', `:1:${f}`], dir) + '\n', gitOut(['show', `:2:${f}`], dir) + '\n', gitOut(['show', `:3:${f}`], dir) + '\n');
      if (resolved === null) return undo(`conflict in ${f}`);
      fs.writeFileSync(path.join(dir, f), resolved);
      must(['add', '--', f], dir);
    }
    r = git(['-c', 'merge.conflictStyle=diff3', '-c', 'core.editor=true', 'cherry-pick', '--continue'], dir);
  }
  // the lane's diff must be unchanged (position-free: what it adds and removes), the pin file semantically
  const ex = [`:(exclude)${PIN_JSON}`];
  const want = changeFingerprint(gitOut(['diff', '-U0', '--no-renames', lane.mb, lane.tip, '--', '.', ...ex], dir));
  const got = changeFingerprint(gitOut(['diff', '-U0', '--no-renames', pre, 'HEAD', '--', '.', ...ex], dir));
  if (want !== got) return { ...undoAfter(dir, trainBranch, pre), why: 'the lane\'s diff changed while it was applied' };
  if (lane.paths.includes(PIN_JSON)) {
    const laneAdds = pinOnlyOfflineAdded(gitOut(['show', `${lane.mb}:${PIN_JSON}`], dir), gitOut(['show', `${lane.tip}:${PIN_JSON}`], dir)) || [];
    const stepAdds = pinOnlyOfflineAdded(gitOut(['show', `${pre}:${PIN_JSON}`], dir), gitOut(['show', `HEAD:${PIN_JSON}`], dir)) || [];
    if (laneAdds.slice().sort().join() !== stepAdds.slice().sort().join()) return { ...undoAfter(dir, trainBranch, pre), why: `${PIN_JSON}: offline_added did not gain exactly ${laneAdds.join(', ')}` };
  }
  return { ok: true, why: rounds ? `applied; ${rounds} conflict round(s) resolved as pure additions` : 'applied cleanly' };
}
function undoAfter(dir, trainBranch, pre) { must(['checkout', '-q', '-B', trainBranch, pre], dir); return { ok: false }; }

/** build the train from mainSha with the lanes, in order — { head, inLanes, dropped } */
function buildTrain(dir, trainBranch, mainSha, lanes, log = console.log) {
  if ((gitOut(['status', '--porcelain'], dir) || '').trim()) throw new Error(`the train worktree ${dir} is not clean — never reset a dirty tree; look at it`);
  must(['checkout', '-q', '-B', trainBranch, mainSha], dir);
  const inLanes = []; const dropped = [];
  for (const lane of lanes) {
    const r = applyLane(dir, trainBranch, lane);
    if (r.fatal) throw new Error(r.why);
    log(`${r.ok ? 'IN  ' : 'OUT '} ${lane.name} — ${r.why}`);
    (r.ok ? inLanes : dropped).push(r.ok ? lane : { lane, why: r.why });
  }
  return { head: must(['rev-parse', 'HEAD'], dir), inLanes, dropped };
}

// ───────────────────────────── the checks ─────────────────────────────

function runNode(dir, args, env = {}) {
  const r = spawnSync(process.execPath, args, { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  process.stdout.write(out.split('\n').filter((l) => /^(PASS|FAIL|WARN|OFFLINE-LOCAL|PREPUSH|HEAVY-LOCK| {2}(PASS|FAIL|WARN|INFO|JOB))/.test(l)).join('\n') + '\n');
  return { status: r.status, out };
}

/** TRAIN-SC-OPTIONAL: a red prepush run → { stage, failing, security } from its "FAIL  SC <ID>" / "JOB …" lines — pure.
 *  A failed server check is classified by its id; a prepush-server-checks job that is not green but names no failed
 *  check fails closed (#175 stop: the job holds the auth modes and LOG-SCAN); otherwise the worker probe was red. */
function prepushFailure(out) {
  const txt = String(out || '');
  const sc = [...new Set([...txt.matchAll(/^ {2}FAIL {2}SC ([A-Z0-9][A-Z0-9-]*)$/gm)].map((m) => m[1]))];
  if (sc.length) return { stage: 'server-checks', failing: sc, security: sc.filter(isSecurityGate) }; // SC-CLASSIFY
  const job = (/^ {2}JOB prepush-server-checks \d+ (\S+)$/m.exec(txt) || [])[1] || '';
  if (job !== 'success') return { stage: 'server-checks', failing: ['PREPUSH-SERVER-CHECKS'], security: ['PREPUSH-SERVER-CHECKS'] }; // SC-FAILCLOSED
  return { stage: 'prepush', failing: ['PREPUSH'], security: [] };
}

/** "PREPUSH-SERVER-CHECKS n/m passed (job <id> <conclusion>)" from prepush output — pure */
function serverChecksLine(out) {
  const txt = String(out || '');
  const all = [...txt.matchAll(/^ {2}(PASS|FAIL) {2}SC [A-Z0-9-]+$/gm)];
  const job = /^ {2}JOB prepush-server-checks (\d+) (\S+)$/m.exec(txt);
  return `PREPUSH-SERVER-CHECKS ${all.filter((m) => m[1] === 'PASS').length}/${all.length} passed${job ? ` (job ${job[1]} ${job[2]})` : ' (job not found)'}`;
}

/** the two checks, once — { ok, stage, failing, security, logs, summary } */
function checkTrain(dir, lockLane, prepushLane) {
  const heavy = require('./heavy-lock.cjs');
  const summary = {};
  fs.rmSync(path.join(dir, '.next'), { recursive: true, force: true });
  // 1. the FULL offline list
  const logDir = path.join(os.homedir(), 'cl-gate-logs', `train-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  let rel = heavy.take(lockLane, 'offline');
  let off;
  try { off = runNode(dir, ['scripts/ci/run-offline-local.cjs', '--log-dir', logDir]); } finally { rel(); }
  const offLine = (off.out.match(/OFFLINE-LOCAL: .*/) || [''])[0];
  summary.offline = offLine;
  let failing = ((/FAILED (.+)$/.exec(offLine) || [])[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (off.status !== 0 && !failing.length) failing = ['OFFLINE-LOCAL'];
  const logs = {};
  for (const id of failing) { try { logs[id] = fs.readFileSync(path.join(logDir, `${id}.log`), 'utf8'); } catch { logs[id] = ''; } }
  // time-cap flake: one rerun of that gate only
  const { parseOfflineGates } = require(path.join(dir, 'scripts/ci/run-offline-local.cjs'));
  const cmds = new Map(parseOfflineGates(fs.readFileSync(path.join(dir, CI_YML), 'utf8')).map((g) => [g.id, g.cmd]));
  for (const id of failing.slice()) {
    if (!isTimeCapFlake(logs[id]) || !cmds.has(id)) continue;
    rel = heavy.take(lockLane, 'offline');
    let r;
    try { r = spawnSync(cmds.get(id), { cwd: dir, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 }); } finally { rel(); }
    console.log(`${r.status === 0 ? 'PASS' : 'FAIL'} ${id} — time-cap rerun (exit ${r.status})`);
    if (r.status === 0) failing = failing.filter((x) => x !== id);
    else logs[id] = `${r.stdout || ''}\n${r.stderr || ''}`;
  }
  if (failing.length) return { ok: false, stage: 'offline', failing, security: failing.filter(isSecurityGate), logs, summary };
  // 2. prepush of exactly this commit — TRAIN-SC-OPTIONAL: its prepush-server-checks job is the server-checks proof
  const pp = runNode(dir, ['scripts/ci/prepush.cjs', '--lane', prepushLane]);
  summary.prepush = (pp.out.match(/PREPUSH (PASS|FAIL).*/) || [''])[0];
  summary.serverChecks = serverChecksLine(pp.out);
  if (pp.status !== 0) {
    const f = prepushFailure(pp.out);
    return { ok: false, stage: f.stage, failing: f.failing, security: f.security, logs: Object.fromEntries(f.failing.map((id) => [id, pp.out])), summary };
  }
  return { ok: true, stage: 'done', failing: [], security: [], logs: {}, summary };
}

/** each lane's affected gate set from the gate map (for D3): Set, or 'full' */
function laneGateSets(lanes, mainSha) {
  const ag = require('./affected-gates.cjs');
  return lanes.map((l) => {
    let gates = 'full';
    try {
      const changes = ag.parseNameStatus(gitOut(['diff', '--name-status', '-M', l.mb, l.tip]) || '');
      const sel = ag.choose(mainSha, changes);
      if (!sel.full) gates = new Set(sel.picked.map((p) => p.id).filter((id) => !ag.ALWAYS.has(id)));
    } catch { gates = 'full'; }
    return { name: l.name, gates, paths: l.paths };
  });
}

// ───────────────────────────── main ─────────────────────────────

function ensureTrainDir(dir, mainSha) {
  if (!fs.existsSync(dir)) {
    must(['worktree', 'add', '--detach', dir, mainSha]);
    console.log(`TRAIN worktree created: ${dir}`);
  } else {
    const common = gitOut(['rev-parse', '--git-common-dir'], dir);
    const mine = gitOut(['rev-parse', '--git-common-dir']);
    if (!common || path.resolve(dir, common) !== path.resolve(ROOT, mine)) throw new Error(`${dir} is not a worktree of this repository`);
  }
  const lockHash = require('crypto').createHash('sha1').update(gitOut(['show', `${mainSha}:package-lock.json`]) || '').digest('hex');
  const stamp = path.join(dir, 'node_modules', '.train-lock-sha1');
  let have = '';
  try { have = fs.readFileSync(stamp, 'utf8').trim(); } catch { /* none */ }
  if (have !== lockHash) {
    if ((gitOut(['status', '--porcelain'], dir) || '').trim()) throw new Error(`${dir} is not clean`);
    must(['checkout', '-q', '--detach', mainSha], dir);
    console.log('TRAIN npm ci (package-lock changed or first run) …');
    const r = spawnSync('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund'], { cwd: dir, shell: true, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('npm ci failed in the train worktree');
    fs.writeFileSync(stamp, lockHash);
  }
}

function main() {
  if (Number(process.versions.node.split('.')[0]) !== 20) { console.log(`TRAIN refused: node ${process.version} — use the shared Node 20 (E:\\cl-tools\\node-v20.19.4), as CI does`); return 1; }
  if (git(['fetch', '-q', 'origin', 'main']).status !== 0) { console.log('TRAIN refused: git fetch origin main failed'); return 1; }
  const mainSha = must(['rev-parse', 'origin/main']);
  if (arg('--check')) {
    const a = admit(arg('--check'), mainSha);
    console.log(a.ok ? `TRAIN-CHECK PASS ${arg('--check')} — READY for a train on main ${mainSha.slice(0, 8)} (dispatch=${a.lane.ready.dispatch})` : `TRAIN-CHECK FAIL ${arg('--check')} — ${a.problems.join(' · ')}`);
    return a.ok ? 0 : 1;
  }
  const branches = (arg('--lanes') || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!branches.length) { console.log('TRAIN refused: --lanes <branch>,<branch>,… (the owner\'s order)'); return 1; }
  const maxDrops = Math.max(0, Math.min(Number(arg('--max-drops') || 2), 5));
  const dir = path.resolve(arg('--dir') || 'C:\\cl-train');
  const day = new Date().toISOString().slice(0, 10);
  let trainBranch = `train/${day}`;
  for (let n = 2; gitOut(['rev-parse', '--verify', '-q', `refs/heads/${trainBranch}`]); n++) trainBranch = `train/${day}-${n}`;
  const prepushLane = `train-${trainBranch.slice(6).replace(/-/g, '')}`;
  const lockLane = `TRAIN-${trainBranch.slice(6)}`;
  const report = { train: trainBranch, main: mainSha, started: new Date().toISOString(), refused: [], dropped: [], attempts: [] };
  console.log(`TRAIN ${trainBranch} on main ${mainSha.slice(0, 8)} — lanes in order: ${branches.join(', ')}`);

  let lanes = [];
  for (const b of branches) {
    const a = admit(b, mainSha);
    if (a.ok) lanes.push(a.lane);
    else { report.refused.push({ lane: b, problems: a.problems }); console.log(`REFUSED ${b} — ${a.problems.join(' · ')}`); }
  }
  const save = () => {
    fs.mkdirSync(path.join(notesDir(), 'runs'), { recursive: true });
    fs.writeFileSync(path.join(notesDir(), 'runs', `${trainBranch.replace('/', '-')}.json`), JSON.stringify({ ...report, lanes: undefined }, null, 1));
  };
  if (!lanes.length) { console.log('TRAIN: no lane admitted — nothing to do'); save(); return 1; }
  ensureTrainDir(dir, mainSha);

  for (let attempt = 0; ; attempt++) {
    const b = buildTrain(dir, trainBranch, mainSha, lanes);
    report.dropped.push(...b.dropped.map((d) => ({ lane: d.lane.name, why: d.why })));
    lanes = b.inLanes;
    if (!lanes.length) { console.log('TRAIN: every lane dropped out'); save(); return 1; }
    if (process.argv.includes('--build-only')) { console.log(`TRAIN BUILT ${trainBranch} ${b.head.slice(0, 8)} — ${lanes.map((l) => l.name).join(', ')} (no checks: --build-only)`); save(); return 0; }
    const c = checkTrain(dir, lockLane, prepushLane);
    report.attempts.push({ head: b.head, lanes: lanes.map((l) => l.name), ...c, logs: undefined });
    if (c.ok) {
      const d = dispatchNeed(lanes);
      report.green = { head: b.head, lanes: lanes.map((l) => l.name), dispatch: d, summary: c.summary };
      save();
      console.log(`\nTRAIN GREEN ${trainBranch} ${b.head} — lanes in order: ${lanes.map((l) => `${l.name} (${l.ready.lane})`).join(', ')}`);
      if (report.dropped.length) console.log(`  dropped: ${report.dropped.map((x) => `${x.lane} (${x.why})`).join('; ')}`);
      if (report.refused.length) console.log(`  refused: ${report.refused.map((x) => x.lane).join(', ')}`);
      console.log(`  ${c.summary.offline}\n  ${c.summary.serverChecks}\n  ${c.summary.prepush}\n  DISPATCH: ${d.text}`);
      console.log(`  NEXT (one pusher, only on the owner's "release"): git -C "${ROOT}" merge --ff-only ${trainBranch} on a clean main, push main, then push run + cloudflare-deploy green + anonymous check${d.dispatch ? ', then the ONE live dispatch' : ''}.`);
      return 0;
    }
    if (c.security.length) {
      save();
      console.log(`\nTRAIN STOPPED — security / auth / payment / data-integrity gate red: ${c.security.join(', ')} (${c.stage}). #175: report and ask the owner; no drop, no retry.`);
      return 3;
    }
    if (report.dropped.filter((x) => x.check).length >= maxDrops) {
      save();
      console.log(`\nTRAIN STOPPED — red at ${c.stage} (${c.failing.join(', ')}) after ${maxDrops} drop(s); report to the owner.`);
      return 1;
    }
    const pick = pickDrop(c.failing, laneGateSets(lanes, mainSha), c.logs);
    report.dropped.push({ lane: pick.lane, why: `red at ${c.stage}: ${c.failing.join(', ')} — ${pick.why}`, check: true });
    console.log(`DROP ${pick.lane} — red at ${c.stage} (${c.failing.join(', ')}): ${pick.why}; rebuilding`);
    lanes = lanes.filter((l) => l.name !== pick.lane);
    if (!lanes.length) { save(); console.log('TRAIN: every lane dropped out'); return 1; }
  }
}

module.exports = {
  parseReady, scopeProblems, offlineStepIds, gateLinesOnlyAdded, pinOnlyOfflineAdded, resolvePureAdditions, resolvePinJson,
  changeFingerprint, pickDrop, dispatchNeed, isTimeCapFlake, isSecurityGate, prepushFailure, serverChecksLine, admit, applyLane, buildTrain,
  BACKLOG, CI_YML, PIN_JSON, GATE_LINE, DENY,
};

if (require.main === module) {
  if (process.argv.includes('--self-test')) process.exit(require('./test_release_train.cjs').run(['train']) ? 0 : 1);
  try { process.exit(main()); } catch (e) { console.log(`TRAIN FAIL ${e.message}`); process.exit(1); }
}
