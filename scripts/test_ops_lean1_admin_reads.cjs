#!/usr/bin/env node
/**
 * OPS-LEAN-1-ADMIN-READS gate (OPS-LEAN-1 B4 + B5, owner 2026-12-08) — offline, no network, no DB.
 * Two admin reads cut their egress; the visible data stays the same.
 *   B4 /admin/exams/knowledge drafts list (AdminExamKnowledgeService.getDraftsList): the list no longer selects the
 *      whole structured_payload of every draft row — only the two JSON paths it shows (contextHash, metadata.title, via
 *      PostgREST `->`, which keeps the JSON type). The full payload loads for ONE draft when it is opened
 *      (getDocumentDetail, `select('*')` + .eq('id') + .single()), behind the same server-side guardAdminAction.
 *   B5 /admin/questions (AdminService.getAdminQuestionsWithHierarchy): only the CURRENT question version is embedded
 *      (.eq("question_versions.is_current", true) on the embed — not !inner, so no question drops out). A question with
 *      no current version (a never-published draft) gets its versions read separately, in version order, so it shows
 *      what it showed before.
 * Checks (the real TS services are transpiled with typescript and run against a fake Supabase query builder that honours
 * select / embeds / JSON paths / eq / in / not-like / order / range / single and records every query):
 *   B4-1 the list select has no whole structured_payload (nor *): only the two allowed JSON paths
 *   B4-2 list output deep-equals the FROZEN old getDraftsList (old select + old mapping) on a fixture, for every filter
 *   B4-3 the list response is smaller (bytes) than the old one
 *   B4-4 the single-draft loader selects * (incl. structured_payload) for one row (.eq('id', versionId).single())
 *   B4-5 the single-draft action and the list action keep their server-side guardAdminAction (source pin)
 *   B5-1 the page data (questions, taxonomy, KPIs) deep-equals the FROZEN old algorithm on a QA fixture (several
 *        questions, multi-version incl. non-current, options, answers, drafts without a current version, 320 drafts
 *        to exercise chunking)
 *   B5-2 the question query filters the embed to is_current = true (recorded by the fake), no !inner
 *   B5-3 fewer version rows and fewer bytes than the old read
 *   B5-4 versions of questions WITHOUT a current version are read only for those questions, chunked, in version order
 *   B5-5 documented: where the old embed order put a NON-current version first (order was never specified), the new
 *        page shows the current version — differences limited to version fields
 *   N    negative controls: each broken variant makes its check FAIL
 * Run: node scripts/test_ops_lean1_admin_reads.cjs
 */
const fs = require('fs');
const path = require('path');
const util = require('util');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const REL = {
  svc: 'services/admin.service.ts',
  ek: 'services/exam-knowledge/admin-exam-knowledge.service.ts',
  act: 'actions/admin-exam-knowledge.actions.ts',
};
const SRC = { svc: read(REL.svc), ek: read(REL.ek), act: read(REL.act) };

let passed = 0;
let failed = 0;
const results = [];
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
const mut = (src, from, to) => {
  if (!src.includes(from)) throw new Error(`mutation anchor missing: ${from.slice(0, 80)}`);
  return src.replace(from, to);
};

// ------------------------------------------------------------------ deep-equal with the first differing path
function firstDiff(a, b, p = '$') {
  if (util.isDeepStrictEqual(a, b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const d = firstDiff(a[k], b[k], `${p}.${k}`);
      if (d) return d;
    }
  }
  return `${p}: ${JSON.stringify(a)?.slice(0, 160)} !== ${JSON.stringify(b)?.slice(0, 160)}`;
}
const assertDeepEqual = (a, b, label) => {
  const d = firstDiff(a, b);
  assert(!d, `${label} differs at ${d}`);
};

// ------------------------------------------------------------------ TS loader (stubs every import but the pure helpers)
function deepStub(name) {
  const fn = function () {
    return deepStub(`${name}()`);
  };
  return new Proxy(fn, {
    get(t, k) {
      if (k === '__esModule') return true;
      if (k === 'then') return undefined;
      if (typeof k === 'symbol') return t[k];
      return deepStub(`${name}.${String(k)}`);
    },
  });
}
let CURRENT_FAKE = null;
const STUBS = {
  '@/lib/supabase/server': {
    createAdminServerSupabaseClient: () => CURRENT_FAKE,
    createServerSupabaseClient: async () => CURRENT_FAKE,
  },
  '@/lib/qa/fixtures': { QA_RUN_SLUG_LIKE: 'qa-run-%' },
};
const REAL = new Set(['lib/supabase/page-all.ts', 'lib/questions/answer-key.ts', 'lib/questions/past-paper.ts']);
function loadTs(rel, src) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? read(rel), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m.require = (id) => {
    if (Object.prototype.hasOwnProperty.call(STUBS, id)) return STUBS[id];
    let t = null;
    if (id.startsWith('@/')) t = id.slice(2);
    else if (id.startsWith('./') || id.startsWith('../')) t = path.relative(ROOT, path.resolve(path.dirname(file), id)).split(path.sep).join('/');
    if (t !== null) {
      const cand = [`${t}.ts`, `${t}.tsx`, `${t}/index.ts`].find((c) => fs.existsSync(path.join(ROOT, c)));
      if (cand && REAL.has(cand)) return loadTs(cand);
      return deepStub(id);
    }
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}

// ------------------------------------------------------------------ fake Supabase (PostgREST subset) over a fixture DB
/** parse a PostgREST select string into [{ alias, name, path, children }] */
function parseSelect(s) {
  let i = 0;
  function list() {
    const out = [];
    for (;;) {
      while (i < s.length && /[\s,]/.test(s[i])) i++;
      if (i >= s.length || s[i] === ')') return out;
      let tok = '';
      while (i < s.length && !/[,()]/.test(s[i])) tok += s[i++];
      tok = tok.trim();
      const colon = tok.indexOf(':');
      const alias = colon >= 0 ? tok.slice(0, colon).trim() : null;
      const rest = colon >= 0 ? tok.slice(colon + 1).trim() : tok;
      if (s[i] === '(') {
        i++;
        const children = list();
        if (s[i] !== ')') throw new Error(`select: unclosed embed ${tok}`);
        i++;
        const name = rest.split('!')[0].trim();
        const hint = rest.split('!').slice(1).map((x) => x.trim()).find((x) => x && x !== 'inner') || null;
        out.push({ alias: alias || name, name, hint, inner: /!inner\b/.test(rest), children });
      } else {
        const parts = rest.split('->').map((x) => x.trim());
        out.push({ alias: alias || parts[parts.length - 1], name: parts[0], path: parts.slice(1), children: null });
      }
    }
  }
  const r = list();
  if (i < s.length) throw new Error(`select: stray ) at ${i}`);
  return r;
}

/** relations: parent table → embed (table) → { one: fk on parent } | { many: fk on child } */
const REL_MAP = {
  questions: { canonical_taxonomy_nodes: { one: 'canonical_topic_id' }, 'canonical_taxonomy_nodes!questions_subtopic_id_node_fkey': { one: 'subtopic_id' }, question_versions: { many: 'question_id' }, question_sources: { many: 'question_id' } },
  question_versions: { question_options: { many: 'version_id' }, question_answers: { oneChild: 'version_id' }, question_version_authoring: { oneChild: 'version_id' }, mock_questions: { many: 'question_version_id' } },
  exams: { exam_categories: { one: 'category_id' } },
  exam_doc_versions: { exam_knowledge_documents: { one: 'document_id' } },
  exam_knowledge_documents: { exams: { one: 'exam_id' }, exam_cycles: { one: 'exam_cycle_id' } },
  exam_patterns: { exam_cycles: { one: 'exam_cycle_id' } },
  exam_cycles: { exams: { one: 'exam_id' } },
  pattern_sections: { exam_patterns: { one: 'pattern_id' } },
  mock_tests: { mock_templates: { one: 'template_id' } },
  mock_templates: { exams: { one: 'exam_id' }, exam_patterns: { one: 'pattern_id' } },
};

function makeFake(db, opts = {}) {
  const calls = [];
  const versionOrder = opts.versionOrder || 'currentFirst';
  const sortVersions = (vs) => {
    const asc = [...vs].sort((a, b) => a.version_number - b.version_number);
    if (versionOrder === 'ascending') return asc;
    return [...asc.filter((v) => v.is_current === true), ...asc.filter((v) => v.is_current !== true)];
  };
  const jsonPath = (v, p) => {
    let cur = v;
    for (const k of p) {
      if (cur === null || typeof cur !== 'object' || Array.isArray(cur) || !(k in cur)) return null;
      cur = cur[k];
    }
    return cur === undefined ? null : cur;
  };
  function project(table, row, fields, embedEqs, prefix) {
    const out = {};
    for (const f of fields) {
      if (!f.children) {
        if (f.name === '*') {
          Object.assign(out, JSON.parse(JSON.stringify(row)));
          continue;
        }
        if (!(f.name in row)) throw new Error(`select: column ${table}.${f.name} does not exist`);
        out[f.alias] = f.path.length ? jsonPath(row[f.name], f.path) : row[f.name];
        continue;
      }
      // ADMIN-UX-11: a hinted embed (alias:table!fkey) resolves by its hint first (questions has two FKs to the nodes)
      const rel = (f.hint && (REL_MAP[table] || {})[`${f.name}!${f.hint}`]) || (REL_MAP[table] || {})[f.name];
      if (!rel) throw new Error(`select: no relation ${table} → ${f.name}`);
      const key = prefix ? `${prefix}.${f.alias}` : f.alias;
      const filt = (r) => (embedEqs[key] || []).every(([c, v]) => r[c] === v);
      if (rel.one) {
        const child = (db[f.name] || []).find((r) => r.id === row[rel.one]) || null;
        out[f.alias] = child && filt(child) ? project(f.name, child, f.children, embedEqs, key) : null;
      } else if (rel.oneChild) {
        const child = (db[f.name] || []).find((r) => r[rel.oneChild] === row.id) || null;
        out[f.alias] = child && filt(child) ? project(f.name, child, f.children, embedEqs, key) : null;
      } else {
        let kids = (db[f.name] || []).filter((r) => r[rel.many] === row.id);
        if (f.name === 'question_versions') kids = sortVersions(kids);
        out[f.alias] = kids.filter(filt).map((k) => project(f.name, k, f.children, embedEqs, key));
      }
    }
    return out;
  }
  function from(table) {
    const q = { table, select: null, eqs: [], embedEqs: {}, ins: [], nots: [], orders: [], range: null, single: false };
    const exec = () => {
      const fields = parseSelect(q.select || '*');
      let rows = (db[table] || []).filter((r) => q.eqs.every(([c, v]) => r[c] === v));
      rows = rows.filter((r) => q.ins.every(([c, vs]) => vs.includes(r[c])));
      rows = rows.filter((r) => q.nots.every(([c, op, pat]) => {
        if (op !== 'like') throw new Error(`fake: not ${op}`);
        const re = new RegExp(`^${pat.split('%').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
        return !re.test(String(r[c]));
      }));
      if (q.orders.length) {
        rows = [...rows].sort((a, b) => {
          for (const [c, asc] of q.orders) {
            if (a[c] < b[c]) return asc ? -1 : 1;
            if (a[c] > b[c]) return asc ? 1 : -1;
          }
          return 0;
        });
      }
      if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1);
      let data = rows.map((r) => project(table, r, fields, q.embedEqs, ''));
      let error = null;
      if (q.single) {
        error = data.length === 1 ? null : { message: 'not single' };
        data = data[0] ?? null;
      }
      const countVersions = (x) => {
        if (Array.isArray(x)) return x.reduce((n, y) => n + countVersions(y), 0);
        if (!x || typeof x !== 'object') return 0;
        return Object.entries(x).reduce((n, [k, v]) => n + (k === 'question_versions' && Array.isArray(v) ? v.length : 0) + countVersions(v), 0);
      };
      calls.push({
        table, select: q.select, eqs: q.eqs, embedEqs: q.embedEqs, ins: q.ins, orders: q.orders, range: q.range,
        rows: Array.isArray(data) ? data.length : data ? 1 : 0,
        versionRows: table === 'question_versions' ? (Array.isArray(data) ? data.length : 1) : countVersions(data),
        bytes: Buffer.byteLength(JSON.stringify(data)),
      });
      return { data, error };
    };
    const b = {
      select(s) { q.select = s; return b; },
      eq(c, v) {
        if (c.includes('.')) {
          const i = c.lastIndexOf('.');
          (q.embedEqs[c.slice(0, i)] ||= []).push([c.slice(i + 1), v]);
        } else q.eqs.push([c, v]);
        return b;
      },
      in(c, vs) { q.ins.push([c, vs]); return b; },
      not(c, op, v) { q.nots.push([c, op, v]); return b; },
      order(c, o) { q.orders.push([c, !(o && o.ascending === false)]); return b; },
      range(f, t) { q.range = [f, t]; return b; },
      single() { q.single = true; return b; },
      then(res, rej) { try { return Promise.resolve(exec()).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); } },
    };
    return b;
  }
  return { from, calls };
}

// ------------------------------------------------------------------ B5 fixture (QA data, no real content)
function b5Fixture() {
  const db = {
    exams: [
      { id: 'ex-1', title: 'QA Exam One', slug: 'qa-exam-one', category: 'SSC', is_active: true, require_subtopic_on_publish: true, category_id: 'cat-1' },
      { id: 'ex-2', title: 'QA Exam Two', slug: 'qa-exam-two', category: 'BANK', is_active: false, require_subtopic_on_publish: false, category_id: null },
    ],
    exam_categories: [{ id: 'cat-1', name: 'QA Category', display_order: 3, is_internal: false }],
    question_version_authoring: [],
    mock_questions: [],
    exam_cycles: [{ id: 'cy-1', exam_id: 'ex-1', cycle_year: 2026 }],
    exam_patterns: [{ id: 'pat-1', exam_cycle_id: 'cy-1', name: 'QA Pattern', tier_name: 'Tier 1' }],
    canonical_taxonomy_nodes: [
      { id: 'sub-1', node_type: 'SUBJECT', name: 'QA Maths', slug: 'qa-maths', root_subject_id: null },
      { id: 'sub-2', node_type: 'SUBJECT', name: 'QA English', slug: 'qa-english', root_subject_id: null },
      { id: 'sub-x', node_type: 'SUBJECT', name: 'Run fixture', slug: 'qa-run-123', root_subject_id: null },
      { id: 'top-1', node_type: 'TOPIC', name: 'QA Algebra', slug: 'qa-algebra', root_subject_id: 'sub-1' },
      { id: 'top-2', node_type: 'TOPIC', name: 'General Topic', slug: 'qa-general', root_subject_id: 'sub-2' },
      { id: 'top-3', node_type: 'TOPIC', name: 'QA Orphan', slug: 'qa-orphan', root_subject_id: null },
      // ADMIN-UX-11: subtopics (active under a topic · inactive · a QA run fixture · no parent)
      { id: 'st-1', node_type: 'SUBTOPIC', name: 'QA Linear equations', slug: 'qa-linear', root_subject_id: 'sub-1', parent_id: 'top-1', is_active: true },
      { id: 'st-2', node_type: 'SUBTOPIC', name: 'QA Old subtopic', slug: 'qa-old', root_subject_id: 'sub-1', parent_id: 'top-1', is_active: false },
      { id: 'st-x', node_type: 'SUBTOPIC', name: 'Run subtopic', slug: 'qa-run-456', root_subject_id: 'sub-1', parent_id: 'top-1', is_active: true },
      { id: 'st-3', node_type: 'SUBTOPIC', name: 'QA Loose', slug: 'qa-loose', root_subject_id: null, parent_id: null, is_active: true },
    ],
    pattern_sections: [{ id: 'ps-1', section_name: 'Quant', pattern_id: 'pat-1', subject_id: 'sub-1' }],
    mock_templates: [{ id: 'tpl-1', exam_id: 'ex-1', pattern_id: 'pat-1' }],
    mock_tests: [{ id: 'mt-1', title: 'QA Mock', slug: 'qa-mock', template_id: 'tpl-1', duration_minutes: 60, total_questions: 100, total_marks: 200, status: 'published' }],
    questions: [],
    question_versions: [],
    question_options: [],
    question_answers: [],
    question_sources: [],
  };
  let vSeq = 0;
  const addVersion = (qid, n, cur, o = {}) => {
    const id = `${qid}-v${n}`;
    vSeq++;
    db.question_versions.push({
      id, question_id: qid, version_number: n, is_current: cur,
      question_text: o.text === undefined ? `Statement ${qid} v${n}` : o.text,
      difficulty: o.difficulty === undefined ? (n % 2 ? 'EASY' : 'Hard') : o.difficulty,
      language: o.language || (n % 2 ? 'en' : 'hi'),
      options_type: o.options_type === undefined ? 'text' : o.options_type,
      question_image_url: o.image || null,
      lifecycle_status: o.stage || (cur ? 'PUBLISHED' : 'SUPERSEDED'),
      created_at: `2026-11-0${(n % 9) + 1}T00:00:00Z`,
      content_checksum: 'x'.repeat(64),
    });
    if (o.origin) db.question_version_authoring.push({ version_id: id, origin: o.origin, import_batch_id: o.batch || null });
    if (o.mock) db.mock_questions.push({ id: `mq-${id}`, question_version_id: id, mock_test_id: o.mock, question_order: 7 });
    if (o.noOptions) return id;
    ['A', 'B', 'C', 'D'].forEach((k, i) => db.question_options.push({ id: `${id}-o${k}`, version_id: id, option_key: k, option_text: o.emptyOptText && i === 0 ? null : `Option ${k} of ${id}`, option_image_url: o.optImg && i === 1 ? `https://img.test/${id}-${k}.png` : null, order_index: i }));
    if (o.answer !== null) db.question_answers.push({ id: `${id}-ans`, version_id: id, correct_option_key: o.answer || ['A', 'B', 'C', 'D'][n % 4], explanation_md: o.noExpl ? null : `Explanation for ${id} `.repeat(6) });
    return id;
  };
  const addQ = (id, i, o = {}) => db.questions.push({ id, canonical_topic_id: o.topic === undefined ? 'top-1' : o.topic, exam_id: o.exam === undefined ? 'ex-1' : o.exam, subtopic_id: o.subtopic || null, status: o.status || 'published', time_sensitive: !!o.flag, created_at: `2026-10-${String(10 + (i % 18)).padStart(2, '0')}T0${i % 10}:00:00Z`, updated_at: o.noUpdated ? null : '2026-11-20T00:00:00Z' });
  // published questions with several versions (current = latest), superseded versions are full rows
  addQ('q-01', 1, { subtopic: 'st-1' }); [1, 2, 3].forEach((n) => addVersion('q-01', n, n === 3, n === 3 ? { origin: 'CSV_IMPORT', batch: 'batch-1', mock: 'mt-1' } : { origin: 'MANUAL' }));
  addQ('q-02', 2, { topic: 'top-2', exam: 'ex-2', flag: true }); addVersion('q-02', 1, true, { image: 'https://img.test/q2.png' });
  addQ('q-03', 3, { status: 'archived', noUpdated: true }); [1, 2].forEach((n) => addVersion('q-03', n, n === 2, { options_type: n === 2 ? 'image' : 'text', optImg: true }));
  addQ('q-04', 4, { topic: null, exam: null }); [1, 2, 3, 4].forEach((n) => addVersion('q-04', n, n === 2, { answer: n === 2 ? 'E' : undefined }));
  addQ('q-05', 5, { topic: 'top-3' }); addVersion('q-05', 1, true, { text: null, difficulty: null, options_type: null, answer: null, emptyOptText: true });
  addQ('q-06', 6); // no versions at all
  addQ('q-07', 7, { status: 'draft' }); addVersion('q-07', 1, false, { noExpl: true }); // never published: no current version
  addQ('q-08', 8, { status: 'draft', exam: 'ex-2' }); [1, 2].forEach((n) => addVersion('q-08', n, false, { stage: n === 1 ? 'REJECTED' : 'IN_REVIEW', origin: n === 1 ? 'MANUAL' : 'AI_EXTERNAL' })); // two drafts, none current
  addQ('q-09', 9); [1, 2].forEach((n) => addVersion('q-09', n, n === 1)); // current is v1, v2 is a newer draft
  db.question_sources.push({ id: 's-1', question_id: 'q-01', exam_name: 'QA PYQ', year: 2023, source_type: 'PYQ', exam_date: '2023-07-14', shift: 2 });
  db.question_sources.push({ id: 's-2', question_id: 'q-03', exam_name: null, year: 2021, source_type: 'PYQ', exam_date: null, shift: null });
  // 300 published questions, a third of them revised (2-3 versions, the latest current)
  for (let i = 0; i < 300; i++) {
    const id = `p-${String(i).padStart(3, '0')}`;
    addQ(id, 400 + i, { topic: i % 4 ? 'top-1' : 'top-2', exam: i % 2 ? 'ex-1' : 'ex-2' });
    const nv = i % 3 === 0 ? 1 + (i % 2) + 1 : 1;
    for (let n = 1; n <= nv; n++) addVersion(id, n, n === nv);
  }
  // 320 never-published drafts: exercises the chunked (150) read of versions without a current version
  for (let i = 0; i < 320; i++) {
    const id = `d-${String(i).padStart(3, '0')}`;
    addQ(id, 20 + i, { status: 'draft', topic: i % 3 ? 'top-1' : 'top-2', exam: i % 2 ? 'ex-1' : 'ex-2' });
    addVersion(id, 1, false, { language: i % 2 ? 'hi' : 'en' });
    if (i % 5 === 0) addVersion(id, 2, false);
  }
  return db;
}

// ------------------------------------------------------------------ FROZEN REFERENCE: the OLD /admin/questions read
// Frozen copy (OPS-LEAN-1, from services/admin.service.ts before the change): every version of every question embedded
// (no is_current filter), the page shows question_versions[0]. Do not edit — it is the reference the new code must match.
const FROZEN_OLD_QUESTIONS_SELECT = `
            id,
            canonical_topic_id,
            exam_id,
            status,
            created_at,
            updated_at,
            topics:canonical_taxonomy_nodes!questions_canonical_topic_id_node_fkey (
              id,
              name,
              slug,
              subject_id:root_subject_id
            ),
            question_versions (
              id,
              version_number,
              question_text,
              difficulty,
              language,
              options_type,
              question_image_url,
              is_current,
              created_at,
              question_options (
                id,
                option_key,
                option_text,
                option_image_url,
                order_index
              ),
              question_answers (
                correct_option_key,
                explanation_md
              )
            ),
            question_sources (
              id,
              exam_name,
              year,
              source_type
            )
          `;
async function frozenOldAdminQuestions(sb, validAnswerKey) {
  const QA_RUN_SLUG_LIKE = 'qa-run-%';
  const questionsRes = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('questions').select(FROZEN_OLD_QUESTIONS_SELECT).order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, from + 999);
    if (error) throw new Error('frozen read failed');
    questionsRes.push(...data);
    if (data.length < 1000) break;
  }
  const [examsRes, patternsRes, subjectsRes, topicsRes, mockTestsRes, patternSectionsRes] = await Promise.all([
    sb.from('exams').select('id, title, slug, category').order('title'),
    sb.from('exam_patterns').select('id, exam_cycle_id, name, tier_name, exam_cycles(exam_id)').order('name'),
    sb.from('canonical_taxonomy_nodes').select('id, name, slug').eq('node_type', 'SUBJECT').not('slug', 'like', QA_RUN_SLUG_LIKE).order('name'),
    sb.from('canonical_taxonomy_nodes').select('id, subject_id:root_subject_id, name, slug').eq('node_type', 'TOPIC').not('slug', 'like', QA_RUN_SLUG_LIKE).order('name'),
    sb.from('mock_tests').select('id, title, slug, template_id, duration_minutes, total_questions, total_marks, status, mock_templates(exams(title, slug), exam_patterns(name))').order('title'),
    sb.from('pattern_sections').select('id, section_name, pattern_id, subject_id, exam_patterns(id, name, exam_cycles(exams(id, title, slug)))'),
  ]);
  const subjectHierarchyMap = new Map();
  (patternSectionsRes.data || []).forEach((ps) => {
    if (ps.subject_id) {
      const pat = ps.exam_patterns;
      const exam = pat?.exam_cycles?.exams;
      subjectHierarchyMap.set(`${exam?.id ?? ''}|${ps.subject_id}`, {
        sectionName: ps.section_name, patternId: pat?.id || null, patternName: pat?.name || 'Standard Pattern',
        categoryId: exam?.id || null, categoryName: exam?.title || 'Competitive Exam', categorySlug: exam?.slug || null,
      });
    }
  });
  const subjectById = new Map((subjectsRes.data || []).map((sn) => [sn.id, sn]));
  const examTitleById = new Map((examsRes.data || []).map((e) => [e.id, { title: e.title, slug: e.slug }]));
  const questions = questionsRes.map((q) => {
    const version = q.question_versions?.[0] || {};
    const options = version.question_options || [];
    const answers = version.question_answers;
    const source = q.question_sources?.[0];
    const topic = q.topics;
    const subject = topic?.subject_id ? subjectById.get(topic.subject_id) : undefined;
    const ownExam = q.exam_id ? examTitleById.get(q.exam_id) : undefined;
    const hierarchy = subject?.id && q.exam_id ? subjectHierarchyMap.get(`${q.exam_id}|${subject.id}`) : null;
    const categoryName = ownExam?.title || 'Unassigned';
    const categorySlug = ownExam?.slug || null;
    const categoryId = q.exam_id || null;
    const patternName = hierarchy?.patternName || 'Unassigned';
    const patternId = hierarchy?.patternId || null;
    const isTopicUnassigned = !topic || !topic.name || topic.name === 'General Topic';
    const isSectionUnassigned = !subject || !subject.name;
    const isPyq = Boolean(source?.year || source?.exam_name);
    return {
      id: q.id,
      versionId: version.id || q.id,
      statement: version.question_text || 'No statement text provided',
      difficulty: (version.difficulty || 'medium').toLowerCase(),
      language: version.language === 'hi' ? 'Hindi' : 'English',
      optionsType: version.options_type || 'text',
      imageUrl: version.question_image_url || null,
      status: q.status || 'published',
      createdAt: q.created_at,
      updatedAt: q.updated_at || q.created_at,
      categoryId, categoryName, categorySlug, patternId, patternName,
      sectionId: subject?.id || null,
      sectionName: hierarchy?.sectionName || (isSectionUnassigned ? 'Unassigned' : subject.name),
      topicId: topic?.id || null,
      topicName: isTopicUnassigned ? 'Unassigned' : topic.name,
      isPyq,
      pyqYear: source?.year || null,
      pyqSource: source?.exam_name || null,
      options: options.map((opt) => ({ id: opt.id, key: opt.option_key, text: opt.option_text || '', imageUrl: opt.option_image_url || null, orderIndex: opt.order_index })),
      correctOptionKey: validAnswerKey(answers),
      explanationMd: answers?.explanation_md || 'No detailed explanation provided.',
      mockTestAssociations: [],
    };
  });
  const taxonomy = {
    exams: (examsRes.data || []).map((e) => ({ id: e.id, title: e.title, slug: e.slug, category: e.category })),
    patterns: (patternsRes.data || []).map((p) => ({ id: p.id, examId: p.exam_cycles?.exam_id || null, name: p.name, tierName: p.tier_name })),
    subjects: (subjectsRes.data || []).map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
    topics: (topicsRes.data || []).flatMap((t) => (t.subject_id ? [{ id: t.id, subjectId: t.subject_id, name: t.name, slug: t.slug }] : [])),
    mockTests: (mockTestsRes.data || []).map((m) => ({ id: m.id, title: m.title, slug: m.slug })),
  };
  const kpis = {
    totalQuestions: questions.length,
    activeQuestions: questions.filter((q) => q.status === 'published').length,
    pyqQuestions: questions.filter((q) => q.isPyq).length,
    imageQuestions: questions.filter((q) => q.imageUrl !== null || q.optionsType === 'image').length,
    unassignedQuestions: questions.filter((q) => q.sectionName === 'Unassigned' || q.topicName === 'Unassigned').length,
    totalExams: taxonomy.exams.length,
    totalPatterns: taxonomy.patterns.length,
    totalSections: taxonomy.subjects.length,
    totalTopics: taxonomy.topics.length,
  };
  return { questions, taxonomy, kpis };
}

// ------------------------------------------------------------------ ADMIN-UX-11 (owner D5): read-only fields
/** the page data in the OLD shape: the fields ADMIN-UX-11 added are taken out (they are checked by checkD5Fields);
 *  mockTestAssociations was always [] before (the old page never read it) */
const D5_Q_FIELDS = ['stage', 'origin', 'batchId', 'subtopicId', 'subtopicName'];
// IMPORTER-POLISH-B (owner, 2026-12-17): the same treatment for the past-paper details and the time-sensitive mark
const POLISH_B_FIELDS = ['pyqExamDate', 'pyqShift', 'pyqTag', 'timeSensitive'];
const D5_EXAM_FIELDS = ['requireSubtopic', 'isActive', 'categoryId', 'categoryName', 'categoryOrder', 'isInternal'];
function oldShape(out) {
  const omit = (o, ks) => Object.fromEntries(Object.entries(o).filter(([k]) => !ks.includes(k)));
  const { subtopics, ...taxonomy } = out.taxonomy; // eslint-disable-line no-unused-vars
  return {
    ...out,
    questions: out.questions.map((q) => ({ ...omit(q, [...D5_Q_FIELDS, ...POLISH_B_FIELDS]), mockTestAssociations: [] })),
    taxonomy: { ...taxonomy, exams: taxonomy.exams.map((e) => omit(e, D5_EXAM_FIELDS)) },
  };
}
/** every D5 field, computed independently from the fixture rows */
function checkD5Fields(now, db) {
  let n = 0;
  for (const q of now.questions) {
    const row = db.questions.find((x) => x.id === q.id);
    const vs = db.question_versions.filter((v) => v.question_id === q.id).sort((a, b) => a.version_number - b.version_number);
    const cur = vs.find((v) => v.is_current);
    const shown = cur || vs[0];
    const stageV = cur || vs[vs.length - 1];
    const auth = shown ? db.question_version_authoring.find((a) => a.version_id === shown.id) : null;
    const sub = row.subtopic_id ? db.canonical_taxonomy_nodes.find((x) => x.id === row.subtopic_id) : null;
    const mocks = shown ? db.mock_questions.filter((m) => m.question_version_id === shown.id).map((m) => ({ mockTestId: m.mock_test_id, mockTestTitle: db.mock_tests.find((t) => t.id === m.mock_test_id).title, sectionName: '', questionOrder: m.question_order })) : [];
    const want = { stage: stageV ? stageV.lifecycle_status : null, origin: auth ? auth.origin : null, batchId: auth ? auth.import_batch_id : null, subtopicId: row.subtopic_id || null, subtopicName: sub ? sub.name : null, mockTestAssociations: mocks };
    const paper = db.question_sources.find((x) => x.question_id === q.id);
    Object.assign(want, { pyqExamDate: paper ? paper.exam_date : null, pyqShift: paper ? paper.shift : null, pyqTag: paper && paper.exam_name ? 'PYQ · QA PYQ 2023 · 14 Jul · Shift 2' : null, timeSensitive: row.time_sensitive });
    for (const [k, v] of Object.entries(want)) {
      assert(util.isDeepStrictEqual(q[k], v), `${q.id}.${k}: ${JSON.stringify(q[k])} ≠ ${JSON.stringify(v)}`);
      n++;
    }
  }
  for (const e of now.taxonomy.exams) {
    const row = db.exams.find((x) => x.id === e.id);
    const cat = row.category_id ? db.exam_categories.find((c) => c.id === row.category_id) : null;
    const want = { requireSubtopic: row.require_subtopic_on_publish === true, isActive: row.is_active === true, categoryId: cat ? cat.id : null, categoryName: cat ? cat.name : null, categoryOrder: cat ? cat.display_order : 0, isInternal: cat ? cat.is_internal === true : false };
    for (const [k, v] of Object.entries(want)) assert(util.isDeepStrictEqual(e[k], v), `exam ${e.id}.${k}: ${JSON.stringify(e[k])} ≠ ${JSON.stringify(v)}`);
  }
  const subs = db.canonical_taxonomy_nodes.filter((x) => x.node_type === 'SUBTOPIC' && x.is_active === true && !/^qa-run-/.test(x.slug) && x.parent_id).sort((a, b) => (a.id < b.id ? -1 : 1)).map((x) => ({ id: x.id, topicId: x.parent_id, name: x.name }));
  assert(util.isDeepStrictEqual(now.taxonomy.subtopics, subs), `taxonomy.subtopics ${JSON.stringify(now.taxonomy.subtopics)} ≠ ${JSON.stringify(subs)}`);
  assert(now.questions.some((q) => q.subtopicName) && now.questions.some((q) => q.mockTestAssociations.length) && now.questions.some((q) => q.stage === 'IN_REVIEW') && now.questions.some((q) => q.pyqTag) && now.questions.some((q) => q.timeSensitive), 'fixture does not exercise the D5 fields');
  return `${n} question values, ${now.taxonomy.exams.length} exams, ${subs.length} subtopic`;
}

// ------------------------------------------------------------------ FROZEN REFERENCE: the OLD drafts list (B4)
// Frozen copy (OPS-LEAN-1, from admin-exam-knowledge.service.ts before the change): whole structured_payload per row.
const FROZEN_OLD_DRAFTS_SELECT = `
        id, document_id, version_number, schema_version, author_type, review_status, is_published, source_spec_hash,
        structured_payload, created_at, updated_at, reviewed_at, review_feedback,
        exam_knowledge_documents:exam_knowledge_documents!document_id (
          id, module_key, canonical_slug, exam_id, exam_cycle_id,
          exams ( id, title, slug ),
          exam_cycles ( id, cycle_year )
        )`;
async function frozenOldDraftsList(sb, filters) {
  let query = sb.from('exam_doc_versions').select(FROZEN_OLD_DRAFTS_SELECT).order('created_at', { ascending: false });
  if (filters?.reviewStatus) query = query.eq('review_status', filters.reviewStatus);
  else query = query.eq('is_published', false);
  const { data: versions, error } = await query;
  if (error || !versions) return [];
  let result = versions;
  if (filters?.examId) result = result.filter((v) => v.exam_knowledge_documents?.exam_id === filters.examId);
  return result.map((v) => ({
    id: v.id, documentId: v.document_id, versionNumber: v.version_number, schemaVersion: v.schema_version,
    authorType: v.author_type, reviewStatus: v.review_status, isPublished: v.is_published, createdAt: v.created_at,
    updatedAt: v.updated_at, reviewedAt: v.reviewed_at, reviewFeedback: v.review_feedback,
    contextHash: v.structured_payload?.contextHash || '',
    specHash: v.source_spec_hash,
    document: {
      id: v.exam_knowledge_documents?.id,
      moduleKey: v.exam_knowledge_documents?.module_key,
      title: v.structured_payload?.metadata?.title || `${v.exam_knowledge_documents?.module_key} - ${v.exam_knowledge_documents?.exams?.title || ''}`,
      slug: v.exam_knowledge_documents?.canonical_slug,
      canonicalSlug: v.exam_knowledge_documents?.canonical_slug,
      examName: v.exam_knowledge_documents?.exams?.title || 'Unknown Exam',
      examSlug: v.exam_knowledge_documents?.exams?.slug || '',
      cycleYear: v.exam_knowledge_documents?.exam_cycles?.cycle_year,
    },
  }));
}

function b4Fixture() {
  const big = (k) => ({ contentSections: Array.from({ length: 12 }, (_, i) => ({ heading: `Section ${k}.${i}`, body: 'Lorem QA body text. '.repeat(80) })), faqs: Array.from({ length: 8 }, (_, i) => ({ q: `Q${i}`, a: 'QA answer. '.repeat(30) })) });
  const db = {
    exams: [{ id: 'ex-1', title: 'QA Exam One', slug: 'qa-exam-one' }, { id: 'ex-2', title: '', slug: null }],
    exam_cycles: [{ id: 'cy-1', cycle_year: 2026 }],
    exam_knowledge_documents: [
      { id: 'doc-1', module_key: 'overview', canonical_slug: 'qa-one-overview', exam_id: 'ex-1', exam_cycle_id: 'cy-1' },
      { id: 'doc-2', module_key: 'syllabus', canonical_slug: 'qa-two-syllabus', exam_id: 'ex-2', exam_cycle_id: null },
      { id: 'doc-3', module_key: 'cutoff', canonical_slug: 'qa-x', exam_id: 'ex-missing', exam_cycle_id: 'cy-x' },
    ],
    exam_doc_versions: [],
  };
  const payloads = [
    { contextHash: 'a'.repeat(64), metadata: { title: 'QA Title One', description: 'd' }, ...big(1) },
    { metadata: { title: '' }, ...big(2) }, // no contextHash, empty title → fallback title
    { contextHash: 'b'.repeat(64), ...big(3) }, // no metadata
    null, // no payload
    { contextHash: '', metadata: null, ...big(5) },
    [1, 2, 3], // an array payload
    'text payload', // a scalar payload
    { contextHash: 'c'.repeat(64), metadata: { title: 'Published one' }, ...big(8) },
  ];
  payloads.forEach((p, i) => db.exam_doc_versions.push({
    id: `ver-${i}`, document_id: `doc-${(i % 3) + 1}`, version_number: i + 1, schema_version: '1.0', author_type: i % 2 ? 'AI' : 'HUMAN',
    review_status: i === 7 ? 'PUBLISHED' : i % 2 ? 'IN_REVIEW' : 'DRAFT', is_published: i === 7, source_spec_hash: i === 3 ? null : `spec-${i}`,
    structured_payload: p, compiled_mdx: null, created_at: `2026-11-1${i}T00:00:00Z`, updated_at: '2026-11-20T00:00:00Z',
    reviewed_at: i === 2 ? '2026-11-21T00:00:00Z' : null, review_feedback: i === 2 ? 'fix it' : null,
  }));
  return db;
}
const B4_FILTERS = [undefined, {}, { examId: 'ex-1' }, { examId: 'ex-2' }, { reviewStatus: 'IN_REVIEW' }, { reviewStatus: 'PUBLISHED', examId: 'ex-1' }, { examId: 'nope' }];

// ------------------------------------------------------------------ the checks (each takes the sources so the negative controls can mutate them)
const fnBody = (src, sig) => {
  const i = src.indexOf(sig);
  if (i < 0) throw new Error(`function not found: ${sig}`);
  const j = src.indexOf('\n  static async ', i + sig.length);
  return src.slice(i, j < 0 ? undefined : j);
};
const flatFields = (fields, pre = '') => fields.flatMap((f) => (f.children ? flatFields(f.children, `${pre}${f.alias}.`) : [{ ...f, at: pre }]));

async function runDrafts(ekSrc, filters) {
  const { AdminExamKnowledgeService } = loadTs(REL.ek, ekSrc);
  const fake = makeFake(b4Fixture());
  const out = await AdminExamKnowledgeService.getDraftsList(filters, fake);
  return { out, fake };
}

const CHECKS = {
  async 'B4-1'(S) {
    const { fake } = await runDrafts(S.ek, undefined);
    const c = fake.calls.find((x) => x.table === 'exam_doc_versions');
    assert(c, 'no exam_doc_versions read recorded');
    const top = parseSelect(c.select).filter((f) => !f.children);
    const whole = top.filter((f) => f.name === '*' || (f.name === 'structured_payload' && f.path.length === 0));
    assert(whole.length === 0, `the list selects the whole structured_payload / *: ${whole.map((f) => f.name).join(', ')}`);
    const paths = top.filter((f) => f.name === 'structured_payload').map((f) => f.path.join('.')).sort();
    assert(util.isDeepStrictEqual(paths, ['contextHash', 'metadata.title']), `allowed JSON paths only (contextHash, metadata.title); got ${paths.join(', ')}`);
    // the source too: no bare structured_payload column in getDraftsList's select
    const body = fnBody(S.ek, 'static async getDraftsList(');
    const sel = body.slice(body.indexOf('.select(`'), body.indexOf('`)', body.indexOf('.select(`')));
    assert(!/(^|[\s,:])structured_payload\s*(,|$)/m.test(sel) && !/\*/.test(sel), 'source: getDraftsList select names structured_payload as a whole column');
    return `paths ${paths.join(' + ')}`;
  },
  async 'B4-2'(S) {
    let n = 0;
    for (const f of B4_FILTERS) {
      const { out } = await runDrafts(S.ek, f);
      const old = await frozenOldDraftsList(makeFake(b4Fixture()), f);
      assertDeepEqual(out, old, `drafts list (filters ${JSON.stringify(f)})`);
      n += out.length;
    }
    assert(n > 10, `fixture too small (${n} rows)`);
    return `${B4_FILTERS.length} filter cases, ${n} rows equal`;
  },
  async 'B4-3'(S) {
    const { fake } = await runDrafts(S.ek, {});
    const oldFake = makeFake(b4Fixture());
    await frozenOldDraftsList(oldFake, {});
    const nb = fake.calls[0].bytes;
    const ob = oldFake.calls[0].bytes;
    assert(nb < ob, `new ${nb} B >= old ${ob} B`);
    return `fixture list response ${ob} B → ${nb} B (${(((ob - nb) / ob) * 100).toFixed(1)}% less)`;
  },
  async 'B4-4'(S) {
    const body = fnBody(S.ek, 'static async getDocumentDetail(');
    const m = body.match(/\.from\('exam_doc_versions'\)\s*\.select\(`([\s\S]*?)`\)\s*\.eq\('id', versionId\)\s*\.single\(\)/);
    assert(m, 'getDocumentDetail: the one-row read (.eq(\'id\', versionId).single()) of exam_doc_versions is missing');
    const top = parseSelect(m[1]).filter((f) => !f.children);
    assert(top.some((f) => f.name === '*' || (f.name === 'structured_payload' && f.path.length === 0)), 'getDocumentDetail does not select structured_payload (* or the column)');
    return 'one row, select * (structured_payload included)';
  },
  async 'B4-5'(S) {
    assert(/^"use server";/.test(S.act), 'actions file is not "use server"');
    assert(/import \{ guardAdminAction[^}]*\} from "@\/lib\/auth\/require-admin";/.test(S.act), 'guardAdminAction import missing');
    const pin = (fn, call) => {
      const i = S.act.indexOf(`export async function ${fn}(`);
      assert(i >= 0, `${fn} missing`);
      const body = S.act.slice(i, S.act.indexOf('\nexport ', i + 10) >>> 0);
      // RBAC-FIX R-A: the guard names its permission (any-of the knowledge keys; was allowStaff: true)
      const g = body.match(/\{\n\s+const (__auth\d*) = await guardAdminAction\(\{ permission: \["knowledge\.edit", "knowledge\.review", "knowledge\.publish"\] \}\);\n\s+if \(!\1\.ok\) return \1;\n/);
      assert(g, `${fn}: the server-side guardAdminAction check is not the first statement`);
      assert(body.indexOf(call) > body.indexOf(g[0]), `${fn}: ${call} is not after the guard`);
    };
    pin('getDocumentDetailAction', 'AdminExamKnowledgeService.getDocumentDetail(versionId)');
    pin('getDraftsListAction', 'AdminExamKnowledgeService.getDraftsList(filters)');
    return 'getDocumentDetailAction + getDraftsListAction guarded first';
  },
  async 'B5-1'(S, o = {}) {
    const { AdminService } = loadTs(REL.svc, S.svc);
    const { validAnswerKey } = loadTs('lib/questions/answer-key.ts');
    CURRENT_FAKE = makeFake(b5Fixture());
    const now = await AdminService.getAdminQuestionsWithHierarchy();
    const old = await frozenOldAdminQuestions(makeFake(b5Fixture()), validAnswerKey);
    const cmp = o.tweak ? o.tweak(now) : now;
    assertDeepEqual(oldShape(cmp), old, 'page data');
    const n = checkD5Fields(now, b5Fixture());
    return `${now.questions.length} questions + taxonomy + KPIs deep-equal (kpis ${JSON.stringify(now.kpis)}); ADMIN-UX-11 read-only fields match the fixture (${n})`;
  },
  async 'B5-2'(S) {
    const { AdminService } = loadTs(REL.svc, S.svc);
    CURRENT_FAKE = makeFake(b5Fixture());
    await AdminService.getAdminQuestionsWithHierarchy();
    const qc = CURRENT_FAKE.calls.filter((c) => c.table === 'questions');
    assert(qc.length >= 1, 'no questions read');
    for (const c of qc) {
      assert(util.isDeepStrictEqual(c.embedEqs.question_versions, [['is_current', true]]), `questions read: embed filter question_versions.is_current = true missing (got ${JSON.stringify(c.embedEqs)})`);
      const qv = parseSelect(c.select).find((f) => f.name === 'question_versions');
      assert(qv && !qv.inner, 'question_versions must be a plain embed (no !inner — no question may drop out)');
    }
    return `${qc.length} paged read(s) with question_versions.is_current = true`;
  },
  async 'B5-3'(S) {
    const { AdminService } = loadTs(REL.svc, S.svc);
    const { validAnswerKey } = loadTs('lib/questions/answer-key.ts');
    CURRENT_FAKE = makeFake(b5Fixture());
    await AdminService.getAdminQuestionsWithHierarchy();
    const oldFake = makeFake(b5Fixture());
    await frozenOldAdminQuestions(oldFake, validAnswerKey);
    const sum = (calls, k) => calls.filter((c) => c.table === 'questions' || c.table === 'question_versions').reduce((n, c) => n + c[k], 0);
    const nv = sum(CURRENT_FAKE.calls, 'versionRows');
    const ov = sum(oldFake.calls, 'versionRows');
    const nb = sum(CURRENT_FAKE.calls, 'bytes');
    const ob = sum(oldFake.calls, 'bytes');
    assert(nv < ov, `version rows new ${nv} >= old ${ov}`);
    assert(nb < ob, `bytes new ${nb} >= old ${ob}`);
    // the published (current-version) part alone: only current versions travel
    const pubOnly = CURRENT_FAKE.calls.filter((c) => c.table === 'questions').reduce((n, c) => n + c.versionRows, 0);
    const curCount = b5Fixture().question_versions.filter((v) => v.is_current).length;
    assert(pubOnly === curCount, `questions read carried ${pubOnly} versions, expected only the ${curCount} current ones`);
    return `version rows ${ov} → ${nv}; bytes ${ob} → ${nb}`;
  },
  async 'B5-4'(S) {
    const { AdminService } = loadTs(REL.svc, S.svc);
    const db = b5Fixture();
    CURRENT_FAKE = makeFake(db);
    await AdminService.getAdminQuestionsWithHierarchy();
    const vc = CURRENT_FAKE.calls.filter((c) => c.table === 'question_versions');
    const noCur = db.questions.filter((q) => !db.question_versions.some((v) => v.question_id === q.id && v.is_current)).map((q) => q.id).sort();
    const asked = vc.flatMap((c) => (c.ins.find(([col]) => col === 'question_id') || [null, []])[1]).sort();
    assert(util.isDeepStrictEqual(asked, noCur), `versions read for ${asked.length} questions, expected exactly the ${noCur.length} without a current version`);
    assert(vc.every((c) => c.ins.find(([col]) => col === 'question_id')[1].length <= 150), 'an .in() list is longer than 150 ids');
    assert(vc.every((c) => c.range && util.isDeepStrictEqual(c.orders, [['question_id', true], ['version_number', true]])), 'versions read is not paged in (question_id, version_number) order');
    return `${noCur.length} questions without a current version, ${vc.length} chunked read(s)`;
  },
  async 'B5-5'(S) {
    const { AdminService } = loadTs(REL.svc, S.svc);
    const { validAnswerKey } = loadTs('lib/questions/answer-key.ts');
    const db = b5Fixture();
    CURRENT_FAKE = makeFake(db, { versionOrder: 'ascending' });
    const now = await AdminService.getAdminQuestionsWithHierarchy();
    const old = await frozenOldAdminQuestions(makeFake(b5Fixture(), { versionOrder: 'ascending' }), validAnswerKey);
    const VERSION_FIELDS = new Set(['versionId', 'statement', 'difficulty', 'language', 'optionsType', 'imageUrl', 'options', 'correctOptionKey', 'explanationMd']);
    const changed = [];
    oldShape(now).questions.forEach((q, i) => {
      const o = old.questions[i];
      assert(o.id === q.id, 'question order differs');
      const diff = Object.keys(q).filter((k) => !util.isDeepStrictEqual(q[k], o[k]));
      if (!diff.length) return;
      assert(diff.every((k) => VERSION_FIELDS.has(k)), `${q.id}: non-version fields differ: ${diff.join(', ')}`);
      const cur = db.question_versions.find((v) => v.question_id === q.id && v.is_current);
      assert(cur && q.versionId === cur.id, `${q.id}: new page does not show the current version`);
      changed.push(q.id);
    });
    const expected = db.questions.filter((q) => {
      const vs = db.question_versions.filter((v) => v.question_id === q.id).sort((a, b) => a.version_number - b.version_number);
      return vs.length && vs.some((v) => v.is_current) && !vs[0].is_current;
    }).map((q) => q.id);
    changed.sort();
    expected.sort();
    assert(util.isDeepStrictEqual(changed, expected), `changed ${changed.join(',')} expected ${expected.join(',')}`);
    return `with an oldest-first embed order the old page showed a superseded version for ${changed.length} question(s) (${changed.slice(0, 4).join(', ')}…); the new page shows their current version`;
  },
};

for (const id of Object.keys(CHECKS)) test(id, () => CHECKS[id](SRC));

// ------------------------------------------------------------------ negative controls
test('N negative controls', async () => {
  const cases = [
    ['N-1 structured_payload back in the drafts list select', 'B4-1', { ...SRC, ek: mut(SRC.ek, '        sp_context_hash:structured_payload->contextHash,\n', '        structured_payload,\n        sp_context_hash:structured_payload->contextHash,\n') }],
    ['N-2 current-version filter removed', 'B5-2', { ...SRC, svc: mut(SRC.svc, '          .eq("question_versions.is_current", true)\n', '') }],
    ['N-2b current-version filter removed (bytes check)', 'B5-3', { ...SRC, svc: mut(SRC.svc, '          .eq("question_versions.is_current", true)\n', '') }],
    ['N-3 mapping difference in the service (language label)', 'B5-1', { ...SRC, svc: mut(SRC.svc, 'language: version.language === "hi" ? "Hindi" : "English",', 'language: version.language === "en" ? "English" : "Hindi",') }],
    ['N-4 output differs by one field', 'B5-1', SRC, { tweak: (o) => ({ ...o, questions: o.questions.map((q, i) => (i === 3 ? { ...q, explanationMd: `${q.explanationMd} ` } : q)) }) }],
    ['N-5 admin guard removed from the single-draft action', 'B4-5', { ...SRC, act: SRC.act.replace(/(export async function getDocumentDetailAction\(versionId: string\) \{\n)\s+const __auth4 = await guardAdminAction\(\{ permission: \["knowledge\.edit", "knowledge\.review", "knowledge\.publish"\] \}\);\n\s+if \(!__auth4\.ok\) return __auth4;\n/, '$1') }],
    ['N-6 drafts without a current version no longer read', 'B5-1', { ...SRC, svc: mut(SRC.svc, 'if (!q.question_versions?.length) q.question_versions = versionsWithoutCurrent.get(q.id) ?? [];', 'void versionsWithoutCurrent;') }],
    ['N-7 drafts list loses the metadata.title path', 'B4-2', { ...SRC, ek: mut(SRC.ek, '        sp_metadata_title:structured_payload->metadata->title,\n', '') }],
    ['N-8 single-draft loader stops selecting structured_payload', 'B4-4', { ...SRC, ek: mut(SRC.ek, ".from('exam_doc_versions')\n      .select(`\n        *,", ".from('exam_doc_versions')\n      .select(`\n        id, document_id,") }],
    ['N-10 ADMIN-UX-11 stage read from the oldest version (no current version)', 'B5-1', { ...SRC, svc: mut(SRC.svc, 'const stageVersion = q.question_versions?.[q.question_versions.length - 1];', 'const stageVersion = q.question_versions?.[0];') }],
    ['N-11 ADMIN-UX-11 subtopic name taken from the topic embed', 'B5-1', { ...SRC, svc: mut(SRC.svc, 'subtopicName: q.subtopic_id ? (q.subtopic?.name ?? null) : null,', 'subtopicName: q.subtopic_id ? (q.topics?.name ?? null) : null,') }],
    ['N-12 ADMIN-UX-11 origin dropped', 'B5-1', { ...SRC, svc: mut(SRC.svc, 'origin: authoring?.origin ?? null,', 'origin: null,') }],
    ['N-9 question bank embed made !inner (questions would drop out)', 'B5-2', { ...SRC, svc: mut(SRC.svc, '            question_versions (\n              id,', '            question_versions!inner (\n              id,') }],
  ];
  assert(cases[5][2].act !== SRC.act, 'N-5 mutation anchor missing');
  const missed = [];
  for (const [name, id, S, o] of cases) {
    try {
      await CHECKS[id](S, o);
      missed.push(name);
    } catch (e) {
      if (/mutation anchor missing/.test(e.message)) missed.push(`${name} (${e.message})`);
    }
  }
  assert(missed.length === 0, `not caught: ${missed.join(' | ')}`);
  return `${cases.length} broken variants caught`;
});

(async () => {
  for (const [name, fn] of tests) {
    try {
      const info = await fn();
      passed++;
      results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
    } catch (e) {
      failed++;
      results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 900)}`);
    }
  }
  console.log('OPS-LEAN-1-ADMIN-READS — admin drafts list without payloads; question bank with current versions only');
  for (const r of results) console.log(r);
  console.log(`\nOPS-LEAN-1-ADMIN-READS: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
