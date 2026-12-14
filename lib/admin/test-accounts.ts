/**
 * ADMIN-UX-13 (item 149, owner 2026-12-14): THE test-account rule of the admin side — one definition, used by the Students
 * counts AND the Students list (and by ADMIN-UX-15, which rebases on it). Pure: no clients, no env (the offline gate
 * loads it).
 *
 * A test account is an e-mail on one of the test domains below (exact domain, case-insensitive). Anything else — a
 * gmail.com account, a missing e-mail — is a real account and is never hidden.
 *
 * NOT the same as isQaIdentity (lib/qa/fixtures.ts): that one is the narrower QA-identity rule behind the test-mode
 * payment guard, Pro e-mails and the refused-Google-delete check, and it stays unchanged (owner decision 1).
 */
export const TEST_ACCOUNT_DOMAINS = ["@courage-library.test", "@example.test", "@couragelibrary.internal"] as const;

export function isTestAccount(email: string | null | undefined): boolean {
  if (typeof email !== "string") return false;
  const e = email.trim().toLowerCase();
  return TEST_ACCOUNT_DOMAINS.some((d) => e.endsWith(d) && e.length > d.length);
}
