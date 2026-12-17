#!/usr/bin/env node
/**
 * CONTENT-PURGE-169-LIVE — migration 169 CONTENT-PURGE-FULL (owner decision #104 D1–D4 + #104 ADDENDUM 2026-12-11).
 *
 *   node scripts/live/test_content_purge_169_live.cjs --pre            before the apply: READ ONLY, nothing written
 *   node scripts/live/test_content_purge_169_live.cjs --post [<base>]  after the apply: the proof + the pages
 *
 * --pre (one READ ONLY transaction; the owner reviews this output before the apply):
 *   P-0 168 applied; 169 not in the ledger; no CONTENT_PURGE "169 …" audit row
 *   P-1 the live counts vs the pins IN THE MIGRATION FILE (single source: c_pins / c_audit_min are parsed from it),
 *       computed exactly as 169 computes them (QA split included): EXACT for purged / zero tables, templates, QA
 *       counts; >= for the protected tables (REVIEW CHANGE 2) — a difference means the pins must be re-reviewed
 *   P-2 exactly the 4 named question delete guards exist + are enabled, and they are the ONLY delete triggers on the
 *       purged tables (a new delete trigger would need its own review)
 *   P-3 RLS is on for all 21 touched tables
 *   P-4 catalog-driven: every table with an FK into a purged table is itself purged or pinned at 0 (a table added
 *       after the review would otherwise be cascaded / SET NULL silently)
 *   P-5 REVIEW FIX 1, catalog-driven (any schema, any ON DELETE rule): no row of a table 169 does not purge references
 *       a purged table (prints each such FK with its rule, rows and referencing rows)
 * --post:
 *   Q-1 169 APPLIED once in the ledger; exactly ONE CONTENT_PURGE "169 …" row; its before counts = the file's pins,
 *       its before counts match the pins (protected >= pin), its deleted counts = the pins of the purged tables, its
 *       protected after counts = its before counts
 *   Q-2 no REAL row left in any purged table that is OLDER than the purge (QA fixtures not counted). Q2-AFTER-IMPORT (owner,
 *       2026-12-17): real content may come back after the purge (the owner's import of 17 Dec); a row counts only when its
 *       own timestamp (AGE, below) is at or before 169's applied_at in schema_migration_ledger — read from the database,
 *       never a date in this file; no applied_at → FAIL. Newer real rows are printed (INFO), never hidden.
 *   Q-2a the per-table filters behind Q-2 count exactly what REAL_ROWS counts when nothing is cut off (same scope as 169)
 *   Q-3 the real templates: as many as pinned, all inactive
 *   Q-4 the 4 guards enabled ('O'); every trigger on the touched tables enabled; RLS on all 21
 *   Q-5 pages, no 5xx and no error boundary: anonymous /current-affairs, /exams/ssc-cgl, /mock-tests, a /learn page
 *       from the sitemap; signed in (CI only — LOCAL-SIGNIN-GUARD) as qa-student: /mock-tests (empty state), /mistakes,
 *       /memory-lock, /wallet (coin + streak history with MOCK_TEST source ids of deleted mocks), /settings/profile,
 *       /dashboard; as qa-admin: /admin/questions (empty state when no question exists at that moment)
 * Negative controls (--post, offline on fabricated inputs; each must make its check FAIL): NC-1 a purged table with a
 *   real row → Q-2 fails; NC-2 an audit row whose protected after ≠ before → Q-1 fails; NC-3 a page body with the error
 *   boundary → Q-5 fails; NC-4 a referencing table outside the reviewed lists → P-4 fails; NC-5 a certificate row on a
 *   purged attempt → P-5 fails; NC-6 a protected table below its pin / a zero table above it → P-1 fails, a protected
 *   table above its pin passes.
 *   Live (--post), ONE rolled-back transaction — the only write of this gate, never committed: NC-9 a fixture question
 *   (real exam + non-QA topic, no QA marker) dated one day BEFORE the purge → Q-2 FAILS; NC-10 the same fixture dated one
 *   day AFTER the purge → not counted (the cutoff is the boundary, not a blanket exemption).
 * SAFE-NET: counts, names and HTTP statuses only — never row data, ids of people, hosts or keys.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { pgClient, mask } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
// LIVE-LOCK-SWEEP: the one shared transaction helper (timeouts + rollback, ALWAYS rolled back); every check is READ ONLY
// except NC-9 / NC-10 (one fixture question in a rolled-back transaction — never committed)
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));

const MIGRATION = '20261211000169_content_purge_full.sql';
const SQL = fs.readFileSync(path.join(ROOT, 'supabase/migrations', MIGRATION), 'utf8').replace(/\r\n/g, '\n');
const PRE = process.argv.includes('--pre');
const POST = process.argv.includes('--post');
const BASE = (process.argv.slice(2).find((a) => /^https?:/.test(a)) || 'http://localhost:3100').replace(/\/$/, '');
const CI_SIGNIN = process.env.CI === 'true';

/** the migration's own constants (single source) */
const PINS = JSON.parse(SQL.match(/c_pins CONSTANT jsonb := '(\{[\s\S]*?\})'::jsonb;/)[1]);
const AUDIT_MIN = Number(SQL.match(/c_audit_min CONSTANT bigint := (\d+);/)[1]);
const list = (name) => [...SQL.match(new RegExp(`${name} CONSTANT text\\[\\] := ARRAY\\[([^\\]]+)\\]`))[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
const PURGED = list('c_purged');
const ZERO = list('c_zero');
const PROTECTED = list('c_protected');
const RLS_TABLES = list('c_rls_tables');
const GUARDS = [
  ['question_options', 'trg_qf_question_options_integrity'],
  ['question_answers', 'trg_qf_question_answers_integrity'],
  ['question_version_authoring', 'trg_qf_question_version_authoring_integrity'],
  ['question_versions', 'trg_qf_question_version_integrity'],
];
const ERROR_BOUNDARY = /Something went wrong|Application error: a (client|server)-side exception/i;

let ok = true;
let n = 0;
let skipped = 0;
const chk = (name, cond, info) => {
  n++;
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ' — ' + mask(String(info ?? '')).slice(0, 600)}`);
};
const skip = (name, why) => {
  skipped++;
  console.log(`SKIP ${name} — ${why}`);
};

/** the real / QA split, exactly as 169 draws it (169 deletes the real side only) */
const SPLIT = `
  with rq as (select q.id from public.questions q left join public.exams e on e.id = q.exam_id
                left join public.canonical_taxonomy_nodes n on n.id = q.canonical_topic_id
               where not (coalesce(n.is_qa_fixture, false) or coalesce(n.metadata->>'source', '') like 'QA_FIXTURE%' or coalesce(e.slug, '') like 'qa-%')),
       rv as (select v.id from public.question_versions v where v.question_id in (select id from rq)),
       rt as (select t.id from public.mock_templates t join public.exams e on e.id = t.exam_id
               where t.slug not like 'qa-fixture-run-%' and e.slug not like 'qa-%'),
       rm as (select m.id from public.mock_tests m left join public.mock_templates t on t.id = m.template_id left join public.exams e on e.id = t.exam_id
               where m.slug not like 'qa-fixture-run-%' and coalesce(t.slug, '') not like 'qa-fixture-run-%' and coalesce(e.slug, '') not like 'qa-%'),
       ra as (select a.id from public.test_attempts a where a.mock_test_id in (select id from rm)),
       rr as (select r.id from public.test_results r where r.attempt_id in (select id from ra) or r.mock_test_id in (select id from rm)),
       rmv as (select x.id from public.user_mistake_vault x where x.question_id in (select id from rq))`;
/** real rows per purged table (what 169 deletes, or what is left of it afterwards) */
const REAL_ROWS = `${SPLIT}
  select jsonb_build_object(
    'questions', (select count(*) from rq),
    'question_versions', (select count(*) from rv),
    'question_options', (select count(*) from public.question_options where question_version_id in (select id from rv)),
    'question_answers', (select count(*) from public.question_answers where question_version_id in (select id from rv)),
    'question_version_authoring', (select count(*) from public.question_version_authoring where version_id in (select id from rv)),
    'question_sources', (select count(*) from public.question_sources where question_id in (select id from rq)),
    'question_subtopic_suggestions', (select count(*) from public.question_subtopic_suggestions where question_id in (select id from rq)),
    'mock_tests', (select count(*) from rm),
    'mock_sections', (select count(*) from public.mock_sections where mock_test_id in (select id from rm)),
    'mock_questions', (select count(*) from public.mock_questions where mock_test_id in (select id from rm)),
    'test_attempts', (select count(*) from ra),
    'attempt_answers', (select count(*) from public.attempt_answers where attempt_id in (select id from ra)),
    'attempt_proctor_events', (select count(*) from public.attempt_proctor_events where attempt_id in (select id from ra)),
    'test_results', (select count(*) from rr),
    'section_results', (select count(*) from public.section_results where test_result_id in (select id from rr)),
    'user_mistake_vault', (select count(*) from rmv),
    'user_mistake_occurrences', (select count(*) from public.user_mistake_occurrences o where o.vault_id in (select id from rmv)
                                   or o.question_id in (select id from rq) or o.question_version_id in (select id from rv)),
    'user_question_bookmarks', (select count(*) from public.user_question_bookmarks b where b.question_id in (select id from rq) or b.question_version_id in (select id from rv)),
    'practice_answers', (select count(*) from public.practice_answers p where p.question_id in (select id from rq) or p.question_version_id in (select id from rv)),
    'question_errata_reports', (select count(*) from public.question_errata_reports r where r.question_id in (select id from rq) or r.question_version_id in (select id from rv)),
    'real_templates', (select count(*) from rt),
    'real_templates_active', (select count(*) from public.mock_templates where is_active and id in (select id from rt)),
    'qa_questions', (select count(*) from public.questions) - (select count(*) from rq),
    'qa_mocks', (select count(*) from public.mock_tests) - (select count(*) from rm),
    'qa_templates', (select count(*) from public.mock_templates) - (select count(*) from rt),
    'qa_attempts', (select count(*) from public.test_attempts) - (select count(*) from ra)) j`;

/**
 * Q2-AFTER-IMPORT (owner 2026-12-17): the timestamp each purged table is aged by. question_options has no timestamp: an
 * option is written with its version, so it is as old as its version (question_versions.created_at).
 */
const AGE = {
  questions: 'created_at', question_versions: 'created_at', question_options: null, question_answers: 'created_at',
  question_version_authoring: 'created_at', question_sources: 'created_at', question_subtopic_suggestions: 'created_at',
  mock_tests: 'created_at', mock_sections: 'created_at', mock_questions: 'created_at', test_attempts: 'created_at',
  attempt_answers: 'created_at', attempt_proctor_events: 'occurred_at', test_results: 'created_at', section_results: 'created_at',
  user_mistake_vault: 'created_at', user_mistake_occurrences: 'occurred_at', user_question_bookmarks: 'created_at',
  practice_answers: 'answered_at', question_errata_reports: 'created_at',
};
/** the same real-row membership as REAL_ROWS, per table, on the alias x (Q-2a proves the two agree) */
const viaQV = '(x.question_id in (select id from rq) or x.question_version_id in (select id from rv))';
const MEMBER = {
  questions: 'x.id in (select id from rq)', question_versions: 'x.id in (select id from rv)',
  question_options: 'x.question_version_id in (select id from rv)', question_answers: 'x.question_version_id in (select id from rv)',
  question_version_authoring: 'x.version_id in (select id from rv)', question_sources: 'x.question_id in (select id from rq)',
  question_subtopic_suggestions: 'x.question_id in (select id from rq)', mock_tests: 'x.id in (select id from rm)',
  mock_sections: 'x.mock_test_id in (select id from rm)', mock_questions: 'x.mock_test_id in (select id from rm)',
  test_attempts: 'x.id in (select id from ra)', attempt_answers: 'x.attempt_id in (select id from ra)',
  attempt_proctor_events: 'x.attempt_id in (select id from ra)', test_results: 'x.id in (select id from rr)',
  section_results: 'x.test_result_id in (select id from rr)', user_mistake_vault: 'x.id in (select id from rmv)',
  user_mistake_occurrences: '(x.vault_id in (select id from rmv) or x.question_id in (select id from rq) or x.question_version_id in (select id from rv))',
  user_question_bookmarks: viaQV, practice_answers: viaQV, question_errata_reports: viaQV,
};
const ageClause = (t) => (AGE[t] ? `x.${AGE[t]} <= $1::timestamptz`
  : 'exists (select 1 from public.question_versions v where v.id = x.question_version_id and v.created_at <= $1::timestamptz)');
/** real rows per purged table that are at or before $1 (169's applied_at; 'infinity' = every real row, for Q-2a) */
const REAL_ROWS_BY_AGE = `${SPLIT}
  select jsonb_build_object(${PURGED.map((t) => `'${t}', (select count(*) from public.${t} x where ${MEMBER[t]} and ${ageClause(t)})`).join(',\n    ')}) j`;
/** the maps cover exactly the 20 purged tables of the migration (fail closed on a table added to 169's list) */
const mapGaps = (purged = PURGED) => [...new Set([...purged, ...Object.keys(AGE), ...Object.keys(MEMBER)])]
  .filter((t) => !purged.includes(t) || !(t in AGE) || !(t in MEMBER));
/** the cutoff: 169's applied_at, exactly one APPLIED ledger row with a time; anything else → null (Q-2 FAILS) */
const cutoffOf = (rows) => (rows.length === 1 && rows[0].applied_at ? rows[0].applied_at : null);
const LEDGER_TIME = `select applied_at from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`;

// ---------------------------------------------------------------- pure checks (also used by the negative controls)
/** pin comparison (REVIEW CHANGE 2): protected tables >= pin, everything else exact; returns the keys that differ */
const pinDiff = (live) => Object.keys(PINS).filter((k) => (PROTECTED.includes(k) ? !(Number(live[k]) >= Number(PINS[k])) : Number(live[k]) !== Number(PINS[k])));
/** REVIEW FIX 1: FK columns outside the purge that hold references into a purged table */
const liveReferences = (refRows) => refRows.filter((r) => Number(r.refs) > 0);
const realLeft = (real) => PURGED.filter((t) => Number(real[t]) !== 0);
const auditConsistent = (row) => {
  const before = row?.old_value?.counts || {};
  const after = row?.new_value?.counts || {};
  const deleted = row?.new_value?.deleted || {};
  const bad = [];
  for (const k of pinDiff(before)) bad.push(`before.${k}`);
  for (const t of PURGED) if (Number(deleted[t]) !== Number(PINS[t])) bad.push(`deleted.${t}`);
  for (const t of PROTECTED) if (Number(after[t]) !== Number(before[t])) bad.push(`protected.${t}`);
  return bad;
};
const pageOk = (status, body) => status < 500 && !ERROR_BOUNDARY.test(body || '');
// Q5-FLAG (owner 2026-12-12): a flag-gated student page is judged by the SAME flag the page reads, taken from the env of
// the server the gate targets (with-server starts next start and the gate with the same process.env): flag on → 200 + no
// error boundary; flag off → 404 (the page's notFound()) + no error boundary; anything else FAILS.
const FLAG_PAGES = { '/memory-lock': 'MEMORY_LOCK_ENABLED', '/settings/profile': 'PROFILES_ENABLED' };
const flagOn = (route, env = process.env) => env[FLAG_PAGES[route]] === 'true';
const flagPageOk = (on, status, body) => status === (on ? 200 : 404) && !ERROR_BOUNDARY.test(body || '');
const unreviewedReferrers = (fkRows) => {
  const known = new Set([...PURGED, ...ZERO]);
  return [...new Set(fkRows.filter((f) => PURGED.includes(f.parent) && !known.has(f.child)).map((f) => f.child))];
};

async function fetchPage(route, cookies, { bodyOn404 = false } = {}) {
  const headers = cookies ? { cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') } : {};
  const r = await fetch(`${BASE}${route}`, { headers, redirect: 'manual' });
  // Q5-DIAG: the redirect target as a PATH only (never a host, query values or cookies)
  let to = '';
  try { to = r.headers.get('location') ? new URL(r.headers.get('location'), BASE).pathname : ''; } catch { to = '?'; }
  // Q5-FLAG: a flag-gated page's 404 body is read too (its "no error boundary" check needs it); other routes unchanged
  return { status: r.status, body: r.status < 300 || (bodyOn404 && r.status === 404) ? await r.text() : '', to };
}

// Q5-DIAG (owner 2026-12-11): SAFE failure detail for the Q-5 page checks — route, HTTP status, redirect path, which
// assertion failed, the matched error marker / the expected empty-state marker, and the QA-fixture marker NAMES seen in the
// page (to tell a race from a leak). Never cookies, tokens, e-mails or page HTML. It does NOT decide pass / fail: the
// checks keep their own expressions unchanged; this only explains a failure (printed by chk on FAIL only).
const QA_MARKERS = [['qa-fixture-run slug', /qa-fixture-run-/], ['QA_FIXTURE source', /QA_FIXTURE/], ['qa-syllabus-* exam slug', /qa-syllabus-[a-z]/],
  ['QA exam name', /QA Syllabus Test|QA Fixture/i], ['qa mock slug', /\b(mm-qa-mock|mock-safety-qa|qa-mock)-/]];
function pageDiag(route, x, { need200 = false, empty = null, want = null } = {}) {
  const why = [];
  if (x.status >= 500) why.push('5xx');
  const exp = want || (need200 ? 200 : null);
  if (exp && x.status !== exp) why.push(`status ${x.status} (${exp} expected)`);
  const eb = (x.body || '').match(ERROR_BOUNDARY);
  if (eb) why.push('error boundary');
  const emptyMissing = !!empty && x.status === 200 && !empty.test(x.body || '');
  if (emptyMissing) why.push('empty-state marker missing');
  return { r: route, s: x.status, ...(x.to ? { to: x.to } : {}), why, ...(eb ? { matched: eb[0] } : {}),
    ...(emptyMissing ? { expected: String(empty.source) } : {}), qa: QA_MARKERS.filter(([, rx]) => rx.test(x.body || '')).map(([n]) => n) };
}

async function pre(c) {
  const one = async (s, p) => (await c.query(s, p)).rows[0];
  await withLiveTransaction(c, async () => {
    const led = await one(`select
        exists (select 1 from public.schema_migration_ledger where filename = '20261210000168_taxonomy_merge_qa_fixture_guard.sql' and status = 'APPLIED') a168,
        exists (select 1 from public.schema_migration_ledger where filename = $1) a169,
        exists (select 1 from public.admin_audit_logs where action_type = 'CONTENT_PURGE' and reason like '169 %') ran`, [MIGRATION]);
    chk('P-0 168 applied; 169 not in the ledger; no CONTENT_PURGE "169" audit row', led.a168 && !led.a169 && !led.ran, JSON.stringify(led));

    const real = (await one(REAL_ROWS)).j;
    const live = {};
    for (const t of [...ZERO, ...PROTECTED]) live[t] = Number((await one(`select count(*) n from public.${t}`)).n);
    for (const t of PURGED) live[t] = Number((await one(`select count(*) n from public.${t}`)).n);
    live.mock_templates = Number((await one(`select count(*) n from public.mock_templates`)).n);
    live.mock_templates_active = Number((await one(`select count(*) n from public.mock_templates where is_active`)).n);
    for (const k of ['qa_questions', 'qa_mocks', 'qa_templates', 'qa_attempts']) live[k] = Number(real[k]);
    const diff = pinDiff(live);
    const audit = Number((await one(`select count(*) n from public.admin_audit_logs`)).n);
    const realEqTotal = PURGED.every((t) => Number(real[t]) === live[t]);
    chk(`P-1 live counts match the ${Object.keys(PINS).length} pins (protected >=) in ${MIGRATION} (QA split included); every row of a purged table is real; admin_audit_logs ${audit} >= ${AUDIT_MIN}`,
      diff.length === 0 && audit >= AUDIT_MIN && realEqTotal, `differs: ${diff.map((k) => `${k} live ${live[k]} pin ${PINS[k]}`).join(', ')}${realEqTotal ? '' : ' · a purged table holds a QA fixture row'}`);

    const trg = (await c.query(`select c.relname t, t.tgname g, t.tgenabled::text e from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where not t.tgisinternal and c.relnamespace = 'public'::regnamespace and c.relname = any($1) and (t.tgtype & 8) = 8`, [PURGED])).rows;
    const want = GUARDS.map(([t, g]) => `${t}.${g}`).sort();
    const have = trg.map((x) => `${x.t}.${x.g}`).sort();
    chk('P-2 the delete triggers on the purged tables are exactly the 4 named question guards, all enabled',
      JSON.stringify(want) === JSON.stringify(have) && trg.every((x) => x.e === 'O'), JSON.stringify(trg));

    const rls = (await c.query(`select relname, relrowsecurity r from pg_class where relnamespace = 'public'::regnamespace and relname = any($1)`, [RLS_TABLES])).rows;
    chk(`P-3 RLS on for all ${RLS_TABLES.length} touched tables`, rls.length === RLS_TABLES.length && rls.every((x) => x.r), JSON.stringify(rls.filter((x) => !x.r)));

    const fks = (await c.query(`select cl.relname child, pl.relname parent from pg_constraint con join pg_class cl on cl.oid = con.conrelid
        join pg_class pl on pl.oid = con.confrelid where con.contype = 'f' and cl.relnamespace = 'public'::regnamespace and pl.relnamespace = 'public'::regnamespace`)).rows;
    const extra = unreviewedReferrers(fks);
    chk('P-4 every table with an FK into a purged table is purged or pinned at 0 (catalog-driven)', extra.length === 0, `not reviewed: ${extra.join(', ')}`);

    // P-5 (REVIEW FIX 1): every FK into a purged table from a table 169 does not purge — any schema, any rule. P-1 has
    // shown every row of a purged table is real, so ANY non-NULL reference is a reference to a purged row.
    const ext = (await c.query(`select cn.nspname ns, cl.relname child, pl.relname parent, con.conname, cardinality(con.conkey) ncols,
        (select a.attname from pg_attribute a where a.attrelid = con.conrelid and a.attnum = con.conkey[1]) col,
        case con.confdeltype when 'c' then 'CASCADE' when 'n' then 'SET NULL' when 'd' then 'SET DEFAULT' when 'r' then 'RESTRICT' else 'NO ACTION' end rule
      from pg_constraint con join pg_class cl on cl.oid = con.conrelid join pg_namespace cn on cn.oid = cl.relnamespace
      join pg_class pl on pl.oid = con.confrelid
      where con.contype = 'f' and pl.relnamespace = 'public'::regnamespace and pl.relname = any($1)
        and not (cn.nspname = 'public' and cl.relname = any($1)) order by 1, 2, 4`, [PURGED])).rows;
    const refRows = [];
    for (const f of ext) {
      const r = await one(`select count(*) n, count(*) filter (where "${f.col}" is not null) refs from "${f.ns}"."${f.child}"`);
      refRows.push({ ...f, n: Number(r.n), refs: Number(r.refs) });
      console.log(`     ${f.ns}.${f.child}.${f.col} → ${f.parent} [${f.rule}] rows ${r.n}, referencing ${r.refs}`);
    }
    const bad = liveReferences(refRows);
    chk(`P-5 no row outside the purge references a purged table (${ext.length} FK column(s), any schema; multi-column: ${ext.filter((f) => f.ncols !== 1).length})`,
      bad.length === 0 && ext.every((f) => f.ncols === 1), bad.map((r) => `${r.ns}.${r.child}.${r.col} ${r.refs}`).join(', '));
  }, { readOnly: true });
}

async function post(c) {
  const one = async (s, p) => (await c.query(s, p)).rows[0];
  let totalQuestions = -1;
  let cutoff = null;
  await withLiveTransaction(c, async () => {
    const led = await one(`select count(*) filter (where status = 'APPLIED')::int a, count(*)::int n from public.schema_migration_ledger where filename = $1`, [MIGRATION]);
    const rows = (await c.query(`select old_value, new_value from public.admin_audit_logs where action_type = 'CONTENT_PURGE' and reason like '169 %'`)).rows;
    const bad = rows.length === 1 ? auditConsistent(rows[0]) : ['rows'];
    chk('Q-1 169 APPLIED once; ONE CONTENT_PURGE "169" row: before = the pins, deleted = the pinned purge counts, protected after = before',
      led.a === 1 && led.n === 1 && rows.length === 1 && bad.length === 0, `ledger ${JSON.stringify(led)} · audit rows ${rows.length} · ${bad.join(', ')}`);

    const real = (await one(REAL_ROWS)).j;
    totalQuestions = Number(real.questions) + Number(real.qa_questions);
    // Q2-AFTER-IMPORT: the cutoff from the database, the age columns from the catalog (both fail closed)
    cutoff = cutoffOf((await c.query(LEDGER_TIME, [MIGRATION])).rows);
    const cols = (await c.query(`select table_name t, column_name c from information_schema.columns
        where table_schema = 'public' and table_name = any($1) and data_type like 'timestamp%'`, [PURGED])).rows;
    const noCol = PURGED.filter((t) => !cols.some((x) => x.t === (AGE[t] ? t : 'question_versions') && x.c === (AGE[t] || 'created_at')));
    const gaps = mapGaps();
    const all = (await one(REAL_ROWS_BY_AGE, ['infinity'])).j;
    const differs = PURGED.filter((t) => Number(all[t]) !== Number(real[t]));
    chk('Q-2a the per-table filters of Q-2 count exactly what REAL_ROWS counts (same real / QA split as 169; every purged table aged)',
      gaps.length === 0 && noCol.length === 0 && differs.length === 0, JSON.stringify({ gaps, noCol, differs: differs.map((t) => `${t} ${all[t]} ≠ ${real[t]}`) }));
    const old = cutoff ? (await one(REAL_ROWS_BY_AGE, [cutoff])).j : null;
    const left = old ? realLeft(old) : ['(no applied_at for 169)'];
    const newer = PURGED.filter((t) => Number(real[t]) - Number(old ? old[t] : 0) > 0).map((t) => `${t} ${Number(real[t]) - Number(old[t])}`);
    if (old && newer.length) console.log(`INFO Q-2 real rows created after the purge (not counted): ${newer.join(', ')}`);
    chk('Q-2 no real row older than the purge in any of the 20 purged tables (cutoff = 169 applied_at from the ledger; QA fixtures not counted)',
      !!old && left.length === 0, old ? left.map((t) => `${t} ${old[t]}`).join(', ') : 'no single APPLIED ledger row with applied_at for 169');
    chk(`Q-3 the real templates: ${PINS.mock_templates} (pinned), none active`,
      Number(real.real_templates) === Number(PINS.mock_templates) && Number(real.real_templates_active) === 0, `${real.real_templates} / active ${real.real_templates_active}`);

    const g = (await c.query(`select c.relname t, t.tgname g, t.tgenabled::text e from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where c.relnamespace = 'public'::regnamespace and c.relname = any($1)`, [RLS_TABLES])).rows;
    const guardsOn = GUARDS.every(([t, n2]) => g.some((x) => x.t === t && x.g === n2 && x.e === 'O'));
    const rls = (await c.query(`select relname, relrowsecurity r from pg_class where relnamespace = 'public'::regnamespace and relname = any($1)`, [RLS_TABLES])).rows;
    chk('Q-4 the 4 guards enabled; every trigger on the touched tables enabled; RLS on for all touched tables',
      guardsOn && g.every((x) => x.e === 'O') && rls.length === RLS_TABLES.length && rls.every((x) => x.r),
      JSON.stringify({ off: g.filter((x) => x.e !== 'O').map((x) => `${x.t}.${x.g}`), rlsOff: rls.filter((x) => !x.r).map((x) => x.relname) }));
  }, { readOnly: true });

  // ---------- NC-9 / NC-10 (Q2-AFTER-IMPORT): a fixture question in ONE rolled-back transaction (never committed)
  await liveAgeControls(c, cutoff);

  // ---------- Q-5 pages
  const anon = ['/current-affairs', '/exams/ssc-cgl', '/mock-tests'];
  try {
    const sm = await fetchPage('/sitemap.xml');
    const learn = (sm.body.match(/<loc>[^<]*?(\/learn\/[^<]+)<\/loc>/) || [])[1];
    if (learn) anon.push(learn.replace(/&amp;/g, '&'));
  } catch {
    /* the sitemap is optional for this check */
  }
  const anonRes = [];
  for (const r of anon) {
    try {
      const x = await fetchPage(r);
      anonRes.push({ ...pageDiag(r, x), ok: pageOk(x.status, x.body) });
    } catch (e) {
      anonRes.push({ r, s: `ERR ${e.code || e.message}`, ok: false });
    }
  }
  const hasLearn = anon.some((r) => r.startsWith('/learn/'));
  chk(`Q-5a anonymous pages: no 5xx, no error boundary (${anon.length}, incl. a /learn page from the sitemap)`, anonRes.every((x) => x.ok) && hasLearn,
    JSON.stringify({ failing: anonRes.filter((x) => !x.ok), ...(hasLearn ? {} : { why: 'no /learn page in the sitemap' }), qaSeen: anonRes.filter((x) => x.qa.length).map((x) => ({ r: x.r, qa: x.qa })) }));

  if (!CI_SIGNIN) {
    skip('Q-5b signed-in student pages', 'LOCAL-SIGNIN-GUARD: QA sign-in only in CI (CI=true)');
    skip('Q-5c admin questions list', 'LOCAL-SIGNIN-GUARD: QA sign-in only in CI (CI=true)');
    return;
  }
  const qa = require('./qa-session.cjs');
  const student = await qa.qaCookies('qa-student@courage-library.test', BASE);
  const sres = [];
  for (const [r, empty] of [['/mock-tests', /No daily mocks scheduled today|No other mock tests yet/], ['/mistakes', null], ['/memory-lock', null], ['/wallet', null],
    ['/settings/profile', null], ['/dashboard', null]]) {
    if (FLAG_PAGES[r]) {
      const on = flagOn(r);
      const x = await fetchPage(r, student, { bodyOn404: true });
      sres.push({ ...pageDiag(r, x, { want: on ? 200 : 404 }), flag: `${FLAG_PAGES[r]}=${on ? 'on' : 'off'}`, ok: flagPageOk(on, x.status, x.body) });
      continue;
    }
    const x = await fetchPage(r, student);
    sres.push({ ...pageDiag(r, x, { need200: true, empty }), ok: x.status === 200 && pageOk(x.status, x.body) && (!empty || empty.test(x.body)) });
  }
  chk('Q-5b qa-student: /mock-tests (empty state), /mistakes, /wallet (coin + streak history of deleted mocks), /dashboard → 200; /memory-lock, /settings/profile → 200 if their flag is on, 404 if off; no error boundary',
    sres.every((x) => x.ok), JSON.stringify({ failing: sres.filter((x) => !x.ok), qaSeen: sres.filter((x) => x.qa.length).map((x) => ({ r: x.r, qa: x.qa })) }));
  const admin = await qa.qaCookies('qa-admin@courage-library.test', BASE);
  const a = await fetchPage('/admin/questions', admin);
  const wantEmpty = totalQuestions === 0; // QA fixture questions of a parallel CI run would fill the list
  chk('Q-5c qa-admin /admin/questions → 200, no error boundary; "No questions found" when no question exists',
    a.status === 200 && pageOk(a.status, a.body) && (!wantEmpty || /No questions found|No questions match your filters/.test(a.body)),
    `status ${a.status}`);
}

/** NC-9 / NC-10: the real Q-2 query on a fixture question dated before / after the purge, inside a rolled-back transaction */
async function liveAgeControls(c, cutoff) {
  if (!cutoff) {
    chk('NC-9 a fixture question older than the purge → Q-2 FAILS', false, 'no cutoff (Q-2 already failed)');
    chk('NC-10 a fixture question newer than the purge → not counted', false, 'no cutoff (Q-2 already failed)');
    return;
  }
  await withLiveTransaction(c, async () => {
    const one = async (s, p) => (await c.query(s, p)).rows[0];
    const exam = await one(`select id from public.exams where slug not like 'qa-%' order by slug limit 1`);
    const topic = await one(`select id from public.canonical_taxonomy_nodes n
        where not coalesce(n.is_qa_fixture, false) and coalesce(n.metadata->>'source', '') not like 'QA_FIXTURE%' order by id limit 1`);
    if (!exam || !topic) throw new Error('SETUP: no real exam / non-QA topic for the NC-9 fixture');
    const count = async () => Number((await one(REAL_ROWS_BY_AGE, [cutoff])).j.questions);
    const base = await count();
    await c.query('savepoint nc9');
    await c.query(`insert into public.questions (canonical_topic_id, exam_id, created_at, updated_at) values ($1, $2, $3::timestamptz - interval '1 day', $3::timestamptz - interval '1 day')`, [topic.id, exam.id, cutoff]);
    const withOld = (await one(REAL_ROWS_BY_AGE, [cutoff])).j;
    chk('NC-9 a fixture question older than the purge → Q-2 FAILS (rolled back)', Number(withOld.questions) === base + 1 && realLeft(withOld).includes('questions'),
      `questions ${base} → ${withOld.questions}`);
    await c.query('rollback to savepoint nc9');
    await c.query(`insert into public.questions (canonical_topic_id, exam_id, created_at, updated_at) values ($1, $2, $3::timestamptz + interval '1 day', $3::timestamptz + interval '1 day')`, [topic.id, exam.id, cutoff]);
    const withNew = await count();
    chk('NC-10 the same fixture newer than the purge → not counted by Q-2 (rolled back)', withNew === base, `questions ${base} → ${withNew}`);
  });
}

function negativeControls() {
  const real = Object.fromEntries(PURGED.map((t) => [t, 0]));
  chk('NC-1 a purged table with one real row → Q-2 FAILS; a purged table missing from the age maps → Q-2a FAILS; no applied_at → no cutoff',
    realLeft({ ...real, practice_answers: 1 }).length === 1 && mapGaps([...PURGED, 'new_purged_table']).includes('new_purged_table')
      && cutoffOf([]) === null && cutoffOf([{ applied_at: null }]) === null && cutoffOf([{ applied_at: 'x' }, { applied_at: 'y' }]) === null && cutoffOf([{ applied_at: 'x' }]) === 'x');
  const before = { ...PINS };
  const after = { ...PINS, coin_ledger: Number(PINS.coin_ledger) - 1 };
  const deleted = Object.fromEntries(PURGED.map((t) => [t, PINS[t]]));
  chk('NC-2 an audit row whose protected after ≠ before → Q-1 FAILS',
    auditConsistent({ old_value: { counts: before }, new_value: { counts: after, deleted } }).includes('protected.coin_ledger'));
  chk('NC-3 a page body with the error boundary → Q-5 FAILS', !pageOk(200, '<h1>Something went wrong</h1>'));
  // Q5-DIAG: the detail names the failed assertion + marker, and carries no page HTML / cookie
  const d1 = pageDiag('/mock-tests', { status: 200, body: '<div>secret-html <h1>Something went wrong</h1> qa-fixture-run-x</div>' }, { need200: true, empty: /No other mock tests yet/ });
  const d2 = pageDiag('/wallet', { status: 307, body: '', to: '/auth/login' }, { need200: true });
  const j = JSON.stringify([d1, d2]);
  chk('NC-7 Q5-DIAG: an error-boundary page → "error boundary" + the matched marker + "empty-state marker missing" + the QA marker name; a redirect → status + path; no HTML in the detail',
    d1.why.includes('error boundary') && d1.matched === 'Something went wrong' && d1.why.includes('empty-state marker missing') && d1.qa.includes('qa-fixture-run slug')
      && d2.why.includes('status 307 (200 expected)') && d2.to === '/auth/login' && !/secret-html|<div|<h1/.test(j));
  // Q5-FLAG negative controls
  const eb = '<h1>Something went wrong</h1>';
  chk('NC-8 Q5-FLAG: flag on + 404 → FAIL; flag off + 200 → FAIL; 500 either way → FAIL; an error boundary either way → FAIL; on + 200 / off + 404 pass; the flag is read from the env',
    !flagPageOk(true, 404, '') && !flagPageOk(false, 200, '<p>ok</p>') && !flagPageOk(true, 500, '') && !flagPageOk(false, 500, '')
      && !flagPageOk(true, 200, eb) && !flagPageOk(false, 404, eb) && flagPageOk(true, 200, '<p>ok</p>') && flagPageOk(false, 404, '<p>404</p>')
      && flagOn('/memory-lock', { MEMORY_LOCK_ENABLED: 'true' }) && !flagOn('/memory-lock', {}) && flagOn('/settings/profile', { PROFILES_ENABLED: 'true' })
      && !flagOn('/settings/profile', { PROFILES_ENABLED: '1' })
      && pageDiag('/memory-lock', { status: 404, body: '' }, { want: 200 }).why.includes('status 404 (200 expected)'));
  chk('NC-4 a referencing table outside the reviewed lists → P-4 FAILS', unreviewedReferrers([{ child: 'new_question_table', parent: 'questions' }]).length === 1);
  chk('NC-5 a live_test_certificates row on a purged attempt → P-5 FAILS',
    liveReferences([{ ns: 'public', child: 'live_test_certificates', col: 'attempt_id', refs: 1 }]).length === 1);
  const at = (k, d) => ({ ...PINS, [k]: Number(PINS[k]) + d });
  chk('NC-6 protected below its pin / zero table above its pin → P-1 FAILS; protected above its pin passes',
    pinDiff(at('user_profiles', -1)).includes('user_profiles') && pinDiff(at('study_plan_items', 1)).includes('study_plan_items')
      && pinDiff(at('questions', 1)).includes('questions') && pinDiff(at('user_profiles', 3)).length === 0);
}

(async () => {
  if (PRE === POST) {
    console.log('usage: --pre (before the apply, read only) | --post [<base url>] (after the apply)');
    process.exit(2);
  }
  const c = pgClient();
  await c.connect();
  try {
    if (PRE) await pre(c);
    else {
      await post(c);
      negativeControls();
    }
  } catch (e) {
    chk('CONTENT-PURGE-169-LIVE ran', false, `${e.code || ''} ${e.message}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`\nCONTENT-PURGE-169-LIVE: ${ok ? `${n}/${n} passed` : 'FAILURES'}${skipped ? ` (${skipped} skipped)` : ''} (${PRE ? '--pre' : '--post'})`);
  process.exit(ok ? 0 : 1);
})();
