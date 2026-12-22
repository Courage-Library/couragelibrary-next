/**
 * QA-AAL2-SESSION (owner APPROVED 2026-12-21, MFA-FACTOR-REMOVED-SESSION / migration 184) — THE one way a live gate acts
 * as an MFA-verified (AAL2) team member. Since 184 the team MFA rule (flag on) needs the token's auth.sessions row
 * (session_id, same user, still aal2) AND a verified TOTP factor; a claim-only `aal: 'aal2'` token is refused.
 *
 * claims(c, base) → { ...base, aal: 'aal2', session_id }. INSIDE THE CALLER'S OPEN TRANSACTION it inserts:
 *   - one auth.sessions row: a fresh id, user_id = base.sub, aal2, not_after = now() (expired, even if it ever
 *     survived), no refresh token, user_agent = MARKER;
 *   - a verified TOTP test factor ONLY when the account has none: the secret is random (crypto, a bind parameter),
 *     never printed, never stored anywhere; friendly_name = MARKER + random.
 * Rails — every refusal throws QA_AAL2_REFUSED BEFORE any write:
 *   - an open transaction block: SAVEPOINT (refused by PostgreSQL outside one, 25P01) + RELEASE before anything else.
 *     This module never sends COMMIT / END / ROLLBACK: the caller's withLiveTransaction / safeBegin block rolls
 *     everything back (BEGIN … ROLLBACK only);
 *   - the connection's own role (never inside SET ROLE authenticated / service_role);
 *   - the account, re-read by id, is a permanent QA identity (docs/testing/QA_IDENTITIES.md) on the reserved test
 *     domain, OR a fixture account inserted by THIS transaction (its inserting transaction is still in progress — a
 *     row of another open transaction is never visible) on a reserved test domain. Any other account — the real
 *     Owner, a member, a student, an unknown id — is refused.
 * begin(c, [claimObjects]) — at the start of each transaction: claims() for each object, in place; a READ ONLY
 *   transaction is skipped (nothing written; a stale token there is refused, so a gate that needs it fails visibly).
 * snapshot(c) / afterRun(c, before) — the after-run check (call after the ROLLBACK, a fresh read):
 *   - none of the session / factor ids this module inserted exists;
 *   - no row carries the MARKER;
 *   - the QA accounts' factor count equals the snapshot; their session count too when `exact` (local: nothing else
 *     signs in). On the project database parallel CI jobs sign the QA accounts in, so there the session check is: our
 *     ids and every marker row are gone.
 * Pinned by LIVE-WRITE-SCOPE Q-8 (scripts/test_qa_exam_guard.cjs) with negative controls; exercised live by
 * MFA-SESSION-BOUND-LIVE H-1..H-4 (scripts/live/test_mfa_session_bound.cjs).
 */
'use strict';
const crypto = require('crypto');
const { permanentIdentityEmails } = require('../qa/qa-identity-guard.cjs');

const MARKER = 'qa-aal2-fixture';
const QA_DOMAIN = 'courage-library.test';
const FIXTURE_DOMAINS = Object.freeze([QA_DOMAIN, 'example.invalid']);

const domainOf = (e) => String(e || '').toLowerCase().split('@')[1] || '';
const qaEmails = () => new Set(permanentIdentityEmails().map((e) => e.trim().toLowerCase()).filter((e) => domainOf(e) === QA_DOMAIN));

const GUARD_SQL = `select lower(u.email) as email,
    coalesce(pg_xact_status((((pg_current_xact_id()::text::bigint >> 32) << 32) | u.xmin::text::bigint)::text::xid8) = 'in progress', false) as mine
  from auth.users u where u.id = $1::uuid`;

/** null when this account may get a fixture session, else the reason (pure: unit-tested with negative controls) */
function guardProblem(row, qa = qaEmails()) {
  if (!row) return 'no such account';
  if (row.own_role !== true) return 'inside SET ROLE (run it as the connection role, outside a role probe)';
  if (qa.has(row.email)) return null;
  if (row.mine === true && FIXTURE_DOMAINS.includes(domainOf(row.email))) return null;
  return 'not a QA identity and not a fixture account of this transaction';
}

const run = async (c, sql, p) => (typeof c === 'function' ? c(sql, p) : (await c.query(sql, p)).rows);
const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const base32 = (buf) => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0, out = ''; for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += A[(v >>> (bits - 5)) & 31]; bits -= 5; } } return bits > 0 ? out + A[(v << (5 - bits)) & 31] : out; };

function tracker() {
  const sessions = [];
  const factors = [];
  return {
    sessions,
    factors,
    /** AAL2 claims backed by a real session row (+ a test factor only if the account has none) */
    async claims(c, base) {
      const uid = String(base && base.sub || '');
      if (!UUID_RX.test(uid)) throw new Error('QA_AAL2_REFUSED: the claims need a sub (account id)');
      try { await run(c, 'SAVEPOINT qa_aal2_guard'); await run(c, 'RELEASE SAVEPOINT qa_aal2_guard'); }
      catch (e) { throw new Error(`QA_AAL2_REFUSED: not inside an open transaction (BEGIN … ROLLBACK only) — ${e.code || e.message}`); }
      const [r] = await run(c, 'select (current_user = session_user) as own_role');
      if (r.own_role !== true) throw new Error(`QA_AAL2_REFUSED: ${guardProblem({ own_role: false })}`);
      const [row] = await run(c, GUARD_SQL, [uid]);
      const problem = guardProblem(row && { ...row, own_role: true });
      if (problem) throw new Error(`QA_AAL2_REFUSED: ${problem}`);
      const [f] = await run(c, `select count(*)::int n from auth.mfa_factors where user_id = $1::uuid and status::text = 'verified' and factor_type::text = 'totp'`, [uid]);
      if (f.n === 0) {
        const [x] = await run(c, `insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
            values (gen_random_uuid(), $1::uuid, $2, 'totp', 'verified', now(), now(), $3) returning id::text id`,
          [uid, `${MARKER}-${crypto.randomBytes(4).toString('hex')}`, base32(crypto.randomBytes(20))]);
        factors.push(x.id);
      }
      const [s] = await run(c, `insert into auth.sessions (id, user_id, created_at, updated_at, aal, not_after, user_agent)
          values (gen_random_uuid(), $1::uuid, now(), now(), 'aal2', now(), $2) returning id::text id`, [uid, MARKER]);
      sessions.push(s.id);
      return { ...base, aal: 'aal2', session_id: s.id };
    },
    /** at the start of each transaction: refresh each claims object in place (READ ONLY transaction → no write, false) */
    async begin(c, objs) {
      const [t] = await run(c, `select current_setting('transaction_read_only') = 'on' as ro`);
      if (t.ro) return false;
      for (const o of objs) Object.assign(o, await this.claims(c, o));
      return true;
    },
  };
}

const COUNT_SQL = `select (select count(*)::int from auth.sessions s join auth.users u on u.id = s.user_id where lower(u.email) = any($1)) as sessions,
    (select count(*)::int from auth.mfa_factors f join auth.users u on u.id = f.user_id where lower(u.email) = any($1)) as factors`;

/** the QA accounts' session / factor counts (read only; call before the transaction) */
async function snapshot(c) {
  const [r] = await run(c, COUNT_SQL, [[...qaEmails()]]);
  return r;
}

/** null when everything this module inserted is gone and the QA counts are unchanged, else the problem (read only) */
async function afterRun(c, before, t, { exact = false } = {}) {
  const ids = [...(t ? t.sessions : []), ...(t ? t.factors : [])];
  const [left] = await run(c, `select (select count(*)::int from auth.sessions where id = any($1::uuid[]) or user_agent = $2) as s,
      (select count(*)::int from auth.mfa_factors where id = any($1::uuid[]) or friendly_name like $2 || '-%') as f`, [ids, MARKER]);
  const now = await snapshot(c);
  const bad = [];
  if (left.s || left.f) bad.push(`fixture rows left: ${left.s} session(s), ${left.f} factor(s)`);
  if (now.factors !== before.factors) bad.push(`QA factor count ${before.factors} → ${now.factors}`);
  if (exact && now.sessions !== before.sessions) bad.push(`QA session count ${before.sessions} → ${now.sessions}`);
  return bad.length ? bad.join('; ') : null;
}

/** the negative control: the SAME token (same account, same live session row) claiming AAL1 — refused while the flag is
 *  on (178: aal1; 184: the token must say aal2 too). Pure; call it after begin() / claims() so the session id is current */
const aal1Of = (o) => ({ ...o, aal: 'aal1' });

/** the MFA flag as the database reads it (read only) */
async function flagOn(c) {
  const [r] = await run(c, 'select public.fn_admin_mfa_required() as v');
  return r.v === true;
}

module.exports = { MARKER, GUARD_SQL, guardProblem, qaEmails, tracker, snapshot, afterRun, aal1Of, flagOn };
