/**
 * CI-FIX-1 (decision #74): CAPTCHA-safe sign-in for the permanent QA identities in live tests.
 *
 * Supabase Attack Protection (Turnstile) is ON, so email + password sign-in without a captcha token is rejected.
 * Tests never solve, bypass or fake the captcha. Instead a session is minted server-side:
 *   service-role  auth.admin.generateLink({ type: 'magiclink', email })   → hashed_token   (NO email is sent:
 *                 generateLink only returns the link — "to be sent via a custom email provider", auth-js docs)
 *   anon          auth.verifyOtp({ type: 'email', token_hash })           → session        ('magiclink' as fallback)
 * Browser tests get the session as the app's own auth cookies, written by @supabase/ssr itself (same name, chunking
 * and encoding the server reads).
 *
 * Guards (all BEFORE any network call):
 *   - hard allow-list: only the three permanent QA identities on the reserved .test domain; anything else throws
 *   - ref lock: the project must be couragelibrary-next (scripts/db/gen-types.cjs assertProjectRef), never legacy
 *   - the identity must already exist (generateLink would CREATE a missing user for 'magiclink' — never allowed)
 * Never logs e-mails, tokens, links, cookies or ids; errors carry fixed codes + HTTP status only.
 *
 * API:  qaSession(email) → { access_token, refresh_token, expires_at }      qaUserClient(email) → supabase client
 *       qaAccessToken(email) → string                                       qaCookies(email, baseUrl) → cookies
 *       qaBrowserLogin(context, email, baseUrl)  (Playwright BrowserContext)
 * Probe: node scripts/live/qa-session.cjs --probe   (first live CI gate: proves /verify is not captcha-gated)
 */
// CI-LEAN-1 root cause (F1-a): supabase-js 2.109 resolves a WebSocket constructor whenever ANY client is created and
// throws on Node < 22 ("Node.js 20 detected without native WebSocket support"). CI runs Node 20, so every gate that
// signed in through this helper crashed (Q-01, fixtures, smokes, SEC1C / SEC1D cookies…). Scripts never use Realtime:
// the same inert stand-in as scripts/e2e/_e2e-env.cjs, installed only when no WebSocket exists (never replaces one).
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};

// FLAGS-LIVE-FLAKE-1 (owner, 2026-12-01): qa-flags = the FLAGS-LIVE student (its own profile row; no role)
const QA_IDENTITIES = Object.freeze(['qa-student@courage-library.test', 'qa-staff@courage-library.test', 'qa-admin@courage-library.test', 'qa-flags@courage-library.test']);
const QA_DOMAIN = '@courage-library.test';

class QaSessionError extends Error {
  constructor(code, status) {
    super(`QA_SESSION_${code}${status ? ` (status ${status})` : ''}`);
    this.name = 'QaSessionError';
    this.code = `QA_SESSION_${code}`;
    this.status = status || null;
  }
}

/**
 * CI-LEAN-1 diagnostics: CI shows check IDs only (run-quiet), so when QA_SESSION_DIAG=1 (live CI step) a failed mint
 * prints ONE safe line whose ID is the fixed error code + HTTP status, e.g. "FAIL  QS-VERIFYFAILED-403". Fixed
 * vocabulary only — never an e-mail, token, link or message text.
 */
function diag(err) {
  if (process.env.QA_SESSION_DIAG !== '1' || !(err instanceof QaSessionError)) return;
  const id = `QS-${err.code.replace(/^QA_SESSION_/, '').replace(/_/g, '')}${err.status ? `-${Number(err.status)}` : ''}`;
  console.log(`  FAIL  ${id} (qa-session mint failed)`);
}

/**
 * CI-LEAN-1 session cache (live CI job only: QA_SESSION_CACHE_DIR = a job-scoped runner temp dir). One session per QA
 * identity per job instead of one per gate (~30 mints → 3): fewer magic links, and no gate can overwrite another
 * identity's pending link token. Files are 0600, named by sha256(e-mail), contain only the token pair + expiry, and are
 * never printed. Reused only while > 15 min of validity remain (the app never needs to refresh within a job).
 */
function cachePath(email) {
  const dir = process.env.QA_SESSION_CACHE_DIR;
  if (!dir) return null;
  return require('path').join(dir, `${require('crypto').createHash('sha256').update(email).digest('hex').slice(0, 32)}.json`);
}
function cacheRead(email) {
  const p = cachePath(email);
  if (!p) return null;
  try {
    const s = JSON.parse(require('fs').readFileSync(p, 'utf8'));
    return s && s.access_token && s.refresh_token && Number(s.expires_at) * 1000 - Date.now() > 15 * 60 * 1000 ? s : null;
  } catch {
    return null;
  }
}
function cacheWrite(email, s) {
  const p = cachePath(email);
  if (!p) return;
  try {
    const fs = require('fs');
    fs.mkdirSync(require('path').dirname(p), { recursive: true, mode: 0o700 });
    fs.writeFileSync(p, JSON.stringify(s), { mode: 0o600 });
  } catch {
    /* cache is an optimisation only */
  }
}

/** Pure: the normalised e-mail if it is an allowed QA identity, else throws (no network). */
function assertQaEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e.endsWith(QA_DOMAIN) || !QA_IDENTITIES.includes(e)) throw new QaSessionError('NOT_ALLOWED');
  return e;
}

/** Ref-locked project config (throws before any network call). `deps` is for the offline unit test. */
function projectConfig(deps = {}) {
  const { readEnv } = deps.dbEnv || require('../db/_db-env.cjs');
  const { refFromPublicUrl, assertProjectRef } = deps.genTypes || require('../db/gen-types.cjs');
  const env = deps.env || readEnv();
  assertProjectRef(refFromPublicUrl(env)); // couragelibrary-next only
  const url = env('NEXT_PUBLIC_SUPABASE_URL');
  const anon = env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) throw new QaSessionError('ENV_MISSING');
  return { url, anon, service };
}

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const isCaptcha = (err) => /captcha/i.test(`${(err && err.code) || ''} ${(err && err.message) || ''}`);
const retry = async (fn, tries = 3) => {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (e instanceof QaSessionError && e.code !== 'QA_SESSION_NETWORK') throw e; // only network errors retry
    }
  }
  throw last;
};

/** Mints a session for a QA identity (see header). Returns tokens only — never logged. */
async function qaSession(email, deps = {}) {
  const e = assertQaEmail(email);
  const cfg = projectConfig(deps);
  // R-M L-06: deps.aal1 = an AAL1 session on purpose (never raised, never cached) — proves the MFA redirect for real
  const aal1 = deps.aal1 === true;
  if (!deps.noCache && !aal1) {
    const cached = cacheRead(e);
    if (cached) return cached;
  }
  try {
    let s = await mintWith429Retry(e, cfg, deps);
    // AUTH-HARDEN-1: admin / staff with a configured TOTP secret are raised to AAL2 (ADMIN_MFA_REQUIRED-proof sessions)
    const secret = totpSecretFor(e, deps);
    if (secret && !aal1) s = await elevateToAal2(s, secret, cfg, { ...deps, remint: deps.remint || (() => mintWith429Retry(e, cfg, deps)), who: QA_WHO[e] });
    if (!deps.noCache && !aal1) cacheWrite(e, s);
    return s;
  } catch (err) {
    diag(err);
    throw err;
  }
}

/**
 * AUTH-HARDEN-1 (owner decision 2026-11-14: CI QA admin / staff get MFA too, no exemptions). The TOTP secret of each
 * privileged QA identity lives ONLY in GitHub Actions secrets (environment ci-live) and the local .env.local:
 *   QA_ADMIN_TOTP_SECRET, QA_STAFF_TOTP_SECRET  (base32, the key /admin/mfa shows at enrolment)
 * Never printed, logged, cached or committed; the 6-digit code is generated at runtime (scripts/lib/totp.cjs).
 * No secret configured → the session stays AAL1 (as before enrolment). The student never has one.
 */
const TOTP_ENV = Object.freeze({ 'qa-admin@courage-library.test': 'QA_ADMIN_TOTP_SECRET', 'qa-staff@courage-library.test': 'QA_STAFF_TOTP_SECRET' });
function totpSecretFor(email, deps = {}) {
  const key = TOTP_ENV[email];
  if (!key) return null;
  let env;
  try {
    env = deps.env || require('../db/_db-env.cjs').readEnv();
  } catch {
    return null;
  }
  const v = String(env(key) || '').trim();
  return v || null;
}

/** The `aal` claim of an access token (the payload is not secret to its holder; never printed). */
function aalOf(accessToken) {
  try {
    return JSON.parse(Buffer.from(String(accessToken).split('.')[1], 'base64url').toString('utf8')).aal || null;
  } catch {
    return null;
  }
}

/**
 * MFA-LIST-400 (owner 2026-12-21): a refused TOTP code is retried at most twice (3 attempts), each time in the NEXT 30 s
 * step plus a random 2–12 s, so parallel CI jobs that were refused together do not all retry at the same second. Every
 * refusal prints ONE safe line (QA_SESSION_DIAG=1 only), in the R6-DIAG-1 format run-quiet echoes for a failed gate:
 *   DIAG QS-MFAREFUSED attempt=<n> window=<TOTP steps since the first code> status=<http status|none>
 *        code=<Auth error code|other> err=<error class|other> text=<plain words> skew=<server − local, s|none>
 *   (window, err, text, skew: MFA-LIST-400-FIX, owner 2026-12-24 — the 3 attempts land in 3 different windows)
 * and a mint that recovers on a later attempt prints "  WARN  QS-MFARETRY …" (counted in the gate's warns). The code is
 * Supabase Auth's error code only (a fixed [a-z0-9_] token), never the message, the TOTP code, the secret or a token.
 * MFA-STEP-RETRY (owner 2026-12-23, after 3 sightings of a 400 at these steps): a failed set-session or list-factors step
 * is retried too, both steps again on a fresh client, at most MFA_STEP_ATTEMPTS attempts in all, each after a random
 * 2–12 s (no TOTP step to wait for). Every failed attempt prints ONE safe line (QA_SESSION_DIAG=1 only):
 *   DIAG QS-MFASTEPFAILED step=<setsession|listfactors> attempt=<n> status=<http status|none> code=<Auth code|other>
 *        err=<error class|other> text=<Supabase's error text as Word_Word_…> skew=<s|none>
 *   A GONE session (AuthSessionMissingError / session_not_found) is not retried here: see MFA-LIST-400-FIX below.
 * The text keeps only plain words (letters, ≤ 20 long, an optional trailing . , : ; ! ?), never one with a digit, @, /,
 * a dash or a long run (tokens, codes, e-mails, URLs, secrets), never a word of the TOTP secret; ≤ 40 characters.
 * A recovery prints "  WARN  QS-MFASTEPRETRY …"; after the last attempt the step's fixed error is thrown as before.
 */
const MFA_STEP_ATTEMPTS = 3;
const MFA_ATTEMPTS = 3;
const TOTP_STEP_MS = 30000; // scripts/lib/totp.cjs default step (Supabase TOTP: 30 s)
const mfaJitterMs = (deps) => (typeof deps.mfaJitterMs === 'function' ? deps.mfaJitterMs() : 2000 + Math.floor(Math.random() * 10001));
const safeAuthCode = (c) => (typeof c === 'string' && /^[a-z0-9_]{1,40}$/.test(c) ? c : 'other');
/**
 * MFA-LIST-400-FIX (owner 2026-12-24). Root cause: every successful TOTP verify DELETES the user's sessions below aal2
 * (Supabase Auth verifyTOTPFactor → InvalidateSessionsWithAALLessThan). Parallel live jobs mint the same QA identity, so
 * job B's verify deletes job A's fresh AAL1 session between A's mint and A's verify. supabase-js turns the server's
 * 403 session_not_found into AuthSessionMissingError (status 400, no code) — the "400 code=other" seen as
 * QS-MFASETSESSIONFAILED / QS-MFALISTFAILED / QS-MFACODEREJECTED. Retrying on the same (deleted) session can never
 * recover, so a gone session ends the round at once and the next round mints a FRESH AAL1 session (new magic link) and
 * verifies right after it, at most MFA_SESSION_ROUNDS rounds in all, a random 2–12 s before each new mint. Each gone
 * session prints ONE safe line (QA_SESSION_DIAG=1 only):
 *   DIAG QS-MFASESSIONGONE round=<n> step=<setsession|listfactors|verify> window=<TOTP steps since the first> status=<…>
 *        err=<error class> text=<plain words> skew=<server Date − local clock, whole s|none>
 * a recovery prints "  WARN  QS-MFASESSIONRETRY …"; after the last round QA_SESSION_MFA_SESSION_GONE is thrown.
 * Never a TOTP code, the secret, a token, an e-mail or an id.
 * QS-MFASESSIONGONE-400 (nightly 52030159159, 27 Dec 2026): five CI jobs run in parallel and each starts with
 * QA-SESSION-PROBE (live-gates db / dbfree / security / pages + live-journeys), so five fresh AAL1 → AAL2 sign-ins of the
 * same QA admin and staff overlap. 3 rounds were not enough: dbfree lost all 3 to the other jobs' verifies. Only a
 * SUCCESSFUL verify deletes sessions, and each job verifies an identity successfully at most once (then it uses its job
 * cache), so with N parallel jobs a session can be deleted at most N − 1 times → N rounds always reach AAL2.
 * MFA_SESSION_ROUNDS = N + 1 (one spare for a stray fresh verifier). Gate AUTH-HARDEN-1 H-11d pins
 * MFA_SESSION_ROUNDS ≥ (jobs that run QA-SESSION-PROBE in parallel in ci-gates.yml) + 1, so a new parallel shard fails
 * offline until this number grows with it. The lines carry who=<admin|staff> (fixed words, never the e-mail).
 */
const MFA_SESSION_ROUNDS = 6;
const QA_WHO = Object.freeze({ 'qa-admin@courage-library.test': 'admin', 'qa-staff@courage-library.test': 'staff' });
const safeWho = (w) => (w === 'admin' || w === 'staff' ? w : 'other');
const safeErrName = (e) => (e && typeof e.name === 'string' && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'other');
/** the session row is gone server-side (supabase-js maps 403 session_not_found to AuthSessionMissingError) */
const isSessionGone = (e) => !!e && (e.name === 'AuthSessionMissingError' || e.code === 'session_not_found');
const fmtSkew = (v) => (Number.isInteger(v) ? String(Math.max(-9999, Math.min(9999, v))) : 'none');
class MfaSessionGone extends Error {
  constructor(step, err) {
    super('MFA_SESSION_GONE');
    this.step = step;
    this.err = err || {};
  }
}
/** a fetch that remembers the server's clock offset (the Date header, whole seconds; nothing else is kept) */
function skewProbe(deps, now) {
  const base = deps.fetch || ((...a) => globalThis.fetch(...a));
  const st = { skew: null };
  st.fetch = async (...a) => {
    const res = await base(...a);
    try {
      const d = Date.parse((res && res.headers && typeof res.headers.get === 'function' && res.headers.get('date')) || '');
      if (Number.isFinite(d)) st.skew = Math.round((d - now()) / 1000);
    } catch {
      /* diagnostics only */
    }
    return res;
  };
  return st;
}
/** Supabase's error text as one safe token: plain words only (see MFA-STEP-RETRY above); 'none' / 'other' otherwise */
function safeAuthText(m, secret) {
  if (typeof m !== 'string' || !m.trim()) return 'none';
  const sec = String(secret || '').toUpperCase();
  const words = m.split(/\s+/).filter((w) => /^[A-Za-z]{1,20}[.,:;!?]?$/.test(w)).map((w) => w.replace(/[.,:;!?]$/, ''))
    .filter((w) => !(w.length >= 4 && sec.includes(w.toUpperCase())));
  let t = '';
  for (const w of words) { const n = t ? `${t}_${w}` : w; if (n.length > 40) break; t = n; }
  return t || 'other';
}
/** the same safe DIAG form for a failed set-session / list-factors attempt (seen as QS-MFASETSESSIONFAILED-400 / QS-MFALISTFAILED-400) */
function mfaStepLine(step, err, attempt, secret, skew = null) {
  const status = Number.isInteger(err && err.status) && err.status > 0 ? String(err.status) : 'none';
  return `DIAG QS-MFASTEPFAILED step=${step} attempt=${attempt} status=${status} code=${safeAuthCode(err && err.code)} err=${safeErrName(err)} text=${safeAuthText(err && err.message, secret)} skew=${fmtSkew(skew)}`;
}
function mfaRefusalLine(attempt, err, window = 0, secret = '', skew = null) {
  const status = Number.isInteger(err && err.status) && err.status > 0 ? String(err.status) : 'none';
  return `DIAG QS-MFAREFUSED attempt=${attempt} window=${window} status=${status} code=${safeAuthCode(err && err.code)} err=${safeErrName(err)} text=${safeAuthText(err && err.message, secret)} skew=${fmtSkew(skew)}`;
}
function mfaSessionGoneLine(round, step, err, window, secret, skew = null, who = null) {
  const status = Number.isInteger(err && err.status) && err.status > 0 ? String(err.status) : 'none';
  return `DIAG QS-MFASESSIONGONE round=${round} step=${step} window=${window} status=${status} err=${safeErrName(err)} text=${safeAuthText(err && err.message, secret)} skew=${fmtSkew(skew)} who=${safeWho(who)}`;
}

/**
 * AAL1 session + TOTP → AAL2 session: setSession → mfa.listFactors → challengeAndVerify with the runtime code on the
 * verified TOTP factor. A rejected code (step boundary, or one already used) is retried with a later step's code, up to
 * MFA_ATTEMPTS attempts in all (MFA-LIST-400 above). Fixed error codes only (QA_SESSION_MFA_*); the secret and the
 * codes never appear in any message.
 */
async function elevateToAal2(s, secret, cfg, deps = {}) {
  const now = deps.now || (() => Date.now());
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = deps.log || ((line) => { if (process.env.QA_SESSION_DIAG === '1') console.log(line); });
  const ctx = { now, sleep, log, w0: Math.floor(now() / TOTP_STEP_MS), probe: skewProbe(deps, now) };
  const windowNow = () => Math.floor(now() / TOTP_STEP_MS) - ctx.w0;
  let session = s;
  for (let round = 1; round <= MFA_SESSION_ROUNDS; round++) {
    try {
      const out = await elevateOnce(session, secret, cfg, deps, ctx);
      if (round > 1) log(`  WARN  QS-MFASESSIONRETRY recovered on round ${round}/${MFA_SESSION_ROUNDS} who=${safeWho(deps.who)} (see DIAG QS-MFASESSIONGONE)`);
      return out;
    } catch (e) {
      if (!(e instanceof MfaSessionGone)) throw e;
      log(mfaSessionGoneLine(round, e.step, e.err, windowNow(), secret, ctx.probe.skew, deps.who));
      if (round >= MFA_SESSION_ROUNDS || typeof deps.remint !== 'function') throw new QaSessionError('MFA_SESSION_GONE', Number.isInteger(e.err.status) ? e.err.status : null);
      await sleep(mfaJitterMs(deps)); // a random 2–12 s, so jobs whose sessions were deleted together do not mint together
      session = await deps.remint(); // a FRESH AAL1 session (new magic link), verified right after in the next round
    }
  }
  throw new QaSessionError('MFA_SESSION_GONE');
}

/** One round: the given AAL1 session → AAL2 (MFA-LIST-400 retries inside; a gone session ends the round at once). */
async function elevateOnce(s, secret, cfg, deps, ctx) {
  const { createClient } = deps.supabase || require('@supabase/supabase-js');
  const { totp } = deps.totp || require('../lib/totp.cjs');
  const { now, sleep, log } = ctx;
  let c = null;
  let list = null;
  let failed = null; // [step, Auth error, fixed error code] of the last failed attempt
  for (let step = 1; step <= MFA_STEP_ATTEMPTS; step++) {
    c = createClient(cfg.url, cfg.anon, { ...NO_SESSION, global: { fetch: ctx.probe.fetch } });
    const set = await c.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
    if (set.error) failed = ['setsession', set.error, 'MFA_SET_SESSION_FAILED'];
    else {
      list = await c.auth.mfa.listFactors();
      failed = list.error ? ['listfactors', list.error, 'MFA_LIST_FAILED'] : null;
    }
    if (!failed) {
      if (step > 1) log(`  WARN  QS-MFASTEPRETRY recovered on attempt ${step}/${MFA_STEP_ATTEMPTS} (see DIAG QS-MFASTEPFAILED)`);
      break;
    }
    if (isSessionGone(failed[1])) throw new MfaSessionGone(failed[0], failed[1]); // the same tokens can never recover
    log(mfaStepLine(failed[0], failed[1], step, secret, ctx.probe.skew));
    if (step < MFA_STEP_ATTEMPTS) await sleep(mfaJitterMs(deps)); // a random 2–12 s, so parallel jobs do not retry together
  }
  if (failed) throw new QaSessionError(failed[2], failed[1].status);
  const factors = ((list.data && list.data.totp) || []).filter((f) => f.status === 'verified');
  if (!factors.length) throw new QaSessionError('MFA_NOT_ENROLLED'); // a secret is configured but no verified factor
  let code;
  let codeAt = now();
  try {
    code = totp(secret, { time: codeAt });
  } catch {
    throw new QaSessionError('MFA_SECRET_INVALID');
  }
  let refused = null;
  for (let attempt = 1; attempt <= MFA_ATTEMPTS; attempt++) {
    for (const f of factors) {
      const r = await c.auth.mfa.challengeAndVerify({ factorId: f.id, code });
      if (!r.error && r.data && r.data.access_token && r.data.refresh_token) {
        if (aalOf(r.data.access_token) !== 'aal2') throw new QaSessionError('MFA_NOT_AAL2');
        if (attempt > 1) log(`  WARN  QS-MFARETRY recovered on attempt ${attempt}/${MFA_ATTEMPTS} (see DIAG QS-MFAREFUSED)`);
        return { access_token: r.data.access_token, refresh_token: r.data.refresh_token, expires_at: Math.floor(now() / 1000) + Number(r.data.expires_in || 3600) };
      }
      if (r.error && isSessionGone(r.error)) throw new MfaSessionGone('verify', r.error); // deleted by another job's verify, not a refused code
      if (r.error && (!r.error.status || r.error.status === 429 || r.error.status >= 500)) throw new QaSessionError('MFA_VERIFY_FAILED', r.error.status || null);
      refused = r.error || {};
      log(mfaRefusalLine(attempt, refused, Math.floor(codeAt / TOTP_STEP_MS) - ctx.w0, secret, ctx.probe.skew));
    }
    if (attempt < MFA_ATTEMPTS) {
      // the next 30 s step (a fresh code) + a random 2–12 s, so jobs refused together do not retry together
      await sleep(TOTP_STEP_MS - (now() % TOTP_STEP_MS) + mfaJitterMs(deps)); // exact ms to the step edge
      codeAt = now();
      code = totp(secret, { time: codeAt });
    }
  }
  throw new QaSessionError('MFA_CODE_REJECTED', refused && Number.isInteger(refused.status) ? refused.status : null); // e.g. the secret does not belong to the enrolled factor
}

/** One bounded retry when the auth server rate-limits (HTTP 429); everything else fails at once. */
async function mintWith429Retry(e, cfg, deps) {
  try {
    return await mint(e, cfg, deps);
  } catch (err) {
    if (!(err instanceof QaSessionError) || err.status !== 429) throw err;
    await new Promise((r) => setTimeout(r, deps.retryDelayMs === undefined ? 30000 : deps.retryDelayMs));
    return mint(e, cfg, deps);
  }
}

/** QA-SESSION-RACE: attempts in all for the 403 race signature, and the random pause between them */
const RACE_TRIES = 3;
const raceDelayMs = (deps) => (typeof deps.raceDelayMs === 'function' ? deps.raceDelayMs() : 2000 + Math.floor(Math.random() * 4000));

async function mint(e, cfg, deps) {
  const { createClient } = deps.supabase || require('@supabase/supabase-js');
  const { findUserByEmail } = deps.findUser || require('../e2e/find-user.cjs');
  const admin = createClient(cfg.url, cfg.service, NO_SESSION);
  return retry(async () => {
    let user;
    try {
      user = await findUserByEmail(admin, e);
    } catch {
      throw new QaSessionError('NETWORK');
    }
    if (!user) throw new QaSessionError('IDENTITY_MISSING'); // never let generateLink create it
    const anon = createClient(cfg.url, cfg.anon, NO_SESSION);
    let res;
    for (let attempt = 1; ; attempt++) {
      const link = await admin.auth.admin.generateLink({ type: 'magiclink', email: e });
      if (link.error) throw new QaSessionError(link.error.status ? 'GENERATE_LINK_FAILED' : 'NETWORK', link.error.status);
      const tokenHash = link.data && link.data.properties && link.data.properties.hashed_token;
      if (!tokenHash) throw new QaSessionError('NO_TOKEN_HASH');
      res = await anon.auth.verifyOtp({ type: 'email', token_hash: tokenHash });
      if (res.error && !isCaptcha(res.error) && res.error.status && res.error.status !== 429) {
        // older auth servers only accept the deprecated 'magiclink' type for admin-generated magic links;
        // a hashed token is single use, so mint a fresh one for the second attempt
        const again = await admin.auth.admin.generateLink({ type: 'magiclink', email: e });
        const h2 = again.data && again.data.properties && again.data.properties.hashed_token;
        if (h2) res = await anon.auth.verifyOtp({ type: 'magiclink', token_hash: h2 });
      }
      // LIVE-GREEN-1 / QA-SESSION-RACE: parallel CI jobs mint the same identity; generateLink keeps ONE token per user,
      // so a job whose token was replaced by another job's gets 403 (dispatch 45270202994: two jobs 50 ms apart).
      // Only that signature — a plain 403, never a captcha refusal, a 429 or any other status — gets a fresh link after
      // a random 2–6 s pause, at most RACE_TRIES attempts in all.
      if (res.error && !isCaptcha(res.error) && res.error.status === 403 && attempt < RACE_TRIES) {
        await new Promise((r) => setTimeout(r, raceDelayMs(deps)));
        continue;
      }
      break;
    }
    if (res.error) {
      if (isCaptcha(res.error)) throw new QaSessionError('VERIFY_CAPTCHA_GATED', res.error.status); // HARD STOP signal
      throw new QaSessionError(res.error.status ? 'VERIFY_FAILED' : 'NETWORK', res.error.status);
    }
    const s = res.data && res.data.session;
    if (!s || !s.access_token || !s.refresh_token) throw new QaSessionError('NO_SESSION');
    if (!res.data.user || String(res.data.user.email || '').toLowerCase() !== e) throw new QaSessionError('WRONG_USER');
    return { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at };
  });
}

async function qaAccessToken(email, deps) {
  return (await qaSession(email, deps)).access_token;
}

/** An anon-key supabase-js client signed in as the QA identity (no persistence, no auto refresh). */
async function qaUserClient(email, deps = {}) {
  const s = deps.session || (await qaSession(email, deps)); // deps.session: reuse a session already minted (R-M L-06)
  const cfg = projectConfig(deps);
  const { createClient } = deps.supabase || require('@supabase/supabase-js');
  const c = createClient(cfg.url, cfg.anon, NO_SESSION);
  const { error } = await c.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
  if (error) throw new QaSessionError('SET_SESSION_FAILED', error.status);
  return c;
}

/**
 * The app's auth cookies for the QA identity, written by @supabase/ssr's own server client (exactly what the app's
 * middleware / server components read). Returned in Playwright's cookie shape for `baseUrl`.
 */
async function qaCookies(email, baseUrl, deps = {}) {
  const s = deps.session || (await qaSession(email, deps)); // deps.session: reuse a session already minted (R-M L-06)
  const cfg = projectConfig(deps);
  const { createServerClient } = deps.ssr || require('@supabase/ssr');
  const jar = new Map();
  const client = createServerClient(cfg.url, cfg.anon, {
    cookies: {
      getAll: () => [...jar.values()].map(({ name, value }) => ({ name, value })),
      setAll: (list) => list.forEach((c) => (c.value ? jar.set(c.name, c) : jar.delete(c.name))),
    },
  });
  const { error } = await client.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
  if (error) throw new QaSessionError('SET_SESSION_FAILED', error.status);
  await new Promise((r) => setTimeout(r, 50)); // @supabase/ssr flushes setAll on the auth event
  const cookies = [...jar.values()];
  if (!cookies.some((c) => /-auth-token(\.\d+)?$/.test(c.name))) throw new QaSessionError('NO_AUTH_COOKIE');
  const origin = new URL(baseUrl).origin;
  return cookies.map((c) => ({ name: c.name, value: c.value, url: origin, httpOnly: Boolean(c.options && c.options.httpOnly), secure: false, sameSite: 'Lax' }));
}

/** Signs a Playwright BrowserContext in as the QA identity (no login form, no captcha). */
async function qaBrowserLogin(context, email, baseUrl, deps) {
  await context.addCookies(await qaCookies(email, baseUrl, deps));
}

module.exports = {
  MFA_ATTEMPTS,
  MFA_SESSION_ROUNDS,
  isSessionGone,
  mfaSessionGoneLine,
  mfaRefusalLine,
  mfaStepLine, QA_IDENTITIES, QaSessionError, assertQaEmail, projectConfig, qaSession, qaAccessToken, qaUserClient, qaCookies, qaBrowserLogin, elevateToAal2, aalOf, totpSecretFor };

// ---------- probe (first live CI gate): /verify must not be captcha-gated ----------
if (require.main === module && process.argv.includes('--probe')) {
  (async () => {
    console.log('QA session probe (decision #74)');
    const checks = [];
    try {
      const c = await qaUserClient('qa-student@courage-library.test', { noCache: true }); // always a FRESH mint
      const { data, error } = await c.auth.getUser();
      checks.push(['Q-01 magic-link session for qa-student (generateLink → verifyOtp; /verify not captcha-gated)', !error && data && data.user ? '' : 'getUser failed']);
      await c.auth.signOut({ scope: 'local' }).catch(() => {});
    } catch (e) {
      checks.push(['Q-01 magic-link session for qa-student (generateLink → verifyOtp; /verify not captcha-gated)', e.code || 'QA_SESSION_UNKNOWN']);
    }
    try {
      assertQaEmail('someone@example.com');
      checks.push(['Q-02 a non-QA e-mail is refused before any network call', 'accepted']);
    } catch (e) {
      checks.push(['Q-02 a non-QA e-mail is refused before any network call', e.code === 'QA_SESSION_NOT_ALLOWED' ? '' : 'wrong error']);
    }
    // AUTH-HARDEN-1: each privileged QA identity with a configured TOTP secret mints an AAL2 session. Without a secret it
    // stays AAL1 — a FAIL only while the server under test requires admin MFA (ADMIN_MFA_REQUIRED=true).
    for (const who of ['qa-admin@courage-library.test', 'qa-staff@courage-library.test']) {
      const label = `Q-03 ${who.split('@')[0]}: AAL2 session (TOTP generated at runtime)`;
      if (!totpSecretFor(who)) {
        if (process.env.ADMIN_MFA_REQUIRED === 'true') checks.push([label, 'no TOTP secret configured while ADMIN_MFA_REQUIRED=true']);
        else console.log(`  SKIP  ${label} — no TOTP secret configured (AAL1 until enrolled)`);
        continue;
      }
      try {
        // MFA-LIST-400-FIX (owner 2026-12-24): ONE fresh AAL2 sign-in per identity per job. The probe uses the job cache (a
        // mint on a miss, then written for every later gate) instead of a second fresh mint per job: each verify deletes
        // the identity's AAL1 sessions, so fewer concurrent mints = fewer sessions deleted under another job.
        const s = await qaSession(who);
        const u = await qaUserClient(who, { session: s });
        const alive = await u.auth.getUser();
        checks.push([label, aalOf(s.access_token) !== 'aal2' ? 'session is not aal2' : alive.error || !alive.data || !alive.data.user ? 'cached session not usable' : '']);
      } catch (e) {
        checks.push([label, e.code || 'QA_SESSION_UNKNOWN']);
      }
    }
    for (const [name, err] of checks) console.log(`  ${err ? 'FAIL' : 'PASS'}  ${name}${err ? ` — ${err}` : ''}`);
    const failed = checks.filter(([, err]) => err).length;
    console.log(`\nQA session probe: ${checks.length - failed}/${checks.length} passed`);
    process.exit(failed ? 1 : 0);
  })();
}
