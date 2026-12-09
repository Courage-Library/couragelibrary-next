#!/usr/bin/env node
/**
 * PATTERN-INTAKE-1 P1 (migration 157, owner GO 2026-12-05) — DB gate PATTERN-INTAKE-P1-LIVE. Every block runs in a
 * transaction that is ALWAYS rolled back (withLiveTransaction); nothing is written. QA fixtures only: the QA exam
 * qa-syllabus-test, a QA cycle and QA SUBJECT nodes built in the transaction ("P1 Smoke …", metadata.source = QA_FIXTURE).
 * Never touches another exam's patterns (SSC GD included): P-0 proves every pattern / section / selection row is unchanged.
 *   --local=<port>  a throwaway LOCAL PostgreSQL (docs/database/LOCAL_PG_TEST.md); refuses any host but 127.0.0.1
 *   (default)       the project database — ONLY with the owner present
 *   --pre           157 is not applied yet: each block first runs the migration (the dry run)
 *   --variant=<f>   (--local --pre only) run a broken copy of the migration instead — the negative controls
 *   P-0 every exam_patterns / pattern_sections / exam_selection_stages / prompt_templates row: the same hash before AND
 *       after the run; no PATTERN_INTAKE_CREATE audit row left behind
 *   P-1 schema: pattern_sections.choice_group + its format CHECK; the template CHECK has PATTERN; the create function
 *       INVOKER, search_path "", EXECUTE service_role only (not anon / authenticated / PUBLIC)
 *   P-2 template: the code v1 (PATTERN_TEMPLATE_V1) has 0 problems in SQL; fn_prompt_template_problems = templateProblems
 *       on the PATTERN vectors (same messages); save_draft accepts PATTERN as service_role (a DRAFT, never active); every
 *       stored template still passes
 *   P-3 create (TS-checked payload, the SQL checks again): 2 stages → 2 patterns INACTIVE with the totals, the negative
 *       marking, the source in the description; sections in paste order with their master subject ids and choice_group;
 *       the selection process as a DRAFT; one audit row PATTERN_INTAKE_CREATE (active: false); anon sees no pattern
 *   P-4 refusals: anon / authenticated (42501); an existing tier (23505); a second draft selection process; a cycle of
 *       another exam; a non-SUBJECT / inactive / unknown subject; the column CHECK (23514)
 *   P-5 atomicity: a bad second stage, or a bad selection stage after good stages → nothing written
 *   P-6 TS ↔ SQL agreement: on the same answers, checkPatternPaste and the function accept / refuse alike
 *   P-7 rollback 157 (in the transaction): refused while a choice group exists, refused while a PATTERN template row
 *       exists (the gate's own QA rows) — nothing cleared (LIVE-WRITE-SCOPE, owner 2026-12-09)
 *   P-7L LOCAL ONLY: the same refusals, then every choice group and PATTERN template cleared (assertLocalThrowaway first):
 *       the 2 re-created functions hash back to the pre-157 definitions and the function + column are gone
 * Run: node scripts/live/test_pattern_intake_p1.cjs --local=54329 [--pre]   |   node scripts/live/test_pattern_intake_p1.cjs [--pre]
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');
const ROOT = path.resolve(__dirname, '..', '..');
const { Client } = require('pg');
const { pgClient } = require(path.join(ROOT, 'scripts/db/safe-net.cjs'));
const { withLiveTransaction } = require(path.join(ROOT, 'scripts/db/live-safety.cjs'));
const { assertLocalThrowaway } = require(path.join(ROOT, 'scripts/live/_local-throwaway.cjs'));
const { runFirst, body } = require(path.join(ROOT, 'scripts/db/rollback-chain.cjs'));

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } });
  module._compile(out.outputText, filename);
};
const { checkPatternPaste, findSubject } = require(path.join(ROOT, 'lib/patterns/pattern-intake-contract.ts'));
const { PATTERN_TEMPLATE_V1 } = require(path.join(ROOT, 'lib/prompts/pattern-prompt.ts'));
const { templateProblems } = require(path.join(ROOT, 'lib/prompts/template.ts'));

const PRE = process.argv.includes('--pre');
const LOCAL = (process.argv.find((a) => a.startsWith('--local=')) || '').slice('--local='.length);
const VARIANT = (process.argv.find((a) => a.startsWith('--variant=')) || '').slice('--variant='.length);
if (VARIANT && !(LOCAL && PRE)) throw new Error('--variant needs --local and --pre');
const FILE = '20261205000157_pattern_intake_p1.sql';
const SQL = fs.readFileSync(VARIANT || path.join(ROOT, 'supabase/migrations', FILE), 'utf8');
const RB_FIRST = runFirst(157);
const RB = body('157_rollback.sql');
const ACTOR = 'pattern-intake-p1@courage-library.test';
const QA_EXAM = 'qa-syllabus-test';
const FN = 'public.fn_exam_pattern_intake_create(uuid,uuid,jsonb,uuid,text)';
/** md5(pg_get_functiondef) of the definitions 157 was written against (= what the rollback restores) */
const PRE_MD5 = { problems: '58844c52e9e00f0a00007b77bbc1f173', save_draft: '61e8a3468008170efd72a238ecdbbb33' };
const SIGS = { problems: 'public.fn_prompt_template_problems(text,text)', save_draft: 'public.fn_prompt_template_save_draft(text,text,text,uuid,text)' };
const SUBJECT_NAMES = ['P1 Smoke Reasoning', 'P1 Smoke Awareness', 'P1 Smoke Mathematics', 'P1 Smoke English', 'P1 Smoke Hindi'];

let ok = true;
const chk = (n, cond, info) => {
  if (!cond) ok = false;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${n}${cond ? '' : ' — ' + String(info ?? '').slice(0, 900)}`);
};

function client() {
  if (!LOCAL) return pgClient();
  if (!/^\d{4,5}$/.test(LOCAL)) throw new Error('--local=<port>');
  const c = new Client({ host: '127.0.0.1', port: Number(LOCAL), user: 'postgres', database: 'postgres' });
  c.on('error', () => {});
  return c;
}

const sec = (subject, extra = {}) => ({ subject, questions: 20, marks_per_question: 2, negative_mark: 0.5, ...extra });
/** a correct answer for the QA exam / cycle: Tier 1 with a "choose one" language pair, Tier 2 without negative marking */
const answer = (year, over = (g) => g) => over({
  contract: 'pattern-intake',
  contract_version: 1,
  exam: QA_EXAM,
  cycle_year: year,
  source: { notification: 'P1 smoke notice (QA fixture)', date: '2026-01-15', url: 'https://example.test/notice' },
  stages: [
    {
      tier: 'P1 Tier 1',
      questions: 80,
      marks: 160,
      duration_minutes: 60,
      negative_marking: { type: 'fixed', value: 0.5 },
      sections: [sec(SUBJECT_NAMES[0]), sec(SUBJECT_NAMES[1]), sec(SUBJECT_NAMES[2], { uncertain: true, uncertain_reason: 'QA' }), sec(SUBJECT_NAMES[3], { choice_group: 'language' }), sec(SUBJECT_NAMES[4], { choice_group: 'language' })],
    },
    {
      tier: 'P1 Tier 2',
      name: 'P1 Tier 2 paper',
      questions: 30,
      marks: 90,
      duration_minutes: 45,
      negative_marking: { type: 'none', value: 0 },
      sections: [
        { subject: SUBJECT_NAMES[2], questions: 10, marks_per_question: 3, negative_mark: 0, duration_minutes: 15 },
        { subject: SUBJECT_NAMES[0], questions: 20, marks_per_question: 3, negative_mark: 0, duration_minutes: 30 },
      ],
    },
  ],
  selection_process: [
    { stage: 'PET', name: 'Physical Efficiency Test', nature: 'QUALIFYING', details: { male: '5 km in 24 minutes' } },
    { stage: 'MEDICAL', name: 'Medical examination', nature: 'QUALIFYING' },
  ],
});
const edit = (fn) => (g) => (fn(g), g);
/** the payload the function takes, WITHOUT the TS checks (subject names → ids, unknown → a random id) — for P-6 */
const rawPayload = (inp, subs) => ({
  source: inp.source,
  stages: inp.stages.map(({ sections, ...st }) => ({
    ...st,
    sections: sections.map(({ subject, uncertain, uncertain_reason, ...x }) => ({ subject_id: (findSubject(subs, subject) || { id: crypto.randomUUID() }).id, name: x.name ?? subject, ...x })),
  })),
  ...(inp.selection_process ? { selection_process: inp.selection_process } : {}),
});

(async () => {
  const c = client();
  await c.connect();
  const q = async (s, p) => (await c.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  const run = async (s, p, role = null, claims = null) => {
    await c.query('SAVEPOINT t');
    try {
      if (role) await c.query(`SET LOCAL ROLE ${role}`);
      if (claims) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      const rows = (await c.query(s, p)).rows;
      if (role) await c.query('RESET ROLE');
      await c.query('RELEASE SAVEPOINT t');
      return { ok: true, rows };
    } catch (e) {
      await c.query('ROLLBACK TO SAVEPOINT t');
      return { ok: false, code: e.code || 'ERR', msg: String(e.message || 'ERR') };
    }
  };
  const svc = (s, p) => run(s, p, 'service_role', { role: 'service_role' });
  const block = (fn) => withLiveTransaction(c, async () => {
    if (PRE) await c.query(SQL);
    await fn();
  });
  const err = (r, code, re) => !r.ok && r.code === code && (!re || re.test(r.msg));
  const show = (r) => (r.ok ? `ok ${JSON.stringify(r.rows[0]?.r ?? '').slice(0, 200)}` : `${r.code} ${r.msg.slice(0, 200)}`);
  const fnMd5 = async () => {
    const r = {};
    for (const [k, sig] of Object.entries(SIGS)) r[k] = (await one(`select md5(pg_get_functiondef($1::regprocedure)) m`, [sig])).m;
    return r;
  };
  const snapshot = () => one(`select
      (select count(*)::int from public.exam_patterns) patterns,
      (select md5(coalesce(string_agg(to_jsonb(p)::text, ',' order by p.id), '')) from public.exam_patterns p) patterns_h,
      (select count(*)::int from public.pattern_sections) sections,
      (select md5(coalesce(string_agg((to_jsonb(s) - 'choice_group')::text, ',' order by s.id), '')) from public.pattern_sections s) sections_h,
      (select count(*)::int from public.exam_selection_stages) stages,
      (select md5(coalesce(string_agg(to_jsonb(x)::text, ',' order by x.id), '')) from public.exam_selection_stages x) stages_h,
      (select md5(coalesce(string_agg(to_jsonb(t)::text, ',' order by t.id), '')) from public.prompt_templates t) templates_h,
      (select count(*)::int from public.admin_audit_logs where action_type = 'PATTERN_INTAKE_CREATE') audit`);

  // ------------------------------------------------------------------ fixtures (inside the block's transaction)
  const fixtures = async () => {
    const qa = await one(`select id from public.exams where slug = $1`, [QA_EXAM]);
    if (!qa) throw new Error(`the QA exam ${QA_EXAM} is missing`);
    const { y } = await one(`select greatest(coalesce(max(cycle_year), 2090), 2090) + 1 y from public.exam_cycles where exam_id = $1`, [qa.id]);
    const cyc = (await one(`insert into public.exam_cycles (exam_id, cycle_year, status) values ($1, $2, 'upcoming') returning id`, [qa.id, y])).id;
    const subs = [];
    for (const [i, name] of SUBJECT_NAMES.entries()) {
      const id = (await one(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, display_order, metadata)
          values (null, 'SUBJECT', $1, $2, $3, '{"source":"QA_FIXTURE"}'::jsonb) returning id`, [name, 'p1-smoke-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), 900 + i])).id;
      subs.push({ id, name, aliases: [] });
    }
    const topic = (await one(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, display_order, metadata)
        values ($1, 'TOPIC', 'P1 Smoke Topic', 'p1-smoke-topic', 0, '{"source":"QA_FIXTURE"}'::jsonb) returning id`, [subs[0].id])).id;
    return { qa: qa.id, year: y, cyc, subs, topic };
  };
  const ctxOf = (f, existingTiers = []) => ({ examSlug: QA_EXAM, cycleYear: f.year, subjects: f.subs, existingTiers });
  const create = (f, payload, { exam = f.qa, cycle = f.cyc, role = 'service_role' } = {}) =>
    run(`select public.fn_exam_pattern_intake_create($1, $2, $3::jsonb, null, $4) r`, [exam, cycle, JSON.stringify(payload), ACTOR], role, { role });
  const patternsOf = (cyc) => q(`select id, tier_name, name, is_active, total_questions, total_marks::float8 total_marks, duration_minutes, negative_marking_type,
      negative_mark_value::float8 negative_mark_value, description from public.exam_patterns where exam_cycle_id = $1 order by tier_name`, [cyc]);

  try {
    if (!PRE) {
      const [l] = await q(`select count(*)::int n from public.schema_migration_ledger where filename = $1 and status = 'APPLIED'`, [FILE]);
      if (l.n !== 1) throw new Error(`${FILE} is not APPLIED — run with --pre`);
    }
    const before = await snapshot();
    console.log(`INFO P-0 before: ${before.patterns} patterns, ${before.sections} sections, ${before.stages} selection stages, ${before.audit} PATTERN_INTAKE_CREATE audit rows`);

    // ------------------------------------------------------------------ P-1 schema
    await block(async () => {
      const col = await one(`select data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'pattern_sections' and column_name = 'choice_group'`);
      const con = await one(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'chk_pattern_sections_choice_group'`);
      const tc = await one(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'prompt_templates_template_type_check'`);
      const f = await one(`select p.prosecdef, p.proconfig, has_function_privilege('service_role', p.oid, 'EXECUTE') s, has_function_privilege('authenticated', p.oid, 'EXECUTE') a,
          has_function_privilege('anon', p.oid, 'EXECUTE') n, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) pub
          from pg_proc p where p.oid = $1::regprocedure`, [FN]);
      chk('P-1 schema: choice_group text NULL + format CHECK; template CHECK has PATTERN; create function INVOKER, search_path "", EXECUTE service_role only',
        col && col.data_type === 'text' && col.is_nullable === 'YES' && con && /\^\[a-z\]\[a-z0-9_\]\{0,39\}\$/.test(con.d) && /'PATTERN'/.test(tc.d)
          && f && !f.prosecdef && (f.proconfig || []).some((x) => /^search_path=("")?$/.test(x)) && f.s && !f.a && !f.n && !f.pub,
        JSON.stringify({ col, con, tc, f }));
    });

    // ------------------------------------------------------------------ P-2 template
    await block(async () => {
      const vectors = [
        PATTERN_TEMPLATE_V1,
        PATTERN_TEMPLATE_V1.replace('{{SUBJECTS}}', ''),
        PATTERN_TEMPLATE_V1 + ' {{NODE_NAME}}',
        PATTERN_TEMPLATE_V1.replace('{{/EXISTING_TIERS}}', ''),
        '{{EXAM_NAME}} {{EXAM_SLUG}} {{CYCLE}} {{SUBJECTS}}',
        '{{EXAM_NAME}} {{CYCLE}}',
        '',
      ];
      const bad = [];
      for (const b of vectors) {
        const r = await svc(`select public.fn_prompt_template_problems('PATTERN', $1) p`, [b]);
        const sqlP = r.ok ? r.rows[0].p : [`ERR ${r.code}`];
        const tsP = templateProblems('PATTERN', b);
        if (JSON.stringify(sqlP) !== JSON.stringify(tsP)) bad.push(`${JSON.stringify(b.slice(0, 40))}: sql ${JSON.stringify(sqlP)} ts ${JSON.stringify(tsP)}`);
      }
      const saved = await svc(`select public.fn_prompt_template_save_draft('PATTERN', $1, 'P1 smoke', null, $2) r`, [PATTERN_TEMPLATE_V1, ACTOR]);
      const row = saved.ok ? await one(`select status, version from public.prompt_templates where template_type = 'PATTERN'`) : null;
      const asUser = await run(`select public.fn_prompt_template_save_draft('PATTERN', $1, 'P1 smoke', null, $2) r`, [PATTERN_TEMPLATE_V1, ACTOR], 'authenticated', { role: 'authenticated' });
      const [stored] = await q(`select count(*) filter (where cardinality(public.fn_prompt_template_problems(template_type, body)) > 0)::int bad, count(*)::int n from public.prompt_templates`);
      chk(`P-2 template: code v1 0 problems; SQL = TS on ${vectors.length} PATTERN bodies (same messages); save_draft PATTERN → a DRAFT (service_role), refused for authenticated; all ${stored.n} stored templates pass`,
        bad.length === 0 && saved.ok && row && row.status === 'DRAFT' && row.version === 1 && err(asUser, '42501') && stored.bad === 0,
        JSON.stringify({ bad, saved: show(saved), row, asUser: show(asUser), stored }));
    });

    // ------------------------------------------------------------------ P-3 create + P-4 refusals on the created state
    await block(async () => {
      const f = await fixtures();
      const chkd = checkPatternPaste(answer(f.year), ctxOf(f));
      if (!chkd.ok) throw new Error(`the QA answer does not pass the TS checker: ${JSON.stringify(chkd.errors)}`);
      const r = await create(f, chkd.payload);
      const pats = await patternsOf(f.cyc);
      const secs = pats.length ? await q(`select pattern_id, section_name, section_order, choice_group, num_questions, marks_per_question::float8 mpq, negative_mark::float8 neg,
          section_duration_minutes dur, subject_id, is_optional from public.pattern_sections where pattern_id = any($1::uuid[]) order by pattern_id, section_order`, [pats.map((p) => p.id)]) : [];
      const t1 = pats.find((p) => p.tier_name === 'P1 Tier 1');
      const t2 = pats.find((p) => p.tier_name === 'P1 Tier 2');
      const s1 = secs.filter((s) => t1 && s.pattern_id === t1.id);
      const s2 = secs.filter((s) => t2 && s.pattern_id === t2.id);
      const sel = await q(`select status, stage_kind, position, created_by_email, source_url, as_of_date::text d from public.exam_selection_stages where exam_id = $1 and exam_cycle_id = $2 order by position`, [f.qa, f.cyc]);
      const audit = await q(`select actor_email, target_entity, target_id, new_value from public.admin_audit_logs where action_type = 'PATTERN_INTAKE_CREATE' and target_id = $1`, [f.qa]);
      const anonSees = await run(`select count(*)::int n from public.exam_patterns where exam_cycle_id = $1`, [f.cyc], 'anon', { role: 'anon' });
      chk('P-3a create: 2 patterns, both INACTIVE, totals / time / negative marking as pasted, the source in the description; returns the counts',
        r.ok && pats.length === 2 && pats.every((p) => p.is_active === false) && t1 && t1.total_questions === 80 && t1.total_marks === 160 && t1.duration_minutes === 60
          && t1.negative_marking_type === 'fixed' && t1.negative_mark_value === 0.5 && t1.name === 'P1 Tier 1' && /^From the notification: P1 smoke notice \(QA fixture\) \(2026-01-15\)$/.test(t1.description || '')
          && t2 && t2.name === 'P1 Tier 2 paper' && t2.negative_marking_type === 'none' && t2.negative_mark_value === 0 && t2.total_marks === 90
          && r.rows[0].r.sections === 7 && r.rows[0].r.selection_stages === 2 && r.rows[0].r.patterns.length === 2,
        JSON.stringify({ r: show(r), pats }));
      chk('P-3b sections: paste order 1..n, master subject ids, the "choose one" pair in group "language", others NULL; section times kept; never optional',
        s1.length === 5 && s1.map((s) => s.section_order).join() === '1,2,3,4,5' && s1.map((s) => s.subject_id).join() === f.subs.map((x) => x.id).join()
          && s1.map((s) => s.choice_group || '-').join() === '-,-,-,language,language' && s1.every((s) => s.num_questions === 20 && s.mpq === 2 && s.neg === 0.5 && !s.is_optional)
          && s2.length === 2 && s2.map((s) => s.dur).join() === '15,30' && s2[0].subject_id === f.subs[2].id && s2.every((s) => s.neg === 0),
        JSON.stringify({ s1, s2 }));
      chk('P-3c the selection process: 2 stages as a DRAFT (PET, MEDICAL) with the source link + date; one audit row PATTERN_INTAKE_CREATE (active: false); anon sees no pattern of the cycle',
        sel.length === 2 && sel.every((s) => s.status === 'DRAFT') && sel.map((s) => s.stage_kind).join() === 'PET,MEDICAL' && sel[0].source_url === 'https://example.test/notice' && sel[0].d === '2026-01-15'
          && audit.length === 1 && audit[0].target_entity === 'exam' && audit[0].new_value.active === false && audit[0].new_value.sections === 7 && audit[0].new_value.exam_cycle_id === f.cyc
          && anonSees.ok && anonSees.rows[0].n === 0,
        JSON.stringify({ sel, audit, anonSees: show(anonSees) }));

      // P-4 refusals on the created state
      const again = checkPatternPaste(answer(f.year, edit((g) => { g.stages = [g.stages[0]]; delete g.selection_process; })), ctxOf(f, pats.map((p) => p.tier_name)));
      const againSql = await create(f, rawPayload(answer(f.year, edit((g) => { g.stages = [g.stages[0]]; delete g.selection_process; })), f.subs));
      const tier3 = answer(f.year, edit((g) => { g.stages = [{ ...g.stages[1], tier: 'P1 Tier 3', name: undefined }]; }));
      const draftTwice = await create(f, rawPayload(tier3, f.subs));
      const colCheck = await run(`update public.pattern_sections set choice_group = 'Bad Group' where pattern_id = $1`, [t1 && t1.id]);
      const after = await patternsOf(f.cyc);
      chk('P-4a an existing tier: TS refuses ("already has a pattern"), the function refuses 23505 (never overwritten); a second open draft selection process refused; the column CHECK refuses "Bad Group" (23514); still 2 patterns',
        !again.ok && again.errors.some((e) => /already has a pattern for "P1 Tier 1"/.test(e.message)) && err(againSql, '23505', /already has a pattern/)
          && err(draftTwice, '22023', /already has a draft selection process/) && err(colCheck, '23514') && after.length === 2,
        JSON.stringify({ again: again.ok || again.errors, againSql: show(againSql), draftTwice: show(draftTwice), colCheck: show(colCheck), after: after.length }));
    });

    // ------------------------------------------------------------------ P-4b who may call, which exam / subject
    await block(async () => {
      const f = await fixtures();
      const good = checkPatternPaste(answer(f.year), ctxOf(f)).payload;
      const anonR = await create(f, good, { role: 'anon' });
      const authR = await create(f, good, { role: 'authenticated' });
      const other = await one(`select ec.id from public.exam_cycles ec where ec.exam_id <> $1 order by ec.id limit 1`, [f.qa]);
      const foreign = other ? await create(f, good, { cycle: other.id }) : { ok: false, code: 'SKIP', msg: 'no other cycle' };
      const swap = (id) => JSON.parse(JSON.stringify(good).split(f.subs[0].id).join(id));
      const topicR = await create(f, swap(f.topic));
      const unknownR = await create(f, swap(crypto.randomUUID()));
      await q(`update public.canonical_taxonomy_nodes set is_active = false where id = $1`, [f.subs[0].id]);
      const inactiveR = await create(f, good);
      const left = await patternsOf(f.cyc);
      chk('P-4b refused: anon + authenticated (42501), a cycle of another exam, a TOPIC as a subject, an unknown subject id, an inactive subject; nothing written',
        err(anonR, '42501') && err(authR, '42501') && err(foreign, '22023', /does not belong to this exam/) && err(topicR, '22023', /not an active master SUBJECT/)
          && err(unknownR, '22023', /not an active master SUBJECT/) && err(inactiveR, '22023', /not an active master SUBJECT/) && left.length === 0,
        JSON.stringify({ anonR: show(anonR), authR: show(authR), foreign: show(foreign), topicR: show(topicR), unknownR: show(unknownR), inactiveR: show(inactiveR), left: left.length }));
    });

    // ------------------------------------------------------------------ P-5 atomicity
    await block(async () => {
      const f = await fixtures();
      const badSecond = rawPayload(answer(f.year, edit((g) => (g.stages[1].questions = 31))), f.subs);
      const r1 = await create(f, badSecond);
      const n1 = (await patternsOf(f.cyc)).length;
      const badSel = rawPayload(answer(f.year, edit((g) => (g.selection_process[0].paper = 'Tier 1'))), f.subs);
      const r2 = await create(f, badSel);
      const n2 = (await patternsOf(f.cyc)).length;
      const sel = await one(`select count(*)::int n from public.exam_selection_stages where exam_cycle_id = $1`, [f.cyc]);
      chk('P-5 atomicity: a bad second stage refused with no first-stage pattern left; a bad selection stage after 2 good stages refused with no pattern / section / stage left',
        err(r1, '22023', /sections give/) && n1 === 0 && !r2.ok && n2 === 0 && sel.n === 0,
        JSON.stringify({ r1: show(r1), n1, r2: show(r2), n2, sel }));
    });

    // ------------------------------------------------------------------ P-6 TS ↔ SQL agreement
    await block(async () => {
      const f = await fixtures();
      const cases = {
        'correct answer': (g) => g,
        'one stage, no selection process': (g) => { g.stages = [g.stages[0]]; delete g.selection_process; },
        'questions ≠ sections': (g) => (g.stages[0].questions = 81),
        'marks ≠ sections': (g) => (g.stages[0].marks = 161),
        'a group of one': (g) => g.stages[0].sections.pop(),
        'a group with different sizes': (g) => (g.stages[0].sections[4].questions = 21),
        'a group with a different negative mark': (g) => (g.stages[0].sections[4].negative_mark = 0.25),
        'a tier twice': (g) => (g.stages[1].tier = 'P1 Tier 1'),
        '"none" with a value': (g) => (g.stages[1].negative_marking.value = 0.5),
        '"fixed" with 0': (g) => (g.stages[0].negative_marking.value = 0),
        'a section negative mark under "none"': (g) => (g.stages[1].sections[0].negative_mark = 1),
        'negative mark > marks per question': (g) => (g.stages[0].sections[0].negative_mark = 2.5),
        'section time > stage': (g) => (g.stages[1].sections[0].duration_minutes = 46),
        'section time 1.5': (g) => (g.stages[1].sections[0].duration_minutes = 1.5),
        'bad choice_group': (g) => { g.stages[0].sections[3].choice_group = 'Lang'; g.stages[0].sections[4].choice_group = 'Lang'; },
        '3 decimals': (g) => (g.stages[0].negative_marking.value = 0.125),
        'questions 0': (g) => { g.stages[1].sections[0].questions = 0; g.stages[1].questions = 20; g.stages[1].marks = 60; },
        'questions 1.5': (g) => (g.stages[1].sections[0].questions = 1.5),
        'stage duration 601': (g) => (g.stages[0].duration_minutes = 601),
        'stage marks 2001': (g) => (g.stages[0].marks = 2001),
        '6 stages': (g) => { for (let i = 3; i <= 6; i++) g.stages.push({ ...JSON.parse(JSON.stringify(g.stages[1])), tier: `P1 Tier ${i}` }); },
        '21 sections': (g) => { g.stages[0].sections = Array.from({ length: 21 }, (_, i) => sec(SUBJECT_NAMES[i % 5])); },
        'an unknown subject': (g) => (g.stages[0].sections[0].subject = 'P1 Smoke Unknown'),
        'a subject twice': (g) => (g.stages[1].sections[1].subject = SUBJECT_NAMES[2]),
        'unknown stage key': (g) => (g.stages[0].weight = 1),
        'no source': (g) => delete g.source,
        'a notification of 1 character': (g) => (g.source.notification = 'x'),
        'an http link': (g) => (g.source.url = 'http://example.test'),
        'a bad date': (g) => (g.source.date = '15-01-2026'),
        'a selection stage with a paper on PET': (g) => (g.selection_process[0].paper = 'Tier 1'),
        'a selection stage of an unknown kind': (g) => (g.selection_process[0].stage = 'RUN'),
        'no stages': (g) => (g.stages = []),
      };
      const bad = [];
      let accepted = 0;
      for (const [name, fn] of Object.entries(cases)) {
        const inp = answer(f.year, edit(fn));
        const t = checkPatternPaste(inp, ctxOf(f));
        await c.query('SAVEPOINT p6');
        const s = await create(f, t.ok ? t.payload : rawPayload(inp, f.subs));
        await c.query('ROLLBACK TO SAVEPOINT p6');
        if (t.ok !== s.ok) bad.push(`${name}: TS ${t.ok ? 'accepts' : 'refuses'}, SQL ${show(s)}`);
        // a refusal is the function's own plain message (22023 / 23505), never a crash such as a failed cast. The selection
        // stages are written by the existing B1 function (fn_selection_stages_save_draft, its own gate SYLLABUS-MAP-B1-LIVE),
        // whose table CHECKs refuse a bad kind / a paper on a non-written stage (23514 on exam_selection_stages) — the TS
        // checker gives the owner the plain message before that
        else if (!s.ok && !((['22023', '23505'].includes(s.code) && /PATTERN_INTAKE|SELECTION/i.test(s.msg)) || (s.code === '23514' && /relation "exam_selection_stages"/.test(s.msg)))) bad.push(`${name}: SQL refuses without a plain message: ${show(s)}`);
        if (t.ok && s.ok) accepted++;
      }
      chk(`P-6 TS ↔ SQL agreement on ${Object.keys(cases).length} answers (${accepted} accepted by both, the rest refused by both — the SQL always with its own plain message)`, bad.length === 0 && accepted === 2, bad.join(' | '));
    });

    // ------------------------------------------------------------------ P-7 rollback 157 (in the transaction)
    await block(async () => {
      const f = await fixtures();
      await create(f, checkPatternPaste(answer(f.year), ctxOf(f)).payload);
      const tryRb = async () => {
        await c.query('SAVEPOINT rb');
        let e = null;
        try { for (const x of RB_FIRST) await c.query(body(x)); await c.query(RB); } catch (x) { e = x; }
        await c.query('ROLLBACK TO SAVEPOINT rb');
        return e ? String(e.message) : null;
      };
      const refusedGroups = await tryRb();
      // LIVE-WRITE-SCOPE (owner 2026-12-09): no database-wide write on the project database. 157's rollback checks the
      // PATTERN templates FIRST, so the template refusal needs no choice group cleared. Until 2026-12-09 every exam's
      // choice groups (SSC GD's included) were nulled and every PATTERN template deleted here, inside the rolled-back block.
      await svc(`select public.fn_prompt_template_save_draft('PATTERN', $1, 'P1 smoke', null, $2) r`, [PATTERN_TEMPLATE_V1, ACTOR]);
      const refusedTemplate = await tryRb();
      if (!LOCAL) {
        chk('P-7 rollback 157 (in the transaction): refused while a choice group exists (the gate\'s own QA sections), refused while a PATTERN template row exists (the gate\'s own draft); nothing cleared',
          /157_ROLLBACK: sections with a choice_group exist/.test(refusedGroups || '') && /157_ROLLBACK: PATTERN template rows exist/.test(refusedTemplate || ''),
          JSON.stringify({ refusedGroups, refusedTemplate }));
        console.log('INFO P-7L: the full rollback 157 (every choice group and PATTERN template cleared first) runs only on a throwaway local PostgreSQL (--local=<port>; ROLLBACK-154-LOCAL-PROOF)');
        return;
      }
      // P-7L (LOCAL ONLY): every choice group and PATTERN template cleared, then the full rollback
      await assertLocalThrowaway(q, 'P-7L');
      await q(`update public.pattern_sections set choice_group = null where choice_group is not null`); // LOCAL ONLY
      await q(`delete from public.prompt_templates where template_type = 'PATTERN'`); // LOCAL ONLY
      for (const x of RB_FIRST) await c.query(body(x));
      await c.query(RB);
      const m = await fnMd5();
      const left = await one(`select to_regprocedure($1) fn,
          (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'pattern_sections' and column_name = 'choice_group') col,
          (select pg_get_constraintdef(oid) from pg_constraint where conname = 'prompt_templates_template_type_check') tc`, [FN]);
      const kept = (await patternsOf(f.cyc)).length;
      chk('P-7L (local) rollback 157: refused while a choice group exists, refused while a PATTERN template row exists; otherwise the 2 functions hash back to the pre-157 definitions, the function + column are gone, the CHECK has no PATTERN; created patterns stay ordinary rows',
        /157_ROLLBACK: sections with a choice_group exist/.test(refusedGroups || '') && /157_ROLLBACK: PATTERN template rows exist/.test(refusedTemplate || '')
          && JSON.stringify(m) === JSON.stringify(PRE_MD5) && left.fn === null && left.col === 0 && !/PATTERN/.test(left.tc) && kept === 2,
        JSON.stringify({ refusedGroups, refusedTemplate, m, left, kept }));
    });

    const after = await snapshot();
    chk(`P-0 every pattern / section / selection stage / prompt template unchanged by the run (${after.patterns} patterns, ${after.sections} sections, ${after.stages} stages; same hashes; no audit row left)`,
      JSON.stringify(after) === JSON.stringify(before), JSON.stringify({ before, after }));
  } catch (e) {
    ok = false;
    console.log(`FAIL PATTERN-INTAKE-P1-LIVE crashed — ${String(e && e.message).slice(0, 500)}`);
  } finally {
    await c.end().catch(() => {});
  }
  console.log(`PATTERN-INTAKE-P1-LIVE: ${ok ? 'ALL PASS' : 'FAILED'}${PRE ? ' (--pre: 157 applied inside each rolled-back block)' : ''}${LOCAL ? ` (local :${LOCAL})` : ''}${VARIANT ? ` (variant ${path.basename(VARIANT)})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
