/**
 * ONBOARD-1 Phase C — the settings list (mockup: "each row shows its current value"). Pure: the desktop list beside every
 * sub-page and, later, the settings home (after PRIVACY-1 lands) read the same rows. Values never include the real name.
 */
import { STATES, type ListedExam } from "@/lib/onboarding/schema";
import { SETTINGS_COPY as C } from "@/content/settings";
import { ANIMAL_NAME, resolveAvatar } from "@/lib/settings/avatar";
import { minutesLabel } from "@/lib/settings/study-plan";

export type SettingsKey = "exams" | "language" | "studyPlan" | "about" | "avatar" | "username";
export type SettingsRow = { key: SettingsKey; label: string; value: string; href: string; lang?: "hi" };
export type SettingsGroup = { label: string; rows: SettingsRow[] };

export const SETTINGS_PATHS: Record<Exclude<SettingsKey, "language">, string> = {
  exams: "/settings/exams",
  studyPlan: "/settings/study-plan",
  about: "/settings/about",
  avatar: "/settings/avatar",
  username: "/settings/username",
};
/** the medium is still changed in the setup (the settings home moves it here later) */
export const LANGUAGE_HREF = "/onboarding";
export const SETTINGS_HOME = "/settings/profile";

export type SettingsRowInput = {
  picks: readonly string[];
  exams: readonly ListedExam[];
  language: "en" | "hi";
  dailyMinutes: number | null;
  qualification: string | null;
  homeState: string | null;
  avatarChoice: string | null;
  username: string | null;
};

export function examsValue(picks: readonly string[], exams: readonly ListedExam[]): string {
  const main = exams.find((e) => e.slug === picks[0]);
  if (!main) return C.exams.none;
  return picks.length > 1 ? `${main.title} +${picks.length - 1}` : main.title;
}

export function aboutValue(qualification: string | null, homeState: string | null): string {
  const q = qualification ? (C.about.qualifications as Record<string, string>)[qualification] : null;
  const s = homeState ? (STATES.find(([c]) => c === homeState)?.[0] ?? null) : null;
  return [q, s].filter(Boolean).join(" · ") || "Not added";
}

export function settingsGroups(i: SettingsRowInput): SettingsGroup[] {
  const av = resolveAvatar(i.avatarChoice, i.username);
  return [
    {
      label: C.nav.preparing,
      rows: [
        { key: "exams", label: C.nav.exams, value: examsValue(i.picks, i.exams), href: SETTINGS_PATHS.exams },
        { key: "language", label: C.nav.language, value: C.languageValue[i.language], href: LANGUAGE_HREF, ...(i.language === "hi" ? { lang: "hi" as const } : {}) },
        { key: "studyPlan", label: C.nav.studyPlan, value: i.dailyMinutes ? `${minutesLabel(i.dailyMinutes)} a day` : "Not set", href: SETTINGS_PATHS.studyPlan },
      ],
    },
    {
      label: C.nav.about,
      rows: [
        { key: "about", label: C.nav.aboutYou, value: aboutValue(i.qualification, i.homeState), href: SETTINGS_PATHS.about },
        { key: "avatar", label: C.nav.avatar, value: av.kind === "animal" ? ANIMAL_NAME[av.animal] : C.avatar.initials, href: SETTINGS_PATHS.avatar },
        { key: "username", label: C.nav.username, value: i.username ? `@${i.username}` : "Not set", href: SETTINGS_PATHS.username },
      ],
    },
  ];
}
