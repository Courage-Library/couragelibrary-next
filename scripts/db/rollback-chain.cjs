#!/usr/bin/env node
/**
 * ROLLBACK-CHAIN-1 (owner rule, 2026-11-14): every docs/database/rollback/<n>_rollback.sql states which LATER rollbacks
 * must run first, in one header line:
 *     -- ROLLBACK-CHAIN: run first: 139_rollback.sql[, …]      (in the order to run them)
 *     -- ROLLBACK-CHAIN: run first: none
 * Why: 139 put a CHECK on fn_outline_lines_valid (138), so 138's rollback fails unless 139's ran first (CI dispatch
 * 43579487271, SYLLABUS-MAP-B1-LIVE D-7). Rollbacks in general run in reverse order; the line names the HARD
 * dependencies (the rollback fails without them), proven on a local copy by --probe.
 *
 *   --check                offline (CI offline list): every rollback file has exactly one valid line; every listed file
 *                          exists, is LATER than the file, and is listed latest-first
 *   --probe --local=<port> LOCAL PostgreSQL only (docs/database/LOCAL_PG_TEST.md), every migration applied: for each
 *                          rollback N, inside a transaction that is always rolled back: N alone; if it fails, every later
 *                          rollback (latest first) then N; if that works, the later set is reduced to the ones N needs.
 *                          Prints one line per file, then every header line it WOULD change (old → new). READ-ONLY.
 *   --probe --local=<port> --write=<n>   (or --write --only=<n>; n = 180, 180_rollback.sql or the migration file name)
 *                          ROLLBACK-CHAIN-PROBE-SAFE (owner 2026-12-20 / 12-21, HIGH): probes n and every LATER rollback,
 *                          then changes ONLY n_rollback.sql's header line — never another rollback file. Refused (exit 1,
 *                          nothing written): a bare --write; a PROVEN line ("none" or a list) that would become ALL-LATER
 *                          (a rollback that cannot run on a partial local copy is not a wrong chain); ANY connection or
 *                          query error that is not the rollback's own SQL error (fail closed: every result is computed
 *                          first, the one write happens at the end, after the old → new line is printed).
 *   --only=<n>             without --write: probe n and the later rollbacks only, print, write nothing
 * Module: runFirst(n) → the file names (latest first) 'n_rollback.sql' says must run before it; planWrites / parseArgs /
 * main for the offline gate ROLLBACK-CHAIN-PROBE-SAFE (scripts/ci/test_rollback_chain_probe_safe.cjs).
 */
require('./safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output
const { withLiveTransaction } = require('./live-safety.cjs'); // LIVE-LOCK-SWEEP: the one safe BEGIN (timeouts + rollback)
const fs = require('fs');
const path = require('path');
const { renameStrict } = require('../lib/fs-strict.cjs'); // FS-STRICT: one retry on EBUSY / EPERM / EACCES, else the real code

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = path.join(ROOT, 'docs/database/rollback');
const LINE_RE = /^-- ROLLBACK-CHAIN: run first: (none|ALL-LATER \(([^()]{10,200})\)|\d{3}_rollback\.sql(?:, \d{3}_rollback\.sql)*)\s*$/;
const num = (f) => Number(f.slice(0, 3));
const files = (dir = DIR) => fs.readdirSync(dir).filter((f) => /^\d{3}_rollback\.sql$/.test(f)).sort();
const read = (f, dir = DIR) => fs.readFileSync(path.join(dir, f), 'utf8');
/**
 * The statements of a rollback file for the probe's own transaction: older files (076–125) wrap themselves in one
 * whole-line BEGIN; … COMMIT; — exactly those two lines are left out IN MEMORY (the files are not changed). Any other
 * transaction control → refused (it could end the probe's transaction and persist the rollback).
 */
function body(f, dir = DIR) {
  const lines = read(f, dir).split(/\r?\n/);
  const tc = (l) => /^\s*(BEGIN|COMMIT)\s*;\s*$/i.test(l);
  const kept = lines.filter((l) => !tc(l));
  const dropped = lines.length - kept.length;
  if (dropped !== 0 && dropped !== 2) throw new Error(`${f}: ${dropped} BEGIN / COMMIT lines (expected 0 or 2)`);
  const rest = kept.join('\n').replace(/--[^\n]*/g, '');
  if (/\b(COMMIT|ROLLBACK|START\s+TRANSACTION|SAVEPOINT|RELEASE)\b\s*;/i.test(rest) || /^\s*BEGIN\s*;/im.test(rest)) throw new Error(`${f}: other transaction control — not probed`);
  return kept.join('\n');
}

/**
 * The header line's list for one rollback file, latest first: [] for "none"; for "ALL-LATER (<why>)" — a chain that
 * could not be proven on a local copy — EVERY later rollback, latest first (the conservative reverse order).
 * Throws when the line is missing or malformed.
 */
function parseChain(text, f) {
  const lines = text.split(/\r?\n/).filter((l) => l.startsWith('-- ROLLBACK-CHAIN:'));
  if (lines.length !== 1) throw new Error(`${f}: ${lines.length} ROLLBACK-CHAIN lines (need exactly 1)`);
  const m = lines[0].match(LINE_RE);
  if (!m) throw new Error(`${f}: malformed ROLLBACK-CHAIN line`);
  if (m[1] === 'none') return [];
  if (m[2]) return files().filter((g) => num(g) > num(f)).reverse();
  return m[1].split(', ');
}

/**
 * Every rollback that must run before n's, latest first: the DIRECT prerequisites from n's header line plus,
 * transitively, theirs (each file's line lists only its direct ones).
 */
function runFirst(n) {
  const seen = new Set();
  const visit = (f) => {
    for (const g of parseChain(read(f), f)) if (!seen.has(g)) (seen.add(g), visit(g));
  };
  visit(`${String(n).padStart(3, '0')}_rollback.sql`);
  return [...seen].sort((a, b) => num(b) - num(a));
}

function check() {
  const all = files();
  const problems = [];
  for (const f of all) {
    try {
      const list = parseChain(read(f), f);
      for (const g of list) {
        if (!all.includes(g)) problems.push(`${f}: lists ${g}, which does not exist`);
        if (num(g) <= num(f)) problems.push(`${f}: lists ${g}, which is not later`);
      }
      if (list.some((g, i) => i > 0 && num(g) > num(list[i - 1]))) problems.push(`${f}: list not latest-first`);
    } catch (e) {
      problems.push(e.message);
    }
  }
  const guards = dataGuardsWithControls();
  problems.push(...guards.problems);
  for (const p of problems) console.log(`  FAIL  ${p}`);
  console.log(`ROLLBACK-DATA-GUARDS: ${guards.summary}`);
  const raw = (f) => (read(f).split(/\r?\n/).find((l) => l.startsWith('-- ROLLBACK-CHAIN:')) || '').replace('-- ROLLBACK-CHAIN: run first: ', '');
  const chains = all.filter((f) => /^\d{3}_/.test(raw(f)));
  const allLater = all.filter((f) => raw(f).startsWith('ALL-LATER'));
  console.log(`ROLLBACK-CHAIN: ${all.length} rollback files, ${problems.length} problem(s); proven chains: ${chains.map((f) => `${f} ← ${raw(f)}`).join('; ') || 'none'}; ALL-LATER: ${allLater.join(', ') || 'none'}`);
  return problems.length === 0;
}

/**
 * ROLLBACK-DATA-GUARDS (RELEASE-1 live dispatch 47969043741, 2026-12-08): a live gate that proves rollback N runs the
 * LATER rollbacks of N's chain first (runFirst(N)). Some rollbacks refuse while real data exists (RAISE EXCEPTION
 * 'ROLLBACK_<n>: …'); once production held such data (154: the owner's GD intake), SYLLABUS-MAP-B1-LIVE and
 * EXAM-INTAKE-E1-LIVE crashed. Rule: for every live gate that calls runFirst(N), every guarded rollback in that chain
 * (and N itself) has a prep helper in scripts/live/_rollback-prep.cjs that covers each of its guard conditions and
 * refuses outside a transaction, and each rolled-back block that runs the chain calls that helper before the block's
 * LAST chain run (an earlier run may prove the refusal on purpose — E-13).
 * LIVE-WRITE-SCOPE (owner decision 2026-12-09): the helper clears REAL rows, so it is LOCAL-ONLY — it calls
 * assertLocalThrowaway before its first write — and a block that proves rollback 154's REFUSAL on the project database
 * (refusal154, scripts/live/_rollback-154-refusal.cjs) runs in a READ ONLY transaction.
 */
function checkDataGuards(o = {}) {
  const LIVE = path.join(ROOT, 'scripts/live');
  const PREP = 'scripts/live/_rollback-prep.cjs';
  const readRb = o.readRb || read;
  const prepSrc = o.prepSrc ?? fs.readFileSync(path.join(ROOT, PREP), 'utf8');
  const gates = o.gates || Object.fromEntries(fs.readdirSync(LIVE).filter((f) => /^test_.*\.cjs$/.test(f)).map((f) => [f, fs.readFileSync(path.join(LIVE, f), 'utf8')]));
  const problems = [];
  // the registry, read from the helper's SOURCE (so a mutated helper is judged as written)
  const reg = {};
  for (const m of prepSrc.matchAll(/'(\d{3}_rollback\.sql)': \{\s*fn: '([A-Za-z0-9_]+)',\s*conditions: \[([^\]]*)\]/g)) {
    reg[m[1]] = { fn: m[2], conditions: [...m[3].matchAll(/"([^"]+)"|'([^']+)'/g)].map((x) => x[1] || x[2]) };
  }
  if (!/now\(\) < statement_timestamp\(\)/.test(prepSrc) || !/refuses outside an open transaction/.test(prepSrc)) problems.push(`${PREP}: the helper does not refuse outside an open transaction`);
  // LIVE-WRITE-SCOPE: each helper that writes asks assertLocalThrowaway(q, …) before its first DELETE / UPDATE
  for (const m of prepSrc.matchAll(/async function ([A-Za-z0-9_]+)\(q\) \{([\s\S]*?)\n\}/g)) {
    const firstWrite = m[2].search(/\b(?:delete from|update public)\b/i);
    if (firstWrite < 0) continue;
    const guard = m[2].indexOf('await assertLocalThrowaway(q');
    if (guard < 0 || guard > firstWrite) problems.push(`${PREP}: ${m[1]} writes before (or without) await assertLocalThrowaway(q, …) — it must be LOCAL-ONLY`);
  }
  const guardedBy = (f) => [...readRb(f).matchAll(/IF ([^\n]*?)\bTHEN\s*\n\s*RAISE EXCEPTION 'ROLLBACK_\d+/g)].map((m) => m[1]);
  const isGuarded = (f) => /RAISE EXCEPTION 'ROLLBACK_\d+/.test(readRb(f));
  const chainOf = (n) => {
    const seen = new Set();
    const visit = (f) => { for (const g of parseChain(readRb(f), f)) if (!seen.has(g)) (seen.add(g), visit(g)); };
    visit(`${String(n).padStart(3, '0')}_rollback.sql`);
    return [...seen];
  };
  for (const [f, rb] of Object.entries(reg)) {
    const guardSql = readRb(f);
    for (const cond of rb.conditions) {
      if (!guardSql.includes(cond)) problems.push(`${PREP}: ${f} has no guard "${cond}" (registry out of date)`);
      // inside an actual DELETE / UPDATE statement of the helper (the registry and comments do not count)
      const stmts = [...prepSrc.matchAll(/`[^`]*\b(?:delete from|update)\b[^`]*`/gi)].map((m) => m[0].toLowerCase().replace(/\s+/g, ' '));
      if (!stmts.some((s) => s.includes(cond.toLowerCase()))) problems.push(`${PREP}: ${rb.fn} does not clear "${cond}" (no DELETE / UPDATE with it)`);
    }
    const plain = guardedBy(f).length;
    if (plain && plain !== rb.conditions.length) problems.push(`${PREP}: ${f} has ${plain} guard(s), the registry lists ${rb.conditions.length}`);
  }
  let exposures = 0;
  for (const [gate, src] of Object.entries(gates)) {
    for (const m of src.matchAll(/runFirst\((\d+)\)/g)) {
      const n = Number(m[1]);
      const own = `${String(n).padStart(3, '0')}_rollback.sql`;
      const guarded = [...chainOf(n), own].filter(isGuarded);
      if (!guarded.length) continue;
      // each rolled-back block (split at withLiveTransaction( / await block( ) that runs the chain
      const blocks = src.split(/(?=withLiveTransaction\(|await block\()/);
      for (const f of guarded) {
        exposures++;
        const r = reg[f];
        if (!r) {
          problems.push(`${gate}: its chain (runFirst(${n})) runs ${f}, which refuses on real data — no prep helper in ${PREP}`);
          continue;
        }
        const req = new RegExp(`const \\{[^}]*\\b${r.fn}\\b[^}]*\\} = require\\([^)]*_rollback-prep\\.cjs'\\)\\)`);
        if (!req.test(src)) problems.push(`${gate}: does not load ${r.fn} from ${PREP}`);
        for (const b of blocks) {
          if (/refusal154\(/.test(b) && !/\}, \{ readOnly: true \}\);/.test(b)) problems.push(`${gate}: a block proves rollback 154's refusal (refusal154) outside a READ ONLY transaction`);
          const last = b.lastIndexOf('for (const f of RB_FIRST)');
          if (last < 0) continue;
          const call = b.lastIndexOf(`await ${r.fn}(`, last);
          if (call < 0) problems.push(`${gate}: a block runs the chain (${f}) without calling ${r.fn} first`);
        }
      }
    }
  }
  return { problems, summary: `${Object.keys(reg).length} prep helper(s) (${Object.entries(reg).map(([f, r]) => `${f}: ${r.fn}, ${r.conditions.length} guards`).join('; ')}); ${exposures} guarded rollback(s) in live-gate chains, each cleared first by its LOCAL-ONLY helper; refusal proofs READ ONLY` };
}

/** the data-guard rule plus its negative controls (each broken variant must be caught) */
function dataGuardsWithControls() {
  const real = checkDataGuards();
  if (real.problems.length) return real;
  const LIVE = path.join(ROOT, 'scripts/live');
  const gates = Object.fromEntries(fs.readdirSync(LIVE).filter((f) => /^test_.*\.cjs$/.test(f)).map((f) => [f, fs.readFileSync(path.join(LIVE, f), 'utf8')]));
  const prepSrc = fs.readFileSync(path.join(ROOT, 'scripts/live/_rollback-prep.cjs'), 'utf8');
  const mut = (s, a, b) => {
    if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 60)}`);
    return s.replace(a, b);
  };
  const B1 = 'test_syllabus_map_b1.cjs';
  const E1 = 'test_exam_intake_e1.cjs';
  const cases = [
    ['B1 D-7 runs the chain without clearing', () => ({ gates: { ...gates, [B1]: mut(gates[B1], '      await clear154Guarded(q); // what 154', '      // what 154') } })],
    ['E1 E-12 clears AFTER the chain', () => ({ gates: { ...gates, [E1]: mut(mut(gates[E1], "      await clear154Guarded(q); // before BOTH snapshots", '      // before BOTH snapshots'), '      await c.query(RB);\n      const pre = await snap();', '      await c.query(RB);\n      await clear154Guarded(q);\n      const pre = await snap();') } })],
    ['E1 E-13 clears only the pastes again', () => ({ gates: { ...gates, [E1]: mut(gates[E1], '      await clear154Guarded(q); // the gate\'s own paste', '      await q(`delete from public.syllabus_intake_sessions where contract_version = 4`); // the gate\'s own paste') } })],
    ['B1 never loads the helper', () => ({ gates: { ...gates, [B1]: mut(gates[B1], "const { clear154Guarded } = require(path.join(ROOT, 'scripts/live/_rollback-prep.cjs'));", 'const clear154Guarded = async () => {};') } })],
    ['the helper skips EXAM_INTAKE outlines', () => ({ prepSrc: mut(prepSrc, "delete from public.taxonomy_node_outlines where source = 'EXAM_INTAKE'", 'select 1 from public.taxonomy_node_outlines') })],
    ['the helper runs outside a transaction', () => ({ prepSrc: mut(prepSrc, "throw new Error('clear154Guarded refuses outside an open transaction (it must be rolled back)')", 'void 0') })],
    ['the helper is no longer LOCAL-ONLY', () => ({ prepSrc: mut(prepSrc, "  await assertLocalThrowaway(q, 'clear154Guarded');", '') })],
    ['the helper asks the local guard only AFTER its writes', () => ({ prepSrc: mut(mut(prepSrc, "  await assertLocalThrowaway(q, 'clear154Guarded');", ''), '  return { items, sessions, outlines, positions };', "  await assertLocalThrowaway(q, 'clear154Guarded');\n  return { items, sessions, outlines, positions };") })],
    ['B1 D-7 proves the refusal in a READ WRITE transaction', () => ({ gates: { ...gates, [B1]: mut(gates[B1], '      }, { readOnly: true });\n    }\n\n    // D-7L', '      });\n    }\n\n    // D-7L') } })],
    ['E1 E-12 proves the refusal in a READ WRITE transaction', () => ({ gates: { ...gates, [E1]: mut(gates[E1], '      }, { readOnly: true });\n\n      await withLiveTransaction(c, async () => {\n        const fb = await fnMd5();', '      });\n\n      await withLiveTransaction(c, async () => {\n        const fb = await fnMd5();') } })],
    ['a new guard in 139 (in B1\'s chain) with no helper', () => ({ readRb: (f) => (f === '139_rollback.sql' ? read(f) + "\nDO $x$ BEGIN IF EXISTS (SELECT 1) THEN\n    RAISE EXCEPTION 'ROLLBACK_139: data'; END IF; END $x$;\n" : read(f)) })],
    ['a 4th guard in 154 the helper does not know', () => ({ readRb: (f) => (f === '154_rollback.sql' ? read(f).replace('DO $rb$', "DO $g$ BEGIN IF EXISTS (SELECT 1 FROM public.exams WHERE slug = 'x') THEN\n        RAISE EXCEPTION 'ROLLBACK_154: x'; END IF; END $g$;\nDO $rb$") : read(f)) })],
  ];
  const missed = [];
  for (const [name, make] of cases) {
    try {
      if (checkDataGuards(make()).problems.length === 0) missed.push(name);
    } catch (e) {
      missed.push(`${name} (${e.message})`);
    }
  }
  const problems = missed.length ? [`ROLLBACK-DATA-GUARDS negative controls not caught: ${missed.join(' | ')}`] : [];
  return { problems, summary: `${real.summary}; ${cases.length - missed.length}/${cases.length} negative controls caught` };
}


/** the ROLLBACK-CHAIN header line for a probe result (why set → ALL-LATER) */
const lineFor = (list, why) => `-- ROLLBACK-CHAIN: run first: ${why ? `ALL-LATER (${why})` : list.length ? list.join(', ') : 'none'}`;
/** the file's current ROLLBACK-CHAIN line, or null when it has none */
const headerOf = (text) => text.split(/\r?\n/).find((l) => l.startsWith('-- ROLLBACK-CHAIN:')) ?? null;
/** 'proven' ("none" or a list of later files — what a probe proved), 'all-later', 'missing' or 'malformed' */
function kindOf(line) {
  if (line == null) return 'missing';
  const m = line.match(LINE_RE);
  if (!m) return 'malformed';
  return m[2] ? 'all-later' : 'proven';
}

/** the text with its ROLLBACK-CHAIN line set to `line` (replaced, or inserted after the leading comment lines) */
function setLine(text, line) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith('-- ROLLBACK-CHAIN:'));
  if (at >= 0) lines[at] = line;
  else {
    // right after the leading comment lines (the header block), before the first statement
    let i = 0;
    while (i < lines.length && lines[i].startsWith('--')) i++;
    lines.splice(i, 0, line);
  }
  return lines.join(eol);
}

/** the header with its ROLLBACK-CHAIN line set (replaced, or inserted after the first comment block line 2) */
function withLine(text, list, why) {
  return setLine(text, lineFor(list, why));
}

/**
 * n (180), 180_rollback.sql, a path to it, or the migration file name (20261226000180_x.sql) → '180_rollback.sql';
 * null for anything else (a list, an empty value, a malformed name).
 */
function targetFile(v) {
  const s = String(v ?? '').trim();
  if (!s || /[,\s]/.test(s)) return null;
  const base = s.split(/[\\/]/).pop();
  let m = base.match(/^(\d{1,3})(?:_rollback\.sql)?$/);
  if (m) return `${m[1].padStart(3, '0')}_rollback.sql`;
  m = base.match(/^(\d{14})_[A-Za-z0-9_.-]+\.sql$/); // a migration: the sequence is the last 6 digits of the prefix
  if (m && Number(m[1].slice(8)) < 1000) return `${m[1].slice(8).slice(-3)}_rollback.sql`;
  return null;
}

/**
 * CLI → { mode: 'check' } | { mode: 'probe', port, write, target } | { error } (an error = refused, nothing runs).
 * ROLLBACK-CHAIN-PROBE-SAFE: writing needs exactly ONE named file; a bare --write is refused before anything connects.
 */
function parseArgs(argv) {
  const pick = (flag) => argv.filter((a) => a === flag || a.startsWith(`${flag}=`));
  const val = (a) => (a.includes('=') ? a.slice(a.indexOf('=') + 1) : null);
  const probeMode = argv.includes('--probe');
  const w = pick('--write');
  const o = pick('--only');
  if (w.length > 1 || o.length > 1) return { error: 'name --write / --only once each (one file per run)' };
  if (!probeMode) {
    if (w.length || o.length) return { error: '--write / --only need --probe' };
    return { mode: 'check' };
  }
  const port = (argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
  const names = [w[0] && val(w[0]), o[0] && val(o[0])].filter((x) => x != null);
  const targets = names.map(targetFile);
  if (targets.some((t) => t === null)) return { error: `not one rollback file: ${names.join(' / ')} (use --write=<n>, e.g. --write=180)` };
  if (new Set(targets).size > 1) return { error: `--write and --only name different files (${targets.join(', ')})` };
  const target = targets[0] || null;
  const write = w.length === 1;
  if (write && !target) return { error: 'a bare --write is refused: name exactly ONE file (--write=<n> or --write --only=<n>); nothing written' };
  return { mode: 'probe', port, write, target };
}

/**
 * The write decision (pure): newLines / existing map each PROBED file to its header line (existing: null = no line).
 * → { changes: [{ file, old, new, downgrade }] (every line that differs), writes: [] or [the ONE named change],
 *     refused: null | why }. Never more than one write; never a file other than opts.target; never a PROVEN line → not
 * proven (downgrade); a bare write is refused.
 */
function planWrites(newLines, existing, opts = {}) {
  const changes = Object.keys(newLines)
    .sort()
    .filter((f) => newLines[f] !== (existing[f] ?? null))
    .map((f) => ({ file: f, old: existing[f] ?? null, new: newLines[f], downgrade: kindOf(existing[f]) === 'proven' && kindOf(newLines[f]) !== 'proven' }));
  const out = (refused, writes = []) => ({ changes, writes, refused });
  if (!opts.write) return out(null);
  const t = opts.target;
  if (!t) return out('a bare --write is refused: name exactly ONE file (--write=<n>); nothing written');
  if (!Object.prototype.hasOwnProperty.call(newLines, t)) return out(`${t} was not probed; nothing written`);
  const ch = changes.find((c) => c.file === t);
  if (!ch) return out(null); // unchanged
  if (kindOf(ch.new) === 'malformed' || kindOf(ch.new) === 'missing') return out(`${t}: the probe produced a malformed line; nothing written`);
  if (ch.downgrade) {
    return out(`${t}: would downgrade its PROVEN line "${ch.old}" to "${ch.new}". A rollback that does not run on this copy (partial restore, missing data or objects) is not a wrong chain — refused; fix the copy, or edit the line by hand and review it; nothing written`);
  }
  return out(null, [ch]);
}

/** SQLSTATE classes that mean the probe itself is broken (connection, transaction state, server), not the rollback */
const FATAL_SQLSTATE = /^(08|25|28|3D|53|57|58|XX|F0)/;
/** true only for the server's own SQL error FROM THE ROLLBACK (the probe's expected "this order fails" outcome) */
function isRollbackError(e) {
  const code = String((e && e.code) || '');
  return !!e && typeof e.severity === 'string' && /^[0-9A-Z]{5}$/.test(code) && !FATAL_SQLSTATE.test(code) && code !== '55P03';
}

const snapshot = (dir) => Object.fromEntries(files(dir).map((f) => [f, read(f, dir)]));
/** the files (other than `except`) whose text differs between two snapshots, plus any added / removed */
const otherDiffs = (a, b, except) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => f !== except && a[f] !== b[f]);

/**
 * opts: { port, dir, client (injected: a pg-like client — the offline gate's fake), target, write, log }.
 * → true (done) | false (refused). Throws on any probe failure — the caller exits 1; nothing has been written then,
 * because the only write is the last step.
 */
async function probe({ port, dir = DIR, client = null, target = null, write = false, log = console.log } = {}) {
  if (write && !target) { log('REFUSED a bare --write: name exactly ONE file (--write=<n>); nothing written'); return false; }
  const all = files(dir);
  if (target && !all.includes(target)) { log(`REFUSED ${target} does not exist; nothing written`); return false; }
  const before = snapshot(dir);
  let c = client;
  if (!c) {
    if (!/^\d{4,5}$/.test(String(port))) throw new Error('--local=<port>');
    const { Client } = require('pg');
    c = new Client({ host: '127.0.0.1', port: Number(port), user: 'postgres', database: 'postgres' }); // local only
  }
  let dead = null; // a connection error / end seen while probing → fail closed
  let probing = true;
  if (typeof c.on === 'function') {
    c.on('error', (e) => { dead = dead || e || new Error('client error'); });
    c.on('end', () => { if (probing) dead = dead || new Error('connection ended'); });
  }
  const abort = (why) => Object.assign(new Error(`probe aborted (fail closed, NOTHING written): ${String(why).slice(0, 200)}`), { probeAbort: true });
  let lastError = '';
  /** true when the files run, in this order, inside one transaction that is then rolled back (lastError: why not) */
  const works = async (seq) => {
    try { seq.forEach((f) => body(f, dir)); } catch (e) { lastError = e.message; return false; }
    try {
      // LIVE-LOCK-SAFETY: the shared helper (safeBegin + always ROLLBACK), even on the local copy
      await withLiveTransaction(c, async () => {
        for (const f of seq) await c.query(body(f, dir));
      });
      if (dead) throw abort(`connection lost (${dead.code || ''} ${dead.message || ''})`);
      return true;
    } catch (e) {
      if (e.probeAbort) throw e;
      if (dead || !isRollbackError(e)) throw abort(`${seq[seq.length - 1]}: ${(dead || e).code || 'no SQLSTATE'} ${(dead || e).message || e}`);
      lastError = `${e.code || ''} ${String(e.message).slice(0, 160)}`.trim(); // a local schema error: object names only
      // the rollback's own error must not hide a lost connection
      try { await c.query('select 1'); } catch (e2) { throw abort(`connection check after ${seq[seq.length - 1]} failed: ${e2.code || ''} ${e2.message || e2}`); }
      if (dead) throw abort('connection lost');
      return false;
    }
  };
  const result = {};
  const undetermined = {};
  // newest first, down to the named file (or every file): later chains must be known first (see below)
  const order = [...all].reverse().filter((f) => !target || num(f) >= num(target));
  try {
    await c.connect();
    // newest first: when f is probed, every later file's own chain (result) is already known, so the minimisation below
    // can drop a candidate TOGETHER with the later files that need it (otherwise a dependent left in the list fails and
    // makes the candidate look needed — PAY-1 B1 finding: 113 was reported as needing 139 / 123 only because 138 / 122
    // stayed in the list)
    for (const f of order) {
      try { body(f, dir); } catch (e) { result[f] = null; undetermined[f] = `not probed: ${e.message.replace(/[()]/g, '').slice(0, 120)}`; log(`${f}: ALL-LATER — ${e.message}`); continue; }
      if (await works([f])) { result[f] = []; log(`${f}: run first: none`); continue; }
      const alone = lastError;
      // the later rollbacks that RUN, latest first (one that fails on this copy is left out, not allowed to block)
      const later = [];
      for (const g of all.filter((x) => num(x) > num(f)).reverse()) if (await works([...later, g])) later.push(g);
      if (!(await works([...later, f]))) {
        result[f] = null;
        undetermined[f] = `not provable on a local copy: fails with ${alone.replace(/[()]/g, '').slice(0, 120)}`;
        log(`${f}: ALL-LATER — fails alone (${alone}) and after every later rollback that runs (${lastError})`);
        continue;
      }
      let need = later.slice();
      // a later file h depends on g when g is in h's own chain (an ALL-LATER h depends on every later file)
      const dependsOn = (h, g) => (result[h] === null ? num(g) > num(h) : (result[h] || []).includes(g));
      for (const g of later) {
        if (!need.includes(g)) continue;
        const without = need.filter((x) => x !== g && !dependsOn(x, g));
        if (await works([...without, f])) need = without;
      }
      result[f] = need;
      log(`${f}: run first: ${need.join(', ')}`);
    }
    if (dead) throw abort('connection lost');
  } finally {
    probing = false;
    await Promise.resolve().then(() => c.end()).catch(() => {});
  }

  // every result is known — only now decide (pure) and, at most, write ONE file
  const newLines = Object.fromEntries(Object.keys(result).map((f) => [f, lineFor(result[f] || [], undetermined[f])]));
  const existing = Object.fromEntries(Object.keys(result).map((f) => [f, headerOf(before[f])]));
  const plan = planWrites(newLines, existing, { write, target });
  for (const ch of plan.changes) {
    const tag = write && ch.file === target ? 'CHANGE' : write ? 'NOT WRITTEN (not the named file)' : 'WOULD CHANGE';
    log(`${tag} ${ch.file}: ${ch.old ?? '(no line)'} → ${ch.new}${ch.downgrade ? '  [downgrade of a PROVEN line — never written]' : ''}`);
  }
  if (plan.refused) { log(`REFUSED ${plan.refused}`); return false; }
  if (!write) {
    log(`READ-ONLY: ${order.length} file(s) probed, ${plan.changes.length} header line(s) would change; nothing written (to write one file: --write=<n>)`);
    return true;
  }
  if (!plan.writes.length) { log(`UNCHANGED ${target}: its line already matches; nothing written`); return true; }
  const w = plan.writes[0];
  const now = snapshot(dir);
  const moved = otherDiffs(before, now, null);
  if (moved.length) { log(`REFUSED rollback file(s) changed while probing: ${moved.join(', ')}; nothing written`); return false; }
  const next = setLine(now[w.file], w.new);
  const a = now[w.file].split(/\r?\n/);
  const b = next.split(/\r?\n/);
  const diff = b.length === a.length ? a.filter((l, i) => l !== b[i]).length : b.length - a.length;
  if (diff !== 1 || headerOf(next) !== w.new) { log(`REFUSED ${w.file}: the edit would change ${diff} line(s), not exactly its header line; nothing written`); return false; }
  const tmp = path.join(dir, `.${w.file}.probe-tmp`);
  try {
    fs.writeFileSync(tmp, next);
    renameStrict(tmp, path.join(dir, w.file));
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
  const after = snapshot(dir);
  const others = otherDiffs(before, after, w.file);
  if (others.length || after[w.file] !== next) { log(`FAIL after the write: unexpected change in ${others.join(', ') || w.file}`); return false; }
  log(`WRITTEN 1 file: ${w.file} (every other rollback file byte-identical)`);
  return true;
}

/** the CLI as a function (deps.dir / deps.client: the offline gate's temp copy + fake client) → exit code */
async function main(argv, { dir, client, log = console.log } = {}) {
  const a = parseArgs(argv);
  if (a.error) { log(`REFUSED ${a.error}`); return 1; }
  if (a.mode === 'check') return check() ? 0 : 1;
  try {
    return (await probe({ port: a.port, write: a.write, target: a.target, dir, client, log })) ? 0 : 1;
  } catch (e) {
    log(`ERROR ${String(e.message).slice(0, 240)}`);
    return 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((e) => { console.log(`ERROR ${String(e.message).slice(0, 200)}`); process.exit(1); });
}

module.exports = { runFirst, parseChain, withLine, body, setLine, lineFor, headerOf, kindOf, targetFile, parseArgs, planWrites, isRollbackError, probe, main };
