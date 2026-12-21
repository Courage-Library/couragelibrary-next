import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY as C } from "@/content/settings";
import { SETTINGS_HOME, type SettingsGroup, type SettingsKey } from "@/lib/settings/nav";

/**
 * ONBOARD-1 Phase C (mockup approved 21 Dec 2026) — the frame of every settings sub-page. Phone: "← Settings" and the open
 * screen. Desktop: the settings list on the left (each row with its current value), the open screen on the right.
 * Design v3: cl-* tokens, 16 px cards, 48 px targets, no animation; the current row is marked by text + aria-current.
 */
export function SettingsFrame({ active, groups, children }: { active: SettingsKey; groups: SettingsGroup[]; children: React.ReactNode }) {
  return (
    <div className="min-h-[calc(100vh-4rem)] bg-cl-cloud px-4 py-6 sm:py-10" data-settings-page={active}>
      <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <nav aria-label={C.nav.label} className="hidden self-start rounded-card bg-cl-white p-3 shadow-e1 lg:block" data-settings-nav="">
          <Link href={SETTINGS_HOME} className="focus-ring flex min-h-12 items-center rounded-control px-3 text-sm font-semibold text-cl-charcoal hover:bg-cl-cloud">
            {C.nav.profile}
          </Link>
          {groups.map((g) => (
            <div key={g.label} className="mt-2">
              <p className="px-3 pb-1 pt-2 text-xs font-semibold text-cl-slate">{g.label}</p>
              <ul>
                {g.rows.map((r) => {
                  const on = r.key === active;
                  return (
                    <li key={r.key}>
                      <Link
                        href={r.href}
                        aria-current={on ? "page" : undefined}
                        className={cn("focus-ring flex min-h-12 items-center justify-between gap-3 rounded-control px-3 py-1.5 text-sm", on ? "bg-cl-blue-tint font-semibold text-cl-blue-text" : "text-cl-charcoal hover:bg-cl-cloud")}
                      >
                        <span className="min-w-0">{r.label}</span>
                        <span lang={r.lang} className={cn("shrink-0 text-right text-body-sm", on ? "text-cl-blue-text" : "text-cl-slate")}>
                          {r.value}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="w-full max-w-xl rounded-card bg-cl-white p-4 shadow-e1 sm:p-6">
          <Link href={SETTINGS_HOME} aria-label={C.backLabel} className="focus-ring -ml-2 mb-2 inline-flex min-h-12 items-center gap-1 rounded-control px-2 text-body-sm text-cl-slate hover:text-cl-charcoal lg:hidden">
            <ChevronLeft aria-hidden="true" className="size-4" />
            {C.back}
          </Link>
          {children}
        </div>
      </div>
    </div>
  );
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

export const btnPrimary =
  "focus-ring inline-flex min-h-12 w-full items-center justify-center rounded-control bg-cl-blue px-5 text-body font-semibold text-white hover:bg-cl-blue-hover disabled:cursor-not-allowed disabled:opacity-60";
export const btnSecondary =
  "focus-ring inline-flex min-h-12 w-full items-center justify-center rounded-control border border-cl-line bg-cl-white px-5 text-body font-semibold text-cl-charcoal hover:bg-cl-cloud disabled:cursor-not-allowed disabled:opacity-60";
export const chip = (on: boolean) =>
  cn("focus-ring min-h-12 rounded-control border px-4 text-sm", on ? "border-cl-blue bg-cl-blue-tint font-semibold text-cl-blue-text" : "border-cl-line text-cl-charcoal hover:bg-cl-cloud");

export { ChevronRight };
