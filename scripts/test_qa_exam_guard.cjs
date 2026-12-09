#!/usr/bin/env node
/**
 * QA-EXAM-GUARD (owner decision 2026-12-09) — offline gate (no network, no DB).
 * SYLLABUS-MAP-B1-LIVE and EXAM-INTAKE-E1-LIVE crashed with `SYLLABUS_IMMUTABLE: PUBLISHED syllabus version … is read-only
 * (exam_syllabus_canonical_mappings)` once SSC GD (ssc-gd-constable) v2 was published (2026-12-08): the gates wrote real
 * exams' syllabus data inside rolled-back blocks. Rule: these two gates write syllabus data (versions, nodes, mappings,
 * selection stages, cycles) ONLY on a QA exam (slug "qa-…"), and ask scripts/live/_qa-exam-guard.cjs first.
 *   Q-1 assertQaExam (stub client, both client forms): refuses ssc-gd-constable / ssc-cgl / an unknown id / no id; accepts
 *       qa-syllabus-test
 *   Q-2 clear154Guarded (scripts/live/_rollback-prep.cjs, stub q) is LOCAL-ONLY (owner 2026-12-09): on a project-like
 *       server (no superuser, listen *) and outside a transaction it refuses BEFORE any write; on a throwaway local server
 *       it clears the 3 guarded data sets, the positions with the draft-only trigger disabled and re-enabled around them
 *   Q-3 each gate loads the guard and calls `await assertQaExam(` before its first exam-syllabus write statement
 *   Q-4 no real exam slug in a write path: B1 names no non-qa exam slug at all; E1 names one only in a READ statement whose
 *       variable never reaches a write (SSC CGL is read for E-0b / E-12); no non-qa QA_EXAM constant
 *   Q-5 negative controls: each mutant (real slug back, guard call dropped, guard loosened, helper unguarded) must fail
 *   LIVE-WRITE-SCOPE (owner decision 2026-12-09) — no database-wide write against the project database:
 *   Q-6 every UPDATE / DELETE / TRUNCATE string in scripts/live/*.cjs and scripts/e2e/*.cjs (scripts/lib/write-scope-scan.cjs)
 *       is pinned to bound ids ($n), a role probe, or LOCAL-ONLY (after `await assertLocalThrowaway(` in its block); any
 *       other (WIDE) one must be a reviewed EXCEPTION below (each matches exactly one finding — no stale entries)
 *   Q-7 assertLocalThrowaway (scripts/live/_local-throwaway.cjs, stub): refuses outside a transaction, without superuser,
 *       when listening on anything but 127.0.0.1, on a non-loopback connection; accepts a throwaway local server
 *   Q-8 refusal154 (scripts/live/_rollback-154-refusal.cjs, stub server emulating the 3 guards and READ ONLY): the real
 *       rollback 154 refuses with and without earlier guards firing; no published position → PRECONDITION NOT MET (never
 *       a pass); a READ WRITE transaction → refused; the position guard removed (the gates' NC mutant) → not ok
 *   Q-9 B1 D-7 / E1 E-12 / E-13 call refusal154 in READ ONLY blocks, each with its NC (NC-D7 / NC-E12 / NC-E13) on the
 *       withoutPositionGuard mutant; clear154Guarded is called only in `if (LOCAL)` blocks
 *   Q-10 negative controls for Q-6 … Q-9 (a database-wide write reintroduced, a local guard dropped or moved, helpers
 *       loosened, a refusal block made READ WRITE or its NC dropped) — each must fail
 * Run: node scripts/test_qa_exam_guard.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const B1 = 'scripts/live/test_syllabus_map_b1.cjs';
const E1 = 'scripts/live/test_exam_intake_e1.cjs';
const GUARD = 'scripts/live/_qa-exam-guard.cjs';
const PREP = 'scripts/live/_rollback-prep.cjs';
const LOCALG = 'scripts/live/_local-throwaway.cjs';
const REFUSAL = 'scripts/live/_rollback-154-refusal.cjs';
const SCAN = require(path.join(ROOT, 'scripts/lib/write-scope-scan.cjs'));

let ok = true;
const check = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 600)}`);
};

/** load a module from (possibly mutated) source, resolving its relative requires against the real file's folder */
function loadFrom(src, file, overrides = {}) {
  const abs = path.join(ROOT, file);
  const m = new Module(abs, module);
  m.filename = abs;
  m.paths = Module._nodeModulePaths(path.dirname(abs));
  const req = m.require.bind(m);
  m.require = (id) => (overrides[id] ? overrides[id] : req(id));
  m._compile(src, abs);
  return m.exports;
}

const EXAMS = { 'e-gd': 'ssc-gd-constable', 'e-cgl': 'ssc-cgl', 'e-qa': 'qa-syllabus-test' };
const stubClient = { query: async (_s, p) => ({ rows: EXAMS[p[0]] ? [{ slug: EXAMS[p[0]] }] : [] }) };
const stubQ = async (_s, p) => (EXAMS[p[0]] ? [{ slug: EXAMS[p[0]] }] : []);

// ------------------------------------------------------------------ Q-1 the guard itself (stub client)
async function guardProblems(guard) {
  const p = [];
  const refuses = async (client, id) => {
    try {
      await guard.assertQaExam(client, id);
      return false;
    } catch (e) {
      return /^QA_EXAM_GUARD: /.test(e.message);
    }
  };
  for (const client of [stubClient, stubQ]) {
    const form = client === stubClient ? 'client.query' : 'q()';
    if (!(await refuses(client, 'e-gd'))) p.push(`${form}: ssc-gd-constable not refused`);
    if (!(await refuses(client, 'e-cgl'))) p.push(`${form}: ssc-cgl not refused`);
    if (!(await refuses(client, 'e-missing'))) p.push(`${form}: an unknown exam not refused`);
    if (!(await refuses(client, null))) p.push(`${form}: no exam id not refused`);
    try {
      if ((await guard.assertQaExam(client, 'e-qa')) !== 'qa-syllabus-test') p.push(`${form}: qa-syllabus-test not returned`);
    } catch (e) {
      p.push(`${form}: qa-syllabus-test refused (${e.message})`);
    }
  }
  return p;
}

// ------------------------------------------------------------------ Q-2 clear154Guarded with a stub q (LOCAL-ONLY)
const SERVERS = {
  project: { in_tx: true, su: false, listen: '*', addr: '10.11.12.13' },
  local: { in_tx: true, su: true, listen: '127.0.0.1', addr: '127.0.0.1' },
  autocommit: { in_tx: false, su: true, listen: '127.0.0.1', addr: '127.0.0.1' },
};
async function prepProblems(prepSrc, localSrc) {
  const p = [];
  const run = async (server) => {
    const log = [];
    const q = async (sql) => {
      const s = sql.replace(/\s+/g, ' ').toLowerCase();
      log.push(s);
      if (s.includes('listen_addresses')) return [server];
      if (s.includes('now() < statement_timestamp()')) return [{ in_tx: server.in_tx }];
      if (s.includes('information_schema.columns')) return [{ has: true }];
      return [{ n: 1 }];
    };
    const prep = loadFrom(prepSrc, PREP, { './_local-throwaway.cjs': loadFrom(localSrc, LOCALG) });
    let err = null;
    try {
      await prep.clear154Guarded(q);
    } catch (e) {
      err = e;
    }
    const writes = log.filter((s) => /\b(delete from|update public|alter table)\b/.test(s));
    return { err, writes };
  };
  const proj = await run(SERVERS.project);
  if (!proj.err || !/^LOCAL_ONLY: /.test(proj.err.message)) p.push(`a project-like server is not refused (${proj.err ? proj.err.message : 'no error'})`);
  if (proj.writes.length) p.push(`${proj.writes.length} write(s) ran on a project-like server`);
  const auto = await run(SERVERS.autocommit);
  if (!auto.err || !/refuses outside an open transaction/.test(auto.err.message)) p.push(`autocommit is not refused (${auto.err ? auto.err.message : 'no error'})`);
  if (auto.writes.length) p.push(`${auto.writes.length} write(s) ran outside a transaction`);
  const loc = await run(SERVERS.local);
  if (loc.err) p.push(`a throwaway local server → refused (${loc.err.message})`);
  const at = (rx) => loc.writes.findIndex((s) => rx.test(s));
  const dis = at(/disable trigger trg_guard_exam_syllabus_mappings_draft_only/);
  const upd = at(/update public\.exam_syllabus_canonical_mappings set position = null/);
  const ena = at(/enable trigger trg_guard_exam_syllabus_mappings_draft_only/);
  if (loc.writes.filter((s) => /delete from/.test(s)).length !== 3) p.push('local: the 3 guarded data sets are not all deleted');
  if (!(dis >= 0 && upd > dis && ena > upd)) p.push(`local: the positions are not cleared between disabling and re-enabling the draft-only trigger (${dis} / ${upd} / ${ena})`);
  return p;
}

// ------------------------------------------------------------------ Q-7 assertLocalThrowaway (stub)
async function localProblems(localSrc) {
  const p = [];
  const L = loadFrom(localSrc, LOCALG);
  const cases = [
    ['a throwaway local server', SERVERS.local, true],
    ['the project database (no superuser, listen *)', SERVERS.project, false],
    ['autocommit (no open transaction)', SERVERS.autocommit, false],
    ['a superuser listening on *', { ...SERVERS.local, listen: '*' }, false],
    ['a non-superuser on 127.0.0.1', { ...SERVERS.local, su: false }, false],
    ['a non-loopback connection', { ...SERVERS.local, addr: '192.168.1.5' }, false],
    ['no answer', null, false],
  ];
  for (const [name, row, want] of cases) {
    for (const form of ['q()', 'client.query']) {
      const q = form === 'q()' ? async () => (row ? [row] : []) : { query: async () => ({ rows: row ? [row] : [] }) };
      let got;
      try {
        got = (await L.assertLocalThrowaway(q, 'x')) === true;
      } catch (e) {
        got = /^LOCAL_ONLY: /.test(e.message) ? false : `threw ${e.message}`;
      }
      if (got !== want) p.push(`${form} ${name}: ${want ? 'refused' : 'accepted'} (${got})`);
    }
  }
  return p;
}

// ------------------------------------------------------------------ Q-8 refusal154 (stub server)
const RB154 = require(path.join(ROOT, 'scripts/db/rollback-chain.cjs')).body('154_rollback.sql');
const MSG = {
  pastes: 'ROLLBACK_154: subject pastes (contract 4) exist; discard / delete them first',
  outlines: 'ROLLBACK_154: master outlines with source EXAM_INTAKE exist; re-source or clear them first',
  position: 'ROLLBACK_154: mappings with a position exist (an exam-intake import); remove that draft first',
};
/** a stub pg client: the 3 data guards of whatever rollback text it is given, then DDL → 25006 in READ ONLY */
function stubServer(R, st) {
  const err = (code, message) => Object.assign(new Error(message), { code });
  return {
    log: [],
    async query(sql) {
      this.log.push(sql.slice(0, 40));
      if (/transaction_read_only/.test(sql)) return { rows: [{ ro: st.ro }] };
      if (/information_schema\.columns/.test(sql) && !/DO \$rb\$/.test(sql)) return { rows: [{ has: st.has }] };
      if (/count\(distinct v\.id\)/.test(sql)) return { rows: [{ versions: st.versions, exams: st.versions ? 1 : 0, positions: st.versions ? 3 : 0 }] };
      if (/^(SAVEPOINT|ROLLBACK TO SAVEPOINT|RELEASE SAVEPOINT)/.test(sql)) return { rows: [] };
      for (const k of ['pastes', 'outlines', 'position']) if (new RegExp(R.GUARDS[k].source).test(sql) && st[k]) throw err('P0001', MSG[k]);
      if (/\b(DROP|ALTER|CREATE)\b/.test(sql)) { if (st.ro) throw err('25006', 'cannot execute DROP TRIGGER in a read-only transaction'); return { rows: [] }; }
      return { rows: [] };
    },
  };
}
async function refusalProblems(refSrc) {
  const p = [];
  const R = loadFrom(refSrc, REFUSAL);
  const base = { ro: true, has: true, versions: 1, pastes: false, outlines: false, position: true };
  const go = async (st, rb = RB154, chain = [rb]) => {
    try {
      return await R.refusal154(stubServer(R, st), { chain, rb154: rb });
    } catch (e) {
      return { threw: e.message };
    }
  };
  const ddl = 'DROP TABLE IF EXISTS public.x;';
  let r = await go(base);
  if (!r.ok) p.push(`positions only → not ok (${r.why || r.threw})`);
  r = await go({ ...base, pastes: true, outlines: true });
  if (!r.ok || !/subject pastes/.test(r.full && r.full.msg) || !R.POSITION_RX.test(r.stage && r.stage.msg)) p.push(`earlier guards firing first → not ok, or the position stage not isolated (${JSON.stringify(r)})`);
  r = await go({ ...base, outlines: true });
  if (!r.ok || !/master outlines/.test(r.full && r.full.msg)) p.push(`the outlines guard firing first → not ok (${JSON.stringify(r)})`);
  r = await go(base, RB154, [RB154, ddl, ddl]); // B1: 154 first in 138's chain
  if (!r.ok) p.push(`B1-shaped chain (154 first) → not ok (${r.why || r.threw})`);
  r = await go({ ...base, versions: 0, position: false });
  if (r.ok !== false || r.precondition !== false || !/^PRECONDITION NOT MET: /.test(r.why || '')) p.push(`no PUBLISHED position → not an explicit PRECONDITION failure (${JSON.stringify(r)})`);
  r = await go({ ...base, has: false, versions: 0, position: false });
  if (r.ok !== false || r.precondition !== false) p.push('no position column → not an explicit PRECONDITION failure');
  r = await go({ ...base, ro: false });
  if (!r.threw || !/READ ONLY/.test(r.threw)) p.push('a READ WRITE transaction is not refused');
  const mut = R.withoutPositionGuard(RB154);
  for (const st of [base, { ...base, pastes: true }]) {
    r = await go(st, mut);
    if (r.ok !== false || r.precondition !== true) p.push(`the position guard removed (pastes ${st.pastes}) → still ok (${JSON.stringify(r)})`);
  }
  r = await go(base, RB154, [ddl, RB154]); // a chain that reaches DDL before 154
  if (r.ok !== false) p.push('a chain that writes before rollback 154 → ok');
  let threw = false;
  try { R.positionStage(R.positionStage(RB154)); } catch (e) { threw = /found 0 time/.test(e.message); }
  if (!threw) p.push('positionStage of a text without the earlier guards does not refuse to edit');
  return p;
}

// ------------------------------------------------------------------ Q-9 the gates' refusal / local blocks (static)
function refusalGateProblems(b1, e1) {
  const p = [];
  const blocks = (src) => src.split(/(?=withLiveTransaction\(|await block\()/);
  for (const [name, src, ids] of [['B1', b1, ['D-7']], ['E1', e1, ['E-12', 'E-13']]]) {
    if (!/const R154 = require\(path\.join\(ROOT, 'scripts\/live\/_rollback-154-refusal\.cjs'\)\);/.test(src)) p.push(`${name}: does not load the refusal helper`);
    const bs = blocks(src);
    const ref = bs.filter((b) => /R154\.refusal154\(/.test(b));
    if (ref.length !== ids.length) p.push(`${name}: ${ref.length} refusal block(s), expected ${ids.length}`);
    for (const b of ref) {
      if (!/\}, \{ readOnly: true \}\);/.test(b)) p.push(`${name}: a refusal block is not READ ONLY`);
      if (!/R154\.refusal154\(c, \{ chain: chain\d*\(RB\d*\), rb154: RB\d* \}\)/.test(b)) p.push(`${name}: a refusal block does not run the real rollback text`);
      if (!/R154\.refusal154\(c, \{ chain: chain\d*\(MUT154\), rb154: MUT154 \}\)/.test(b)) p.push(`${name}: a refusal block has no negative control on the mutant`);
    }
    for (const id of ids) {
      if (!new RegExp(`chk\\(\`${id} rollback 1\\d\\d REFUSES with no write`).test(src)) p.push(`${name}: no ${id} refusal check`);
      if (!new RegExp(`chk\\('NC-${id.replace('-', '')} the position guard removed from rollback 154`).test(src)) p.push(`${name}: no NC-${id.replace('-', '')}`);
    }
    if (!/const MUT154 = R154\.withoutPositionGuard\(RB(154)?\);/.test(src)) p.push(`${name}: the NC mutant is not withoutPositionGuard of the real text`);
    for (let i = 0; i < bs.length; i++) {
      if (!/await clear154Guarded\(/.test(bs[i])) continue;
      if (i === 0 || !/if \(LOCAL\) (await )?$/.test(bs[i - 1])) p.push(`${name}: clear154Guarded is called outside an \`if (LOCAL)\` block`);
    }
  }
  return p;
}

// ------------------------------------------------------------------ Q-6 LIVE-WRITE-SCOPE sweep
/** reviewed WIDE writes (the 2026-12-09 sweep): file, a unique substring of the statement, why it stays */
const EXCEPTIONS = [
  // safe: a fixture literal, or a probe list
  { file: 'scripts/live/test_pay1_b5.cjs', sql: "where event_key = 'receipt:b5gate-0007' and status = 'FAILED'", why: 'safe: the gate\'s own event key (inserted in the block)' },
  { file: 'scripts/live/test_pay1_b5.cjs', sql: "event_key like 'receipt:b5gate%'", why: 'safe: limited to the gate\'s own event keys' },
  { file: 'scripts/live/test_pay1_b2a.cjs', sql: 'update public.access_settings set paywall_enabled = false', why: 'safe: a role probe in a list (as(role, …, errCode(s)) expects 42501)' },
  { file: 'scripts/live/test_question_subtopic_map_live.cjs', sql: "has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')", why: 'safe: a READ — a SELECT of has_table_privilege(…) whose privilege-name text (UPDATE, DELETE, TRUNCATE) the scanner reads as a write; it writes nothing' },
  { file: 'scripts/live/test_question_subtopic_map_live.cjs', sql: 'create function pg_temp.qsm_nc_autoapply()', why: 'safe: NC-3 mutant — a pg_temp trigger body whose UPDATE is pinned to new.question_id of a suggestion row the gate inserts for its own QA fixture question, inside an undone savepoint' },
  { file: 'scripts/live/test_site_gallery.cjs', sql: 'delete from public.site_gallery where position = 6', why: 'fixture position (the table holds only the gate\'s rows at that point) — depends on the open wipe below' },
  // unsafe, OPEN (LIVE-REAL-ROW-WRITES in docs/ops/BACKLOG.md): real rows inside a rolled-back transaction
  { file: 'scripts/live/test_site_gallery.cjs', sql: 'delete from public.site_gallery', exact: true, why: 'OPEN LIVE-REAL-ROW-WRITES: empties the real gallery (rolled back)' },
  { file: 'scripts/live/test_site_media.cjs', sql: 'delete from public.site_media', exact: true, why: 'OPEN LIVE-REAL-ROW-WRITES: empties the real site media (rolled back)' },
  { file: 'scripts/live/test_site_media_no_email.cjs', sql: 'delete from public.site_media', exact: true, why: 'OPEN LIVE-REAL-ROW-WRITES' },
  { file: 'scripts/live/test_site_media_no_email.cjs', sql: 'delete from public.site_gallery', exact: true, why: 'OPEN LIVE-REAL-ROW-WRITES' },
  { file: 'scripts/live/test_f9_pricing.cjs', sql: 'update public.app_settings set founding_limit = 1', why: 'OPEN LIVE-REAL-ROW-WRITES: the real settings row (rolled back)' },
  { file: 'scripts/live/test_f9_pricing.cjs', sql: "update public.pro_plan_versions set active = false where plan_code = 'PRO_3M' and version = 1", why: 'OPEN LIVE-REAL-ROW-WRITES: a real price version (rolled back)' },
  { file: 'scripts/live/test_exam_categories.cjs', sql: "update public.exam_categories set is_active = false where slug = 'banking'", why: 'OPEN LIVE-REAL-ROW-WRITES: a real category (rolled back)' },
  { file: 'scripts/live/test_course_ux1.cjs', sql: "update public.reward_policies set eligibility_rules", why: 'OPEN LIVE-REAL-ROW-WRITES: the real LESSON_COMPLETED policy (its negative control, rolled back)' },
];
function scopeProblems(sources) {
  const p = [];
  const found = SCAN.scan(sources);
  const wide = found.filter((x) => x.cls === 'WIDE');
  const hits = EXCEPTIONS.map(() => 0);
  for (const w of wide) {
    const i = EXCEPTIONS.findIndex((e) => e.file === w.file && (e.exact ? w.sql === e.sql : w.sql.includes(e.sql)));
    if (i < 0) p.push(`${w.file}:${w.line} a database-wide write (no bound id, not a probe, not after assertLocalThrowaway): ${w.sql.slice(0, 140)}`);
    else hits[i]++;
  }
  EXCEPTIONS.forEach((e, i) => { if (hits[i] !== 1) p.push(`exception ${e.file} "${e.sql.slice(0, 60)}" matches ${hits[i]} finding(s), expected 1 (stale or ambiguous)`); });
  return { p, found };
}

// ------------------------------------------------------------------ Q-3 / Q-4 static rules over the two gates
/** the gate's code without comment lines and trailing " // " comments (string URLs like https:// are kept) */
const code = (src) => src.split(/\r?\n/).map((l) => (/^\s*(\/\/|\*|\/\*\*)/.test(l) ? '' : l.replace(/\s\/\/\s.*$/, ''))).join('\n');
/** a statement that writes an exam's syllabus data (or calls a helper / function that does) */
const WRITE = /insert into public\.exam_|update public\.exam_|delete from public\.exam_|set choice_group|fn_selection_stages_|fn_syllabus_exam_draft_open|fn_syllabus__insert_node|fn_syllabus_exam_intake_(create|import)|fn_syllabus_archive_version|publishMapped\(|openDraft\(|clear154Guarded\(/i;
/** exam slugs named in SQL (slug = / <> / != / in ('…')) or as a slug-ish constant */
const slugLiterals = (c) => [
  ...[...c.matchAll(/slug\s*(?:=|<>|!=|in\s*\()\s*'([^']+)'/gi)].map((m) => m[1]),
  ...[...c.matchAll(/const\s+[A-Z_]*(?:EXAM|SLUG)[A-Z_]*\s*=\s*'([^']+)'/g)].map((m) => m[1]),
];
const isReal = (slug) => !slug.startsWith('qa-');

function gateProblems(name, src, { allowReadOnlyReal }) {
  const p = [];
  const c = code(src);
  const lines = c.split('\n');
  if (!/const \{[^}]*\bassertQaExam\b[^}]*\} = require\([^)]*_qa-exam-guard\.cjs'\)\)/.test(c)) p.push(`${name}: does not load assertQaExam from ${GUARD}`);
  const firstCall = c.indexOf('await assertQaExam(');
  // the first write in the gate's main flow (from its top-level `  try {`; helper definitions above it such as
  // `const openDraft = …` call the guard themselves)
  const main = Math.max(0, lines.findIndex((l) => /^  try \{$/.test(l)));
  const rel = lines.slice(main).findIndex((l) => WRITE.test(l));
  const writeAt = rel < 0 ? -1 : main + rel;
  const firstWrite = writeAt < 0 ? -1 : lines.slice(0, writeAt).join('\n').length;
  if (firstCall < 0) p.push(`${name}: never calls await assertQaExam(`);
  else if (firstWrite >= 0 && firstCall > firstWrite) p.push(`${name}: the first exam-syllabus write (line ${writeAt + 1}) comes before the first assertQaExam call`);
  const real = slugLiterals(c).filter(isReal);
  if (!allowReadOnlyReal && real.length) p.push(`${name}: names a real exam slug: ${[...new Set(real)].join(', ')}`);
  if (allowReadOnlyReal) {
    for (const m of c.matchAll(/const\s+[A-Z_]*(?:EXAM|SLUG)[A-Z_]*\s*=\s*'([^']+)'/g)) if (isReal(m[1])) p.push(`${name}: a slug constant names a real exam: ${m[1]}`);
    // each statement that names a real slug: read only, and the variable it binds never reaches a write
    const stmts = c.split(/;\s*\n/);
    for (const s of stmts) {
      const names = [...s.matchAll(/slug\s*(?:=|<>|!=|in\s*\()\s*'([^']+)'/gi)].map((m) => m[1]).filter(isReal);
      if (!names.length) continue;
      if (WRITE.test(s)) p.push(`${name}: a real exam slug (${names.join(', ')}) in a write statement: ${s.trim().slice(0, 160)}`);
      const bound = /^\s*(?:const|let)\s+(?:\[\s*)?(\w+)/.exec(s);
      if (!bound) {
        p.push(`${name}: a real exam slug (${names.join(', ')}) outside a plain read binding: ${s.trim().slice(0, 160)}`);
        continue;
      }
      const v = bound[1];
      for (const l of lines) if (WRITE.test(l) && new RegExp(`\\b${v}\\.id\\b`).test(l)) p.push(`${name}: ${v} (a real exam: ${names.join(', ')}) reaches a write: ${l.trim().slice(0, 160)}`);
    }
  }
  return p;
}

const staticProblems = (srcs) => [
  ...gateProblems('B1', srcs.b1, { allowReadOnlyReal: false }),
  ...gateProblems('E1', srcs.e1, { allowReadOnlyReal: true }),
];

(async () => {
  const srcs = { b1: read(B1), e1: read(E1) };
  const guardSrc = read(GUARD);
  const prepSrc = read(PREP);
  const localSrc = read(LOCALG);
  const refSrc = read(REFUSAL);
  const guard = loadFrom(guardSrc, GUARD);

  const g = await guardProblems(guard);
  check('Q-1 assertQaExam (stub client, client.query and q() forms): refuses ssc-gd-constable, ssc-cgl, an unknown exam, no id; accepts qa-syllabus-test', g.length === 0, g.join(' | '));
  const pp = await prepProblems(prepSrc, localSrc);
  check('Q-2 clear154Guarded is LOCAL-ONLY: a project-like server or autocommit → refused before any write; a throwaway local server → the 3 guarded sets cleared, positions between disabling and re-enabling the draft-only trigger', pp.length === 0, pp.join(' | '));
  const st = staticProblems(srcs);
  const q3 = st.filter((x) => /assertQaExam|first exam-syllabus write/.test(x));
  const q4 = st.filter((x) => !q3.includes(x));
  check('Q-3 B1 and E1 load the guard and call assertQaExam before their first exam-syllabus write', q3.length === 0, q3.join(' | '));
  check('Q-4 no real exam slug in a write path (B1: none at all; E1: SSC CGL in read statements only, never reaching a write)', q4.length === 0, q4.join(' | '));

  // ---------------------------------------------------------------- Q-5 negative controls
  const mut = (s, a, b) => {
    if (!s.includes(a)) throw new Error(`mutation anchor missing: ${a.slice(0, 70)}`);
    return s.split(a).join(b);
  };
  const staticCases = [
    ['B1 targets ssc-gd-constable again', () => ({ ...srcs, b1: mut(srcs.b1, "const [qa] = await q(`select id from public.exams where slug = $1`, [QA_EXAM]);", "const [qa] = await q(`select id from public.exams where slug = 'ssc-gd-constable'`);") })],
    ['B1 QA_EXAM constant replaced by a real slug', () => ({ ...srcs, b1: srcs.b1.replace("const { assertQaExam, QA_EXAM } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));", "const { assertQaExam } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));\nconst QA_EXAM = 'ssc-gd-constable';") })],
    ['B1 drops every guard call', () => ({ ...srcs, b1: mut(srcs.b1, 'await assertQaExam(', 'await Promise.resolve(') })],
    ['B1 drops the preflight guard call only (D-3 writes first)', () => ({ ...srcs, b1: mut(srcs.b1, '    await assertQaExam(c, qa.id); // before any write', '    // before any write') })],
    ['B1 never loads the guard', () => ({ ...srcs, b1: mut(srcs.b1, "const { assertQaExam, QA_EXAM } = require(path.join(ROOT, 'scripts/live/_qa-exam-guard.cjs'));", "const QA_EXAM = 'qa-syllabus-test'; const assertQaExam = async () => {};") })],
    ['E1 QA_EXAM constant = ssc-cgl', () => ({ ...srcs, e1: mut(srcs.e1, "const QA_EXAM = 'qa-syllabus-test';", "const QA_EXAM = 'ssc-cgl';") })],
    ['E1 opens the exam draft on SSC CGL', () => ({ ...srcs, e1: mut(srcs.e1, 'const opened = await openDraft(qa.id);', 'const opened = await openDraft(cgl.id);') })],
    ['E1 publishes a fixture version on SSC CGL', () => ({ ...srcs, e1: mut(srcs.e1, "await publishMapped(qa.id, [[[T, null]], [[Y, 1], [X, 2]]], 'e1-course');", "await publishMapped(cgl.id, [[[T, null]], [[Y, 1], [X, 2]]], 'e1-course');") })],
    ['E1 writes a version on ssc-gd-constable', () => ({ ...srcs, e1: mut(srcs.e1, "const [old] = await q(`insert into public.exam_syllabus_versions (exam_id, version_tag, version_number, status, tier)", "const [old] = await q(`insert into public.exam_syllabus_versions (exam_id, version_tag, version_number, status, tier) select (select id from public.exams where slug = 'ssc-gd-constable'),") })],
    ['E1 drops every guard call', () => ({ ...srcs, e1: mut(srcs.e1, 'await assertQaExam(', 'await Promise.resolve(') })],
  ];
  const missed = [];
  for (const [name, make] of staticCases) {
    try {
      if (staticProblems(make()).length === 0) missed.push(name);
    } catch (e) {
      missed.push(`${name} (${e.message})`);
    }
  }
  const runtimeCases = [
    ['the guard accepts any slug', async () => (await guardProblems(loadFrom(mut(guardSrc, 'if (!slug.startsWith(QA_PREFIX))', 'if (false)'), GUARD))).length > 0],
    ['the guard checks "qa" without the dash', async () => (await guardProblems(loadFrom(mut(guardSrc, "const QA_PREFIX = 'qa-';", "const QA_PREFIX = '';"), GUARD))).length > 0],
    ['clear154Guarded without the local-only guard', async () => (await prepProblems(mut(prepSrc, "  await assertLocalThrowaway(q, 'clear154Guarded');", ''), localSrc)).length > 0],
    ['clear154Guarded asks the local guard AFTER its deletes', async () => {
      const moved = mut(mut(prepSrc, "  await assertLocalThrowaway(q, 'clear154Guarded');", ''), '  const [col] = await q(', "  await assertLocalThrowaway(q, 'clear154Guarded');\n  const [col] = await q(");
      return (await prepProblems(moved, localSrc)).length > 0;
    }],
    ['clear154Guarded leaves the draft-only trigger disabled', async () => (await prepProblems(mut(prepSrc, '    await q(`alter table public.exam_syllabus_canonical_mappings enable trigger ${DRAFT_ONLY_TRIGGER}`);\n', ''), localSrc)).length > 0],
  ];
  for (const [name, caught] of runtimeCases) {
    try {
      if (!(await caught())) missed.push(name);
    } catch (e) {
      missed.push(`${name} (${e.message})`);
    }
  }
  const total = staticCases.length + runtimeCases.length;
  check(`Q-5 negative controls: ${total - missed.length}/${total} caught (real slug back in B1 / E1, guard call dropped, guard loosened, helper unguarded)`, missed.length === 0, missed.join(' | '));

  // ---------------------------------------------------------------- LIVE-WRITE-SCOPE (owner 2026-12-09)
  const sources = SCAN.readSources(ROOT);
  const sc = scopeProblems(sources);
  const cls = (c) => sc.found.filter((x) => x.cls === c).length;
  check(`Q-6 no unreviewed database-wide write in scripts/live + scripts/e2e: ${sc.found.length} write strings — ${cls('pinned')} pinned to bound ids, ${cls('probe')} role probes, ${cls('local')} LOCAL-ONLY (after assertLocalThrowaway), ${cls('WIDE')} wide = ${EXCEPTIONS.length} reviewed exceptions (${EXCEPTIONS.filter((e) => /^OPEN/.test(e.why)).length} OPEN in LIVE-REAL-ROW-WRITES)`,
    sc.p.length === 0, sc.p.join(' | '));
  const lp = await localProblems(localSrc);
  check('Q-7 assertLocalThrowaway (both client forms): refuses the project database, autocommit, listen *, no superuser, a non-loopback connection, no answer; accepts a throwaway local server', lp.length === 0, lp.join(' | '));
  const rp = await refusalProblems(refSrc);
  check('Q-8 refusal154 (stub server): the real rollback 154 refuses (alone, behind the paste / outline guards, first in B1\'s chain); no PUBLISHED position or no column → explicit PRECONDITION NOT MET; READ WRITE refused; the position guard removed → not ok', rp.length === 0, rp.join(' | '));
  const gp = refusalGateProblems(srcs.b1, srcs.e1);
  check('Q-9 B1 D-7 and E1 E-12 / E-13 prove the refusal in READ ONLY blocks on the real text, each with its NC on the withoutPositionGuard mutant; clear154Guarded only in `if (LOCAL)` blocks', gp.length === 0, gp.join(' | '));

  const m2 = [];
  const S = (file, a, b) => ({ ...sources, [file]: mut(sources[file], a, b) });
  const P1F = 'scripts/live/test_pattern_intake_p1.cjs';
  const FBF = 'scripts/live/test_feedback1.cjs';
  const scopeCases = [
    ['B1 D-7 nulls every mapping position again (project path)', () => S(B1, '        const before = { ...(await objs138()), cols: await cols() };', '        const before = { ...(await objs138()), cols: await cols() };\n        await q(`update public.exam_syllabus_canonical_mappings set position = null where position is not null`);')],
    ['E1 E-13a deletes every subject paste again', () => S(E1, '      const r = await R154.attempt(c, chain154(RB));', '      await q(`delete from public.syllabus_intake_sessions where contract_version = 4`);\n      const r = await R154.attempt(c, chain154(RB));')],
    ['P1 P-7L without its local guard', () => S(P1F, "      await assertLocalThrowaway(q, 'P-7L');\n", '')],
    ['P1 P-7 nulls every choice group on the project path again', () => S(P1F, "      await svc(`select public.fn_prompt_template_save_draft('PATTERN', $1, 'P1 smoke', null, $2) r`, [PATTERN_TEMPLATE_V1, ACTOR]);\n      const refusedTemplate", "      await q(`update public.pattern_sections set choice_group = null where choice_group is not null`);\n      await svc(`select public.fn_prompt_template_save_draft('PATTERN', $1, 'P1 smoke', null, $2) r`, [PATTERN_TEMPLATE_V1, ACTOR]);\n      const refusedTemplate")],
    ['FB-7L without its local guard', () => S(FBF, "        await assertLocalThrowaway(q, 'FB-7L');\n", '')],
    ['FB-7L local guard in another function (does not carry across)', () => S(FBF, "        await assertLocalThrowaway(q, 'FB-7L');\n", "        const localOnly = async () => { await assertLocalThrowaway(q, 'FB-7L'); };\n")],
    ['FB-7L local guard AFTER the delete', () => S(FBF, "        await assertLocalThrowaway(q, 'FB-7L');\n        await c.query('delete from public.visitor_feedback'); // LOCAL ONLY, inside the rolled-back transaction\n", "        await c.query('delete from public.visitor_feedback'); // LOCAL ONLY, inside the rolled-back transaction\n        await assertLocalThrowaway(q, 'FB-7L');\n")],
    ['clear154Guarded without its local guard', () => S(PREP, "  await assertLocalThrowaway(q, 'clear154Guarded');", '')],
    ['a TRUNCATE in a gate', () => S('scripts/live/test_site_media.cjs', "await q(`delete from public.site_media`);", "await q(`truncate public.site_media`); await q(`delete from public.site_media`);")],
    ['an update keyed only on a status in an e2e script', () => ({ ...sources, 'scripts/e2e/cleanup-student.cjs': sources['scripts/e2e/cleanup-student.cjs'] + "\nasync function x(c) { await c.query(`update public.test_attempts set status = 'abandoned' where status = 'in_progress'`); }\n" })],
    ['a stale exception (the reviewed write is gone)', () => S('scripts/live/test_site_media.cjs', "await q(`delete from public.site_media`);", "await q(`delete from public.site_media where id = $1`, [null]);")],
  ];
  for (const [name, make] of scopeCases) {
    try {
      if (scopeProblems(make()).p.length === 0) m2.push(name);
    } catch (e) {
      m2.push(`${name} (${e.message})`);
    }
  }
  const helperCases = [
    ['assertLocalThrowaway without the superuser check', async () => (await localProblems(mut(localSrc, "  if (r.su !== true) return", '  if (false) return'))).length > 0],
    ['assertLocalThrowaway without the listen check', async () => (await localProblems(mut(localSrc, "  if (String(r.listen).trim() !== '127.0.0.1') return", '  if (false) return'))).length > 0],
    ['assertLocalThrowaway without the transaction check', async () => (await localProblems(mut(localSrc, '  if (!r.in_tx) return', '  if (false) return'))).length > 0],
    ['refusal154 isolates the position guard behind only ONE earlier guard', async () => (await refusalProblems(mut(refSrc, "const positionStage = (rb) => cut(cut(rb, 'pastes'), 'outlines');", "const positionStage = (rb) => cut(rb, 'pastes');"))).length > 0],
    ['refusal154 without the READ ONLY check', async () => (await refusalProblems(mut(refSrc, '  if (!ro || !ro.ro) throw', '  if (false) throw'))).length > 0],
    ['refusal154 without the precondition', async () => (await refusalProblems(mut(refSrc, '  if (!pre.has || pre.versions === 0) {', '  if (false) {'))).length > 0],
    ['refusal154 accepts any ROLLBACK_154 refusal from the position stage', async () => (await refusalProblems(mut(refSrc, '  const stageOk = stage.refused && stage.code === \'P0001\' && POSITION_RX.test(stage.msg);', '  const stageOk = stage.refused && stage.code === \'P0001\' && REFUSAL_RX.test(stage.msg) || stage.code === \'25006\';'))).length > 0],
  ];
  for (const [name, caught] of helperCases) {
    try {
      if (!(await caught())) m2.push(name);
    } catch (e) {
      m2.push(`${name} (${e.message})`);
    }
  }
  const gateCases = [
    ['B1 D-7 refusal in a READ WRITE transaction', () => [mut(srcs.b1, '      }, { readOnly: true });\n    }\n\n    // D-7L', '      });\n    }\n\n    // D-7L'), srcs.e1]],
    ['E1 NC-E13 dropped', () => [srcs.b1, mut(srcs.e1, "chk('NC-E13 the position guard removed from rollback 154", "chk('NC-X the position guard removed from rollback 154")]],
    ['E1 the NC mutant is the real text (a vacuous NC)', () => [srcs.b1, mut(srcs.e1, 'const MUT154 = R154.withoutPositionGuard(RB);', 'const MUT154 = RB;')]],
    ['E1 E-13L clears on the project database (no `if (LOCAL)`)', () => [srcs.b1, mut(srcs.e1, '    if (LOCAL) await block(async () => {\n      const t = await subjectTree(\'R\');', '    await block(async () => {\n      const t = await subjectTree(\'R\');')]],
    ['B1 D-7 refuses on a copy instead of the real text', () => [mut(srcs.b1, 'R154.refusal154(c, { chain: chain138(RB154), rb154: RB154 })', 'R154.refusal154(c, { chain: chain138(R154.positionStage(RB154)), rb154: RB154 })'), srcs.e1]],
  ];
  for (const [name, make] of gateCases) {
    try {
      if (refusalGateProblems(...make()).length === 0) m2.push(name);
    } catch (e) {
      m2.push(`${name} (${e.message})`);
    }
  }
  const total2 = scopeCases.length + helperCases.length + gateCases.length;
  check(`Q-10 negative controls: ${total2 - m2.length}/${total2} caught (database-wide writes reintroduced, local guards dropped or moved, TRUNCATE, status-keyed update, stale exception; helpers loosened; refusal blocks READ WRITE, NC dropped or vacuous, clearing outside LOCAL)`, m2.length === 0, m2.join(' | '));

  console.log(ok ? 'QA-EXAM-GUARD: ALL PASS' : 'QA-EXAM-GUARD: FAILURES');
  process.exit(ok ? 0 : 1);
})();
