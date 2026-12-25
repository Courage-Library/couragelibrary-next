import { notFound, redirect } from "next/navigation";
import { parseSection } from "@/lib/settings/sections";
import { requireSettingsSession, settingsWindowPage } from "@/lib/settings/page";
import { SettingsWindow } from "./settings-window";
import { DangerZone } from "./danger-zone";

/**
 * ONBOARD-FIX-1 — what every Settings route renders: the full page (app/(site)/settings/[[...section]]/page.tsx) and the
 * popup over another page (app/(site)/@modal/(.)settings/page.tsx and …/[section]/page.tsx). One URL table
 * (lib/settings/sections.ts), one guard (lib/settings/page.ts: flag → 404, signed out → sign-in, before any read), one
 * window. Unknown sections are "not found"; /settings/avatar goes to the Profile page with Edit profile open.
 * A plain async function (not an async component): each page AWAITS it, so the guard runs inside the page itself.
 */
export async function renderSettings(section: readonly string[] | undefined, variant: "modal" | "page"): Promise<React.ReactElement> {
  const s = parseSection(section);
  if (s.kind === "notFound") notFound();
  const path = `/settings${section && section.length ? `/${section.join("/")}` : ""}`;
  if (s.kind === "redirect") {
    await requireSettingsSession(path);
    redirect(s.to);
  }
  const data = await settingsWindowPage(path);
  return <SettingsWindow data={data} variant={variant} initialCategory={s.category} arrival={s.popup} dangerZone={<DangerZone />} />;
}
