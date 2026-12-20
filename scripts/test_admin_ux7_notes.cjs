#!/usr/bin/env node
/**
 * ADMIN-UX-7 · Admin › Exams › Notes (/admin/exams/notes, approved design #142) — offline gate. No network, no DB.
 * Each rule runs on the real source / the real rendered screen AND on a broken copy (negative control: the rule must fire).
 *   N-01 server unchanged: the three note actions (admin guard first), exam-note.service.ts and the paste contract
 *        (lib/lessons/exam-note.ts) are byte-pinned to main; coverage.service.ts / lib/learning/coverage.ts stay pinned by
 *        ADMIN-UX-4 C-01 (and the live EXAM-INTAKE-E2 L-1a)
 *   N-02 the extra reader (services/learning/exam-notes-view.service.ts): "server-only", the admin guard before the
 *        client, reads only (no insert / update / delete / upsert / rpc), every row read paged and ordered (ROW-LIMIT), the
 *        QA run topics left out of the master-tree read
 *   N-03 statuses (pure): Missing · Draft · Published, Hindi "After English" until English is published; one list state
 *        per topic (Draft / Missing / Published); the row button Write / Write Hindi / Open; progress; Exp. Q label
 *   N-04 the list: the shared exam picker; English + Hindi progress; a pill tab per syllabus section with
 *        "published/total"; Missing (default) · Draft · Published · All + search; ONE table (Topic, Exp. Q, English,
 *        Hindi, one row button); high yield first; square 6 px status tags; no primary button
 *   N-05 the editor has NO in-page back link or breadcrumb (rule 134: the path is in the top bar only); its ONE link is
 *        the owner's quiet close icon (top right, aria-label "Close editor", 48 px, no text, not primary) → this exam's
 *        topic list
 *   N-06 one primary per screen: Copy prompt before a paste; "Check & save draft" after one (disabled until then, the
 *        reason shown); a saved draft: "Publish…" (the confirm's own button is in the closed dialog)
 *   N-07 Hindi locked until English is published: the tab refuses, the reason is shown, ?lang=hi falls back to English,
 *        no Hindi paste field; with English published the Hindi field opens; the Hindi prompt carries the published
 *        English note (built in the browser — the action keeps its (examId, nodeId) signature)
 *   N-08 Publish: one confirm with the approved copy; the publish action is called from one place, run only by the
 *        confirm's button
 *   N-09 plain words: no "contract", "EXAM_NOTE", "NODE", "template v1" on the screen (code samples in <pre> aside)
 *   N-10 the page: ?topic must be one of the exam's topics; the English note is the PUBLIC published read; the shared
 *        picker URL contract (?exam=) is unchanged
 *   N-12 D4 crumb: in a topic's editor the page names the top bar's last part with the exam's title (ADMIN-UX-8's
 *        AdminCrumbLabel); never on the list, never the topic name; the editor itself renders no path
 * Run: node scripts/test_admin_ux7_notes.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`  PASS  ${name}${note ? ` — ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${e && e.message ? e.message : e}`);
  }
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
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 60)}" not in the source`), { setup: true });
  return src.replace(a, b);
};

function loader(stubs = {}, overrides = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const file = path.join(ROOT, rel);
    const src = overrides[rel] ?? read(rel);
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const m = new Module(file, module);
    cache.set(rel, m);
    m.filename = file;
    m.paths = Module._nodeModulePaths(path.dirname(file));
    m.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id];
      let t = null;
      if (id.startsWith('@/')) t = id.slice(2);
      else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
      if (t !== null) {
        const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
        if (!cand) throw new Error(`unresolved ${id}`);
        return load(cand);
      }
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const h = React.createElement;

const EDITOR = 'components/admin/lessons/exam-notes-editor.tsx';
const VIEW = 'lib/admin/exam-notes-view.ts';
const READER = 'services/learning/exam-notes-view.service.ts';
const PAGE = 'app/(site)/admin/exams/notes/page.tsx';
const ACTIONS = 'app/(site)/admin/lessons/actions.ts';

/** pinned on main c34883e3 (unchanged by ADMIN-UX-7) — a change here is a server / rule change, not UI */
// RBAC-FIX R-A (owner GO 20 Dec 2026): actions + service re-pinned (guard names its permission) — the only change in both is
// guardAdminAction() → { permission: "lessons.edit" | "lessons.publish" }; the contract is unchanged
const PIN = { actions: '25fdd9dc115659c5', service: 'fbb15a38d7dd72db', contract: '127508e605536258' };
// RBAC-FIX R-A: "admin only" = a key the Staff preset lacks
const STAFF_N = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets.staff.permissions;

const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href, ...p }, children) },
  'next/navigation': { useRouter: () => ({ push() {}, refresh() {}, replace() {} }), usePathname: () => '/admin/exams/notes' },
  'server-only': {},
  '@/app/(site)/learn/actions': { answerQuickCheckAction: async () => ({ success: true }) },
  '@/app/(site)/admin/lessons/actions': {
    examNotePromptAction: async () => ({ success: true, data: { prompt: 'P', templateVersion: 1, templateSource: 'code' } }),
    saveExamNoteDraftAction: async () => ({ success: true, data: { id: 'x', version: 1 } }),
    publishExamNoteAction: async () => ({ success: true, data: { id: 'x' } }),
  },
};

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EXAM = U(900);
const TIERS = ['LOW', 'HIGH_YIELD', 'CORE', null, 'MODERATE', 'HIGH_YIELD'];
const TOPICS = Array.from({ length: 12 }, (_, i) => ({
  nodeId: U(i + 1),
  name: `Topic ${i + 1}`,
  path: `a.${String(i + 1).padStart(3, '0')}`,
  weightageTier: TIERS[i % TIERS.length],
  pathNames: ['Polity', 'Constitution'],
  expMin: i % 3 === 0 ? 2 : null,
  expMax: i % 3 === 0 ? 3 : null,
}));
const SECTIONS = [
  { key: 'general-awareness', title: 'General Awareness', order: 1, nodeIds: TOPICS.slice(0, 8).map((t) => t.nodeId) },
  { key: 'reasoning', title: 'Reasoning', order: 2, nodeIds: TOPICS.slice(8).map((t) => t.nodeId) },
];
const note = (n, language, status, version = 1) => ({ id: U(500 + n * 10 + version + (language === 'hi' ? 5 : 0)), nodeId: U(n), language, version, status, title: `T${n}`, publishedAt: null, updatedAt: '2026-12-14T00:00:00Z' });
const NOTES = [note(1, 'en', 'PUBLISHED'), note(1, 'hi', 'PUBLISHED'), note(2, 'en', 'DRAFT', 2), note(3, 'en', 'PUBLISHED'), note(4, 'en', 'PUBLISHED'), note(4, 'hi', 'DRAFT')];
const PICKER = [{ id: EXAM, title: 'SSC CGL', isActive: true, categoryId: 'c', categoryName: 'SSC', categoryOrder: 1 }];
const ENGLISH = { meta: { title: 'Topic 3 in SSC CGL', summary: 's' }, blocks: [{ id: 'p1', type: 'paragraph', text: 'Asked once a paper.' }] };

function render(props = {}, overrides = {}) {
  const M = loader(STUBS, overrides)(EDITOR);
  return renderToStaticMarkup(
    h(M.ExamNotesEditor, { exams: PICKER, examId: EXAM, topics: TOPICS, sections: SECTIONS, detailsFailed: false, notes: NOTES, topicId: null, initialLang: 'en', english: null, loadError: null, ...props }),
  );
}
const count = (s, re) => (s.match(re) || []).length;
const outsideDialogs = (html) => html.replace(/<dialog[\s\S]*?<\/dialog>/g, '');
const visible = (html) => html.replace(/<pre[\s\S]*?<\/pre>/g, '').replace(/<[^>]+>/g, ' ');
const primaries = (html) => count(outsideDialogs(html), /class="[^"]*\badm-btn-primary\b/g);
const fnOf = (src, name) => (src.match(new RegExp(`^export async function ${name}[\\s\\S]*?\\n}\\n`, 'm')) || [''])[0];

(async () => {
  console.log('ADMIN-UX-7 exam notes (offline)');

  await test('N-01 server unchanged: note actions (admin guard first), exam-note.service and the paste contract byte-pinned', () => {
    const rule = (act, svc, con) => {
      const fns = ['saveExamNoteDraftAction', 'examNotePromptAction', 'publishExamNoteAction'].map((n) => fnOf(act, n));
      for (const f of fns) {
        const key = (f.split('\n')[1] || '').match(/^\s*const __auth = await guardAdminAction\(\{ permission: "([a-z_.]+)" \}\) \/\*[^*]*admin only \*\//);
        assert(key && !STAFF_N.includes(key[1]), 'each note action: the admin guard first');
      }
      assert(sha(fns.join('')) === PIN.actions, `note actions changed (${sha(fns.join(''))})`);
      assert(sha(svc) === PIN.service, `exam-note.service.ts changed (${sha(svc)})`);
      assert(sha(con) === PIN.contract, `lib/lessons/exam-note.ts changed (${sha(con)})`);
    };
    const act = read(ACTIONS);
    const svc = read('services/learning/exam-note.service.ts');
    const con = read('lib/lessons/exam-note.ts');
    rule(act, svc, con);
    fires(() => rule(swap(act, 'export async function publishExamNoteAction(id: string) {\n  const __auth = await guardAdminAction({ permission: "lessons.publish" })', 'export async function publishExamNoteAction(id: string) {\n  const __auth = await guardAdminAction({ permission: "knowledge.publish" })'), svc, con), 'staff allowed to publish');
    fires(() => rule(act, swap(svc, 'fn_exam_note_publish', 'fn_exam_note_publish_now'), con), 'publish rule changed');
    fires(() => rule(act, svc, swap(con, 'EXAM_NOTE_MAX_BLOCKS = 40', 'EXAM_NOTE_MAX_BLOCKS = 80')), 'validation loosened');
    return '3 actions + service + contract';
  });

  await test('N-02 the extra reader: server-only, admin guard first, read only, paged + ordered, QA topics left out', () => {
    const rule = (src) => {
      const c = code(src);
      assert(/^import "server-only";/m.test(c), '"server-only"');
      const g = c.indexOf('await guardAdminAction({ permission: "lessons.edit" })'); // RBAC-FIX R-A: lessons.edit, outside the Staff preset
      assert(!STAFF_N.includes('lessons.edit'), 'lessons.edit is outside the Staff preset');
      const cl = c.indexOf('createAdminServerSupabaseClient()', c.indexOf('export async function loadNoteExtras'));
      assert(g > 0 && cl > g && /if \(!auth\.ok\) return/.test(c), 'the admin guard before the service client');
      assert(!/\.(insert|update|delete|upsert|rpc)\(/.test(c), 'reads only (no insert / update / delete / upsert / rpc)');
      const pages = count(c, /pageAll</g);
      assert(pages === 2 && count(c, /\.order\("id"\)\s*\.range\(from, to\)/g) === 2 && /tree\.truncated/.test(c) && /units\.truncated/.test(c), 'every row read paged, ordered, a cut read fails');
      assert(/from\("canonical_taxonomy_nodes"\)\.select\("id, parent_id, name"\)\.not\("slug", "like", QA_RUN_SLUG_LIKE\)/.test(c), 'QA run topics left out');
    };
    const src = read(READER);
    rule(src);
    fires(() => rule(swap(src, 'if (!auth.ok) return', 'if (false) return')), 'guard ignored');
    fires(() => rule(swap(src, 'const c = createAdminServerSupabaseClient();', 'const c = createAdminServerSupabaseClient(); void c.from("exam_node_notes").delete();')), 'a write');
    fires(() => rule(swap(src, '.not("slug", "like", QA_RUN_SLUG_LIKE)', '')), 'QA filter dropped');
    fires(() => rule(swap(src, 'if (units.error || units.truncated)', 'if (units.error)')), 'cut read shown');
    return 'read only';
  });

  await test('N-03 statuses, list state, row button, progress, Exp. Q (pure)', () => {
    const V = loader({})(VIEW);
    const st = (n) => V.notesFor(U(n), NOTES);
    assert(st(1).en.status === 'published' && st(1).hi.status === 'published' && V.listState(st(1)) === 'published' && V.rowAction(st(1)).label === 'Open', 'both published');
    assert(st(2).en.status === 'draft' && st(2).hi.status === 'after-english' && V.listState(st(2)) === 'draft' && V.rowAction(st(2)).label === 'Open', 'EN draft → Hindi after English');
    assert(st(3).en.status === 'published' && st(3).hi.status === 'missing' && V.listState(st(3)) === 'missing' && V.rowAction(st(3)).label === 'Write Hindi' && V.rowAction(st(3)).lang === 'hi', 'EN published, no Hindi');
    assert(st(4).hi.status === 'draft' && V.listState(st(4)) === 'draft' && V.rowAction(st(4)).lang === 'hi', 'Hindi draft');
    assert(st(5).en.status === 'missing' && st(5).hi.status === 'after-english' && V.listState(st(5)) === 'missing' && V.rowAction(st(5)).label === 'Write', 'nothing yet');
    const p = V.progress(TOPICS, NOTES, 'en');
    assert(p.published === 3 && p.drafts === 1 && p.total === 12, `EN progress ${JSON.stringify(p)}`);
    const q = V.progress(TOPICS, NOTES, 'hi');
    assert(q.published === 1 && q.drafts === 1, `HI progress ${JSON.stringify(q)}`);
    const c = V.filterCounts(TOPICS, NOTES);
    assert(c.missing + c.draft + c.published === c.all && c.draft === 2 && c.published === 1, `exclusive states ${JSON.stringify(c)}`);
    assert(V.expLabel({ expMin: 2, expMax: 3 }) === '2–3' && V.expLabel({ expMin: null, expMax: 4 }) === '4' && V.expLabel({ expMin: null, expMax: null }) === '—', 'Exp. Q label');
    const sorted = V.sortTopics(TOPICS).map((t) => t.weightageTier);
    assert(sorted[0] === 'HIGH_YIELD' && sorted[1] === 'HIGH_YIELD' && sorted.indexOf(null) === sorted.length - 2, `high yield first ${sorted}`);
    fires(() => {
      const B = loader({}, { [VIEW]: swap(read(VIEW), 'if (!en.published && hi.status === "missing") hi.status = "after-english";', '') })(VIEW);
      assert(B.notesFor(U(5), NOTES).hi.status === 'after-english', 'after english');
    }, 'Hindi not marked After English');
    return '5 topic states';
  });

  await test('N-04 the list: picker, progress ×2, section tabs "published/total", 4 filters (Missing default) + search, one table, square tags, no primary', () => {
    const rule = (html) => {
      assert(/data-notes-picker=""/.test(html) && /data-exam-picker|role="combobox"|<select|data-picker/.test(html), 'the shared exam picker');
      assert(/data-notes-progress="en"/.test(html) && /data-notes-progress="hi"/.test(html) && count(html, /role="progressbar"/g) === 2, 'English + Hindi progress');
      assert(/role="tablist" aria-label="Syllabus sections"/.test(html) && /General Awareness<span[^>]*data-pill-count=""[^>]*>3\/8</.test(html) && /Reasoning<span[^>]*data-pill-count=""[^>]*>0\/4</.test(html), 'section pills with published/total');
      const chips = [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*data-filter="(\w+)"/g)].map((m) => `${m[2]}:${m[1]}`);
      assert(chips.join(',') === 'missing:true,draft:false,published:false,all:false', `filters ${chips}`);
      assert(/type="search"[^>]*data-notes-search=""/.test(html), 'search');
      assert(count(html, /<table/g) === 1, 'one table');
      const heads = [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
      assert(heads.join('|') === 'Topic|Exp. Q|English|Hindi|Action', `columns ${heads}`);
      const rows = [...html.matchAll(/data-notes-row="([^"]+)"/g)].map((m) => m[1]);
      const tier = (id) => TOPICS.find((t) => t.nodeId === id).weightageTier;
      assert(rows.length > 0 && tier(rows[0]) === 'HIGH_YIELD', 'high yield first');
      assert(count(html, /data-row-action="/g) === rows.length, 'one row button per row');
      assert(count(html, /data-row-action-phone="/g) === rows.length && count(html, /data-notes-row-phone=""/g) === rows.length, 'phone: statuses + the row button under each topic');
      assert(count(html, /<td class="hidden [^"]*sm:table-cell[^"]*"/g) === rows.length * 4, 'phone: Exp. Q, English, Hindi and button columns from sm only (no sideways table)');
      for (const m of html.matchAll(/<span class="([^"]*)" data-note-status=/g)) assert(/\brounded-badge\b/.test(m[1]) && !/rounded-full/.test(m[1]), 'status tags: square 6 px');
      assert(/data-high-yield=""/.test(html) && /data-notes-path=""[^>]*>Polity › Constitution</.test(html), 'High yield tag + path line');
      assert(primaries(html) === 0, `primary buttons on the list: ${primaries(html)}`);
    };
    const html = render();
    rule(html);
    fires(() => rule(render({}, { [EDITOR]: swap(read(EDITOR), 'useState<NotesFilter>("missing")', 'useState<NotesFilter>("all")') })), 'All as default');
    fires(() => rule(render({}, { [EDITOR]: swap(read(EDITOR), '<td className="hidden px-3 py-3 text-right align-top sm:table-cell sm:px-4">', '<td className="px-3 py-3 text-right align-top sm:px-4">') })), 'button column on phones');
    fires(() => rule(render({}, { [EDITOR]: swap(read(EDITOR), 'cn(TAG, STATUS_TONE[status])', 'cn(TAG, STATUS_TONE[status], "rounded-full")') })), 'round status tags');
    fires(() => rule(render({}, { [EDITOR]: swap(read(EDITOR), 'className={cn(btnSecondary, "adm-btn-sm h-10")} data-row-action', 'className={cn(btnPrimary, "adm-btn-sm h-10")} data-row-action') })), 'row buttons primary');
    return 'list';
  });

  const editorEn = (o = {}, ov = {}) => render({ topicId: U(5), ...o }, ov);

  await test('N-05 the editor: no back link / breadcrumb; one quiet close icon (×, "Close editor", 48 px) → this exam\'s list; H1 = topic; meta', () => {
    const rule = (html) => {
      const links = [...outsideDialogs(html).matchAll(/<a\s[^>]*>[\s\S]*?<\/a>/g)].map((m) => m[0]);
      assert(links.length === 1, `exactly one link on the editor screen (the close icon), found ${links.length}`);
      const close = links[0];
      assert(/aria-label="Close editor"/.test(close) && /data-close-editor=""/.test(close), 'the link is the close icon');
      assert(new RegExp(`href="/admin/exams/notes\\?exam=${EXAM}"`).test(close), 'close → this exam\'s topic list (no topic)');
      assert(/\bsize-12\b/.test(close) && /\badm-btn-icon\b/.test(close) && !/adm-btn-primary/.test(close), '48 px quiet icon button, not primary');
      assert(!/<a\s[^>]*>[^<]*[A-Za-z][^<]*</.test(close.replace(/<svg[\s\S]*?<\/svg>/g, '')), 'no visible text in the close icon');
      assert(html.indexOf('data-close-editor') < html.indexOf('data-note-lang'), 'top of the editor (header)');
      assert(!/Back to|← |breadcrumb/i.test(visible(html)) && !/aria-label="Breadcrumb"/.test(html), 'no back text / breadcrumb');
      assert(/<h1[^>]*>Topic 5<\/h1>/.test(html), 'H1 = topic name');
      assert(/data-note-meta=""[^>]*>SSC CGL · General Awareness › Polity › Constitution<\/p>/.test(html), 'meta line');
      assert(!/data-notes-picker/.test(html), 'no picker in the editor');
    };
    const html = editorEn();
    rule(html);
    fires(() => rule(editorEn({}, { [EDITOR]: swap(read(EDITOR), '<StepBar step={step} />', '<Link href="/admin/exams/notes">Back to notes</Link>\n        <StepBar step={step} />') })), 'back link added');
    fires(() => rule(editorEn({}, { [EDITOR]: swap(read(EDITOR), 'href={notesHref(examId)}\n            aria-label="Close editor"', 'href="/admin/exams/notes"\n            aria-label="Close editor"') })), 'close icon loses the exam');
    fires(() => rule(editorEn({}, { [EDITOR]: swap(read(EDITOR), 'inline-flex size-12 shrink-0 items-center justify-center rounded-full text-cl-slate', 'inline-flex size-8 shrink-0 items-center justify-center rounded-full text-cl-slate') })), 'close icon under 48 px');
    fires(() => rule(editorEn({}, { [EDITOR]: swap(read(EDITOR), '<X aria-hidden="true" className="size-5" />', 'Back to the list') })), 'close icon turned into a text back link');
    assert(/data-note-meta=""[^>]*>SSC CGL · General Awareness › Polity › Constitution · Exp. Q 2–3</.test(render({ topicId: U(1) })), 'Exp. Q in the meta');
    return 'no back link';
  });

  await test('N-06 one primary per screen: Copy prompt first; Check & save draft disabled with its reason; a draft → Publish…', () => {
    const write = (html) => {
      assert(primaries(html) === 1, `primaries ${primaries(html)}`);
      assert(/class="[^"]*adm-btn-primary[^"]*"[^>]*data-copy-exam-note-prompt=""/.test(outsideDialogs(html)), 'Copy prompt is the primary before a paste');
      assert(/<button[^>]*disabled=""[^>]*aria-describedby="note-save-reason"[^>]*data-check-save=""/.test(html) && /id="note-save-reason"[^>]*>Paste the answer in step 2 first\./.test(html), 'Check & save draft disabled, reason shown');
      assert(['copy', 'paste', 'save'].every((s) => html.includes(`data-step="${s}"`)), 'three step cards');
      assert(/data-step-item="0"[^>]*>|aria-current="step" data-step-item="0"/.test(html) && /Write<\/span>/.test(html) && /Draft saved<\/span>/.test(html) && /Published<\/span>/.test(html), 'step bar');
      assert(/Show full prompt/.test(html) && /What the answer should look like/.test(html), 'the two folds');
    };
    const html = editorEn();
    write(html);
    fires(() => write(editorEn({}, { [EDITOR]: swap(read(EDITOR), 'className={hasText ? btnPrimary : btnSecondary}', 'className={btnPrimary}') })), 'two primaries');
    fires(() => write(editorEn({}, { [EDITOR]: swap(read(EDITOR), "disabled={check.busy || pending || !hasText}", 'disabled={check.busy || pending}') })), 'save enabled without text');
    const draft = (h2) => {
      assert(/data-note-draft=""/.test(h2) && />Draft saved \(version 2\)</.test(h2), 'Draft saved (version N)');
      assert(!/data-student-preview/.test(h2), 'an earlier draft: no preview');
      assert(primaries(h2) === 1 && /class="[^"]*adm-btn-primary[^"]*"[^>]*data-publish-open=""[^>]*>Publish…</.test(outsideDialogs(h2)), 'Publish… the one primary');
      assert(/data-replace-answer=""[^>]*>Replace answer</.test(h2) && !/class="[^"]*adm-btn-primary[^"]*"[^>]*data-replace-answer/.test(h2), 'Replace answer secondary');
      assert(/data-note-status="draft"/.test(h2), 'status tag Draft');
    };
    const d = render({ topicId: U(2) });
    draft(d);
    fires(() => draft(render({ topicId: U(2) }, { [EDITOR]: swap(read(EDITOR), 'className={btnSecondary} onClick={() => setReplacing((x) => ({ ...x, [lang]: true }))}', 'className={btnPrimary} onClick={() => setReplacing((x) => ({ ...x, [lang]: true }))}') })), 'two primaries on the draft');
    return 'write + draft';
  });

  await test('N-07 Hindi locked until English is published; ?lang=hi falls back; open with English published; the Hindi prompt carries the English note', () => {
    const locked = (html) => {
      assert(/data-hindi-locked=""/.test(html) && /data-hindi-reason=""[^>]*>Hindi opens once the English note is published/.test(html), 'locked tab + reason');
      assert(/id="note-lang-en"[^>]*aria-selected="true"|aria-selected="true"[^>]*id="note-lang-en"/.test(html) || /role="tab" id="note-lang-en" aria-selected="true"/.test(html), 'English selected');
      assert(!/id="note-paste-hi"/.test(html) && /id="note-paste"/.test(html), 'no Hindi paste field');
    };
    const l = render({ topicId: U(5), initialLang: 'hi' });
    locked(l);
    fires(() => locked(render({ topicId: U(5), initialLang: 'hi' }, { [EDITOR]: swap(read(EDITOR), 'initialLang === "hi" && !hindiLocked ? "hi" : "en"', 'initialLang') })), '?lang=hi opens a locked Hindi');
    const open = render({ topicId: U(3), initialLang: 'hi', english: ENGLISH });
    assert(!/data-hindi-locked/.test(open) && /id="note-paste-hi" lang="hi" data-content-field="exam-note-json"/.test(open) && /role="tab" id="note-lang-hi" aria-selected="true"/.test(open), 'Hindi open once English is published');
    const ed = code(read(EDITOR));
    const rule = (src) => {
      assert(/if \(k === "hi" && hindiLocked\) return;/.test(src), 'the locked tab refuses');
      assert(/lang === "hi" \? \(english \? hindiPrompt\(base, english, EXAM_NOTE_CONTRACT\) : null\) : base/.test(src), 'the Hindi prompt = prompt + published English note');
      assert(count(src, /examNotePromptAction\(examId, nodeId\)/g) === 2, 'the action keeps its (examId, nodeId) signature');
    };
    rule(ed);
    fires(() => rule(swap(ed, 'if (k === "hi" && hindiLocked) return;', '')), 'locked tab selectable');
    fires(() => rule(swap(ed, 'english ? hindiPrompt(base, english, EXAM_NOTE_CONTRACT) : null', 'base')), 'Hindi prompt without English');
    const V = loader({})(VIEW);
    const p = V.hindiPrompt('BASE', ENGLISH, 'EXAM_NOTE v1');
    assert(p.startsWith('BASE') && p.includes('"text": "Asked once a paper."') && p.includes('PUBLISHED ENGLISH NOTE:') && /Hindi/.test(p), 'hindiPrompt content');
    return 'locked / open / prompt';
  });

  await test('N-08 Publish: one confirm with the approved copy; the action called from one place, only by the confirm', () => {
    const rule = (src, html) => {
      assert(count(src, /publishExamNoteAction\(/g) === 1 && /const publish = \(\) =>\s*start\(async \(\) => \{\s*const row = state\[lang\]\.draft;/.test(src), 'one call site');
      assert(count(src, /onClick=\{publish\}/g) === 1 && /onClick=\{publish\}[^>]*data-publish-go=""/.test(src), 'run only by the confirm button');
      assert(/data-publish-open=""/.test(src) && /onClick=\{\(\) => setConfirm\(true\)\}[^>]*data-publish-open/.test(src), '"Publish…" only opens the confirm');
      assert(/<dialog[\s\S]*Students will see this note on the topic page\.[\s\S]*data-publish-go=""[\s\S]*<\/dialog>/.test(html), 'the approved confirm copy');
    };
    const src = code(read(EDITOR));
    const html = render({ topicId: U(2) });
    rule(src, html);
    fires(() => rule(swap(src, 'onClick={() => setConfirm(true)}', 'onClick={publish}'), html), 'publish without confirm');
    fires(() => rule(src, render({ topicId: U(2) }, { [VIEW]: swap(read(VIEW), 'Students will see this note on the topic page.', 'Publish now?') })), 'confirm copy changed');
    return 'confirm';
  });

  await test('N-09 plain words: no contract / EXAM_NOTE / NODE / template v1 on the screen', () => {
    const rule = (html) => {
      const t = visible(outsideDialogs(html));
      assert(!/\bcontract\b|EXAM_NOTE|\bNODE\b|template v\d/i.test(t), `code words on the screen: ${(t.match(/.{0,30}(\bcontract\b|EXAM_NOTE|\bNODE\b|template v\d).{0,30}/i) || [''])[0]}`);
    };
    for (const html of [render(), editorEn(), render({ topicId: U(2) }), render({ topicId: U(3), initialLang: 'hi', english: ENGLISH })]) rule(html);
    fires(() => rule(editorEn({}, { [EDITOR]: swap(read(EDITOR), 'The AI chat’s answer (English)', 'English note JSON (contract EXAM_NOTE v1)') })), 'contract label back');
    return '4 screens';
  });

  await test('N-10 the page: ?topic checked against the exam\'s topics; English = the public published read; picker URL unchanged', () => {
    const rule = (src) => {
      const c = code(src);
      // RBAC-FIX R-A: admin only = lessons.edit, a key the Staff preset lacks
      assert(/await requireAdminPage\(\{ permission: "lessons\.edit", path: "\/admin\/exams\/notes" \}\);/.test(c) && !STAFF_N.includes('lessons.edit') && c.indexOf('requireAdminPage') < c.indexOf('loadNoteExtras('), 'the page guard first');
      assert(/const \{ exam \} = await searchParams;/.test(c), 'the ?exam= contract');
      assert(/const topicId = topic && topics\.some\(\(t\) => t\.nodeId === topic\) \? topic : null;/.test(c), '?topic must be a topic of the exam');
      assert(/getPublishedExamNote\(selectedId, topicId, "en"\)/.test(c) && /english\.language === "en"/.test(c), 'the published English note (public read)');
    };
    const src = read(PAGE);
    rule(src);
    fires(() => rule(swap(src, 'topic && topics.some((t) => t.nodeId === topic) ? topic : null', 'topic ?? null')), 'unchecked ?topic');
    fires(() => rule(swap(src, 'english.language === "en"', 'english')), 'Hindi fallback taken as English');
    return 'page';
  });

  await test('N-12 D4 crumb: the editor names the top bar\'s last part with the exam (AdminCrumbLabel); not on the list; no in-page path', () => {
    const rule = (src, editorHtml) => {
      const c = code(src);
      assert(/import \{ AdminCrumbLabel \} from "@\/components\/admin\/admin-crumb-label";/.test(c), 'ADMIN-UX-8\'s crumb label (no copy)');
      assert((c.match(/<AdminCrumbLabel\b/g) || []).length === 1 && /\{crumbExam && <AdminCrumbLabel label=\{crumbExam\} \/>\}/.test(c), 'one crumb label, set from crumbExam');
      assert(/const crumbExam = topicId \? \(list\.find\(\(e\) => e\.id === selectedId\)\?\.title \?\? null\) : null;/.test(c), 'the exam\'s title, only with a topic open (the list keeps Exams / Notes)');
      assert(!/aria-label="Breadcrumb"|data-breadcrumb/i.test(editorHtml) && !/Exams \/ Notes/.test(visible(editorHtml)), 'the editor renders no path of its own');
      assert(!/AdminCrumbLabel|crumb/i.test(code(read(EDITOR)).replace(/\/\/.*$/gm, '')), 'the client editor does not set the crumb');
    };
    const src = read(PAGE);
    const html = editorEn();
    rule(src, html);
    fires(() => rule(swap(src, 'const crumbExam = topicId ? (list.find((e) => e.id === selectedId)?.title ?? null) : null;', 'const crumbExam = list.find((e) => e.id === selectedId)?.title ?? null;'), html), 'crumb on the list too');
    fires(() => rule(swap(src, 'list.find((e) => e.id === selectedId)?.title ?? null', 'topics.find((t) => t.nodeId === topicId)?.name ?? null'), html), 'topic name instead of the exam');
    fires(() => rule(swap(src, '{crumbExam && <AdminCrumbLabel label={crumbExam} />}', ''), html), 'no crumb label');
    fires(() => rule(src, html.replace('<h1', '<nav aria-label="Breadcrumb"><ol><li>Exams</li></ol></nav><h1')), 'in-page path');
    return 'exam name in the top bar';
  });

  await test('N-11 the screenshot fixture: fixture builds only, a 404 on production, no server read; prod-smoke checks the 404; the page never passes initialSaved', () => {
    const FX = 'app/(notes-fixture)/dev/notes-fixture/page.fixture.tsx';
    const rule = (fx, page, smoke) => {
      assert(fs.existsSync(path.join(ROOT, FX)) && fs.existsSync(path.join(ROOT, 'app/(notes-fixture)/layout.fixture.tsx')), '.fixture.tsx files only');
      assert(!fs.readdirSync(path.join(ROOT, 'app/(notes-fixture)'), { recursive: true }).some((f) => /\.(tsx|ts)$/.test(f) && !/\.fixture\.tsx$/.test(f)), 'no non-fixture route file');
      assert(/if \(process\.env\.VERCEL_ENV === "production" \|\| process\.env\.EXAM_UX_FIXTURE !== "1"\) notFound\(\);/.test(fx), 'a 404 unless EXAM_UX_FIXTURE=1, never on production');
      assert(!/supabase|@\/services\/|createAdmin|createPublic|fetch\(/i.test(code(fx)), 'no server read');
      assert(!/initialSaved/.test(page), 'the page never passes initialSaved');
      assert(/get\('\/dev\/notes-fixture'\)/.test(smoke) && /fx\.status === 404 && !\/data-notes-fixture\|data-notes-list\//.test(smoke), 'prod-smoke: anon 404');
    };
    const fx = read(FX);
    const page = read(PAGE);
    const smoke = read('scripts/smoke/anonymous-smoke.cjs');
    rule(fx, page, smoke);
    fires(() => rule(swap(fx, 'process.env.VERCEL_ENV === "production" || ', ''), page, smoke), 'served on production');
    fires(() => rule(fx, swap(page, 'loadError={', 'initialSaved={undefined}\n      loadError={'), smoke), 'page passes initialSaved');
    fires(() => rule(fx, page, swap(smoke, "get('/dev/notes-fixture')", "get('/dev/other')")), 'smoke check gone');
    return 'fixture';
  });

  console.log(`\nADMIN-UX-7 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
