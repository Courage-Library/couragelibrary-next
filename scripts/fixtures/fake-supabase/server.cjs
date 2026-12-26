/**
 * FAKE SUPABASE — a TEST TOOL for fixture / screenshot runs only (DESIGN-V2-1 P1, owner 19 Dec 2026). NOT app code.
 *
 * Owner limits (gate FAKE-SUPABASE-FENCE checks them):
 *   - lives under scripts/ only; nothing in app/, components/, lib/, services/, config/, middleware or the build config
 *     references it, and the production build output contains no trace of it
 *   - binds 127.0.0.1 only; starts only from a fixture / screenshot run (start() requires { fixtureRun: true })
 *   - a THROWAWAY signing key generated in memory for each run (never written, never a real key); fake fixture data only
 *     (example.test addresses, made-up names) — never a real key, URL or real user data
 *
 * What it answers (enough for the student pages to server-render a signed-in student):
 *   GET  /auth/v1/user                     the fixture user, for the run's own access token (HS256, in-memory secret)
 *   POST /auth/v1/token                    a fresh session (refresh, password, id_token) for the same user
 *   GET /auth/v1/settings · POST /auth/v1/verify · PUT /auth/v1/user · POST /auth/v1/signup · POST /auth/v1/recover
 *                                          AUTH-FRAME-1: sign-up (no session: e-mail confirmation on), the 6-digit code
 *                                          (a session), the new password (never kept), the reset e-mail (nothing sent)
 *   GET|HEAD /rest/v1/<table>              rows from the fixture tables, with the common PostgREST filters; a fixture
 *                                          errors[table](params) may answer a PostgREST error instead (to match a read
 *                                          that fails in production, so a screenshot never shows a card students never see)
 *   POST /rest/v1/rpc/<fn>                 the fixture value of an rpc (a value or a function of the arguments)
 *   writes (POST / PATCH / DELETE on a table) are accepted and IGNORED (screenshots never write)
 *   anything else → 404; every unknown table / rpc / path is recorded in unknown() for the runner's report
 *
 * Use (in-process, from the screenshot runner):
 *   const fake = await require('./server.cjs').start({ fixtureRun: true, port, data });
 *   fake.url · fake.anonKey · fake.cookies() → [{ name, value }] · fake.unknown() · fake.writes() · await fake.close()
 */
'use strict';
const http = require('http');
const crypto = require('crypto');

const MARKER = 'cl-fake-supabase-fixture-only';
const LOOPBACK = '127.0.0.1';

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function signJwt(payload, secret) {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}
function verifyJwt(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const want = b64url(crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest());
  if (want.length !== parts[2].length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(parts[2]))) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return p.exp && p.exp * 1000 > Date.now() ? p : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- PostgREST-like filtering (the common operators)
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or', 'and']);
function parseList(v) {
  const m = /^\((.*)\)$/.exec(v);
  return (m ? m[1] : v).split(',').map((x) => x.trim().replace(/^"(.*)"$/, '$1'));
}
function matches(row, col, expr) {
  if (col.includes('.')) return true; // a filter on an embedded resource: not modelled (fixture rows are pre-joined)
  let neg = false;
  let e = expr;
  if (e.startsWith('not.')) {
    neg = true;
    e = e.slice(4);
  }
  const dot = e.indexOf('.');
  const op = dot < 0 ? e : e.slice(0, dot);
  const val = dot < 0 ? '' : e.slice(dot + 1);
  const cell = row[col];
  const s = cell === null || cell === undefined ? null : typeof cell === 'object' ? JSON.stringify(cell) : String(cell);
  let ok;
  switch (op) {
    case 'eq': ok = s === val; break;
    case 'neq': ok = s !== val; break;
    case 'gt': ok = s !== null && (isNaN(+val) ? s > val : +s > +val); break;
    case 'gte': ok = s !== null && (isNaN(+val) ? s >= val : +s >= +val); break;
    case 'lt': ok = s !== null && (isNaN(+val) ? s < val : +s < +val); break;
    case 'lte': ok = s !== null && (isNaN(+val) ? s <= val : +s <= +val); break;
    case 'in': ok = s !== null && parseList(val).includes(s); break;
    case 'is': ok = val === 'null' ? s === null : val === 'true' ? cell === true : val === 'false' ? cell === false : true; break;
    case 'like':
    case 'ilike': {
      const rx = new RegExp(`^${val.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/%/g, '.*')}$`, op === 'ilike' ? 'i' : '');
      ok = s !== null && rx.test(s);
      break;
    }
    default: ok = true; // cs / cd / fts / ov …: not modelled — the fixture decides by its rows
  }
  return neg ? !ok : ok;
}
function queryRows(rows, params, rangeHeader) {
  let out = rows.slice();
  for (const [k, v] of params) if (!RESERVED.has(k)) out = out.filter((r) => matches(r, k, v));
  const order = params.get('order');
  if (order) {
    for (const part of order.split(',').reverse()) {
      const [col, dir] = part.split('.');
      out.sort((a, b) => {
        const x = a[col];
        const y = b[col];
        if (x === y) return 0;
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return (x < y ? -1 : 1) * (dir === 'desc' ? -1 : 1);
      });
    }
  }
  const total = out.length;
  let from = Number(params.get('offset') || 0);
  let to = params.get('limit') ? from + Number(params.get('limit')) - 1 : total - 1;
  const rm = /^(\d+)-(\d+)$/.exec(rangeHeader || '');
  if (rm) {
    from = Number(rm[1]);
    to = Number(rm[2]);
  }
  return { rows: out.slice(from, to + 1), total, from };
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const s = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(s ? JSON.parse(s) : {});
      } catch {
        resolve({});
      }
    });
  });
}

/**
 * @param {{ fixtureRun: true, port?: number, data: { user: object, tables?: Record<string, object[]>, rpc?: Record<string, unknown>, errors?: Record<string, (params: URLSearchParams) => ({ code?: string, message?: string } | null)> } }} opts
 */
async function start(opts) {
  if (!opts || opts.fixtureRun !== true) throw new Error('fake-supabase: refused — starts only from a fixture / screenshot run ({ fixtureRun: true })');
  const data = opts.data;
  if (!data || !data.user || !data.user.id) throw new Error('fake-supabase: fixture data needs a user');
  const secret = crypto.randomBytes(32); // throwaway, in memory, this run only
  const port = Number(opts.port || 54399);
  const url = `http://${LOOPBACK}:${port}`;
  const anonKey = signJwt({ role: 'anon', iss: MARKER, exp: Math.floor(Date.now() / 1000) + 86400 }, secret);
  const unknown = new Map();
  const note = (k) => unknown.set(k, (unknown.get(k) || 0) + 1);
  const writes = [];

  function session() {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + 30 * 86400;
    const access = signJwt({ sub: data.user.id, role: 'authenticated', aud: 'authenticated', email: data.user.email, iss: MARKER, iat: now, exp, session_id: crypto.randomUUID() }, secret);
    return { access_token: access, token_type: 'bearer', expires_in: exp - now, expires_at: exp, refresh_token: b64url(crypto.randomBytes(18)), user: data.user };
  }

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'x-fixture-server': MARKER, ...headers });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, url);
    const p = u.pathname;
    const bearer = (/^Bearer (.+)$/i.exec(req.headers.authorization || '') || [])[1];
    try {
      if (p === '/auth/v1/user' && req.method === 'GET') {
        const claims = verifyJwt(bearer, secret);
        if (!claims || claims.sub !== data.user.id) return send(res, 401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' });
        return send(res, 200, data.user);
      }
      if (p === '/auth/v1/token' && req.method === 'POST') return send(res, 200, session());
      if (p === '/auth/v1/logout') return send(res, 204);
      // AUTH-FRAME-1 (auth flows in a fixture run; any address / password / 6-digit code is accepted — fake data only)
      if (p === '/auth/v1/settings' && req.method === 'GET') return send(res, 200, { disable_signup: false, mailer_autoconfirm: false, external: { email: true, google: true } });
      if (p === '/auth/v1/verify' && req.method === 'POST') return send(res, 200, session());
      if (p === '/auth/v1/user' && req.method === 'PUT') {
        await readBody(req); // the new password is never kept
        const claims = verifyJwt(bearer, secret);
        if (!claims || claims.sub !== data.user.id) return send(res, 401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' });
        return send(res, 200, data.user);
      }
      // e-mail confirmation on (production's configuration): a user, no session; the address is never kept
      if (p === '/auth/v1/signup' && req.method === 'POST') {
        await readBody(req);
        return send(res, 200, { ...data.user, identities: [{ id: data.user.id, provider: 'email' }], confirmed_at: null, email_confirmed_at: null });
      }
      if (p === '/auth/v1/recover' && req.method === 'POST') {
        await readBody(req);
        return send(res, 200, {});
      }
      const rpc = /^\/rest\/v1\/rpc\/([\w]+)$/.exec(p);
      if (rpc) {
        const fn = rpc[1];
        const args = req.method === 'GET' ? Object.fromEntries(u.searchParams) : await readBody(req);
        if (!data.rpc || !(fn in data.rpc)) {
          note(`rpc ${fn}`);
          return send(res, 200, null);
        }
        const v = typeof data.rpc[fn] === 'function' ? data.rpc[fn](args, data) : data.rpc[fn];
        return send(res, 200, v === undefined ? null : v);
      }
      const tbl = /^\/rest\/v1\/([\w]+)$/.exec(p);
      if (tbl) {
        const name = tbl[1];
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          await readBody(req);
          writes.push(`${req.method} ${name}`);
          return send(res, req.method === 'POST' ? 201 : 204, req.method === 'POST' ? [] : undefined);
        }
        const errFn = (data.errors || {})[name];
        const err = typeof errFn === 'function' ? errFn(u.searchParams) : null;
        if (err) return send(res, 400, { code: err.code || '42703', details: null, hint: null, message: err.message || 'column does not exist' });
        const rows = (data.tables || {})[name];
        if (!rows) note(`table ${name}`);
        const { rows: out, total, from } = queryRows(rows || [], u.searchParams, req.headers.range);
        const counted = /count=(exact|planned|estimated)/.test(req.headers.prefer || '');
        const headers = { 'content-range': `${out.length ? `${from}-${from + out.length - 1}` : '*'}/${counted ? total : '*'}` };
        if (/application\/vnd\.pgrst\.object\+json/.test(req.headers.accept || '')) {
          if (out.length === 0) return send(res, 406, { code: 'PGRST116', details: 'The result contains 0 rows', hint: null, message: 'JSON object requested, multiple (or no) rows returned' }, headers);
          return send(res, 200, out[0], headers);
        }
        if (req.method === 'HEAD') return send(res, 200, undefined, headers);
        return send(res, 200, out, headers);
      }
      note(`${req.method} ${p}`);
      return send(res, 404, { message: 'not modelled by the fixture server', path: p });
    } catch (e) {
      return send(res, 500, { message: String((e && e.message) || e) });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, LOOPBACK, resolve);
  });

  return {
    url,
    anonKey,
    /** the @supabase/ssr session cookie(s) for a client created with this url (storage key sb-<first host label>-auth-token;
     *  @supabase/ssr 0.5 splits a value over 3180 characters into name.0, name.1, …) */
    cookies() {
      const name = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
      const value = `base64-${b64url(JSON.stringify(session()))}`;
      if (value.length <= 3180) return [{ name, value }];
      const out = [];
      for (let i = 0; i * 3180 < value.length; i++) out.push({ name: `${name}.${i}`, value: value.slice(i * 3180, (i + 1) * 3180) });
      return out;
    },
    unknown: () => [...unknown.entries()].map(([k, n]) => `${k} ×${n}`),
    writes: () => writes.slice(),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

module.exports = { start, MARKER, _test: { signJwt, verifyJwt, queryRows, matches } };
