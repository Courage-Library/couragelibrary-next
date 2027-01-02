#!/usr/bin/env node
/**
 * LIVE-ISOLATION-1 (CI-SPEED-1 commit 0, owner 2026-12-13) — offline gate: which live gates may run AT THE SAME TIME, and
 * what each of them writes. Reads .github/workflows/ci-gates.yml and the gate scripts (+ the local helpers they require).
 *
 * Why: PAY1-B6-LIVE failed in dispatch 48973985966 because B-4 took an ACCESS EXCLUSIVE table lock (ALTER TABLE
 * test_attempts) while PAY1-REVOKE-LIVE, in a PARALLEL shard, held a lock on the same table. The older isolation checks
 * (C-19 in test_ci_scripts.cjs, CI-LEAN-2 D-3) never looked at live-journeys, never followed writes made through the
 * shared helpers (scripts/live/_qa-mock.cjs …) and did not track mocks / questions / attempts / DDL.
 *
 *   I-1 inventory: every live job / shard parsed (live-journeys, live-gates × db / dbfree / security / pages,
 *       live-gates-tail × dbtail, live-serial); each gate script exists; units that can run at the same time = matrix
 *       shards of one job, or jobs with no `needs` path between them
 *   I-2 QA-object writers outside the db group: every gate outside db / dbtail that writes a QA object (exams, cycles,
 *       patterns, templates, mocks, sections, mock questions, questions + versions / options / answers, test_attempts,
 *       taxonomy, syllabus, lessons, prompts, launches, conducting bodies) — in its own file OR through a helper — is
 *       listed in WRITERS with its key and file:line evidence; the evidence line must hold a write (no stale entry);
 *       an unlisted writer or a listed non-writer FAILS. db / dbtail gates are covered by CI-LEAN-2's CONFLICT_MAP.
 *   I-3 row-disjoint keys: every qaFixtureMock gate key is in _qa-mock.cjs CYCLE_YEARS with its own year, and no two
 *       gates pass the same key; WRITERS entries keyed "cycle <year>" match it
 *   I-4 lock objects stay in the serialized group: no gate outside db / dbtail writes an object that takes a shared lock
 *       (the QA exam row, taxonomy, syllabus, lessons, prompts, launches) unless listed in LOCK_EXCEPTIONS with its reason
 *   I-5 LIVE-GATE-NO-DDL: no live gate (its file or a helper) runs DDL against public.* — ALTER / CREATE / DROP of a
 *       table / trigger / function / policy / index / view, DISABLE / ENABLE TRIGGER, LOCK TABLE, TRUNCATE — outside a
 *       --local / --pre branch. The gates that still do it today are PINNED (DDL_PINNED, BACKLOG LIVE-GATE-NO-DDL): the
 *       found set must equal the pin exactly, the pin may only shrink (subset of DDL_BASELINE, size <= 9)
 *   I-6 ordering: dbtail needs live-journeys (MOCK-SAFETY-LIVE's mock_tests trigger DDL never overlaps journeys' mock
 *       writes) and keeps !cancelled() (a red journeys run never skips it)
 *   I-7 negative controls: an unlisted writer, a stale WRITERS entry, a shared cycle key, a lock object outside the group,
 *       new DDL in a gate, a pin that grows, dbtail not waiting for journeys, an exams key update outside a probe → each FAILS
 *   I-8 (NIGHTLY-RED-1219, owner 2026-12-20) exams key updates: no live gate in ANY shard (db / dbtail included) updates
 *       exams.slug / id except on a probe exam it inserts itself (`where slug = '<probe>'`, the probe in an insert into
 *       exams of the same sources). Every qaFixtureMock gate holds FOR KEY SHARE on the QA exam row for its whole
 *       transaction, so a key update of that row waits past lock_timeout (55P03: EXAM-CATEGORIES-LIVE C-3 vs PAY1-REVOKE-LIVE)
 * Run: node scripts/ci/test_live_isolation.cjs [--discover]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
let OVERRIDE = {}; // negative controls replace a file's text here (never on disk)
const read = (rel) => (rel in OVERRIDE ? OVERRIDE[rel] : fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'));
const WF = read('.github/workflows/ci-gates.yml');
const DISCOVER = process.argv.includes('--discover');

// ------------------------------------------------------------------ the recorded facts (owner-reviewed)
// Gates OUTSIDE db / dbtail that write QA objects. key: why their rows never collide with a parallel gate's.
// Every write is inside the gate's own rolled-back transaction unless the entry says "committed".
const RB = 'rolled back; ';
const WRITERS = {
  // live-journeys
  'E2E-FIXTURE-SWEEP': { key: 'cycle 2050 E2E-JOURNEY', evidence: ['scripts/e2e/_e2e-fixture-mock.cjs:138'], note: 'committed: deletes only its own qa-fixture-run-e2e-journey-* rows older than 120 min' },
  'E2E-FIXTURE-CREATE': { key: 'cycle 2050 E2E-JOURNEY', evidence: ['scripts/e2e/_e2e-fixture-mock.cjs:138'], note: 'committed: its own QA fixture mock (inactive template, own slug) for the journeys' },
  'E2E-FIXTURE-DELETE': { key: 'cycle 2050 E2E-JOURNEY', evidence: ['scripts/e2e/_e2e-fixture-mock.cjs:138'], note: 'committed: deletes its own fixture mock' },
  'QF1-DB': { key: 'cycle 2068 QF1-DB', evidence: ['scripts/test_qf1_db.cjs:326'], note: RB + 'bank questions tagged per run' },
  'CLEANUP-1': { key: 'the QA student\'s committed attempts', evidence: ['scripts/e2e/cleanup-student.cjs:97'], note: 'committed delete of the QA student\'s own rows; parallel gates\' attempts are uncommitted (invisible, never waited on)' },
  'CLEANUP-2': { key: 'the QA student\'s committed attempts', evidence: ['scripts/e2e/cleanup-student.cjs:97'], note: 'as CLEANUP-1' },
  'CLEANUP-FINAL': { key: 'the QA student\'s committed attempts', evidence: ['scripts/e2e/cleanup-student.cjs:97'], note: 'as CLEANUP-1' },
  JOURNEY: { key: 'the E2E fixture mock (cycle 2050)', evidence: ['scripts/e2e/student-journey.cjs:122'], note: 'committed: the QA student\'s attempt on the E2E fixture mock only' },
  // PAY-1 P1 (21 Dec 2026): cycles on its OWN active copy of the QA exam (fresh -p1-<tag> slug per chunk), never the QA exam row
  'PAY1-P1-LIVE': { key: 'its own QA exam copy per chunk (fresh slug)', evidence: ['scripts/live/test_pay1_p1.cjs:120'], note: RB + 'its cycles hang on the copy; app_settings / founding_offer are written only by live-journeys gates (sequential)' },
  'PAY1-B6-LIVE': { key: 'cycle 2063 PAY1-B6', evidence: ['scripts/live/test_pay1_b6.cjs:153'], note: RB + 'no DDL since CI-SPEED-1 (migration 170 switch)' },
  // live-gates / dbfree
  'PAY1-B2A-LIVE': { key: 'cycle 2061 PAY1-B2A', evidence: ['scripts/live/test_pay1_b2a.cjs:202'], note: RB },
  'PAY1-B2B-LIVE': { key: 'cycle 2062 PAY1-B2B', evidence: ['scripts/live/test_pay1_b2b.cjs:163'], note: RB },
  // Q2-AFTER-IMPORT (owner 2026-12-17): NC-9 / NC-10's fixture question, never committed; no other gate sees an uncommitted row
  // PRIVACY-1 181 (23 Dec 2026): E-2's own cycle 2071 → pattern → template → 2 mocks + a stub student's attempt, never committed
  'PRIVACY-181-LIVE': { key: 'cycle 2071 PRIVACY-181', evidence: ['scripts/live/test_privacy1_181.cjs:286'], note: RB + 'own cycle year (CYCLE_YEARS), own template slug, stub accounts only; no DDL outside --pre / --local' },
  'CONTENT-PURGE-169-LIVE': { key: 'its own fixture question (NC-9 / NC-10)', evidence: ['scripts/live/test_content_purge_169_live.cjs:399'], note: RB + 'one question on a real exam + non-QA topic, dated before / after the purge; no UPDATE / DELETE' },
  // live-gates / security
  QBKEY1: { key: 'cycle 2067 QBKEY1', evidence: ['scripts/test_qb_key1.cjs:338'], note: RB + 'own question ids' },
  'SECDEF-S2-1': { key: "bank tag 'SECDEF-S2-1 room'", evidence: ['scripts/live/_qa-mock.cjs:106'], note: RB + 'bank questions only (the import lock is topic + checksum; the tag is in every stem)' },
  'CA3-LESSONS-LIVE': { key: 'the QA lesson document', evidence: ['scripts/live/test_ca3_lessons.cjs:204'], note: RB + 'no other live gate writes it (C-19 exception)' },
  'FLAGS-LIVE': { key: 'cycle 2060 FLAGS-LIVE', evidence: ['scripts/live/test_flags_live.cjs:181'], note: RB },
  'PAY1-PUBLIC-READS-LIVE': { key: 'cycle 2065 PAY1-PUBLIC-READS', evidence: ['scripts/live/test_pay1_public_reads.cjs:100'], note: RB },
  'PAY1-REVOKE-LIVE': { key: 'cycle 2064 PAY1-REVOKE', evidence: ['scripts/live/test_pay1_revoke.cjs:123'], note: RB + 'its attempts are on its own mocks (per-mock lock keys)' },
};
// Writers of lock objects outside db / dbtail, with the recorded reason (C-19 SHARD_EXCEPTIONS carried over)
const LOCK_EXCEPTIONS = {
  'CA3-LESSONS-LIVE': 'writes only the committed QA lesson document (qa-number-system-concept-lesson) inside its rolled-back transaction; no other live gate writes it (C-19 SHARD_EXCEPTIONS)',
  'PAY1-P1-LIVE': 'inserts its OWN active copy of the QA exam (every unique text column suffixed -p1-<tag>) inside its rolled-back transaction: no shared row is written or locked (the slug-namespace trigger only reads), so no parallel gate can wait on it (PAY-1 P1, 21 Dec 2026; SEC-HARDEN-167-LIVE precedent)',
  'ANON-SMOKE-LOCAL': 'not a write: anonymous POST /rest/v1/rpc/fn_syllabus_import_draft must be refused (42501) — the smoke asserts the refusal',
};
// LIVE-GATE-NO-DDL (owner 2026-12-13): the live gates that still run DDL against public.* — shrink only.
// Found 2026-12-13 (13 gates incl. PAY1-B6-LIVE, fixed in CI-SPEED-1 by migration 170). BACKLOG LIVE-GATE-NO-DDL.
const DDL_BASELINE = ['RLS', 'SYLIMPORT1', 'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE', 'PAY1-PUBLIC-READS-LIVE', 'SINGLE-SOURCE-LIVE',
  'MOCK-SAFETY-LIVE', 'SECTION-CHOICE-GROUP-LIVE', 'SYLLABUS-ALIAS-GUARD-LIVE', 'MOCK-MEDIUM-LIVE', 'QUESTION-SUBTOPIC-MAP-LIVE',
  'TAXONOMY-MERGE-FK-CLASSIFIED-LIVE', 'SEC-HARDEN-167-LIVE'];
const DDL_MAX = 12; // the baseline may only shrink
const DDL_PINNED = { // gate → DDL lines found (the pin may only go down)
  RLS: 10, SYLIMPORT1: 2, 'TAXONOMY-MERGE-QA-FIXTURE-GUARD-LIVE': 1, 'PAY1-PUBLIC-READS-LIVE': 1, 'SINGLE-SOURCE-LIVE': 2,
  'MOCK-SAFETY-LIVE': 1, 'SECTION-CHOICE-GROUP-LIVE': 1, 'SYLLABUS-ALIAS-GUARD-LIVE': 2, 'MOCK-MEDIUM-LIVE': 1,
  'QUESTION-SUBTOPIC-MAP-LIVE': 2, 'TAXONOMY-MERGE-FK-CLASSIFIED-LIVE': 2, 'SEC-HARDEN-167-LIVE': 3,
};

// ------------------------------------------------------------------ workflow parsing
function jobsOf(w) {
  const body = w.slice(w.indexOf('\njobs:\n') + 7);
  const marks = [...body.matchAll(/^ {2}([a-z][\w-]*):\n/gm)].map((m) => ({ id: m[1], at: m.index }));
  const out = {};
  marks.forEach((m, i) => { out[m.id] = body.slice(m.at, i + 1 < marks.length ? marks[i + 1].at : body.length); });
  return out;
}
const needsOf = (blk) => {
  const m = blk.match(/^ {4}needs: (\[[^\]]*\]|[\w-]+)$/m);
  return m ? m[1].replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter(Boolean) : [];
};
const LIVE_JOBS = ['live-journeys', 'live-gates', 'live-gates-tail', 'live-serial'];
function unitsOf(w) {
  const jobs = jobsOf(w);
  const units = {};
  for (const job of LIVE_JOBS) {
    const blk = jobs[job];
    if (!blk) throw new Error(`job ${job} missing`);
    const parts = blk.split(/\n {6}- name: /);
    // a matrix job: a step without `if: matrix.shard == …` (net probe, DB sessions) runs in EVERY shard
    const shards = [...blk.matchAll(/^ {10}- shard: ([a-z]+)$/gm)].map((m) => m[1]);
    for (const p of parts) {
      const sm = p.match(/\n {8}if: matrix\.shard == '([a-z]+)'/);
      const targets = sm ? [`${job}/${sm[1]}`] : shards.length ? shards.map((x) => `${job}/${x}`) : [job];
      for (const m of p.matchAll(/(?:"\$Q|--id) ([A-Z0-9-]+)(?: --keep-log \S+)? -- node ([^\s"]+)/g)) for (const unit of targets) (units[unit] = units[unit] || []).push({ id: m[1], file: m[2] });
    }
  }
  return { jobs, units };
}
function reach(jobs, from) { // every job `from` waits for, transitively
  const seen = new Set();
  const stack = [...needsOf(jobs[from] || '')];
  while (stack.length) { const j = stack.pop(); if (seen.has(j)) continue; seen.add(j); stack.push(...needsOf(jobs[j] || '')); }
  return seen;
}
function concurrent(jobs, a, b) {
  const [ja] = a.split('/');
  const [jb] = b.split('/');
  if (a === b) return false;
  if (ja === jb) return true; // two matrix shards of one job
  return !reach(jobs, ja).has(jb) && !reach(jobs, jb).has(ja);
}

// ------------------------------------------------------------------ source scanning (gate + its local helpers)
const INFRA = /^scripts\/(db|ci|diag)\/|^scripts\/live\/(qa-session|with-server)\.cjs$/;
function sourcesOf(file, seen = new Set(), depth = 0) {
  if (seen.has(file) || depth > 2 || (!(file in OVERRIDE) && !fs.existsSync(path.join(ROOT, file)))) return [];
  seen.add(file);
  const src = read(file);
  const out = [{ file, src }];
  const dir = path.posix.dirname(file);
  for (const m of src.matchAll(/require\(\s*(?:path\.join\(\s*ROOT\s*,\s*)?['"]([^'"]+)['"]/g)) {
    let rel = m[1];
    if (rel.startsWith('.')) rel = path.posix.normalize(path.posix.join(dir, rel));
    else if (!rel.startsWith('scripts/')) continue;
    if (!rel.endsWith('.cjs') && !rel.endsWith('.js')) rel += '.cjs';
    if (INFRA.test(rel)) continue;
    out.push(...sourcesOf(rel, seen, depth + 1));
  }
  return out;
}
const QA_TABLES = 'exams|exam_cycles|exam_patterns|pattern_sections|exam_selection_stages|mock_templates|mock_tests|mock_sections|mock_questions|questions|question_versions|question_options|question_answers|test_attempts|attempt_answers|canonical_taxonomy_nodes|taxonomy_node_aliases|exam_syllabus_versions|exam_syllabus_nodes|exam_syllabus_canonical_mappings|learning_documents|document_versions|learning_units|prompt_templates|exam_course_launches|conducting_orgs';
const LOCK_TABLES = 'exams|canonical_taxonomy_nodes|taxonomy_node_aliases|exam_syllabus_versions|exam_syllabus_nodes|exam_syllabus_canonical_mappings|learning_documents|document_versions|learning_units|prompt_templates|exam_course_launches';
const writeRe = (t) => new RegExp(`(?:\\binsert\\s+into\\s+(?:public\\.)?(?:${t})\\b|\\bupdate\\s+(?:public\\.)?(?:${t})\\s+set\\b|\\bdelete\\s+from\\s+(?:public\\.)?(?:${t})\\b|\\.from\\(\\s*['"\`](?:${t})['"\`]\\s*\\)\\s*\\.(?:insert|update|upsert|delete)\\b)`, 'i');
const QA_WRITE = writeRe(QA_TABLES);
const LOCK_WRITE = writeRe(LOCK_TABLES);
// lock-taking official write paths (advisory locks on the QA exam's syllabus / taxonomy scope / lessons / prompts / launches)
const LOCK_RPC = /\bfn_(syllabus_(create_draft|publish|import_draft|intake_import|map_import)|exam_intake_import|taxonomy_(create|merge|move)_node[s]?|node_lesson_|prompt_template_|exam_course_launch_set)\w*/i;
const DDL = /\b(alter\s+table|create\s+(or\s+replace\s+)?(table|trigger|function|policy|index|unique\s+index|view)|drop\s+(table|trigger|function|policy|index|view)|disable\s+trigger|enable\s+trigger|lock\s+table|truncate)\b[^`]{0,160}?\bpublic\./i;
// helpers whose DDL refuses to run on anything but a throwaway local PostgreSQL (verified: the file calls the guard)
const LOCAL_ONLY_HELPERS = { 'scripts/live/_rollback-prep.cjs': 'assertLocalThrowaway(' };
// the object a DDL statement changes: public.* only (a trigger ON a pg_temp table calling a public function is not DDL on
// public; neither is a text .replace() that renames a statement into pg_temp)
const DDL_TARGET = [
  /\b(?:alter|create|drop|lock)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?("?[\w$]+"?)\./i,
  /\btruncate\s+(?:table\s+)?("?[\w$]+"?)\./i,
  /\b(?:create|drop)\s+(?:or\s+replace\s+)?(?:trigger|policy|index|unique\s+index)\s+[^`]*?\bon\s+("?[\w$]+"?)\./i,
  /\b(?:create|drop)\s+(?:or\s+replace\s+)?(?:function|view)\s+(?:if\s+exists\s+)?("?[\w$]+"?)\./i,
];
const ddlOnPublic = (t) => {
  if (/\.replace\([^)]*pg_temp\./.test(t)) return false;
  return DDL_TARGET.some((r) => { const m = r.exec(t); return !!m && m[1].replace(/"/g, '').toLowerCase() === 'public'; });
};
const isComment = (l) => /^\s*(\/\/|\*|\/\*)/.test(l);
const guarded = (l) => /\bif\s*\(\s*(LOCAL|PRE)\b|\b(LOCAL|PRE)\s*&&|\b(LOCAL|PRE)\s*\?/.test(l); // runs only with --local / --pre
function linesMatching(srcs, re, { skipGuarded = false, joinNext = false } = {}) {
  const hits = [];
  for (const { file, src } of srcs) {
    if (skipGuarded && LOCAL_ONLY_HELPERS[file] && src.includes(LOCAL_ONLY_HELPERS[file])) continue;
    const ls = src.split('\n');
    ls.forEach((l, i) => {
      // a statement split over two lines is judged on both; a line that holds its own DDL statement on itself only
      const t = joinNext && !DDL_TARGET.some((r) => r.test(l)) ? `${l} ${ls[i + 1] || ''}` : l;
      if (isComment(l) || !re.test(t) || (joinNext && !re.test(l) && re.test(ls[i + 1] || ''))) return;
      if (/create\s+temp|readFileSync|\.test\(|assert\(|includes\(|match\(|has_table_privilege/.test(t)) return; // text checks, privilege probes
      if (re === DDL && !ddlOnPublic(t)) return; // the DDL's own target is a temp object // text checks, temp objects
      if (skipGuarded && guarded(l)) return;
      hits.push(`${file}:${i + 1}`);
    });
  }
  return hits;
}
const helperKeys = (srcs) => {
  const keys = new Set();
  for (const { src } of srcs) for (const m of src.matchAll(/qaFixtureMock(?:WithQuestions)?\(\s*[\w]+\s*,\s*'([A-Z0-9-]+)'/g)) keys.add(m[1]);
  return [...keys];
};
const lineAt = (ref) => { const [f, n] = ref.split(':'); return (read(f).split('\n')[Number(n) - 1] || ''); };
// I-8 (NIGHTLY-RED-1219): exams.slug is UNIQUE, so an UPDATE of slug / id takes FOR UPDATE on the row and waits on the FOR KEY
// SHARE that every qaFixtureMock gate (exam_cycles / mock_templates insert on the QA exam) holds for its whole transaction.
// A live gate may change an exams key only on a probe exam it inserts itself: `... where slug = '<probe>'` with
// '<probe>' in an `insert into public.exams` of the same sources, never the QA exam. A supabase-js key update never passes.
const EXAM_KEY_SQL = /\bupdate\s+(?:public\.)?exams\s+set\s+([\s\S]*?)(?:\bwhere\b|`|$)/i;
const EXAM_KEY_JS = /\.from\(\s*['"`]exams['"`]\s*\)\s*\.(?:update|upsert)\(\s*\{[^}]*\b(?:slug|id)\s*:/;
function examKeyUpdates(srcs) {
  const inserted = new Set();
  for (const { src } of srcs) for (const l of src.split('\n')) if (/\binsert\s+into\s+(?:public\.)?exams\b/i.test(l)) for (const m of l.matchAll(/'([a-z0-9]+(?:-[a-z0-9]+)+)'/g)) inserted.add(m[1]);
  inserted.delete('qa-syllabus-test');
  const hits = [];
  for (const { file, src } of srcs) src.split('\n').forEach((l, i) => {
    if (isComment(l)) return;
    if (EXAM_KEY_JS.test(l)) { hits.push(`${file}:${i + 1}`); return; }
    const m = EXAM_KEY_SQL.exec(l);
    if (!m || !/(?:^|[\s,])(?:slug|id)\s*=/i.test(m[1])) return;
    const w = /\bwhere\s+(?:\w+\.)?slug\s*=\s*'([a-z0-9-]+)'\s*(?:`|$)/i.exec(l.slice(m.index));
    if (!w || !inserted.has(w[1])) hits.push(`${file}:${i + 1}`);
  });
  return hits;
}

function analyse(w, facts = { WRITERS, LOCK_EXCEPTIONS, DDL_PINNED, DDL_BASELINE }) {
  const { jobs, units } = unitsOf(w);
  const p = [];
  const info = { writers: {}, lock: {}, ddl: {}, keys: {}, examKey: {} };
  const gates = Object.entries(units).flatMap(([u, gs]) => gs.map((g) => ({ ...g, unit: u })));
  for (const g of gates) {
    if (!(g.file in OVERRIDE) && !fs.existsSync(path.join(ROOT, g.file))) { p.push(`I-1 ${g.id}: ${g.file} missing`); continue; }
    if (g.id === 'QA-SESSION-PROBE') continue;
    const srcs = sourcesOf(g.file);
    const ddl = linesMatching(srcs, DDL, { skipGuarded: true, joinNext: true });
    if (ddl.length) info.ddl[g.id] = ddl;
    const keys = helperKeys(srcs.slice(0, 1));
    if (keys.length) info.keys[g.id] = keys;
    // I-8 runs for EVERY live gate, the serialized group included (CONFLICT_MAP only compares db-group gates with each other)
    const k8 = examKeyUpdates(srcs);
    if (k8.length) info.examKey[g.id] = { unit: g.unit, lines: k8 };
    if (/\/(db|dbtail)$/.test(g.unit)) continue; // the serialized group: CI-LEAN-2 CONFLICT_MAP
    const w1 = linesMatching(srcs, QA_WRITE);
    if (w1.length) info.writers[g.id] = { unit: g.unit, lines: w1 };
    const l1 = [...linesMatching(srcs, LOCK_WRITE), ...linesMatching(srcs, LOCK_RPC)];
    if (l1.length) info.lock[g.id] = { unit: g.unit, lines: l1 };
  }
  // I-2 writers listed, with live evidence
  for (const [id, x] of Object.entries(info.writers)) if (!facts.WRITERS[id]) p.push(`I-2 ${id} (${x.unit}) writes QA objects but is not in WRITERS (e.g. ${x.lines[0]})`);
  for (const [id, wr] of Object.entries(facts.WRITERS)) {
    if (!info.writers[id]) { p.push(`I-2 WRITERS.${id}: no QA write found any more (stale)`); continue; }
    for (const ev of wr.evidence) if (!QA_WRITE.test(lineAt(ev))) p.push(`I-2 WRITERS.${id}: evidence ${ev} holds no write`);
  }
  // I-3 helper keys: own year, never shared
  const years = Object.fromEntries([...read('scripts/live/_qa-mock.cjs').matchAll(/^\s+'([A-Z0-9-]+)': (20\d\d),$/gm)].map((m) => [m[1], m[2]]));
  const owner = {};
  for (const [id, ks] of Object.entries(info.keys)) for (const k of ks) {
    if (!years[k]) p.push(`I-3 ${id}: helper key ${k} not in CYCLE_YEARS`);
    if (owner[k] && owner[k] !== id) p.push(`I-3 helper key ${k} used by ${owner[k]} AND ${id}`);
    owner[k] = owner[k] || id;
  }
  const yearSeen = {};
  for (const [k, y] of Object.entries(years)) { if (yearSeen[y]) p.push(`I-3 cycle year ${y} shared by ${yearSeen[y]} and ${k}`); yearSeen[y] = k; }
  for (const [id, wr] of Object.entries(facts.WRITERS)) {
    const m = /^cycle (20\d\d) ([A-Z0-9-]+)$/.exec(wr.key || '');
    if (/^cycle /.test(wr.key || '') && (!m || years[m[2]] !== m[1])) p.push(`I-3 WRITERS.${id}: key "${wr.key}" is not a CYCLE_YEARS entry`);
  }
  // I-4 lock objects outside the serialized group
  for (const [id, x] of Object.entries(info.lock)) if (!facts.LOCK_EXCEPTIONS[id]) p.push(`I-4 ${id} (${x.unit}) writes a lock object outside db / dbtail (${x.lines[0]})`);
  // I-5 no DDL (pinned, shrink-only)
  if (facts.DDL_BASELINE.length > DDL_MAX) p.push(`I-5 DDL baseline grew (${facts.DDL_BASELINE.length} > ${DDL_MAX})`);
  for (const id of Object.keys(facts.DDL_PINNED)) if (!facts.DDL_BASELINE.includes(id)) p.push(`I-5 DDL pin ${id} is not in the baseline (the pin may only shrink)`);
  for (const [id, ls] of Object.entries(info.ddl)) {
    const pin = facts.DDL_PINNED[id];
    if (!pin) p.push(`I-5 ${id}: DDL against public.* in a live gate (${ls.join(', ')}) — LIVE-GATE-NO-DDL`);
    else if (ls.length > pin) p.push(`I-5 ${id}: ${ls.length} DDL line(s), pinned ${pin} — new DDL in a live gate`);
    else if (pin !== ls.length) p.push(`I-5 ${id}: ${ls.length} DDL line(s), pinned ${pin} (update the pin only downwards)`);
  }
  for (const id of Object.keys(facts.DDL_PINNED)) if (!info.ddl[id]) p.push(`I-5 DDL pin ${id}: no DDL found any more — remove the pin`);
  // I-8 key updates of exams rows only on the gate's own probe exam
  for (const [id, x] of Object.entries(info.examKey)) p.push(`I-8 ${id} (${x.unit}) updates a key column (slug / id) of an exams row it did not insert itself (${x.lines.join(', ')}) — every qaFixtureMock gate in a parallel shard holds FOR KEY SHARE on the QA exam row (55P03)`);
  // I-6 ordering
  const tail = jobs['live-gates-tail'] || '';
  if (!needsOf(tail).includes('live-journeys')) p.push('I-6 live-gates-tail does not need live-journeys');
  if (!/^ {4}if: \$\{\{ !cancelled\(\)/m.test(tail)) p.push('I-6 live-gates-tail lost !cancelled()');
  const pairs = [];
  const us = Object.keys(units);
  for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) if (concurrent(jobs, us[i], us[j])) pairs.push(`${us[i]}‖${us[j]}`);
  return { p, info, units, pairs };
}

if (DISCOVER) {
  const { info, pairs, p } = analyse(WF);
  console.log(JSON.stringify({ pairs, writers: info.writers, lock: info.lock, ddl: info.ddl, keys: info.keys, problems: p }, null, 1));
  process.exit(0);
}
// ------------------------------------------------------------------ the gate
let passed = 0;
let failed = 0;
const out = [];
const test = (name, fn) => {
  try { const r = fn(); passed++; out.push(`  PASS  ${name}${r ? ' — ' + r : ''}`); }
  catch (e) { failed++; out.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 1200)}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
class SetupError extends Error {}
const mut = (txt, a, b) => { if (txt.split(a).length !== 2) throw new SetupError(`anchor not found once: ${a.slice(0, 70)}`); return txt.replace(a, b); };
const FACTS = { WRITERS, LOCK_EXCEPTIONS, DDL_PINNED, DDL_BASELINE };
const R = analyse(WF);
const only = (prefix) => R.p.filter((x) => x.startsWith(prefix));

test('I-1 inventory: every live job / shard parsed, every gate script present; the concurrent units', () => {
  assert(only('I-1').length === 0, only('I-1').join('; '));
  const want = ['live-journeys', 'live-gates/db', 'live-gates/dbfree', 'live-gates/security', 'live-gates/pages', 'live-gates-tail/dbtail', 'live-serial'];
  const missing = want.filter((u) => !(R.units[u] || []).length);
  assert(missing.length === 0, `units without gates: ${missing}`);
  assert(R.pairs.includes('live-journeys‖live-gates/db') && R.pairs.includes('live-gates/db‖live-gates/security'), 'expected concurrent pairs missing');
  assert(!R.pairs.some((x) => /dbtail|live-serial/.test(x)), `dbtail / live-serial overlap another unit: ${R.pairs.filter((x) => /dbtail|live-serial/.test(x))}`);
  const n = Object.values(R.units).reduce((a, g) => a + g.length, 0);
  return `${Object.keys(R.units).length} units, ${n} gate lines; concurrent: ${R.pairs.length} pairs; dbtail and live-serial overlap nothing`;
});
test('I-2 QA-object writers outside db / dbtail: each listed with its key and live file:line evidence', () => {
  assert(only('I-2').length === 0, only('I-2').join('; '));
  return `${Object.keys(R.info.writers).length} writers, all listed`;
});
test('I-3 row-disjoint keys: own CYCLE_YEARS year per helper key, no key shared by two gates', () => {
  assert(only('I-3').length === 0, only('I-3').join('; '));
  return `${Object.keys(R.info.keys).length} helper users`;
});
test('I-4 lock objects (QA exam row, taxonomy, syllabus, lessons, prompts, launches) only in db / dbtail, or a recorded exception', () => {
  assert(only('I-4').length === 0, only('I-4').join('; '));
  return `exceptions: ${Object.keys(LOCK_EXCEPTIONS).join(', ')}`;
});
test('I-5 LIVE-GATE-NO-DDL: no new DDL against public.* in a live gate; the pinned list may only shrink', () => {
  assert(only('I-5').length === 0, only('I-5').join('; '));
  assert(!R.info.ddl['PAY1-B6-LIVE'], 'PAY1-B6-LIVE runs DDL again');
  return `${Object.keys(DDL_PINNED).length} pinned gate(s) (max ${DDL_MAX}), ${Object.values(DDL_PINNED).reduce((a, b) => a + b, 0)} DDL lines; PAY1-B6-LIVE none`;
});
test('I-6 dbtail waits for live-journeys and keeps !cancelled()', () => {
  assert(only('I-6').length === 0, only('I-6').join('; '));
  return 'needs live-journeys';
});
test('I-8 exams key updates (slug / id) only on the gate\'s own probe exam, in every shard (never the shared QA exam row)', () => {
  assert(only('I-8').length === 0, only('I-8').join('; '));
  return 'none outside a probe exam the gate inserts itself';
});
test('I-7 negative controls: each broken layout / fact FAILS', () => {
  const probe = (label, prefix, fn) => {
    let r;
    try { r = fn(); } finally { OVERRIDE = {}; }
    return r.p.some((x) => x.startsWith(prefix)) ? null : label;
  };
  const SEC_LAST = '"$Q PAY1-REVOKE-LIVE -- node scripts/live/test_pay1_revoke.cjs --quiet"';
  const EC = ' \\\n            "$Q EXAM-CATEGORIES-LIVE -- node scripts/live/test_exam_categories.cjs"\n';
  const DBFREE_LAST = '"$Q CONTENT-PURGE-169-LIVE --keep-log $RUNNER_TEMP/gate-logs -- node scripts/live/test_content_purge_169_live.cjs --post http://localhost:3100"\n';
  const NEEDS = '    needs: [live-queue, live-gates, live-journeys]\n';
  const B6 = 'scripts/live/test_pay1_b6.cjs';
  const ECF = 'scripts/live/test_exam_categories.cjs';
  const C3 = "update public.exams set slug = 'railway' where slug = 'cat-exam-rename-probe'";
  const cases = [
    ['C-3 renames the shared QA exam again (the 55P03 of runs 50102567258 / 50554881931)', 'I-8', () => { OVERRIDE[ECF] = mut(read(ECF), C3, "update public.exams set slug = 'railway' where slug = 'qa-syllabus-test'"); return analyse(WF); }],
    ['an exams key update by id (not a probe slug the gate inserted)', 'I-8', () => { OVERRIDE[ECF] = mut(read(ECF), C3, "update public.exams set slug = 'railway' where id = $1"); return analyse(WF); }],
    ['an exams key update in a parallel shard via supabase-js', 'I-8', () => { OVERRIDE[B6] = read(B6) + "\nawait admin.from('exams').update({ slug: 'x' }).eq('id', qa.id);\n"; return analyse(WF); }],
    ['an unlisted writer (PAY1-REVOKE-LIVE dropped from WRITERS)', 'I-2', () => { const w = { ...WRITERS }; delete w['PAY1-REVOKE-LIVE']; return analyse(WF, { ...FACTS, WRITERS: w }); }],
    ['a stale WRITERS entry (a gate that writes nothing)', 'I-2', () => analyse(WF, { ...FACTS, WRITERS: { ...WRITERS, 'ANON-SMOKE-LOCAL': { key: 'x', evidence: ['scripts/smoke/anonymous-smoke.cjs:1'] } } })],
    ['evidence that holds no write', 'I-2', () => analyse(WF, { ...FACTS, WRITERS: { ...WRITERS, QBKEY1: { ...WRITERS.QBKEY1, evidence: ['scripts/test_qb_key1.cjs:1'] } } })],
    ['a WRITERS cycle key that is not its CYCLE_YEARS year', 'I-3', () => analyse(WF, { ...FACTS, WRITERS: { ...WRITERS, 'FLAGS-LIVE': { ...WRITERS['FLAGS-LIVE'], key: 'cycle 2099 FLAGS-LIVE' } } })],
    ['two gates with one helper key (PAY1-B6 run again in security)', 'I-3', () => analyse(mut(WF, SEC_LAST, `${SEC_LAST} \\\n            "$Q PAY1-B6-COPY -- node scripts/live/test_pay1_b6.cjs"`))],
    ['a lock-object writer in a parallel shard (EXAM-CATEGORIES-LIVE in dbfree)', 'I-4', () => analyse(mut(mut(WF, EC, '\n'), DBFREE_LAST, `${DBFREE_LAST.trimEnd()} \\\n            "$Q EXAM-CATEGORIES-LIVE -- node scripts/live/test_exam_categories.cjs"\n`))],
    ['new DDL in a gate that had none (ALTER TABLE back in PAY1-B6-LIVE)', 'I-5', () => { OVERRIDE[B6] = read(B6) + "\nawait q(`alter table public.test_attempts disable trigger trg_test_attempts_access_tier`);\n"; return analyse(WF); }],
    ['new DDL in a pinned gate (RLS pin 10 → 9)', 'I-5', () => analyse(WF, { ...FACTS, DDL_PINNED: { ...DDL_PINNED, RLS: 9 } })],
    ['a pin for a gate outside the baseline (the list grows)', 'I-5', () => analyse(WF, { ...FACTS, DDL_PINNED: { ...DDL_PINNED, 'PAY1-B6-LIVE': 1 } })],
    ['the baseline grows past its maximum', 'I-5', () => analyse(WF, { ...FACTS, DDL_BASELINE: [...DDL_BASELINE, 'PAY1-B6-LIVE'] })],
    ['a stale pin (the DDL is gone, the pin stays)', 'I-5', () => analyse(WF, { ...FACTS, DDL_PINNED: { ...DDL_PINNED, 'CA-ROUTES': 1 }, DDL_BASELINE: [...DDL_BASELINE.slice(0, -1), 'CA-ROUTES'] })],
    ['dbtail no longer waits for journeys', 'I-6', () => analyse(mut(WF, NEEDS, '    needs: [live-queue, live-gates]\n'))],
    ['dbtail lost !cancelled()', 'I-6', () => analyse(mut(WF, `${NEEDS}    if: \${{ !cancelled() && `, `${NEEDS}    if: \${{ `))],
  ];
  const missed = cases.map(([l, pre, fn]) => probe(l, pre, fn)).filter(Boolean);
  assert(missed.length === 0, `not caught: ${missed.join('; ')}`);
  return `${cases.length}/${cases.length} caught`;
});

console.log(`LIVE-ISOLATION-1 — ${passed}/${passed + failed} passed`);
for (const l of out) console.log(l);
process.exit(failed ? 1 : 0);
