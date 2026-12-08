/**
 * SECTION-CHOICE-GROUP (owner, Step 0 accepted 2026-12-06) — the ONE rule for "choose one" sections in a mock
 * (SSC GD: English OR Hindi). Pure (no I/O); used by the start (instructions page + startOrResumeAttempt), the player,
 * the scoring (submitTestAttempt), the result / review and the readiness check. The database enforces the same rule
 * (migration 161): fn_mock_build copies mock_sections.choice_group, trg_test_attempts_choice_check checks the choice at
 * insert, CHOICE_LOCKED forbids a change, fn_attempt_answer_writable refuses an answer outside the taken sections.
 *   - a mock section with choice_group NULL is a normal section: always taken
 *   - a group's members are alternatives: the student takes exactly ONE (chosen at every start; fixed for the attempt)
 *   - a member is available only when fully built (an empty one shows "not available yet" and cannot be chosen)
 *   - totals, score, review and the Mistake Vault count the TAKEN sections only; ranking is ONE cohort per mock (every
 *     alternative together — owner decision 2), so it is not split here
 */

export type ChoiceSection = {
  id: string;
  name: string;
  choiceGroup: string | null;
  required: number;
  built: number;
  subjectId?: string | null;
};

export type ChoiceMember = { id: string; name: string; available: boolean; subjectId: string | null };
export type ChoiceGroup = { key: string; label: string; members: ChoiceMember[] };

/** "English or Hindi" (the members in section order) */
export function choiceLabel(names: string[]): string {
  const n = names.filter(Boolean);
  if (n.length <= 1) return n[0] ?? "";
  return `${n.slice(0, -1).join(", ")} or ${n[n.length - 1]}`;
}

/** the mock's groups in section order; a member is available when it holds exactly its required questions */
export function choiceGroups(sections: ChoiceSection[]): ChoiceGroup[] {
  const out = new Map<string, ChoiceGroup>();
  for (const s of sections) {
    if (!s.choiceGroup) continue;
    const g = out.get(s.choiceGroup) ?? { key: s.choiceGroup, label: "", members: [] };
    g.members.push({ id: s.id, name: s.name, available: s.required >= 1 && s.built === s.required, subjectId: s.subjectId ?? null });
    out.set(s.choiceGroup, g);
  }
  return [...out.values()].map((g) => ({ ...g, label: choiceLabel(g.members.map((m) => m.name)) }));
}

export function hasChoice(sections: Array<{ choiceGroup: string | null }>): boolean {
  return sections.some((s) => Boolean(s.choiceGroup));
}

export type ChoiceResult = { ok: true; chosenIds: string[] | null } | { ok: false; code: "CHOICE_REQUIRED" | "CHOICE_INVALID"; message: string };

/**
 * The student's pick (group key → mock section id) checked against the mock: a mock without groups → chosenIds null
 * (any pick ignored); with groups → exactly one AVAILABLE member of every group, nothing else.
 */
export function resolveChoice(sections: ChoiceSection[], picked: Record<string, string> | null | undefined): ChoiceResult {
  const groups = choiceGroups(sections);
  if (groups.length === 0) return { ok: true, chosenIds: null };
  const p = picked ?? {};
  const ids: string[] = [];
  for (const g of groups) {
    const id = p[g.key];
    if (!id) return { ok: false, code: "CHOICE_REQUIRED", message: `Choose ${g.label} before you start.` };
    const m = g.members.find((x) => x.id === id);
    if (!m) return { ok: false, code: "CHOICE_INVALID", message: `Choose one of ${g.label}.` };
    if (!m.available) return { ok: false, code: "CHOICE_INVALID", message: `${m.name} is not available yet. Choose another section.` };
    ids.push(m.id);
  }
  const extra = Object.keys(p).filter((k) => !groups.some((g) => g.key === k));
  if (extra.length > 0) return { ok: false, code: "CHOICE_INVALID", message: "That choice does not belong to this mock." };
  return { ok: true, chosenIds: ids };
}

/** the form's radios: fields named "choice:<group key>" → { key: section id } */
export function parseChoiceForm(entries: Iterable<[string, unknown]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (!k.startsWith("choice:") || typeof v !== "string") continue;
    const key = k.slice("choice:".length);
    if (/^[a-z][a-z0-9_]{0,39}$/.test(key) && /^[0-9a-f-]{36}$/i.test(v)) out[key] = v;
  }
  return out;
}

/**
 * The sections an attempt TAKES: every normal section + the chosen members. null = the mock has no groups (every
 * section taken; callers keep their old behaviour exactly).
 */
export function takenSectionIds(sections: Array<{ id: string; choiceGroup: string | null }>, chosen: string[] | null | undefined): Set<string> | null {
  if (!hasChoice(sections)) return null;
  const c = new Set(chosen ?? []);
  return new Set(sections.filter((s) => !s.choiceGroup || c.has(s.id)).map((s) => s.id));
}

/** keeps the items of the taken sections (an item without a section is a normal one); null → unchanged */
export function filterTaken<T>(items: T[], sectionOf: (t: T) => string | null | undefined, taken: Set<string> | null): T[] {
  if (!taken) return items;
  return items.filter((t) => {
    const s = sectionOf(t);
    return !s || taken.has(s);
  });
}

/** the taken questions numbered 1..N in their order (a grouped mock only; null → unchanged) */
export function renumberTaken<T extends { questionOrder: number }>(questions: T[], taken: Set<string> | null): T[] {
  if (!taken) return questions;
  return [...questions].sort((a, b) => a.questionOrder - b.questionOrder).map((q, i) => ({ ...q, questionOrder: i + 1 }));
}

/**
 * The radio to preselect per group: the member whose subject the student chose last time (their latest earlier
 * attempt on this exam), when it is available; else nothing (the student must pick).
 */
export function preselectChoice(groups: ChoiceGroup[], lastChosenSubjectIds: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const g of groups) {
    for (const sid of lastChosenSubjectIds) {
      const m = g.members.find((x) => x.available && x.subjectId && x.subjectId === sid);
      if (m) {
        out[g.key] = m.id;
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- live tests / adaptive: fail closed (B-add-2)
/**
 * Live tests (live_test_events → live_test_instances → the live runner) and adaptive tests (adaptive_test_configs →
 * adaptive_attempt_states) do NOT understand choice groups yet: they would serve / score every alternative. Until they
 * do (docs/ops/BACKLOG.md "group support for live tests / adaptive"), every entry point of those paths REFUSES a mock
 * or a pattern that has a choice group — CHOICE_GROUP_UNSUPPORTED — through refuseChoiceGroups (lib/mocks/choice-guard.ts,
 * server-only: it reads with the admin client) on top of this pure rule. A read error refuses too (fail closed). The
 * database is the backstop: an attempt insert on a grouped mock without a choice is refused (CHOICE_REQUIRED, 161).
 */
export const CHOICE_GROUP_UNSUPPORTED = "CHOICE_GROUP_UNSUPPORTED" as const;
export type ChoiceUnsupportedFeature = "live test" | "adaptive test";
export type ChoiceUnsupported = { code: typeof CHOICE_GROUP_UNSUPPORTED; message: string };

/** pure: the refusal when the sections could not be read (fail closed) */
export function choiceGroupsUnreadable(feature: ChoiceUnsupportedFeature): ChoiceUnsupported {
  return {
    code: CHOICE_GROUP_UNSUPPORTED,
    message: `CHOICE_GROUP_UNSUPPORTED: the ${feature} could not check the mock's sections for "choose one" groups, so it was refused. Please try again.`,
  };
}

/** pure: a refusal when any row (mock_sections / pattern_sections) carries a choice group; else null */
export function choiceGroupsUnsupported(feature: ChoiceUnsupportedFeature, rows: ReadonlyArray<{ choice_group?: string | null } | null | undefined> | null | undefined): ChoiceUnsupported | null {
  if (!(rows ?? []).some((r) => Boolean(r?.choice_group))) return null;
  return {
    code: CHOICE_GROUP_UNSUPPORTED,
    message: `CHOICE_GROUP_UNSUPPORTED: this mock has "choose one" sections (for example English or Hindi), which a ${feature} does not support yet. Use a mock without choice groups.`,
  };
}
