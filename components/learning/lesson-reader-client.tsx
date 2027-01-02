"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ReadingResult } from "@/app/(site)/learn/actions";
import { FOCUS_KEY } from "@/lib/learning/focus-mode";

/**
 * COURSE-UX-1 lesson reader — the small client islands (everything else is server-rendered):
 *   ReadingProgressBar  a transform-only bar (no layout shift) showing how far through the lesson the reader is; the same
 *                       scroll pass marks the current "On this page" section (aria-current=location — scroll-spy)
 *   ReadingTracker      the furthest block seen → the server (resume position; the LAST block = end reached), at most
 *                       one save every 15 s plus the end; resumes at the server-saved block on return
 *   FocusToggle         focus mode (R13): hides the outline and "On this page"; remembered on this device only
 *   (the phone outline sheet is a native popover on the server page — no client code; COURSE-POLISH-1)
 * Icons arrive as server-rendered nodes (no icon library in these islands: the lesson page keeps its JS budget).
 */


export function ReadingProgressBar() {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const article = document.querySelector<HTMLElement>("[data-lesson-blocks]");
      if (!article || !bar.current) return;
      const r = article.getBoundingClientRect();
      const total = r.height - window.innerHeight;
      const p = total <= 0 ? (r.top < window.innerHeight ? 1 : 0) : Math.min(1, Math.max(0, -r.top / total));
      bar.current.style.transform = `scaleX(${p})`;
      // scroll-spy: the last heading above the upper third of the screen is the current section
      let current = "";
      for (const h of document.querySelectorAll<HTMLElement>("[data-lesson-blocks] h2[id]")) if (h.getBoundingClientRect().top < window.innerHeight / 3) current = h.id;
      for (const a of document.querySelectorAll<HTMLElement>("[data-otp]")) {
        if (a.dataset.otp === current) a.setAttribute("aria-current", "location");
        else a.removeAttribute("aria-current");
      }
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-40 h-1 bg-transparent" data-reading-progress="">
      <div ref={bar} className="h-full origin-left bg-primary-700" style={{ transform: "scaleX(0)" }} />
    </div>
  );
}

/** ROUTE-HEADROOM-1 L2: `save` = the server action recordReadingAction, passed in by the server page (it checks the session
 * itself). It stays out of the effect deps, as the module import did: the same action id for the life of the page. */
export function ReadingTracker({ documentId, language, lastBlockId, resume, save }: { documentId: string; language: "en" | "hi"; lastBlockId: string | null; resume: boolean; save: (input: { documentId: string; language: string; blockId: string }) => Promise<ReadingResult> }) {
  useEffect(() => {
    const blocks = Array.from(document.querySelectorAll<HTMLElement>("[data-lesson-blocks] > [data-block-id]"));
    if (blocks.length === 0) return;
    const ids = blocks.map((b) => b.dataset.blockId as string);
    // resume at the server-saved block (only when arriving at the top, without an anchor)
    if (resume && lastBlockId && !window.location.hash && window.scrollY < 50) {
      const el = blocks[ids.indexOf(lastBlockId)];
      if (el && ids.indexOf(lastBlockId) > 0) el.scrollIntoView({ block: "start" });
    }
    let furthest = lastBlockId ? ids.indexOf(lastBlockId) : -1;
    let sent = furthest;
    let lastSent = 0;
    let endSent = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const send = () => {
      timer = null;
      if (furthest <= sent && !(furthest === ids.length - 1 && !endSent)) return;
      sent = furthest;
      lastSent = Date.now();
      if (furthest === ids.length - 1) endSent = true;
      void save({ documentId, language, blockId: ids[furthest] }).catch(() => null);
    };
    const schedule = () => {
      if (furthest === ids.length - 1 && !endSent) return send(); // the end is recorded at once
      if (timer) return;
      timer = setTimeout(send, Math.max(0, 15000 - (Date.now() - lastSent)));
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const i = ids.indexOf((e.target as HTMLElement).dataset.blockId as string);
          if (i > furthest) furthest = i;
        }
        if (furthest > sent || (furthest === ids.length - 1 && !endSent)) schedule();
      },
      { rootMargin: "0px 0px -20% 0px" },
    );
    blocks.forEach((b) => io.observe(b));
    const flush = () => {
      if (document.visibilityState === "hidden" && furthest > sent) send();
    };
    document.addEventListener("visibilitychange", flush);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", flush);
      if (timer) clearTimeout(timer);
    };
  }, [documentId, language, lastBlockId, resume]);
  return null;
}


export function FocusToggle({ rootId, icon }: { rootId: string; icon: ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(document.getElementById(rootId)?.dataset.focus === "on");
  }, [rootId]);
  const toggle = () => {
    const next = !on;
    setOn(next);
    const root = document.getElementById(rootId);
    if (root) root.dataset.focus = next ? "on" : "off";
    try {
      localStorage.setItem(FOCUS_KEY, next ? "on" : "off");
    } catch {
      /* private window: focus mode simply is not remembered */
    }
  };
  return (
    <button type="button" onClick={toggle} aria-pressed={on} className="focus-ring inline-flex min-h-12 items-center gap-2 rounded-control border border-line bg-surface px-3 text-body-sm font-medium text-fg hover:bg-ink-50" data-testid="focus-toggle">
      {icon}
      {on ? "Exit focus mode" : "Focus mode"}
    </button>
  );
}
