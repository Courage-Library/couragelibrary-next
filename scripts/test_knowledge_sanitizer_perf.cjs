/**
 * KNOWLEDGE-SANITIZER-PERF (owner, 2026-12-17): cleaning and checking a pasted guide costs time in proportion to its length.
 * Before, a hostile paste of 90,000 characters cost up to ~24 s of CPU (the Worker's limit is 30 s). Only the speed changed:
 * what is accepted, refused, cleaned and reported is the same, byte for byte.
 *
 * The reference is the approved code itself: scripts/fixtures/knowledge_sanitizer_perf/*.before.txt (the three files as they
 * were, pinned by the hashes ADMIN-UX-6 K-17 held). It is run next to the current code; it is never shipped.
 *
 *   P-0 the reference copies are the approved files
 *   P-1 hostile pastes of 90,000 characters through the real import: each < 500 ms of CPU
 *         controls: with the old cleaner, scanner or importer, or a looser fence shortcut, the same samples take longer
 *   P-2 the scanner's component list: 30,000 different names < 500 ms; control: the old scanner takes longer
 *   P-3 identical output on every fixture: all texts of the cleaner / scanner / importer gates, the repo's content and guides
 *   P-4 identical import result (status, checks, messages, hash) on 200 generated guides, 100 English + 100 Hindi
 *   P-5 identical output on random hostile inputs (40,000; --inputs=N for more), all five rewritten steps
 *         controls: five broken rewrites of the cleaner / scanner steps are each caught (the importer's step is only a
 *         shortcut: its fallback returns the same text, so its control is the timing one in P-1)
 *   P-6 no regex lookbehind in the cleaner (it is bundled for the browser; older Safari cannot parse it)
 *   G-1 registered in the CI offline list
 * Offline: no network, no database. Run: node scripts/test_knowledge_sanitizer_perf.cjs [--inputs=400000]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const INPUTS = Number((process.argv.find((a) => a.startsWith('--inputs=')) || '--inputs=40000').slice(9));
const LIMIT_MS = 500;

const CLEANER = 'services/ai/ai-citation-sanitizer.ts';
const SCANNER = 'services/mdx-security-scanner.ts';
const IMPORTER = 'services/exam-knowledge/exam-knowledge-importer.service.ts';
const FINDER = 'lib/text/next-index.ts';
const REF = 'scripts/fixtures/knowledge_sanitizer_perf';
const BEFORE = {
  [CLEANER]: [`${REF}/ai-citation-sanitizer.before.txt`, '5f6d8964061ccf3f'],
  [SCANNER]: [`${REF}/mdx-security-scanner.before.txt`, '94436c5220a1f73b'],
  [IMPORTER]: [`${REF}/exam-knowledge-importer.before.txt`, 'e6d4fe48785546b5'],
};
const before = (...files) => Object.fromEntries(files.map((f) => [f, read(BEFORE[f][0])]));

let passed = 0;
let failed = 0;
const pending = [];
const test = (name, fn) => pending.push(async () => {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
});
const assert = (c, m) => {
  if (!c) throw new Error(m);
};
const swap = (src, a, b) => {
  assert(src.split(a).length === 2, `control setup: "${a.slice(0, 80)}" is not in the source exactly once`);
  return src.replace(a, () => b);
};

const compiled = new Map();
function loader(overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    if (!compiled.has(src)) compiled.set(src, ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText);
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t !== null) {
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => exists(c));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      if (id === 'server-only') return {};
      return require(id);
    };
    m._compile(compiled.get(src), file);
    return m.exports;
  };
  return load;
}
function build(overrides) {
  const L = loader(overrides);
  const C = L(CLEANER);
  const S = L(SCANNER).MdxSecurityScanner;
  const I = L(IMPORTER).ExamKnowledgeImporterService;
  return {
    scan: (s) => S.scan(s),
    importGuide: async (rawInput) => {
      try {
        return await I.importContent({ rawInput, expectedTarget: TARGET, expectedContextHash: 'h', adminUserId: 'a', prefetchedData: { serverCalculatedContextHash: 'h' } });
      } catch (e) {
        return { threw: e.name, code: e.code, message: e.message };
      }
    },
    // everything the rewritten steps can return for one text
    all: (s) => JSON.stringify([C.sanitizeAiCitationArtifacts(s), C.detectAiCitationArtifacts(s), S.scan(s), I.extractJsonFromRaw(s)]),
  };
}

const TARGET = { examId: 'e1', examSlug: 'ssc-cgl', examName: 'SSC CGL', cycleYear: 2026, moduleKey: 'ELIGIBILITY', language: 'en', promptContractVersion: 'v' };
const guide = (bodies, extra = {}) => ({
  schemaVersion: '1.0.0', documentId: 'd', examSlug: 'ssc-cgl', cycleYear: 2026, moduleKey: 'ELIGIBILITY', language: 'en',
  metadata: { title: 'Eligibility', description: 'Who can apply', lastVerifiedDate: '2026-06-24', authoritativeKeywords: ['age'] },
  structuredData: { dates: [], parameters: {}, tables: [], claims: [] },
  contentSections: bodies.map((bodyMarkdown, i) => ({ id: `s${i}`, heading: `Who can apply ${i}`, sectionType: 'DETAILED_GUIDE', bodyMarkdown })),
  faqs: [],
  officialSources: [{ sourceType: 'OFFICIAL_NOTIFICATION', title: 'Notice', url: 'https://ssc.gov.in/n.pdf', issuingAuthority: 'SSC' }],
  seo: { metaTitle: 'a', metaDescription: 'b', canonicalUrlSlug: 'c' },
  ...extra,
});
/** a guide of at most n characters whose body is: first + unit repeated + "x" */
function hostileGuide(n, first, unit) {
  const len = (s) => JSON.stringify(s).length - 2;
  const room = n - JSON.stringify(guide([''])).length - len(first) - 1;
  return JSON.stringify(guide([first + unit.repeat(Math.floor(room / len(unit))) + 'x']));
}
const HOSTILE = {
  'one citation mark + spaces': (n) => hostileGuide(n, '[oaicite:1]', ' '),
  'only "["': (n) => hostileGuide(n, '', '['),
  'unclosed 【1†': (n) => hostileGuide(n, '', '【1†'),
  'code fence + newlines': (n) => '```' + '\n'.repeat(n - 4) + 'x',
  'code fence + newlines + a fence on the last line': (n) => '```' + '\n'.repeat(n - 7) + 'x```',
  'code fence + newlines + a real closing fence': (n) => '```' + '\n'.repeat(n - 8) + 'x\n```',
  'unclosed [a](': (n) => hostileGuide(n, '', '[a]('),
  'unclosed :contentReference[': (n) => hostileGuide(n, '', ':contentReference['),
  'unclosed {…} after a mark': (n) => hostileGuide(n, '', ':contentReference[]{'),
  'closed 【1†x】 marks only': (n) => hostileGuide(n, '', '【1†x】'),
};
const N = 90000;

/** CPU time, the best of up to 3 runs: the machine or a warm-up may be slow, the code may not */
async function cpuMs(fn, good = LIMIT_MS) {
  let best = Infinity;
  for (let i = 0; i < 3 && best >= good; i++) {
    const a = process.cpuUsage();
    await fn();
    const b = process.cpuUsage(a);
    best = Math.min(best, (b.user + b.system) / 1000);
  }
  return best;
}

const now = build({});
const old = build(before(CLEANER, SCANNER, IMPORTER));

// ================================================================ P-0
test('P-0 the reference copies are the approved files (the hashes ADMIN-UX-6 K-17 held before this change)', () => {
  for (const [f, [copy, pin]] of Object.entries(BEFORE)) {
    assert(sha(read(copy)) === pin, `${copy} is not the approved ${f}`);
    assert(sha(read(f)) !== pin, `${f} is still the old version`);
  }
});

// ================================================================ P-1
test(`P-1 hostile pastes of 90,000 characters through the real import: each < ${LIMIT_MS} ms of CPU`, async () => {
  const slow = async (b, name, n = N) => {
    const raw = HOSTILE[name](n);
    assert(raw.length <= N && raw.length > n - 40, `"${name}" is ${raw.length} characters`);
    return cpuMs(() => b.importGuide(raw));
  };
  let worst = 0;
  for (const name of Object.keys(HOSTILE)) {
    const ms = await slow(now, name);
    assert(ms < LIMIT_MS, `"${name}" took ${Math.round(ms)} ms`);
    worst = Math.max(worst, ms);
  }
  // negative controls: the old version of ONE file, on the sample it was slow for (smaller where the old code needs > 5 s)
  const controls = [];
  const looser = { [IMPORTER]: swap(read(IMPORTER), "cleaned.endsWith('\\n```')", "cleaned.endsWith('```')") };
  for (const [file, name, n, o] of [[CLEANER, 'one citation mark + spaces', 50000], [CLEANER, 'unclosed 【1†', N], [SCANNER, 'only "["', 60000], [IMPORTER, 'code fence + newlines', N], [IMPORTER, 'code fence + newlines + a fence on the last line', N, looser]]) {
    const b = build(o ?? before(file));
    const raw = HOSTILE[name](n);
    const a = process.cpuUsage();
    await b.importGuide(raw);
    const u = process.cpuUsage(a);
    const ms = (u.user + u.system) / 1000;
    assert(ms >= LIMIT_MS, `control did not fire: the ${o ? 'loosened' : 'old'} ${path.basename(file)} took only ${Math.round(ms)} ms on "${name}"`);
    controls.push(`${name} ${(ms / 1000).toFixed(1)} s`);
  }
  return `${Object.keys(HOSTILE).length} samples, worst ${Math.round(worst)} ms; controls: ${controls.join(', ')}`;
});

// ================================================================ P-2
test(`P-2 30,000 different component names in one text: the scan < ${LIMIT_MS} ms`, async () => {
  const text = Array.from({ length: 30000 }, (_, i) => `<A${i.toString(36)}z `).join('');
  const ms = await cpuMs(() => now.scan(text));
  assert(ms < LIMIT_MS, `${Math.round(ms)} ms`);
  const a = process.cpuUsage();
  old.scan(text);
  const u = process.cpuUsage(a);
  const oldMs = (u.user + u.system) / 1000;
  assert(oldMs >= LIMIT_MS, `control did not fire: the old scanner took only ${Math.round(oldMs)} ms`);
  return `${Math.round(ms)} ms; old code ${(oldMs / 1000).toFixed(1)} s`;
});

// ================================================================ P-3
/** every string written in a script or in a JSON file */
function textsOf(rel) {
  const out = [];
  if (rel.endsWith('.json')) {
    const walk = (v) => {
      if (typeof v === 'string') out.push(v);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    const raw = read(rel);
    walk(JSON.parse(raw));
    out.push(raw);
  } else if (/\.(cjs|tsx?)$/.test(rel)) {
    const visit = (n) => {
      if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) out.push(n.text);
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(rel, read(rel), ts.ScriptTarget.ES2022, true));
  } else out.push(read(rel));
  return out;
}
const filesIn = (dir, re) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && re.test(e.name))
  .map((e) => path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/'));
test('P-3 identical output on every existing fixture', () => {
  const gates = filesIn('scripts', /\.cjs$/).filter((f) => f !== 'scripts/test_knowledge_sanitizer_perf.cjs'
    && /ai-citation-sanitizer|mdx-security-scanner|MdxSecurityScanner|ExamKnowledgeImporterService|exam-knowledge-importer|exam-knowledge-validator/.test(read(f)));
  assert(gates.length >= 18, `only ${gates.length} gates use the cleaner, scanner or importer`);
  const files = [...gates, ...filesIn('seed_data', /\.json$/), ...filesIn('scripts/fixtures', /\.json$/), ...filesIn('content', /\.(ts|json|md)$/), ...filesIn('docs', /\.md$/)];
  const texts = [...new Set(files.flatMap(textsOf))];
  for (const s of texts) assert(old.all(s) === now.all(s), `different output for ${JSON.stringify(s).slice(0, 200)}`);
  const marked = texts.filter((s) => JSON.parse(old.all(s))[1].length > 0).length;
  const unsafe = texts.filter((s) => s && !old.scan(s).isSafe).length;
  assert(marked >= 20 && unsafe >= 20, `the fixtures no longer exercise the rules (${marked} with marks, ${unsafe} unsafe)`);
  return `${texts.length} texts from ${files.length} files (${gates.length} gates); ${marked} with citation marks, ${unsafe} unsafe`;
});

// ================================================================ P-4
function random(seed) {
  let x = seed;
  return (k) => {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    return (x >> 8) % k;
  };
}
const WORDS = {
  en: {
    line: ['A candidate must hold a **bachelor degree** from a recognised university', 'The age limit is 18 to 32 years (as on 1 August 2026)', 'OBC candidates get 3 years of relaxation', 'See [the official notice](https://ssc.gov.in/notice.pdf)', 'Negative marking is $0.50$ per wrong answer', 'Keep these ready: photo ID, signature, and the degree certificate', 'Physical standards apply only to some posts [read more](/exams/ssc-cgl)'],
    head: ['## Who can apply', '### Age limit', '## Educational qualification', '### Relaxation'],
    row: '| Category | Age limit |\n|---|---|\n| General | 18–32 |\n| OBC | 18–35 |',
    faq: ['What is the age limit?', 'It is 18 to 32 years for most posts.'],
  },
  hi: {
    line: ['उम्मीदवार के पास किसी मान्यता प्राप्त विश्वविद्यालय से **स्नातक की डिग्री** होनी चाहिए', 'आयु सीमा 18 से 32 वर्ष है (1 अगस्त 2026 को)', 'ओबीसी उम्मीदवारों को 3 वर्ष की छूट मिलती है', '[आधिकारिक सूचना](https://ssc.gov.in/notice.pdf) देखें', 'प्रत्येक गलत उत्तर पर $0.50$ अंक काटे जाते हैं', 'ये तैयार रखें: फोटो पहचान पत्र, हस्ताक्षर, और डिग्री प्रमाण पत्र', 'शारीरिक मानक केवल कुछ पदों पर लागू हैं [और पढ़ें](/exams/ssc-cgl)'],
    head: ['## कौन आवेदन कर सकता है', '### आयु सीमा', '## शैक्षणिक योग्यता', '### छूट'],
    row: '| श्रेणी | आयु सीमा |\n|---|---|\n| सामान्य | 18–32 |\n| ओबीसी | 18–35 |',
    faq: ['आयु सीमा क्या है?', 'अधिकांश पदों के लिए 18 से 32 वर्ष है।'],
  },
};
const MARKS = [':contentReference[oaicite:0]{index=0}', ' [oaicite:3]{index=3}', '【4†source】', ' 【12:3†notice.pdf】 ', ' [cite: 7]', ':citationReference[a]{b}'];
/** a normal guide: prose, headings, tables, lists, links; two of three carry the citation marks an AI tool leaves behind */
function normalGuide(i, lang) {
  const r = random(1000 + i * 7);
  const w = WORDS[lang];
  const section = () => Array.from({ length: 4 + r(25) }, () => {
    const k = r(10);
    if (k === 0) return w.head[r(w.head.length)];
    if (k === 1) return w.row;
    const mark = i % 3 && r(4) === 0 ? MARKS[r(MARKS.length)] : '';
    return `${k < 4 ? '- ' : ''}${w.line[r(w.line.length)]}${mark}${lang === 'hi' ? '।' : '.'}${r(5) ? '' : '  '}`;
  }).join(r(2) ? '\n\n' : '\n');
  const spec = guide(Array.from({ length: 1 + r(9) }, section), { language: lang, faqs: r(2) ? [{ question: w.faq[0], answer: w.faq[1] }] : [] });
  const json = JSON.stringify(spec, null, r(3));
  return [json, `\`\`\`json\n${json}\n\`\`\``, `Here is the guide:\n\`\`\`json\n${json}\n\`\`\`\nDone.`, `  \n${json}\n `][r(4)];
}
const GUIDES = [...Array.from({ length: 100 }, (_, i) => normalGuide(i, 'en')), ...Array.from({ length: 100 }, (_, i) => normalGuide(i, 'hi'))];
test('P-4 identical import result on 200 generated guides (100 English, 100 Hindi)', async () => {
  assert(new Set(GUIDES).size === 200, 'the guides are not 200 different ones');
  let imported = 0;
  let cleaned = 0;
  for (const raw of GUIDES) {
    const a = await old.importGuide(raw);
    const b = await now.importGuide(raw);
    assert(JSON.stringify(a) === JSON.stringify(b) && old.all(raw) === now.all(raw), `a different result for a guide: ${JSON.stringify(a).slice(0, 120)} / ${JSON.stringify(b).slice(0, 120)}`);
    if (a.status === 'IMPORTED') imported++;
    if (/oaicite|†|\[cite|citationReference/.test(raw)) cleaned++;
  }
  assert(imported === 200 && cleaned >= 100, `${imported} imported, ${cleaned} with citation marks`);
  // the hostile pastes get the same answer too (at a size the old code can do)
  for (const [name, make] of Object.entries(HOSTILE)) {
    const raw = make(6000);
    assert(JSON.stringify(await old.importGuide(raw)) === JSON.stringify(await now.importGuide(raw)), `a different result for "${name}"`);
  }
  return `200 imported, ${cleaned} with citation marks; ${Object.keys(HOSTILE).length} hostile pastes answered the same`;
});

// ================================================================ P-5
const PIECES = [' ', '  ', '\t', '\n', '\r', ' ', '(', ')', '[', ']', '{', '}', '](', '[a](', '[](', '"', "'", 'href=', 'HREF = "', "src='", 'url="', '.', ',', ':', 'x', '1', '12', 'क', '【', '】', '†', '【1†', '【1:2†', '【1:', '[oaicite:', '[oaicite:1]', '{index=2}', '{index=', '{z}', ':contentReference[', ':CONTENTReference[oaicite:3]', ':citationReference[', ':sourceReference[a]', '[cite: 1]', '[citation:', 'javascript:x', '```', '```json', '```JSON', '\n```', '<A', '<Aa>', '<Ab ', '<Callout ', '<Callout/', '<ExamTip>', '<Aa/', '<script>'];
function* randomTexts(count) {
  const r = random(7);
  for (let i = 0; i < count; i++) {
    let s = i % 4 === 1 ? '```' : i % 4 === 3 ? '```json' : '';
    for (let k = 1 + r(14); k > 0; k--) s += PIECES[r(PIECES.length)];
    yield i % 3 === 0 ? `${s}\n\`\`\`` : s;
  }
}
const differs = (b, count) => {
  for (const s of randomTexts(count)) if (old.all(s) !== b.all(s)) return s;
  return null;
};
test(`P-5 identical output on ${INPUTS.toLocaleString('en-US')} random hostile inputs; five broken rewrites are caught`, () => {
  const seen = { marks: 0, urls: 0, components: 0, repeated: 0, fences: 0 };
  for (const s of randomTexts(INPUTS)) {
    const a = old.all(s);
    assert(a === now.all(s), `different output for ${JSON.stringify(s)}`);
    const [, marks, scan, json] = JSON.parse(a);
    if (marks.length) seen.marks++;
    if (scan.detectedUrls.length) seen.urls++;
    if (scan.componentsFound.length) seen.components++;
    if ((s.match(/<[A-Z][a-zA-Z0-9]+[\s>/]/g) || []).length > scan.componentsFound.length) seen.repeated++;
    if (s.startsWith('```') && json !== s.trim()) seen.fences++;
  }
  for (const [k, n] of Object.entries(seen)) assert(n >= INPUTS / 500, `only ${n} inputs exercise "${k}"`);
  const C = read(CLEANER);
  const S = read(SCANNER);
  const F = read(FINDER);
  const broken = {
    '3a: the {…} after a mark is left behind': { [CLEANER]: swap(C, 'if (brace !== -1) end = brace + 1;', '') },
    '3b/3c: a run of spaces without a mark is dropped': { [CLEANER]: swap(C, 'mark ?? run', "mark ?? ''") },
    '3a/4a: the finder misses a close right after the opening': { [FINDER]: swap(F, 'text.indexOf(needle, from)', 'text.indexOf(needle, from + 1)') },
    '4a: a link with an empty text counts': { [SCANNER]: swap(S, 'textEnd <= match.index + 1', 'textEnd < match.index + 1') },
    '4b: a repeated component is listed twice': { [SCANNER]: swap(S, 'seenComponents.add(compName);', '') },
  };
  for (const [name, o] of Object.entries(broken)) assert(differs(build(o), 40000) !== null, `control did not fire: ${name}`);
  return `${Object.entries(seen).map(([k, n]) => `${k} ${n}`).join(', ')}; ${Object.keys(broken).length} controls`;
});

// ================================================================ P-6
test('P-6 no regex lookbehind in the cleaner (bundled for the browser)', () => {
  const rule = (s) => assert(!/\(\?<[=!]/.test(s), 'a lookbehind would stop the whole article page in older Safari');
  for (const f of [CLEANER, FINDER]) rule(read(f));
  let fired = false;
  try {
    rule(swap(read(CLEANER), '/[ \\t]+([)\\]])?/g', '/(?<![ \\t])[ \\t]+([)\\]])/g'));
  } catch (e) {
    fired = /lookbehind/.test(e.message);
  }
  assert(fired, 'control did not fire');
});

// ================================================================ G-1
test('G-1 registered in the CI offline list', () => {
  assert(/q KNOWLEDGE-SANITIZER-PERF node scripts\/test_knowledge_sanitizer_perf\.cjs \|\| fail=1/.test(read('.github/workflows/ci-gates.yml')), 'not in ci-gates.yml');
});

(async () => {
  for (const t of pending) await t();
  console.log(`\nKNOWLEDGE-SANITIZER-PERF offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
