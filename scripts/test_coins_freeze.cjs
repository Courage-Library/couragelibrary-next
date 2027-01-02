#!/usr/bin/env node
/**
 * COINS-FREEZE (architect, 2026-10-26) — offline gate. No new coin awards from ANY path until F10.
 *   CF-01 flag COINS_ENABLED: on only for exactly "true" (default off)
 *   CF-02 app: the mock-completion reward returns 0 coins BEFORE the reward RPC while off (streak / badge still recorded)
 *   CF-03 app: live-test reward distribution and the ledger credit return before any RPC / wallet / ledger write
 *   CF-04 database (migration 112): the reward RPC returns frozen before any write; the accepted-answer and upvote
 *         rewards are removed; no notification promises coins
 *   CF-05 nothing deletes or rewrites existing coin rows (no DELETE / balance reset anywhere in the freeze)
 * Run: node scripts/test_coins_freeze.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    const info = fn();
    passed++;
    console.log(`  PASS  ${name}${info ? ' — ' + info : ''}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e && e.message ? e.message : e).slice(0, 600)}`);
  }
}
const assert = (c, m) => {
  if (!c) throw new Error(m || 'assertion failed');
};

const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  const out = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } });
  module._compile(out.outputText, filename);
};

test('CF-01 COINS_ENABLED: on only for exactly "true" (default off)', () => {
  const F = require(path.join(ROOT, 'lib/coins/flag.ts'));
  assert(F.isCoinsEnabled({}) === false && F.isCoinsEnabled({ COINS_ENABLED: '1' }) === false && F.isCoinsEnabled({ COINS_ENABLED: 'TRUE' }) === false && F.isCoinsEnabled({ COINS_ENABLED: 'true' }) === true);
});

test('CF-02 mock completion: 0 coins before the reward RPC while off', () => {
  const s = read('services/gamification.service.ts');
  const fn = s.slice(s.indexOf('static async awardMockCompletionReward('), s.indexOf('static async getStudentWallet('));
  const guard = fn.indexOf('if (!isCoinsEnabled()) {');
  const rpc = fn.indexOf('adminSb.rpc("fn_award_gamification_reward"');
  assert(guard > 0 && rpc > guard, 'guard before the RPC');
  const blk = fn.slice(guard, fn.indexOf('}\n', fn.indexOf('totalCoinsEarned: 0,', guard)));
  assert(/completionCoins: 0,/.test(blk) && /accuracyBonusCoins: 0,/.test(blk) && /streakCoins: 0,/.test(blk) && /totalCoinsEarned: 0,/.test(blk), 'zero coins returned');
});

test('CF-03 live-test rewards + ledger credit stop before any write', () => {
  const s = read('services/live-test-reward.service.ts');
  const d = s.slice(s.indexOf('static async distributeLiveEventRewards('));
  assert(d.indexOf('if (!isCoinsEnabled()) return') < d.indexOf('adminSb.rpc('), 'distribution');
  const c = s.slice(s.indexOf('private static async creditCoins('));
  assert(c.indexOf('if (!isCoinsEnabled()) return { ledgerId: null };') < c.indexOf('.from("coin_wallets")'), 'creditCoins');
});

test('CF-04 migration 112: reward RPC frozen before any write; discussion rewards removed; no coin promise', () => {
  const MIG = 'supabase/migrations/20261026000112_coins_freeze.sql';
  if (!fs.existsSync(path.join(ROOT, MIG))) return 'SKIP — 112 not in this tree';
  const sql = read(MIG);
  const parts = sql.split(/\n\n(?=CREATE OR REPLACE FUNCTION )/);
  const aw = parts.find((p) => p.includes('FUNCTION public.fn_award_gamification_reward('));
  assert(aw.indexOf("RETURN jsonb_build_object('success', true, 'coins_awarded', 0, 'frozen', true);") < aw.indexOf('INSERT INTO public.gamification_events'), 'frozen before writes');
  for (const f of ['fn_mark_accepted_answer', 'fn_vote_discussion_message']) {
    const p = parts.find((x) => x.includes(`FUNCTION public.${f}(`));
    assert(p && !/INSERT INTO public\.gamification_events/.test(p) && !/'REWARDED'/.test(p), `${f} still awards`);
  }
  assert(!/coins bonus/i.test(sql.replace(/^--.*$/gm, '')), 'a notification still promises coins');
});

test('CF-05 the freeze never deletes or resets existing coin data', () => {
  const sqlPath = 'supabase/migrations/20261026000112_coins_freeze.sql';
  const sql = fs.existsSync(path.join(ROOT, sqlPath)) ? read(sqlPath) : '';
  const code = [read('lib/coins/flag.ts'), sql].join('\n');
  assert(!/DELETE FROM public\.(coin_ledger|coin_wallets|gamification_events)|TRUNCATE|current_balance\s*=\s*0/i.test(code), 'deletes / resets');
});

test('CF-06 BRAND-3 fix 1: with COINS_ENABLED off NO coin UI renders (balance, earned lines, wallet / store links)', () => {
  // the flag reaches client components through ONE provider in the shell (default false = no coin UI)
  const ctx = read('lib/coins/flag-context.tsx');
  assert(/createContext\(false\)/.test(ctx), 'the client context defaults to no coin UI');
  const shell = read('components/shell/app-shell.tsx');
  assert(/<CoinsFlagProvider enabled=\{isCoinsEnabled\(\)\}>\{children\}<\/CoinsFlagProvider>/.test(shell) && /coins: isCoinsEnabled\(\),/.test(shell), 'shell provides the flag');
  // NAV-1 Stage B (re-pointed, rule kept and tightened): the student nav has NO Wallet / Rewards store link at all (owner:
  // avatar menu = spec + Admin + Billing + Study preferences); the top-bar balance is gone too (UI-0 FOUNDATION, owner 31 Dec 2026: no coin balance in the shell)
  const nav = read('lib/nav/student-nav.ts') + read('components/nav/student-shell.tsx');
  assert(!/"\/wallet"|"\/store"/.test(nav) && !/CoinBalance|coin-balance|lessonCoins/.test(read('components/nav/student-shell.tsx')) && /if \(!enabled \|\| n === null\) return null;/.test(read('components/nav/coin-balance.tsx')), 'wallet / store links hidden');
  for (const f of ['app/(site)/wallet/page.tsx', 'app/(site)/store/page.tsx']) {
    const s = read(f);
    // COURSE-UX-1 (decision #78 + owner exception 2026-11-03, lesson EARNING only): with COINS_LESSON_EARN on, the wallet shows the
    // balance + recent credits (own rows, no store); otherwise paused — both before any GamificationService read
    const earnOnly = f.endsWith('wallet/page.tsx') && /if \(!isCoinsEnabled\(\)\) return isLessonCoinsEarnEnabled\(\) \? <LessonCoinsWallet \/> : <CoinsPaused \/>;/.test(s)
      && !/GamificationService|reward_catalog|reward_claims/.test(read('components/coins/lesson-coins-wallet.tsx'));
    assert((earnOnly || /if \(!isCoinsEnabled\(\)\) return <CoinsPaused \/>;/.test(s)) && s.indexOf('if (!isCoinsEnabled())') < s.indexOf('GamificationService.'), `${f}: paused (or the earn-only wallet) before any coin data is read`);
  }
  // every coin-UI block (marked data-coin-ui) sits inside a flag check
  const GUARDED = {
    // UI-3: the server result page gets the switch from the page (isCoinsEnabled()); gated in full by UI3-PLAYER PL-2
    'components/assessment/result-view.tsx': /\{coinsEnabled && rewards && rewards\.totalCoinsEarned > 0 && \(/,
    'app/(site)/mock-tests/[id]/result/page.tsx': /coinsEnabled=\{isCoinsEnabled\(\)\}/,
    'components/gamification/streak-recovery-modal.tsx': /\{coinsEnabled && \(\s*<Link\s*href="\/store"/,
    'app/(site)/battles/[id]/arena-client.tsx': /\{coinsEnabled && \(/,
    'components/flashcards/flashcard-completion.tsx': /\{coinsEnabled && \(/,
    'components/mistakes/mistake-drill-result.tsx': /\{coinsEnabled && summary\.coins_awarded > 0 &&/,
    'components/live-test/live-test-result-client.tsx': /\{coinsEnabled && data\.reward && data\.reward\.totalCoins > 0 &&/,
    'app/(site)/performance/page.tsx': /\{isCoinsEnabled\(\) && evt\.coinsEarned !== undefined/,
  };
  for (const [f, rx] of Object.entries(GUARDED)) assert(rx.test(read(f)), `${f}: coin UI not behind the flag`);
  // UI-1 TODAY D2 / D7 (owner 1 Jan 2027): Today draws no coins, level or wallet link at all (not even behind the flag)
  const today = read('app/(site)/dashboard/page.tsx') + read('components/today/today-view.tsx');
  assert(!/\/wallet|\/store|data-coin-ui|isCoinsEnabled|useCoinsEnabled|coinsEnabled|CoinBalance|GamificationService/.test(today), 'Today: coin UI left');
  // UI-0 FOUNDATION (owner 31 Dec 2026): the mock hub's level / coins / badges card is gone — no coin UI there at all
  assert(!/\/wallet|data-coin-ui|useCoinsEnabled|coinsEnabled/.test(read('components/assessment/mock-test-dashboard-view.tsx')), 'mock hub: coin UI left');
  assert(!/earn CL Coins|earn coin rewards/i.test(read('components/assessment/mock-test-dashboard-view.tsx') + read('app/(site)/battles/page.tsx')), 'coin promise copy');
  return `${Object.keys(GUARDED).length} coin-UI sites gated; wallet / store paused; links hidden`;
});

console.log(`\nCOINS-FREEZE: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
