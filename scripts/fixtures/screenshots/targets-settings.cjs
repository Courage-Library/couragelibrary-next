/**
 * ONBOARD-FIX-1 Part A screenshot targets (owner 25 Dec 2026: "screenshots vs mockup v4 (phone + desktop, direct load AND
 * client navigation for /settings and /profile)"). The REAL pages as the fake student (fake Supabase, data/student.cjs,
 * 127.0.0.1 only): every Settings category, each popup, the delete flow steps, add-exam search, study time, language, the
 * avatar menu, the Profile page + Edit profile. Steps only open menus / popups and tick boxes; nothing is saved (no Save
 * button is pressed; the final "Delete account" is never pressed).
 * Each shot also records the visible shell landmarks (header / footer / main / bottom bar / avatar) to
 * <tmp>/cl-onboard-fix1-dom.json — the "one header, one footer, one avatar" proof for direct load AND client navigation.
 * Run: node scripts/fixtures/screenshots/run-screens.cjs --label after --build --targets targets-settings.cjs --out <dir outside the repo>
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const DOM_FILE = path.join(os.tmpdir(), 'cl-onboard-fix1-dom.json');
const PROD_ENV = { AGE_GATE_ENABLED: 'true', ONBOARDING_ENABLED: 'true', PRACTICE_ENABLED: 'true', PROFILES_ENABLED: 'true', MEMORY_LOCK_ENABLED: 'true', SUPPORT_TICKETS_ENABLED: 'true', PAYMENTS_ENABLED: 'false', PRO_ENABLED: 'false' };

async function landmarks(page, name, vp) {
  const n = await page.evaluate(() => {
    const vis = (sel) => [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden').length;
    return {
      url: location.pathname + location.search,
      header: vis('header'),
      footer: vis('footer'),
      main: vis('main'),
      bar: vis('nav.cl-ss__bar'),
      avatarToggle: vis('[data-account-toggle]'),
      settingsWindow: [...document.querySelectorAll('[data-settings-window]')].map((x) => x.getAttribute('data-settings-window')).join(','),
      openDialogs: document.querySelectorAll('dialog[open]').length,
    };
  });
  const all = fs.existsSync(DOM_FILE) ? JSON.parse(fs.readFileSync(DOM_FILE, 'utf8')) : {};
  all[`${name}-${vp}`] = n;
  fs.writeFileSync(DOM_FILE, JSON.stringify(all, null, 1));
}
const wait = (page, ms = 450) => page.waitForTimeout(ms);
const click = async (page, sel) => { await page.locator(sel).first().click(); await wait(page); };
/** a target: optional actions, then the landmark record */
const t = (name, p, actions = async () => {}) => ({ name, path: p, signedIn: true, steps: async (page, vp) => { await wait(page, 600); await actions(page, vp); await landmarks(page, name, vp); } });
const openMenu = (page) => click(page, '[data-account-toggle]');
const row = (r) => `[data-row="${r}"] button, button[data-row="${r}"], [data-row="${r}"]`;
const openRow = (page, r) => click(page, row(r));

module.exports = {
  env: PROD_ENV,
  pages: [
    // the avatar menu (one avatar = the animal; header → Profile; no language)
    t('menu', '/dashboard', openMenu),
    // direct loads
    t('settings-direct', '/settings'),
    t('settings-account', '/settings/account'),
    t('settings-preparation', '/settings/preparation'),
    t('settings-privacy', '/settings/privacy'),
    t('settings-billing', '/settings/billing'),
    t('settings-notifications', '/settings/notifications'),
    t('settings-help', '/settings/help'),
    t('profile-direct', '/profile'),
    // client navigation: from the dashboard through the avatar menu (the popup over the page; the Profile page in the shell)
    t('settings-clientnav', '/dashboard', async (page) => { await openMenu(page); await click(page, '[data-account-item="settings"]'); await wait(page, 1200); }),
    t('settings-clientnav-prep', '/dashboard', async (page) => { await openMenu(page); await click(page, '[data-account-item="settings"]'); await wait(page, 1200); await click(page, '[data-settings-cat="preparation"]'); }),
    t('profile-clientnav', '/dashboard', async (page) => { await openMenu(page); await click(page, '[data-account-item="who"]'); await wait(page, 1200); }),
    // popups
    t('popup-courage-id', '/settings/account', (page) => openRow(page, 'courage-id')),
    t('popup-password', '/settings/account', (page) => openRow(page, 'password')),
    t('popup-sign-out-all', '/settings/account', (page) => openRow(page, 'sign-out-all')),
    t('delete-1', '/settings/account', (page) => openRow(page, 'delete-account')),
    t('delete-1-answered', '/settings/account', async (page) => { await openRow(page, 'delete-account'); await click(page, '[data-popup="delete-account"] [role="radio"]'); }),
    t('delete-2', '/settings/account', async (page) => { await openRow(page, 'delete-account'); await click(page, '[data-popup="delete-account"] [role="radio"]'); await click(page, '[data-delete-next]'); }),
    t('delete-confirm', '/settings/account', async (page) => { await openRow(page, 'delete-account'); for (let i = 0; i < 4; i++) await click(page, '[data-delete-skip]'); }),
    t('delete-confirm-ticked', '/settings/account', async (page) => { await openRow(page, 'delete-account'); for (let i = 0; i < 4; i++) await click(page, '[data-delete-skip]'); await click(page, '[data-delete-tick]'); }),
    t('popup-exam-menu', '/settings/preparation', (page) => click(page, '[data-exam-menu]')),
    t('popup-add-exam', '/settings/exams'),
    t('popup-add-exam-search', '/settings/preparation', async (page) => { await click(page, '[data-add-exam]'); await page.fill('#add-exam-q', 'ssc'); await wait(page); }),
    t('popup-study-time', '/settings/study-plan'),
    t('popup-exam-dates', '/settings/preparation', (page) => openRow(page, 'exam-dates')),
    t('popup-language', '/settings/preparation', (page) => openRow(page, 'language')),
    t('popup-personal', '/settings/about'),
    t('popup-edit-profile', '/profile', (page) => click(page, '[data-edit-profile]')),
    t('popup-edit-profile-deeplink', '/settings/avatar'),
  ],
};
