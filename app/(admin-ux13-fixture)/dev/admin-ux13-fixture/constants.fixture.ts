/** ADMIN-UX-13 fixture constants (shared by the server page and the client screens) — fixture route only */
export const FIXTURE_SCREENS = ["students", "library-pro", "tickets", "reports", "flags", "inbox-empty", "feedback", "feedback-expo"] as const;
export type FixtureScreen = (typeof FIXTURE_SCREENS)[number];
/** the fixture's "now": Mon 14 Dec 2026, 10:00 India time */
export const NOW = Date.parse("2026-12-14T10:00:00+05:30");
