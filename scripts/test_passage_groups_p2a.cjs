#!/usr/bin/env node
/**
 * PASSAGE-GROUPS-P2A (offline, no network, no DB) — passage sets in mocks (migration 192 + the console / result / vault).
 * The database behaviour (builder, guard, publish rule, rollback) is proven by scripts/db/test-passage-groups-p2a-local.cjs
 * (local copy; --pre / --live against the project database). This gate pins the text and the app side.
 *
 *   PA-1  192 text: the preflight pins the four live bodies (161 / 163) and the 190 servable body; the 3 new functions are
 *         INVOKER, search_path '', service_role only; the replaced builder / state / guard stay SECURITY DEFINER;
 *         fn_qf_version_is_servable is NOT redefined (P2a: set questions stay non-servable outside mocks); the setting is
 *         0..10 default 2; the rollback pins the four 192 bodies and refuses while a mock holds a set question
 *   PA-2  groupPassages: opaque groups p1, p2 … in question order; the text once per set; position / count; singles null;
 *         a member without its text is a single (never invented); the output carries no internal id (P3-05)
 *   PA-3  the console session: the service-role select reads the pinned passage version; each question gets passage
 *         (ref) and the session gets passages; questionVersionId stays "" and questionId null (P3-05)
 *   PA-4  live tests refuse sets (owner §9 answer 4) at create, freeze and start, right after the choice-group refusal;
 *         the rule refuses a mock with a set question, passes one without, and a read error refuses (fail closed)
 *   PA-5  the console markup: from 1280 px a passage column (own scroll, own watermark, key = group); below 1280 the passage
 *         above the question with "Go to question ↓"; every new block only when the question has a passage
 *   PA-6  PassageBlock: plain text through UnderlineText (HTML in the text is escaped, no dangerouslySetInnerHTML); only the
 *         inline variant has "Go to question ↓"
 *   PA-7  the palette: a set number gets the blue underline + "uses a passage" in its name; an item without inSet renders
 *         byte-identical markup to the item shape before P2a
 *   PA-8  the result: PassageReview ("Set 2 · 3 of 5 right", "Other questions from this passage" without the current one)
 *         only for a question with a passage; the result data carries passages + passage refs
 *   PA-9  the Mistake Vault: the passage of the ANSWERED version, read on the server with the admin client for the
 *         student's own vault rows; shown in a native <details> "Show the passage" (no client JS)
 *   PA-10 the max-sets setting is read-only in P2a: shown on the pattern page, no write path anywhere in the app; its read is
 *         separate so the pattern list never fails on it
 *   N-1   negative control: groupPassages keyed by the passage version id → PA-2's P3-05 check FAILS
 *   N-2   negative control: a refusal rule that ignores passage_version_id → PA-4 FAILS
 *   N-3   negative control: a palette that always draws the underline → PA-7's byte-identical check FAILS
 *   PA-11 the screenshot fixture app/(fixture)/dev/passage-fixture/page.fixture.tsx never exists in a deployed build: a
 *         .fixture.tsx page (next.config adds that extension only with EXAM_UX_FIXTURE=1), 404 on production or without the
 *         flag, no database client / session / fake Supabase, only type imports from services, noindex layout, fake ids
 *         and no e-mail address in its data
 *   N-4   negative control: the fixture page without the production / flag 404 → PA-11 FAILS
 *   N-5   negative control: the fixture page reading the database → PA-11 FAILS
 *   N-6   negative control: next.config adding .fixture.tsx in every build → PA-11 FAILS
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const assert = (c, m) => { if (!c) throw new Error(m); };

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

// in-memory stubs: "server-only" (a no-op) and the Supabase server module (the guard's client; PA-4 needs none)
const STUBS = { 'server-only': '\0stub:server-only', '@/lib/supabase/server': '\0stub:supabase-server' };
for (const [, id] of Object.entries(STUBS)) {
  const m = new Module(id);
  m.filename = id;
  m.loaded = true;
  m.exports = id.endsWith('supabase-server') ? { createAdminServerSupabaseClient: () => { throw new Error('offline: no client'); } } : {};
  require.cache[id] = m;
}
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (STUBS[request]) return STUBS[request];
  if (request.startsWith('@/')) return originalResolveFilename.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return originalResolveFilename.call(this, request, parent, isMain, options);
};
const transpileSource = (src, filename) => ts.transpileModule(src, {
  fileName: filename,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const transpile = (module, filename) => module._compile(transpileSource(fs.readFileSync(filename, 'utf8'), filename), filename);
require.extensions['.ts'] = transpile;
require.extensions['.tsx'] = transpile;
globalThis.fetch = async () => { throw new Error('network disabled offline'); };
const requireFromSource = (rel, src) => {
  const filename = path.join(ROOT, rel);
  const m = new Module(filename, module);
  m.filename = filename;
  m.paths = Module._nodeModulePaths(path.dirname(filename));
  m._compile(transpileSource(src, filename), filename);
  return m.exports;
};

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;

const MIG = read('supabase/migrations/20261227000192_passage_groups_p2a.sql');
const ROLL = read('docs/database/rollback/192_rollback.sql');
const SVC = read('services/assessment.service.ts');
const PLAYER = read('app/(exam)/mock-tests/[id]/take/player-client.tsx');
// UI-3: the answer review (one layout on every width) is components/assessment/result-review.tsx
const RESULT = read('components/assessment/result-review.tsx');
const BLOCK = read('components/assessment/passage-block.tsx');
const FOLD = read('components/assessment/passage-fold.tsx');
const PALETTE = read('components/assessment/question-palette.tsx');
const GROUPS_REL = 'lib/assessment/passage-groups.ts';
const GUARD_REL = 'lib/mocks/passage-guard.ts';
const MISTAKE = read('services/mistake.service.ts');

/** the body of one CREATE FUNCTION in a SQL text, from its CREATE line to the closing $fn$ / $$ */
const fnBlock = (sql, name) => {
  let i = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if (i < 0) i = sql.indexOf(`CREATE FUNCTION public.${name}(`);
  assert(i >= 0, `${name} not found`);
  const tag = sql.slice(i).match(/AS (\$[a-z_]*\$)/)[1];
  const a = sql.indexOf(tag, i);
  const b = sql.indexOf(tag, a + tag.length);
  return sql.slice(i, b + tag.length + 2);
};

let passed = 0, failed = 0;
const results = [];
let collect = null;
async function test(name, fn) {
  if (collect) {
    try { await fn(); } catch { collect.push(name.split(' ')[0]); }
    return;
  }
  try { await fn(); passed++; results.push(`  PASS  ${name}`); } catch (e) { failed++; results.push(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`); }
}
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

(async () => {
  // ---------------------------------------------------------------- PA-1
  await test('PA-1 192 text: preflight pins, 3 INVOKER service_role-only functions, DEFINER kept, servable untouched, setting 0..10 default 2, rollback pins + refusal', () => {
    for (const pin of ['cad81f13896ab82263ec2e5c5f369424', '5a178ad353176976b08d97e9ee1ecdc2', '4de721a3d397dfc8f67bd915eefe6922', '0ffa1190b7e5191be71a30b62873f90f', '7626d8dc49bb32f095e6f89826a42042']) assert(MIG.includes(pin), `preflight pin ${pin} missing`);
    for (const pin of ['55d0afd0b645033f85643f974b9dcc6c', '3f9eb691125baad06c3cafcc3a1be920', '111d06625e357a5767f7098cbb3e17cb', '0d105524517d0dbb67b84ebd48aef44c']) assert(ROLL.includes(pin), `rollback pin ${pin} missing`);
    for (const fn of ['fn_qf_passage_member_servable', 'fn_mock_section_pick', 'fn_mock_sets_whole']) {
      const b = fnBlock(MIG, fn);
      assert(!/SECURITY DEFINER/.test(b), `${fn} must be INVOKER`);
      assert(/SET search_path TO ''\n/.test(b), `${fn}: search_path ''`);
      assert(new RegExp(`FOREACH f IN ARRAY ARRAY\\[[^\\]]*'public\\.${fn}\\(`).test(MIG), `${fn}: in the grants loop`);
    }
    assert(/EXECUTE format\('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f\);\n\s+EXECUTE format\('GRANT EXECUTE ON FUNCTION %s TO service_role', f\);/.test(MIG), 'grants loop: revoke PUBLIC/anon/authenticated, grant service_role');
    for (const fn of ['fn_mock_build', 'fn_mock_build_state', 'fn_qf_guard_mock_question_version']) assert(/SECURITY DEFINER/.test(fnBlock(MIG, fn)), `${fn} must stay SECURITY DEFINER`);
    assert(!/CREATE OR REPLACE FUNCTION public\.fn_qf_version_is_servable\(/.test(MIG), '192 must not redefine fn_qf_version_is_servable (P2a)');
    assert(/max_passage_sets_per_section SMALLINT NOT NULL DEFAULT 2/.test(MIG) && /BETWEEN 0 AND 10/.test(MIG), 'setting: SMALLINT NOT NULL DEFAULT 2, 0..10');
    assert(/fn_qf_version_is_servable\(NEW\.question_version_id\) OR public\.fn_qf_passage_member_servable\(NEW\.question_version_id\)/.test(fnBlock(MIG, 'fn_qf_guard_mock_question_version')), 'the guard admits a servable single OR a member of a published set');
    assert(/fn_mock_sets_whole\(p_mock_test_id\)/.test(fnBlock(MIG, 'fn_mock_build_state')), "'complete' requires whole sets (the publish guard uses it)");
    assert(/passage_version_id IS NOT NULL/.test(ROLL) && /max_passage_sets_per_section <> 2/.test(ROLL), 'the rollback refuses while a mock holds a set question or a setting is not 2');
  });

  // ---------------------------------------------------------------- PA-2 (+ N-1)
  const pa2 = (groupPassages) => () => {
    const pvA = '11111111-1111-4111-8111-111111111111';
    const pvB = '22222222-2222-4222-8222-222222222222';
    const pv = (id, pos, text = `Passage ${id.slice(0, 1)} text`) => ({ passage_version_id: id, passage_position: pos, passage_versions: { title: null, passage_text: text, passages: { kind: id === pvB ? 'cloze' : 'reading' } } });
    const rows = [{ passage_version_id: null }, pv(pvA, 1), pv(pvA, 2), { passage_version_id: null }, pv(pvB, 1), pv(pvB, 2), pv(pvB, 3), { passage_version_id: 'x', passage_versions: null }];
    const { passages, refs } = groupPassages(rows);
    assert(JSON.stringify(Object.keys(passages)) === '["p1","p2"]', `groups ${JSON.stringify(Object.keys(passages))}`);
    assert(passages.p1.kind === 'reading' && passages.p2.kind === 'cloze' && passages.p1.text === 'Passage 1 text', 'text / kind per group');
    assert(refs[0] === null && refs[3] === null && refs[7] === null, 'singles (and a member without its text) are null');
    assert(JSON.stringify(refs[1]) === '{"group":"p1","position":1,"count":2}' && JSON.stringify(refs[6]) === '{"group":"p2","position":3,"count":3}', `refs ${JSON.stringify(refs)}`);
    assert(!UUID.test(JSON.stringify({ passages, refs })), 'P3-05: the output carries an internal id');
  };
  const groups = require(path.join(ROOT, GROUPS_REL));
  await test('PA-2 groupPassages: opaque p1/p2 in order, text once, position/count, singles null, no internal id (P3-05)', pa2(groups.groupPassages));

  // ---------------------------------------------------------------- PA-3
  await test('PA-3 the console session reads the pinned passage version, sends passage refs + passages, keeps questionVersionId "" / questionId null', () => {
    const start = SVC.indexOf('static async startOrResumeAttempt');
    const seg = SVC.slice(SVC.indexOf('// Fetch test details, sections, and questions with options', start), SVC.indexOf('// Calculate server-authoritative remaining time', start));
    assert(/question_versions\(id, question_id, question_text, question_image_url, options_type, passage_version_id, passage_position, passage_versions\(title, passage_text, passages\(kind\)\)/.test(seg), 'console select: the passage version through the question version (never "current")');
    assert(/groupPassages\(rawQuestions\.map\(\(mq\) => mq\.question_versions\)\)/.test(seg) && /passage: passageRefs\[i\],/.test(seg), 'each question gets its passage ref');
    assert(/questionVersionId: "",\n\s+questionId: null,/.test(seg), 'P3-05: no internal ids to the player');
    assert(/\n\s+questions,\n\s+passages,\n/.test(SVC.slice(start)), 'the session returns passages');
    const typ = SVC.slice(SVC.indexOf('export interface ActiveTestQuestion'), SVC.indexOf('export interface TestLeaderboardItem'));
    assert(!/passage_version_id|passageVersionId|passageId/.test(typ), 'the session types name no passage id');
  });

  // ---------------------------------------------------------------- PA-4 (+ N-2)
  const pa4 = (guard) => async () => {
    assert(guard.passageSetsUnsupported([{ question_versions: { passage_version_id: 'v' } }])?.code === 'PASSAGE_SET_UNSUPPORTED', 'a mock with a set question must be refused');
    assert(guard.passageSetsUnsupported([{ question_versions: { passage_version_id: null } }, null]) === null, 'a mock without sets passes');
    assert(guard.passageSetsUnsupported(null) === null, 'no rows → passes');
    assert(guard.passageSetsUnreadable().code === 'PASSAGE_SET_UNSUPPORTED', 'unreadable → refused');
    const runner = read('services/live-test-runner.service.ts');
    const found = read('services/live-test-foundation.service.ts');
    const pairs = (src) => (src.match(/await refuseChoiceGroups\("live test", \{ mockTestId: (\w+\.mock_test_id) \}\);\n\s+if \(unsupported\) return \{ success: false, code: unsupported\.code, error: unsupported\.message \};\n\s+\/\/ PASSAGE-GROUPS P2a[^\n]*\n\s+const noSets = await refusePassageSets\(\{ mockTestId: \1 \}\);\n\s+if \(noSets\) return \{ success: false, code: noSets\.code, error: noSets\.message \};/g) || []).length;
    assert(pairs(runner) === 1, `runner: start must refuse sets after choice groups (${pairs(runner)})`);
    assert(pairs(found) === 2, `foundation: create + freeze must refuse sets (${pairs(found)})`);
    const src = read(GUARD_REL);
    assert(/if \(r\.error\) return passageSetsUnreadable\(\);/.test(src) && /catch \{\n\s+return passageSetsUnreadable\(\);/.test(src), 'a read error / throw refuses (fail closed)');
    assert(/createAdminServerSupabaseClient\(\)/.test(src), 'reads with the admin client');
  };
  await test('PA-4 live tests refuse sets at create, freeze and start (fail closed)', pa4(require(path.join(ROOT, GUARD_REL))));

  // ---------------------------------------------------------------- PA-5
  await test('PA-5 the console: passage column from 1280 px (own scroll, own watermark, key = group); inline + "Go to question" below; all only with a passage', () => {
    const col = PLAYER.slice(PLAYER.indexOf('{currentPassage && (\n          <section key={currentPassage.group}'), PLAYER.indexOf('<main className="relative min-h-0 flex-1 overflow-y-auto'));
    assert(col.length > 0, 'the column block is missing or not guarded by currentPassage');
    assert(/className="relative hidden min-h-0 [^"]*overflow-y-auto overscroll-contain[^"]* xl:block"/.test(col) && /data-passage-column=""/.test(col), 'column: hidden below xl (1280 px), own scroll');
    assert(/<CandidateSecurityWatermark/.test(col), 'column: its own watermark');
    assert(/<PassageBlock passage=\{currentPassage\.info\} range=\{currentPassage\.range\} variant="column" \/>/.test(col), 'column: PassageBlock column');
    const inl = PLAYER.indexOf('{currentPassage && (\n              <div className="xl:hidden" data-passage-inline="">');
    assert(inl > 0 && inl < PLAYER.indexOf('<QuestionRenderer') && /variant="inline"/.test(PLAYER.slice(inl, inl + 400)), 'inline passage below xl, before the question');
    assert(/const ref = !isAdaptive && currentQ && "passage" in currentQ \? currentQ\.passage : null;/.test(PLAYER), 'adaptive steps never show a passage');
    assert((PLAYER.match(/<PassageBlock /g) || []).length === 2, 'exactly 2 PassageBlock uses (column, inline)');
    // no other markup change: the content row, main, max-w-3xl and the palette aside are as before
    for (const s of ['<div className="flex min-h-0 flex-1">', '<main className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-cl-white" data-question-scroll="">', '<div className="relative z-10 mx-auto w-full max-w-3xl space-y-4 p-4 sm:space-y-6 sm:p-7">', 'data-palette-column=""']) assert(PLAYER.includes(s), `unchanged markup missing: ${s.slice(0, 60)}`);
  });

  // ---------------------------------------------------------------- PA-6
  const { PassageBlock, PassageReview } = require(path.join(ROOT, 'components/assessment/passage-block.tsx'));
  await test('PA-6 PassageBlock: plain text (HTML escaped), only the inline variant has "Go to question ↓"', () => {
    const p = { kind: 'reading', title: 'The river', text: 'Line one <b>bold?</b>\nLine two' };
    const inline = renderToStaticMarkup(h(PassageBlock, { passage: p, range: '18–22', variant: 'inline' }));
    const column = renderToStaticMarkup(h(PassageBlock, { passage: p, range: '18–22', variant: 'column' }));
    assert(inline.includes('Go to question ↓') && !column.includes('Go to question'), 'Go to question only inline');
    assert(column.includes('&lt;b&gt;bold?&lt;/b&gt;') && !column.includes('<b>bold?'), 'HTML in the passage must be escaped');
    assert(column.includes('questions 18–22 use it') && column.includes('The river'), 'heading + title');
    assert(!/dangerouslySetInnerHTML/.test(BLOCK) && !/dangerouslySetInnerHTML/.test(FOLD), 'no raw HTML');
    const cloze = renderToStaticMarkup(h(PassageBlock, { passage: { ...p, kind: 'cloze' }, range: '5', variant: 'review' }));
    assert(cloze.includes('fill the blanks') && cloze.includes('question 5 uses it'), 'cloze heading, single number');
  });

  // ---------------------------------------------------------------- PA-7 (+ N-3)
  const pa7 = (QuestionPalette) => () => {
    const base = { currentOrder: 1, onSelectQuestion: () => {}, sectionName: 'S' };
    const plain = renderToStaticMarkup(h(QuestionPalette, { ...base, questions: [{ questionOrder: 1, status: 'answered' }, { questionOrder: 2, status: 'not_visited' }] }));
    const undef = renderToStaticMarkup(h(QuestionPalette, { ...base, questions: [{ questionOrder: 1, status: 'answered', inSet: undefined }, { questionOrder: 2, status: 'not_visited', inSet: false }] }));
    assert(plain === undef && !plain.includes('data-set-mark'), 'an item without a set must render byte-identical markup');
    const set = renderToStaticMarkup(h(QuestionPalette, { ...base, questions: [{ questionOrder: 1, status: 'answered', inSet: true }, { questionOrder: 2, status: 'not_visited' }] }));
    assert((set.match(/data-set-mark=""/g) || []).length === 1 && set.includes('uses a passage'), 'a set number: one underline + "uses a passage"');
  };
  await test('PA-7 the palette: set underline + name; a non-set item renders byte-identical markup', pa7(require(path.join(ROOT, 'components/assessment/question-palette.tsx')).QuestionPalette));

  // ---------------------------------------------------------------- PA-8
  await test('PA-8 the result: "Set 2 · 3 of 5 right" + other questions; only for a question with a passage; result data carries passages', () => {
    const members = [1, 2, 3, 4, 5].map((n) => ({ questionOrder: 17 + n, isCorrect: n !== 2 && n !== 4 }));
    const html = renderToStaticMarkup(h(PassageReview, { group: 'p2', passage: { kind: 'reading', title: null, text: 'Some passage text' }, members, current: 20, onGo: () => {} }));
    assert(html.includes('Set 2 · 3 of 5 right'), 'score line');
    assert(html.includes('Other questions from this passage') && html.includes('Q 18') && !html.includes('Q 20<'), 'other questions, without the current one');
    assert(/\{q\.passage && passages\[q\.passage\.group\] && \(\s*<PassageReview /.test(RESULT) && (RESULT.match(/<PassageReview /g) || []).length === 1, 'PassageReview only for a question with a passage (one review layout)');
    const r = SVC.slice(SVC.indexOf('static async getTestResult'));
    assert(/passage_version_id, passage_position, passage_versions\(title, passage_text, passages\(kind\)\)/.test(r.slice(0, 4000)) && /passage: passageRefs\[i\],/.test(r) && /reviewQuestions,\n\s+passages,\n/.test(r), 'result: the pinned passage + refs + passages');
  });

  // ---------------------------------------------------------------- PA-9
  await test('PA-9 the vault: the answered version\'s passage, read on the server (admin client), shown folded (<details>, no client JS)', () => {
    const f = MISTAKE.slice(MISTAKE.indexOf('async function loadPassagesOfVersions'), MISTAKE.indexOf('export interface ResolvedLearningResource') > 0 ? undefined : undefined);
    assert(/createAdminServerSupabaseClient\(\)\.from\("question_versions"\)\.select\("id, passage_version_id, passage_position, passage_versions\(title, passage_text, passages\(kind\)\)"\)\.in\("id", ids\)/.test(f), 'admin read of the given versions only');
    assert(/const passageOf = await loadPassagesOfVersions\(\[\.\.\.answeredVersion\.values\(\)\]\);/.test(MISTAKE) && /passage: answeredPassage,/.test(MISTAKE), 'list: the answered version of the student\'s own rows');
    assert(/passage: shown\?\.id \? \(\(await loadPassagesOfVersions\(\[shown\.id\]\)\)\.get\(shown\.id\) \?\? null\) : null,/.test(MISTAKE), 'detail: the shown (answered) version');
    assert(!/^"use client"/.test(FOLD) && /<details /.test(FOLD) && /Show the passage/.test(FOLD), 'native <details>, server component');
    assert(/\{mistake\.passage && <PassageFold passage=\{mistake\.passage\} \/>\}/.test(read('components/mistakes/mistake-card.tsx')) && /\{mistake\.passage && <PassageFold /.test(read('app/(site)/mistakes/[id]/page.tsx')), 'list card + detail page, only with a passage');
  });

  // ---------------------------------------------------------------- PA-10
  await test('PA-10 the max-sets setting is read-only in P2a (shown on the pattern page; no write path; a separate, fail-soft read)', () => {
    const hits = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const rel = path.join(d, e.name);
        if (e.isDirectory()) { if (!/node_modules|\.next/.test(e.name)) walk(rel); continue; }
        if (/\.(ts|tsx)$/.test(e.name) && /max_passage_sets_per_section/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) hits.push(rel.replace(/\\/g, '/'));
      }
    };
    for (const d of ['app', 'components', 'services', 'lib']) walk(d);
    assert(JSON.stringify(hits) === '["services/admin.service.ts"]', `the setting may appear only in the admin read: ${JSON.stringify(hits)}`);
    const a = read('services/admin.service.ts');
    assert(/const setsRes = await sb\.from\("exam_patterns"\)\.select\("id, max_passage_sets_per_section"\);\n\s+const maxSetsOf = new Map\(\(setsRes\.error \? \[\] : setsRes\.data \?\? \[\]\)/.test(a), 'separate read; an error → not shown');
    assert(/Up to \$\{pattern\.maxPassageSets\} passage set/.test(read('components/admin/admin-sections-manager.tsx')), 'shown on the pattern page');
  });

  // ---------------------------------------------------------------- PA-11 (+ N-4 … N-6)
  const FX_REL = 'app/(fixture)/dev/passage-fixture/page.fixture.tsx';
  const FX = read(FX_REL);
  const FX_LAYOUT = read('app/(fixture)/layout.fixture.tsx');
  const CFG = fs.readdirSync(ROOT).filter((f) => /^next\.config\.(m?js|ts)$/.test(f)).map(read).join('\n');
  const pa11 = (cfg, page, layout) => () => {
    assert(/pageExtensions: \["tsx", "ts", "jsx", "js", \.\.\.\(process\.env\.EXAM_UX_FIXTURE === "1" \? \["fixture\.tsx"\] : \[\]\)\]/.test(cfg), 'next.config must add .fixture.tsx only with EXAM_UX_FIXTURE=1');
    assert(/if \(process\.env\.APP_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(page), 'the fixture page lacks the production / flag 404');
    assert(!/createClient|supabase\/|getSession|getUser|fake-supabase|fetch\(/.test(page), 'the fixture reads data (it must be synthetic only)');
    const svc = page.split('\n').filter((l) => /from "@\/services\//.test(l));
    assert(svc.length >= 1 && svc.every((l) => /^import type \{/.test(l)), 'services may be imported as types only');
    assert(/robots: \{ index: false, follow: false \}/.test(layout), 'the fixture layout is indexable');
    const ids = page.match(new RegExp(UUID.source, 'gi')) || [];
    assert(ids.every((u) => /^00000000-0000-4000-8000-/.test(u)), 'only fake ids');
    assert(!/[\w.+-]+@[\w-]+\.[\w.]+/.test(page), 'no e-mail address in fixture data');
  };
  await test('PA-11 the screenshot fixture exists only in EXAM_UX_FIXTURE=1 builds: .fixture.tsx, production 404, no data reads, noindex, fake ids', pa11(CFG, FX, FX_LAYOUT));

  // ---------------------------------------------------------------- negative controls
  const control = async (label, target, fn) => {
    collect = [];
    await fn();
    const got = collect;
    collect = null;
    await test(label, () => assert(got.includes(target), `the broken copy still passed ${target}`));
  };
  await control('N-1 groupPassages keyed by the passage version id → PA-2 FAILS', 'PA-2', async () => {
    const src = read(GROUPS_REL).replace('const g = `p${groupOf.size + 1}`;', 'const g = pv;');
    assert(src !== read(GROUPS_REL), 'N-1 anchor');
    await test('PA-2', pa2(requireFromSource(GROUPS_REL, src).groupPassages));
  });
  await control('N-2 a refusal rule that ignores passage_version_id → PA-4 FAILS', 'PA-4', async () => {
    const src = read(GUARD_REL).replace('if (!(rows ?? []).some((r) => Boolean(r?.question_versions?.passage_version_id))) return null;', 'if (rows || !rows) return null;');
    assert(src !== read(GUARD_REL), 'N-2 anchor');
    await test('PA-4', pa4(requireFromSource(GUARD_REL, src)));
  });
  await control('N-3 a palette that always draws the underline → PA-7 FAILS', 'PA-7', async () => {
    const rel = 'components/assessment/question-palette.tsx';
    const src = PALETTE.replace('{q.inSet && <span aria-hidden="true"', '{true && <span aria-hidden="true"');
    assert(src !== PALETTE, 'N-3 anchor');
    await test('PA-7', pa7(requireFromSource(rel, src).QuestionPalette));
  });

  await control('N-4 the fixture page without the production / flag 404 → PA-11 FAILS', 'PA-11', async () => {
    const page = FX.replace('if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();', '');
    assert(page !== FX, 'N-4 anchor');
    await test('PA-11', pa11(CFG, page, FX_LAYOUT));
  });
  await control('N-5 the fixture page reading the database → PA-11 FAILS', 'PA-11', async () => {
    await test('PA-11', pa11(CFG, 'import { createClient } from "@/lib/supabase/server";\n' + FX, FX_LAYOUT));
  });
  await control('N-6 next.config adding .fixture.tsx in every build → PA-11 FAILS', 'PA-11', async () => {
    const cfg = CFG.replace('...(process.env.EXAM_UX_FIXTURE === "1" ? ["fixture.tsx"] : [])', '"fixture.tsx"');
    assert(cfg !== CFG, 'N-6 anchor');
    await test('PA-11', pa11(cfg, FX, FX_LAYOUT));
  });

  console.log(results.join('\n'));
  console.log(`\nPASSAGE-GROUPS-P2A: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('PASSAGE-GROUPS-P2A crashed:', e && e.stack ? e.stack : e); process.exit(1); });
