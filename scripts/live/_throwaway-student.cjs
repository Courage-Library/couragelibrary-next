/**
 * MFA-LIST-400-FIX (6), owner 2026-12-24: a THROWAWAY student for a check that must sign out through the app (NAV-1 S-9).
 * The app's Sign out is signOut({ scope: "global" }) (logoutAction): on a shared QA identity it ends that identity's
 * sessions in every running job. A check that clicks Sign out therefore signs in as an account made for this run only:
 *   - e-mail nav-signout-<12 hex>@example.test (reserved .test domain; never a permanent QA identity)
 *   - created by the service role: e-mail confirmed, the server-written 18+ flag (app_metadata.adult_confirmed, so no
 *     /confirm-age detour), no role, no password
 *   - signed in by a magic link minted server-side (generateLink → verifyOtp: no e-mail is sent, no captcha), its
 *     cookies written by @supabase/ssr itself (qa-session.cjs qaCookies with the session)
 *   - removed at the end through scripts/qa/qa-identity-guard.cjs guardedDeleteUser (refuses a permanent identity);
 *     leftovers of an earlier crashed run (same pattern, older than 1 h) are removed before a new one is made
 * Never logs the e-mail, the id, a link or a token; errors carry fixed codes + HTTP status only.
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};
const crypto = require('crypto');

const THROWAWAY_RX = /^nav-signout-[0-9a-f]{12}@example\.test$/;
const LEFTOVER_AGE_MS = 60 * 60 * 1000;
const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

class ThrowawayError extends Error {
  constructor(code, status) {
    super(`THROWAWAY_${code}${status ? ` (status ${status})` : ''}`);
    this.code = `THROWAWAY_${code}`;
    this.status = status || null;
  }
}

/** Pure: a fresh throwaway e-mail (12 random hex characters). */
function throwawayEmail(rand = () => crypto.randomBytes(6).toString('hex')) {
  const e = `nav-signout-${rand()}@example.test`;
  if (!THROWAWAY_RX.test(e)) throw new ThrowawayError('BAD_EMAIL');
  return e;
}

function clients(deps) {
  const qa = deps.qaSession || require('./qa-session.cjs');
  const cfg = qa.projectConfig(deps); // ref-locked: couragelibrary-next only
  const { createClient } = deps.supabase || require('@supabase/supabase-js');
  return { qa, admin: createClient(cfg.url, cfg.service, NO_SESSION), anon: createClient(cfg.url, cfg.anon, NO_SESSION) };
}

/** Removes leftovers of earlier runs: only THROWAWAY_RX addresses older than LEFTOVER_AGE_MS, through the guard. */
async function sweepLeftovers(deps = {}, admin = clients(deps).admin) {
  const guard = deps.guard || require('../qa/qa-identity-guard.cjs');
  const now = deps.now ? deps.now() : Date.now();
  let removed = 0;
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new ThrowawayError('LIST_FAILED', error.status);
    const users = (data && data.users) || [];
    for (const u of users) {
      const old = now - Date.parse(u.created_at || '') > LEFTOVER_AGE_MS;
      if (THROWAWAY_RX.test(String(u.email || '').toLowerCase()) && old) {
        const r = await guard.guardedDeleteUser(admin, u.id);
        if (r && r.error) throw new ThrowawayError('SWEEP_FAILED', r.error.status);
        removed++;
      }
    }
    if (users.length < 1000) break;
  }
  return removed;
}

/** Creates and signs in a throwaway student. Returns { email, id, session } (never print it). */
async function createThrowawayStudent(deps = {}) {
  const { admin, anon } = clients(deps);
  await sweepLeftovers(deps, admin);
  const email = throwawayEmail(deps.rand);
  const made = await admin.auth.admin.createUser({ email, email_confirm: true, app_metadata: { adult_confirmed: true }, user_metadata: { full_name: 'Sign-out check' } });
  if (made.error || !made.data || !made.data.user) throw new ThrowawayError('CREATE_FAILED', made.error && made.error.status);
  const t = { email, id: made.data.user.id, session: null };
  try {
    const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
    const hash = link.data && link.data.properties && link.data.properties.hashed_token;
    if (link.error || !hash) throw new ThrowawayError('LINK_FAILED', link.error && link.error.status);
    const res = await anon.auth.verifyOtp({ type: 'email', token_hash: hash });
    const s = res.data && res.data.session;
    if (res.error || !s || !s.access_token || !s.refresh_token) throw new ThrowawayError('VERIFY_FAILED', res.error && res.error.status);
    if (!res.data.user || String(res.data.user.email || '').toLowerCase() !== email) throw new ThrowawayError('WRONG_USER');
    t.session = { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at };
    return t;
  } catch (e) {
    await removeThrowaway(t, deps).catch(() => {}); // never leave a half-made account behind
    throw e;
  }
}

/** The app's auth cookies for the throwaway (Playwright shape), written by @supabase/ssr. */
async function throwawayCookies(t, baseUrl, deps = {}) {
  if (!t || !THROWAWAY_RX.test(t.email) || !t.session) throw new ThrowawayError('NOT_A_THROWAWAY');
  const qa = deps.qaSession || require('./qa-session.cjs');
  return qa.qaCookies(t.email, baseUrl, { ...deps, session: t.session });
}

/** Deletes the throwaway (only a THROWAWAY_RX address, and only through the permanent-identity guard). */
async function removeThrowaway(t, deps = {}) {
  if (!t || !t.id || !THROWAWAY_RX.test(String(t.email || ''))) throw new ThrowawayError('NOT_A_THROWAWAY');
  const guard = deps.guard || require('../qa/qa-identity-guard.cjs');
  const { admin } = clients(deps);
  const r = await guard.guardedDeleteUser(admin, t.id);
  if (r && r.error) throw new ThrowawayError('DELETE_FAILED', r.error.status);
}

module.exports = { THROWAWAY_RX, ThrowawayError, throwawayEmail, sweepLeftovers, createThrowawayStudent, throwawayCookies, removeThrowaway };
