/**
 * Shared setup for the student E2E harness (scripts/e2e).
 * - Reads .env.local / process.env through scripts/db/_db-env.cjs (same ref guard + verified TLS as the
 *   migration runner). Never prints values.
 * - The test student password is generated per run and kept in memory only.
 *
 * Env:
 *   E2E_BASE_URL       app under test (default http://localhost:3100; must be a local dev host)
 *   E2E_STUDENT_EMAIL  temp student (default qa-student-e2e@example.test; must end in .test)
 *   E2E_MOCK_ID        the run's QA fixture mock (_e2e-fixture-mock.cjs create; required in CI); E2E_MOCK_SLUG for a manual local run only
 *   E2E_SCREENS_DIR    optional directory for screenshots (none taken when unset)
 *   E2E_OUT_DIR        directory for JSON results (default OS temp dir)
 *   E2E_PG_PORT        Postgres port (default 6543, the Supavisor transaction pooler)
 */
require('../db/safe-net.cjs'); // SAFE-NET: masks IPs / hosts / e-mails / keys in all output (scripts/db/safe-net.cjs)
const os = require('os');
const crypto = require('crypto');
const { readEnv, dbTarget } = require('../db/_db-env.cjs');

if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = class DummyWebSocket {};
const { createClient } = require('@supabase/supabase-js');
const { findUserByEmail } = require('./find-user.cjs');

const env = readEnv();
const target = dbTarget(); // throws TARGET_REF_MISMATCH / TLS_CA_MISSING before anything connects

const BASE = (env('E2E_BASE_URL') || 'http://localhost:3100').replace(/\/$/, '');
const baseHost = new URL(BASE).hostname;
if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(baseHost) && !/\.(localhost|test)$/.test(baseHost)) {
  throw new Error('E2E_BASE_URL must be a local dev host');
}
const EMAIL = env('E2E_STUDENT_EMAIL') || 'qa-student-e2e@example.test';
if (!EMAIL.endsWith('.test')) throw new Error('E2E_STUDENT_EMAIL must use a .test domain');
const OUT_DIR = env('E2E_OUT_DIR') || os.tmpdir();
const SCREENS_DIR = env('E2E_SCREENS_DIR') || null;

const pgConfig = () => ({ ...target.pg, port: Number(env('E2E_PG_PORT') || 6543) });

const URL_ = env('NEXT_PUBLIC_SUPABASE_URL');
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL_, env('SUPABASE_SERVICE_ROLE_KEY'), noSession);
const anonKey = env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || env('NEXT_PUBLIC_SUPABASE_ANON_KEY');
const userClient = () => createClient(URL_, anonKey, noSession);

/** HOTFIX-1: looks up the given e-mail (defaults to E2E_STUDENT_EMAIL); it previously ignored its argument. */
async function findUser(email = EMAIL) {
  return findUserByEmail(admin, email);
}

/**
 * Ensures the student exists with NO app_metadata role and a fresh random password.
 * SEC-1B: with E2E_STUDENT_PASSWORD_KEY (e.g. QA_STUDENT_PASSWORD) the journey signs in as a
 * PERMANENT identity (docs/testing/QA_IDENTITIES.md): its stored password is read from .env.local
 * and it is never created, modified or deleted here.
 */
async function ensureStudent() {
  const passwordKey = env('E2E_STUDENT_PASSWORD_KEY');
  if (passwordKey) {
    const stored = env(passwordKey);
    const permanent = await findUser();
    if (!stored || !permanent) throw new Error('permanent E2E student or its stored password is missing (scripts/qa/ensure-qa-identities.cjs)');
    if (permanent.app_metadata && permanent.app_metadata.role) throw new Error('test student must not have an app_metadata role');
    return { user: permanent, password: stored };
  }
  const password = crypto.randomBytes(18).toString('base64url') + 'aA1!';
  let user = await findUser();
  let created = false;
  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({
      email: EMAIL,
      password,
      email_confirm: true,
      user_metadata: { full_name: 'QA Student E2E' },
      app_metadata: {},
    });
    if (error) throw error;
    user = data.user;
    created = true;
  } else {
    const { error } = await admin.auth.admin.updateUserById(user.id, { password });
    if (error) throw error;
  }
  if (user.app_metadata && user.app_metadata.role) throw new Error('test student must not have an app_metadata role');
  return { user, password, created };
}

/**
 * E2E-ACCOUNT-GUARD-1 (owner 2026-11-15): a browser journey signs in through the QA session (scripts/live/qa-session.cjs),
 * which accepts only the permanent QA identities. Check that BEFORE any network call or account creation — a journey
 * started without CI's QA env would otherwise create a temporary account and crash at the sign-in, leaving it behind.
 */
function assertQaJourneyEnv() {
  const missing = ['E2E_STUDENT_EMAIL', 'E2E_STUDENT_PASSWORD_KEY'].filter((k) => !env(k));
  if (missing.length) throw new Error(`E2E QA env missing (${missing.join(', ')}): set them as CI does (E2E_STUDENT_EMAIL = a permanent QA identity, E2E_STUDENT_PASSWORD_KEY, E2E_KEEP_USER=1) — refused before any account was created`);
  require('../live/qa-session.cjs').assertQaEmail(EMAIL); // throws QA_SESSION_NOT_ALLOWED for anything but a QA identity
  if (env('E2E_KEEP_USER') !== '1') throw new Error('E2E_KEEP_USER=1 required with a permanent QA identity (data-only cleanup) — refused before any account was created');
}

/**
 * E2E-FIXTURE-MOCK (owner E2, 2026-12-10): the journey's mock is the run's committed QA fixture mock
 * (scripts/e2e/_e2e-fixture-mock.cjs create → E2E_MOCK_ID). There is NO real-mock default any more (the owner deletes
 * every real mock): in CI E2E_MOCK_ID is required; outside CI a manual local run may name a mock with E2E_MOCK_SLUG.
 * Anything else fails loudly before the journey starts. `get` is injectable for the offline gate.
 */
function mockIdSource(get = env) {
  const id = get('E2E_MOCK_ID');
  if (id) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error('E2E_MOCK_ID is not a uuid');
    return { id };
  }
  if (get('CI') || get('GITHUB_ACTIONS')) throw new Error('E2E_MOCK_ID is unset: CI must run scripts/e2e/_e2e-fixture-mock.cjs create first (no real-mock default)');
  const slug = get('E2E_MOCK_SLUG');
  if (!slug) throw new Error('E2E_MOCK_ID is unset: run scripts/e2e/_e2e-fixture-mock.cjs create (or, for a manual local run, set E2E_MOCK_SLUG)');
  return { slug };
}

async function resolveMockId() {
  const src = mockIdSource();
  if (src.id) return src.id;
  const { data, error } = await admin.from('mock_tests').select('id').eq('slug', src.slug).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`mock test not found for slug ${src.slug}`);
  return data.id;
}

function stepRecorder() {
  const results = [];
  const step = (name, ok, detail = '') => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  };
  return { results, step };
}

module.exports = { BASE, EMAIL, OUT_DIR, SCREENS_DIR, pgConfig, admin, userClient, findUser, ensureStudent, assertQaJourneyEnv, mockIdSource, resolveMockId, stepRecorder };
