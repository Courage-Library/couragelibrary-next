#!/usr/bin/env node
/**
 * CYCLE-AI-PREFILL (owner, 2026-12-18) — offline gate. "Fill from AI" in the Add / Edit cycle panel: we generate the
 * owner's prompt, the owner runs it in an external AI and pastes the answer, the FORM FIELDS fill; nothing is saved until
 * the owner clicks Add cycle / Save changes. Plus migration 176: exam_cycles.dates_tentative (owner's change D).
 *   P-1 the prompt equals the owner's template (this gate's OWN verbatim copy) for SSC CGL, UPSC CDS and RRB NTPC, with
 *       the right official websites; placeholders are filled in one pass; values cannot break the JSON / fence
 *   P-2 the allowlist: every domain the owner listed (+ ssc.nic.in, upsconline.nic.in); specific exams before bodies;
 *       an exam with no entry → "Fill from AI" off with "Add this exam's official website first"
 *   P-3 official link check: https, the host or a sub-domain of a listed domain, rrb*.gov.in pattern; negatives
 *   P-4 the reply parser: valid fenced / unfenced, nulls, extra keys ignored, wrong types / bad dates / broken JSON /
 *       wrong exam / wrong year → ONE message and nothing filled; script / HTML text stays plain text; non-official or
 *       http source_url → not filled; month-only note kept; tentative → the cycle flag
 *   P-5 date-order flags (warn only) over the form as filled
 *   P-6 fill only: the panel never submits, never calls a server, renders nothing as HTML; the save actions, their
 *       permissions and every existing validation rule are byte-identical to main 5e280556
 *   P-7 the server reads datesTentative strictly ("true" / "false"; absent = not written)
 *   P-8 migration 176: the column, and fn_exam_cycle_save = 172's body + ONLY the new key; the rollback restores 172's
 *       body and drops the column; PINNED-GATES-1 lists know 176; ADMIN-DATA-1-LIVE AD-6 covers it
 *   P-9 the student exam page: a "Tentative dates" label only when the cycle is marked (default false hides it)
 *   P-10 the panel: the hidden field is always sent; Edit starts from the saved flag; the AI ticks it on a tentative date
 *   G-1 registered in the CI offline list
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sha16 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

let passed = 0;
let failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      const note = await fn();
      passed++;
      console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
    }
  });
}
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const fires = (rule, label) => {
  let threw = false;
  try {
    rule();
  } catch (e) {
    if (e && e.setup) throw e;
    threw = true;
  }
  assert(threw, `negative control did not fire: ${label}`);
};
const swap = (src, a, b) => {
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 70)}" not in the source`), { setup: true });
  return src.replace(a, b);
};

function loader(overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (id.startsWith('@/')) {
        const t = id.slice(2);
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => exists(c));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      if (id === 'server-only') return {};
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const SOURCES = 'lib/admin/cycle-ai-sources.ts';
const PROMPT = 'lib/admin/cycle-ai-prompt.ts';
const PARSE = 'lib/admin/cycle-ai-parse.ts';
const PANEL = 'components/admin/cycles/cycle-ai-fill.tsx';
const CYC = 'components/admin/cycles/recruitment-cycles.tsx';
const PAGE = 'app/(site)/admin/exams/cycles/page.tsx';
const EXAMS = 'lib/admin/cycle-ai-exams.ts';
const INPUT = 'lib/admin/cycle-input.ts';
const ACTIONS = 'app/(site)/admin/actions.ts';
const M172 = 'supabase/migrations/20261213000172_admin_data_1.sql';
const M176 = 'supabase/migrations/20261218000176_cycle_dates_tentative.sql';
const R176 = 'docs/database/rollback/176_rollback.sql';

// ================================================================ the owner's template — THIS GATE'S OWN COPY (verbatim)
const OWNER_TEMPLATE = [
  'You are extracting official recruitment dates for an Indian government exam. Accuracy matters more than completeness: a wrong date is worse than an empty one.',
  '',
  'EXAM: {exam_full_name} ({exam_short_name})',
  'CONDUCTING BODY: {conducting_body}',
  'CYCLE: {cycle_year}',
  'OFFICIAL WEBSITES (the ONLY allowed sources): {official_domains}',
  'TODAY: {today_ist}',
  'ALREADY SAVED (update only if the official source says otherwise): {current_values_or_none}',
  '',
  'STEPS',
  '1. Search the official websites above for the {cycle_year} notification, the exam calendar, and any corrigendum / revised schedule / notice for this exam.',
  '2. Open the actual official notice or PDF. Use only what it states. Do not use coaching, news, job-alert or "sarkari" websites, and do not answer from memory.',
  '3. If you cannot open an official source, return every value as null and explain in "notes".',
  '4. If several official documents exist, the LATEST one wins (e.g. a corrigendum over the original notice, the final notice over the tentative calendar).',
  '',
  'RULES',
  '- Dates as YYYY-MM-DD (India dates). If only a month or "tentative month" is given, value = null and write it in "notes" (e.g. "Exam window: July 2026, no exact dates"). Never invent a day.',
  '- "tentative": true when the source calls it tentative/expected/calendar; false only for dates fixed in the final notice or a later official notice.',
  '- exam_window = the first stage of this cycle (e.g. Tier 1 / Prelims / CBT-1). Mention later stages in "notes".',
  '- If the exam is held in several phases or a re-exam was announced, use the main window and describe the rest in "notes".',
  '- number_of_posts: the official vacancy count; tentative if the notice says vacancies are tentative.',
  '- source_quote: copy the exact words from the official document (max 25 words).',
  '- source_url: the direct link to the official document the quote came from (must be on an official website above).',
  '',
  'SELF-CHECK before answering',
  '- Every non-null value has a source_quote and an official source_url.',
  '- apply_opens ≤ apply_closes ≤ exam_window_start ≤ exam_window_end ≤ result_date; admit_card_date ≤ exam_window_start.',
  '- No value came from a non-official website or from memory.',
  'If a check fails, set that value to null and explain in "notes".',
  '',
  'OUTPUT: exactly one ```json code block and nothing else:',
  '{',
  '  "exam": "{exam_short_name}",',
  '  "cycle_year": {cycle_year},',
  '  "official_notice_url": "<main official notice link or null>",',
  '  "notification_date":   {"value": null, "tentative": false, "source_quote": null, "source_url": null},',
  '  "apply_opens":         {"value": null, "tentative": false, "source_quote": null, "source_url": null},',
  '  "apply_closes":        {"value": null, "tentative": false, "source_quote": null, "source_url": null},',
  '  "admit_card_date":     {"value": null, "tentative": false, "source_quote": null, "source_url": null},',
  '  "exam_window_start":   {"value": null, "tentative": false, "source_quote": null, "source_url": null},',
  '  "exam_window_end":     {"value": null, "tentative": false, "source_quote": null, "source_url": null},',
  '  "result_date":         {"value": null, "tentative": false, "source_quote": null, "source_url": null},',
  '  "number_of_posts":     {"value": null, "tentative": false, "source_quote": null, "source_url": null},',
  '  "notes": "<anything uncertain, month-only dates, later stages, conflicts between documents>"',
  '}',
].join('\n');
const fillOwner = (v) => Object.entries(v).reduce((s, [k, x]) => s.split(`{${k}}`).join(x), OWNER_TEMPLATE);

const EXAMS3 = [
  {
    id: { title: 'SSC CGL', slug: 'ssc-cgl', orgName: 'Staff Selection Commission', orgSlug: 'ssc' },
    year: 2026,
    saved: null,
    want: { exam_full_name: 'Combined Graduate Level Examination', exam_short_name: 'SSC CGL', conducting_body: 'Staff Selection Commission', cycle_year: '2026', official_domains: 'ssc.gov.in, ssc.nic.in', today_ist: '2026-12-18', current_values_or_none: 'none' },
  },
  {
    id: { title: 'UPSC CDS', slug: 'upsc-cds', orgName: 'Union Public Service Commission', orgSlug: 'upsc' },
    year: 2027,
    saved: { notificationDate: null, applicationStartDate: null, applicationEndDate: null, admitCardDate: null, examWindowStart: null, examWindowEnd: null, resultDate: null, totalVacancies: null, officialNoticeUrl: null },
    want: { exam_full_name: 'Combined Defence Services Examination', exam_short_name: 'UPSC CDS', conducting_body: 'Union Public Service Commission', cycle_year: '2027', official_domains: 'upsc.gov.in, upsconline.nic.in', today_ist: '2026-12-18', current_values_or_none: 'none' },
  },
  {
    id: { title: 'RRB NTPC', slug: 'rrb-ntpc', orgName: 'Railway Recruitment Board', orgSlug: 'rrb' },
    year: 2026,
    saved: { notificationDate: '2026-06-01', applicationStartDate: null, applicationEndDate: null, admitCardDate: null, examWindowStart: '2026-11-10T00:00:00+05:30', examWindowEnd: null, resultDate: null, totalVacancies: 11558, officialNoticeUrl: 'https://rrbcdg.gov.in/n.pdf', datesTentative: true },
    want: {
      exam_full_name: 'Non-Technical Popular Categories',
      exam_short_name: 'RRB NTPC',
      conducting_body: 'Railway Recruitment Board',
      cycle_year: '2026',
      official_domains: 'rrbcdg.gov.in, rrb*.gov.in (the regional websites of this pattern, e.g. rrbchennai.gov.in)',
      today_ist: '2026-12-18',
      current_values_or_none: 'notification_date = 2026-06-01; exam_window_start = 2026-11-10; number_of_posts = 11558; official_notice_url = https://rrbcdg.gov.in/n.pdf; dates marked tentative',
    },
  },
];

test('P-1 the generated prompt equals the owner\'s template for SSC CGL, UPSC CDS and RRB NTPC (correct allowlist inserted)', () => {
  const rule = (promptSrc) => {
    const load = loader({ [PROMPT]: promptSrc });
    const { renderCyclePrompt, CYCLE_PROMPT_TEMPLATE } = load(PROMPT);
    const { sourceEntryFor, fullNameFor } = load(SOURCES);
    assert(CYCLE_PROMPT_TEMPLATE === OWNER_TEMPLATE, 'the template in lib differs from the owner\'s text');
    for (const x of EXAMS3) {
      const entry = sourceEntryFor(x.id);
      assert(entry, `${x.id.title}: no allowlist entry`);
      const got = renderCyclePrompt({ examFullName: fullNameFor(x.id, entry), examShortName: x.id.title, conductingBody: x.id.orgName, cycleYear: x.year, domains: entry.domains, todayIst: '2026-12-18', saved: x.saved });
      const want = fillOwner(x.want);
      assert(got === want, `${x.id.title}: prompt differs at char ${[...got].findIndex((c, i) => c !== want[i])}`);
      assert(!/\{(exam_full_name|exam_short_name|conducting_body|cycle_year|official_domains|today_ist|current_values_or_none)\}/.test(got), `${x.id.title}: a placeholder left`);
    }
    // one pass: a value that looks like a placeholder is not filled again; quotes / backticks cannot break the JSON
    const odd = renderCyclePrompt({ examFullName: '{cycle_year}', examShortName: 'A"B`C\\D\nE', conductingBody: 'X', cycleYear: 2026, domains: ['ssc.gov.in'], todayIst: '2026-12-18', saved: null });
    assert(odd.includes('EXAM: {cycle_year} (ABCD E)') && odd.includes('"exam": "ABCD E",'), 'one pass + safe values');
  };
  const src = read(PROMPT);
  rule(src);
  fires(() => rule(swap(src, 'a wrong date is worse than an empty one.', 'a wrong date is worse than no date.')), 'a word of the template changed');
  fires(() => rule(swap(src, '"apply_opens":         {"value"', '"apply_opens": {"value"')), 'the JSON spacing changed');
  fires(() => rule(swap(src, 'parts.push(`number_of_posts = ${saved.totalVacancies}`);', '')), 'saved posts left out');
  fires(() => rule(swap(src, '.replace(/["\\\\`]+/g, "")', '')), 'quotes not removed');
  return '3 exams byte-equal + one-pass / quote controls';
});

test('P-2 allowlist: the owner\'s domains (+ ssc.nic.in, upsconline.nic.in); specific exams first; no entry → "Fill from AI" off', () => {
  const rule = (srcSources, panel) => {
    const { sourceEntryFor, OFFICIAL_SOURCES } = loader({ [SOURCES]: srcSources })(SOURCES);
    const all = OFFICIAL_SOURCES.flatMap((e) => e.domains);
    for (const d of ['ssc.gov.in', 'ssc.nic.in', 'upsc.gov.in', 'upsconline.nic.in', 'rrbcdg.gov.in', 'rrb*.gov.in', 'ibps.in', 'uppbpb.gov.in', 'bpsc.bihar.gov.in', 'joinindianarmy.nic.in', 'joinindiannavy.gov.in', 'agnipathvayu.cdac.in', 'afcat.cdac.in', 'indianrailways.gov.in', 'rectt.bsf.gov.in'])
      assert(all.includes(d), `allowlist misses ${d}`);
    const dom = (id) => (sourceEntryFor(id) || { domains: null }).domains;
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    assert(eq(dom({ title: 'AFCAT', slug: 'afcat', orgName: 'Indian Air Force' }), ['afcat.cdac.in']), 'AFCAT');
    assert(eq(dom({ title: 'Agniveer Vayu', slug: 'agniveer-vayu', orgName: 'Indian Air Force' }), ['agnipathvayu.cdac.in']), 'IAF Agniveer');
    assert(eq(dom({ title: 'RPF Constable', slug: 'rpf-constable', orgName: 'Railway Recruitment Board' }), ['indianrailways.gov.in']), 'RPF before RRB');
    assert(eq(dom({ title: 'Army GD', slug: 'army-gd', orgName: null }), ['joinindianarmy.nic.in']), 'Army');
    assert(eq(dom({ title: 'IBPS PO', slug: 'ibps-po', orgName: 'IBPS' }), ['ibps.in']), 'IBPS');
    assert(eq(dom({ title: 'UP Police Constable', slug: 'up-police-constable', orgName: 'UPPRPB' }), ['uppbpb.gov.in']), 'UP Police');
    assert(eq(dom({ title: 'BPSC TRE', slug: 'bpsc-tre', orgName: null }), ['bpsc.bihar.gov.in']), 'BPSC');
    assert(eq(dom({ title: 'Constable GD', slug: 'constable-gd', orgName: 'Staff Selection Commission' }), ['ssc.gov.in', 'ssc.nic.in']), 'body by the conducting body name');
    assert(dom({ title: 'CTET', slug: 'ctet', orgName: 'CBSE' }) === null, 'an exam with no entry → null');
    assert(dom({ title: 'Assc Exam', slug: 'asscx', orgName: null }) === null, 'whole words only');
    const p = code(panel);
    assert(/const enabled = Boolean\(exam\?\.domains\?\.length\);/.test(p) && /disabled=\{!enabled\}/.test(p), 'the link is off without domains');
    assert(panel.includes(`"Add this exam's official website first"`), 'the owner\'s message');
  };
  const src = read(SOURCES);
  const panel = read(PANEL);
  rule(src, panel);
  fires(() => rule(swap(src, '"ssc.gov.in", "ssc.nic.in"', '"ssc.gov.in"'), panel), 'ssc.nic.in dropped');
  fires(() => rule(src, swap(panel, 'disabled={!enabled}', '')), 'link not disabled');
  fires(() => rule(swap(src, '  for (const e of list) if (e.match.some((w) => hasWord(examHay, w))) return e;\n', ''), panel), 'body before specific exam');
  return '15 domains, 10 lookups';
});

test('P-3 official link: https + listed host or its sub-domain (rrb*.gov.in pattern); http / look-alike / credentials / port refused', () => {
  const rule = (srcSources) => {
    const { isOfficialUrl } = loader({ [SOURCES]: srcSources })(SOURCES);
    const SSC = ['ssc.gov.in', 'ssc.nic.in'];
    const RRB = ['rrbcdg.gov.in', 'rrb*.gov.in'];
    for (const u of ['https://ssc.gov.in/notice.pdf', 'https://www.ssc.gov.in/a/b?c=1', 'https://ssc.nic.in/x.pdf', 'https://SSC.GOV.IN/x']) assert(isOfficialUrl(u, SSC), `refused ${u}`);
    for (const u of ['http://ssc.gov.in/notice.pdf', 'https://fake-ssc.gov.in/x', 'https://ssc.gov.in.evil.com/x', 'https://evil.com/ssc.gov.in', ['https://user:pw', 'ssc.gov.in/x'].join('@'), 'https://ssc.gov.in:8443/x', ' https://ssc.gov.in/x', 'javascript:alert(1)', 'https://sarkariresult.com/ssc', null, 42])
      assert(!isOfficialUrl(u, SSC), `accepted ${u}`);
    for (const u of ['https://rrbcdg.gov.in/n.pdf', 'https://rrbchennai.gov.in/n.pdf', 'https://www.rrbmumbai.gov.in/x']) assert(isOfficialUrl(u, RRB), `refused ${u}`);
    for (const u of ['https://rrb.gov.in/x', 'https://rrb-fake.gov.in/x', 'https://rrbchennai.gov.in.evil.com/x', 'https://xrrbchennai.gov.in/x']) assert(!isOfficialUrl(u, RRB), `accepted ${u}`);
    assert(!isOfficialUrl('https://afcat.cdac.in.evil.in/x', ['afcat.cdac.in']) && !isOfficialUrl('https://other.cdac.in/x', ['afcat.cdac.in']), 'cdac.in is not open');
  };
  const src = read(SOURCES);
  rule(src);
  fires(() => rule(swap(src, 'return h === d || h.endsWith(`.${d}`);', 'return h.endsWith(d);')), 'suffix without a dot');
  fires(() => rule(swap(swap(src, 'if (u.protocol !== "https:" || u.username', 'if (u.username'), ' || !/^https:\\/\\//i.test(url)) return false;', ') return false;')), 'http accepted (both https checks off)');
  fires(() => rule(swap(src, '&& /^[a-z0-9]+$/.test(labels[i].slice(prefix.length))', '')), 'rrb pattern open');
  return 'positives / negatives';
});

// a valid answer (the shape the prompt asks for)
const F = (value, url, extra = {}) => ({ value, tentative: false, source_quote: 'Notice dated 01.06.2026', source_url: url, ...extra });
const GOOD = () => ({
  exam: 'SSC CGL',
  cycle_year: 2026,
  official_notice_url: 'https://ssc.gov.in/notices/cgl-2026.pdf',
  notification_date: F('2026-06-09', 'https://ssc.gov.in/notices/cgl-2026.pdf'),
  apply_opens: F('2026-06-09', 'https://ssc.gov.in/notices/cgl-2026.pdf'),
  apply_closes: F('2026-07-04', 'https://ssc.gov.in/notices/cgl-2026.pdf'),
  admit_card_date: F(null, null),
  exam_window_start: F('2026-08-13', 'https://ssc.gov.in/calendar.pdf', { tentative: true }),
  exam_window_end: F('2026-08-30', 'http://ssc.gov.in/calendar.pdf'),
  result_date: F('2026-10-01', 'https://sarkariresult.com/cgl'),
  number_of_posts: F(14582, 'https://ssc.nic.in/cgl-vacancy.pdf', { tentative: true }),
  notes: 'Tier 2: December 2026, no exact dates. <script>alert(1)</script>',
});
const EXPECT = { examShortName: 'SSC CGL', cycleYear: 2026, domains: ['ssc.gov.in', 'ssc.nic.in'] };

test('P-4 parse: fenced / unfenced, nulls, extra keys; wrong types, bad dates, broken JSON, wrong exam / year → one message, nothing filled', () => {
  const rule = (parseSrc) => {
    const { parseCycleReply } = loader({ [PARSE]: parseSrc })(PARSE);
    const P = (x) => parseCycleReply(typeof x === 'string' ? x : JSON.stringify(x, null, 2), EXPECT);
    const ok = P('Here is the answer:\n```json\n' + JSON.stringify(GOOD(), null, 2) + '\n```\nHope this helps.');
    assert(ok.ok, `valid fenced refused: ${ok.message}`);
    const by = Object.fromEntries(ok.fills.map((f) => [f.key, f]));
    assert(by.notification_date.status === 'filled' && by.notification_date.value === '2026-06-09' && by.notification_date.name === 'notificationDate', 'filled date');
    assert(by.exam_window_start.status === 'filled' && by.exam_window_start.tentative === true, 'tentative date filled');
    assert(by.exam_window_end.status === 'not-official' && by.exam_window_end.value === null, 'http source → not filled');
    assert(by.result_date.status === 'not-official' && by.result_date.value === null, 'non-official site → not filled');
    assert(!by.admit_card_date, 'a null value proposes nothing (the saved value stays)');
    assert(by.number_of_posts.status === 'filled' && by.number_of_posts.value === '14582' && by.number_of_posts.name === 'totalVacancies', 'posts');
    assert(by.official_notice_url.status === 'filled' && by.official_notice_url.value === 'https://ssc.gov.in/notices/cgl-2026.pdf', 'notice link');
    assert(ok.anyTentativeDate === true, 'a tentative filled date → the cycle flag');
    assert(ok.notes === 'Tier 2: December 2026, no exact dates. <script>alert(1)</script>', 'month-only note kept as plain text (never parsed as HTML)');
    const un = P(GOOD());
    assert(un.ok && un.fills.length === ok.fills.length, 'unfenced accepted');
    const extra = P({ ...GOOD(), confidence: 'high', apply_opens: { ...F('2026-06-09', 'https://ssc.gov.in/n.pdf'), page: 3 } });
    assert(extra.ok, 'unknown keys ignored');
    const nulls = P({ exam: 'ssc cgl', cycle_year: 2026, official_notice_url: null, notes: null, apply_opens: { value: null, tentative: false, source_quote: null, source_url: null } });
    assert(nulls.ok && nulls.fills.length === 0 && nulls.notes === null && nulls.anyTentativeDate === false, 'all nulls → nothing filled, no error');
    const postsOnly = P({ exam: 'SSC CGL', cycle_year: 2026, number_of_posts: F(10, 'https://ssc.gov.in/v.pdf', { tentative: true }) });
    assert(postsOnly.ok && postsOnly.anyTentativeDate === false, 'tentative posts do not mark the DATES tentative');
    const htmlQuote = P({ exam: 'SSC CGL', cycle_year: 2026, apply_opens: F('2026-06-09', 'https://ssc.gov.in/n.pdf', { source_quote: '<img src=x onerror=alert(1)> Apply from 09.06.2026' }) });
    assert(htmlQuote.ok && htmlQuote.fills[0].quote === '<img src=x onerror=alert(1)> Apply from 09.06.2026', 'HTML in a quote is just text');
    const bad = [
      ['broken JSON', '```json\n{"exam": "SSC CGL", "cycle_year": 2026,,}\n```'],
      ['empty', '   '],
      ['an array', '[1,2]'],
      ['posts as text', { ...GOOD(), number_of_posts: F('14,582', 'https://ssc.gov.in/v.pdf') }],
      ['a negative count', { ...GOOD(), number_of_posts: F(-1, 'https://ssc.gov.in/v.pdf') }],
      ['a date as a number', { ...GOOD(), apply_opens: F(20260609, 'https://ssc.gov.in/n.pdf') }],
      ['an impossible date', { ...GOOD(), apply_opens: F('2026-02-30', 'https://ssc.gov.in/n.pdf') }],
      ['a month only', { ...GOOD(), apply_opens: F('2026-07', 'https://ssc.gov.in/n.pdf') }],
      ['tentative as text', { ...GOOD(), apply_opens: F('2026-06-09', 'https://ssc.gov.in/n.pdf', { tentative: 'yes' }) }],
      ['a field as text', { ...GOOD(), apply_opens: '2026-06-09' }],
      ['a source_url as a number', { ...GOOD(), apply_opens: F('2026-06-09', 7) }],
      ['notes as a list', { ...GOOD(), notes: ['a'] }],
      ['the wrong exam', { ...GOOD(), exam: 'SSC CHSL' }],
      ['the wrong year', { ...GOOD(), cycle_year: 2025 }],
      ['the year as text', { ...GOOD(), cycle_year: '2026' }],
      ['no exam', (() => { const g = GOOD(); delete g.exam; return g; })()],
    ];
    for (const [label, x] of bad) {
      const r = P(x);
      assert(!r.ok && typeof r.message === 'string' && / Nothing was filled\.$/.test(r.message) && !('fills' in r), `${label}: not refused with one message`);
    }
    assert(!P('<script>alert(1)</script>').ok, 'script text refused');
    return bad.length;
  };
  const src = read(PARSE);
  const n = rule(src);
  fires(() => rule(swap(src, 'const official = isOfficialUrl(source_url, expect.domains);', 'const official = true;')), 'non-official filled');
  fires(() => rule(swap(src, 'if (d.cycle_year !== expect.cycleYear)', 'if (false)')), 'wrong year accepted');
  fires(() => rule(swap(src, 'if (typeof value !== "string" || !isRealDay(value))', 'if (typeof value !== "string")')), 'bad date accepted');
  fires(() => rule(swap(src, 'AI_DATE_FIELDS.some(([k]) => k === x.key)', 'true')), 'tentative posts mark the dates');
  return `valid + ${n} refusals`;
});

test('P-5 date-order flags warn on the filled fields only (the save\'s validation still decides)', () => {
  const rule = (parseSrc) => {
    const { orderFlags } = loader({ [PARSE]: parseSrc })(PARSE);
    const v = { applicationStartDate: '2026-07-10', applicationEndDate: '2026-07-01', examWindowStart: '2026-08-13', examWindowEnd: '2026-08-30', resultDate: '', admitCardDate: '2026-08-20', notificationDate: '' };
    const f = orderFlags(v, new Set(['applicationEndDate', 'admitCardDate']));
    assert(f.applicationEndDate && /Apply opens \(2026-07-10\) is after Apply closes \(2026-07-01\)/.test(f.applicationEndDate.join(' ')), 'apply order flagged');
    assert(f.admitCardDate && /Admit card \(2026-08-20\) is after Exam window start/.test(f.admitCardDate.join(' ')), 'admit card flagged');
    assert(!f.applicationStartDate, 'a field the AI did not fill is not marked');
    const gap = orderFlags({ applicationEndDate: '2026-09-01', examWindowStart: '', examWindowEnd: '2026-08-30' }, new Set(['examWindowEnd']));
    assert(gap.examWindowEnd, 'the chain holds across an empty middle date (apply closes ≤ exam end)');
    assert(Object.keys(orderFlags({ applicationStartDate: '2026-06-09', applicationEndDate: '2026-06-09', examWindowStart: '2026-08-13' }, new Set(['applicationEndDate']))).length === 0, 'equal days are fine');
  };
  const src = read(PARSE);
  rule(src);
  fires(() => rule(swap(src, '  pairs.push(["admitCardDate", "examWindowStart"]);\n', '')), 'admit card rule missing');
  fires(() => rule(swap(src, 'if (filled.has(n))', 'if (true)')), 'unfilled fields marked');
  return 'apply, admit card, gaps, equal days';
});

// RBAC-FIX R-A: re-pinned (guard names its permission) — actions.ts was 482c187a0f6239c3 at main 5e280556; the R-A diff
// changes ONLY guardAdminAction(...) arguments (allowStaff / admin-only → a named permission key), nothing else
// RBAC-RB (owner 20 Dec 2026): re-pinned — the cycle guards name exams.edit (was mocks.edit); nothing else changed
// MOCK-RULES 2a (owner go 27 Dec 2026): re-pinned — only createMockTestAction's new-template insert names the kind (...MOCK_KIND_FIELDS("SERIES"), migration 193 makes mock_kind NOT NULL) + its import; gate: test_mock_rules_2a.cjs K-03
const BASE = { actions: '6f32aa37e2205ded', checkCycleOrder: '7544db24d73d14a4', isRealDay: '29b14ce12280da78', isNoticeUrl: '810e81a15a4f3874', cycleDbMessage: 'c4c54d13618c6dab' };
const fnText = (s, n) => {
  const i = s.indexOf(`export function ${n}`);
  if (i < 0) return '';
  return n === 'checkCycleOrder' ? s.slice(i, s.indexOf('/** the DB refusals', i)) : s.slice(i, s.indexOf('\n}\n', i) + 3);
};
test('P-6 fill only: no submit / server call / HTML from the panel; save actions, permissions and validation byte-identical to main 5e280556', () => {
  const rule = (get) => {
    const panel = code(get(PANEL));
    for (const bad of [/\.requestSubmit\(/, /\.submit\(/, /\bfetch\(/, /from "@\/app\//, /"use server"/, /dangerouslySetInnerHTML/, /innerHTML/, /createScheduleAction|updateScheduleAction/])
      assert(!bad.test(panel), `the AI panel must not ${bad}`);
    const buttons = panel.match(/<button\b[^>]*>/g) || [];
    assert(buttons.length >= 3 && buttons.every((b) => /type="button"/.test(b)), 'every panel button is type="button" (never submits)');
    for (const f of [CYC, PARSE, PROMPT, SOURCES, 'components/exams/exam-home.tsx']) assert(!/dangerouslySetInnerHTML/.test(code(get(f))), `${f}: no HTML rendering`);
    assert(/el\.value = f\.value; \/\/ the input only — nothing is submitted/.test(get(PANEL)), 'fill writes input values only');
    const cyc = code(get(CYC));
    assert(/<form ref=\{formRef\} id="cycle-form" action=\{panel\.mode === "add" \? createAction : editAction\}/.test(cyc), 'the form posts to the same actions');
    assert((cyc.match(/type="submit"/g) || []).length === 1 && /<button type="submit" form="cycle-form" className=\{btnPrimary\} disabled=\{busy\} data-cycle-save="">/.test(cyc), 'one submit: the existing Add cycle / Save changes button');
    assert(sha16(get(ACTIONS)) === BASE.actions, `actions.ts changed (${sha16(get(ACTIONS))}): save permissions / actions are out of scope`);
    const input = get(INPUT);
    for (const n of ['checkCycleOrder', 'isRealDay', 'isNoticeUrl', 'cycleDbMessage']) assert(sha16(fnText(input, n)) === BASE[n], `${n} changed (${sha16(fnText(input, n))}): existing validation is out of scope`);
    // RBAC-FIX R-A: the guards name their permission (exams.edit = ROUTE_PERMISSIONS["/admin/exams/cycles"]); the saves keep
    // mocks.edit [RBAC-RB, owner 20 Dec 2026: the saves name exams.edit too — opening and saving need one key]; staff keep all three = the Staff preset holds exams.edit + mocks.edit (none owner-only)
    assert(/await requireAdminPage\(\{ permission: "exams\.edit", path: "\/admin\/exams\/cycles" \}\);/.test(get(PAGE)), 'the page guard is unchanged');
    for (const fn of ['createScheduleAction', 'updateScheduleAction']) {
      const a = get(ACTIONS); const i = a.indexOf(`export async function ${fn}(`);
      assert(i > 0 && /^[\s\S]*?\): Promise<AdminActionResult> \{\n  const authCheck = await guardAdminAction\(\{ permission: "exams\.edit" \}\);\n  if \(!authCheck\.ok\) return authCheck;\n/.test(a.slice(i, i + 400)), `${fn}: guardAdminAction({ permission: "exams.edit" }) first`);
    }
    const PR = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT);
    assert(['exams.edit', 'mocks.edit'].every((k) => PR.presets.staff.permissions.includes(k) && !PR.ownerOnly.includes(k)), 'the Staff preset keeps the cycles page + saves (exams.edit, mocks.edit)');
    assert(/^import "server-only";/.test(get(EXAMS)) && /guardAdminAction\(\{ permission: "exams\.edit" \}\)/.test(get(EXAMS)) && !/\.(insert|update|upsert|delete)\(/.test(code(get(EXAMS))), 'the exam facts read is server-only, guarded, read-only');
  };
  rule(read);
  fires(() => rule((f) => (f === PANEL ? read(f).replace('onClick={fill}', 'onClick={() => formRef.current?.requestSubmit()}') : read(f))), 'the panel submits');
  fires(() => rule((f) => (f === PANEL ? read(f).replace('<button type="button" className={btnSecondary} onClick={copy}', '<button className={btnSecondary} onClick={copy}') : read(f))), 'a default (submit) button');
  fires(() => rule((f) => (f === INPUT ? read(f).replace('if (exStart && exEnd && exEnd < exStart', 'if (false && exEnd < exStart') : read(f))), 'validation weakened');
  fires(() => rule((f) => (f === ACTIONS ? read(f).replace('guardAdminAction({ permission: "exams.edit" });\n  if (!authCheck.ok) return authCheck;\n\n  const categoryId', 'guardAdminAction({ permission: "exams.edit" });\n\n  const categoryId') : read(f))), 'a permission check removed');
  fires(() => rule((f) => (f === PANEL ? read(f).replace('{mark.quote ? `“${mark.quote}”` : mark.link ? "the answer’s main official notice" : "no quote given"}', '<span dangerouslySetInnerHTML={{ __html: mark.quote ?? "" }} />') : read(f))), 'quote rendered as HTML');
  return 'no save path, 5 byte pins';
});

test('P-7 server: datesTentative is "true" / "false" only; absent = not written (partial-form safety); "" refused (NOT NULL)', () => {
  const rule = (src) => {
    const { readCycleForm, CYCLE_FIELDS } = loader({ [INPUT]: src })(INPUT);
    const form = (o) => readCycleForm((n) => o[n], (n) => n in o);
    assert(CYCLE_FIELDS.some((f) => f.name === 'datesTentative' && f.column === 'dates_tentative'), 'the field is read');
    assert(form({ datesTentative: 'true' }).values.dates_tentative === true && form({ datesTentative: 'false' }).values.dates_tentative === false, 'true / false');
    assert(!('dates_tentative' in form({ cycleYear: '2026' }).values), 'absent → not written');
    for (const bad of ['', 'yes', 'on', 'TRUE ']) assert(form({ datesTentative: bad }).errors.length === 1 && !('dates_tentative' in form({ datesTentative: bad }).values), `refused: "${bad}"`);
    // the old fields still behave (one each)
    assert(form({ officialNoticeUrl: 'http://x.gov.in' }).errors.length === 1 && form({ resultDate: '' }).values.result_date === null, 'old rules unchanged');
  };
  const src = read(INPUT);
  rule(src);
  fires(() => rule(swap(src, 'if (v !== "true" && v !== "false") errors.push(MSG.tentative);', 'if (false) errors.push(MSG.tentative);')), '"yes" accepted');
  fires(() => rule(swap(src, '    } else if (f.kind === "bool") {', '    } else if (f.kind === "bool" && v !== "") {')), '"" cleared to null');
  return 'strict boolean';
});

test('P-8 migration 176: the column; fn_exam_cycle_save = 172 + ONLY the new key; the rollback restores 172 and drops it; PINNED-GATES-1', () => {
  const fnOf = (sql) => {
    const i = sql.indexOf('CREATE OR REPLACE FUNCTION public.fn_exam_cycle_save');
    return sql.slice(i, sql.indexOf('$fn$;', i) + 5);
  };
  const rule = (m176, r176) => {
    const s = m176.replace(/--.*$/gm, '');
    assert(/ALTER TABLE public\.exam_cycles ADD COLUMN IF NOT EXISTS dates_tentative boolean NOT NULL DEFAULT false;/.test(s), 'the column (idempotent, NOT NULL DEFAULT false)');
    assert(!/\bBEGIN;|\bCOMMIT;/.test(s) && !/UPDATE public\.exam_cycles SET dates_tentative/.test(s) && !/SECURITY DEFINER/.test(fnOf(m176)), 'no BEGIN / COMMIT, no data update, INVOKER');
    assert(/filename = '20261218000175_duplicate_option_set\.sql' AND status = 'APPLIED'/.test(s), 'preflight: 175 applied');
    // the body diff: 172 + exactly the four additions
    const f172 = fnOf(read(M172));
    const want = [
      ["'official_notice_url', 'total_vacancies'];", "'official_notice_url', 'total_vacancies',\n                                    'dates_tentative'];"],
      ['exam_window_start, exam_window_end, admit_card_date, result_date, official_notice_url, total_vacancies)', 'exam_window_start, exam_window_end, admit_card_date, result_date, official_notice_url, total_vacancies,\n                                        dates_tentative)'],
      ["p_values->>'official_notice_url', (p_values->>'total_vacancies')::integer)", "p_values->>'official_notice_url', (p_values->>'total_vacancies')::integer,\n                coalesce((p_values->>'dates_tentative')::boolean, false))"],
      ["(p_values->>'total_vacancies')::integer ELSE total_vacancies END\n", "(p_values->>'total_vacancies')::integer ELSE total_vacancies END,\n        dates_tentative        = CASE WHEN p_values ? 'dates_tentative' THEN (p_values->>'dates_tentative')::boolean ELSE dates_tentative END\n"],
    ].reduce((acc, [a, b]) => {
      if (acc.split(a).length !== 2) throw new Error(`172 anchor not unique: ${a.slice(0, 50)}`);
      return acc.replace(a, b);
    }, f172);
    assert(fnOf(m176) === want, 'fn_exam_cycle_save in 176 is not exactly 172 + the dates_tentative key');
    assert(/REVOKE ALL ON FUNCTION public\.fn_exam_cycle_save\(uuid, uuid, jsonb, uuid, text\) FROM PUBLIC, anon, authenticated;/.test(m176) && /GRANT EXECUTE ON FUNCTION public\.fn_exam_cycle_save\(uuid, uuid, jsonb, uuid, text\) TO service_role;/.test(m176), 'service_role only');
    assert(fnOf(r176) === f172, 'the rollback restores 172\'s function byte for byte');
    assert(/ALTER TABLE public\.exam_cycles DROP COLUMN IF EXISTS dates_tentative;/.test(r176) && /^-- ROLLBACK-CHAIN: run first: none$/m.test(r176), 'the rollback drops the column; its chain line');
  };
  const m = read(M176);
  const r = read(R176);
  rule(m, r);
  fires(() => rule(swap(m, "coalesce(p_values->>'status', 'upcoming')", "coalesce(p_values->>'status', 'active')"), r), 'another change in the body');
  fires(() => rule(swap(m, ' NOT NULL DEFAULT false;', ';'), r), 'nullable column');
  fires(() => rule(m, swap(r, 'ALTER TABLE public.exam_cycles DROP COLUMN IF EXISTS dates_tentative;', '')), 'rollback keeps the column');
  // PINNED-GATES-1 + the live gate
  assert(/\/000176_cycle_dates_tentative\\\.sql\$\//.test(read('scripts/live/test_exam_intake_e2.cjs')), 'EXAM-INTAKE-E2-LIVE L-0a knows 176');
  const live = read('scripts/live/test_admin_data_1.cjs');
  for (const t of ['AD-6 dates_tentative is boolean NOT NULL DEFAULT false', 'AD-6 create with dates_tentative true stores true', 'AD-6 its audit row holds ONLY dates_tentative', 'AD-6 null and a non-boolean are refused', 'AD-6 the 176 rollback drops the column'])
    assert(live.includes(t), `ADMIN-DATA-1-LIVE misses "${t}"`);
  assert(/if \(PRE && SQL_176 && led176\.n === 0\) await c\.query\(SQL_176\);/.test(live), '--pre runs 176 when it is not applied');
  return 'body = 172 + key; rollback = 172; pins';
});

test('P-9 student exam page: "Tentative dates" only when the cycle is marked (default false hides it); nothing else changes', () => {
  const rule = (pageLib, home, svc, students) => {
    const { cycleInfo } = loader({ 'lib/exams/exam-page.ts': pageLib })('lib/exams/exam-page.ts');
    const base = { id: 'c', cycleYear: 2026, cycleLabel: 'Cycle 2026', status: 'active', notificationDate: null, applicationStartDate: null, applicationEndDate: null, examStartDate: '2099-01-01', examEndDate: null, totalVacancies: null, isTentative: true };
    const now = new Date('2026-12-18T06:00:00Z');
    assert(cycleInfo({ ...base, datesTentative: true }, now).tentative === true, 'marked → tentative');
    assert(cycleInfo({ ...base, datesTentative: false }, now).tentative === false && cycleInfo(base, now).tentative === false, 'default false / missing → no label');
    assert(cycleInfo({ ...base, datesTentative: 'true' }, now).tentative === false, 'only a real true');
    const h = code(home);
    assert(/\{info\.tentative && \(\s*<Badge tone="warning" data-cycle-tentative="">\s*\{C\.cycle\.tentative\}\s*<\/Badge>\s*\)\}/.test(h), 'ExamCycle shows the label only when info.tentative');
    assert(/datesTentative: targetCycle\.dates_tentative === true,/.test(svc) && /isTentative: !targetCycle\.notification_date,/.test(svc), 'the service maps the column (old isTentative unchanged)');
    assert(/datesTentative: c\.datesTentative === true/.test(students) && /info\.tentative \? ` · \$\{EXAM_PAGE\.cycle\.tentative\}`/.test(students), 'admin "Students see" mirrors it');
  };
  const a = read('lib/exams/exam-page.ts');
  const h = read('components/exams/exam-home.tsx');
  const s = read('services/exam-knowledge/exam-knowledge-candidate.service.ts');
  const st = read('lib/admin/cycles-students.ts');
  rule(a, h, s, st);
  fires(() => rule(swap(a, 'tentative: cycle.datesTentative === true', 'tentative: true'), h, s, st), 'label always on');
  fires(() => rule(a, swap(h, '{info.tentative && (', '{(('), s, st), 'badge unconditional');
  assert(read('content/exam-page.ts').includes('tentative: "Tentative dates",'), 'the label text');
  return 'on / off / missing';
});

test('P-10 panel: datesTentative always sent; Edit starts from the saved flag; the AI ticks it on a tentative date; the card shows it', () => {
  const rule = (cyc) => {
    const c = code(cyc);
    assert(/<input type="hidden" name="datesTentative" value=\{tentative \? "true" : "false"\} \/>/.test(c), 'hidden field always sent');
    assert(/<input type="checkbox" checked=\{tentative\} onChange=\{\(e\) => onTentative\?\.\(e\.target\.checked\)\}/.test(c) && !/type="checkbox"[^>]*name=/.test(c), 'the box drives the hidden field (no own name)');
    assert(/setTentative\(p\.mode === "edit" \? p\.cycle\.datesTentative === true : false\);/.test(c), 'Edit starts from the saved flag; Add from false');
    assert(/if \(r\.tentative\) \{\s*setTentative\(true\);\s*setTentativeByAi\(true\);/.test(c), 'prefill ticks it');
    assert(/onInput=\{clearMark\}/.test(c) && /setMarks\(\{\}\);/.test(c), 'marks cleared on edit / new panel');
    assert(/\{cycle\.datesTentative && \(/.test(c), 'the card shows Tentative dates');
    for (const n of ['notificationDate', 'applicationStartDate', 'applicationEndDate', 'examWindowStart', 'examWindowEnd', 'admitCardDate', 'resultDate', 'officialNoticeUrl', 'totalVacancies'])
      assert(new RegExp(`<AiFieldMark mark=\\{marks\\.${n}\\} />`).test(c), `mark under ${n}`);
    assert(/<AiNotes notes=\{aiNotes\} \/>\s*\{panelError &&/.test(c), 'notes above the Save row');
  };
  const cyc = read(CYC);
  rule(cyc);
  fires(() => rule(swap(cyc, '<input type="hidden" name="datesTentative" value={tentative ? "true" : "false"} />', '')), 'flag not sent');
  fires(() => rule(swap(cyc, 'setTentative(p.mode === "edit" ? p.cycle.datesTentative === true : false);', 'setTentative(false);')), 'saved flag lost on Edit');
  fires(() => rule(swap(cyc, '      setTentative(true);\n      setTentativeByAi(true);', '      setTentativeByAi(true);')), 'prefill does not tick');
  return 'hidden field, init, prefill, card';
});

test('G-1 registered in the CI offline list', () => {
  assert(/q CYCLE-AI-PREFILL node scripts\/test_cycle_ai_prefill\.cjs \|\| fail=1/.test(read('.github/workflows/ci-gates.yml')), 'CYCLE-AI-PREFILL is in the Offline gates step');
});

(async () => {
  for (const t of pending) await t();
  console.log(`CYCLE-AI-PREFILL offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
