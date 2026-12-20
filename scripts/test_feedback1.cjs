#!/usr/bin/env node
/**
 * FEEDBACK-1 (/expo visitor feedback — EXPO-2 scene 10, migration 156; architect 2026-12-04: NO Turnstile) — offline gate
 * FEEDBACK-1 (no network, no DB). The database half is scripts/live/test_feedback1.cjs (FEEDBACK-1-LIVE).
 *   F-1 payload validation: every field, bounds, allowlists, comment (trimmed, ≤ 500, blank → null), unknown fields ignored
 *   F-2 ref: kept only when it matches ^[a-z0-9_-]{1,32}$, else stored as null
 *   F-3 hashes: device / IP hashes are 64 hex; the IP hash rotates daily and never contains the IP; device id 128-bit;
 *       salts ≥ 32 chars and distinct
 *   F-4 rate limits on an in-memory store: 20 devices on ONE IP all succeed; the 4th submit from one device in 10 min,
 *       the 11th in a day, the 61st from one IP in 10 min and the 501st row of the day are each refused
 *   F-5 submit rules: honeypot → the normal thank-you and nothing stored; < 5 s, missing, forged or stale stamp →
 *       refused; invalid payload → refused; flag off / salts missing → generic error
 *   F-6 anon-fallback client refused: no key, the anon / publishable key, or a JWT whose role is not service_role →
 *       generic error + one log line with no values; nothing stored
 *   F-7 never from the client: user_id from the session only; device id from the httpOnly cookie only (set httpOnly,
 *       SameSite=Lax, path /expo, 30 days, Secure in production); a client-sent user_id / hash / cookie value is ignored
 *   F-8 errors: a store failure → generic message; the log line holds no row data, hash or comment
 *   F-9 migration 156 + rollback (static): RLS on, no policy, REVOKE ALL incl. service_role then GRANT INSERT, SELECT
 *       to service_role only, no SECURITY DEFINER, no e-mail / name column, the spec's CHECKs; rollback chain line
 *   F-10 wiring (static): the action reads only the form fields; the store is the only visitor_feedback user and is
 *       on the typed admin client (TYPES-1:C-FEEDBACK-1 removed after 156 + db:types); the admin page is staff-guarded first, force-dynamic, read-only, no hashes
 *   F-11 UI: form mode renders the form (5 roles, 5 stars, 5 liked, 3 would-use, comment ≤ 500, honeypot); fallback mode
 *       renders no form; the form is shown only when flag + salts + a real service-role key are all present
 *   F-12 summary: counts by role / liked and the average rating
 *   F-13 FEEDBACK-FILTER parsing (owner 5 Dec 2026): valid range; missing → All; bad dates, one end only, reversed range,
 *       repeated params, a bad source → All + "ignored"; future days inside the window are valid (the expo day can be
 *       chosen before it), far-future / pre-2026 are not; every chip / source link round-trips through the parser
 *   F-14 IST day boundaries: 7 Dec = [6 Dec 18:30Z, 7 Dec 18:30Z); 23:59:59.999 IST is in, 00:00 IST next day is out;
 *       "today" switches at 00:00 IST
 *   F-15 the cards and the table come from the SAME filtered rows (date + source; "other" = any ref but ainexus / booth,
 *       incl. none); "Showing 05 Dec – 07 Dec · N responses"; the filter bar is links + one GET form (no action / write)
 *   F-16 nav: "Feedback" (ADMIN-UX-16: was "Expo feedback"; /admin/feedback) in Students under "Reports & support", visible to admin AND staff,
 *       permission = the page guard's (feedback.view, held by the Staff and Admin presets — RBAC-FIX R-A), not an admin-only route
 *   N-1…N-5 negative controls (each must FAIL): honeypot ignored; no minimum time; no service-role check; device limit
 *       4; client user_id trusted
 *   N-6…N-10 (FEEDBACK-FILTER): IST offset dropped; reversed range accepted; cards from unfiltered rows; nav item
 *       admin-only; end of day inclusive (00:00 next day counted)
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');
const { presets: PRESETS } = require(path.join(ROOT, 'scripts/lib/rbac-access-fixture.cjs')).readPresets(ROOT); // RBAC-FIX R-A
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ` — ${String(detail).slice(0, 600)}`}`);
};
const h = React.createElement;
const STUBS = {
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...p }) => h('a', { href: String(href), ...p }, children) },
  '@/app/(expo)/expo/actions': { beginExpoFeedback: async () => {}, submitExpoFeedback: async () => ({ ok: true, message: '' }) },
};
function loadTs(rel, src) {
  const file = path.join(ROOT, rel);
  const js = ts.transpileModule(src ?? read(rel), { fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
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
      if (!cand) throw new Error(`unresolved ${id}`);
      return loadTs(cand);
    }
    if (id === 'server-only') return {};
    return require(id);
  };
  m._compile(js, file);
  return m.exports;
}
const safe = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    check(name, false, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e);
  }
};

const F = {
  core: 'lib/expo/feedback.ts',
  store: 'lib/expo/feedback-store.server.ts',
  action: 'app/(expo)/expo/actions.ts',
  admin: 'app/(site)/admin/feedback/page.tsx',
  form: 'components/expo/feedback-form.tsx',
  story: 'components/expo/expo-story.tsx',
  summary: 'lib/expo/feedback-summary.ts',
  filter: 'lib/expo/feedback-filter.ts',
  bar: 'components/admin/feedback-filter-bar.tsx',
  nav: 'lib/admin/nav.ts',
  sql: 'supabase/migrations/20261204000156_visitor_feedback.sql',
  rollback: 'docs/database/rollback/156_rollback.sql',
};

// ---------------------------------------------------------------- fakes
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role) => [b64url({ alg: 'HS256', typ: 'JWT' }), b64url({ role, iss: 'supabase' }), 'c2ln'].join('.');
const SALT_D = 'd'.repeat(40);
const SALT_I = 'i'.repeat(40);
const ENV = (over = {}) => ({
  NODE_ENV: 'production',
  EXPO_FEEDBACK_ENABLED: 'true',
  EXPO_DEVICE_SALT: SALT_D,
  EXPO_IP_SALT: SALT_I,
  SUPABASE_SERVICE_ROLE_KEY: fakeJwt('service_role'),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: fakeJwt('anon'),
  ...over,
});
const T0 = Date.parse('2026-12-07T09:00:00.000Z');
function world(X, opts = {}) {
  const rows = [];
  const logs = [];
  let nowMs = opts.now ?? T0;
  const store = {
    async count(column, value, sinceIso) {
      return rows.filter((r) => r[column] === value && r.created_at >= sinceIso).length;
    },
    async insert(row) {
      if (opts.insertThrows) throw Object.assign(new Error(`insert failed for ${JSON.stringify(row)}`), { code: '23514' });
      rows.push({ ...row, created_at: new Date(nowMs).toISOString() });
    },
  };
  const device = () => {
    const jar = new Map();
    const sets = [];
    return {
      jar,
      sets,
      cookies: { get: (n) => jar.get(n), set: (n, v, o) => { jar.set(n, v); sets.push({ n, v, o }); } },
    };
  };
  const submit = async (input, d, ip = '10.0.0.1', env = ENV(), userId = null) => {
    if (!d.jar.has(X.STAMP_COOKIE) && !opts.noStamp) d.jar.set(X.STAMP_COOKIE, X.signStamp(nowMs - 6000, SALT_D));
    return X.handleExpoFeedback(input, { env, now: () => new Date(nowMs), cookies: d.cookies, ip, userId: async () => userId, store: () => store, log: (m) => logs.push(m) });
  };
  return { rows, logs, store, device, submit, tick: (ms) => { nowMs += ms; }, now: () => nowMs };
}
const GOOD = { visitor_role: 'STUDENT', rating: '4', liked: 'DESIGN', would_use: 'YES', comment: '  Great idea  ', ref: 'ainexus' };

(async () => {
  const X = loadTs(F.core);

  // ---------------------------------------------------------------- F-1
  await safe('F-1', async () => {
    const why = [];
    const v = (o) => X.validateFeedback({ ...GOOD, ...o });
    const ok = v({});
    if (!ok || ok.visitor_role !== 'STUDENT' || ok.rating !== 4 || ok.liked !== 'DESIGN' || ok.would_use !== 'YES' || ok.comment !== 'Great idea') why.push(`good payload → ${JSON.stringify(ok)}`);
    for (const r of X.VISITOR_ROLES) if (!v({ visitor_role: r })) why.push(`role ${r} refused`);
    for (const r of ['student', 'ADMIN', '', null, 1, 'STUDENT ']) if (v({ visitor_role: r })) why.push(`role ${JSON.stringify(r)} accepted`);
    for (const r of ['1', '5', 1, 5]) if (!v({ rating: r })) why.push(`rating ${r} refused`);
    for (const r of ['0', '6', '3.5', 'abc', '', 0, 6, 2.5, null, '05']) if (v({ rating: r })) why.push(`rating ${JSON.stringify(r)} accepted`);
    for (const r of X.LIKED) if (!v({ liked: r })) why.push(`liked ${r} refused`);
    for (const r of ['', null, undefined]) if (!v({ liked: r }) || v({ liked: r }).liked !== null) why.push(`liked ${JSON.stringify(r)} → not null`);
    for (const r of ['design', 'OTHER', 3]) if (v({ liked: r })) why.push(`liked ${JSON.stringify(r)} accepted`);
    for (const r of X.WOULD_USE) if (!v({ would_use: r })) why.push(`would_use ${r} refused`);
    for (const r of ['yes', '', 'SURE', undefined]) if (v({ would_use: r })) why.push(`would_use ${JSON.stringify(r)} accepted`);
    if (v({ comment: 'x'.repeat(500) })?.comment?.length !== 500) why.push('500-char comment');
    if (v({ comment: 'x'.repeat(501) })) why.push('501-char comment accepted');
    if (v({ comment: `  ${'x'.repeat(500)}  ` })?.comment?.length !== 500) why.push('comment not trimmed before the length check');
    for (const c of ['', '   ', undefined, null]) if (v({ comment: c })?.comment !== null) why.push(`comment ${JSON.stringify(c)} → not null`);
    if (v({ comment: 42 })) why.push('non-string comment accepted');
    const extra = X.validateFeedback({ ...GOOD, user_id: 'u', device_hash: 'a'.repeat(64), ip_hash: 'b'.repeat(64), source: 'x', id: 'y' });
    if (!extra || Object.keys(extra).sort().join(',') !== 'comment,liked,rating,visitor_role,would_use') why.push(`unknown fields leak: ${extra && Object.keys(extra)}`);
    check('F-1 payload validation: every field, bounds, allowlists, comment trimmed ≤ 500, unknown fields ignored', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-2
  await safe('F-2', async () => {
    const why = [];
    for (const [ref, want] of [['ainexus', 'ainexus'], ['booth', 'booth'], ['share', 'share'], ['qa', 'qa'], ['AINEXUS', null], ['x'.repeat(33), null], ['a b', null], [undefined, null]]) {
      const w = world(X);
      const r = await w.submit({ ...GOOD, ref }, w.device());
      if (!r.ok || w.rows[0]?.ref !== want) why.push(`ref ${JSON.stringify(ref)} → ${w.rows[0]?.ref}`);
    }
    check('F-2 ref kept only when it matches ^[a-z0-9_-]{1,32}$, else null (printed QR ainexus and kiosk QR booth stored as-is)', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-3
  await safe('F-3', async () => {
    const why = [];
    const id = X.newDeviceId();
    if (!/^[0-9a-f]{32}$/.test(id) || !X.isDeviceId(id) || X.isDeviceId('z'.repeat(32)) || X.isDeviceId(undefined)) why.push('device id shape');
    if (X.newDeviceId() === id) why.push('device id not random');
    const d = X.deviceHash(id, SALT_D);
    const day1 = X.ipHash('10.0.0.1', SALT_I, new Date(T0));
    const day1b = X.ipHash('10.0.0.1', SALT_I, new Date(T0 + 3600e3));
    const day2 = X.ipHash('10.0.0.1', SALT_I, new Date(T0 + 86400e3));
    for (const x of [d, day1, day2]) if (!/^[0-9a-f]{64}$/.test(x)) why.push(`hash shape ${x}`);
    if (day1 !== day1b || day1 === day2) why.push('IP hash does not rotate daily');
    if (X.ipHash('10.0.0.1', 'j'.repeat(40), new Date(T0)) === day1) why.push('IP hash ignores the salt');
    if (X.deviceHash(id, 'e'.repeat(40)) === d) why.push('device hash ignores the salt');
    if (X.expoSalts({ EXPO_DEVICE_SALT: SALT_D, EXPO_IP_SALT: SALT_I }) === null) why.push('good salts refused');
    for (const env of [{}, { EXPO_DEVICE_SALT: 'short', EXPO_IP_SALT: SALT_I }, { EXPO_DEVICE_SALT: SALT_D, EXPO_IP_SALT: SALT_D }]) if (X.expoSalts(env) !== null) why.push(`bad salts accepted ${Object.keys(env)}`);
    const w = world(X);
    await w.submit(GOOD, w.device(), '203.0.113.9');
    const row = w.rows[0];
    if (!row || JSON.stringify(row).includes('203.0.113.9')) why.push('raw IP stored');
    if (!row || !/^[0-9a-f]{64}$/.test(row.device_hash) || !/^[0-9a-f]{64}$/.test(row.ip_hash)) why.push('stored hash shapes');
    check('F-3 hashes 64 hex; IP hash rotates daily, no raw IP stored; 128-bit device id; salts ≥ 32 and distinct', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-4
  const rateSuite = async (Y) => {
    const why = [];
    // 20 devices behind one campus IP
    {
      const w = world(Y);
      const res = [];
      for (let i = 0; i < 20; i++) res.push(await w.submit(GOOD, w.device(), '10.9.9.9'));
      if (!res.every((r) => r.ok) || w.rows.length !== 20) why.push(`20 devices on one IP: ${res.filter((r) => r.ok).length}/20`);
    }
    // one device: 3 in 10 min ok, 4th refused
    {
      const w = world(Y);
      const d = w.device();
      const res = [];
      for (let i = 0; i < 4; i++) {
        res.push(await w.submit(GOOD, d));
        w.tick(60e3);
      }
      if (!(res[0].ok && res[1].ok && res[2].ok && !res[3].ok && res[3].message === Y.MESSAGES.device && w.rows.length === 3)) why.push(`4th from a device in 10 min: ${res.map((r) => r.ok)}`);
      // after the window, allowed again; the 11th in 24 h refused
      const more = [];
      for (let i = 0; i < 8; i++) {
        w.tick(11 * 60e3);
        more.push(await w.submit(GOOD, d));
      }
      if (w.rows.length !== 10 || more[more.length - 1].ok || more[more.length - 1].message !== Y.MESSAGES.device) why.push(`10 / day: rows ${w.rows.length}, last ${more[more.length - 1].ok}`);
    }
    // 61st from one IP in 10 min (61 different devices)
    {
      const w = world(Y);
      const res = [];
      for (let i = 0; i < 61; i++) res.push(await w.submit(GOOD, w.device(), '10.1.1.1'));
      const okCount = res.filter((r) => r.ok).length;
      if (okCount !== 60 || res[60].ok || res[60].message !== Y.MESSAGES.busy) why.push(`61st from one IP: ok ${okCount}, last ${res[60].message}`);
      const other = await w.submit(GOOD, w.device(), '10.1.1.2');
      if (!other.ok) why.push('another IP refused after the cap');
    }
    // 501st row of the day for the source
    {
      const w = world(Y);
      for (let i = 0; i < 500; i++) w.rows.push({ source: Y.EXPO_FEEDBACK_SOURCE, device_hash: `x${i}`, ip_hash: `y${i}`, created_at: new Date(T0 - 3600e3).toISOString() });
      const r = await w.submit(GOOD, w.device(), '10.2.2.2');
      if (r.ok || r.message !== Y.MESSAGES.closed || w.rows.length !== 500) why.push(`501st row: ${r.ok} ${r.message}`);
      w.tick(24 * 3600e3);
      const r2 = await w.submit(GOOD, w.device(), '10.2.2.2');
      if (!r2.ok) why.push('cap did not roll over after 24 h');
    }
    const rd = Y.rateDecision;
    const z = { deviceTenMin: 0, deviceDay: 0, ipTenMin: 0, sourceDay: 0 };
    if (rd(z) !== 'ok' || rd({ ...z, deviceTenMin: 2 }) !== 'ok' || rd({ ...z, deviceTenMin: 3 }) !== 'device' || rd({ ...z, deviceDay: 10 }) !== 'device' || rd({ ...z, ipTenMin: 59 }) !== 'ok' || rd({ ...z, ipTenMin: 60 }) !== 'ip' || rd({ ...z, sourceDay: 500 }) !== 'source') why.push('rateDecision boundaries');
    return why;
  };
  await safe('F-4', async () => {
    const why = await rateSuite(X);
    check('F-4 rate limits: 20 devices on one IP succeed; 4th / 10 min and 11th / day per device, 61st / 10 min per IP, 501st / day per source refused', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-5
  const rulesSuite = async (Y) => {
    const why = [];
    {
      const w = world(Y);
      const r = await w.submit({ ...GOOD, website: 'http://spam.example' }, w.device());
      if (!r.ok || r.message !== Y.MESSAGES.thanks || w.rows.length !== 0) why.push(`honeypot: ${r.ok} rows ${w.rows.length}`);
    }
    const stampCases = {
      fast: (d) => d.jar.set(Y.STAMP_COOKIE, Y.signStamp(T0 - 4000, SALT_D)),
      missing: null,
      forged: (d) => d.jar.set(Y.STAMP_COOKIE, `${T0 - 60000}.${'0'.repeat(64)}`),
      otherKey: (d) => d.jar.set(Y.STAMP_COOKIE, Y.signStamp(T0 - 60000, 'k'.repeat(40))),
      stale: (d) => d.jar.set(Y.STAMP_COOKIE, Y.signStamp(T0 - 3 * 3600e3, SALT_D)),
      future: (d) => d.jar.set(Y.STAMP_COOKIE, Y.signStamp(T0 + 60000, SALT_D)),
    };
    for (const [k, set] of Object.entries(stampCases)) {
      const w = world(Y, { noStamp: true });
      const d = w.device();
      if (set) set(d);
      const r = await w.submit(GOOD, d);
      if (r.ok || r.message !== Y.MESSAGES.tooFast || w.rows.length) why.push(`stamp ${k}: ${r.ok}`);
    }
    {
      const w = world(Y);
      const d = w.device();
      d.jar.set(Y.STAMP_COOKIE, Y.signStamp(T0 - 5000, SALT_D));
      if (!(await w.submit(GOOD, d)).ok) why.push('exactly 5 s refused');
    }
    {
      const w = world(Y);
      const r = await w.submit({ ...GOOD, rating: '9' }, w.device());
      if (r.ok || r.message !== Y.MESSAGES.invalid || w.rows.length) why.push('invalid payload stored');
    }
    for (const env of [ENV({ EXPO_FEEDBACK_ENABLED: 'false' }), ENV({ EXPO_FEEDBACK_ENABLED: undefined }), ENV({ EXPO_IP_SALT: '' })]) {
      const w = world(Y);
      const r = await w.submit(GOOD, w.device(), '10.0.0.1', env);
      if (r.ok || r.message !== Y.MESSAGES.error || w.rows.length) why.push('flag off / salts missing accepted');
    }
    {
      const d = { jar: new Map(), sets: [] };
      d.cookies = { get: (n) => d.jar.get(n), set: (n, v, o) => { d.jar.set(n, v); d.sets.push({ n, v, o }); } };
      Y.beginFeedback({ env: ENV(), now: () => new Date(T0), cookies: d.cookies });
      const s = d.sets[0];
      if (!s || s.n !== Y.STAMP_COOKIE || Y.stampAgeMs(s.v, SALT_D, T0 + 5000) !== 5000 || !s.o.httpOnly || s.o.path !== '/expo') why.push('beginFeedback stamp');
      const off = { jar: new Map(), sets: [] };
      off.cookies = { get: () => undefined, set: () => off.sets.push(1) };
      Y.beginFeedback({ env: ENV({ EXPO_FEEDBACK_ENABLED: 'false' }), now: () => new Date(T0), cookies: off.cookies });
      if (off.sets.length) why.push('stamp set with the flag off');
    }
    return why;
  };
  await safe('F-5', async () => {
    const why = await rulesSuite(X);
    check('F-5 honeypot → thank-you, nothing stored; < 5 s / missing / forged / stale stamp refused; invalid refused; flag off / no salts → error', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-6
  const anonSuite = async (Y) => {
    const why = [];
    const anon = fakeJwt('anon');
    const cases = {
      missing: ENV({ SUPABASE_SERVICE_ROLE_KEY: undefined }),
      anonKey: ENV({ SUPABASE_SERVICE_ROLE_KEY: anon, NEXT_PUBLIC_SUPABASE_ANON_KEY: anon }),
      publishable: ENV({ SUPABASE_SERVICE_ROLE_KEY: ['sb', 'publishable', 'abc123'].join('_'), NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ['sb', 'publishable', 'abc123'].join('_') }),
      anonRoleJwt: ENV({ SUPABASE_SERVICE_ROLE_KEY: fakeJwt('authenticated') }),
      garbage: ENV({ SUPABASE_SERVICE_ROLE_KEY: 'not-a-key' }),
    };
    for (const [k, env] of Object.entries(cases)) {
      const w = world(Y);
      const r = await w.submit(GOOD, w.device(), '10.0.0.1', env);
      if (r.ok || r.message !== Y.MESSAGES.error || w.rows.length || w.logs.length !== 1 || /eyJ|sb_|key=|[0-9a-f]{64}/.test(w.logs[0])) why.push(`${k}: ok ${r.ok} rows ${w.rows.length} logs ${JSON.stringify(w.logs)}`);
    }
    if (!Y.hasRealServiceRole(ENV()) || !Y.hasRealServiceRole({ SUPABASE_SERVICE_ROLE_KEY: ['sb', 'secret', 'x'.repeat(20)].join('_') })) why.push('a real service-role key refused');
    return why;
  };
  await safe('F-6', async () => {
    const why = await anonSuite(X);
    check('F-6 anon-fallback client refused (missing / anon / publishable / non-service JWT): generic error, one value-free log line, nothing stored', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-7
  const clientSuite = async (Y) => {
    const why = [];
    const w = world(Y);
    const d = w.device();
    const evil = { ...GOOD, user_id: '11111111-1111-4111-8111-111111111111', device_hash: 'a'.repeat(64), ip_hash: 'b'.repeat(64), cl_dev: 'c'.repeat(32) };
    await w.submit(evil, d, '10.0.0.1', ENV(), null);
    const row = w.rows[0];
    if (!row || row.user_id !== null) why.push(`client user_id stored: ${row && row.user_id}`);
    if (!row || row.device_hash === 'a'.repeat(64) || row.ip_hash === 'b'.repeat(64)) why.push('client hash stored');
    const set = d.sets.find((s) => s.n === Y.DEVICE_COOKIE);
    if (!set || !/^[0-9a-f]{32}$/.test(set.v) || set.v === 'c'.repeat(32)) why.push('device cookie not server-generated');
    if (!set || !(set.o.httpOnly === true && set.o.sameSite === 'lax' && set.o.path === '/expo' && set.o.maxAge === 30 * 24 * 3600 && set.o.secure === true)) why.push(`device cookie options ${JSON.stringify(set && set.o)}`);
    if (row && row.device_hash !== Y.deviceHash(set.v, SALT_D)) why.push('device hash not from the cookie');
    // signed-in: user id from the session; same cookie reused (no new cookie)
    await w.submit(GOOD, d, '10.0.0.1', ENV(), '22222222-2222-4222-8222-222222222222');
    if (w.rows[1]?.user_id !== '22222222-2222-4222-8222-222222222222') why.push('session user id not stored');
    if (d.sets.filter((s) => s.n === Y.DEVICE_COOKIE).length !== 1 || w.rows[1]?.device_hash !== row?.device_hash) why.push('device cookie re-issued');
    const dev = world(Y).device();
    await world(Y).submit(GOOD, dev, '10.0.0.1', ENV({ NODE_ENV: 'development' }));
    if (dev.sets.find((s) => s.n === Y.DEVICE_COOKIE)?.o.secure !== false) why.push('Secure outside production');
    return why;
  };
  await safe('F-7', async () => {
    const why = await clientSuite(X);
    check('F-7 user_id from the session only; device id from the httpOnly cookie only (Lax, /expo, 30 d, Secure in prod); client values ignored', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-8
  await safe('F-8', async () => {
    const w = world(X, { insertThrows: true });
    const r = await w.submit({ ...GOOD, comment: 'secret comment text' }, w.device());
    const log = w.logs.join(' ');
    const ok = !r.ok && r.message === X.MESSAGES.error && w.logs.length === 1 && !/secret comment|STUDENT|[0-9a-f]{64}|10\.0\.0\.1|insert failed/.test(log) && /23514/.test(log);
    check('F-8 store failure → generic message; the log line holds the code only (no row data, hash, IP or comment)', ok, JSON.stringify({ r, logs: w.logs }));
  });

  // ---------------------------------------------------------------- F-9
  await safe('F-9', async () => {
    const sql = read(F.sql);
    const body = sql.replace(/^--.*$/gm, '');
    const why = [];
    const need = [
      /CREATE TABLE public\.visitor_feedback \(/,
      /source\s+text\s+NOT NULL CHECK \(source IN \('ainexus-2026'\)\)/,
      /ref\s+text\s+NULL CHECK \(ref IS NULL OR ref ~ '\^\[a-z0-9_-\]\{1,32\}\$'\)/,
      /visitor_role\s+text\s+NOT NULL CHECK \(visitor_role IN \('STUDENT', 'FACULTY', 'JUDGE', 'INDUSTRY', 'ASPIRANT'\)\)/,
      /rating\s+smallint\s+NOT NULL CHECK \(rating BETWEEN 1 AND 5\)/,
      /liked\s+text\s+NULL CHECK \(liked IS NULL OR liked IN \('LEARNING_LOOP', 'EXAM_ENGINE', 'RESPONSIBLE_AI', 'GAMIFICATION', 'DESIGN'\)\)/,
      /would_use\s+text\s+NOT NULL CHECK \(would_use IN \('YES', 'MAYBE', 'NO'\)\)/,
      /comment\s+text\s+NULL CHECK \(comment IS NULL OR length\(btrim\(comment\)\) BETWEEN 1 AND 500\)/,
      /user_id\s+uuid\s+NULL REFERENCES auth\.users \(id\) ON DELETE SET NULL/,
      /device_hash\s+text\s+NOT NULL CHECK \(device_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/,
      /ip_hash\s+text\s+NOT NULL CHECK \(ip_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/,
      /ON public\.visitor_feedback \(device_hash, created_at DESC\)/,
      /ON public\.visitor_feedback \(ip_hash, created_at DESC\)/,
      /ON public\.visitor_feedback \(source, created_at DESC\)/,
      /ALTER TABLE public\.visitor_feedback ENABLE ROW LEVEL SECURITY;/,
      /REVOKE ALL ON TABLE public\.visitor_feedback FROM PUBLIC, anon, authenticated, service_role;/,
      /GRANT INSERT, SELECT ON TABLE public\.visitor_feedback TO service_role;/,
      /filename = '20261204000155_test_content_public_count\.sql' AND status = 'APPLIED'/,
    ];
    for (const rx of need) if (!rx.test(body)) why.push(`missing ${rx.source.slice(0, 60)}`);
    if (/CREATE POLICY|SECURITY DEFINER|GRANT [^;]*TO (anon|authenticated|PUBLIC)|\b(email|full_name|name|phone|ip_address)\s+text/i.test(body)) why.push('policy / SECDEF / client grant / personal column');
    if ((body.match(/\bGRANT\b/g) || []).length !== 1) why.push('more than one GRANT');
    if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(body)) why.push('transaction control');
    if (/ALTER TABLE (?!public\.visitor_feedback)|DROP |ALTER POLICY|ON public\.(?!visitor_feedback)/i.test(body)) why.push('touches another object');
    const rb = read(F.rollback);
    if (!/^-- ROLLBACK-CHAIN: run first: none$/m.test(rb) || !/DROP TABLE IF EXISTS public\.visitor_feedback;/.test(rb) || !/RAISE EXCEPTION 'ROLLBACK_156/.test(rb)) why.push('rollback');
    check('F-9 migration 156: spec columns + CHECKs, 3 indexes, RLS on, no policy, REVOKE ALL then INSERT + SELECT to service_role only; rollback refuses with rows', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-10
  await safe('F-10', async () => {
    const why = [];
    const action = read(F.action);
    if (!/^"use server";/.test(action)) why.push('action not "use server"');
    if (!/const FIELDS = \["visitor_role", "rating", "liked", "would_use", "comment", "ref", HONEYPOT_FIELD\] as const;/.test(action)) why.push('action field list');
    if (/formData\.get\(["'](user_id|device|ip_hash|device_hash|cl_dev)/.test(action)) why.push('action reads an identity field from the form');
    if (/console\.|JSON\.stringify/.test(action)) why.push('action logs');
    const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    const users = ['app', 'components', 'lib', 'services'].flatMap(walk).filter((f) => /\.(ts|tsx)$/.test(f) && /["']visitor_feedback["']/.test(read(f)));
    if (JSON.stringify(users) !== JSON.stringify([F.store])) why.push(`visitor_feedback used outside the store: ${users.join(', ')}`);
    const store = read(F.store);
    // 156 applied 2026-12-04 + db:types: the store uses the TYPED service-role client; the quarantine is gone
    if (!/const db = \(\) => createAdminServerSupabaseClient\(\);/.test(store) || /quarantinedClient|TAG =/.test(store.replace(/\/\*[\s\S]*?\*\//g, ''))) why.push('store not on the typed admin client');
    if (!/^      visitor_feedback: \{$/m.test(read('types/database.ts'))) why.push('visitor_feedback missing from types/database.ts');
    if (/\.(update|delete|upsert|rpc)\(/.test(store)) why.push('store updates / deletes');
    const list = (/\.select\("([^"]+)"\)\s*\.order/.exec(store) || [])[1] || '';
    if (/hash|user_id|\bid\b/.test(list) || !list) why.push(`admin list selects ${list}`);
    const esc = JSON.parse(read('docs/reports/types/TYPES1_ESCAPES.json')).escapes.find((e) => e.id === 'TYPES-1:C-FEEDBACK-1');
    if (esc) why.push('TYPES-1:C-FEEDBACK-1 still in the escape register');
    const admin = read(F.admin).replace(/\/\*[\s\S]*?\*\//g, '');
    // FEEDBACK-FILTER: the page takes searchParams, still guarded FIRST (before the params are read)
    const first = /export default async function \w+\(\{ searchParams \}: \{ searchParams: Promise<Record<string, string \| string\[\] \| undefined>> \}\) \{\s*(?:const ctx = )?await requireAdminPage\(\{ permission: "feedback\.view", path: "\/admin\/feedback" \}\);/.test(admin);
    if (!first || !/export const dynamic = "force-dynamic"/.test(admin)) why.push('admin page guard / dynamic');
    // RBAC-FIX R-A: "Download CSV for an admin only" = students.view_basic, a key the Staff preset lacks
    if (!/canDownload=\{ctx\.can\("students\.view_basic"\)\}/.test(admin) || PRESETS.staff.permissions.includes('students.view_basic')) why.push('CSV download is not admin-only (students.view_basic)');
    if (/<form|<button|action=|delete|update\(/i.test(admin)) why.push('admin page not read-only');
    if (/hash|user_id/.test(admin)) why.push('admin page shows hashes / user ids');
    const backlog = read('docs/ops/BACKLOG.md');
    if (!/^## ADMIN-CLIENT-SILENT-FALLBACK/m.test(backlog)) why.push('BACKLOG ADMIN-CLIENT-SILENT-FALLBACK');
    if (/SUPABASE_SERVICE_ROLE_KEY \|\| supabaseAnonKey/.test(read('lib/supabase/server.ts')) === false) why.push('lib/supabase/server.ts changed (must not be, per architect)');
    check('F-10 wiring: action reads form fields only; the typed store is the only visitor_feedback user; admin page staff-guarded first, read-only, no hashes', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-11
  await safe('F-11', async () => {
    const why = [];
    const S = loadTs(F.story);
    // EXPO-2: the form lives in scene 10 of the v2 story
    const facts = { hindiLive: false, exams: [], cglLive: true, memoryLockLive: true, featured: [], challenge: null };
    const base = { facts, kiosk: false, challengeHref: null, shareHref: 'https://wa.me/?text=x', refCode: 'ainexus' };
    const html = renderToStaticMarkup(h(S.ExpoStory, { ...base, feedback: { kind: 'form' } }));
    const s8 = (/<section[^>]*data-scene="10"[\s\S]*?<\/section>/.exec(html) || [''])[0];
    const count = (rx) => (s8.match(rx) || []).length;
    if (!/data-expo-feedback-form=""/.test(s8)) why.push('no form');
    if (count(/name="visitor_role"/g) !== 5 || count(/name="rating"/g) !== 5 || count(/name="liked"/g) !== 5 || count(/name="would_use"/g) !== 3) why.push('field counts');
    if (!/<textarea[^>]*maxLength="500"|<textarea[^>]*maxlength="500"/.test(s8)) why.push('comment maxlength');
    if (!/class="xp-pot" aria-hidden="true"[\s\S]*name="website" tabindex="-1" autoComplete="off"|name="website"/.test(s8) || !/tabindex="-1"/i.test(s8)) why.push('honeypot');
    if (/name="(user_id|device|ip|ref)"/.test(s8)) why.push('identity / ref field rendered');
    for (const l of ['Student', 'Faculty', 'Judge', 'Industry', 'Exam aspirant', 'Learning loop', 'Secure exam engine', 'Responsible AI', 'Gamification', 'Design', 'How useful is this idea?', 'Would you use or recommend it?', 'Share with a friend on WhatsApp']) if (!s8.includes(l)) why.push(`label ${l}`);
    const fb = renderToStaticMarkup(h(S.ExpoStory, { ...base, feedback: { kind: 'fallback', url: 'https://forms.example.org/x' } }));
    if (/<form|<textarea|<input/i.test(fb)) why.push('fallback mode renders a form');
    const ready = X.expoFeedbackFormReady;
    if (!ready(ENV()) || ready(ENV({ EXPO_FEEDBACK_ENABLED: 'false' })) || ready(ENV({ EXPO_DEVICE_SALT: '' })) || ready(ENV({ SUPABASE_SERVICE_ROLE_KEY: fakeJwt('anon') }))) why.push('form readiness');
    const page = read('app/(expo)/expo/page.tsx');
    if (!/expoFeedbackMode\(process\.env, expoFeedbackFormReady\(process\.env\)\)/.test(page) || !/refCode=\{refCode\}/.test(page)) why.push('page wiring');
    check('F-11 form mode renders the full form + honeypot; fallback renders none; form only when flag + salts + real service role', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- F-12
  await safe('F-12', async () => {
    const S = loadTs(F.summary);
    const s = S.summarizeFeedback([
      { visitor_role: 'STUDENT', rating: 5, liked: 'DESIGN' },
      { visitor_role: 'STUDENT', rating: 4, liked: null },
      { visitor_role: 'JUDGE', rating: 3, liked: 'DESIGN' },
    ]);
    const by = (list, k) => list.find((x) => x.key === k)?.count;
    const ok = s.total === 3 && s.averageRating === 4 && by(s.byRole, 'STUDENT') === 2 && by(s.byRole, 'JUDGE') === 1 && by(s.byRole, 'FACULTY') === 0 && by(s.byLiked, 'DESIGN') === 2 && by(s.byLiked, 'NONE') === 1 && S.summarizeFeedback([]).averageRating === null;
    check('F-12 summary: counts by role and liked, average rating (none → null)', ok, JSON.stringify(s));
  });

  // ---------------------------------------------------------------- F-13 … F-16 (FEEDBACK-FILTER)
  const TODAY = '2026-12-05';
  const filterSuite = (FF) => {
    const why = [];
    const p = (sp) => FF.parseFeedbackFilter(sp);
    const is = (f, from, to, source, ignored) => f.from === from && f.to === to && f.source === source && f.ignored === ignored;
    if (!is(p({ from: '2026-12-05', to: '2026-12-07' }), '2026-12-05', '2026-12-07', 'all', false)) why.push('valid range');
    if (!is(p({}), null, null, 'all', false)) why.push('missing → All');
    if (!is(p({ from: '2026-12-07', to: '2026-12-07', src: 'booth' }), '2026-12-07', '2026-12-07', 'booth', false)) why.push('one day + booth');
    for (const [name, sp] of [
      ['impossible date', { from: '2026-02-30', to: '2026-03-01' }],
      ['short form', { from: '2026-12-5', to: '2026-12-07' }],
      ['dd-mm-yyyy', { from: '05-12-2026', to: '07-12-2026' }],
      ['text', { from: 'yesterday', to: 'today' }],
      ['one end only', { from: '2026-12-05' }],
      ['reversed range', { from: '2026-12-07', to: '2026-12-05' }],
      ['repeated param', { from: ['2026-12-05', '2026-12-06'], to: '2026-12-07' }],
      ['far future', { from: '2099-01-01', to: '2099-01-02' }],
      ['before 2026', { from: '2025-12-31', to: '2026-01-02' }],
      ['injection', { from: "2026-12-05' or 1=1", to: '2026-12-07' }],
    ]) if (!is(p(sp), null, null, 'all', true)) why.push(`${name} not ignored`);
    if (!is(p({ from: '2026-12-07', to: '2026-12-31' }), '2026-12-07', '2026-12-31', 'all', false)) why.push('future days in the window refused');
    if (!is(p({ src: 'BOOTH' }), null, null, 'all', true) || !is(p({ src: 'other' }), null, null, 'other', false)) why.push('source param');
    for (const f of [{}, { from: TODAY, to: TODAY }, { from: FF.EXPO_DAY, to: FF.EXPO_DAY, source: 'ainexus' }, { source: 'other' }]) {
      const href = FF.feedbackHref(f);
      const back = p(Object.fromEntries(new URL(href, 'https://x.invalid').searchParams));
      if (back.from !== (f.from ?? null) || back.source !== (f.source ?? 'all') || back.ignored) why.push(`round trip ${href}`);
    }
    return why;
  };
  const istSuite = (FF) => {
    const why = [];
    const r = FF.istRange('2026-12-07', '2026-12-07');
    if (r.gteIso !== '2026-12-06T18:30:00.000Z' || r.ltIso !== '2026-12-07T18:30:00.000Z') why.push(`7 Dec window ${r.gteIso} … ${r.ltIso}`);
    const f = FF.parseFeedbackFilter({ from: '2026-12-07', to: '2026-12-07' });
    const kept = (iso) => FF.applyFeedbackFilter([{ created_at: iso, ref: 'booth' }], f).length === 1;
    if (!kept('2026-12-07T18:29:59.999Z')) why.push('7 Dec 23:59:59.999 IST dropped');
    if (!kept('2026-12-06T18:30:00.000Z')) why.push('7 Dec 00:00 IST dropped');
    if (kept('2026-12-07T18:30:00.000Z')) why.push('8 Dec 00:00 IST counted on 7 Dec');
    if (kept('2026-12-06T18:29:59.999Z')) why.push('6 Dec 23:59 IST counted on 7 Dec');
    if (FF.istToday(Date.parse('2026-12-06T18:30:00.000Z')) !== '2026-12-07' || FF.istToday(Date.parse('2026-12-06T18:29:59.999Z')) !== '2026-12-06') why.push('today does not switch at 00:00 IST');
    return why;
  };
  const ROWS = [
    { created_at: '2026-12-04T18:29:00.000Z', ref: 'ainexus', visitor_role: 'STUDENT', rating: 1, liked: null }, // 4 Dec 23:59 IST: out
    { created_at: '2026-12-04T18:30:00.000Z', ref: 'ainexus', visitor_role: 'STUDENT', rating: 5, liked: 'DESIGN' }, // 5 Dec 00:00 IST
    { created_at: '2026-12-06T10:00:00.000Z', ref: 'booth', visitor_role: 'JUDGE', rating: 4, liked: 'DESIGN' },
    { created_at: '2026-12-07T12:00:00.000Z', ref: null, visitor_role: 'FACULTY', rating: 3, liked: null },
    { created_at: '2026-12-07T13:00:00.000Z', ref: 'share', visitor_role: 'STUDENT', rating: 4, liked: 'GAMIFICATION' },
    { created_at: '2026-12-07T18:30:00.000Z', ref: 'booth', visitor_role: 'JUDGE', rating: 2, liked: null }, // 8 Dec 00:00 IST: out
  ];
  const summarySuite = (FF, pageSrc) => {
    const why = [];
    const S = loadTs(F.summary);
    const by = (list, k) => list.find((x) => x.key === k)?.count;
    const f = FF.parseFeedbackFilter({ from: '2026-12-05', to: '2026-12-07' });
    const rows = FF.applyFeedbackFilter(ROWS, f);
    const s = S.summarizeFeedback(rows);
    if (rows.length !== 4 || s.total !== 4 || s.averageRating !== 4 || by(s.byRole, 'STUDENT') !== 2 || by(s.byRole, 'JUDGE') !== 1 || by(s.byLiked, 'DESIGN') !== 2 || by(s.byLiked, 'NONE') !== 1) why.push(`range summary ${JSON.stringify(s)}`);
    if (FF.showingLine(f, s.total) !== 'Showing 05 Dec – 07 Dec · 4 responses') why.push(`showing: ${FF.showingLine(f, s.total)}`);
    const other = FF.applyFeedbackFilter(ROWS, FF.parseFeedbackFilter({ from: '2026-12-05', to: '2026-12-07', src: 'other' }));
    if (other.length !== 2 || other.some((r) => r.ref === 'booth' || r.ref === 'ainexus')) why.push('"other" = share + none');
    const booth = FF.applyFeedbackFilter(ROWS, FF.parseFeedbackFilter({ src: 'booth' }));
    if (booth.length !== 2 || S.summarizeFeedback(booth).total !== 2) why.push('booth over all dates');
    if (FF.showingLine(FF.parseFeedbackFilter({ src: 'booth' }), 1) !== 'Showing all dates · 1 response · booth (kiosk)') why.push('showing (all dates, booth)');
    // the page: ONE filtered list feeds the cards, the line and the table
    const pg = pageSrc.replace(/\/\*[\s\S]*?\*\//g, '');
    if (!/const rows = read === null \? null : applyFeedbackFilter\(read, filter\);/.test(pg)) why.push('page rows not filtered');
    if (!/const s = summarizeFeedback\(rows\);/.test(pg) || !/showingLine\(filter, s\.total\)/.test(pg) || !/<FeedbackDashboard\s+rows=\{rows\}\s+summary=\{s\}/.test(pg) || !/<FeedbackList rows=\{rows\}/.test(read('components/admin/feedback/feedback-dashboard.tsx')) || !/\{rows\.map\(/.test(read('components/admin/feedback/feedback-list.tsx'))) why.push('cards / line / table not from the filtered rows');
    if (!/listFeedback\(filter\.from && filter\.to \? istRange\(filter\.from, filter\.to\) : null, filter\.source\)/.test(pg)) why.push('server read not filtered');
    return why;
  };
  const navSuite = (NAV) => {
    const why = [];
    const flags = { ADAPTIVE: false, LIVE_TESTS: false, SUPPORT: false, PAYMENTS: false };
    // RBAC-FIX R-A: visibleNav takes can(key); the Admin and Staff presets stand in for the old roles
    for (const role of ['admin', 'staff']) {
      const held = new Set(PRESETS[role].permissions);
      const g = NAV.visibleNav((k) => held.has(k), flags).find((x) => x.id === 'students');
      const labels = g ? g.items.map((i) => i.label) : [];
      const i = labels.indexOf('Feedback');
      if (i < 0) why.push(`${role}: no Feedback item`);
      else if (labels[i - 1] !== 'Reports & support' || g.items[i].href !== '/admin/feedback') why.push(`${role}: item not under Reports & support → /admin/feedback`);
    }
    const it = NAV.ADMIN_NAV.flatMap((g) => g.items).find((x) => x.href === '/admin/feedback');
    if (!it || it.permission !== 'feedback.view' || it.icon !== 'feedback') why.push('permission / icon');
    const need = NAV.routePermission('/admin/feedback');
    if (need !== 'feedback.view' || !PRESETS.staff.permissions.includes(need) || !PRESETS.admin.permissions.includes(need)) why.push(`/admin/feedback route key ${need} is not held by Staff + Admin`);
    if (!/requireAdminPage\(\{ permission: "feedback\.view", path: "\/admin\/feedback" \}\)/.test(read(F.admin))) why.push('page guard is not staff + admin (feedback.view)');
    if (!/feedback: MessageSquareHeart,/.test(read('components/admin/admin-sidebar.tsx'))) why.push('sidebar icon');
    return why;
  };
  const FF = loadTs(F.filter);
  await safe('F-13', async () => {
    const why = filterSuite(FF);
    check('F-13 filter parsing: valid; missing → All; bad / one end / reversed / repeated / out-of-window → All + ignored; future days in the window valid; links round-trip', !why.length, why.join('; '));
  });
  await safe('F-14', async () => {
    const why = istSuite(FF);
    check('F-14 IST days: 23:59:59.999 IST in, 00:00 IST next day out; today switches at 00:00 IST', !why.length, why.join('; '));
  });
  await safe('F-15', async () => {
    const why = summarySuite(FF, read(F.admin));
    // ADMIN-UX-13 (owner, 14 Dec 2026): When (All time / Today / Last 7 / Last 30 days / Custom, + the expo day in the Expo
    // view) · Source (All sources / Expo, with counts) · Show (All / With a comment / Rating 1–2); the ref chips became the
    // "Came from" bars. Same meaning: links that keep the other filters + exactly one plain GET form.
    const Bar = loadTs(F.bar).FeedbackFilterBar;
    const NOWMS = Date.parse(`${TODAY}T12:00:00+05:30`);
    const counts = { view: { all: 4, expo: 4 }, show: { all: 4, comment: 2, low: 1 } };
    const bar = renderToStaticMarkup(h(Bar, { filter: FF.parseFeedbackFilter({ from: '2026-12-07', to: '2026-12-07', src: 'booth', view: 'expo' }), nowMs: NOWMS, counts }));
    for (const l of ['All time', 'Today', 'Last 7 days', 'Last 30 days', 'Mon 7 Dec (expo day)', 'Custom', 'All sources', 'Expo · AI NEXUS 2026', 'All', 'With a comment', 'Rating 1–2']) if (!bar.includes(`>${l}<`)) why.push(`chip ${l}`);
    if (!/href="\/admin\/feedback\?from=2026-12-07&amp;to=2026-12-07&amp;src=booth&amp;view=expo" aria-current="true"/.test(bar)) why.push('expo chip active with the source kept');
    if (!/href="\/admin\/feedback\?from=2026-12-05&amp;to=2026-12-05&amp;src=booth&amp;view=expo"[^>]*>Today</.test(bar)) why.push('today chip');
    const allView = renderToStaticMarkup(h(Bar, { filter: FF.parseFeedbackFilter({}), nowMs: NOWMS, counts }));
    if (allView.includes('expo day')) why.push('the expo-day chip outside the Expo view');
    const barSrc = read(F.bar);
    if (/"use server"|"use client"|fetch\(|\.(insert|update|delete|upsert|rpc)\(/.test(barSrc)) why.push('filter bar does more than link / GET');
    check('F-15 cards + table from the same filtered rows; "Showing 05 Dec – 07 Dec · 4 responses"; filter bar = links + one GET form', !why.length, why.join('; '));
  });
  await safe('F-16', async () => {
    const why = navSuite(loadTs(F.nav));
    check('F-16 nav: "Feedback" under "Reports & support", admin + staff (= the page guard), not admin-only', !why.length, why.join('; '));
  });

  // ---------------------------------------------------------------- negative controls
  const src = read(F.core);
  const mutate = (from, to) => {
    if (!src.includes(from)) throw new Error(`mutation anchor missing: ${from.slice(0, 50)}`);
    return loadTs(F.core, src.replace(from, to));
  };
  const mustFail = (name, why) => check(`${name} (negative control fails as it must)`, why.length > 0);
  await safe('N', async () => {
    mustFail('N-1 honeypot ignored', await rulesSuite(mutate('if (pot !== undefined && pot !== null && pot !== "") return', 'if (false) return')));
    mustFail('N-2 no minimum time', await rulesSuite(mutate('age === null || age < MIN_FILL_MS', 'false')));
    mustFail('N-3 no service-role check', await anonSuite(mutate('if (!hasRealServiceRole(deps.env)) {', 'if (false) {')));
    mustFail('N-4 device limit 4', await rateSuite(mutate('deviceTenMin: 3,', 'deviceTenMin: 4,')));
    mustFail('N-5 client user_id trusted', await clientSuite(mutate('const user_id = await deps.userId().catch(() => null);', 'const user_id = (typeof input.user_id === "string" ? input.user_id : null) ?? (await deps.userId());')));
    const fsrc = read(F.filter);
    const mut = (from, to) => {
      if (!fsrc.includes(from)) throw new Error(`mutation anchor missing: ${from}`);
      return loadTs(F.filter, fsrc.replace(from, to));
    };
    mustFail('N-6 IST offset dropped', istSuite(mut('const IST_MS = 330 * 60 * 1000;', 'const IST_MS = 0;')));
    mustFail('N-7 reversed range accepted', filterSuite(mut('if (f && t && f <= t) {', 'if (f && t) {')));
    mustFail('N-8 cards from unfiltered rows', summarySuite(FF, read(F.admin).replace('applyFeedbackFilter(read, filter)', 'read')));
    const navSrc = read(F.nav);
    const navAnchor = '{ label: "Feedback", href: "/admin/feedback", icon: "feedback", permission: "feedback.view" }';
    if (!navSrc.includes(navAnchor)) throw new Error('nav anchor missing');
    // RBAC-FIX R-A: "admin-only" = a key the Staff preset lacks
    mustFail('N-9 nav item admin-only', navSuite(loadTs(F.nav, navSrc.replace(navAnchor, navAnchor.replace('"feedback.view"', '"students.view_basic"')))));
    mustFail('N-10 end of day inclusive', istSuite(mut('return t >= lo && t < hi &&', 'return t >= lo && t <= hi &&')));
  });

  console.log(`\nFEEDBACK-1: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
