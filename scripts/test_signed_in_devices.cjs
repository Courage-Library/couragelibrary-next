/**
 * SIGNED-IN-DEVICES (owner answers 26 Dec 2026, docs/ops/SIGNED_IN_DEVICES_STEP0.md; migration 189) — offline gate.
 * No network, no database: the TypeScript helpers run transpiled, the server actions against a mocked Supabase.
 *   V-1 parseSessions: only labels leave the server (rows carry exactly id / label / signedIn / lastActive / current; no
 *       browser string anywhere in the view, hostile ones included); malformed answers → null; malformed ids dropped;
 *       This device first; total never below the rows
 *   V-2 the time texts: "Active now" (this device) / today / yesterday / N days ago / over a month ago by India calendar
 *       day; "Signed in 12 Dec" (+ year when not this year)
 *   V-3 fixed codes → fixed texts: the owner's two texts word for word ("device-signed-out" notice; the Settings text);
 *       any unknown answer → FAILED
 *   V-4 the device notice: an auth cookie was sent AND the session is "none" → "device-signed-out"; no cookie, a signed-in
 *       user or a transient error ("error") → nothing; the PKCE code-verifier cookie is not an auth cookie
 *   V-5 the actions (mocked Supabase): a malformed id never reaches the database; one device = fn_sign_out_session on the
 *       session client; "Sign out all other devices" asks fn_my_sessions first and a team member below AAL2 never reaches
 *       signOut (owner decision 5); then signOut({ scope: "others" }); nothing about a session is logged
 *   V-6 static pins: nav Sign out = scope local (owner decision 3), Sign out of all devices = global, in the card behind a
 *       confirm; the middleware reads the cookie BEFORE the session check and adds ?m= on both sign-in redirects; the raw
 *       browser string never in a client component or a log; the window data has devices; the fixture uses made-up rows
 *   V-7 migration 189 + rollback (static): both functions SECURITY DEFINER, search_path "", PUBLIC / anon / service_role
 *       revoked, authenticated only; no ip / tag / factor / refresh-token column; the exact own-row DELETE; rollback drops
 *       both with its chain line; allow-list entries class A, authenticated (189 applied 26 Dec 2026: pending marker removed)
 *   V-8 negative controls: each broken copy is caught
 * Run: node scripts/test_signed_in_devices.cjs
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const F = {
  lib: 'lib/settings/devices.ts',
  server: 'lib/settings/devices-server.ts',
  notice: 'lib/auth/device-signed-out.ts',
  messages: 'lib/auth/messages.ts',
  actions: 'app/(site)/settings/devices-actions.ts',
  auth: 'app/(site)/auth/actions.ts',
  card: 'components/settings/devices-card.tsx',
  pane: 'components/settings/panes/account-pane.tsx',
  mw: 'lib/supabase/middleware.ts',
  page: 'lib/settings/page.ts',
  data: 'lib/settings/window-data.ts',
  fixture: 'app/(onboarding-fixture)/dev/settings-fixture/page.fixture.tsx',
  copy: 'content/settings.ts',
  mig: 'supabase/migrations/20261226000189_signed_in_devices.sql',
  rb: 'docs/database/rollback/189_rollback.sql',
  allow: 'scripts/secdef/allowlist.json',
};
const OWNER_DEVICE_TEXT = 'You were signed out on this device. Sign in again to continue.';
const OWNER_SETTINGS_TEXT = 'That device will be signed out the next time it opens Courage Library (within about an hour).';

const assert = (c, m) => {
  if (!c) throw new Error(m);
};

// ---------- harness: transpiled TS, "@/..." paths, stubbed next / Supabase modules, per-file mutations ----------
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return originalResolve.call(this, request.startsWith('@/') ? path.resolve(ROOT, request.slice(2)) : request, ...rest);
};
const mutations = new Map();
require.extensions['.ts'] = (module, filename) => {
  const rel = path.relative(ROOT, filename).replace(/\\/g, '/');
  let src = fs.readFileSync(filename, 'utf8').replace(/\r\n/g, '\n');
  if (mutations.has(rel)) {
    const broken = mutations.get(rel)(src);
    if (broken === src) throw new Error(`SETUP: the mutation of ${rel} changed nothing`);
    src = broken;
  }
  module._compile(ts.transpileModule(src, { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
};
const st = {};
const STUBS = {
  'server-only': () => ({}),
  'next/cache': () => ({ revalidatePath: (p, k) => st.calls.push(['revalidate', p, k]) }),
  '@/lib/supabase/server': () => ({ createServerSupabaseClient: async () => st.client }),
  '@/lib/auth/session-state': () => ({ getSessionState: async () => st.session }),
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (STUBS[request]) return STUBS[request]();
  return originalLoad.call(this, request, ...rest);
};
const fresh = () => {
  for (const k of Object.keys(require.cache)) if (k.startsWith(ROOT) && !k.includes('node_modules')) delete require.cache[k];
};
const load = (rel) => {
  fresh();
  return require(path.join(ROOT, rel));
};
function resetState({ list, out, others } = {}) {
  st.calls = [];
  st.logs = st.logs || []; // kept across the runs of one check: the leak check reads them all
  st.session = { state: 'user', user: { id: 'u-1' } };
  st.client = {
    rpc: async (fn, args) => {
      st.calls.push(['rpc', fn, args || null]);
      if (fn === 'fn_my_sessions') return list || { data: { success: true, total: 2, can_end_others: true, sessions: [] }, error: null };
      if (fn === 'fn_sign_out_session') return out || { data: { success: true, code: 'SIGNED_OUT' }, error: null };
      return { data: null, error: { code: 'XX' } };
    },
    auth: { signOut: async (a) => (st.calls.push(['signOut', a]), others || { error: null }) },
  };
}
const quiet = async (fn) => {
  const keep = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  console.log = console.error = console.warn = console.info = (...a) => st.logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  try {
    return await fn();
  } finally {
    Object.assign(console, keep);
  }
};

// ---------- V-1 … V-4: the pure helpers ----------
const NOW = new Date('2026-12-26T06:30:00Z'); // 12:00 India time
const UA = {
  win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  and: 'Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  hostile: '<script>alert(1)</script> Firefox/1 Windows "; DROP TABLE x; ' + 'A'.repeat(9000),
};
const ID = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LABELS = /^(?:(?:Edge|Opera|Samsung Internet|Firefox|Chrome|Safari)(?: on (?:Android|iPhone|Windows|Mac|Linux))?|Android|iPhone|Windows|Mac|Linux|This browser)$/;
function helperProblems() {
  const p = [];
  const L = load(F.lib);
  const raw = {
    success: true, total: 4, can_end_others: true,
    sessions: [
      { id: ID(2), signed_in_at: '2026-12-20T05:00:00Z', last_active_at: '2026-12-25T10:00:00Z', user_agent: UA.and, is_current: false },
      { id: ID(1).toUpperCase(), signed_in_at: '2026-12-01T05:00:00Z', last_active_at: '2026-12-26T06:00:00Z', user_agent: UA.win, is_current: true },
      { id: ID(3), signed_in_at: '2025-11-01T05:00:00Z', last_active_at: '2026-10-01T10:00:00Z', user_agent: UA.hostile, is_current: false },
      { id: 'not-a-uuid', signed_in_at: '2026-12-20T05:00:00Z', last_active_at: '2026-12-25T10:00:00Z', user_agent: UA.win, is_current: false },
      { id: ID(4), signed_in_at: 7, last_active_at: '2026-12-25T10:00:00Z', user_agent: UA.win },
      null,
    ],
  };
  const v = L.parseSessions(raw, NOW);
  // V-1
  if (!v || v.rows.length !== 3) p.push(`V-1 rows ${v && v.rows.length} (want 3: bad id / bad date / null dropped)`);
  else {
    if (!v.rows.every((r) => JSON.stringify(Object.keys(r).sort()) === '["current","id","label","lastActive","signedIn"]')) p.push('V-1 a row carries more than id / label / signedIn / lastActive / current');
    const text = JSON.stringify(v);
    if (/Mozilla|AppleWebKit|<script|DROP TABLE|AAAAAAAA|SM-A146B/.test(text)) p.push('V-1 the browser string (or part of it) is in the view');
    if (!v.rows.every((r) => LABELS.test(r.label))) p.push(`V-1 a label outside the allow-list: ${v.rows.map((r) => r.label).join(' | ').slice(0, 120)}`);
    if (v.rows[0].id !== ID(1) || !v.rows[0].current || v.rows[0].label !== 'Chrome on Windows') p.push('V-1 This device not first / id not lower-cased / label');
    if (v.rows[1].label !== 'Chrome on Android') p.push(`V-1 phone label ${v.rows[1].label}`);
    if (v.total !== 4 || v.canEndOthers !== true) p.push(`V-1 total / canEndOthers ${v.total} / ${v.canEndOthers}`);
  }
  const low = L.parseSessions({ ...raw, total: 1 }, NOW);
  if (!low || low.total !== 3) p.push('V-1 total below the rows not raised to the rows');
  for (const [name, bad] of [['null', null], ['array', []], ['success false', { ...raw, success: false }], ['sessions missing', { success: true, can_end_others: true }], ['can_end_others missing', { success: true, sessions: [] }], ['can_end_others a string', { ...raw, can_end_others: 'true' }]])
    if (L.parseSessions(bad, NOW) !== null) p.push(`V-1 malformed answer (${name}) not null`);
  if (L.isSessionId('x') || L.isSessionId(null) || !L.isSessionId(ID(9)) || L.isSessionId(`${ID(9)} `)) p.push('V-1 isSessionId');
  // V-2
  const la = (iso, cur = false) => L.lastActiveLabel(iso, NOW, cur);
  const want2 = [
    [la('2026-12-20T00:00:00Z', true), 'Active now'],
    [la('2026-12-25T19:00:00Z'), 'Active today'], // 00:30 India time on the 26th
    [la('2026-12-25T18:00:00Z'), 'Active yesterday'], // 23:30 India time on the 25th
    [la('2026-12-23T06:00:00Z'), 'Active 3 days ago'],
    [la('2026-11-27T06:00:00Z'), 'Active 29 days ago'],
    [la('2026-11-26T06:00:00Z'), 'Active over a month ago'],
    [la('garbage'), 'Active earlier'],
    [L.signedInLabel('2026-12-12T05:00:00Z', NOW), 'Signed in 12 Dec'],
    [L.signedInLabel('2025-12-12T05:00:00Z', NOW), 'Signed in 12 Dec 2025'],
    [L.signedInLabel('2026-12-11T19:00:00Z', NOW), 'Signed in 12 Dec'], // 00:30 India time
    [L.signedInLabel('nope', NOW), 'Signed in earlier'],
  ];
  for (const [got, want] of want2) if (got !== want) p.push(`V-2 "${got}" (want "${want}")`);
  // V-3
  if (L.DEVICE_TEXTS.SIGNED_OUT !== OWNER_SETTINGS_TEXT) p.push('V-3 the Settings text is not the owner\'s');
  if (Object.values(L.DEVICE_TEXTS).some((t) => /[<>{}]|undefined|null/.test(t))) p.push('V-3 a text with markup / undefined');
  const sc = (d, e = null) => L.signOutCode(d, e);
  const want3 = [[sc({ code: 'SIGNED_OUT' }), 'SIGNED_OUT'], [sc({ code: 'NOT_FOUND' }), 'NOT_FOUND'], [sc({ code: 'CURRENT_SESSION' }), 'CURRENT_SESSION'], [sc({ code: 'AAL2_REQUIRED' }), 'AAL2_REQUIRED'], [sc({ code: 'NOT_SIGNED_IN' }), 'NOT_SIGNED_IN'], [sc({ code: 'SESSION_UNKNOWN' }), 'FAILED'], [sc({ code: 'X' }), 'FAILED'], [sc(null), 'FAILED'], [sc({ code: 'SIGNED_OUT' }, { code: '42501' }), 'FAILED']];
  for (const [got, want] of want3) if (got !== want) p.push(`V-3 signOutCode ${got} (want ${want})`);
  const M = load(F.messages);
  const n = M.AUTH_NOTICES && M.AUTH_NOTICES['device-signed-out'];
  if (!n || n.text !== OWNER_DEVICE_TEXT || n.tone !== 'info') p.push('V-3 the device notice is not the owner\'s text (tone info)');
  // V-4
  const D = load(F.notice);
  for (const [name, yes] of [['sb-abcdefghijklmnop-auth-token', true], ['sb-abcdefghijklmnop-auth-token.0', true], ['sb-abcdefghijklmnop-auth-token.12', true], ['sb-abcdefghijklmnop-auth-token-code-verifier', false], ['auth-token', false], ['xsb-a-auth-token', false], ['sb--auth-token', false]])
    if (D.hadAuthCookie([name]) !== yes) p.push(`V-4 cookie ${name} → ${!yes}`);
  const cases = [[true, { state: 'none' }, 'device-signed-out'], [false, { state: 'none' }, null], [true, { state: 'error' }, null], [true, { state: 'user', user: {} }, null], [false, { state: 'error' }, null]];
  for (const [had, s, want] of cases) if (D.deviceSignedOutNotice(had, s) !== want) p.push(`V-4 notice(${had}, ${s.state}) ≠ ${want}`);
  return p;
}

// ---------- V-5: the actions against a mocked Supabase ----------
async function actionProblems() {
  const p = [];
  st.logs = [];
  const A = load(F.actions);
  // one device
  resetState();
  for (const bad of [null, 'x', `${ID(1)}' or 1=1`, 7, { id: ID(1) }]) {
    const r = await quiet(() => A.signOutDeviceAction({ id: bad }));
    if (r.code !== 'NOT_FOUND') p.push(`V-5 malformed id → ${r.code}`);
  }
  if (st.calls.length) p.push(`V-5 a malformed id reached ${st.calls.map((c) => c[0]).join(',')}`);
  resetState();
  let r = await quiet(() => A.signOutDeviceAction({ id: ID(2) }));
  if (r.code !== 'SIGNED_OUT' || JSON.stringify(st.calls[0]) !== JSON.stringify(['rpc', 'fn_sign_out_session', { p_session_id: ID(2) }]) || !st.calls.some((c) => c[0] === 'revalidate')) p.push(`V-5 one device: ${r.code} ${JSON.stringify(st.calls)}`);
  if (st.calls.some((c) => c[0] === 'signOut')) p.push('V-5 one device also signed something out through auth');
  resetState({ out: { data: { success: false, code: 'AAL2_REQUIRED' }, error: null } });
  r = await quiet(() => A.signOutDeviceAction({ id: ID(2) }));
  if (r.code !== 'AAL2_REQUIRED') p.push(`V-5 database AAL2_REQUIRED → ${r.code}`);
  resetState({ out: { data: null, error: { code: '42501', message: `secret ${ID(2)} Mozilla` } } });
  r = await quiet(() => A.signOutDeviceAction({ id: ID(2) }));
  if (r.code !== 'FAILED' || st.calls.some((c) => c[0] === 'revalidate')) p.push(`V-5 database error → ${r.code}`);
  resetState();
  st.session = { state: 'none' };
  r = await quiet(() => A.signOutDeviceAction({ id: ID(2) }));
  if (r.code !== 'NOT_SIGNED_IN' || st.calls.length) p.push(`V-5 not signed in → ${r.code} with ${st.calls.length} call(s)`);
  // every other device
  const teamAal1 = { data: { success: true, total: 3, can_end_others: false, sessions: [] }, error: null };
  resetState({ list: teamAal1 });
  r = await quiet(() => A.signOutOtherDevicesAction());
  if (r.code !== 'AAL2_REQUIRED' || st.calls.some((c) => c[0] === 'signOut')) p.push(`V-5 team member below AAL2 → ${r.code}; signOut called: ${st.calls.some((c) => c[0] === 'signOut')}`);
  resetState({ list: { data: null, error: { code: 'PGRST202' } } });
  r = await quiet(() => A.signOutOtherDevicesAction());
  if (r.code !== 'FAILED' || st.calls.some((c) => c[0] === 'signOut')) p.push(`V-5 list unavailable → ${r.code} (must fail closed, no signOut)`);
  resetState();
  r = await quiet(() => A.signOutOtherDevicesAction());
  const so = st.calls.filter((c) => c[0] === 'signOut');
  if (r.code !== 'OTHERS_SIGNED_OUT' || st.calls[0][1] !== 'fn_my_sessions' || so.length !== 1 || JSON.stringify(so[0][1]) !== '{"scope":"others"}') p.push(`V-5 others: ${r.code} ${JSON.stringify(st.calls)}`);
  resetState({ others: { error: { status: 500, message: 'x' } } });
  r = await quiet(() => A.signOutOtherDevicesAction());
  if (r.code !== 'FAILED') p.push(`V-5 others sign-out error → ${r.code}`);
  resetState();
  st.session = { state: 'error' };
  r = await quiet(() => A.signOutOtherDevicesAction());
  if (r.code !== 'FAILED' || st.calls.length) p.push(`V-5 transient session → ${r.code}`);
  // nothing about a session is logged (all runs above went through quiet())
  const leak = st.logs.find((l) => /a0000000-|Mozilla|secret/.test(l));
  if (leak) p.push(`V-5 logged: ${leak.slice(0, 80)}`);
  // the loader: the database error code only
  const S = load(F.server);
  st.logs = [];
  const v = await quiet(() => S.loadOwnDevices({ rpc: async () => ({ data: null, error: { code: '42883', message: `boom ${ID(5)} Mozilla` } }) }));
  if (v !== null || st.logs.some((l) => /a0000000-|Mozilla|boom/.test(l))) p.push('V-5 the loader returned rows on error or logged the message');
  const ok = await quiet(() => S.loadOwnDevices({ rpc: async (fn) => ({ data: fn === 'fn_my_sessions' ? { success: true, total: 1, can_end_others: true, sessions: [{ id: ID(1), signed_in_at: '2026-12-01T00:00:00Z', last_active_at: '2026-12-26T00:00:00Z', user_agent: UA.win, is_current: true }] } : null, error: null }) }));
  if (!ok || ok.rows.length !== 1 || JSON.stringify(ok).includes('Mozilla')) p.push('V-5 the loader view');
  return p;
}

// ---------- V-6 / V-7: static pins ----------
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const fnBody = (src, name) => {
  const i = src.indexOf(`export async function ${name}(`);
  if (i < 0) return '';
  const j = src.indexOf('\nexport ', i + 10);
  return src.slice(i, j < 0 ? undefined : j);
};
function staticProblems(S) {
  const p = [];
  // V-6 sign-outs
  const auth = noComments(S.auth);
  const lo = fnBody(auth, 'logoutAction');
  const ev = fnBody(auth, 'signOutEverywhereAction');
  if ((lo.match(/\.signOut\(/g) || []).length !== 1 || !/\.signOut\(\{ scope: "local" \}\)/.test(lo)) p.push('V-6 nav Sign out (logoutAction) is not scope local');
  if ((ev.match(/\.signOut\(/g) || []).length !== 1 || !/\.signOut\(\{ scope: "global" \}\)/.test(ev) || !/redirect\("\/auth\/login\?m=signed-out"\)/.test(ev)) p.push('V-6 signOutEverywhereAction is not the global sign-out');
  if (!(auth.indexOf('export async function logoutAction(') < auth.indexOf('export async function signOutEverywhereAction('))) p.push('V-6 signOutEverywhereAction must follow logoutAction');
  if (!/\.signOut\(\{ scope: "global" \}\)/.test(fnBody(auth, 'updatePasswordAction'))) p.push('V-6 a password change no longer signs out everywhere');
  const card = noComments(S.card);
  const all = (card.match(/<Popup name="sign-out-all"[\s\S]*?<\/Popup>/) || [''])[0];
  const oth = (card.match(/<Popup name="sign-out-others"[\s\S]*?<\/Popup>/) || [''])[0];
  if (!/<form action=\{signOutEverywhereAction\}>/.test(all) || /logoutAction/.test(card)) p.push('V-6 Sign out of all devices is not signOutEverywhereAction behind its confirm');
  if (!/onClick=\{signOutOthers\}/.test(oth) || !/await signOutOtherDevicesAction\(\)/.test(card)) p.push('V-6 Sign out all other devices not behind its confirm');
  if (!/row\.current \? \(/.test(card) || /row\.current[\s\S]{0,400}data-device-signout/.test(card.slice(card.indexOf('row.current ? ('), card.indexOf(') : ('))) ) p.push('V-6 a Sign-out button on This device');
  if (!/expanded \? rows : rows\.slice\(0, DEVICES_SHOWN\)/.test(card) || !/C\.showMore\(hidden\)/.test(card)) p.push('V-6 not 5 then "Show N more"');
  // V-6 raw browser string
  for (const [rel, src] of [[F.card, S.card], [F.pane, S.pane], [F.data, S.data], [F.actions, S.actions]]) if (/user_agent|userAgent/.test(noComments(src))) p.push(`V-6 ${rel} touches the raw browser string`);
  if (/console\.[a-z]+\([^)]*(data|user_agent|sessions|message)\b/.test(noComments(S.server))) p.push('V-6 the loader logs more than an error code');
  if (/console\.[a-z]+\([^;]*\bid\b/.test(noComments(S.actions))) p.push('V-6 an action logs a session id');
  if (!/^import "server-only";/.test(S.server) || !/supabase\.rpc\("fn_my_sessions"\)/.test(S.server)) p.push('V-6 the loader is not server-only / not the session client rpc');
  if (!/devices: DevicesView \| null;/.test(S.data) || !/loadOwnDevices\(supabase\)/.test(S.page) || !/\n    devices,\n/.test(S.page)) p.push('V-6 the window data has no devices from loadOwnDevices');
  if (!/<DevicesCard devices=\{data\.devices\} thisDevice=\{data\.device\} \/>/.test(S.pane)) p.push('V-6 the account pane does not render the Devices card');
  if (!/devices: fakeDevices\(/.test(S.fixture) || !/fa000000-0000-4000-8000-/.test(S.fixture)) p.push('V-6 the fixture has no made-up devices');
  // V-6 middleware
  const mw = noComments(S.mw);
  const iCookie = mw.indexOf('const sentAuthCookie = hadAuthCookie(request.cookies.getAll().map((c) => c.name));');
  const iSession = mw.indexOf('const session = await getSessionState(supabase);');
  if (iCookie < 0 || iSession < 0 || iCookie > iSession) p.push('V-6 the middleware does not read the auth cookie before the session check');
  if ((mw.match(/if \(endedElsewhere\) (loginUrl|target)\.searchParams\.set\("m", endedElsewhere\);/g) || []).length !== 2) p.push('V-6 ?m=device-signed-out not on both sign-in redirects');
  // V-7 migration
  const mig = S.mig;
  for (const fn of ['fn_my_sessions()', 'fn_sign_out_session(uuid)']) {
    const name = fn.split('(')[0];
    const body = (mig.match(new RegExp(`CREATE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$function\\$;`)) || [''])[0];
    if (!body) { p.push(`V-7 ${name} not found`); continue; }
    if (!/SECURITY DEFINER/.test(body) || !/SET search_path = ''/.test(body)) p.push(`V-7 ${name}: not SECURITY DEFINER with search_path ""`);
    const code = body.replace(/--[^\n]*/g, '');
    if (/\b(ip|tag|factor_id|oauth_client_id|scopes|refresh_token_hmac_key|refresh_token_counter)\b|refresh_tokens/.test(code)) p.push(`V-7 ${name}: reads a column that is never shown`);
    if (!/v_uid\s+uuid := auth\.uid\(\);/.test(code)) p.push(`V-7 ${name}: not auth.uid()`);
    const sig = fn.replace('(', '\\(').replace(')', '\\)');
    if (!new RegExp(`REVOKE ALL ON FUNCTION public\\.${sig} FROM PUBLIC, anon, service_role;`).test(mig) || !new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${sig} TO authenticated;`).test(mig)) p.push(`V-7 ${name}: grants`);
    if (name === 'fn_sign_out_session') {
      if ((code.match(/\bDELETE\b/gi) || []).length !== 1 || !code.includes('DELETE FROM auth.sessions s WHERE s.id = p_session_id AND s.user_id = v_uid;')) p.push('V-7 fn_sign_out_session: not exactly the own-row DELETE');
      if (!/p_session_id = v_sid/.test(code) || !/'CURRENT_SESSION'/.test(code) || !/'AAL2_REQUIRED'/.test(code)) p.push('V-7 fn_sign_out_session: current session / AAL2 refusal missing');
    } else if (/\b(DELETE|UPDATE|INSERT)\b/i.test(code)) p.push('V-7 fn_my_sessions writes');
  }
  if (/\bCOMMIT\b|\bBEGIN;/.test(noComments(mig.replace(/--[^\n]*/g, '')))) p.push('V-7 transaction control in the migration');
  if (!/^-- ROLLBACK-CHAIN: run first: /m.test(S.rb) || !/DROP FUNCTION IF EXISTS public\.fn_sign_out_session\(uuid\);/.test(S.rb) || !/DROP FUNCTION IF EXISTS public\.fn_my_sessions\(\);/.test(S.rb) || /DROP TABLE|auth\./.test(S.rb.replace(/--[^\n]*/g, ''))) p.push('V-7 rollback');
  let a;
  try { a = JSON.parse(S.allow); } catch { a = { functions: {} }; }
  for (const k of ['fn_my_sessions()', 'fn_sign_out_session(p_session_id uuid)']) {
    const e = a.functions[k];
    if (!e || e.class !== 'A' || JSON.stringify(e.client) !== '["authenticated"]' || e.search_path !== '""') p.push(`V-7 allow-list ${k}`);
  }
  return p;
}

// ---------- run ----------
let passed = 0;
let failed = 0;
const results = [];
async function test(name, fn) {
  try {
    const info = await fn();
    passed++;
    results.push(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    results.push(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 700)}`);
  }
}
const SRC = Object.fromEntries(Object.entries(F).map(([k, rel]) => [k, read(rel)]));

(async () => {
  console.log('SIGNED-IN-DEVICES (offline)');
  await test('V-1 … V-4 helpers: labels only, malformed → null, time texts, the owner\'s texts, the device notice', () => {
    const p = helperProblems();
    assert(p.length === 0, p.join(' · '));
    return 'rows, hostile browser strings, buckets, codes, cookie rule';
  });
  await test('V-5 actions (mocked Supabase): no bad id reaches the database; AAL2 before signOut(others); fail closed; nothing logged', async () => {
    const p = await actionProblems();
    assert(p.length === 0, p.join(' · '));
    return 'one device, every other device, loader';
  });
  await test('V-6 / V-7 static: scopes, confirm popups, 5 + Show more, no raw browser string, middleware order, migration + rollback + allow-list', () => {
    const p = staticProblems(SRC);
    assert(p.length === 0, p.join(' · '));
  });
  await test('V-8 negative controls: each broken copy is caught', async () => {
    const missed = [];
    const tsControls = [
      ['the browser string kept in the row', F.lib, (s) => s.replace('      current,\n    });', '      current,\n      ua: x.user_agent,\n    } as DeviceRow);')],
      ['a malformed id kept', F.lib, (s) => s.replace('if (!isSessionId(x.id) || ', 'if (')],
      ['This device not first', F.lib, (s) => s.replace('  rows.sort((a, b) => Number(b.current) - Number(a.current));\n', '')],
      ['a malformed answer accepted', F.lib, (s) => s.replace(' || typeof r.can_end_others !== "boolean"', '')],
      ['yesterday counted as today', F.lib, (s) => s.replace('if (days <= 0) return "Active today";', 'if (days <= 1) return "Active today";')],
      ['the Settings text changed', F.lib, (s) => s.replace('(within about an hour).",\n  OTHERS', '(within an hour).",\n  OTHERS')],
      ['an unknown code passed through', F.lib, (s) => s.replace('code === "NOT_SIGNED_IN" ? code : "FAILED"', 'typeof code === "string" ? (code as DeviceSignOutCode) : "FAILED"')],
      ['the device notice text changed', F.messages, (s) => s.replace(OWNER_DEVICE_TEXT, 'Your session ended.')],
      ['the notice on a transient error', F.notice, (s) => s.replace('session.state === "none"', 'session.state !== "user"')],
      ['the notice without a cookie', F.notice, (s) => s.replace('hadCookie && session.state', 'session.state')],
      ['the code-verifier cookie counted', F.notice, (s) => s.replace('/^sb-[^=;]+-auth-token(?:\\.\\d+)?$/', '/^sb-[^=;]+-auth-token/')],
      ['no id check before the rpc', F.actions, (s) => s.replace('  if (!isSessionId(id)) return { code: "NOT_FOUND" };\n', '')],
      ['others without the AAL2 check', F.actions, (s) => s.replace('  if (!view.canEndOthers) return { code: "AAL2_REQUIRED" };\n', '')],
      ['others failing open', F.actions, (s) => s.replace('    return { code: "FAILED" };\n  }\n  if (!view.canEndOthers)', '  }\n  if (view && !view.canEndOthers)')],
      ['others signs out globally', F.actions, (s) => s.replace('signOut({ scope: "others" })', 'signOut({ scope: "global" })')],
      ['the session id logged', F.actions, (s) => s.replace('const code = signOutCode(data, error);', 'const code = signOutCode(data, error);\n  console.error("x", id);')],
      ['the loader logs the message', F.server, (s) => s.replace('{ code: error.code ?? null }', '{ code: error.code ?? null, message: error.message }')],
    ];
    for (const [name, rel, mut] of tsControls) {
      mutations.clear();
      mutations.set(rel, mut);
      let caught = false;
      try {
        caught = helperProblems().length > 0 || (await actionProblems()).length > 0;
      } catch (e) {
        caught = !/SETUP/.test(String(e && e.message));
        if (!caught) missed.push(`${name} (${String(e.message).slice(0, 60)})`);
      }
      if (!caught && !missed.some((m) => m.startsWith(name))) missed.push(name);
    }
    mutations.clear();
    const brk = (k, a, b) => {
      if (SRC[k].split(a).length < 2) throw new Error(`control anchor: ${k} ${a.slice(0, 50)}`);
      return { ...SRC, [k]: SRC[k].replace(a, b) };
    };
    const staticControls = [
      ['nav Sign out global again', brk('auth', 'await supabase.auth.signOut({ scope: "local" });', 'await supabase.auth.signOut({ scope: "global" });')],
      ['everywhere action local', brk('auth', 'export async function signOutEverywhereAction() {\n  const supabase = await createServerSupabaseClient();\n  await supabase.auth.signOut({ scope: "global" });', 'export async function signOutEverywhereAction() {\n  const supabase = await createServerSupabaseClient();\n  await supabase.auth.signOut({ scope: "local" });')],
      ['all devices without the confirm', brk('card', '<form action={signOutEverywhereAction}>', '<form>')],
      ['a Sign-out button on This device', brk('card', 'tag={C.thisOne} tagTone="ok" data={{ row: "this-device" }} />\n              ) : (', 'tag={C.thisOne} tagTone="ok" data={{ row: "this-device" }} trailing={<button data-device-signout="" />} />\n              ) : (')],
      ['every device shown at once', brk('card', 'expanded ? rows : rows.slice(0, DEVICES_SHOWN)', 'rows')],
      ['the browser string in the card', brk('card', 'const isPhone = ', 'const ua = (r: { user_agent?: string }) => r.user_agent;\nconst isPhone = ')],
      ['the cookie read after the session check', brk('mw', '  const sentAuthCookie = hadAuthCookie(request.cookies.getAll().map((c) => c.name));\n', '')],
      ['?m= missing on the student redirect', brk('mw', '    if (endedElsewhere) target.searchParams.set("m", endedElsewhere);\n', '')],
      ['the delete without the user filter', brk('mig', 'DELETE FROM auth.sessions s WHERE s.id = p_session_id AND s.user_id = v_uid;', 'DELETE FROM auth.sessions s WHERE s.id = p_session_id;')],
      ['the list reads the ip', brk('mig', 'pg_catalog.left(s.user_agent, 512) AS user_agent,', 'pg_catalog.left(s.user_agent, 512) AS user_agent, s.ip,')],
      ['anon keeps EXECUTE', brk('mig', 'REVOKE ALL ON FUNCTION public.fn_sign_out_session(uuid) FROM PUBLIC, anon, service_role;', 'REVOKE ALL ON FUNCTION public.fn_sign_out_session(uuid) FROM PUBLIC, service_role;')],
      ['no search_path', brk('mig', "VOLATILE\nSECURITY DEFINER\nSET search_path = ''\n", 'VOLATILE\nSECURITY DEFINER\n')],
      ['rollback leaves a function', brk('rb', 'DROP FUNCTION IF EXISTS public.fn_my_sessions();', '')],
      ['allow-list grants anon', brk('allow', '"client": [\n    "authenticated"\n   ],\n   "search_path": "\\"\\"",\n   "reason": "client entrypoint (SIGNED-IN-DEVICES', '"client": [\n    "anon", "authenticated"\n   ],\n   "search_path": "\\"\\"",\n   "reason": "client entrypoint (SIGNED-IN-DEVICES')],
    ];
    for (const [name, S] of staticControls) if (staticProblems(S).length === 0) missed.push(name);
    assert(missed.length === 0, `controls not caught: ${missed.join(', ')}`);
    return `${tsControls.length + staticControls.length}/${tsControls.length + staticControls.length} controls caught`;
  });
  console.log(results.join('\n'));
  console.log(`\nSIGNED-IN-DEVICES: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
