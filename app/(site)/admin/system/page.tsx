import React from "react";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { getAdminStudioSettings, STUDIO_SETTING_KEYS, DEFAULT_DAILY_REVIEW_GOAL } from "@/lib/admin/studio-settings";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { LibraryGalleryPanel } from "@/components/admin/settings/library-gallery-panel";
import { loadGallery } from "@/lib/media/site-media";
import { BrandPanel } from "@/components/admin/settings/brand-panel";
import { brandLogoFrom, squareMarkUrl } from "@/lib/brand/brand-rules";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";
import { MasteryRulesPanel } from "@/components/admin/settings/mastery-rules-panel";
import { getTopicMasterySettings } from "@/lib/admin/topic-mastery-settings";

export const dynamic = "force-dynamic";

export const revalidate = 0;

/**
 * Courage Studio — SETTINGS (decision #84, admin only, READ ONLY). Shows the Studio settings and where each value comes
 * from (a row in premium_system_configs, or the documented default). Changing a Studio value is an owner / migration
 * step. The brand, the library photos and (TOPIC-MASTERY-1b) the Topic mastery rules are edited here, each audited.
 */
async function currentBrand() {
  const { data } = await createAdminServerSupabaseClient().from("site_media").select("key, path, alt, width, height");
  const row = (k: string) => (data ?? []).find((r) => r.key === k) ?? null;
  const header = brandLogoFrom("brand_header_logo", row("brand_header_logo"));
  const footer = brandLogoFrom("brand_footer_logo", row("brand_footer_logo"));
  const mark = squareMarkUrl(row("brand_square_mark"), 192);
  return {
    ...(header ? { brand_header_logo: { src: header.src, alt: header.alt } } : {}),
    ...(footer ? { brand_footer_logo: { src: footer.src, alt: footer.alt } } : {}),
    ...(mark ? { brand_square_mark: { src: mark, alt: row("brand_square_mark")?.alt ?? "" } } : {}),
  };
}

export default async function AdminSettingsPage() {
  const ctx = await requireAdminPage({ permission: "system.view", path: "/admin/system" });
  const [s, mastery] = await Promise.all([getAdminStudioSettings(), getTopicMasterySettings()]);
  // exam names for EXAM_REQUIRES_BILINGUAL (the setting holds ids); an unreadable list shows the ids
  let bilingual = s.bilingualExamIds.join(", ");
  if (s.bilingualExamIds.length) {
    const { data } = await createAdminServerSupabaseClient().from("exams").select("id, title").in("id", s.bilingualExamIds);
    if (data?.length) bilingual = s.bilingualExamIds.map((id) => data.find((e) => e.id === id)?.title ?? id).join(", ");
  }
  const rows = [
    { key: STUDIO_SETTING_KEYS.goal, label: "Daily review goal", value: String(s.dailyReviewGoal), source: s.source.dailyReviewGoal, def: String(DEFAULT_DAILY_REVIEW_GOAL), help: "The Today mission and the focus review progress (1–200)." },
    { key: STUDIO_SETTING_KEYS.secondReviewer, label: "Require a second reviewer", value: s.requireSecondReviewer ? "On" : "Off", source: s.source.requireSecondReviewer, def: "Off", help: "When on, the admin who approved a question cannot also publish it. When off, a self-approve + publish is recorded in the audit log." },
    { key: STUDIO_SETTING_KEYS.bilingual, label: "Exams that require English + Hindi", value: s.bilingualExamIds.length ? bilingual : "None", source: s.source.bilingualExamIds, def: "none", help: "For a question in one of these exams, the Hindi / English auto check blocks approval. For every other exam it is a warning." },
  ];
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <StudioPageHeader
        title="Settings"
        description="Courage Studio settings below are read only here (values are changed by the owner). The brand images, the library photos for the home page and the topic mastery rules are managed here."
      />
      {/* HOME-1 (131): brand assets (admin only, audited); fresh read (not the cached one) */}
      <BrandPanel current={await currentBrand()} />
      {/* HOME-1 (130): the library photos on the home page (admin only, audited) */}
      <LibraryGalleryPanel photos={await loadGallery()} />
      {/* TOPIC-MASTERY-1b: the rules behind the students' topic statuses (adaptive.configure to edit; audited first) */}
      {mastery.ok ? (
        <MasteryRulesPanel
          key={`${mastery.updatedAt ?? "none"}-${mastery.rowEnabled}`}
          rules={mastery.rules}
          source={mastery.source}
          rowEnabled={mastery.rowEnabled}
          updatedAt={mastery.updatedAt}
          lastChangedAt={mastery.lastChangedAt}
          canEdit={ctx.can("adaptive.configure")}
        />
      ) : (
        <p role="alert" className="rounded-card border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-800" data-mastery-rules-error="">
          The topic mastery rules could not be read. Reload the page to try again.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {rows.map((r) => (
          <li key={r.key} className="rounded-card border border-line bg-surface p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-body font-semibold text-fg">{r.label}</h2>
              <p className="text-h3 font-bold tabular-nums text-fg">{r.value}</p>
            </div>
            <p className="mt-1 text-body-sm text-fg-secondary">{r.help}</p>
            <p className="mt-2 text-caption text-fg-secondary">
              {r.source === "setting" ? "Set in the settings table" : `Default (${r.def}) — no setting stored`} · key <code>{r.key}</code>
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
