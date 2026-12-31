#!/usr/bin/env node
/**
 * RESIL-ACCESS (owner brief + decisions D1–D6, 31 Dec 2026) — offline gate. No network, no database, no build.
 *   RA-15  store redemption: sign-in → coins switch (409 "paused") → idempotency key → ONE locked transaction
 *          (fn_claim_reward_item); a retry with the same key returns the first claim and never charges twice
 *   RA-16  an access check that did not answer is "unknown": still locked, never shown as Pro (lessons, course lists,
 *          course player, mistakes, Memory Lock, Performance, Flashcards)
 *   RA-21  Turnstile / Google scripts blocked: the card says so at once, Retry reloads the script, then "Reload page";
 *          no "Continue with Google instead" when Google is blocked too
 *   RA-H   HSTS: max-age=31536000, production only, no includeSubDomains / preload; the security doc matches and claims
 *          no CSP
 *   RA-G   the unused Gemini code (API key in the URL) is gone; its suites are archived behind a refusal guard
 *   RA-O   offline page: public/sw.js keeps ONLY /offline.html, answers ONLY failed page loads, never stores a response;
 *          registration production + https only; a self-removing off switch exists
 * Every group has negative controls (a broken copy must fail). Run: node scripts/test_resil_access.cjs
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
let passed = 0;
let failed = 0;
const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};
/** strips // and block comments (pins look at code, not at the words that describe it) */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`\\])\/\/[^\n]*/g, '$1');

// ---------- module loading: TypeScript + "@/" alias + mocks ----------
const ts = require('typescript');
for (const ext of ['.ts', '.tsx']) {
  require.extensions[ext] = (module, filename) => {
    const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    module._compile(out.outputText, filename);
  };
}
const MOCKS = {};
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return request;
  const req = request.startsWith('@/') ? path.join(ROOT, request.slice(2)) : request;
  return origResolve.call(this, req, parent, ...rest);
};
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (Object.prototype.hasOwnProperty.call(MOCKS, request)) return MOCKS[request];
  return origLoad.call(this, request, ...rest);
};
/** require a repo module fresh (its own copy, with the current MOCKS) */
const fresh = (rel) => {
  const file = require.resolve(path.join(ROOT, rel));
  delete require.cache[file];
  return require(file);
};
MOCKS['server-only'] = {};
MOCKS['next/cache'] = { unstable_cache: (fn) => fn, revalidatePath() {}, revalidateTag() {} };
MOCKS['next/headers'] = { cookies: async () => ({ getAll: () => [{ name: 'sb-test-auth-token', value: 'x' }] }) };

// =====================================================================================================================
// RA-15 store redemption
// =====================================================================================================================
const UID = '00000000-0000-4000-8000-00000000a015';
const KEY = '3f2b8c1e-9d4a-4c6b-8e2f-1a2b3c4d5e6f';

/** A fake service-role client: the four tables + a transactional fn_claim_reward_item like migration 006. */
function fakeAdmin(seed = {}) {
  const db = {
    reward_catalog: [{ id: 'r-dig', title: 'Digital pack', slug: 'digital-pack', reward_type: 'DIGITAL', coin_cost: 100, stock_quantity: -1, is_active: true }, { id: 'r-frz', title: 'Streak Freeze Token', slug: 'streak-freeze-token', reward_type: 'DIGITAL', coin_cost: 50, stock_quantity: -1, is_active: true }, { id: 'r-phy', title: 'Mug', slug: 'mug', reward_type: 'PHYSICAL', coin_cost: 100, stock_quantity: 1, is_active: true }],
    coin_wallets: [{ user_id: UID, current_balance: 250, lifetime_spent: 0, freezes_held: 0, is_locked: false }],
    coin_ledger: [],
    reward_claims: [],
    ...seed,
  };
  const calls = { rpc: [], updates: [] };
  let nextId = 1;
  const query = (table) => {
    const filters = [];
    let patch = null;
    const rows = () => db[table].filter((r) => filters.every(([k, v]) => r[k] === v));
    const q = {
      select: () => q,
      eq: (k, v) => (filters.push([k, v]), q),
      update: (p) => ((patch = p), q),
      maybeSingle: async () => {
        const r = rows();
        if (table === 'reward_claims' && r[0]) {
          const cat = db.reward_catalog.find((c) => c.id === r[0].reward_id);
          return { data: { ...r[0], reward_catalog: cat ? { title: cat.title } : null }, error: null };
        }
        return { data: r[0] ?? null, error: null };
      },
      then: (resolve) => {
        if (patch) {
          calls.updates.push({ table, patch, filters: [...filters] });
          rows().forEach((r) => Object.assign(r, patch));
        }
        return Promise.resolve({ data: null, error: null }).then(resolve);
      },
    };
    return q;
  };
  return {
    db,
    calls,
    client: {
      from: (t) => query(t),
      rpc: async (fn, args) => {
        calls.rpc.push({ fn, args });
        if (fn !== 'fn_claim_reward_item') return { data: null, error: { code: '42883', message: 'no such function' } };
        // migration 006, in one transaction: lock, check, stock, ledger (UNIQUE key), wallet, claim
        const cat = db.reward_catalog.find((c) => c.id === args.p_reward_id);
        if (!cat || !cat.is_active) return { data: null, error: { code: 'P0001', message: 'Reward item is not available or does not exist' } };
        if (cat.stock_quantity !== -1 && cat.stock_quantity <= 0) return { data: null, error: { code: 'P0001', message: 'Reward item is out of stock' } };
        const w = db.coin_wallets.find((x) => x.user_id === args.p_user_id);
        if (!w || w.current_balance < cat.coin_cost) return { data: null, error: { code: 'P0001', message: 'Insufficient coin balance' } };
        if (db.coin_ledger.some((l) => l.idempotency_key === args.p_idempotency_key)) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "coin_ledger_idempotency_key_key"' } };
        if (cat.stock_quantity !== -1) cat.stock_quantity -= 1;
        const ledger = { id: `l-${nextId++}`, user_id: w.user_id, idempotency_key: args.p_idempotency_key, amount: cat.coin_cost };
        db.coin_ledger.push(ledger);
        w.current_balance -= cat.coin_cost;
        const claim = { id: `c-${nextId++}`, user_id: w.user_id, reward_id: cat.id, ledger_transaction_id: ledger.id, status: 'REQUESTED' };
        db.reward_claims.push(claim);
        return { data: { success: true, claim_id: claim.id, ledger_id: ledger.id, remaining_balance: w.current_balance }, error: null };
      },
    },
  };
}
function loadService(admin) {
  MOCKS['@/lib/supabase/server'] = { createAdminServerSupabaseClient: () => admin.client, createServerSupabaseClient: async () => admin.client, createPublicServerSupabaseClient: () => admin.client };
  const quiet = console.error;
  return { svc: fresh('services/gamification.service.ts').GamificationService, quiet };
}
async function redeem(admin, input) {
  const { svc } = loadService(admin);
  const err = console.error;
  console.error = () => {}; // reportWriteFailure lines are expected in the refusal cases
  try {
    return await svc.redeemStoreReward({ userId: UID, idempotencyKey: KEY, ...input });
  } finally {
    console.error = err;
  }
}

test('RA-15a key + ledger key: UUID only, user-scoped, deterministic (no clock), refusals in fixed words', () => {
  const R = fresh('lib/coins/redeem.ts');
  assert(R.isRedeemKey(KEY) && !R.isRedeemKey('') && !R.isRedeemKey('1700000000000') && !R.isRedeemKey(undefined) && !R.isRedeemKey(`${KEY}x`), 'key check');
  assert(R.redeemLedgerKey(UID, KEY) === R.redeemLedgerKey(UID, KEY.toUpperCase()) && R.redeemLedgerKey(UID, KEY) === `redeem:${UID}:${KEY}`, 'ledger key not deterministic');
  assert(R.redeemLedgerKey(UID, KEY) !== R.redeemLedgerKey('other-user', KEY), 'ledger key not scoped to the user');
  assert(!/Date\.now|new Date|Math\.random/.test(code(read('lib/coins/redeem.ts'))), 'a clock / random value in the key module');
  assert(R.redeemRefusal('Insufficient coin balance') === 'Insufficient CL Coins for this reward.' && R.redeemRefusal('Reward item is out of stock') === 'This reward is currently out of stock.', 'refusal words');
  assert(R.redeemRefusal('ERROR: relation "x" does not exist at character 12 (secret host db.abc)') === 'This reward is currently unavailable.' && R.redeemRefusal('pg stack trace') === 'Redemption failed. Your balance is untouched.', 'raw provider text leaked');
});

test('RA-15b one locked transaction: the service calls fn_claim_reward_item with the user-scoped key and writes no balance itself', async () => {
  const admin = fakeAdmin();
  const r = await redeem(admin, { rewardId: 'r-dig' });
  assert(r.success && r.claimId && r.remainingBalance === 150, `first redeem ${JSON.stringify(r)}`);
  assert(admin.calls.rpc.length === 1 && admin.calls.rpc[0].fn === 'fn_claim_reward_item' && admin.calls.rpc[0].args.p_idempotency_key === `redeem:${UID}:${KEY}` && admin.calls.rpc[0].args.p_user_id === UID, 'not the one transaction');
  assert(!admin.calls.updates.some((u) => u.table === 'coin_wallets' && 'current_balance' in u.patch), 'the app wrote the balance');
  assert(!admin.calls.updates.some((u) => u.table === 'reward_catalog'), 'the app wrote the stock');
  const claim = admin.db.reward_claims[0];
  assert(claim.status === 'FULFILLED', 'a digital item is not delivered');
  const src = code(read('services/gamification.service.ts'));
  const fn = src.slice(src.indexOf('static async redeemStoreReward'), src.indexOf('static async getAdminRewardsStudioData'));
  assert(fn.length > 500 && !/Date\.now\(\)/.test(fn) && !/\.from\("coin_ledger"\)\s*\.insert/.test(fn) && !/stock_quantity:\s*reward\.stock_quantity\s*-\s*1/.test(fn) && !/current_balance:\s*newBalance/.test(fn), 'the old app-side debit (clock key / ledger insert / stock - 1 / absolute balance) is back');
});

test('RA-15c a retry with the same key returns the first claim (replay) — 1 claim, 1 debit', async () => {
  const admin = fakeAdmin();
  const a = await redeem(admin, { rewardId: 'r-dig' });
  const b = await redeem(admin, { rewardId: 'r-dig' });
  assert(a.success && b.success && b.replayed === true && b.claimId === a.claimId, `replay ${JSON.stringify(b)}`);
  assert(admin.db.reward_claims.length === 1 && admin.db.coin_ledger.length === 1 && admin.db.coin_wallets[0].current_balance === 150, 'charged twice');
  assert(admin.calls.rpc.length === 1, 'the replay ran the transaction again');
  // negative control: a NEW key is a new redemption
  const c = await redeem(admin, { rewardId: 'r-dig', idempotencyKey: '9f2b8c1e-9d4a-4c6b-8e2f-1a2b3c4d5e60' });
  assert(c.success && !c.replayed && admin.db.reward_claims.length === 2, 'a new key did not redeem');
});

test('RA-15d two requests with one key racing: the loser (23505) answers with the winner\'s claim', async () => {
  const admin = fakeAdmin();
  // both pass the replay check before either writes (the race): run the first, then hide its ledger row from the
  // second's replay lookup only, so the second reaches the transaction and gets 23505
  const first = await redeem(admin, { rewardId: 'r-dig' });
  const realFrom = admin.client.from;
  let hidden = true;
  admin.client.from = (t) => {
    const q = realFrom(t);
    if (t !== 'coin_ledger' || !hidden) return q;
    hidden = false;
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) };
  };
  const second = await redeem(admin, { rewardId: 'r-dig' });
  assert(second.success && second.replayed && second.claimId === first.claimId, `race ${JSON.stringify(second)}`);
  assert(admin.db.reward_claims.length === 1 && admin.db.coin_wallets[0].current_balance === 150, 'the race charged twice');
});

test('RA-15e refusals: locked wallet (no transaction), insufficient, out of stock, freeze cap, missing delivery details', async () => {
  let admin = fakeAdmin();
  admin.db.coin_wallets[0].is_locked = true;
  let r = await redeem(admin, { rewardId: 'r-dig' });
  assert(!r.success && /locked/.test(r.error) && admin.calls.rpc.length === 0, 'a locked wallet spent');
  admin = fakeAdmin();
  admin.db.coin_wallets[0].current_balance = 10;
  r = await redeem(admin, { rewardId: 'r-dig' });
  assert(!r.success && /Insufficient/.test(r.error) && admin.calls.rpc.length === 0, 'insufficient');
  admin = fakeAdmin();
  admin.db.coin_wallets[0].freezes_held = 2;
  r = await redeem(admin, { rewardId: 'r-frz' });
  assert(!r.success && /maximum of 2/.test(r.error), 'freeze cap');
  admin = fakeAdmin();
  r = await redeem(admin, { rewardId: 'r-phy' });
  assert(!r.success && /delivery details/.test(r.error) && admin.calls.rpc.length === 0, 'physical without address');
  // the database refuses inside the transaction (stock went to 0 between the read and the lock): fixed words, no debit
  admin = fakeAdmin();
  const realRpc = admin.client.rpc;
  admin.client.rpc = async (fn, args) => ((admin.db.reward_catalog[2].stock_quantity = 0), realRpc(fn, args));
  r = await redeem(admin, { rewardId: 'r-phy', shippingDetails: { fullName: 'A', phone: '1', address: 'x', pincode: '1' } });
  assert(!r.success && r.error === 'This reward is currently out of stock.' && admin.db.coin_wallets[0].current_balance === 250, `in-transaction refusal ${JSON.stringify(r)}`);
  // streak freeze: the shield is added after the transaction
  admin = fakeAdmin();
  r = await redeem(admin, { rewardId: 'r-frz' });
  assert(r.success && admin.db.coin_wallets[0].freezes_held === 1 && admin.db.reward_claims[0].status === 'FULFILLED', 'streak freeze not delivered');
});

/** the route, with the session client and the service stubbed */
/** coins: "true" (default), another string, or null = COINS_ENABLED unset */
async function callRoute({ user = { id: UID }, coins = 'true', body = { rewardId: 'r-dig', idempotencyKey: KEY } } = {}) {
  const seen = { service: 0 };
  MOCKS['@/lib/supabase/server'] = { createServerSupabaseClient: async () => ({ auth: { getUser: async () => ({ data: { user }, error: user ? null : { name: 'AuthSessionMissingError', status: 400 } }) } }) };
  MOCKS['@/services/gamification.service'] = { GamificationService: { redeemStoreReward: async () => (seen.service++, { success: true, claimId: 'c-1', remainingBalance: 1, rewardTitle: 't' }) } };
  const prev = process.env.COINS_ENABLED;
  if (coins === null) delete process.env.COINS_ENABLED;
  else process.env.COINS_ENABLED = coins;
  try {
    const { POST } = fresh('app/api/store/redeem/route.ts');
    const { NextRequest } = require('next/server');
    const req = new NextRequest('http://localhost:3100/api/store/redeem', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const res = await POST(req);
    return { status: res.status, json: await res.json(), seen };
  } finally {
    if (prev === undefined) delete process.env.COINS_ENABLED;
    else process.env.COINS_ENABLED = prev;
    delete MOCKS['@/services/gamification.service'];
  }
}
test('RA-15f route: anonymous 401 first; coins off → 409 {code:"paused"} before any coin read; a key is required', async () => {
  let r = await callRoute({ user: null, coins: null });
  assert(r.status === 401 && r.seen.service === 0, `anon with coins off → ${r.status} (AUTH1 R-5 expects 401)`);
  r = await callRoute({ coins: null });
  assert(r.status === 409 && r.json.code === 'paused' && r.json.success === false && r.seen.service === 0, `coins off → ${r.status} ${JSON.stringify(r.json)}`);
  r = await callRoute({ coins: 'TRUE' });
  assert(r.status === 409 && r.json.code === 'paused', 'COINS_ENABLED must be exactly "true"');
  r = await callRoute({ body: { rewardId: 'r-dig' } });
  assert(r.status === 400 && r.seen.service === 0, 'no idempotency key accepted');
  r = await callRoute({ body: { rewardId: 'r-dig', idempotencyKey: String(Date.now()) } });
  assert(r.status === 400 && r.seen.service === 0, 'a clock value accepted as a key');
  r = await callRoute({ body: 'not json' });
  assert(r.status === 400, 'a non-JSON body is not a 400');
  r = await callRoute();
  assert(r.status === 200 && r.seen.service === 1 && r.json.claimId === 'c-1', `happy path ${r.status}`);
  // source order pin: auth → switch → body
  const s = code(read('app/api/store/redeem/route.ts'));
  const iAuth = s.indexOf('auth.getUser()'), iSwitch = s.indexOf('if (!isCoinsEnabled())'), iBody = s.indexOf('req.json()'), iSvc = s.indexOf('redeemStoreReward(');
  assert(iAuth > 0 && iAuth < iSwitch && iSwitch < iBody && iBody < iSvc, 'order sign-in → switch → body → service');
});

test('RA-15g client: one key per confirm (reused on retry), no clock key, status checked before JSON', () => {
  const m = code(read('components/store/redeem-modal.tsx'));
  assert(/redeemKey\.current \?\?= crypto\.randomUUID\(\);/.test(m) && /idempotencyKey: redeemKey\.current/.test(m), 'the modal does not send one reusable key');
  assert(/redeemKey\.current = null;\s*\}, \[reward\?\.id, isOpen\]\);/.test(m), 'a new reward / reopen does not get a new key');
  assert(!/Date\.now\(\)/.test(m), 'a clock value in the modal');
  assert(/content-type/.test(m) && m.indexOf('isJson') < m.indexOf('res.json()'), 'JSON parsed before the content type is checked');
});

test('RA-15 negative controls: each broken copy is caught', async () => {
  const route = read('app/api/store/redeem/route.ts');
  const svc = read('services/gamification.service.ts');
  const orderOk = (s) => { s = code(s); const a = s.indexOf('auth.getUser()'), b = s.indexOf('if (!isCoinsEnabled())'), c = s.indexOf('req.json()'); return a > 0 && a < b && b < c; };
  assert(!orderOk(route.replace(/\s*if \(!isCoinsEnabled\(\)\) \{[\s\S]*?\}\n/, '\n')), 'switch removed not caught');
  const oldDebit = (s) => { const c = code(s); const fn = c.slice(c.indexOf('static async redeemStoreReward'), c.indexOf('static async getAdminRewardsStudioData')); return /Date\.now\(\)/.test(fn) || /current_balance:\s*newBalance/.test(fn); };
  assert(oldDebit(svc.replace('const ledgerKey = redeemLedgerKey(userId, input.idempotencyKey);', 'const ledgerKey = `claim_${rewardId}_${userId}_${Date.now()}`;')), 'clock key not caught');
  // behavioural: without the replay lookup the second call would run the transaction again → caught by the 23505 path
  // test above; without the 23505 mapping a racing retry would fail → simulate: refusal text for 23505 is generic
  const R = fresh('lib/coins/redeem.ts');
  assert(R.redeemRefusal('duplicate key value violates unique constraint') === 'Redemption failed. Your balance is untouched.', 'a 23505 must never be shown raw');
});

// =====================================================================================================================
// RA-16 access "unknown"
// =====================================================================================================================
function loadPolicy(rpc) {
  const client = { rpc: async (...a) => rpc(...a) };
  MOCKS['@/lib/supabase/server'] = { createServerSupabaseClient: async () => client, createAdminServerSupabaseClient: () => client, createPublicServerSupabaseClient: () => client };
  return fresh('lib/access/policy.ts');
}
test('RA-16a answerState / accessState: no answer → "unknown" (still refused); a real no → "denied"', async () => {
  let P = loadPolicy(async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }));
  assert(P.answerState(undefined) === 'unknown' && P.answerState({ tier: 'PRO', allowed: false, unknown: true }) === 'unknown' && P.answerState({ tier: 'PRO', allowed: false }) === 'denied' && P.answerState({ tier: 'FREE', allowed: true }) === 'allowed', 'answerState');
  assert((await P.accessState('FEATURE', 'MEMORY_LOCK')) === 'unknown', 'rpc error → unknown');
  P = loadPolicy(async () => { throw new TypeError('fetch failed'); });
  assert((await P.accessState('FEATURE', 'MEMORY_LOCK')) === 'unknown', 'throw → unknown');
  P = loadPolicy(async () => ({ data: false, error: null }));
  assert((await P.accessState('FEATURE', 'MEMORY_LOCK')) === 'denied', 'database no → denied');
  P = loadPolicy(async () => ({ data: true, error: null }));
  assert((await P.accessState('FEATURE', 'MEMORY_LOCK')) === 'allowed', 'database yes → allowed');
  assert((await P.canAccess('FEATURE', 'MEMORY_LOCK')) === true, 'canAccess unchanged');
});
test('RA-16b accessMany: error → every key unknown + refused; partial answer → only the missing key unknown', async () => {
  let P = loadPolicy(async () => ({ data: null, error: { code: 'PGRST', message: 'x' } }));
  let m = await P.accessMany('LESSON', ['a', 'b']);
  assert(['a', 'b'].every((k) => m.get(k).allowed === false && m.get(k).unknown === true && m.get(k).tier === 'PRO'), 'error must be unknown + refused');
  P = loadPolicy(async () => ({ data: [{ item_key: 'a', tier: 'PRO', allowed: false }, { item_key: 'f', tier: 'FREE', allowed: true }], error: null }));
  m = await P.accessMany('LESSON', ['a', 'f', 'missing']);
  assert(P.answerState(m.get('a')) === 'denied' && P.answerState(m.get('f')) === 'allowed' && P.answerState(m.get('missing')) === 'unknown', `partial ${JSON.stringify([...m])}`);
  assert(m.get('missing').allowed === false, 'unknown must stay refused (fail-closed)');
});
test('RA-16c the panel: a retry, no price, no /billing or /pricing link, no "Pro"', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  MOCKS['lucide-react'] = new Proxy({}, { get: (_, k) => (k === '__esModule' ? false : () => React.createElement('svg')) });
  const A = fresh('components/access/access-unknown.tsx');
  delete MOCKS['lucide-react'];
  for (const html of [renderToStaticMarkup(React.createElement(A.AccessUnknownPanel)), renderToStaticMarkup(React.createElement(A.AccessUnknownPage, { feature: 'Memory Lock' }))]) {
    assert(/couldn(&#x27;|')t/.test(html) && /href=""/.test(html) && /Try again/.test(html), 'no honest retry');
    assert(!/billing|pricing|\bPRO\b|\bPro\b|₹/.test(html), `the unknown panel sells Pro: ${html.slice(0, 200)}`);
  }
});
const SURFACES = [
  ['master lesson', 'components/learning/master-lesson-page.tsx', /page\.accessUnknown \? \([\s\S]{0,200}<AccessUnknownPanel \/>[\s\S]{0,200}\) : \([\s\S]{0,200}data-testid="learning-locked-panel"/],
  ['master lesson data', 'services/learning/master-lesson.service.ts', /const accessUnknown = answerState\(answer\) === "unknown";/],
  ['article', 'app/(site)/articles/[slug]/page.tsx', /\{article\.isLocked && article\.accessUnknown \? \([\s\S]{0,200}<AccessUnknownPanel \/>[\s\S]{0,40}\) : article\.isLocked \?/],
  ['resolver', 'services/learning/learning-resolver.service.ts', /d\.access_unknown = answerState\(a\) === "unknown";/],
  ['course list data', 'services/learning/course.service.ts', /accessUnknown: answerState\(acc\.get\(l\.documentId\)\) === "unknown",/],
  ['course row', 'components/learning/course-ui.tsx', /lesson\.accessUnknown \? "Couldn't check access" : lesson\.locked \? "Pro lesson, locked"[\s\S]*lesson\.access === "PRO" && !lesson\.accessUnknown \? <Badge/],
  ['course player', 'app/(site)/courses/[slug]/learn/course-player-client.tsx', /learningDocument\.isLocked && activeLesson\.learningDocument\.accessUnknown \? \([\s\S]{0,200}couldn&apos;t check your access[\s\S]{0,80}\) : activeLesson\.learningDocument\.isLocked \?/],
  ['mistakes', 'components/mistakes/mistake-learning-section.tsx', /primary\.accessLevel !== "FREE" && !primary\.accessUnknown[\s\S]*primary\.isLocked && !primary\.accessUnknown \? \(\s*<Link href="\/billing"/],
  ['Memory Lock', 'app/(site)/memory-lock/page.tsx', /const access = await accessState\("FEATURE", "MEMORY_LOCK"\);\s*if \(access === "unknown"\) return <AccessUnknownPage[^\n]*\n\s*if \(access !== "allowed"\) return <ProRequired/],
  ['Performance', 'app/(site)/performance/page.tsx', /const access = await accessState\("FEATURE", "ADVANCED_ANALYTICS"\);\s*if \(access === "unknown"\) return <AccessUnknownPage[^\n]*\n\s*if \(access !== "allowed"\) return <ProRequired/],
  ['Flashcards data', 'services/flashcard.service.ts', /accessState\("FEATURE", "FLASHCARDS"\)[\s\S]*hasProAccess = flashcardsAllowed === "allowed";\s*accessUnknown = flashcardsAllowed === "unknown";/],
  ['Flashcards page', 'app/(site)/flashcards/[id]/page.tsx', /deck\.accessTier === "PRO" && deck\.accessUnknown && \([\s\S]*deck\.accessTier === "PRO" && !deck\.hasProAccess && !deck\.accessUnknown && \(/],
];
test(`RA-16d every Pro surface tells "couldn't check" from "Pro" (${SURFACES.length} places)`, () => {
  const bad = SURFACES.filter(([, f, rx]) => !rx.test(read(f))).map(([n]) => n);
  assert(bad.length === 0, `no unknown branch: ${bad.join(', ')}`);
  return `${SURFACES.length} places`;
});
test('RA-16 negative controls: an error answered as DENIED, and a page without the unknown branch, are caught', async () => {
  const pol = read('lib/access/policy.ts');
  assert(pol.includes('want.map((k) => [k, UNKNOWN])'), 'anchor');
  const broken = pol.replace('want.map((k) => [k, UNKNOWN])', 'want.map((k) => [k, { tier: "PRO", allowed: false }])');
  const tmp = path.join(ROOT, 'lib/access/.policy-resil-neg.ts');
  fs.writeFileSync(tmp, broken);
  try {
    const client = { rpc: async () => ({ data: null, error: { code: 'x' } }) };
    MOCKS['@/lib/supabase/server'] = { createServerSupabaseClient: async () => client, createAdminServerSupabaseClient: () => client, createPublicServerSupabaseClient: () => client };
    const P = fresh('lib/access/.policy-resil-neg.ts');
    const m = await P.accessMany('MOCK_TEST', ['a']);
    assert(P.answerState(m.get('a')) === 'denied', 'the broken copy should look Pro');
  } finally {
    fs.unlinkSync(tmp);
  }
  const page = read('app/(site)/memory-lock/page.tsx').replace(/\s*if \(access === "unknown"\) return <AccessUnknownPage[^\n]*/, '');
  assert(!SURFACES[8][2].test(page), 'Memory Lock without the unknown branch not caught');
  const art = read('app/(site)/articles/[slug]/page.tsx').replace('{article.isLocked && article.accessUnknown ? (', '{false ? (');
  assert(!SURFACES[2][2].test(art), 'article without the unknown branch not caught');
});

// =====================================================================================================================
// RA-21 Turnstile / Google blocked
// =====================================================================================================================
test('RA-21a the blocked-script store: Turnstile counts failures, Google is a flag; server render sees none', () => {
  MOCKS.react = { ...require('react'), useSyncExternalStore: (sub, get, server) => (globalThis.__RA_SERVER ? server() : get()) };
  try {
    const B = fresh('components/auth/script-blocks.ts');
    globalThis.__RA_SERVER = true;
    assert(B.useScriptBlocks().turnstile === 0, 'server snapshot');
    globalThis.__RA_SERVER = false;
    assert(B.useScriptBlocks().turnstile === 0 && !B.useScriptBlocks().google, 'start');
    B.reportScriptBlocked('turnstile');
    B.reportScriptBlocked('turnstile');
    B.reportScriptBlocked('google');
    const s = B.useScriptBlocks();
    assert(s.turnstile === 2 && s.google === true, JSON.stringify(s));
  } finally {
    delete MOCKS.react;
    delete globalThis.__RA_SERVER;
  }
});
function renderCard(blocks, props) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  MOCKS['@/components/auth/script-blocks'] = { useScriptBlocks: () => blocks, reportScriptBlocked() {} };
  try {
    const S = fresh('components/auth/security-check.tsx');
    return renderToStaticMarkup(React.createElement(S.SecurityCheckCard, { onRetry() {}, ...props }));
  } finally {
    delete MOCKS['@/components/auth/script-blocks'];
  }
}
const textOf = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ');
test('RA-21b the card: blocked → says so; after a failed reload → "Reload page"; Google blocked → no Google way round', () => {
  const google = { label: 'Continue with Google instead', onClick() {} };
  let h = renderCard({ turnstile: 0, google: false }, { fallback: google });
  assert(/We couldn't finish the security check on this device\./.test(textOf(h)) && /data-security-retry/.test(h) && /Try again/.test(h) && /data-security-fallback/.test(h), 'normal card changed');
  h = renderCard({ turnstile: 1, google: false }, { fallback: google });
  assert(/couldn't load on this network/.test(textOf(h)) && /data-security-blocked/.test(h) && /Try again/.test(h) && !/data-security-reload/.test(h) && /Continue with Google instead/.test(h), 'first block');
  h = renderCard({ turnstile: 2, google: false }, { fallback: google });
  assert(/data-security-reload/.test(h) && /Reload page/.test(h) && !/>Try again</.test(h), 'second block must offer Reload page');
  h = renderCard({ turnstile: 1, google: true }, { fallback: google });
  assert(!/data-security-fallback/.test(h) && /mobile data/.test(textOf(h)), 'Google is blocked too: no Google way round, honest next step');
  h = renderCard({ turnstile: 1, google: true }, { fallback: { label: 'Back to sign in', href: '/auth/login' } });
  assert(/data-security-fallback/.test(h) && /Back to sign in/.test(h), 'a link way round must stay');
});
test('RA-21c widget + Google button: script failures are reported; Retry reloads a failed Turnstile script', () => {
  const w = code(read('components/auth/turnstile-widget.tsx'));
  assert(/<Script src=\{TURNSTILE_SCRIPT_SRC\} strategy="afterInteractive" onReady=\{setUp\} onError=\{scriptBlocked\} \/>/.test(w), 'Turnstile script failure not handled');
  const blocked = w.slice(w.indexOf('const scriptBlocked = useCallback'), w.indexOf('const reloadScript = useCallback'));
  assert(/scriptFailed\.current = true;/.test(blocked) && /reportScriptBlocked\("turnstile"\);/.test(blocked) && /update\("", "error"\);/.test(blocked), 'a failed load is not an error at once');
  const reload = w.slice(w.indexOf('const reloadScript = useCallback'), w.indexOf('const start = useCallback'));
  assert(/document\.createElement\("script"\)/.test(reload) && /el\.src = TURNSTILE_SCRIPT_SRC;/.test(reload) && /el\.onload = \(\) => \{\s*scriptFailed\.current = false;\s*setUp\(\);/.test(reload) && /el\.onerror = \(\) => scriptBlocked\(\);/.test(reload), 'reload');
  const reset = w.slice(w.indexOf('const reset = useCallback'), w.indexOf('useEffect(() => {\n    if (controlsRef)'));
  assert(/if \(scriptFailed\.current\) \{\s*reloadScript\(\);\s*return;\s*\}/.test(reset) && reset.indexOf('reloadScript()') < reset.indexOf('window.turnstile?.reset'), 'Retry does not reload a failed script');
  const g = code(read('components/auth/google-signin-button.tsx'));
  assert(/onError=\{onScriptError\}/.test(g) && /reportScriptBlocked\("google"\);/.test(g) && /data-google-unavailable=""/.test(g) && /Google sign-in couldn&apos;t load on this network/.test(g), 'Google script failure not shown');
});
test('RA-21 negative controls: a Script without onError, and a Retry that only resets, are caught', () => {
  const w = read('components/auth/turnstile-widget.tsx');
  const noErr = code(w.replace(' onError={scriptBlocked}', ''));
  assert(!/onReady=\{setUp\} onError=\{scriptBlocked\}/.test(noErr), 'missing onError not caught');
  const noReload = code(w.replace(/\s*if \(scriptFailed\.current\) \{\s*reloadScript\(\);\s*return;\s*\}/, ''));
  const reset = noReload.slice(noReload.indexOf('const reset = useCallback'), noReload.indexOf('useEffect(() => {\n    if (controlsRef)'));
  assert(!/if \(scriptFailed\.current\) \{\s*reloadScript\(\);/.test(reset), 'reset without reload not caught');
  const h = renderCard({ turnstile: 1, google: false }, {});
  assert(!/this device\./.test(textOf(h)), 'the blocked card would read like a device problem');
});

// =====================================================================================================================
// RA-H HSTS + security doc
// =====================================================================================================================
const hstsOf = async (nodeEnv) => {
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = nodeEnv;
  try {
    const cfg = fresh('next.config.ts').default;
    const all = await cfg.headers();
    return all.flatMap((h) => h.headers.filter((x) => x.key.toLowerCase() === 'strict-transport-security').map((x) => ({ source: h.source, value: x.value, missing: h.missing })));
  } finally {
    process.env.NODE_ENV = prev;
  }
};
test('RA-H1 HSTS: production = exactly "max-age=31536000" on every route, no includeSubDomains / preload; development none', async () => {
  const prod = await hstsOf('production');
  assert(prod.length === 1 && prod[0].value === 'max-age=31536000' && prod[0].source === '/(.*)' && !prod[0].missing, `production ${JSON.stringify(prod)}`);
  const dev = await hstsOf('development');
  assert(dev.length === 0, 'HSTS in development');
  assert(!/includeSubDomains|preload/i.test(code(read('next.config.ts'))), 'includeSubDomains / preload in next.config.ts (owner D2: neither)');
});
test('RA-H2 the security doc matches: HSTS max-age=31536000, no includeSubDomains / preload; no CSP claimed', () => {
  const d = read('docs/security/security-architecture.md');
  assert(/`Strict-Transport-Security: max-age=31536000`/.test(d) && !/max-age=63072000/.test(d), 'doc HSTS value');
  const hstsLine = d.split('\n').find((l) => /Strict-Transport-Security/.test(l)) || '';
  assert(!/includeSubDomains;|; preload|max-age=\d+; includeSubDomains/.test(hstsLine) && /\*\*no\*\* `includeSubDomains`, \*\*no\*\*/.test(hstsLine), 'doc still claims includeSubDomains / preload');
  assert(!/enforces a strict Content Security Policy/.test(d) && !/Content-Security-Policy:\s*\n/.test(d) && !/strict CSP/.test(d) && /\*\*Not set\.\*\*/.test(d) && /CSP-1/.test(d), 'doc claims a CSP that does not exist');
});
test('RA-H negative controls', () => {
  const nc = read('next.config.ts');
  const bad = nc.replace('value: "max-age=31536000"', 'value: "max-age=31536000; includeSubDomains; preload"');
  assert(/includeSubDomains|preload/i.test(code(bad)), 'includeSubDomains not caught');
  const doc = read('docs/security/security-architecture.md').replace('**Not set.**', 'The platform enforces a strict Content Security Policy via Next.js response headers:');
  assert(/enforces a strict Content Security Policy/.test(doc), 'CSP claim not caught');
});

// =====================================================================================================================
// RA-G Gemini code removed
// =====================================================================================================================
test('RA-G the Gemini provider + orchestrator are gone; no API key in a URL anywhere in app code; suites archived behind a guard', () => {
  for (const f of ['services/ai/gemini-provider.service.ts', 'services/ai/ai-generation-orchestrator.service.ts', 'scripts/smoke_test_gemini_provider.cjs']) assert(!exists(f), `${f} still exists`);
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : []));
  const hits = ['app', 'components', 'lib', 'services'].flatMap(walk).filter((f) => /generativelanguage\.googleapis\.com|[?&]key=\$\{/.test(read(f)) || /gemini-provider|ai-generation-orchestrator/.test(read(f)));
  assert(hits.length === 0, `still referenced / key in URL: ${hits.join(', ')}`);
  const arch = fs.readdirSync(path.join(ROOT, 'scripts/archive/phase3e')).filter((f) => f.endsWith('.cjs'));
  assert(arch.length === 5 && exists('scripts/archive/phase3e/README.md'), 'archive');
  for (const f of arch) assert(/^(#![^\n]*\n)?\/\/ ARCHIVED[^\n]*\n[^\n]*\nprocess\.exit\(1\);/.test(read(`scripts/archive/phase3e/${f}`)), `${f}: no refusal guard at the top`);
  const wf = read('.github/workflows/ci-gates.yml');
  assert(!/test_phase3e|smoke_test_gemini/.test(wf), 'an archived suite is in CI');
});

// =====================================================================================================================
// RA-O offline page
// =====================================================================================================================
/** runs public/sw.js (or a given source) in a sandbox with fake caches / fetch; returns the event hooks + the cache */
function swSandbox(src) {
  const store = new Map(); // cacheName → Map(url → response)
  const log = { put: 0, add: [], deleted: [] };
  const handlers = {};
  const cacheObj = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name);
    return {
      add: async (req) => (log.add.push(typeof req === 'string' ? req : req.url), m.set(typeof req === 'string' ? req : req.url, { body: 'OFFLINE PAGE', status: 200 })),
      addAll: async (reqs) => reqs.forEach((r) => (log.add.push(String(r)), m.set(String(r), { body: 'x', status: 200 }))),
      put: async (req, res) => (log.put++, m.set(typeof req === 'string' ? req : req.url, res)),
      match: async (req) => m.get(typeof req === 'string' ? req : req.url),
    };
  };
  const ctx = {
    self: null,
    caches: {
      open: async (n) => cacheObj(n),
      keys: async () => [...store.keys()],
      delete: async (n) => (log.deleted.push(n), store.delete(n)),
      match: async (req) => { for (const m of store.values()) { const r = m.get(typeof req === 'string' ? req : req.url); if (r) return r; } return undefined; },
    },
    fetch: null,
    Request: class { constructor(url, init) { this.url = url; this.init = init; } },
    Response: { error: () => ({ error: true }) },
    URL,
    Promise,
    console,
  };
  ctx.self = { addEventListener: (t, fn) => (handlers[t] = fn), location: { origin: 'https://couragelibrary.in' }, skipWaiting: async () => {}, clients: { claim: async () => {} }, registration: { unregister: async () => true } };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: 'sw.js' });
  const fire = async (type, event) => {
    const waits = [];
    let responded = null;
    const ev = { ...event, waitUntil: (p) => waits.push(p), respondWith: (p) => (responded = p) };
    handlers[type] && handlers[type](ev);
    await Promise.all(waits);
    return responded ? await responded : null;
  };
  return { ctx, store, log, fire, handlers };
}
const navReq = (url, mode = 'navigate', method = 'GET') => ({ url, mode, method });
async function swBehaviour(src) {
  const problems = [];
  const sb = swSandbox(src);
  await sb.fire('install', {});
  const urls = [...sb.store.values()].flatMap((m) => [...m.keys()]);
  if (urls.length !== 1 || urls[0] !== '/offline.html') problems.push(`install stores ${JSON.stringify(urls)}`);
  // a failed page load → the offline page
  sb.ctx.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const off = await sb.fire('fetch', { request: navReq('https://couragelibrary.in/dashboard') });
  if (!off || off.body !== 'OFFLINE PAGE') problems.push('a failed page load does not get the offline page');
  // a good page load → the network answer, untouched and not stored
  const page = { body: 'PRIVATE DASHBOARD HTML', status: 200, clone() { return { body: this.body, status: this.status }; } };
  sb.ctx.fetch = async () => page;
  const ok = await sb.fire('fetch', { request: navReq('https://couragelibrary.in/dashboard') });
  if (ok !== page) problems.push('a good page load is not passed through');
  await new Promise((r) => setTimeout(r, 5)); // a worker may store asynchronously after answering
  // data / API / asset requests and form posts are never answered by the worker
  sb.ctx.fetch = async () => { throw new TypeError('Failed to fetch'); };
  for (const r of [navReq('https://couragelibrary.in/api/me', 'cors'), navReq('https://couragelibrary.in/dashboard?_rsc=1', 'same-origin'), navReq('https://couragelibrary.in/auth/login', 'navigate', 'POST'), navReq('https://accounts.google.com/x')]) {
    if ((await sb.fire('fetch', { request: r })) !== null) problems.push(`answered ${r.mode} ${r.method} ${r.url}`);
  }
  const all = [...sb.store.values()].flatMap((m) => [...m.entries()]);
  if (sb.log.put > 0 || all.length !== 1 || /PRIVATE/.test(JSON.stringify(all))) problems.push(`stored a response (put ${sb.log.put}, entries ${all.length})`);
  // activate removes older caches
  sb.store.set('old-cache', new Map([['/x', {}]]));
  await sb.fire('activate', {});
  if (sb.store.has('old-cache') || !sb.store.has('cl-offline-v1')) problems.push('activate does not clean older caches');
  return problems;
}
test('RA-O1 sw.js (sandboxed): install keeps only /offline.html; failed page load → offline page; nothing else answered or stored', async () => {
  const problems = await swBehaviour(read('public/sw.js'));
  assert(problems.length === 0, problems.join(' | '));
  assert(!/cache\.put|\.put\(|addAll|caches\.match\(\s*(event\.)?request/.test(code(read('public/sw.js'))), 'a put / addAll / request-keyed match in sw.js');
});
test('RA-O2 offline.html: static, noindex, no outside requests, no class names (root CSS), no personal data', () => {
  const h = read('public/offline.html');
  assert(/<meta name="robots" content="noindex">/.test(h) && /You're offline/.test(h) && /location\.reload\(\)/.test(h), 'content');
  assert(!/\bsrc=|<link\b|https?:\/\/(?!www\.w3\.org)/.test(h.replace(/<svg[\s\S]*?<\/svg>/, '')), 'an outside / extra request');
  assert(!/\bclass=/.test(h), 'class names (Tailwind would add them to the root CSS)');
  assert(!/@|supabase|token|user/i.test(h.replace(/<style>[\s\S]*?<\/style>/, '')), 'personal / account words');
});
test('RA-O3 registration: production builds + https only, root layout only (part 2), guarded; the off switch removes itself', () => {
  const S = fresh('lib/offline/sw-register.ts');
  assert(S.swRegisterEnabled({ NODE_ENV: 'production' }) === true && S.swRegisterEnabled({ NODE_ENV: 'development' }) === false && S.swRegisterEnabled({}) === false, 'production only');
  assert(/location\.protocol!=="https:"\)return;/.test(S.SW_REGISTER_SCRIPT) && /navigator\.serviceWorker\.register\("\/sw\.js",\{scope:"\/"\}\)/.test(S.SW_REGISTER_SCRIPT), 'https-only register');
  // the script really skips http: run it with a fake navigator
  const reg = [];
  const run = (protocol) => vm.runInNewContext(S.SW_REGISTER_SCRIPT, { navigator: { serviceWorker: { register: (u) => (reg.push(u), Promise.resolve()) } }, location: { protocol }, addEventListener: (t, fn) => fn() });
  run('http:');
  assert(reg.length === 0, 'registered over http');
  run('https:');
  assert(reg.length === 1 && reg[0] === '/sw.js', 'not registered over https');
  // part 1: nothing renders it yet (root layout in part 2, after UI-0); wherever it is rendered, it is guarded
  const walkApp = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkApp(path.join(d, e.name)) : /\.tsx$/.test(e.name) ? [path.join(d, e.name).replace(/\\/g, '/')] : []));
  const users = ['app', 'components'].flatMap(walkApp).filter((f) => /SW_REGISTER_SCRIPT/.test(read(f)));
  const guarded = /\{swRegisterEnabled\(\) && <script dangerouslySetInnerHTML=\{\{ __html: SW_REGISTER_SCRIPT \}\} \/>\}/;
  const wrong = users.filter((f) => f !== 'app/layout.tsx' || !guarded.test(read(f)));
  assert(wrong.length === 0, `registration rendered unguarded or outside the root layout: ${wrong.join(', ')}`);
  assert(!/sw-register|SW_REGISTER_SCRIPT/.test(read('app/(site)/layout.tsx')), 'the site layout shape is pinned (ONBOARD-FIX-1 OF-01): register from the root layout');
  const off = code(read('scripts/offline/sw-off.js'));
  assert(/caches\.delete/.test(off) && /self\.registration\.unregister\(\)/.test(off) && !/respondWith/.test(off) && exists('docs/ops/OFFLINE_PAGE.md'), 'off switch');
  return `registration: ${users.length ? users.join(', ') : 'not rendered yet (part 2)'}`;
});
test('RA-O negative controls: a worker that stores pages, answers every request, or keeps extra files is caught', async () => {
  const sw = read('public/sw.js');
  const muts = [
    ['stores every page', sw.replace('fetch(request).catch(', 'fetch(request).then((r) => (caches.open(CACHE).then((c) => c.put(request, r.clone())), r)).catch(')],
    ['answers data requests too', sw.replace('if (request.mode !== "navigate" || request.method !== "GET") return;', '')],
    ['keeps extra files', sw.replace('cache.add(new Request(OFFLINE_URL, { cache: "reload" }))', 'cache.addAll([OFFLINE_URL, "/dashboard"])')],
    ['other sites', sw.replace('if (new URL(request.url).origin !== self.location.origin) return;', '')],
  ];
  const missed = [];
  for (const [name, m] of muts) {
    assert(m !== sw, `mutation "${name}" did not apply`);
    const p = await swBehaviour(m);
    if (!p.length) missed.push(name);
  }
  assert(missed.length === 0, `not caught: ${missed.join(', ')}`);
  return `${muts.length} mutations caught`;
});

(async () => {
  console.log('RESIL-ACCESS (R15, R16, R21, HSTS, Gemini removal, offline page)');
  for (const [name, fn] of queue) {
    try {
      const info = await fn();
      passed++;
      console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 800)}`);
    }
  }
  console.log(`\nRESIL-ACCESS: ${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
