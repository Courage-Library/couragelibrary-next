/**
 * CA-7.5 kill switch (owner decision D2, 28 Dec 2026): the scheduled Current Affairs sync runs only when BOTH switches
 * are on, and both are owner-only and OFF by default:
 *   1. the GitHub repository variable CA_SYNC_ENABLED (gates the schedule in .github/workflows/ca-sync.yml, and the
 *      workflow sends its value to the route in the X-CA-Sync-Switch header), and
 *   2. the Worker variable CA_SYNC_ENABLED, read here.
 * Only the exact string "true" turns either on; anything else (unset, "TRUE", "1", " true") is OFF. With either off,
 * POST /api/cron/ca-sync answers 200 { skipped: "SWITCH_OFF" } before it reads anything.
 *
 * CA-8.1 (30 Dec 2026) built the route and the workflow. Activation order (DEPLOY-BEFORE-ACTIVATE): verified deploy →
 * Worker variable → repository variable → a dry-run workflow_dispatch (docs/ops/CA_SYNC_RUNBOOK.md).
 */
export const CA_SYNC_SWITCH_ENV = 'CA_SYNC_ENABLED' as const;
/** The header that carries the repository variable's value from the workflow. */
export const CA_SYNC_REPO_SWITCH_HEADER = 'x-ca-sync-switch' as const;

/** The Worker switch alone (shown on the admin card). */
export function caSyncSwitchOn(env: Record<string, string | undefined> = process.env): boolean {
  return env[CA_SYNC_SWITCH_ENV] === 'true';
}

/** Both switches: the Worker variable AND the repository variable the workflow sent. */
export function caSyncBothSwitchesOn(env: Record<string, string | undefined>, repoSwitchHeader: string | null | undefined): boolean {
  return env[CA_SYNC_SWITCH_ENV] === 'true' && repoSwitchHeader === 'true';
}

/** True since CA-8.1: the scheduled route (POST /api/cron/ca-sync) and its workflow exist. */
export const CA_SCHEDULED_SYNC_BUILT = true as const;
