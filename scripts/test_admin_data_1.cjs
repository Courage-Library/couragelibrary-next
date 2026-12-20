#!/usr/bin/env node
/**
 * ADMIN-DATA-1 (#138) offline gate: CATEGORY-DELETE + the new recruitment-cycle fields. Owner answers 2026-12-13:
 *   delete directly at 0 exams, never internal, typed-address confirm that says the student page stops working;
 *   cycles stay admin + staff with an audit row (who, what changed) and server date checks; only the student "Next:"
 *   line changes (posts cell via total_vacancies); admit card <= exam start (server + DB); partial-form safety for every
 *   cycle field.
 *   D-1 deleteCategoryAction: admin only (no allowStaff), shape checks, ONE RPC (fn_category_delete); icon files removed
 *       only after it returned, a failed file delete only warns (never fails the action)
 *   D-2 the ⋯ menu offers Delete only through onDelete; the panel passes it only for admins on a 0-exam category;
 *       internal cards have no menu; the confirm names the category + address, says /exams/<slug> stops working, and
 *       the Delete button stays off until the typed address equals the category address
 *   D-3 the migration (draft or numbered): fn_category_delete locks the row, refuses internal / a wrong confirm, counts
 *       EVERY FK to exam_categories (pg_constraint), deletes + EXAM_CATEGORY_DELETE audit in one function; INVOKER;
 *       EXECUTE service_role only
 *   C-1 readCycleForm: bad URL (http, javascript:, whitespace, credentials, no host), negative / fractional posts, bad
 *       year / status / day are refused; https accepted; ONLY the fields sent are returned; "" → null
 *   C-2 checkCycleOrder: result before exam end, admit card after exam start, applications / exam window reversed are
 *       refused; equal days are fine; an old inconsistency in a field the form did not send never blocks
 *   C-3 the migration: the 4 CHECKs (posts >= 0, result >= exam end, admit card <= exam start, https link);
 *       fn_exam_cycle_save writes a column only when its key was sent (all 11), refuses unknown keys, audits
 *       EXAM_CYCLE_CREATE / _UPDATE with the changed columns, INVOKER, service_role only; the rollback drops it all
 *   C-4 the cycle actions: admin + staff, readCycleForm + checkCycleOrder, the audited RPC, no direct exam_cycles write
 *       left in app/(site)/admin/actions.ts
 *   C-5 display: six timeline steps in date order; the facts line (posts en-IN, link only when https + safe)
 *   S-1 student: cycleInfo counts admit card + result; the candidate service maps admit_card_date / result_date /
 *       total_vacancies; the admin "Students see" passes them; the status select offers only the DB's values
 *   G-1 registered in the CI offline list
 * Run: node scripts/test_admin_data_1.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const sqlCode = (s) => s.replace(/--.*$/gm, '');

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
    const js = ts.transpileModule(src, { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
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
      return require(id);
    };
    m._compile(js, file);
    return m.exports;
  };
  return load;
}

// the migration: the numbered file once released, the draft before
function migration() {
  const dir = path.join(ROOT, 'supabase/migrations');
  const numbered = fs.readdirSync(dir).find((f) => /_admin_data_1\.sql$/.test(f));
  return numbered ? read(`supabase/migrations/${numbered}`) : read('docs/database/drafts/NNN_draft_admin_data_1.sql');
}
function rollback() {
  const dir = path.join(ROOT, 'docs/database/rollback');
  const mig = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).find((f) => /_admin_data_1\.sql$/.test(f));
  if (mig) {
    const n = /^\d{8}000(\d{3})_/.exec(mig)[1];
    return read(`docs/database/rollback/${n}_rollback.sql`);
  }
  void dir;
  return read('docs/database/drafts/NNN_draft_admin_data_1_rollback.sql');
}
const fnBody = (sql, name) => {
  const m = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$fn\\$([\\s\\S]*?)\\$fn\\$`).exec(sql);
  if (!m) throw Object.assign(new Error(`${name} not in the migration`), { setup: false });
  return m[0];
};
const actionBody = (src, name) => {
  const i = src.indexOf(`export async function ${name}(`);
  if (i < 0) return '';
  const j = src.indexOf('\nexport ', i + 10);
  return src.slice(i, j < 0 ? undefined : j);
};

const LOGO_ACTIONS = 'app/(site)/admin/exams/logo-actions.ts';
const PRESETS_D1 = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT).presets; // RBAC-FIX R-A
const ACTIONS = 'app/(site)/admin/actions.ts';
const MENU = 'components/admin/exam-onboarding/category-menu.tsx';
const PANEL = 'components/admin/exam-onboarding/categories-panel.tsx';
const INPUT = 'lib/admin/cycle-input.ts';
const VIEW = 'lib/admin/cycles-view.ts';
const CYC = 'components/admin/cycles/recruitment-cycles.tsx';

// ------------------------------------------------------------------------------------------------ category delete
test('D-1 deleteCategoryAction: admin only, shape checks, one audited RPC, icon files only after it, a file failure only warns', () => {
  const rule = (src) => {
    const b = code(actionBody(src, 'deleteCategoryAction'));
    assert(b, 'deleteCategoryAction exists');
    // RBAC-FIX R-A: admin only = the guard names exams.branding, a key the Staff preset lacks (the Admin preset holds it)
    assert(/const auth = await guardAdminAction\(\{ permission: "exams\.branding" \}\);/.test(b) && !/allowStaff/.test(b), 'admin only (guardAdminAction({ permission: "exams.branding" }))');
    assert(!PRESETS_D1.staff.permissions.includes('exams.branding') && PRESETS_D1.admin.permissions.includes('exams.branding'), 'exams.branding: Admin preset only');
    assert(/UUID_RE\.test\(id\)/.test(b) && /\^\[a-z0-9\]\+\(-\[a-z0-9\]\+\)\*\$/.test(b), 'id and typed address shape checked');
    assert(/db\.rpc\("fn_category_delete", \{ p_id: id, p_confirm_slug: confirmSlug, p_actor_id: auth\.userId/.test(b), 'one RPC: fn_category_delete with the typed address');
    assert(!/\.from\("exam_categories"\)/.test(b), 'no direct table delete');
    const rpcAt = b.indexOf('fn_category_delete');
    const rmAt = b.indexOf('.remove(withVariants(row.old_icon_path))');
    assert(rmAt > rpcAt && rpcAt > 0, 'icon files removed only after the delete returned');
    const after = b.slice(rmAt);
    assert(/console\.warn\(/.test(after) && !/return actionFailure/.test(after.slice(0, after.indexOf('revalidateCategoryPages'))), 'a failed file delete warns and never fails the action');
    assert(/try \{[\s\S]*?\.remove\(withVariants\(row\.old_icon_path\)\)[\s\S]*?\} catch \{/.test(b), 'a thrown storage error is caught');
  };
  const src = read(LOGO_ACTIONS);
  rule(src);
  fires(() => rule(swap(src, 'const auth = await guardAdminAction({ permission: "exams.branding" }); // admin only (staff refused)', 'const auth = await guardAdminAction({ permission: "exams.edit" });')), 'staff allowed');
  fires(() => rule(swap(src, 'if (rm.error) console.warn', 'if (rm.error) return actionFailure("DB_ERROR", "x"); console.warn')), 'a file failure blocks');
  return 'admin only, RPC, files after';
});

test('D-2 menu + confirm: Delete only via onDelete (admins, 0 exams), internal has no menu, confirm names it and says the page stops working, typed address gates the button', () => {
  const rule = (menu, panel) => {
    const m = code(menu);
    const p = code(panel);
    assert(/\{onDelete && \(/.test(m) && /data-category-delete=""/.test(m) && /Delete category…/.test(m), 'the menu item renders only with onDelete');
    assert(/if \(!onEdit && !live && !onDelete\) return null;/.test(m), 'the menu renders when only Delete applies');
    assert(/onDelete=\{canEdit && c\.totalExams === 0 \? \(\) => askDelete\(c\) : null\}/.test(p), 'onDelete only for admins (canEdit) on a 0-exam category');
    assert(/\{!c\.isInternal && \(\s*<CategoryMenu/.test(p), 'internal cards have no menu');
    assert(/Delete the category “\{deleteFor\.name\}” \(\/exams\/\{deleteFor\.slug\}\)\?/.test(p), 'the confirm names the category and its address');
    assert(/The student page \/exams\/\{deleteFor\.slug\} will stop working\./.test(p), 'the confirm says the student page stops working');
    assert(/disabled=\{busy \|\| typed\.trim\(\)\.toLowerCase\(\) !== deleteFor\.slug\}/.test(p), 'Delete is off until the typed address matches');
    assert(/deleteCategoryAction\(\{ id: deleteFor\.id, confirmSlug: typed\.trim\(\)\.toLowerCase\(\) \}\)/.test(p), 'the typed address goes to the server (it checks again)');
  };
  const menu = read(MENU);
  const panel = read(PANEL);
  rule(menu, panel);
  fires(() => rule(menu, swap(panel, 'canEdit && c.totalExams === 0 ?', 'canEdit ?')), 'Delete on a category with exams');
  fires(() => rule(menu, swap(panel, 'disabled={busy || typed.trim().toLowerCase() !== deleteFor.slug}', 'disabled={busy}')), 'no typed confirm');
  fires(() => rule(menu, swap(panel, 'will stop working.', 'is kept.')), 'no stop-working warning');
  return 'menu, confirm, typed address';
});

test('D-3 fn_category_delete: row lock, refuses internal / wrong confirm, counts every FK, delete + audit in one function, INVOKER, service_role only', () => {
  const rule = (sql) => {
    const f = sqlCode(fnBody(sql, 'fn_category_delete'));
    assert(/FROM public\.exam_categories WHERE id = p_id FOR UPDATE/.test(f), 'row lock');
    assert(/IF v_old\.is_internal THEN RAISE EXCEPTION/.test(f), 'refuses the internal category');
    assert(/IF p_confirm_slug IS DISTINCT FROM v_old\.slug THEN/.test(f), 'refuses a wrong confirmation');
    assert(/FROM pg_constraint c[\s\S]*?c\.contype = 'f' AND c\.confrelid = 'public\.exam_categories'::regclass/.test(f), 'counts every FK found in pg_constraint');
    assert(/EXECUTE format\('SELECT count\(\*\) FROM %s WHERE %I = \$1', v_fk\.tbl, v_fk\.col\) INTO v_n USING p_id/.test(f), 'a parameterised count per FK');
    assert(/IF v_refs <> '\{\}'::jsonb THEN\s*RAISE EXCEPTION/.test(f), 'refuses while anything references it');
    const del = f.indexOf('DELETE FROM public.exam_categories WHERE id = p_id');
    const refuse = f.indexOf("IF v_refs <> '{}'::jsonb");
    assert(del > refuse && refuse > 0, 'the delete comes after the reference check');
    assert(/'EXAM_CATEGORY_DELETE', 'exam_category', p_id/.test(f) && f.indexOf('EXAM_CATEGORY_DELETE') > del, 'the audit row after the delete, same function');
    assert(!/SECURITY DEFINER/.test(f), 'INVOKER (SECDEF count unchanged)');
    assert(/REVOKE ALL ON FUNCTION public\.fn_category_delete\(uuid, text, uuid, text\) FROM PUBLIC, anon, authenticated;/.test(sql) && /GRANT EXECUTE ON FUNCTION public\.fn_category_delete\(uuid, text, uuid, text\) TO service_role;/.test(sql), 'EXECUTE service_role only');
  };
  const sql = migration();
  rule(sql);
  fires(() => rule(swap(sql, 'IF v_old.is_internal THEN RAISE EXCEPTION', 'IF false THEN RAISE EXCEPTION')), 'internal allowed');
  fires(() => rule(swap(sql, "IF v_refs <> '{}'::jsonb THEN", "IF false THEN")), 'references ignored');
  fires(() => rule(sql.replace('LANGUAGE plpgsql\nSET search_path = public, pg_temp\nAS $fn$\nDECLARE\n    v_old  public.exam_categories%ROWTYPE;', 'LANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = public, pg_temp\nAS $fn$\nDECLARE\n    v_old  public.exam_categories%ROWTYPE;')), 'SECURITY DEFINER');
  return 'lock, refusals, FK count, audit, grants';
});

// ------------------------------------------------------------------------------------------------ cycle fields
const formOf = (obj) => ({ get: (n) => (n in obj ? obj[n] : null), has: (n) => n in obj });
test('C-1 readCycleForm: refuses bad link / posts / year / status / day; https accepted; only the fields sent; "" clears', () => {
  const rule = (src) => {
    const { readCycleForm, MSG } = loader({ [INPUT]: src })(INPUT);
    const r = (o) => {
      const f = formOf(o);
      return readCycleForm(f.get, f.has);
    };
    for (const bad of ['http://ssc.gov.in/notice.pdf', 'javascript:alert(1)', 'https://ssc.gov.in/a b.pdf', 'https://', '//ssc.gov.in/x', 'ftp://ssc.gov.in/x', 'https://user:pw@example.test/x', `https://ssc.gov.in/${'a'.repeat(2048)}`, '/notice.pdf', 'mailto:x@example.test'])
      assert(r({ officialNoticeUrl: bad }).errors.includes(MSG.url), `link refused: ${bad.slice(0, 40)}`);
    const ok = r({ officialNoticeUrl: 'https://ssc.gov.in/notice/CGL-2026.pdf' });
    assert(!ok.errors.length && ok.values.official_notice_url === 'https://ssc.gov.in/notice/CGL-2026.pdf', 'https accepted');
    assert(r({ officialNoticeUrl: '  https://ssc.gov.in/x  ' }).values.official_notice_url === 'https://ssc.gov.in/x', 'a pasted link is trimmed');
    for (const bad of ['-1', '1.5', '1e3', 'abc', '10000001']) assert(r({ totalVacancies: bad }).errors.includes(MSG.count), `posts refused: ${bad}`);
    assert(r({ totalVacancies: '0' }).values.total_vacancies === 0 && r({ totalVacancies: '39481' }).values.total_vacancies === 39481, 'posts 0 and 39481 accepted');
    for (const bad of ['1999', '2101', '20x6', '']) assert(r({ cycleYear: bad }).errors.includes(MSG.year), `year refused: ${bad}`);
    for (const bad of ['scheduled', 'cancelled', '']) assert(r({ status: bad }).errors.includes(MSG.status), `status refused: ${bad}`);
    assert(r({ status: 'Upcoming' }).values.status === 'upcoming', 'status lower-cased');
    for (const bad of ['2026-02-30', '2026-13-01', '13/12/2026']) assert(r({ resultDate: bad }).errors.length === 1, `day refused: ${bad}`);
    const partial = r({ resultDate: '2027-03-01' });
    assert(Object.keys(partial.values).join() === 'result_date', 'only the field sent is returned (partial-form safety)');
    assert(r({}).errors.length === 0 && Object.keys(r({}).values).length === 0, 'nothing sent → nothing written');
    const cleared = r({ examWindowStart: '', officialNoticeUrl: '', totalVacancies: '' });
    assert(cleared.values.exam_window_start === null && cleared.values.official_notice_url === null && cleared.values.total_vacancies === null, '"" is a deliberate clear');
  };
  const src = read(INPUT);
  rule(src);
  fires(() => rule(swap(src, 'return u.protocol === "https:" && Boolean(u.hostname) && !u.username && !u.password && /^https:\\/\\//i.test(v);', 'return Boolean(u.hostname);')), 'http accepted');
  fires(() => rule(swap(src, 'if (!/^\\d+$/.test(v) ||', 'if (')), 'negative posts accepted');
  fires(() => rule(swap(src, '    if (!has(f.name)) continue; // not sent → not written\n', '')), 'absent fields written');
  return 'link, posts, year, status, days, partial';
});

test('C-2 checkCycleOrder: result before exam end, admit card after exam start, reversed windows refused; equal days fine; unrelated old data never blocks', () => {
  const rule = (src) => {
    const { checkCycleOrder, MSG } = loader({ [INPUT]: src })(INPUT);
    const stored = { exam_window_start: '2027-01-10', exam_window_end: '2027-02-20' };
    assert(checkCycleOrder(stored, { result_date: '2027-02-19' }).includes(MSG.result), 'result before exam end');
    assert(checkCycleOrder(stored, { result_date: '2027-02-20' }).length === 0, 'result on the exam end day is fine');
    assert(checkCycleOrder({ exam_window_start: '2027-01-10' }, { result_date: '2027-01-09' }).includes(MSG.resultStart), 'no end: result before exam start');
    assert(checkCycleOrder(stored, { admit_card_date: '2027-01-11' }).includes(MSG.admitCard), 'admit card after exam start');
    assert(checkCycleOrder(stored, { admit_card_date: '2027-01-10' }).length === 0, 'admit card on the exam start day is fine');
    assert(checkCycleOrder({}, { application_start_date: '2026-07-10', application_end_date: '2026-07-01' }).includes(MSG.applyOrder), 'applications reversed');
    assert(checkCycleOrder({}, { exam_window_start: '2027-02-01', exam_window_end: '2027-01-01' }).includes(MSG.examOrder), 'exam window reversed');
    assert(checkCycleOrder({ ...stored, admit_card_date: '2027-01-08' }, { exam_window_start: '2027-01-05' }).includes(MSG.admitCard), 'moving the exam start before the stored admit card');
    const oldBad = { application_start_date: '2026-07-10', application_end_date: '2026-07-01' };
    assert(checkCycleOrder(oldBad, { total_vacancies: 10 }).length === 0, 'an old inconsistency elsewhere never blocks an unrelated edit');
  };
  const src = read(INPUT);
  rule(src);
  fires(() => rule(swap(src, 'if (result && exEnd && result < exEnd &&', 'if (false &&')), 'result rule off');
  fires(() => rule(swap(src, 'if (admit && exStart && admit > exStart &&', 'if (false &&')), 'admit rule off');
  fires(() => rule(swap(src, 'if (appStart && appEnd && appEnd < appStart && sent("application_start_date", "application_end_date"))', 'if (appStart && appEnd && appEnd < appStart)')), 'unrelated old data blocks');
  return 'result, admit card, windows, unrelated';
});

const KEYS = ['cycle_year', 'status', 'notification_date', 'application_start_date', 'application_end_date', 'exam_window_start', 'exam_window_end', 'admit_card_date', 'result_date', 'official_notice_url', 'total_vacancies'];
test('C-3 migration: 4 CHECKs, partial audited fn_exam_cycle_save (all 11 fields), INVOKER service_role only; the rollback drops it all', () => {
  const rule = (sql, rb) => {
    const s = sqlCode(sql);
    for (const c of ['admit_card_date', 'result_date', 'official_notice_url', 'total_vacancies']) assert(new RegExp(`ADD COLUMN IF NOT EXISTS ${c}\\b`).test(s), `column ${c} (idempotent)`);
    assert(/exam_cycles_total_vacancies_nonneg CHECK \(total_vacancies IS NULL OR total_vacancies >= 0\)/.test(s), 'posts >= 0');
    assert(/CHECK \(result_date IS NULL OR exam_window_end IS NULL OR result_date >= exam_window_end\)/.test(s), 'result >= exam end');
    assert(/CHECK \(admit_card_date IS NULL OR exam_window_start IS NULL OR admit_card_date <= exam_window_start\)/.test(s), 'admit card <= exam start');
    assert(/official_notice_url ~ '\^https:\/\//.test(s), 'https link');
    const f = sqlCode(fnBody(sql, 'fn_exam_cycle_save'));
    for (const k of KEYS) assert(new RegExp(`${k}\\s+= CASE WHEN p_values \\? '${k}' THEN`).test(f), `update writes ${k} only when sent`);
    assert(/WHERE k <> ALL \(v_keys\)[\s\S]*?RAISE EXCEPTION 'EXAM_CYCLE: unknown field %'/.test(f), 'unknown keys refused');
    assert(/'EXAM_CYCLE_CREATE', 'exam_cycle'/.test(f) && /'EXAM_CYCLE_UPDATE', 'exam_cycle', p_id, v_from, v_to/.test(f), 'audit rows (create / update with the changed columns)');
    assert(/n\.value IS DISTINCT FROM o\.value/.test(f), 'only the changed columns');
    assert(!/SECURITY DEFINER/.test(f), 'INVOKER');
    assert(/REVOKE ALL ON FUNCTION public\.fn_exam_cycle_save\(uuid, uuid, jsonb, uuid, text\) FROM PUBLIC, anon, authenticated;/.test(sql) && /GRANT EXECUTE ON FUNCTION public\.fn_exam_cycle_save\(uuid, uuid, jsonb, uuid, text\) TO service_role;/.test(sql), 'service_role only');
    assert(!/\bBEGIN;|\bCOMMIT;/.test(s), 'no BEGIN / COMMIT (the runner owns the transaction)');
    const r = sqlCode(rb);
    for (const x of ['DROP FUNCTION IF EXISTS public.fn_exam_cycle_save', 'DROP FUNCTION IF EXISTS public.fn_category_delete', 'DROP COLUMN IF EXISTS total_vacancies', 'DROP COLUMN IF EXISTS official_notice_url', 'DROP COLUMN IF EXISTS result_date', 'DROP COLUMN IF EXISTS admit_card_date', 'DROP CONSTRAINT IF EXISTS exam_cycles_admit_card_before_exam'])
      assert(r.includes(x), `rollback: ${x}`);
  };
  const sql = migration();
  const rb = rollback();
  rule(sql, rb);
  fires(() => rule(swap(sql, "result_date            = CASE WHEN p_values ? 'result_date' THEN (p_values->>'result_date')::date ELSE result_date END", "result_date            = (p_values->>'result_date')::date"), rb), 'a field blanked when not sent');
  fires(() => rule(swap(sql, "'EXAM_CYCLE_UPDATE', 'exam_cycle', p_id, v_from, v_to", "'X', 'exam_cycle', p_id, v_from, v_to"), rb), 'no update audit');
  fires(() => rule(sql, swap(rb, 'DROP COLUMN IF EXISTS admit_card_date;', '')), 'rollback leaves a column');
  return '4 CHECKs, 11 partial fields, audit, rollback';
});

test('C-4 cycle actions: admin + staff, readCycleForm + checkCycleOrder, the audited RPC; no direct exam_cycles write left', () => {
  const rule = (src) => {
    for (const n of ['createScheduleAction', 'updateScheduleAction']) {
      const b = code(actionBody(src, n));
      // RBAC-FIX R-A: admin + staff = the guard names a key both presets hold. RBAC-RB (owner 20 Dec 2026): exams.edit (was
      // mocks.edit) — the Cycles page opens with exams.edit, so opening and saving need the same key
      const key = (b.match(/guardAdminAction\(\{ permission: "([a-z_.]+)" \}\)/) || [])[1];
      assert(key === 'exams.edit' && PRESETS_D1.staff.permissions.includes(key) && PRESETS_D1.admin.permissions.includes(key), `${n}: admin + staff (owner answer 2)`);
      assert(/readCycleForm\(\(n\) => formData\.get\(n\), \(n\) => formData\.has\(n\)\)/.test(b), `${n}: server validation through readCycleForm`);
      assert(/checkCycleOrder\(/.test(b), `${n}: date order checked on the server`);
      assert(/saveCycle\(/.test(b), `${n}: the audited save`);
    }
    assert(/checkCycleOrder\(before as CycleValues, values\)/.test(code(actionBody(src, 'updateScheduleAction'))), 'update checks against the stored row');
    assert(/supabase\.rpc\("fn_exam_cycle_save"/.test(src), 'saveCycle calls fn_exam_cycle_save');
    assert(!/\.from\("exam_cycles"\)\.(insert|update|upsert|delete)\(/.test(code(src)), 'no direct exam_cycles write in the admin actions');
  };
  const src = read(ACTIONS);
  rule(src);
  fires(() => rule(swap(src, '  const order = checkCycleOrder(before as CycleValues, values);\n  if (order.length) return { error: order.join(" ") };\n', '')), 'update without the order check');
  fires(() => rule(src.replace('export async function toggleScheduleStatusAction', 'async function x() { const s = createAdminServerSupabaseClient(); await s.from("exam_cycles").update({ status: "a" }); }\nexport async function toggleScheduleStatusAction')), 'a direct write');
  return 'guard, validation, audited RPC';
});

test('C-5 display: six steps in date order; facts line (posts en-IN; the link only when https + safe)', () => {
  const rule = (viewSrc, cycSrc) => {
    const { cycleTimeline, cycleFacts, datesIncomplete } = loader({ [VIEW]: viewSrc })(VIEW);
    const c = { id: 'x', cycleYear: 2026, status: 'active', notificationDate: '2026-06-01', applicationStartDate: '2026-06-10', applicationEndDate: '2026-07-04', examWindowStart: '2027-01-10', examWindowEnd: '2027-02-20', admitCardDate: '2026-12-28', resultDate: '2027-04-01', officialNoticeUrl: 'https://ssc.gov.in/n.pdf', totalVacancies: 39481 };
    const steps = cycleTimeline(c, '2026-12-13');
    assert(steps.map((s) => s.key).join() === 'notification,applyOpens,applyCloses,admitCard,examWindow,result', `six steps in order: ${steps.map((s) => s.key)}`);
    assert(steps[3].label === 'Admit card' && steps[3].date === '28 Dec 2026' && steps[5].label === 'Result' && steps[5].date === '1 Apr 2027', 'labels + India dates');
    const f = cycleFacts(c);
    assert(f.posts === '39,481' && f.noticeHref === 'https://ssc.gov.in/n.pdf', `facts ${JSON.stringify(f)}`);
    assert(cycleFacts({ ...c, totalVacancies: 150000 }).posts === '1,50,000', 'en-IN grouping');
    for (const bad of ['http://ssc.gov.in/n.pdf', 'javascript:alert(1)', 'https://a b']) assert(cycleFacts({ ...c, officialNoticeUrl: bad }).noticeHref === null, `unsafe link never an href: ${bad}`);
    assert(cycleFacts({ ...c, totalVacancies: null }).posts === 'Not set', 'empty posts');
    assert(!datesIncomplete({ ...c, admitCardDate: null, resultDate: null }), 'admit card / result do not count toward "Dates incomplete"');
    const k = code(cycSrc);
    assert(/href=\{facts\.noticeHref\} target="_blank" rel="noopener noreferrer"/.test(k), 'the link opens safely in a new tab');
    for (const n of ['admitCardDate', 'resultDate', 'officialNoticeUrl', 'totalVacancies']) assert(new RegExp(`name="${n}"`).test(k), `side panel field ${n}`);
  };
  const view = read(VIEW);
  const cyc = read(CYC);
  rule(view, cyc);
  fires(() => rule(swap(view, 'noticeHref: c.officialNoticeUrl && isNoticeUrl(c.officialNoticeUrl) ? c.officialNoticeUrl : null', 'noticeHref: c.officialNoticeUrl'), cyc), 'unsafe link rendered');
  fires(() => rule(view, swap(cyc, 'rel="noopener noreferrer"', 'rel="noopener"')), 'no noreferrer');
  return 'steps, facts, fields';
});

test('S-1 student: cycleInfo counts admit card + result; the service maps the new columns; Students see passes them; status select = DB values', () => {
  const rule = (page, svc, students, cyc) => {
    assert(/\[L\.admitCard, cycle\.admitCardDate \?\? null\]/.test(page) && /\[L\.result, cycle\.resultDate \?\? null\]/.test(page), 'cycleInfo lists admit card + result');
    assert(/admitCardDate: targetCycle\.admit_card_date \|\| null/.test(svc) && /resultDate: targetCycle\.result_date \|\| null/.test(svc) && /totalVacancies: typeof targetCycle\.total_vacancies === 'number'/.test(svc), 'the service maps admit card / result / posts');
    assert(/admitCardDate: c\.admitCardDate/.test(students) && /resultDate: c\.resultDate/.test(students), 'the admin Students see passes them');
    const opts = (/const STATUS_OPTIONS[\s\S]*?\];/.exec(cyc) || [''])[0];
    const vals = [...opts.matchAll(/\["([a-z]+)", /g)].map((m) => m[1]).sort().join();
    assert(vals === 'active,archived,completed,upcoming', `status options = the DB's values (${vals})`);
  };
  const page = read('lib/exams/exam-page.ts');
  const svc = read('services/exam-knowledge/exam-knowledge-candidate.service.ts');
  const students = read('lib/admin/cycles-students.ts');
  const cyc = read(CYC);
  rule(page, svc, students, cyc);
  // the real cycleInfo (the student page's function) picks the admit card as the next date
  const { cycleInfo } = loader()('lib/exams/exam-page.ts');
  const info = cycleInfo({ cycleYear: 2026, status: 'active', notificationDate: null, applicationStartDate: null, applicationEndDate: null, examStartDate: '2027-01-10', examEndDate: '2027-02-20', admitCardDate: '2026-12-28', resultDate: '2027-04-01' }, new Date('2026-12-13T06:30:00Z'));
  assert(info && info.next === 'Next: admit cards out on 28 Dec 2026', `Next line: ${info && info.next}`);
  const later = cycleInfo({ cycleYear: 2026, status: 'active', notificationDate: null, applicationStartDate: null, applicationEndDate: null, examStartDate: '2027-01-10', examEndDate: '2027-02-20', admitCardDate: '2026-12-28', resultDate: '2027-04-01' }, new Date('2027-03-01T06:30:00Z'));
  assert(later && later.next === 'Next: result on 1 Apr 2027', `Next line after the exam: ${later && later.next}`);
  fires(() => rule(swap(page, '      [L.result, cycle.resultDate ?? null], // ADMIN-DATA-1\n', ''), svc, students, cyc), 'result not counted');
  fires(() => rule(page, svc, students, swap(cyc, '["upcoming", "Upcoming"],', '["scheduled", "Scheduled"],')), 'a status the DB refuses');
  return 'Next line, mapping, statuses';
});

test('G-1 registered in the CI offline list', () => {
  const wf = read('.github/workflows/ci-gates.yml');
  assert(/q ADMIN-DATA-1 node scripts\/test_admin_data_1\.cjs \|\| fail=1/.test(wf), 'ADMIN-DATA-1 is in the Offline gates step');
});

(async () => {
  for (const t of pending) await t();
  console.log(`ADMIN-DATA-1 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
