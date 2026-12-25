"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Bell, ChevronLeft, ChevronRight, CircleHelp, CreditCard, GraduationCap, Shield, User, X, type LucideIcon } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { HOME_PATH, SETTINGS_ROOT, categoryFromPath, categoryPath, isSettingsPath, type ArrivalPopup, type SettingsCategory } from "@/lib/settings/sections";
import { settingsCategories, type CategoryIcon } from "@/lib/settings/nav";
import type { SettingsWindowData } from "@/lib/settings/window-data";
import { AccountPane } from "./panes/account-pane";
import { PreparationPane } from "./panes/preparation-pane";
import { PrivacyPane } from "./panes/privacy-pane";
import { BillingPane, HelpPane, NotificationsPane } from "./panes/other-panes";

const ICONS: Record<CategoryIcon, LucideIcon> = { user: User, "graduation-cap": GraduationCap, shield: Shield, "credit-card": CreditCard, bell: Bell, "circle-help": CircleHelp };
const W = SETTINGS_COPY.window;
const DESKTOP = "(min-width: 1024px)";

/**
 * ONBOARD-FIX-1 (settings mockup v4, owner-approved 25 Dec 2026) — THE Settings window, in two places:
 *   variant "modal": opened from any page (the intercepting route app/(site)/@modal/(.)settings/…): a native modal
 *     <dialog> OVER that page — a window on desktop, full screen on phones. Esc, the cross or a tap outside close it and
 *     the page underneath is back (history back). It hides itself as soon as the URL leaves Settings (a link inside it).
 *   variant "page": a direct load, a refresh or a shared link of any /settings/* URL (app/(site)/settings/[[...section]]):
 *     the same window as the page, inside the app shell. Close goes back to the app (Home).
 * Categories left, the pane right (desktop); on phones the category list first, then the pane with "‹ Settings". Each
 * category has its own URL (/settings/<category>), switched with the History API: desktop REPLACES (one Back closes
 * Settings), phones PUSH (Back returns to the list). Every edit opens a popup (components/settings/popup.tsx).
 */
export function SettingsWindow({
  data,
  variant,
  initialCategory,
  arrival,
  dangerZone,
}: {
  data: SettingsWindowData;
  variant: "modal" | "page";
  initialCategory: SettingsCategory | null;
  arrival: ArrivalPopup | null;
  /** server-drawn (the PRIVACY-1 switch is read on the server): components/settings/danger-zone.tsx */
  dangerZone: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const pushed = useRef(0);
  // a deep link's popup (/settings/exams → Add an exam) opens once, on the URL it came with — not again on a later visit
  const firstPath = useRef(pathname);
  const dialog = useRef<HTMLDialogElement>(null);
  const here = isSettingsPath(pathname);
  const category = here ? categoryFromPath(pathname) : initialCategory;
  const shown: SettingsCategory = category ?? "account";

  const close = useCallback(() => {
    if (variant === "modal") {
      const n = pushed.current + 1;
      pushed.current = 0;
      if (n === 1) router.back();
      else window.history.go(-n);
      return;
    }
    const ref = document.referrer;
    if (ref && new URL(ref).origin === window.location.origin && window.history.length > 1) router.back();
    else router.push(HOME_PATH);
  }, [router, variant]);

  const go = (c: SettingsCategory | null) => {
    const href = c ? categoryPath(c) : SETTINGS_ROOT;
    const desktop = window.matchMedia(DESKTOP).matches;
    if (!desktop && c === null && pushed.current > 0) {
      pushed.current -= 1;
      window.history.back();
    } else if (!desktop && c !== null) {
      pushed.current += 1;
      window.history.pushState(null, "", href);
    } else window.history.replaceState(null, "", href);
  };

  useEffect(() => {
    const onPop = () => {
      pushed.current = Math.max(0, pushed.current - 1);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // the popup: open as a modal dialog while the URL is a Settings URL; the page behind does not scroll
  useEffect(() => {
    if (variant !== "modal") return;
    const d = dialog.current;
    if (!d) return;
    if (here && !d.open) d.showModal();
    if (!here && d.open) d.close();
    const html = document.documentElement;
    const before = html.style.overflow;
    if (here) html.style.overflow = "hidden";
    return () => {
      html.style.overflow = before;
    };
  }, [here, variant]);

  // the full page: Esc closes it too (a popup open on top gets the Esc instead)
  useEffect(() => {
    if (variant !== "page") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close, variant]);

  const cats = settingsCategories();
  const arrivalFor = (c: SettingsCategory) => (c === initialCategory && pathname === firstPath.current ? arrival : null);

  const win = (
    <div
      className={cn(
        "relative grid overflow-hidden bg-cl-cloud text-cl-charcoal lg:grid-cols-[230px_minmax(0,1fr)]",
        variant === "modal" ? "h-dvh w-full lg:h-[min(640px,calc(100dvh-56px))] lg:w-[min(940px,calc(100vw-56px))] lg:rounded-[20px] lg:shadow-e3" : "w-full lg:mx-auto lg:my-6 lg:min-h-[640px] lg:max-w-[940px] lg:rounded-[20px] lg:border lg:border-cl-line",
      )}
      data-settings-window={variant}
      data-settings-category={category ?? "list"}
    >
      <button type="button" onClick={close} aria-label={W.close} className="focus-ring absolute right-3.5 top-3.5 z-10 grid size-10 place-items-center rounded-[10px] bg-cl-fog/60 text-cl-charcoal hover:bg-cl-fog" data-settings-close="">
        <Icon icon={X} size={18} />
      </button>
      <nav aria-label={W.label} className={cn("overflow-auto border-cl-line bg-cl-white px-3 py-[22px] lg:block lg:border-r", category ? "max-lg:hidden" : "")} data-settings-nav="">
        <h2 className="mx-2.5 mb-4 font-heading text-h2 font-semibold">{W.title}</h2>
        <ul className="flex flex-col gap-0.5">
          {cats.map((c) => {
            const on = c.key === shown;
            return (
              <li key={c.key}>
                <a
                  href={c.href}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    go(c.key);
                  }}
                  aria-current={on && category !== null ? "page" : undefined}
                  className={cn(
                    "focus-ring flex min-h-12 w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left font-medium",
                    on ? "lg:bg-cl-blue-tint lg:font-semibold lg:text-cl-blue-text" : "",
                    "hover:bg-cl-cloud",
                  )}
                  data-settings-cat={c.key}
                >
                  <Icon icon={ICONS[c.icon]} size={18} />
                  <span className="flex-1">{c.label}</span>
                  {c.soon && <small className="text-caption font-normal text-cl-slate">{SETTINGS_COPY.soon}</small>}
                  <ChevronRight aria-hidden="true" className="size-[18px] text-cl-slate lg:hidden" />
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <section aria-labelledby={`pane-${shown}`} className={cn("overflow-auto px-4 pb-7 pt-[18px] lg:block lg:px-8 lg:pb-8 lg:pt-6", category ? "" : "max-lg:hidden")} data-settings-pane={shown}>
        <a
          href={SETTINGS_ROOT}
          onClick={(e) => {
            e.preventDefault();
            go(null);
          }}
          aria-label={W.backLabel}
          className="focus-ring mb-3.5 inline-flex min-h-11 items-center gap-1.5 rounded-control font-semibold text-cl-blue-text lg:hidden"
          data-settings-back=""
        >
          <Icon icon={ChevronLeft} size={18} />
          {W.back}
        </a>
        <div className="lg:pr-12">
          {shown === "account" && <AccountPane data={data} dangerZone={dangerZone} arrival={arrivalFor("account") === "courageId" ? "courageId" : null} />}
          {shown === "preparation" && <PreparationPane data={data} arrival={(["addExam", "studyTime"] as const).find((x) => x === arrivalFor("preparation")) ?? null} />}
          {shown === "privacy" && <PrivacyPane data={data} arrival={arrivalFor("privacy") === "personal" ? "personal" : null} />}
          {shown === "billing" && <BillingPane />}
          {shown === "notifications" && <NotificationsPane />}
          {shown === "help" && <HelpPane reportHref={data.reportHref} />}
        </div>
      </section>
    </div>
  );

  if (variant === "page") {
    return (
      <div className="lg:px-6" data-settings-page="">
        <h1 className="sr-only">{W.title}</h1>
        {win}
      </div>
    );
  }
  return (
    <dialog
      ref={dialog}
      aria-label={W.label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
      className="m-0 h-dvh max-h-none w-full max-w-none border-0 bg-transparent p-0 backdrop:bg-cl-charcoal/45 lg:m-auto lg:h-fit lg:w-fit"
      data-settings-modal=""
    >
      {here ? win : null}
    </dialog>
  );
}
