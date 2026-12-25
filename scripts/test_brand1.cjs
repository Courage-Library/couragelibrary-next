#!/usr/bin/env node
/**
 * BRAND-1 gate — Navy + Saffron colour system (decision #70). Offline, deterministic; reads source files only.
 *   B-01 the tokens in app/globals.css carry the approved values (primary, interactive, accent + text on it, accent
 *        text, success, error, text, muted, bg, surface, border) and the semantic roles point at them
 *   B-02 contrast: every registered pair (components/ui/contrast-pairs.json) and every brand pair meets WCAG 2.2 AA
 *        (text 4.5:1, UI 3:1), computed in code from the tokens        (--table prints the full table)
 *   B-03 no colour literals (hex / rgb / hsl / oklch …) outside the token file, its mirror config/brand.ts and the
 *        email templates — in app/, components/, lib/, config/, services/, types/, middleware.ts (admin included)
 *   B-04 config/brand.ts mirrors the tokens exactly (theme-color, manifest background, BRAND_PALETTE)
 *   B-05 email templates: still pass the AUTH-1 2b-2 template checks (T-12); 600px max, system font stack, navy header
 *        bar with the text logo, one navy button ≥ 44px with white text, plain-text fallback link under it, hidden
 *        preheader, "You received this because…" footer, light colour scheme declared; only token colours, each
 *        text pair ≥ 4.5:1; links + images ONLY from the exact allow-list (scripts/lib/email-allowlist.cjs); no tracking
 *   B-06 exam rules: the timer is neutral → accent only (no red / danger); answer review marks right / wrong with an
 *        icon + text, never colour alone
 *   B-07 at most ONE accent-filled CTA per screen (static: per file)
 * Run: node scripts/test_brand1.cjs [--table]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 3000)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

// ---------- tokens ----------
const css = read('app/globals.css');
const vars = {};
for (const m of css.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) if (!(m[1] in vars)) vars[m[1]] = m[2].trim();
function resolveColor(name) {
  let v = name === 'white' ? '#ffffff' : vars[`color-${name}`];
  for (let i = 0; i < 6 && v && /^var\(--/.test(v); i++) v = vars[v.slice(6, -1)];
  return v;
}
const hexToRgb = (h) => {
  const m = /^#([0-9a-f]{6})$/i.exec(h || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const lum = (rgb) => rgb.map((x) => x / 255).map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4)).reduce((a, s, i) => a + s * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const NEED = { text: 4.5, large: 3, nontext: 3, reading: 7 }; // reading = question / article text (R13, #84)

console.log("BRAND-1 colour system (values: BRAND-3 Brand Colour System v3, decision #84)");

test('B-01 tokens carry the approved values (palette v3 on the student side, DESIGN-V2-1 P1); semantic roles point at them', () => {
  // DESIGN-V2-1 P1 (decision #125 D1, owner 19 Dec 2026) supersedes the BRAND-3 (#84) values on the student side; the
  // BRAND-1 architecture (single source, roles) is unchanged. The admin keeps palette B (gate ADMIN-PALETTE-PIN).
  const SPEC = {
    brand: '#475bff', // cl-blue: THE primary action, buttons / fills (primary-600)
    'brand-hover': '#3a4beb', // cl-blue-text (primary-700)
    'primary-50': '#eef0ff', // cl-blue-tint
    interactive: '#3a4beb', // links / text
    link: '#3a4beb',
    focus: '#475bff',
    'accent-400': '#8c98ff', // soft blue: decoration only (never text on white)
    'accent-700': '#0471ac', // ocean: accent / info text
    'accent-50': '#e6f4fb', // ocean tint
    'accent-text': '#0471ac',
    'info-700': '#0471ac',
    'gradient-start': '#485bff', // the v3 blue band (--cl-band)
    'gradient-mid': '#4262f3',
    'gradient-end': '#3973d6',
    'primary-900': '#2a3587', // cl-blue-deep
    fg: '#18191b', // headings / question text (charcoal)
    'fg-secondary': '#33353a', // body
    'fg-muted': '#5b6070', // muted (cl-slate)
    canvas: '#f5f6fa', // cl-cloud
    surface: '#ffffff',
    line: '#e6e8ef',
    // DESIGN-V2-1 P2 (D5 locked + owner 19 Dec): one correct green / one wrong + error red; 600 = fill / border / icon,
    // 50 = tint, 700 = status text
    'success-600': '#12805c',
    'success-50': '#e7f6ef',
    'success-700': '#0e7a52',
    'danger-600': '#d92912',
    'danger-50': '#fdecea',
    'danger-700': '#b42318',
    'green-600': '#12805c', // the green-* alias is success now (was teal)
    'cl-result-green': '#12805c',
    'cl-result-green-surface': '#e7f6ef',
    'cl-red': '#d92912',
    'cl-red-text': '#b42318',
    'cl-red-tint': '#fdecea',
    'warning-600': '#ea580c', // orange, not yellow
    'focus-surround': '#1d2563', // focus-mode surround (primary-950)
    'hero-accent-text': '#ffffff', // the v3 band is too light for tinted text at AA: every hero text is white
  };
  const bad = Object.entries(SPEC).filter(([t, v]) => (resolveColor(t) || '').toLowerCase() !== v).map(([t, v]) => `${t}: ${resolveColor(t)} (want ${v})`);
  for (const k of ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']) {
    if (vars[`color-info-${k}`] !== `var(--color-accent-${k})`) bad.push(`info-${k} is not the cyan accent family`);
    if (!/^#[0-9a-f]{6}$/.test(vars[`color-warning-${k}`] || '')) bad.push(`warning-${k} is not the orange scale`);
  }
  assert(bad.length === 0, bad.join('; '));
  return `${Object.keys(SPEC).length} roles (palette v3, P1); info = the accent family, warning = orange`;
});

const BRAND_PAIRS = [
  { use: 'Body text on surface', fg: 'fg', bg: 'surface', kind: 'text' },
  { use: 'Body text on page bg', fg: 'fg', bg: 'canvas', kind: 'text' },
  { use: 'Muted text on surface', fg: 'fg-muted', bg: 'surface', kind: 'text' },
  { use: 'Muted text on page bg', fg: 'fg-muted', bg: 'canvas', kind: 'text' },
  { use: 'Heading / brand text on surface', fg: 'brand', bg: 'surface', kind: 'text' },
  { use: 'White on navy (header bar, primary button)', fg: 'white', bg: 'brand', kind: 'text' },
  { use: 'Link on surface', fg: 'link', bg: 'surface', kind: 'text' },
  { use: 'Link on page bg', fg: 'link', bg: 'canvas', kind: 'text' },
  { use: 'Ink on the cyan accent fill', fg: 'on-accent', bg: 'accent-400', kind: 'text' },
  { use: 'Cyan text on surface', fg: 'accent-text', bg: 'surface', kind: 'text' },
  { use: 'Question text on surface (R13)', fg: 'fg', bg: 'surface', kind: 'reading' },
  { use: 'Question text on page bg (R13)', fg: 'fg', bg: 'canvas', kind: 'reading' },
  { use: 'Body (slate-700) on surface (R13)', fg: 'fg-secondary', bg: 'surface', kind: 'reading' },
  { use: 'Timer normal: blue on blue tint', fg: 'primary-800', bg: 'primary-50', kind: 'text' },
  { use: 'Timer last 5 min: orange on orange tint', fg: 'warning-800', bg: 'warning-50', kind: 'text' },
  { use: 'Accent text on page bg', fg: 'accent-text', bg: 'canvas', kind: 'text' },
  { use: 'Success text on surface', fg: 'success-700', bg: 'surface', kind: 'text' },
  { use: 'Error text on surface', fg: 'danger-700', bg: 'surface', kind: 'text' },
  { use: 'Error text on page bg', fg: 'danger-700', bg: 'canvas', kind: 'text' },
  { use: 'Focus ring on surface', fg: 'focus', bg: 'surface', kind: 'nontext' },
  { use: 'Focus ring on page bg', fg: 'focus', bg: 'canvas', kind: 'nontext' },
  { use: 'Primary button boundary on page bg', fg: 'brand', bg: 'canvas', kind: 'nontext' },
];

test('B-02 contrast: every registered and brand pair meets WCAG 2.2 AA (text 4.5:1, UI 3:1)', () => {
  const reg = JSON.parse(read('components/ui/contrast-pairs.json')).pairs;
  assert(reg.length >= 40, `registered pairs ${reg.length} (min 40)`); // GATE-HYGIENE-1
  const rows = [];
  const bad = [];
  for (const p of [...BRAND_PAIRS, ...reg]) {
    const a = hexToRgb(resolveColor(p.fg));
    const b = hexToRgb(resolveColor(p.bg));
    if (!a || !b) {
      bad.push(`${p.fg} / ${p.bg}: token not found`);
      continue;
    }
    const r = ratio(a, b);
    rows.push({ ...p, r });
    if (NEED[p.kind] && r < NEED[p.kind]) bad.push(`${p.use}: ${p.fg} / ${p.bg} = ${r.toFixed(2)} < ${NEED[p.kind]}`);
  }
  if (process.argv.includes('--table')) {
    console.log('\n| Use | fg / bg | Ratio | Needs | Result |\n|---|---|---|---|---|');
    for (const p of rows) {
      const need = NEED[p.kind];
      console.log(`| ${p.use} | \`${p.fg}\` ${resolveColor(p.fg)} / \`${p.bg}\` ${resolveColor(p.bg)} | ${p.r.toFixed(2)}:1 | ${need ? `${p.kind} ≥ ${need}` : p.kind} | ${need ? (p.r >= need ? 'pass' : '**FAIL**') : 'n/a'} |`);
    }
    console.log('');
  }
  assert(bad.length === 0, bad.join('\n        '));
  const req = rows.filter((p) => NEED[p.kind]);
  return `${req.length} pairs checked (${rows.length - req.length} decorative / disabled); min text ${Math.min(...rows.filter((p) => p.kind === 'text').map((p) => p.r)).toFixed(2)}:1, min UI ${Math.min(...rows.filter((p) => p.kind === 'nontext').map((p) => p.r)).toFixed(2)}:1`;
});

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name.startsWith('.') ? [] : walk(p);
    return /\.(tsx?|jsx?|css|mjs|cjs)$/.test(e.name) ? [p] : [];
  });
}
const HEX = /(?<![\w&/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w-])/g;
const FN = /(?<![a-zA-Z])(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/g;
// PAY-1 B5: lib/email/pro-templates.ts holds the transactional e-mail templates (inline CSS needs literal token colours,
// like docs/auth/email-templates/*.html); its links / images / colours are gated by PAY1-B5 B5-04
// DESIGN-V2-1 P1: app/(site)/admin/admin-palette-pin.css holds the frozen palette-B values for the admin. It is GENERATED
// from scripts/design/palette-b-snapshot.json + app/globals.css and gate ADMIN-PALETTE-PIN proves it is in sync and exact.
const ALLOW = new Set(['app/globals.css', 'config/brand.ts', 'lib/email/pro-templates.ts', 'app/(site)/admin/admin-palette-pin.css']);
// BRAND-ICONS-1 (owner spec §2, re-pointed — rule kept): the brand icons' gradient stops are fixed brand values, allowed in
// ONE place only — the data module generated from the 27 masters (scripts/gen-brand-icons.cjs; in sync = BRAND-ICONS-1
// B-1). It may carry exactly these six master colours and nothing else (checked below).
const BRAND_ICON_DATA = 'lib/icons/brand-icon-data.ts';
const BRAND_ICON_COLOURS = ['#1FC9E8', '#22E3F2', '#3FF0F7', '#475BFF', '#4B00E6', '#C9CDF2'];
ALLOW.add(BRAND_ICON_DATA);
// ONBOARD-1 Phase C (decision 131, owner 21 Dec 2026: "colours unchanged"): the Courage animal avatars keep their natural
// colours — allowed for avatars only (decision 131 rules), in ONE generated module (scripts/gen-courage-animals.cjs, from the
// approved design) with exactly these colours (checked below; gate ONBOARD-1-C pins the module itself).
const ANIMAL_ART_DATA = 'lib/avatars/courage-animal-data.ts';
const ANIMAL_ART_COLOURS = ['#18191B', '#22767F', '#2A3587', '#2E8694', '#4A2E1C', '#5B3A29', '#5FB3E0', '#5FC2CB', '#737C92', '#7FA8C9', '#8A93A8', '#8CC6EA', '#A3ABBD', '#A9AEBB', '#B07A4E', '#B08A6A', '#B3BACA', '#C2701F', '#C9CDD6', '#D98A35', '#E08A00', '#E5F4F5', '#E6F4FB', '#E8C9A0', '#EAF6FC', '#EDB451', '#EEF0FF', '#F0A060', '#F1C6C6', '#F1ECFE', '#F3E1C7', '#F5F6FA', '#FFB300', '#FFE3C2', '#FFF', '#FFF1D6', '#FFF1E2', '#FFF6DA'];
ALLOW.add(ANIMAL_ART_DATA);
// CF-IMAGES-HEALTH Part 2 (owner, 2026-12-15): the Cloudflare Images binding shim converts sharp's { r, g, b, alpha } to
// the binding's CSS colour syntax (8-digit hex is refused with error 9432). No colour VALUE lives there: the file may hold
// exactly ONE colour function — this exact rgba template — and no hex colour (checked below).
const CF_SHIM = 'lib/images/cf-sharp.ts';
const CF_SHIM_TEMPLATE = 'c ? `rgba(${channel(c.r)}, ${channel(c.g)}, ${channel(c.b)}, ${Math.max(0, Math.min(1, c.alpha ?? 1))})` : undefined;';
ALLOW.add(CF_SHIM);

test('B-03 no colour literals outside the token file, its mirror and the email templates (admin included)', () => {
  const files = [...['app', 'components', 'lib', 'config', 'services', 'types'].flatMap((d) => walk(path.join(ROOT, d))), path.join(ROOT, 'middleware.ts')];
  assert(files.length >= 400, `files scanned ${files.length} (min 400)`); // GATE-HYGIENE-1
  const bad = [];
  for (const f of files) {
    const r = rel(f);
    if (ALLOW.has(r)) continue;
    const s = fs.readFileSync(f, 'utf8');
    const n = (s.match(HEX) || []).length + (s.match(FN) || []).length;
    if (n) bad.push(`${r}: ${n}`);
  }
  assert(bad.length === 0, bad.join('; '));
  const bi = fs.readFileSync(path.join(ROOT, BRAND_ICON_DATA), 'utf8');
  const biColours = [...new Set((bi.match(/#[0-9A-Fa-f]{3,8}\b/g) || []).map((c) => c.toUpperCase()))].sort();
  assert(JSON.stringify(biColours) === JSON.stringify(BRAND_ICON_COLOURS) && !(bi.match(FN) || []).length, `${BRAND_ICON_DATA}: colours ${biColours.join(' ')} (only the six brand-icon master colours are allowed)`);
  const an = fs.readFileSync(path.join(ROOT, ANIMAL_ART_DATA), 'utf8');
  const anColours = [...new Set((an.match(/#[0-9A-Fa-f]{3,8}\b/g) || []).map((c) => c.toUpperCase()))].sort();
  assert(JSON.stringify(anColours) === JSON.stringify(ANIMAL_ART_COLOURS) && !(an.match(FN) || []).length, `${ANIMAL_ART_DATA}: colours ${anColours.join(' ')} (only the approved Courage animal colours are allowed)`);
  const shim = fs.readFileSync(path.join(ROOT, CF_SHIM), 'utf8');
  assert((shim.match(FN) || []).length === 1 && shim.includes(CF_SHIM_TEMPLATE) && !(shim.match(HEX) || []).length, `${CF_SHIM}: only the one rgba template converting sharp's colour is allowed (no colour value, no hex)`);
  return `${files.length} files; allow-list: ${[...ALLOW].join(', ')}, docs/auth/email-templates/*.html`;
});

test('B-04 config/brand.ts mirrors the tokens exactly', () => {
  const brand = read('config/brand.ts');
  const val = (k) => ((new RegExp(`export const ${k} = "(#[0-9a-fA-F]{6})"`).exec(brand) || [])[1] || '').toLowerCase();
  assert(val('BRAND_THEME_COLOR') === resolveColor('brand'), `theme colour ${val('BRAND_THEME_COLOR')} (want the brand blue-700)`);
  assert(val('BRAND_BACKGROUND_COLOR') === resolveColor('ink-50'), 'background colour');
  const pal = [...brand.matchAll(/"([a-z]+(?:-[a-z]+)*(?:-\d+)?)": "(#[0-9a-fA-F]{6})"/g)];
  assert(pal.length >= 5, `palette entries ${pal.length}`);
  const drift = pal.filter(([, t, h]) => resolveColor(t) !== h.toLowerCase()).map(([, t]) => t);
  assert(drift.length === 0, `drift: ${drift.join(', ')}`);
  const hexes = brand.match(HEX) || [];
  assert(hexes.length === pal.length + 2, `brand.ts has ${hexes.length} hex values; only the mirrored ones are allowed`);
  return `${pal.length + 2} mirrored values`;
});

test('B-05 email templates: 2b-2 checks + brand layout, token colours only, contrast, no colour-only meaning', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/test_auth1_2b2.cjs')], { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
  assert(/PASS {2}T-12 email templates/.test(r.stdout || ''), 'AUTH-1 2b-2 T-12 (template checks) did not pass');
  // DESIGN-V2-1 P1 (owner 19 Dec 2026): the auth e-mails KEEP palette B until lane EMAIL-PALETTE-V3, so B-05 reads
  // the FROZEN palette-B copy (scripts/design/palette-b-snapshot.json), not the live tokens. EMAIL-PALETTE-V3 moves
  // the e-mails to v3 and removes this frozen copy from B-05 (back to resolveColor).
  const FROZEN_B = require(path.join(ROOT, 'scripts/design/palette-b-snapshot.json')).colors;
  const resolveColor = (name) => (name === 'white' ? '#ffffff' : FROZEN_B[`color-${name}`]);
  const tokenHex = new Set(Object.values(FROZEN_B));
  const files = fs.readdirSync(path.join(ROOT, 'docs/auth/email-templates')).filter((f) => f.endsWith('.html'));
  // EMAIL-OTP (owner 24 Dec 2026): 5 link templates + 2 code templates (<name>-code.html: the code box, NO button, NO link)
  assert(files.length === 7 && files.filter((f) => f.endsWith('-code.html')).length === 2, `templates ${files.length}`);
  const navy = resolveColor('interactive'); // BRAND-2: email header + button = primary-700 #1D4ED8 (palette B, frozen)
  const out = [];
  for (const f of files) {
    const s = read(`docs/auth/email-templates/${f}`);
    const bad = [];
    if (!/max-width:600px/.test(s)) bad.push('600px max');
    if (!/font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto/.test(s)) bad.push('system font stack');
    // BRAND-3 (#84): the wordmark carries a small decorative CYAN dot (accent-400) before the text — never amber
    // header: the text wordmark (optional cyan dot) OR the Brand Band banner image (EMAIL AMENDMENT 2026-10-27)
    if (!new RegExp(`<td bgcolor="${navy}"[^>]*>(?:(?:<span style="[^"]*background-color:${resolveColor('accent-400')};[^"]*"></span>)?Courage Library|<img src="https://couragelibrary\\.in/email/banner\\.png"[^>]*alt="Courage Library"[^>]*>)</td>`).test(s)) bad.push('blue header bar with the wordmark / banner');
    const buttons = [...s.matchAll(/<td bgcolor="([^"]+)"[^>]*>\s*<a href="[^"]+" style="([^"]+)">([^<]+)<\/a>/g)];
    const code = f.endsWith('-code.html');
    if (code) {
      // the 6-digit code: large, spaced, dark on the canvas tint; nothing to click that could use the code up
      const box = /<td bgcolor="([^"]+)" style="([^"]+)" data-otp-code="">\{\{ \.Token \}\}<\/td>/.exec(s);
      if (buttons.length !== 0) bad.push(`${buttons.length} buttons (want 0: a code e-mail has no link)`);
      if (/TokenHash|\/auth\/confirm/.test(s)) bad.push('a confirm link in a code e-mail (a scanner would use the code up)');
      if (!box) bad.push('no {{ .Token }} code box');
      else {
        const size = /font-size:(\d+)px/.exec(box[2]);
        if (box[1] !== resolveColor('canvas') || !size || Number(size[1]) < 28 || !/letter-spacing:\d+px/.test(box[2]) || !box[2].includes(`color:${resolveColor('fg')}`)) bad.push('code box: canvas tint, ≥ 28px, spaced, fg colour');
        if (ratio(hexToRgb(resolveColor('fg')), hexToRgb(resolveColor('canvas'))) < 4.5) bad.push('code contrast');
      }
      if (!/\{\{ \.Token \}\} is your Courage Library code/.test(s)) bad.push('subject / title without the code');
    } else if (buttons.length !== 1) bad.push(`${buttons.length} buttons (want 1)`);
    else {
      const [, bg, style, label] = buttons[0];
      const pad = /padding:(\d+)px/.exec(style);
      const lh = /line-height:(\d+)px/.exec(style);
      if (bg !== navy) bad.push('button is not navy');
      if (!/color:#ffffff/.test(style)) bad.push('button text not white');
      if (!/min-height:44px/.test(style) || !pad || !lh || 2 * Number(pad[1]) + Number(lh[1]) < 44) bad.push('button < 44px tall');
      if (!label.trim()) bad.push('button has no text');
      const after = s.slice(s.indexOf(buttons[0][0]) + buttons[0][0].length);
      if (!/copy this link into your browser:<br>\s*<a href="\{\{ \.SiteURL \}\}\/auth\/confirm/.test(after)) bad.push('no plain-text fallback link under the button');
    }
    if (!/<div style="display:none;max-height:0;[^"]*">[^<]{10,}<\/div>/.test(s)) bad.push('hidden preheader');
    if (!/You received this because/.test(s)) bad.push('"You received this because…" footer');
    if (!/<meta name="color-scheme" content="light">/.test(s)) bad.push('color-scheme meta');
    // images / links: ONLY the exact allow-list shared with T-12 and C-11 (3 own-domain images, 4 link targets); no tracking
    for (const p of require(path.join(ROOT, 'scripts/lib/email-allowlist.cjs')).checkTemplate(s, null, { confirmLinks: code ? 0 : 2 })) bad.push(p);
    if (/pixel|<img\b[^>]*\b(?:width|height)="1"/i.test(s)) bad.push('tracking pixel');
    const used = [...new Set((s.match(HEX) || []).map((h) => h.toLowerCase()))];
    const off = used.filter((h) => !tokenHex.has(h));
    if (off.length) bad.push(`non-token colours ${off.join(', ')}`);
    // every inline text colour against its background (card = surface, header/button = navy, footer = canvas)
    const pairs = [['#ffffff', navy], [resolveColor('fg'), '#ffffff'], [resolveColor('fg-muted'), '#ffffff'], [resolveColor('link'), '#ffffff'], [resolveColor('fg-muted'), resolveColor('canvas')]];
    for (const [a, b] of pairs) if (ratio(hexToRgb(a), hexToRgb(b)) < 4.5) bad.push(`contrast ${a} on ${b}`);
    if (bad.length) out.push(`${f}: ${bad.join(', ')}`);
  }
  assert(out.length === 0, out.join('\n        '));
  return `${files.length} templates; links unchanged (2b-2 T-12); colours = frozen palette B (until EMAIL-PALETTE-V3)`;
});

test('B-06 exam rules: timer blue → amber ≤ 5:00 → red ≤ 1:00 (EXAM-UX-1, supersedes #84 for the timer; never flashing); a wrong answer → the locked red (D5, DESIGN-V2-1 P2; never coral) + text labels + one "Explanation" (RESULT-UX-1); practice keeps "Here\'s why"', () => {
  const t = read('components/assessment/assessment-timer.tsx');
  const tl = read('lib/assessment/timer.ts');
  // EXAM-UX-1 (owner decision 22 Nov 2026, spec §1.6) SUPERSEDES #84's "never red" for the exam timer: blue → amber at
  // ≤ 5:00 → red at ≤ 1:00. Kept from #84: no flashing / animation, no raw palette classes, and colour is never the only cue.
  assert(!/(?:bg|text|border)-(?:red|rose|danger|warning|amber|yellow|orange)-/.test(t) && !/animate-/.test(t), 'timer uses a raw palette class or animates');
  assert(/FINAL_PHASE_SECONDS = 300;/.test(tl) && /RED_TONE_SECONDS = 60;/.test(tl) && /if \(seconds <= RED_TONE_SECONDS\) return "red";/.test(tl) && /seconds <= FINAL_PHASE_SECONDS \? "amber" : "normal"/.test(tl), 'timerTone is not normal → amber (≤ 5:00) → red (≤ 1:00)');
  assert(/tone === "red"\s*\? "border-cl-timer-red bg-cl-timer-red-tint text-cl-timer-red-text"\s*: tone === "amber"\s*\? "border-cl-timer-amber bg-cl-timer-amber-tint text-cl-timer-amber-text"\s*: "border-cl-blue-line bg-cl-blue-tint text-cl-blue-text"/.test(t), 'timer is not blue → amber → red via the cl-timer tokens');
  // non-colour cues: the visible "Time left" label + ONE polite announcement at 5 min and ONE at 1 min (on tone change only)
  assert(/Time left/.test(t) && /aria-live="polite"/.test(t) && /\}, \[tone\]\);/.test(t) && /"5 minutes left\."/.test(tl) && /"1 minute left\."/.test(tl), 'timer lacks the label or the 5 / 1 min announcements');
  const qc = read('components/assessment/question-review-card.tsx');
  // RESULT-UX-1 (owner spec 23 Nov 2026 §2.9–§2.10) supersedes the mock review's "Here's why" + red tint: a wrong answer
  // is a TINTED surface (never a solid fill) with the TEXT label "✕ Your answer", the right one "✓ Correct answer",
  // and ONE "Explanation" label for every state (gated in detail: RESULT-UX-1 R-9). Practice keeps its "Here's why".
  // DESIGN-V2-1 P2 (D5): the wrong answer is the locked red (cl-red border, cl-red-tint, cl-red-text) — coral never marks
  // a wrong answer, here or in the result list / tiles
  assert(/wrongMine \? "border-cl-red bg-cl-red-tint text-cl-charcoal"/.test(qc) && !/bg-(?:red|danger)-[5-9]00|bg-cl-red(?![\w-])|Here&apos;s why|data-heres-why/.test(qc) && />Explanation<\/h4>/.test(qc), 'review: the locked red tint + one "Explanation" label');
  const rv = read('components/assessment/result-view-client.tsx');
  const coralWrong = [qc, rv].some((s) => /(?:state|st) === "wrong" \? "[^"]*cl-coral|wrongMine \? "[^"]*cl-coral|tone === "coral"|tone="coral"/.test(s));
  assert(!coralWrong && /tone="red"/.test(rv) && /st === "wrong" \? "bg-cl-red-tint text-cl-red-text"/.test(rv), 'result: a wrong answer (tile, list chip, review card) is still coral');
  assert(/C\.heresWhy/.test(read('components/practice/practice-runner.tsx')) && /heresWhy: "Here's why"/.test(read('content/practice.ts')), 'practice: "Here\'s why" after a wrong answer');
  // owner 20 Dec 2026: the wrong answer in the landing / expo / sign-in carousel pictures is the locked red too; coral stays
  // only where it means room to improve (#125: weak-topic bars, score-went-down, "too slow", the expo flat-score line)
  const PICS = { 'app/(landing)/landing.css': ['.lp-popt--y', '.lp-popt--y em', '.lp-op--y', '.lp-op--y i', '.lp-qverdict {'], 'app/(expo)/expo/expo.css': ['.xp-ans.is-wrong', '.xp-card--vault'], 'app/globals.css': ['.cl-car__opt--wrong'] };
  const picCoral = (src) => Object.entries(PICS).flatMap(([file, sels]) => sels.filter((sel) => {
    const t = src[file];
    const i = t.indexOf(sel);
    if (i < 0) return true;
    const body = t.slice(t.indexOf('{', i), t.indexOf('}', i) + 1);
    return /cl-coral|coral-surface/.test(body) || !/cl-red/.test(body);
  }).map((sel) => `${file} ${sel}`));
  const picSrc = Object.fromEntries(Object.keys(PICS).map((k) => [k, read(k)]));
  const picBad = picCoral(picSrc);
  assert(picBad.length === 0, `a wrong answer in the pictures is not the locked red: ${picBad.join(', ')}`);
  const picMut = { ...picSrc, 'app/(expo)/expo/expo.css': picSrc['app/(expo)/expo/expo.css'].replace(/(\.xp-ans\.is-wrong \{\n  border-color: )var\(--color-cl-red\)/, '$1var(--color-cl-coral)') };
  assert(picMut['app/(expo)/expo/expo.css'] !== picSrc['app/(expo)/expo/expo.css'] && picCoral(picMut).length === 1, 'negative control: a coral wrong answer in the expo picture is not caught');
  const q = read('components/assessment/question-review-card.tsx');
  assert(/\{wrongMine \? "✕ " : right \? "✓ " : ""\}Your answer/.test(q) && /✓ Correct answer/.test(q), 'option rows lack the correct / wrong text label (icon + text)');
  // RESULT-UX-1: the labels are VISIBLE text now (stronger than screen-reader-only), and the verdict chip says it in words
  assert(/data-label="your-answer"/.test(q) && /data-label="correct-answer"/.test(q) && /return `\$\{s === "correct" \? "Correct" : "Wrong"\} · \$\{fmtSigned\(q\.marksAwarded\)\}`;/.test(read('lib/assessment/result-ux.ts')) && /\{chip\}/.test(q), 'option rows / verdict lack the text label');
  const r = read('components/ui/domain/question-renderer.tsx');
  assert(/Your answer/.test(r) && /Correct answer/.test(r), 'design-system question renderer lost its labels');
  return 'timer accent-only; review: icon + text; 8 wrong-answer pictures red (control caught)';
});

test('B-07 R4 (revised, #84): the primary action is solid blue-700; no accent / cyan CTA fill; pills never mix two solid primaries', () => {
  const pill = read('components/ui/pill-button.tsx');
  assert(/primary: "focus-ring bg-brand text-fg-inverse/.test(pill) && /"on-dark": "focus-ring-on-dark bg-surface text-primary-700/.test(pill) && !/accent/.test(pill.replace(/\/\*[\s\S]*?\*\//g, '')), 'pill variants: primary = solid brand blue; on-dark = white with blue text; no accent variant');
  const files = ['app', 'components'].flatMap((d) => walk(path.join(ROOT, d))).filter((f) => /\.tsx$/.test(f) && !/design-system/.test(f));
  const bad = [];
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    const accentCta = [...s.matchAll(/<(?:button|a|Link|Button|ButtonLink)\b[^>]*className="[^"]*\bbg-accent-(?:300|400|500|600)\b/g)].length;
    if (accentCta) bad.push(`${rel(f)}: ${accentCta} cyan-filled CTA (the primary is blue-700)`);
    const solid = (s.match(/variant="(?:primary|on-dark)"/g) || []).length;
    if (solid > 4) bad.push(`${rel(f)}: ${solid} solid pill primaries`);
  }
  // NAV-1 (re-pointed): the STUDENT top bar carries no solid CTA (the page owns the one primary); the visitor header's
  // solid "Start free" is the owner's recorded R4 exemption (LANDING-1 round 3, extended by NAV-1 — checked in LANDING-1 /
  // UX-FIX-1); the spec's solid "Today's mock" circle lives in the bottom bar, not in a header
  const ss = read('components/nav/student-shell.tsx');
  const header = ss.slice(ss.indexOf('<header className="cl-ss__top"'), ss.indexOf('</header>'));
  assert(header.length > 100 && !/<PillLink\b|cl-vh__pill|cl-ss__fab|variant="(?:primary|on-dark)"/.test(header), 'the student top bar has no solid CTA (the page owns the one primary)');
  assert(/BRAND-3 R4: the header's "Start free" is the SOLID cl-blue pill/.test(read('components/nav/visitor-header.tsx')), 'the visitor header exemption is recorded');
  assert(bad.length === 0, bad.join('; '));
  return `${files.length} files; primary = blue-700, header outline only`;
});

test('B-09 every shared solid primary is the brand token: #475BFF with hover #3A4BEB (DESIGN-V2-1 P1) — no bg-*-600 page fill', () => {
  assert(resolveColor('brand') === '#475bff' && resolveColor('brand-hover') === '#3a4beb', 'brand / brand-hover tokens');
  assert(/primary:\s*"bg-brand text-fg-inverse hover:bg-brand-hover /.test(read('components/ui/button.tsx')), 'DS Button primary is not bg-brand / hover:bg-brand-hover');
  assert(/primary: "focus-ring bg-brand text-fg-inverse shadow-soft hover:bg-brand-hover"/.test(read('components/ui/pill-button.tsx')), 'Pill primary is not bg-brand / hover:bg-brand-hover');
  const lb = read('components/ui/legacy/button.tsx');
  // DESIGN-V2-1 P1: the legacy Button's two solid variants use the brand token too (#475BFF → #3A4BEB on the student side)
  assert(/default: "bg-brand text-white hover:bg-brand-hover /.test(lb) && /primary: "bg-brand text-white hover:bg-brand-hover /.test(lb), 'legacy Button default / primary are not bg-brand / hover:bg-brand-hover');
  const bad = [];
  for (const f of ['app', 'components'].flatMap((d) => walk(path.join(ROOT, d))).filter((x) => /\.tsx$/.test(x))) {
    const s = fs.readFileSync(f, 'utf8');
    const n600 = (s.match(/(?:^|[\s"'`])bg-(?:primary|blue|indigo|sky)-600\b/g) || []).length;
    const lighterHover = (s.match(/hover:bg-(?:primary|blue|indigo|sky)-(?:500|600)\b/g) || []).length;
    if (n600) bad.push(`${rel(f)}: ${n600} × bg-*-600 (#2563EB) fill`);
    if (lighterHover) bad.push(`${rel(f)}: ${lighterHover} × lighter blue hover`);
  }
  assert(bad.length === 0, bad.join('; '));
  return 'DS / pill / legacy primaries = brand #475BFF → #3A4BEB; 0 bg-*-600 page fills';
});

const AMBER_HEX =/#(?:f59e0b|fcd34d|fef3c7|b45309|fbbf24|d97706|fde68a|fffbeb|92400e|78350f|451a03|eab308|facc15|fde047|fef08a|fef9c3|ca8a04|a16207|854d0e)\b/i;
const AMBER_CLASS = /\b(?:bg|text|border|ring|from|via|to|fill|stroke|outline|divide|decoration|shadow|caret|accent|placeholder)-(?:amber|yellow)-\d/;

test('B-08 NO yellow / amber anywhere except the exam timer (#84 + EXAM-UX-1): tokens reset, no amber / yellow class or hex in code, emails or email assets', () => {
  assert(/--color-amber-\*: initial;/.test(css) && /--color-yellow-\*: initial;/.test(css), 'amber / yellow namespaces are not reset in app/globals.css');
  assert(!Object.keys(vars).some((k) => /^color-(?:amber|yellow)-\d/.test(k)), 'an amber / yellow token is defined');
  const tokenHexes = Object.keys(vars).filter((k) => k.startsWith('color-')).map((k) => (vars[k] || '').toLowerCase()).filter((v) => v.startsWith('#'));
  const yellowish = tokenHexes.filter((h) => AMBER_HEX.test(h));
  assert(yellowish.length === 0, `amber / yellow token values: ${yellowish.join(', ')}`);
  const code = [...['app', 'components', 'lib', 'content', 'config', 'services', 'types'].flatMap((d) => walk(path.join(ROOT, d)))];
  const emails = [...fs.readdirSync(path.join(ROOT, 'docs/auth/email-templates')).map((f) => path.join(ROOT, 'docs/auth/email-templates', f)), ...fs.readdirSync(path.join(ROOT, 'docs/email-assets')).filter((f) => /\.html$/.test(f)).map((f) => path.join(ROOT, 'docs/email-assets', f))];
  const bad = [];
  for (const f of [...code, ...emails]) {
    const s = fs.readFileSync(f, 'utf8');
    if (AMBER_CLASS.test(s)) bad.push(`${rel(f)}: amber / yellow class`);
    if (AMBER_HEX.test(s)) bad.push(`${rel(f)}: amber / yellow hex`);
  }
  // EXAM-UX-1 (owner decision 22 Nov 2026): the ONE amber in the product is the exam timer's last 5 minutes — exactly three
  // tokens (reference values), whose classes appear only in components/assessment/assessment-timer.tsx and whose hex values
  // appear only in app/globals.css. Anything else amber still fails.
  const timerAmber = Object.keys(vars).filter((k) => /amber|yellow/.test(k)).sort();
  assert(JSON.stringify(timerAmber) === JSON.stringify(['color-cl-timer-amber', 'color-cl-timer-amber-text', 'color-cl-timer-amber-tint']), `amber tokens other than the exam timer's: ${timerAmber.join(', ')}`);
  assert(vars['color-cl-timer-amber'].toLowerCase() === '#f5c96b' && vars['color-cl-timer-amber-tint'].toLowerCase() === '#fff4dc' && vars['color-cl-timer-amber-text'].toLowerCase() === '#8a5a00', 'exam timer amber is not the reference values');
  const TIMER_AMBER_HEX = /#(?:f5c96b|fff4dc|8a5a00)\b/i;
  for (const f of [...code, ...emails]) {
    const s = fs.readFileSync(f, 'utf8');
    if (/cl-timer-amber/.test(s) && rel(f) !== 'components/assessment/assessment-timer.tsx' && rel(f) !== 'app/globals.css') bad.push(`${rel(f)}: exam-timer amber used outside the timer`);
    if (TIMER_AMBER_HEX.test(s) && rel(f) !== 'app/globals.css') bad.push(`${rel(f)}: exam-timer amber hex outside the token`);
  }
  // GAMIFY-1-COIN-TOKEN (owner 4 Dec 2026, decision #85): gold = exactly three cl-coin-* tokens, for coin visuals only —
  // hex values only in app/globals.css; outside it a cl-coin token appears only in CSS files, and only in a rule whose
  // selector names a coin (never a button, text or any other element). No Tailwind class carries it.
  // DESIGN-V2-1 P0 (decision #125 D4): the nine LOCKED 5 Dec coin tokens (docs/design/coin/cl-coin-tokens.css), with
  // their exact values. DESIGN-V2-1 P2 moved every coin visual onto them and retired the three 4 Dec tokens; no coin rule
  // glows (no box-shadow / text-shadow / drop-shadow — "no outer glow", coin lock 5 Dec).
  const COIN_LOCKED = {
    'color-cl-coin-rim': '#ffd23f',
    'color-cl-coin-face': '#ffb300',
    'color-cl-coin-face-centre': '#ffcb2e',
    'color-cl-coin-edge': '#ffa000',
    'color-cl-coin-mark': '#fff6dc',
    'color-cl-coin-mark-shadow': '#e08a00',
    'color-cl-coin-ink': '#6b4500',
    'color-cl-coin-chip': '#fff6da',
    'color-cl-coin-on-dark': '#ffd24a',
  };
  const coinTokens = Object.keys(vars).filter((k) => /^color-cl-coin/.test(k)).sort();
  assert(JSON.stringify(coinTokens) === JSON.stringify(Object.keys(COIN_LOCKED).sort()), `coin tokens: ${coinTokens.join(', ')}`);
  for (const [k, v] of Object.entries(COIN_LOCKED)) assert(String(vars[k]).toLowerCase() === v, `${k} is ${vars[k]}, locked value ${v}`);
  // "\\b" (not "\b", which a template string turns into a backspace character and the check never matched)
  const COIN_HEX = new RegExp(`#(?:${coinTokens.map((k) => vars[k].replace('#', '')).join('|')})\\b`, 'i');
  for (const f of [...code, ...emails]) {
    if (rel(f) === 'app/globals.css') continue;
    const s = fs.readFileSync(f, 'utf8');
    // ONBOARD-1 Phase C (decision 131: natural animal colours, avatars only — owner approved exactly as built, 2026-12-21): the approved animal art uses
    // exactly three coin values as NATURAL colours (eagle beak + owl eyes #FFB300, owl beak #E08A00, lion / fox background
    // #FFF6DA) — allowed in the generated animal module only, and only these three; any other coin value there still fails
    const coinHits = [...new Set((s.match(new RegExp(COIN_HEX.source, 'gi')) || []).map((h) => h.toUpperCase()))].sort();
    const animalCoinOk = rel(f) === ANIMAL_ART_DATA && JSON.stringify(coinHits) === JSON.stringify(['#E08A00', '#FFB300', '#FFF6DA']);
    if (coinHits.length && !animalCoinOk) bad.push(`${rel(f)}: coin gold hex outside the token`);
    if (!/cl-coin/.test(s)) continue;
    if (!/\.css$/.test(f)) { bad.push(`${rel(f)}: cl-coin used outside a stylesheet`); continue; }
    for (const m of s.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/cl-coin/.test(m[2]) && !/coin/i.test(m[1])) bad.push(`${rel(f)}: cl-coin in a non-coin rule (${m[1].trim().slice(0, 60)})`);
    }
  }
  // no glow on any coin rule, in any stylesheet (globals.css included): the coin fills its box, nothing outside the edge
  for (const f of code.filter((x) => /\.css$/.test(x))) {
    for (const m of fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/coin/i.test(m[1]) && /box-shadow|text-shadow|drop-shadow/.test(m[2])) bad.push(`${rel(f)}: a coin rule glows (${m[1].trim().slice(0, 60)})`);
    }
  }
  assert(bad.length === 0, bad.join('; '));
  return `${code.length} code files + ${emails.length} email files clean; amber / yellow reset; the one amber = the exam timer (3 tokens, 1 component); gold = the 9 locked 5 Dec cl-coin tokens, in coin rules only, no glow`;
});

console.log(`\nBRAND-1: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
