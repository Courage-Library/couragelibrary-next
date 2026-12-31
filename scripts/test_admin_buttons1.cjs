/**
 * ADMIN-BUTTONS-1 (offline, reads source only). Admin buttons "C+" and squared admin status labels, scoped to the admin
 * shell; the student app and the exam engine keep the 12 px design-system buttons. Spec: docs/ux/DESIGN_SYSTEM.md §18.
 *
 *   A-01 the admin stylesheet loads ONLY from the admin layout; every rule is scoped to [data-admin-shell] and excludes
 *        [data-student-preview]; no cascade layer; no colour literal
 *   A-02 the C+ values: fully round, 48 px (40 px small), Inter 600 14 px; primary cl-blue / hover cl-blue-text / pressed
 *        cl-blue-pressed; secondary white + 1 px line + ink; text blue; delete red text; disabled 45 %; focus 2 px offset 2;
 *        status labels 6 px
 *   A-03 tokens + contrast: #475bff / #3a4beb / #2f3ecc and every admin pair registered in contrast-pairs.json (≥ 4.5:1 text)
 *   A-04 markers: shared Button / ButtonLink / legacy Button carry data-btn; legacy Badge carries data-badge; the admin
 *        class helpers carry adm-btn-*
 *   A-05 the student app and the exam engine are unchanged: the shared Button still draws 12 px (rounded-control, 44 px md),
 *        the legacy Badge still draws its own shape, nothing outside the admin sets data-admin-shell or loads the sheet;
 *        a student page (practice session) and the exam engine (submit dialog) use the shared Button outside the scope
 *   A-06 student previews inside the admin keep the student look (data-student-preview on the Knowledge preview and the
 *        design-system catalogue)
 *   A-07 status labels in the admin are never fully round (label-shaped spans: small text + horizontal padding)
 *   A-08 pill tabs are 48 px in the shared component; no per-page override (PILL-TABS-48)
 *   A-09 the shared exam picker hides its Live / Draft tag by a prop, never by CSS (PICKER-TAG-PROP)
 *   A-10 every admin delete / remove added by this lane asks first (window.confirm before the action)
 *
 * Every rule has negative controls (a mutated source must make it fail).
 * Run: node scripts/test_admin_buttons1.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 2000)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
/** A negative control: the mutated input must make the rule throw. */
function fires(fn, what) {
  let threw = false;
  try {
    fn();
  } catch (e) {
    if (e && e.setup) throw e;
    threw = true;
  }
  if (!threw) throw new Error(`negative control did not fire: ${what}`);
}
const swap = (src, a, b) => {
  if (!src.includes(a)) throw Object.assign(new Error(`negative control setup: "${a.slice(0, 70)}" not in the source`), { setup: true });
  return src.replace(a, b);
};
function walk(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(rel);
    return /\.(tsx?|css)$/.test(e.name) ? [rel] : [];
  });
}
const isAdmin = (f) => f.startsWith('app/(site)/admin/') || f.startsWith('components/admin/');

const SHEET = 'app/(site)/admin/admin-buttons.css';
const LAYOUT = 'app/(site)/admin/layout.tsx';
const ALL = [...walk('app'), ...walk('components'), ...walk('lib')];

(async () => {
  console.log('ADMIN-BUTTONS-1 offline');

  await test('A-01 the admin stylesheet: admin layout only, every rule in the admin scope, never in a student preview', () => {
    const rule = (css, importers) => {
      // the admin layout, plus screenshot fixtures (*.fixture.tsx: routes only in an EXAM_UX_FIXTURE=1 build, never deployed)
      const real = importers.filter((f) => !f.endsWith('.fixture.tsx'));
      assert(real.length === 1 && real[0] === LAYOUT, `admin-buttons.css imported by: ${real.join(', ') || 'nothing'} (must be the admin layout only)`);
      const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
      assert(!/@layer|@import|@media|@supports/.test(body), 'no cascade layer / import / media block (unlayered rules beat the utilities)');
      assert(!/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/.test(body), 'colours come from tokens only');
      const selectors = [...body.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].trim());
      assert(selectors.length >= 15, `the rules are there (${selectors.length})`);
      for (const s of selectors) {
        for (const part of s.split(/,(?![^(]*\))/)) {
          const p = part.trim();
          assert(p.startsWith('[data-admin-shell] '), `rule outside the admin shell: ${p}`);
          assert(/:not\(\[data-student-preview\] \*\)/.test(p), `rule not excluded from student previews: ${p}`);
        }
      }
      return selectors.length;
    };
    const css = read(SHEET);
    const importers = ALL.filter((f) => /\.tsx?$/.test(f) && /import\s+["'][^"']*admin-buttons\.css["']/.test(read(f)));
    const n = rule(css, importers);
    fires(() => rule(css, [...importers, 'app/(focus)/practice/session/page.tsx']), 'a student page loads the sheet');
    fires(() => rule(swap(css, '[data-admin-shell] [data-badge]', 'body [data-badge]'), importers), 'a rule widened to the whole page');
    fires(() => rule(swap(css, '[data-admin-shell] [data-badge]:not([data-student-preview] *)', '[data-admin-shell] [data-badge]'), importers), 'a rule that reaches into a student preview');
    fires(() => rule(css + '\n@layer components { [data-admin-shell] a:not([data-student-preview] *) { color: red } }', importers), 'a layered rule');
    fires(() => rule(swap(css, 'var(--color-cl-blue);', '#475bff;'), importers), 'a colour literal');
    return `${n} rules; ${LAYOUT} + ${importers.length - 1} fixture layout(s)`;
  });

  await test('A-02 C+ values: round, 48 / 40 px, Inter 600 14 px, the four kinds, disabled 45 %, focus 2 px / 2, labels 6 px', () => {
    const decl = (css, selRe) => {
      const m = css.replace(/\/\*[\s\S]*?\*\//g, '').match(new RegExp(selRe.source + '\\s*\\{([^}]*)\\}'));
      return m ? m[1] : '';
    };
    const K = (k) => new RegExp(`\\[data-admin-shell\\] :is\\(\\[data-btn="${k}"\\], \\.adm-btn-${k}\\):not\\(\\[data-student-preview\\] \\*\\)`);
    const rule = (css) => {
      const base = decl(css, /\[data-admin-shell\] :is\(\[data-btn\], \[class\*="adm-btn-"\]\):not\(\[data-student-preview\] \*\)/);
      for (const v of ['border-radius: 9999px', 'min-height: 48px', 'font-family: var(--font-sans)', 'font-size: 14px', 'font-weight: 600'])
        assert(base.includes(v), `base: ${v}`);
      assert(/min-height: 40px/.test(decl(css, /\[data-admin-shell\] :is\(\[data-btn-size="sm"\], \.adm-btn-sm\):not\(\[data-student-preview\] \*\)/)), 'small: 40 px');
      assert(/background-color: var\(--color-cl-blue\);[\s\S]*color: var\(--color-cl-white\)/.test(decl(css, K('primary'))), 'primary: cl-blue, white text');
      assert(/background-color: var\(--color-cl-blue-text\)/.test(decl(css, new RegExp(K('primary').source + ':hover'))), 'primary hover: cl-blue-text (#3a4beb)');
      assert(/background-color: var\(--color-cl-blue-pressed\)/.test(decl(css, new RegExp(K('primary').source + ':active'))), 'primary pressed: cl-blue-pressed (#2f3ecc)');
      const sec = decl(css, K('secondary'));
      assert(/background-color: var\(--color-cl-white\)/.test(sec) && /border: 1px solid var\(--color-cl-line\)/.test(sec) && /color: var\(--color-cl-charcoal\)/.test(sec), 'secondary: white, 1 px line, ink text');
      assert(/background-color: transparent/.test(decl(css, K('text'))) && /color: var\(--color-cl-blue-text\)/.test(decl(css, K('text'))), 'text: blue text only');
      assert(/background-color: transparent/.test(decl(css, K('danger'))) && /color: var\(--color-danger-700\)/.test(decl(css, K('danger'))), 'delete: red text only');
      const dis = decl(css, /\[data-admin-shell\] :is\(\[data-btn\], \[class\*="adm-btn-"\]\):not\(\[data-student-preview\] \*\):is\(:disabled, \[aria-disabled="true"\]\)/);
      assert(/opacity: 0\.45/.test(dis) && /cursor: not-allowed/.test(dis), 'disabled: 45 %');
      const foc = decl(css, /\[data-admin-shell\] :is\(\[data-btn\], \[class\*="adm-btn-"\]\):not\(\[data-student-preview\] \*\):focus-visible/);
      assert(/outline: 2px solid var\(--color-focus\)/.test(foc) && /outline-offset: 2px/.test(foc), 'focus: 2 px ring, offset 2');
      assert(/border-radius: var\(--radius-badge\)/.test(decl(css, /\[data-admin-shell\] \[data-badge\]:not\(\[data-student-preview\] \*\)/)), 'status labels: 6 px');
    };
    const css = read(SHEET);
    rule(css);
    fires(() => rule(swap(css, 'border-radius: 9999px', 'border-radius: 12px')), 'not fully round');
    fires(() => rule(swap(css, 'min-height: 48px', 'min-height: 44px')), '44 px');
    fires(() => rule(swap(css, 'min-height: 40px', 'min-height: 36px')), 'small at 36 px');
    fires(() => rule(swap(css, 'font-weight: 600', 'font-weight: 500')), 'weight 500');
    fires(() => rule(swap(css, 'background-color: var(--color-cl-blue-pressed)', 'background-color: var(--color-cl-blue-deep)')), 'pressed colour');
    fires(() => rule(swap(css, 'border: 1px solid var(--color-cl-line)', 'border: 0')), 'secondary without its line');
    fires(() => rule(swap(css, 'opacity: 0.45', 'opacity: 0.6')), 'disabled 60 %');
    fires(() => rule(swap(css, 'outline-offset: 2px', 'outline-offset: 0')), 'focus offset 0');
    fires(() => rule(swap(css, 'border-radius: var(--radius-badge)', 'border-radius: 9999px')), 'round status labels');
    return 'C+';
  });

  await test('A-03 tokens and contrast: #475bff / #3a4beb / #2f3ecc; every admin pair registered and ≥ 4.5:1', () => {
    const tokens = read('app/globals.css');
    const hex = (name, src = tokens) => {
      const m = src.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`));
      if (m) return m[1].toLowerCase();
      const v = src.match(new RegExp(`--color-${name}:\\s*var\\(--color-([a-z0-9-]+)\\)`));
      return v ? hex(v[1], src) : null;
    };
    const lum = (h) => {
      const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const rule = (src, pairsJson) => {
      assert(hex('cl-blue', src) === '#475bff' && hex('cl-blue-text', src) === '#3a4beb' && hex('cl-blue-pressed', src) === '#2f3ecc', 'the admin blues are #475bff / #3a4beb / #2f3ecc');
      const pairs = JSON.parse(pairsJson).pairs.filter((p) => /^Admin /.test(p.use));
      const need = [['cl-white', 'cl-blue'], ['cl-white', 'cl-blue-text'], ['cl-white', 'cl-blue-pressed'], ['cl-charcoal', 'cl-white'], ['cl-blue-text', 'cl-white'], ['danger-700', 'cl-white'], ['focus', 'cl-white']];
      for (const [fg, bg] of need) assert(pairs.some((p) => p.fg === fg && p.bg === bg), `contrast pair missing: ${fg} on ${bg}`);
      let min = 99;
      for (const p of pairs) {
        const r = ratio(hex(p.fg, src), hex(p.bg, src));
        const need = p.kind === 'nontext' ? 3 : 4.5;
        assert(r >= need, `${p.use}: ${r.toFixed(2)}:1 < ${need}`);
        if (p.kind !== 'nontext') min = Math.min(min, r);
      }
      return `${pairs.length} admin pairs; white on #475bff ${ratio('#ffffff', '#475bff').toFixed(2)}:1; min text ${min.toFixed(2)}:1`;
    };
    const pairs = read('components/ui/contrast-pairs.json');
    const info = rule(tokens, pairs);
    fires(() => rule(swap(tokens, '--color-cl-blue-pressed: #2f3ecc;', '--color-cl-blue-pressed: #8c98ff;'), pairs), 'pressed blue too light');
    fires(() => rule(tokens, swap(pairs, '"fg": "cl-white", "bg": "cl-blue-pressed"', '"fg": "cl-white", "bg": "cl-blue-soft"')), 'pressed pair missing / failing');
    fires(() => rule(swap(tokens, '--color-cl-blue: #475bff;', '--color-cl-blue: #8fa0ff;'), pairs), 'primary blue under 4.5:1');
    return info;
  });

  await test('A-04 markers: Button / ButtonLink / legacy Button → data-btn; legacy Badge → data-badge; admin helpers → adm-btn-*', () => {
    const rule = (btn, legacy, badge, helpers) => {
      assert(/const ADMIN_KIND: Record<ButtonVariant, string> = \{ primary: "primary", secondary: "secondary", ghost: "text", danger: "danger", dangerQuiet: "danger" \}/.test(btn), 'Button variant → admin kind');
      assert(/"data-btn": ADMIN_KIND\[variant\], "data-btn-size": size === "sm" \? "sm" : undefined, "data-btn-icon": iconOnly \? "" : undefined/.test(btn), 'buttonMarker attributes');
      assert((btn.match(/\{\.\.\.buttonMarker\(\{ variant, size, iconOnly \}\)\}/g) || []).length === 2, 'both Button and ButtonLink carry the marker');
      assert(/default: "primary",\s*primary: "primary",\s*secondary: "secondary",\s*outline: "secondary",\s*ghost: "text",\s*destructive: "danger"/.test(legacy) && /data-btn=\{adminKind\[variant\]\}/.test(legacy) && /data-btn-size=\{size === "sm" \? "sm" : undefined\}/.test(legacy), 'legacy Button carries the marker');
      assert(/<span\s+data-badge=""/.test(badge), 'legacy Badge carries data-badge');
      for (const [f, src, kinds] of helpers) for (const k of kinds) assert(src.includes(`adm-btn-${k}`), `${f}: adm-btn-${k}`);
    };
    const btn = read('components/ui/button.tsx');
    const legacy = read('components/ui/legacy/button.tsx');
    const badge = read('components/ui/legacy/badge.tsx');
    const H = [
      ['components/admin/exam-onboarding/exams-ui.ts', ['primary', 'secondary', 'icon']],
      ['components/admin/syllabus/syllabus-ui.tsx', ['primary', 'secondary', 'icon']],
      ['components/admin/knowledge/knowledge-ui.tsx', ['text']],
      ['components/admin/syllabus/exam-intake/ui.tsx', ['primary', 'secondary', 'text']],
      ['components/admin/studio/studio-page.tsx', ['primary', 'text']],
      ['components/admin/syllabus/version-parts.tsx', ['text']],
    ].map(([f, k]) => [f, read(f), k]);
    rule(btn, legacy, badge, H);
    fires(() => rule(swap(btn, '{...buttonMarker({ variant, size, iconOnly })}\n      className=', 'className='), legacy, badge, H), 'Button without the marker');
    fires(() => rule(btn, swap(legacy, 'data-btn={adminKind[variant]}', ''), badge, H), 'legacy Button without the marker');
    fires(() => rule(btn, legacy, swap(badge, 'data-badge=""', ''), H), 'legacy Badge without the marker');
    fires(() => rule(btn, legacy, badge, [[H[0][0], H[0][1].replace(/adm-btn-primary /, ''), H[0][2]], ...H.slice(1)]), 'helper without the marker');
    return `${H.length} helper files`;
  });

  await test('A-05 student app + exam engine unchanged: 12 px Button, own Badge shape, no admin scope outside the admin', () => {
    const rule = (btn, badge, tokens, files) => {
      assert(/"focus-ring relative inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-control font-medium"/.test(btn), 'the shared Button draws rounded-control, weight 500');
      assert(/md: "h-11 px-4 text-body"/.test(btn) && /sm: "h-9 px-3 text-body-sm"/.test(btn), 'the shared Button sizes are unchanged (44 / 36 px)');
      assert(!/rounded-full|9999px|adm-btn|cl-blue/.test(btn.replace(/\/\*[\s\S]*?\*\//g, '')), 'no admin look in the shared Button source');
      assert(/--radius-control: 12px;/.test(tokens), 'rounded-control = 12 px');
      assert(/"inline-flex items-center rounded-full border px-2\.5 py-0\.5 text-xs font-semibold tracking-wide transition-colors"/.test(badge), 'the legacy Badge shape is unchanged for students');
      for (const [f, src] of files) {
        if (isAdmin(f) || f.endsWith('.fixture.tsx')) continue; // screenshot fixtures (never deployed) may mirror the admin shell
        assert(!/data-admin-shell/.test(src), `${f} sets the admin scope`);
        assert(!/import\s+["'][^"']*admin-buttons\.css/.test(src), `${f} loads the admin sheet`);
        assert(!/adm-btn-/.test(src), `${f} uses an admin button marker`);
      }
      // the negative-control pages: a student page and the exam engine use the shared Button, outside the scope
      for (const f of ['app/(focus)/practice/session/page.tsx', 'components/assessment/submit-dialog.tsx']) {
        const src = files.find(([g]) => g === f);
        assert(src && /from "@\/components\/ui\/button"/.test(src[1]), `${f} uses the shared Button`);
      }
    };
    const btn = read('components/ui/button.tsx');
    const badge = read('components/ui/legacy/badge.tsx');
    const tokens = read('app/globals.css');
    const files = ALL.filter((f) => /\.tsx?$/.test(f)).map((f) => [f, read(f)]);
    rule(btn, badge, tokens, files);
    fires(() => rule(swap(btn, 'rounded-control font-medium"', 'rounded-full font-medium"'), badge, tokens, files), 'the shared Button turned round for everyone');
    fires(() => rule(swap(btn, 'md: "h-11 px-4 text-body"', 'md: "h-12 px-4 text-body"'), badge, tokens, files), 'the shared Button resized for everyone');
    fires(() => rule(btn, swap(badge, 'inline-flex items-center rounded-full border', 'inline-flex items-center rounded-badge border'), tokens, files), 'student badges changed');
    fires(() => rule(btn, badge, swap(tokens, '--radius-control: 12px;', '--radius-control: 9999px;'), files), 'the 12 px token changed');
    fires(() => rule(btn, badge, tokens, files.map(([f, s]) => [f, f === 'app/(focus)/practice/session/page.tsx' ? s + '\n<div data-admin-shell="" />' : s])), 'a student page inside the admin scope');
    fires(() => rule(btn, badge, tokens, files.map(([f, s]) => [f, f === 'components/assessment/submit-dialog.tsx' ? s + '\nimport "../../app/(site)/admin/admin-buttons.css";' : s])), 'the exam engine loads the admin sheet');
    return `${files.length} files; students: rounded-control 12 px`;
  });

  await test('A-06 student previews in the admin keep the student look', () => {
    const rule = (doc, ds) => {
      assert(/data-doc-preview="" data-student-preview="">\s*<ExamModuleReaderView /.test(doc), 'the Knowledge student preview is marked');
      assert(/<div data-ds-preview="" data-student-preview="" /.test(ds), 'the design-system catalogue is marked');
    };
    const doc = read('components/admin/knowledge/knowledge-document.tsx');
    const ds = read('components/admin/design-system/design-system-preview.tsx');
    rule(doc, ds);
    fires(() => rule(swap(doc, ' data-student-preview=""', ''), ds), 'Knowledge preview unmarked');
    fires(() => rule(doc, swap(ds, ' data-student-preview=""', '')), 'catalogue unmarked');
    return '2 previews';
  });

  await test('A-07 admin status labels are never fully round', () => {
    // label-shaped: a span with small text (caption / xs / 11–12 px) and horizontal padding; counters and dots are not labels
    const LABEL = /<span\b[^>]*className=[{"`][^>]*?\brounded-full\b[^>]*>/g;
    const isLabel = (tag) => /\b(text-caption|text-xs|text-\[1[12]px\])/.test(tag) && /\bpx-(2|2\.5|3)\b/.test(tag) && !/\b(size-|w-\d|h-\d)/.test(tag);
    const ALLOW = new Set(['components/admin/admin-sidebar.tsx']); // the nav "in review" COUNT, not a status label
    const rule = (files) => {
      const bad = [];
      for (const [f, src] of files) {
        if (ALLOW.has(f)) continue;
        for (const m of src.matchAll(LABEL)) if (isLabel(m[0])) bad.push(`${f}: ${m[0].replace(/\s+/g, ' ').slice(0, 100)}`);
        // label classes kept in a constant (const PILL = "… rounded-full …"); interactive chips carry focus-ring and are not labels
        for (const m of src.matchAll(/const [A-Za-z_]+ =\s*"([^"]*\brounded-full\b[^"]*)"/g)) if (isLabel(m[1]) && !/focus-ring/.test(m[1])) bad.push(`${f}: ${m[0].slice(0, 100)}`);
      }
      assert(bad.length === 0, `round status labels:\n${bad.join('\n')}`);
    };
    const files = ALL.filter((f) => isAdmin(f) && /\.tsx?$/.test(f)).map((f) => [f, read(f)]);
    rule(files);
    fires(() => rule([...files, ['components/admin/x.tsx', '<span className="inline-flex rounded-full border px-2 py-0.5 text-caption font-semibold">Draft</span>']]), 'a round Draft label');
    fires(() => rule([...files, ['components/admin/w.ts', 'const PILL = "inline-flex items-center rounded-full border px-2.5 py-0.5 text-caption font-semibold";']]), 'a round label class constant');
    fires(() => rule([...files, ['components/admin/y.tsx', '<span className="rounded-full bg-ink-50 px-2.5 py-0.5 text-[11px]">Published</span>']]), 'a round Published label');
    const kp = read('components/admin/knowledge/knowledge-ui.tsx');
    assert(/const PILL = "inline-flex items-center whitespace-nowrap rounded-badge /.test(kp), 'Knowledge status labels: 6 px');
    return `${files.length} admin files`;
  });

  await test('A-08 pill tabs: 48 px in the shared component, no per-page override (PILL-TABS-48)', () => {
    const rule = (pills, files) => {
      assert(/"focus-ring inline-flex min-h-12 shrink-0 items-center gap-2 whitespace-nowrap rounded-\[10px\]/.test(pills), 'shared pill tab: min-h-12');
      for (const [f, src] of files) assert(!/data-pill-tab\]\]:min-h/.test(src), `${f}: a per-page pill-tab height override`);
    };
    const pills = read('components/admin/pill-tabs.tsx');
    const files = ALL.filter((f) => isAdmin(f) && f.endsWith('.tsx')).map((f) => [f, read(f)]);
    rule(pills, files);
    fires(() => rule(swap(pills, 'inline-flex min-h-12 shrink-0', 'inline-flex min-h-11 shrink-0'), files), 'pills back at 44 px');
    fires(() => rule(pills, [...files, ['components/admin/coverage/coverage-table.tsx', '<div className="[&_[data-pill-tab]]:min-h-12" />']]), 'a per-page override back');
    return '48 px';
  });

  await test('A-09 the exam picker hides its Live / Draft tag by a prop, not by CSS (PICKER-TAG-PROP)', () => {
    const rule = (picker, matrix, files) => {
      assert(/hideTag\?: boolean;/.test(picker) && /\{!hideTag && selected && <StatusTag /.test(picker) && /\{hideTag \? e\.title : /.test(picker), 'picker: hideTag hides the tag and the no-JS option text');
      assert(/<ExamPicker [^>]*\bhideTag\b/.test(matrix), 'coverage uses hideTag');
      for (const [f, src] of files) assert(!/data-exam-tag\]\]:hidden/.test(src), `${f}: CSS hides the picker tag`);
    };
    const picker = read('components/admin/exam-picker/exam-picker.tsx');
    const matrix = read('components/admin/lessons/coverage-matrix.tsx');
    const files = ALL.filter((f) => isAdmin(f) && f.endsWith('.tsx')).map((f) => [f, read(f)]);
    rule(picker, matrix, files);
    fires(() => rule(picker, matrix.replace(/(<ExamPicker [^>]*?) hideTag/, '$1'), files), 'coverage without hideTag');
    fires(() => rule(picker, matrix, [...files, ['components/admin/z.tsx', '<div className="[&_[data-exam-tag]]:hidden" />']]), 'the CSS hide back');
    return 'prop';
  });

  await test('A-10 admin deletes / removes ask first (window.confirm before the action)', () => {
    const CASES = [
      // ADMIN-UX-17: the wizard's post list is the exam page's Posts tab now; the same confirm line
      ['components/admin/exam-page/tab-posts.tsx', /if \(window\.confirm\(`Delete the post "\$\{p\.postName\}"\?`\)\) void onDeletePost\(p\.id!\);/, 'onDeletePost(p.id!)'],
      // this screen allows no browser dialogs (CA1-TAXONOMY U-01): an in-page Remove? / Keep step instead
      ['app/(site)/admin/master-tree/taxonomy-manager.tsx', /\{removeAliasId === a\.id \? \([\s\S]{0,400}Remove\?[\s\S]{0,300}run\(\(\) => removeTaxonomyAliasAction\(a\.id\)[\s\S]{0,1500}onClick=\{\(\) => setRemoveAliasId\(a\.id\)\}/, 'removeTaxonomyAliasAction(a.id)'],
      ['components/admin/knowledge/knowledge-draft-editor.tsx', /window\.confirm\(`Remove section \$\{i \+ 1\}\?`\) && setSections\(/, 'setSections(sections.filter'],
      ['components/admin/knowledge/knowledge-draft-editor.tsx', /window\.confirm\(`Remove question \$\{i \+ 1\}\?`\) && setFaqs\(/, 'setFaqs(faqs.filter'],
      ['components/admin/knowledge/knowledge-draft-editor.tsx', /window\.confirm\(`Remove source \$\{i \+ 1\}\?`\) && setSources\(/, 'setSources(sources.filter'],
      ['components/admin/knowledge/knowledge-draft-editor.tsx', /window\.confirm\("Remove this note\?"\) && setSection\(/, 'setSection(i, { calloutNotes'],
      ['components/admin/current-affairs/current-affairs-editor-drawer.tsx', /window\.confirm\("Remove this takeaway\?"\) && setKeyTakeaways\(/, 'setKeyTakeaways(keyTakeaways.filter'],
      ['components/admin/current-affairs/current-affairs-editor-drawer.tsx', /window\.confirm\("Remove this fact\?"\) && setImportantFacts\(/, 'setImportantFacts(importantFacts.filter'],
      ['components/admin/current-affairs/current-affairs-editor-drawer.tsx', /window\.confirm\("Remove this source\?"\) && setSources\(/, 'setSources(sources.filter'],
      // ADMIN-UX-12 (owner design #148): section and pattern deletes ask first IN the page (no browser dialog): the ⋯ menu
      // only opens the step; the delete runs only from the step's confirm button
      ['components/admin/admin-sections-manager.tsx', /onSelect: \(\) => setDeletingId\(sec\.id\)[\s\S]{0,1500}\{deletingId === sec\.id \? \([\s\S]{0,400}<InlineConfirm[\s\S]{0,200}question=\{`Delete section "\$\{sec\.name\}"\?`\}[\s\S]{0,300}onConfirm=\{\(\) => remove\(sec\)\}/, 'remove(sec)'],
      ['components/admin/admin-patterns-manager.tsx', /onSelect: \(\) => setConfirming\(\{ id: pattern\.id, kind: "delete" \}\)[\s\S]{0,1500}c === "delete" \? \([\s\S]{0,200}<InlineConfirm[\s\S]{0,200}question=\{`Delete "\$\{pattern\.name\}"\?`\}[\s\S]{0,500}onConfirm=\{\(\) => remove\(pattern\)\}/, 'remove(pattern)'],
    ];
    // ADMIN-UX-12: the delete actions run ONLY inside their remove(), and remove() ONLY from the confirm button
    const ONLY_FROM_CONFIRM = [
      ['components/admin/admin-sections-manager.tsx', 'deleteSectionAction(', 'remove(sec)'],
      ['components/admin/admin-patterns-manager.tsx', 'deletePatternAction(', 'remove(pattern)'],
    ];
    const rule = (get) => {
      for (const [f, re] of CASES) assert(re.test(get(f)), `${f}: no confirm before ${re.source.slice(0, 60)}`);
      for (const [f, act, call] of ONLY_FROM_CONFIRM) {
        const src = get(f);
        const calls = src.split(`${act}`).length - 1;
        const uses = src.split(call).length - 1;
        assert(calls === 1 && uses === 1 && src.includes(`onConfirm={() => ${call}}`), `${f}: ${act} runs outside its confirm step (${calls} calls, ${uses} uses of ${call})`);
        assert(!/\b(window\.)?confirm\(/.test(src), `${f}: a browser dialog is back`);
      }
    };
    rule(read);
    fires(() => rule((f) => (f === CASES[0][0] ? read(f).replace(/if \(window\.confirm\([^)]*\)\) void onDeletePost/, 'void onDeletePost') : read(f))), 'post delete without confirm');
    fires(() => rule((f) => (f === CASES[1][0] ? read(f).replace('onClick={() => setRemoveAliasId(a.id)}', 'onClick={() => run(() => removeTaxonomyAliasAction(a.id), "")}') : read(f))), 'alias remove without the confirm step');
    // the existing admin deletes keep their confirm
    assert(/if \(confirm\(`Are you sure you want to delete this question\?`\)\)/.test(read('components/admin/admin-question-manager.tsx')), 'question delete keeps its confirm');
    // ADMIN-UX-12: section + pattern deletes moved to the in-page confirm (CASES above); negative controls:
    const secF = 'components/admin/admin-sections-manager.tsx';
    const patF = 'components/admin/admin-patterns-manager.tsx';
    fires(() => rule((f) => (f === secF ? read(f).replace('onSelect: () => setDeletingId(sec.id)', 'onSelect: () => remove(sec)') : read(f))), 'section delete straight from the menu');
    fires(() => rule((f) => (f === patF ? read(f).replace('onSelect: () => setConfirming({ id: pattern.id, kind: "delete" })', 'onSelect: () => remove(pattern)') : read(f))), 'pattern delete straight from the menu');
    fires(() => rule((f) => (f === secF ? read(f).replace('const remove = (sec: AdminSectionItem) => {', 'const remove = (sec: AdminSectionItem) => {\n    if (!confirm("Delete?")) return;') : read(f))), 'a browser dialog back on section delete');
    return `${CASES.length} confirms added`;
  });

  console.log(`\nADMIN-BUTTONS-1 offline: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
