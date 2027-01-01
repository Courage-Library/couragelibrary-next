/**
 * TOPIC-MASTERY-1b screenshot targets: Settings (/admin/system) › Topic mastery rules as the fixture OWNER (fake Supabase,
 * data/mastery-rules.cjs — made-up values only). Phone and desktop each:
 *   the saved rules (values, source line, last change), and a refused edit (Weak above Strong: the form's own check,
 *   nothing is sent).
 * Run: node scripts/fixtures/screenshots/run-screens.cjs --label after --build --data mastery-rules --targets targets-mastery.cjs --out <dir outside the repo>
 */
'use strict';

const panel = '[data-mastery-rules]';

module.exports = {
  env: {},
  pages: [
    { name: 'mastery-rules-saved', path: '/admin/system', signedIn: true, steps: async (page) => { await page.locator(panel).scrollIntoViewIfNeeded(); }, el: panel },
    {
      name: 'mastery-rules-refused',
      path: '/admin/system',
      signedIn: true,
      el: panel,
      steps: async (page) => {
        const weak = page.locator(`${panel} [data-rule="weak_below"] input`);
        await weak.fill('80');
        await page.locator(`${panel} button[type="submit"]`).click();
        await page.waitForSelector(`${panel} [role="alert"]`);
      },
    },
  ],
};
