/**
 * MOCK-MEDIUM (migration 163; owner Step 0 approved 2026-12-09) — the language of a mock's paper. Pure (no I/O).
 *   - a mock has a medium "en" (English medium) / "hi" (Hindi medium), or none (null: every language is drawn, as before —
 *     e.g. SSC CGL). The database draws and guards it (fn_mock_medium_fits, MOCK_MEDIUM_MISMATCH); a LANGUAGE-subject
 *     section (English, Hindi paper) is drawn regardless of the medium (Q2 / Q5).
 *   - Q1: one mock per medium (an English-medium and a Hindi-medium mock are two mocks; ranking stays per mock, Q4).
 *   - Q3: the list's medium filter is preselected with the medium of the student's latest attempt on the exam, else the
 *     student's language preference; a signed-out visitor sees every mock.
 *   - the admin form: the medium is OPTIONAL (default none = today's behaviour); it is locked once the mock is built.
 */

export type Medium = "en" | "hi";
export type MediumFilter = Medium | "all";

export const MEDIA: readonly Medium[] = ["en", "hi"];

export const MEDIUM_LABEL: Record<Medium, string> = { en: "English medium", hi: "Hindi medium" };

/** "en" / "hi" (any case, spaces trimmed) → the medium; anything else (none, "", null) → null */
export function parseMedium(v: unknown): Medium | null {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return s === "en" || s === "hi" ? s : null;
}

export function mediumLabel(m: Medium | null | undefined): string | null {
  return m ? MEDIUM_LABEL[m] : null;
}

/** the filter is offered only when the list holds both an English-medium and a Hindi-medium mock */
export function mediaInList(mocks: ReadonlyArray<{ medium?: Medium | null }>): Medium[] {
  return MEDIA.filter((m) => mocks.some((x) => x.medium === m));
}

/** a mock shows under a filter when it has that medium or no medium at all (a no-medium mock suits every student) */
export function matchesMedium(mock: { medium?: Medium | null }, filter: MediumFilter): boolean {
  return filter === "all" || !mock.medium || mock.medium === filter;
}

/**
 * Q3: the medium of the latest attempt on this exam (its mock's medium, when it had one), else the language preference
 * ("en" / "hi"; "hinglish" or nothing → no preference), else every mock. Only a medium the list offers is preselected.
 */
export function preselectMedium(input: { latestAttemptMedium: Medium | null; languagePreference: string | null | undefined; offered: readonly Medium[] }): MediumFilter {
  if (input.offered.length < 2) return "all";
  if (input.latestAttemptMedium && input.offered.includes(input.latestAttemptMedium)) return input.latestAttemptMedium;
  const pref = parseMedium(input.languagePreference);
  if (pref && input.offered.includes(pref)) return pref;
  return "all";
}

/** the mock of the student's latest attempt (by start time; ties: the greater id), or null */
export function latestAttemptMockId(attempts: ReadonlyArray<{ id: string; mockTestId: string; startedAt: string | null }>): string | null {
  let best: { id: string; mockTestId: string; startedAt: string | null } | null = null;
  for (const a of attempts) {
    if (!a.startedAt) continue;
    if (!best || a.startedAt > (best.startedAt ?? "") || (a.startedAt === best.startedAt && a.id > best.id)) best = a;
  }
  return best ? best.mockTestId : null;
}

/** the mocks with their medium merged in (rows from the server read; a mock without a row keeps no medium) */
export function withMedia<T extends { id: string }>(mocks: readonly T[], rows: ReadonlyArray<{ id: string; medium: string | null }>): Array<T & { medium: Medium | null }> {
  const by = new Map(rows.map((r) => [r.id, parseMedium(r.medium)]));
  return mocks.map((m) => ({ ...m, medium: by.get(m.id) ?? null }));
}

/** the admin's MEDIUM_LOCKED / MOCK_MEDIUM_MISMATCH errors as a sentence (null when the error is neither) */
export function mediumErrorMessage(message: string | null | undefined): string | null {
  const m = message || "";
  if (/MEDIUM_LOCKED/.test(m)) return "The medium cannot change once the mock is built (its sections and questions are set).";
  if (/MOCK_MEDIUM_MISMATCH/.test(m)) return "A question in another language than the mock's medium was refused.";
  return null;
}
