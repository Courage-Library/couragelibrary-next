/**
 * UI-0b ICONS screenshot targets (owner brief 1 Jan 2027): before / after at phone 360 and desktop 1440 (run with
 * --phone 360). Fake Supabase only (127.0.0.1, throwaway key, made-up student); production flags (the UI-0 set).
 *   - the active tab on each of the 4 tabs (Today, Practice, Mocks, Learn) — phone bar + sidebar
 *   - the avatar sheet (phone) and the sidebar's Current Affairs / Mistake Vault items (desktop)
 *   - the other places the brand icons were: dashboard cards, the plan list, sign-in panel, landing + footer
 *   - motion: the runner shoots with reduced motion; the "pop" target also reloads WITHOUT reduced motion and freezes
 *     the page's real CSS animations 60 ms in (the current twin mid-pop), then again WITH reduced motion (no animation:
 *     full size at once); each frame is saved next to the shots with the active twin's computed animation in motion.json
 * Run (heavy, outside the repo):
 *   node scripts/fixtures/screenshots/run-screens.cjs --label before --build --phone 360 --data student --targets targets-icons.cjs --out <dir>
 * Steps only open the avatar sheet or reload the page; nothing is written (the fake ignores writes anyway).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const PROD_ENV = {
  AGE_GATE_ENABLED: 'true',
  ONBOARDING_ENABLED: 'true',
  PRACTICE_ENABLED: 'true',
  PROFILES_ENABLED: 'true',
  MEMORY_LOCK_ENABLED: 'true',
  SUPPORT_TICKETS_ENABLED: 'true',
  PAYMENTS_ENABLED: 'false',
  PRO_ENABLED: 'false',
};

const sheet = async (page, vp) => {
  if (vp !== 'phone') return;
  await page.locator('[data-account-toggle]').first().click();
  await page.waitForTimeout(400);
};

// the current nav item's icon (phone bar on phones, sidebar on desktop) and its running animations
const ACTIVE = (vp) => (vp === 'phone' ? '[data-student-bar] [aria-current="page"] svg' : '.cl-ss__nav [aria-current="page"] svg');
async function frame(page, vp, motion, out, label) {
  await page.emulateMedia({ reducedMotion: motion });
  await page.reload({ waitUntil: 'load' });
  // freeze every running CSS animation 60 ms in (the pop lasts 220 ms), so the frame is repeatable
  const info = await page.evaluate((sel) => {
    const anims = document.getAnimations();
    for (const a of anims) {
      a.pause();
      a.currentTime = 60;
    }
    const el = document.querySelector(sel);
    const cs = el ? getComputedStyle(el) : null;
    return { icon: el ? el.getAttribute('data-twin') : null, animationName: cs && cs.animationName, animationDuration: cs && cs.animationDuration, transform: cs && cs.transform, running: el ? el.getAnimations().map((a) => a.animationName) : [] };
  }, ACTIVE(vp));
  const box = await page.locator(vp === 'phone' ? '[data-student-bar]' : '.cl-ss__side').first();
  await box.screenshot({ path: path.join(out.dir, `${out.name}-${vp}-${label}.png`) });
  return info;
}
const pop = async (page, vp, out) => {
  const normal = await frame(page, vp, 'no-preference', out, 'pop-60ms');
  const reduced = await frame(page, vp, 'reduce', out, 'reduced-60ms');
  const file = path.join(out.dir, 'motion.json');
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  all[`${out.name}-${vp}`] = { normal, reduced };
  fs.writeFileSync(file, JSON.stringify(all, null, 1));
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
};

// the nav itself as an element shot (full-page captures leave out the fixed phone bar): phone bar / desktop sidebar
const navShot = async (page, vp, out) => {
  const sel = vp === 'phone' ? '[data-student-bar]' : '.cl-ss__side';
  try {
    await page.locator(sel).first().screenshot({ path: path.join(out.dir, `${out.name}-${vp}-nav.png`), timeout: 8000 });
  } catch (e) {
    const info = await page.evaluate((s) => ({ url: location.pathname, found: document.querySelectorAll(s).length, shell: !!document.querySelector('[data-student-shell]') }), sel);
    console.log(`  nav shot skipped ${out.name}-${vp}: ${JSON.stringify(info)} ${String(e.message).split('\n')[0]}`);
  }
};

const s = (name, p, extra = {}) => ({ name, path: p, signedIn: true, ...extra });

module.exports = {
  env: PROD_ENV,
  pages: [
    s('icons-today', '/dashboard', { steps: navShot }),
    s('icons-practice', '/practice', { steps: navShot }),
    s('icons-mocks', '/mock-tests', { steps: navShot }),
    s('icons-learn', '/learn', { steps: navShot }),
    s('icons-sheet', '/dashboard', { steps: sheet, viewportOnly: true }),
    s('icons-mistakes', '/mistakes', { steps: navShot }),
    s('icons-current-affairs', '/current-affairs', { steps: navShot }),
    s('icons-plan', '/plan'),
    s('icons-pop', '/practice', { steps: pop, viewportOnly: true }),
    { name: 'icons-login', path: '/auth/login' },
    { name: 'icons-landing', path: '/' },
  ],
};
