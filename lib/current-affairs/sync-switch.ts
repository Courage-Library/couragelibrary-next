/**
 * CA-7.5 kill switch (owner decision D2, 28 Dec 2026): the scheduled Current Affairs sync runs only when BOTH switches
 * are on, and both are owner-only and OFF by default:
 *   1. the GitHub repository variable CA_SYNC_ENABLED (gates the schedule in the 7.5b workflow), and
 *   2. the Worker variable CA_SYNC_ENABLED, read here (the 7.5b route answers "skipped" before any read when it is off).
 * Only the exact string "true" turns it on; anything else (unset, "TRUE", "1", " true") is OFF.
 *
 * 7.5a builds no scheduled route: the switch is only shown on the admin status card. Turning it on before 7.5b is
 * deployed changes nothing and is reported as a warning.
 */
export const CA_SYNC_SWITCH_ENV = 'CA_SYNC_ENABLED' as const;

export function caSyncSwitchOn(env: Record<string, string | undefined> = process.env): boolean {
  return env[CA_SYNC_SWITCH_ENV] === 'true';
}

/** False until 7.5b ships the scheduled route (POST /api/cron/ca-sync) and its workflow. */
export const CA_SCHEDULED_SYNC_BUILT = false as const;
