/**
 * RBAC-RB screenshot targets (owner mockup #127 approval): Settings › Team & roles as the fixture OWNER (fake Supabase,
 * data/owner-team.cjs — made-up people only). Phone 390 × 844 and desktop 1440 × 900 each:
 *   the 3 tabs (Members with a member's side panel, Roles, Activity), Add member (an account found, role picked), the role
 *   editor (a preset with locked owner-only rows; a new role), and the remove confirm.
 * Run: node scripts/fixtures/screenshots/run-screens.cjs --label after --build --data owner-team --targets targets-team.cjs --out <dir outside the repo>
 * Steps only open tabs / dialogs and type into fields; nothing is confirmed (the fake ignores writes anyway).
 */
'use strict';

const click = async (page, sel) => {
  await page.locator(sel).first().click();
  await page.waitForTimeout(300);
};

module.exports = {
  env: {},
  pages: [
    { name: 'team-members', path: '/admin/team', signedIn: true, steps: (page) => click(page, '[data-team-row="member"] button >> nth=1') },
    {
      name: 'team-add-member',
      path: '/admin/team',
      signedIn: true,
      steps: async (page) => {
        await click(page, '[data-team-add]');
        await page.fill('#team-add-email', 'tanvi.rao@example.test');
        await click(page, '[data-team-find]');
        await page.waitForSelector('[data-team-find-result]');
        await page.selectOption('#team-add-role', { label: 'Staff' });
      },
    },
    {
      name: 'team-add-refused',
      path: '/admin/team',
      signedIn: true,
      steps: async (page) => {
        await click(page, '[data-team-add]');
        await page.fill('#team-add-email', 'qa.tester@example.test');
        await click(page, '[data-team-find]');
        await page.waitForSelector('[data-team-find-result]');
      },
    },
    { name: 'team-remove-confirm', path: '/admin/team', signedIn: true, steps: async (page) => { await click(page, '[data-team-row="member"] button >> nth=1'); await click(page, '[data-team-remove]'); } },
    { name: 'team-roles', path: '/admin/team?tab=roles', signedIn: true },
    { name: 'team-role-editor', path: '/admin/team?tab=roles', signedIn: true, steps: (page) => click(page, '[data-team-role-row="preset"] >> nth=1') },
    {
      name: 'team-role-locked',
      path: '/admin/team?tab=roles',
      signedIn: true,
      steps: async (page) => {
        await click(page, '[data-team-role-row="preset"] >> nth=1');
        await page.locator('[data-team-area="money"]').scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
      },
    },
    { name: 'team-role-new', path: '/admin/team?tab=roles', signedIn: true, steps: async (page) => { await click(page, '[data-team-new-role]'); await page.fill('#team-role-name', 'Current affairs desk'); } },
    { name: 'team-role-archived', path: '/admin/team?tab=roles', signedIn: true, steps: (page) => click(page, '[data-team-role-row="custom"] >> nth=1') },
    { name: 'team-activity', path: '/admin/team?tab=activity', signedIn: true },
  ],
};
