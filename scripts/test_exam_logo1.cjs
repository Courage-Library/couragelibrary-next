#!/usr/bin/env node
/**
 * EXAM-LOGO-1 — offline gate (the database side is scripts/live/test_exam_logo1.cjs).
 *   P-1 a real PNG / JPEG / WebP becomes a 512 × 512 WebP: re-encoded (new bytes), metadata stripped (no EXIF / XMP /
 *       ICC), content hash = sha256 of the output; a non-square image is padded with transparency
 *   P-2 refused by its BYTES: SVG and HTML renamed .png, a PNG header on garbage, a GIF, an empty file
 *   P-3 refused: over 1 MB; under 256 × 256
 *   E-1 createExamDraft (every caller): no body → refused; an inactive or unknown body → refused; a body without a logo →
 *       refused; with a logo → created. NO "first org" fallback query and NO inline body creation (negative control:
 *       the old fallback would have picked the first body)
 *   E-2 the importer refuses a spec without organization.name before any write
 *   E-3 the logo actions are ADMIN only (guardAdminAction with no allowStaff), process before storing, store under the
 *       content hash, delete an old file only after the row switched; the create action refuses an inline new body
 *   D-1 display: the logo badge always has a fixed box (width / height; no layout shift), lazy unless priority; the exam
 *       layout shows the logo + the not-affiliated line; the exams list, the landing cards, the admin list (+ "Logo
 *       missing") and Today use it; a coming-soon exam page ends with the not-affiliated line too (EXAM-LOGO-1.1);
 *       the upload input accepts PNG / JPG / WebP only (never SVG)
 *   P-4 LOGO-P0 (2026-10-31): sharp is loaded lazily — with sharp UNLOADABLE the module still loads, processLogo returns
 *       UNAVAILABLE ("nothing was saved"), the action catches any throw, the health probe says false (negative control)
 *       and true with sharp working; next.config lists the Linux libvips files for the routes that run the pipeline
 *   P-5 LOGO-P0b (ROOT CAUSE: the upload Server Action body went over Next's 1 MB limit → 413 → thrown → error boundary):
 *       the browser guard refuses a payload > 1 MB with the owner's message and passes 0.95 MB; bodySizeLimit 2mb; every
 *       logo action call in the drawer goes through guarded(); no other client file calls a logo action; the bulk / reward
 *       image actions cap 1 MB; import-draft + question manager catch; negative control: an unwrapped call is detected
 *   P-6 LOGO-MEDIA-1: logo URLs are same-origin (/media/logos/<path>, rewritten server-side to the bucket) so public HTML
 *       never names the storage host / project ref (the anonymous smoke's project-ref scan); malformed paths → null
 *   D-2 LOGO-PLACEMENT (owner 2026-10-31): the logo sits inline immediately BEFORE the exam name — hub / course /
 *       exam-topic headers (md 48), cards on / and /exams (sm 32), admin rows (xs 28); no separate strip in the layout
 * Run: node scripts/test_exam_logo1.cjs
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) return origResolve.call(this, path.resolve(ROOT, request.slice(2)), parent, isMain, options);
  return origResolve.call(this, request, parent, isMain, options);
};
const origLoad = Module._load;
let sharpBroken = false; // P-4: simulates a missing native binary (what production hit)
Module._load = function (request, parent, isMain) {
  if (request === 'server-only') return {};
  if (sharpBroken && request === 'sharp') throw new Error('Could not load the "sharp" module (simulated)');
  if (request === '@/lib/supabase/server' || /lib[\\/]supabase[\\/]server/.test(request)) return { createAdminServerSupabaseClient: () => { throw new Error('a stub client is passed in the gate'); }, createServerSupabaseClient: async () => { throw new Error('not used'); } };
  return origLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } });
  module._compile(out.outputText, filename);
};
const sharp = require(path.join(ROOT, 'node_modules/sharp'));

let passed = 0;
let failed = 0;
const results = [];
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 700)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const LI = require(path.join(ROOT, 'lib/logos/logo-image.ts'));
const svcMod = require(path.join(ROOT, 'services/exam-onboarding/exam-onboarding.service.ts'));

const img = (w, h, fmt, opts = {}) => {
  let p = sharp({ create: { width: w, height: h, channels: 4, background: { r: 30, g: 64, b: 175, alpha: 1 } } });
  if (opts.exif) p = p.withMetadata({ exif: { IFD0: { Copyright: 'SECRET-OWNER-NOTE', Artist: 'someone' } } });
  return p[fmt](fmt === 'jpeg' ? { quality: 90 } : {}).toBuffer();
};

(async () => {
  await test('P-1 PNG / JPEG / WebP → a re-encoded 512 × 512 WebP, metadata stripped, hash = sha256(output); non-square padded with transparency', async () => {
    for (const fmt of ['png', 'jpeg', 'webp']) {
      const input = await img(400, 400, fmt, { exif: fmt === 'jpeg' });
      const r = await LI.processLogo(input);
      assert(r.ok, `${fmt}: ${r.message}`);
      const m = await sharp(r.webp).metadata();
      assert(m.format === 'webp' && m.width === 512 && m.height === 512, `${fmt}: out ${m.format} ${m.width}×${m.height}`);
      assert(!m.exif && !m.xmp && !m.icc && !m.iptc, `${fmt}: metadata kept`);
      assert(!r.webp.equals(input) && r.sha256 === crypto.createHash('sha256').update(r.webp).digest('hex'), `${fmt}: hash / re-encode`);
      // HOME-1: the sized copies (64 / 128 px WebP, no metadata), each a fraction of the original
      for (const px of [64, 128]) {
        const v = await sharp(r.variants[px]).metadata();
        assert(v.format === 'webp' && v.width === px && v.height === px && !v.exif && r.variants[px].length < r.webp.length, `${fmt}: variant ${px}: ${v.format} ${v.width} ${r.variants[px].length}`);
      }
      if (fmt === 'jpeg') assert(!r.webp.includes(Buffer.from('SECRET-OWNER-NOTE')), 'EXIF text survived');
    }
    const wide = await LI.processLogo(await img(800, 300, 'png'));
    const px = await sharp(wide.webp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const alphaAt = (x, y) => px.data[(y * px.info.width + x) * 4 + 3];
    assert(wide.ok && alphaAt(256, 5) === 0 && alphaAt(256, 256) > 0, 'a wide image is padded top / bottom with transparency');
    return 'png, jpeg (EXIF stripped), webp; 800×300 padded';
  });

  await test('P-2 refused by the bytes: SVG / HTML renamed .png, a PNG header on garbage, a GIF, an empty file', async () => {
    const svg = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><script>alert(1)</script><rect width="512" height="512"/></svg>');
    const html = Buffer.from('<!doctype html><html><body><img src=x onerror=alert(1)></body></html>');
    const fakePng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(2048)]);
    const gif = Buffer.from('GIF89a' + 'x'.repeat(100));
    const out = {};
    for (const [k, b] of Object.entries({ svg, html, fakePng, gif, empty: Buffer.alloc(0) })) out[k] = (await LI.processLogo(b)).code;
    assert(out.svg === 'NOT_AN_IMAGE' && out.html === 'NOT_AN_IMAGE' && out.gif === 'NOT_AN_IMAGE' && out.empty === 'EMPTY' && ['UNREADABLE', 'NOT_AN_IMAGE'].includes(out.fakePng), JSON.stringify(out));
    assert(LI.sniffLogoFormat(svg) === null && LI.sniffLogoFormat(await img(300, 300, 'png')) === 'png', 'sniffer');
    return JSON.stringify(out);
  });

  await test('P-3 refused: over 1 MB; under 256 × 256', async () => {
    const big = await sharp(crypto.randomBytes(900 * 900 * 3), { raw: { width: 900, height: 900, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
    assert(big.length > 1024 * 1024, `noise image only ${big.length} bytes`);
    const r1 = await LI.processLogo(big);
    const r2 = await LI.processLogo(await img(200, 300, 'png'));
    assert(r1.code === 'TOO_LARGE' && r2.code === 'TOO_SMALL', JSON.stringify([r1.code, r2.code]));
    return `${(big.length / 1048576).toFixed(2)} MB refused; 200×300 refused`;
  });

  // a recording stub of the supabase query builder for the create path
  const stub = (orgRow) => {
    const calls = [];
    const builder = (table) => {
      const st = { table, ops: [] };
      const b = {
        select: (c) => (st.ops.push(['select', c]), b),
        eq: (c, v) => (st.ops.push(['eq', c, v]), b),
        limit: (n) => (st.ops.push(['limit', n]), b),
        or: (x) => (st.ops.push(['or', x]), b),
        insert: (row) => (st.ops.push(['insert', row]), b),
        maybeSingle: async () => {
          calls.push(st);
          if (table === 'conducting_orgs') return { data: st.ops.some((o) => o[0] === 'eq' && o[1] === 'id') ? orgRow : { id: 'first-org' } };
          return { data: null };
        },
        single: async () => (calls.push(st), { data: { id: 'new-exam', title: 'T', slug: 't' }, error: null }),
      };
      return b;
    };
    return { calls, from: builder };
  };
  await test('E-1 createExamDraft: no body / unknown / inactive / no logo → refused; with a logo → created; NO first-org fallback, NO inline body', async () => {
    const S = svcMod.ExamOnboardingService;
    const run = async (params, orgRow) => {
      const sb = stub(orgRow);
      try { await S.createExamDraft({ title: 'Test Exam', slug: 'test-exam', ...params }, sb); return { ok: true, calls: sb.calls }; }
      catch (e) { return { ok: false, logo: e instanceof svcMod.ExamLogoRequiredError, msg: e.message, calls: sb.calls }; }
    };
    const none = await run({}, null);
    const unknown = await run({ orgId: 'o1' }, null);
    const inactive = await run({ orgId: 'o1' }, { id: 'o1', name: 'Board', is_active: false, logo_path: 'orgs/x.webp' });
    const noLogo = await run({ orgId: 'o1' }, { id: 'o1', name: 'Board', is_active: true, logo_path: null });
    const good = await run({ orgId: 'o1' }, { id: 'o1', name: 'Board', is_active: true, logo_path: 'orgs/o1/a.webp' });
    const inline = await run({ newOrgName: 'Brand New Board' }, null);
    assert(!none.ok && none.logo && !unknown.ok && unknown.logo && !inactive.ok && !noLogo.ok && noLogo.logo && /has no logo yet/.test(noLogo.msg), JSON.stringify([none.msg, unknown.msg, inactive.msg, noLogo.msg]));
    assert(good.ok && good.calls.some((c) => c.table === 'exams' && c.ops.some((o) => o[0] === 'insert' && o[1].org_id === 'o1')), 'a body with a logo should create the exam');
    assert(!inline.ok && inline.logo, 'an inline new body must be refused');
    const all = [none, unknown, inactive, noLogo, good, inline].flatMap((r) => r.calls);
    assert(!all.some((c) => c.table === 'conducting_orgs' && c.ops.some((o) => o[0] === 'limit')), 'a "first org" (limit 1) query was made — the fallback is back');
    assert(!all.some((c) => c.table === 'conducting_orgs' && c.ops.some((o) => o[0] === 'insert')), 'a body was created inline');
    const src = read('services/exam-onboarding/exam-onboarding.service.ts');
    assert(!/from\('conducting_orgs'\)\.select\('id'\)\.limit\(1\)/.test(src) && !/newOrgName/.test(src.slice(src.indexOf('static async createExamDraft'), src.indexOf('static async createExamDraft') + 3000)), 'fallback / inline body in the source');
    return 'refused ×5, created ×1; no fallback query';
  });

  await test('E-2 the importer refuses a spec without organization.name before any write', async () => {
    const I = require(path.join(ROOT, 'services/exam-onboarding/exam-onboarding-importer.service.ts'));
    const sb = stub(null);
    let err = null;
    try { await I.ExamOnboardingImporterService.commitImportDraft({ exam: { title: 'X Exam', slug: 'x-exam' } }, { customSupabase: sb }); } catch (e) { err = e; }
    assert(err && err instanceof svcMod.ExamLogoRequiredError && /must name the exam's conducting body/.test(err.message) && sb.calls.length === 0, `${err && err.message} / ${sb.calls.length} call(s)`);
    assert(!/Central Recruitment Commission/.test(read('services/exam-onboarding/exam-onboarding-importer.service.ts')), 'the default body is back');
  });

  await test('E-3 logo actions: admin only, processed before stored, content-hash path, old file deleted only after the row switched; inline new body refused by the create action', async () => {
    const a = read('app/(site)/admin/exams/logo-actions.ts');
    // RBAC-FIX R-A: the guard names its permission; admin only = exams.branding, a key the Staff preset lacks
    const lgP = require('./lib/rbac-access-fixture.cjs').readPresets(ROOT);
    assert(lgP.all.includes('exams.branding') && !lgP.presets.staff.permissions.includes('exams.branding'), 'the Staff preset must lack exams.branding');
    const exported = [...a.matchAll(/export async function (\w+)\([^)]*\)[^\n]*\{\n\s*const auth = await guardAdminAction\(\{ permission: "exams\.branding" \}\);/g)].map((m) => m[1]);
    assert(exported.length === 10 && (a.match(/^export async function /gm) || []).length === 10 && !/allowStaff/.test(a), `every exported logo action must call the admin-only guard first: ${exported}`); // HOME-1: + category icon upload / remove + category save; ADMIN-DATA-1: + category delete
    // HOME-1: the original AND its sized copies are stored before the row switches; old files (+ copies) go only after
    // (HOME-1: the audited switch is rpcSet → fn_logo_set / fn_category_icon_set; the order is checked inside setLogo)
    const body = a.slice(a.indexOf('async function setLogo('));
    const order = ['processLogo(', '.upload(path', '.upload(withVariant(path, px)', 'rpcSet(db, kind', 'remove(withVariants(oldPath))'].map((x) => body.indexOf(x));
    assert(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), `order ${order}`);
    assert(/\$\{processed\.sha256\}\.webp/.test(a) && /contentType: "image\/webp"/.test(a) && /upsert: false/.test(a), 'content-hash path, webp, no overwrite');
    assert(/if \(!existed\) await db\.storage\.from\(LOGO_BUCKET\)\.remove\(withVariants\(path\)\)/.test(a) && /const withVariants = \(path: string\) => \[path, \.\.\.LOGO_VARIANTS\.map/.test(a), 'a failed save removes only the new files (original + sized copies)');
    const act = read('app/(site)/admin/exams/actions.ts');
    assert(/formData\.get\("newOrgName"\)[\s\S]{0,80}\.trim\(\)\) \{\s*return \{ error: "Add the conducting body/.test(act), 'create action: inline body');
  });

  await test('D-1 display + inputs: fixed box, lazy; the exam layout shows the logo + the not-affiliated line; lists / landing / admin (+ Logo missing) / Today use it; upload inputs PNG / JPG / WebP only', async () => {
    const badge = read('components/exams/exam-logo-badge.tsx');
    assert(/width=\{px\} height=\{px\}/.test(badge) && /style=\{\{ width: px, height: px \}\}/.test(badge) && /loading=\{priority \? "eager" : "lazy"\}/.test(badge) && !/from "next\/image"/.test(badge) && /Courage Library is an independent platform and is not affiliated with \{body\}\./.test(badge), 'badge');
    const layout = read('app/(site)/exams/[slug]/layout.tsx');
    assert(/<NotAffiliatedLine body=\{brand\.bodyName\} \/>/.test(layout) && /if \(!brand\) return <>\{children\}<\/>;/.test(layout), 'exam layout');
    for (const f of ['app/(public)/exams/page.tsx', 'components/exams/category-page.tsx']) assert(/<ExamLogoBadge logo=\{(exam|e)\.logo\}/.test(read(f)), f); // HOME-1: home has no exam cards
    // EXAM-LOGO-1.1: an inactive "coming soon" exam page has no logo strip but still ends with the not-affiliated line
    const soon = read('components/public/coming-soon-hub.tsx');
    assert(/<NotAffiliatedLine body=\{body\} \/>/.test(soon) && /<ComingSoonHub title=\{soon\.title\} body=\{soon\.body\} \/>/.test(read('app/(site)/exams/[slug]/page.tsx')), 'coming-soon hub: no not-affiliated line');
    const soonList = /comingSoon: \[([\s\S]*?)\]/.exec(read('content/landing.ts'));
    assert(soonList && (soonList[1].match(/slug:/g) || []).length === (soonList[1].match(/body: "[^"]+"/g) || []).length, 'a coming-soon exam without its conducting body');
    const view = read('components/admin/exam-onboarding/exam-management-view.tsx');
    // ADMIN-UX-3: the list keeps the logo + "Logo missing"; the bodies grid moved to its own tab (/admin/exams/bodies)
    assert(/<ExamLogoBadge/.test(view) && /Logo missing/.test(view) && /<ConductingBodiesPanel orgs=\{visibleBodies\(orgs, viewer\.userEmail\)\} canEdit=\{viewer\.can\("exams\.branding"\)\} usage=\{usage\} \/>/.test(read('app/(site)/admin/exams/bodies/page.tsx')), 'admin list'); // RBAC-FIX R-A: edit = exams.branding
    // ADMIN-UX-15 (owner decision 8): the reminder moved from Today's "Also" line into the Dashboard's Needs you — same
    // query (no own / body logo, the internal QA exam excluded), shown whenever it is not 0
    const dash = read('lib/admin/dashboard.ts');
    assert(/async function examsWithoutLogo\(/.test(dash) && /\.neq\("slug", "qa-syllabus-test"\)/.test(dash) && /return !e\.logo_override_path && !org\?\.logo_path;/.test(dash) && /if \(logos !== 0 && can\("exams\.edit"\)\) items\.push\(\{ key: "logos", label: "Exams without a logo"/.test(dash) /* RBAC-FIX R-A: for whoever can open /admin/exams (exams.edit; the Staff preset holds it) */ && /getNeedsYou/.test(read('app/(site)/admin/page.tsx')), 'Dashboard Needs you');
    // LOGO-UX-1: the one logo editor (drawer) is the only file input for logos
    for (const f of ['components/admin/logos/logo-drawer.tsx']) {
      const s = read(f);
      const accepts = [...s.matchAll(/accept=\{([A-Z_]+)\}/g)].map((m) => m[1]);
      assert(accepts.length === 1 && accepts[0] === 'LOGO_ACCEPT' && /export const LOGO_ACCEPT = "image\/png,image\/jpeg,image\/webp";/.test(read('lib/logos/logo-upload-guard.ts')), `${f}: accept list ${accepts}`);
      assert(!/type="file"/.test(read('components/admin/exam-onboarding/conducting-bodies-panel.tsx') + read('components/admin/exam-onboarding/exam-logo-override.tsx') + read('components/admin/exam-onboarding/exam-row-menu.tsx')), 'a second logo file input');
    }
    assert(!/svg/i.test(read('lib/logos/logo-image.ts').replace(/(\/\*[\s\S]*?\*\/|\/\/.*$)/gm, '').replace(/"Upload a PNG, JPG or WebP image \(SVG and other files are not accepted\)\."/g, '')), 'the processor must not handle SVG');
  });

  await test('P-4 LOGO-P0: sharp loads lazily; unloadable sharp → module still loads, UNAVAILABLE, health false (negative control); action catches; Linux libvips traced', async () => {
    const src = read('lib/logos/logo-image.ts');
    assert(!/^import sharp from "sharp"/m.test(src) && /^import type SharpFn from "sharp";/m.test(src) && /import\("sharp"\)/.test(src), 'sharp must be imported lazily (type-only at module level)');
    const fresh = (rel) => { const f = path.join(ROOT, rel); delete require.cache[f]; return require(f); };
    const png = await img(300, 300, 'png');
    sharpBroken = true;
    let broken;
    try {
      const L = fresh('lib/logos/logo-image.ts'); // must not throw: nothing loads sharp at module level
      const H = fresh('lib/logos/image-health.ts');
      broken = { r: await L.processLogo(png), h: await H.imagePipelineWorks() };
    } finally {
      sharpBroken = false;
    }
    assert(broken.r.ok === false && broken.r.code === 'UNAVAILABLE' && /nothing was saved/.test(broken.r.message), `broken sharp: ${JSON.stringify(broken.r).slice(0, 160)}`);
    assert(broken.h === false, 'health probe must say false when sharp cannot load');
    const L2 = fresh('lib/logos/logo-image.ts');
    const H2 = fresh('lib/logos/image-health.ts');
    assert((await L2.processLogo(png)).ok === true && (await H2.imagePipelineWorks()) === true, 'pipeline / health with a working sharp');
    const act = read('app/(site)/admin/exams/logo-actions.ts');
    assert(act.includes('await processLogo(Buffer.from(await file.arrayBuffer())).catch(() => ({ ok: false as const, message: LOGO_UNAVAILABLE }))'), 'the action must catch a processing throw');
    const route = read('app/api/health/image/route.ts');
    assert(/NextResponse\.json\(\{ ok \}/.test(route) && !/message|error|version/.test(route.replace(/\/\*[\s\S]*?\*\//g, '')), 'health route returns { ok } only');
    const cfg = read('next.config.ts');
    assert(/"\.\/node_modules\/@img\/sharp-libvips-linux-x64\/\*\*\/\*"/.test(cfg) && /"\/admin\/exams": SHARP_LINUX_FILES/.test(cfg) && /"\/api\/health\/image": SHARP_LINUX_FILES/.test(cfg), 'next.config: Linux sharp files traced for the pipeline routes');
    return 'broken → UNAVAILABLE + health false; working → ok + health true';
  });

  await test('P-5 LOGO-P0b: browser size guard (1.5 MB refused / 0.95 MB passes), bodySizeLimit 2mb, every logo action call guarded, other upload actions capped; negative control', async () => {
    const G = require(path.join(ROOT, 'lib/logos/logo-upload-guard.ts'));
    const big = G.uploadSizeProblem(Math.round(1.5 * 1024 * 1024));
    assert(big === 'File is 1.5 MB; maximum is 1 MB. Resize to 512×512 and try again.', `1.5 MB: ${big}`);
    assert(G.uploadSizeProblem(Math.round(0.95 * 1024 * 1024)) === null && G.uploadSizeProblem(1024 * 1024) === null && G.uploadSizeProblem(1024 * 1024 + 1) !== null, '0.95 MB / exactly 1 MB must pass; 1 MB + 1 byte must not');
    assert(G.bodySlug('Staff Selection Commission (SSC)') === 'staff-selection-commission-ssc' && G.altProblem('ab') && !G.altProblem('SSC logo'), 'slug / alt rules');
    assert(/experimental: \{\s*serverActions: \{ bodySizeLimit: "2mb" \},\s*\}/.test(read('next.config.ts')), 'next.config: serverActions.bodySizeLimit 2mb');
    const drawer = read('components/admin/logos/logo-drawer.tsx');
    const LOGO_ACTIONS = /\b(uploadOrgLogoAction|removeOrgLogoAction|uploadExamLogoOverrideAction|removeExamLogoOverrideAction|createConductingOrgWithLogoAction|uploadCategoryIconAction|removeCategoryIconAction)\(/g;
    // a call counts as guarded when its own line opens a guarded(() => …) before it (the whole line, not a fixed window)
    const unguarded = (src) => [...src.matchAll(LOGO_ACTIONS)].filter((m) => !/guarded\(\(\) => \(?/.test(src.slice(src.lastIndexOf('\n', m.index) + 1, m.index))).map((m) => m[1]);
    const calls = [...drawer.matchAll(LOGO_ACTIONS)].length;
    assert(calls === 7 && unguarded(drawer).length === 0, `drawer: ${calls} logo action call(s), unguarded: ${unguarded(drawer).join(', ')}`);
    assert(/catch \{\s*return \{ success: false, message: LOGO_MESSAGES\.failed \};/.test(drawer) && /uploadSizeProblem\(prepared\.blob\.size\)/.test(drawer), 'guarded() / the send-time size check');
    // negative control: an unwrapped call (the LOGO-P0 code) is detected
    assert(unguarded('const r = await uploadOrgLogoAction(fd);').join() === 'uploadOrgLogoAction', 'negative control: an unwrapped call was not detected');
    // no other client component calls a logo action directly
    const clientFiles = ['components/admin/exam-onboarding/conducting-bodies-panel.tsx', 'components/admin/exam-onboarding/exam-logo-override.tsx', 'components/admin/exam-onboarding/exam-management-view.tsx', 'components/admin/exam-onboarding/exam-row-menu.tsx', 'components/admin/exam-onboarding/add-exam-dialog.tsx',
      // ADMIN-UX-17: the exam page opens the same drawer
      'components/admin/exam-page/ai-prompt-button.tsx', 'components/admin/exam-page/exam-confirms.tsx', 'components/admin/exam-page/exam-page.tsx', 'components/admin/exam-page/parts.tsx', 'components/admin/exam-page/tab-cycle.tsx', 'components/admin/exam-page/tab-details.tsx', 'components/admin/exam-page/tab-guides.tsx', 'components/admin/exam-page/tab-overview.tsx', 'components/admin/exam-page/tab-posts.tsx', 'components/admin/exam-page/tab-syllabus.tsx'];
    for (const f of clientFiles) assert(![...read(f).matchAll(LOGO_ACTIONS)].length, `${f} calls a logo action outside the drawer`);
    // CF-IMAGES-HEALTH Part 1: both content-image actions store through lib/images/content-upload.ts, which refuses > 1 MB
    // before reading the file (CONTENT_IMAGE_MAX_BYTES = 1 MB); CF-IMAGES-HEALTH U-9 / U-12 prove it on real files
    assert(/storeContentImage\(file, createAdminServerSupabaseClient\(\), "question"\)/.test(read('app/(site)/admin/actions.ts')), 'bulk-import image action: not the capped content store');
    assert(/storeContentImage\(formData\.get\("file"\), createAdminServerSupabaseClient\(\), "reward"\)/.test(read('app/(site)/admin/rewards/actions.ts')) && !/10 \* 1024 \* 1024/.test(read('app/(site)/admin/rewards/actions.ts')), 'reward image action: not the capped content store');
    assert(/if \(file\.size > CONTENT_IMAGE_MAX_BYTES\) return \{ ok: false, message: M\.tooLarge \}; \/\/ before reading it/.test(read('lib/images/content-upload.ts')) && /export const CONTENT_IMAGE_MAX_BYTES = 1024 \* 1024;/.test(read('lib/images/content-image-rules.ts')), 'content store: 1 MB cap before reading');
    const imp = read('components/admin/syllabus/import-draft.tsx');
    assert((imp.match(/\.catch\(\(\) => \(\{ ok: false as const, message: ACTION_FAILED \}\)\)/g) || []).length === 2, 'syllabus import-draft: both action calls catch');
    assert(/uploadBulkImportImageAction\(formData\)\.catch\(/.test(read('components/admin/admin-question-manager.tsx')), 'question manager: image upload catches');
    assert(/createConductingOrgWithLogoAction[\s\S]*await db\.from\("conducting_orgs"\)\.delete\(\)\.eq\("id", org\.id\)/.test(read('app/(site)/admin/exams/logo-actions.ts')), 'add body with logo: the body is deleted again when its logo fails');
    return '1.5 MB refused with the owner message; 0.95 MB passes; 5 guarded calls; negative control caught';
  });

  await test('P-6 LOGO-MEDIA-1: same-origin logo URLs (no storage host in HTML); next.config rewrite + immutable cache; malformed paths refused', async () => {
    const L = require(path.join(ROOT, 'lib/logos/exam-logo.ts'));
    const p = `orgs/${'1'.repeat(8)}-1111-4111-8111-${'1'.repeat(12)}/${'a'.repeat(64)}.webp`;
    const url = L.logoPublicUrl(p);
    assert(url === `/media/logos/${p}` && !/supabase|https?:/.test(url), `url: ${url}`);
    assert(L.logoPublicUrl('orgs/x/y.webp') === null && L.logoPublicUrl(`../${p}`) === null && L.logoPublicUrl(null) === null, 'malformed paths must be refused');
    const e = L.examLogo({ org: { path: p, alt: 'SSC logo' } });
    assert(e && e.src === url, 'examLogo uses the same-origin URL');
    const cfg = read('next.config.ts');
    assert(/source: "\/media\/logos\/:path\*", destination: `\$\{base\}\/storage\/v1\/object\/public\/org-logos\/:path\*`/.test(cfg) && /source: "\/media\/logos\/:path\*", headers: \[\{ key: "Cache-Control", value: "public, max-age=31536000, immutable" \}\]/.test(cfg), 'next.config: /media/logos rewrite + immutable cache');
    assert(!/storage\/v1\/object\/public/.test(read('lib/logos/exam-logo.ts')), 'the storage URL is built in the page code again');
    return url;
  });

  await test('D-2 LOGO-PLACEMENT: logo inline before the exam name (headers md, cards sm, admin xs); no separate layout strip', async () => {
    const layout = read('app/(site)/exams/[slug]/layout.tsx');
    assert(!/ExamLogoBadge|data-exam-brand/.test(layout) && /<NotAffiliatedLine body=\{brand\.bodyName\} \/>/.test(layout), 'layout: strip removed, not-affiliated line kept');
    const before = (f, re) => assert(re.test(read(f)), `${f}: logo not immediately before the exam name`);
    before('components/exams/exam-home.tsx', /\{logo\}\s*<h1 id="page-title"/);
    before('app/(site)/exams/[slug]/page.tsx', /logo=\{<ExamBrandLogo slug=\{exam\.slug\} \/>\}/);
    before('components/public/coming-soon-hub.tsx', /logo=\{<ExamLogoBadge logo=\{null\} name=\{body\} size="md" priority \/>\}/);
    before('app/(site)/exams/[slug]/course/page.tsx', /<ExamBrandLogo slug=\{course\.exam\.slug\} \/>\s*<h1/);
    before('app/(site)/exams/[slug]/[moduleSlug]/[...rest]/page.tsx', /<ExamBrandLogo slug=\{slug\} \/>\s*<h1/);
    for (const f of ['app/(public)/exams/page.tsx', 'components/exams/category-page.tsx']) before(f, /<ExamLogoBadge logo=\{(exam|e)\.logo\} name=\{(exam|e)\.bodyName \|\| (exam|e)\.title\} size="sm" \/>\s*<CardTitle/);
    before('components/admin/exam-onboarding/exam-management-view.tsx', /size="xs" \/>\s*<div className="min-w-0">\s*<Link href=\{manageHref\(exam\)\}/); // ADMIN-UX-3 table row
    assert(/xs: 28, sm: 32, md: 48/.test(read('lib/logos/exam-logo.ts')), 'sizes');
    assert(/size = "md"/.test(read('components/exams/exam-brand-logo.tsx')) && /<ExamLogoBadge logo=\{brand\.logo\} name=\{brand\.bodyName\}/.test(read('components/exams/exam-brand-logo.tsx')), 'brand logo: fallback tile in the same place');
  });

  console.log(`\nEXAM-LOGO-1 offline: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
