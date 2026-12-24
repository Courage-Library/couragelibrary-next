import Link from "next/link";
import { ChevronLeft, ChevronRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY as C } from "@/content/settings";
import { CATEGORY_PATHS, PROFILE_PATH, SETTINGS_ROOT, type CategoryLink, type SettingsCategory } from "@/lib/settings/nav";

/**
 * ONBOARD-1 Phase C v3 (owner 24 Dec 2026) — the Settings frame. Desktop: the category list on the left (Account,
 * Preparation, Privacy, Plan & billing, Notifications · soon, Help, Profile ↗), the open category or screen on the right as
 * grouped rows (current value + arrow). Phone: the category list is the Settings screen; a category or screen shows
 * "← Settings" (or "← Profile" for Edit profile). Design v3 tokens, 16 px cards, 48 px targets, no animation.
 */
export function SettingsColumns({
  active,
  categories,
  back = "settings",
  children,
}: {
  active: SettingsCategory | null;
  categories: CategoryLink[];
  /** phone "← Settings" (a category); a sub-page goes back to its category, Edit profile to the Profile page (all sizes) */
  back?: "settings" | "preparation" | "profile" | null;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-8 lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:gap-8 lg:px-8" data-settings-page={active ?? "screen"}>
      <nav aria-label={C.nav.label} className="hidden self-start lg:block" data-settings-nav="">
        <h2 className="mb-4 px-3 font-heading text-h2 font-semibold text-cl-charcoal">{C.nav.title}</h2>
        <ul className="flex flex-col gap-0.5">
          {categories.map((c) => {
            const on = c.key === active;
            return (
              <li key={c.key}>
                <Link
                  href={c.href}
                  aria-current={on ? "page" : undefined}
                  className={cn("focus-ring flex min-h-12 items-center gap-1.5 rounded-control px-3 text-body", on ? "bg-cl-blue-tint font-semibold text-cl-blue-text" : "font-medium text-cl-charcoal hover:bg-cl-cloud")}
                >
                  {c.label}
                  {c.soon && <span className="text-body-sm font-normal text-cl-slate">· {C.categories.soon.toLowerCase()}</span>}
                  {c.external && <ArrowUpRight aria-hidden="true" className="size-4 text-cl-slate" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="min-w-0 max-w-3xl">
        {back && (
          <Link
            href={BACK[back].href}
            aria-label={BACK[back].aria}
            className={cn("focus-ring -ml-2 mb-2 inline-flex min-h-12 items-center gap-1 rounded-control px-2 text-body-sm text-cl-slate hover:text-cl-charcoal", back === "settings" && "lg:hidden")}
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
            {BACK[back].label}
          </Link>
        )}
        {children}
      </div>
    </div>
  );
}

const BACK = {
  settings: { href: SETTINGS_ROOT, label: C.back, aria: C.backLabel },
  preparation: { href: CATEGORY_PATHS.preparation, label: C.categories.preparation, aria: `Back to ${C.categories.preparation}` },
  profile: { href: PROFILE_PATH, label: C.backProfile, aria: `Back to ${C.backProfile}` },
} as const;

/** The phone Settings screen: the categories as one card of rows, Profile in its own card */
export function CategoryList({ categories }: { categories: CategoryLink[] }) {
  const main = categories.filter((c) => c.key !== "profile");
  const profile = categories.filter((c) => c.key === "profile");
  return (
    <div className="flex flex-col gap-3" data-settings-categories="">
      <h1 className="px-1 font-heading text-h2 font-semibold text-cl-charcoal">{C.nav.title}</h1>
      <RowCard>
        {main.map((c) => (
          <RowLink key={c.key} href={c.href} label={c.label} value={c.value} />
        ))}
      </RowCard>
      <RowCard>
        {profile.map((c) => (
          <RowLink key={c.key} href={c.href} label={c.label} value={c.value} />
        ))}
      </RowCard>
    </div>
  );
}

/** A category's page title (h1) — on desktop the left column already says "Settings" */
export function CategoryTitle({ children }: { children: React.ReactNode }) {
  return <h1 className="mb-4 font-heading text-h2 font-semibold text-cl-charcoal">{children}</h1>;
}

export function SettingsSection({ id, title, sub, children }: { id: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="mb-7">
      <h2 id={id} className="font-heading text-h3 font-semibold text-cl-charcoal">
        {title}
      </h2>
      {sub ? <p className="mb-3 mt-1 text-body-sm text-cl-slate">{sub}</p> : <div className="mb-3" />}
      {children}
    </section>
  );
}

export function RowCard({ children }: { children: React.ReactNode }) {
  return <ul className="overflow-hidden rounded-card border border-cl-line bg-cl-white">{children}</ul>;
}

const ROW = "flex min-h-14 items-center gap-3.5 border-b border-cl-line px-4 py-3 last:border-b-0 sm:px-5";

/** One row that opens a screen: label, current value (and a small note), arrow */
export function RowLink({ href, label, value, note, danger, pill, lang, external }: { href: string; label: string; value?: string; note?: string; danger?: boolean; pill?: string; lang?: "hi"; external?: boolean }) {
  return (
    <li className="border-b border-cl-line last:border-b-0">
      <Link href={href} className={cn(ROW, "focus-ring border-b-0 hover:bg-cl-cloud")} {...(external ? { prefetch: false } : {})}>
        <RowText label={label} value={value} note={note} danger={danger} pill={pill} lang={lang} />
        <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-cl-slate" />
      </Link>
    </li>
  );
}

/** One row with its own control on the right (a switch, a choice, "Coming soon") */
export function Row({ label, value, note, danger, pill, trailing }: { label: string; value?: string; note?: string; danger?: boolean; pill?: string; trailing?: React.ReactNode }) {
  return (
    <li className={ROW}>
      <RowText label={label} value={value} note={note} danger={danger} pill={pill} />
      {trailing}
    </li>
  );
}

function RowText({ label, value, note, danger, pill, lang }: { label: string; value?: string; note?: string; danger?: boolean; pill?: string; lang?: "hi" }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-body-sm">
      <span className={cn("font-semibold", danger ? "text-danger-700" : "text-cl-charcoal")}>{label}</span>
      {value && (
        <span lang={lang} className="text-cl-slate">
          {value}
        </span>
      )}
      {pill && <span className="rounded-full bg-success-50 px-2.5 py-0.5 text-caption font-semibold text-success-700">{pill}</span>}
      {note && <span className="w-full text-caption text-cl-slate">{note}</span>}
    </span>
  );
}

export function SoonPill() {
  return <span className="shrink-0 rounded-full bg-cl-cloud px-2.5 py-0.5 text-caption font-semibold text-cl-slate">{C.comingSoon}</span>;
}

export function ScreenTitle({ id, title, sub }: { id: string; title: string; sub: string }) {
  return (
    <>
      <h1 id={id} className="font-heading text-h2 font-semibold text-cl-charcoal">
        {title}
      </h1>
      <p className="mb-3 mt-1.5 text-body-sm text-cl-slate">{sub}</p>
    </>
  );
}

/** a sub-page (My exams, Study plan, Edit profile screens) sits in one white card */
export function ScreenCard({ children }: { children: React.ReactNode }) {
  return <div className="w-full max-w-xl rounded-card border border-cl-line bg-cl-white p-4 sm:p-6">{children}</div>;
}

export const btnPrimary =
  "focus-ring inline-flex min-h-12 w-full items-center justify-center rounded-control bg-cl-blue px-5 text-body font-semibold text-white hover:bg-cl-blue-hover disabled:cursor-not-allowed disabled:opacity-60";
export const btnSecondary =
  "focus-ring inline-flex min-h-12 w-full items-center justify-center rounded-control border border-cl-line bg-cl-white px-5 text-body font-semibold text-cl-charcoal hover:bg-cl-cloud disabled:cursor-not-allowed disabled:opacity-60";
export const chip = (on: boolean) =>
  cn("focus-ring min-h-12 rounded-control border px-4 text-sm", on ? "border-cl-blue bg-cl-blue-tint font-semibold text-cl-blue-text" : "border-cl-line text-cl-charcoal hover:bg-cl-cloud");

export { ChevronRight, CATEGORY_PATHS };
