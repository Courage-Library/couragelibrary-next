"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { activeStudentKey } from "@/lib/nav/student-nav";
import { LANG_PREF_KEY, SIDEBAR_PREF_KEY } from "@/lib/ui/nav-prefs";

/**
 * NAV-1 Stage B — the student shell's only client code. It renders nothing visible; it enhances the server markup:
 *   - collapse toggle: <html data-sidebar="collapsed">, remembered in localStorage (applied before paint by the inline
 *     script in app/layout.tsx — no layout shift on reload)
 *   - avatar menu / sheet (native <details>; UI-0: the phone bar has no "More" sheet any more): focus moves in, Tab is
 *     trapped, Esc / outside click / overlay close it and focus returns to its toggle; a route change closes it; the page
 *     behind does not scroll while a phone sheet is open
 *   - the active item + the top-bar title after client-side navigation (a phone tab lists the keys that light it in
 *     data-student-keys, UI-0: Mistake Vault lights Today on phones)
 *   - language (spec §4, client-side only): a remembered हिंदी choice opens the Hindi version of a page that has one
 *     (an hreflang="hi" alternate in <head>); elsewhere the page stays English ("Hindi where available"). The choice is
 *     made in Settings › Preparation (ONBOARD-FIX-1: the menu's language buttons are gone, so is their handler)
 *   - UI-1 avatar drawer: on open, the drawer's facts load from a LAZY chunk (./drawer-facts, import() — not part of this
 *     first script); no read happens unless the student opens the drawer
 */
const FOCUSABLE = 'a[href], button:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* blocked storage: the choice applies to this page only */
    }
  },
};
const alternate = (lang: "en" | "hi") => document.querySelector<HTMLLinkElement>(`link[rel="alternate"][hreflang="${lang}"]`)?.href ?? null;

export function StudentNavEnhancer() {
  const ref = useRef<HTMLSpanElement>(null);
  const pathname = usePathname() ?? "/";
  const router = useRouter();

  // active item + title + close the account menu on a route change; apply the remembered language where a Hindi page exists
  useEffect(() => {
    const shell = ref.current?.closest("[data-student-shell]");
    if (!shell) return;
    const key = activeStudentKey(pathname);
    let title = "";
    shell.querySelectorAll<HTMLElement>("[data-student-key]").forEach((a) => {
      const on = !!key && (a.dataset.studentKeys ?? a.dataset.studentKey)!.split(",").includes(key);
      if (on) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
      if (on && !title && a.closest(".cl-ss__nav")) title = a.querySelector(".cl-ss__lbl")?.textContent ?? "";
    });
    const t = shell.querySelector<HTMLElement>("[data-student-title]");
    if (t) t.textContent = title;
    shell.querySelectorAll<HTMLDetailsElement>("[data-account-menu]").forEach((d) => (d.open = false));
    if (store.get(LANG_PREF_KEY) === "hi" && !/^\/hi(\/|$)/.test(pathname)) {
      const hi = alternate("hi");
      if (hi && new URL(hi).pathname !== pathname) router.replace(new URL(hi).pathname);
    }
  }, [pathname, router]);

  // sidebar collapse
  useEffect(() => {
    const shell = ref.current?.closest("[data-student-shell]");
    const btn = shell?.querySelector<HTMLButtonElement>("[data-sidebar-toggle]");
    if (!btn) return;
    const root = document.documentElement;
    const sync = () => {
      const collapsed = root.getAttribute("data-sidebar") === "collapsed";
      const label = collapsed ? btn.dataset.labelExpand ?? "Expand" : btn.dataset.labelCollapse ?? "Collapse";
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
      btn.setAttribute("aria-expanded", String(!collapsed));
    };
    const onClick = () => {
      const collapsed = root.getAttribute("data-sidebar") !== "collapsed";
      if (collapsed) root.setAttribute("data-sidebar", "collapsed");
      else root.removeAttribute("data-sidebar");
      store.set(SIDEBAR_PREF_KEY, collapsed ? "collapsed" : "expanded");
      sync();
    };
    sync();
    btn.addEventListener("click", onClick);
    return () => btn.removeEventListener("click", onClick);
  }, []);

  // avatar menu (desktop dropdown) / sheet (phone)
  useEffect(() => {
    const shell = ref.current?.closest("[data-student-shell]");
    const offs = (["account"] as const).map((kind) => {
      const d = shell?.querySelector<HTMLDetailsElement>(`[data-${kind}-menu]`);
      const toggle = shell?.querySelector<HTMLElement>(`[data-${kind}-toggle]`);
      const panel = shell?.querySelector<HTMLElement>(`[data-${kind}-panel]`);
      const backdrop = shell?.querySelector<HTMLElement>(`[data-${kind}-backdrop]`);
      if (!d || !toggle || !panel) return () => {};
      const focusables = () => [toggle, ...[...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0)];
      const close = (focus = true) => {
        d.open = false;
        if (focus) toggle.focus();
      };
      const onToggle = () => {
        document.documentElement.toggleAttribute("data-account-open", d.open);
        toggle.setAttribute("aria-expanded", String(d.open));
        // the first VISIBLE item (on desktop the sheet-only links are hidden); UI-1: the drawer's facts, lazily
        if (d.open) {
          focusables()[1]?.focus();
          import("./drawer-facts").then((m) => m.fillFacts(panel), () => {});
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (!d.open) return;
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        } else if (e.key === "Tab") {
          const list = focusables();
          const i = list.indexOf(document.activeElement as HTMLElement);
          if (e.shiftKey && i <= 0) {
            e.preventDefault();
            list.at(-1)?.focus();
          } else if (!e.shiftKey && i === list.length - 1) {
            e.preventDefault();
            list[0]?.focus();
          }
        }
      };
      const onDocDown = (e: PointerEvent) => {
        if (d.open && !d.contains(e.target as Node)) close(false);
      };
      const onBackdrop = () => close();
      toggle.setAttribute("aria-haspopup", "dialog");
      toggle.setAttribute("aria-expanded", "false");
      d.addEventListener("toggle", onToggle);
      d.addEventListener("keydown", onKey);
      backdrop?.addEventListener("click", onBackdrop);
      document.addEventListener("pointerdown", onDocDown);
      return () => {
        d.removeEventListener("toggle", onToggle);
        d.removeEventListener("keydown", onKey);
        backdrop?.removeEventListener("click", onBackdrop);
        document.removeEventListener("pointerdown", onDocDown);
        document.documentElement.removeAttribute("data-account-open");
      };
    });
    return () => offs.forEach((off) => off());
  }, []);

  return <span ref={ref} hidden data-student-nav-enhancer="" />;
}
