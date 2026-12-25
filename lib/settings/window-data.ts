/**
 * ONBOARD-FIX-1 (settings mockup v4) — everything the Settings window shows, read ONCE on the server for the session
 * user (lib/settings/page.ts) and handed to the window (a client component). Plain data only: no ids of other accounts,
 * the e-mail already masked, no real name except the student's own display name.
 */
import type { ExamLogo } from "@/lib/logos/exam-logo";
import type { DevicesView } from "@/lib/settings/devices";
import type { SignInMethods } from "@/lib/settings/nav";
import type { PlanExam } from "@/lib/settings/views";

export type WindowExam = { slug: string; title: string; status: "LIVE" | "SOON"; categoryName: string; logo: ExamLogo | null };

export type SettingsWindowData = {
  email: string;
  methods: SignInMethods;
  device: string;
  /** SIGNED-IN-DEVICES (189): the student's own sessions as labels (never a raw user agent); null = not available
   *  (189 not applied, or the read failed) → the card shows "This device" only */
  devices: DevicesView | null;
  username: string | null;
  usernameChangedAt: string | null;
  language: "en" | "hi";
  qualification: string | null;
  homeState: string | null;
  profilePublic: boolean;
  adultConfirmed: boolean;
  leaderboardOptIn: boolean;
  /** ONBOARDING_ENABLED: exams, study plan and language can be changed */
  onboarding: boolean;
  /** every listed exam (the Add an exam search), with its logo or null (initials tile) */
  exams: WindowExam[];
  /** the student's exams, [0] = main */
  picks: string[];
  dateLines: Record<string, string>;
  planExams: PlanExam[];
  minutes: number | null;
  today: string;
  reportHref: string;
  /** ONBOARD-FIX-1 Part B: the phone row works only with the v2 legal text (LEGAL_V2_DATE); off → "soon", no read */
  phoneEnabled: boolean;
  /** the student's own number ("+91…"), only when phoneEnabled */
  phone: string | null;
};
