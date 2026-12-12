"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { ExternalLink, ListTree, MoreHorizontal, PauseCircle } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { btnIcon, menuItem } from "@/components/admin/exam-onboarding/exams-ui";

/**
 * ADMIN-UX-4: the ⋯ menu of the coverage header — View course on student site ↗ (live only), Open syllabus, and
 * Pause course… (live only; it only OPENS the confirm, it never pauses by itself). Keyboard as the /admin/exams row
 * menu: Enter / Space / ↓ opens on the first item, ↑ / ↓ / Home / End move, Esc closes and returns focus, Tab leaves.
 */
export function CourseMenu({
  exam,
  live,
  onPause,
}: {
  exam: { id: string; title: string; slug: string };
  live: boolean;
  onPause: (() => void) | null;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = "coverage-course-menu";

  const items = () => Array.from(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  const place = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const height = panel.current?.offsetHeight ?? 168;
    const below = r.bottom + 8 + height <= window.innerHeight;
    setPos({ top: below ? r.bottom + 8 : Math.max(8, r.top - 8 - height), right: Math.max(8, window.innerWidth - r.right) });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
    else setPos(null);
  }, [open, place]);
  useEffect(() => {
    if (open && pos && !panel.current?.contains(document.activeElement)) items()[0]?.focus();
  }, [open, pos]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !trigger.current?.contains(t)) close(false);
    };
    const onMove = () => close(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, close]);

  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" && !open) {
      e.preventDefault();
      setOpen(true);
    }
  };
  const onPanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") to(at + 1);
    else if (e.key === "ArrowUp") to(at - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(list.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") close(false);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={btnIcon}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`More actions for the ${exam.title} course`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKey}
        data-course-menu=""
      >
        <MoreHorizontal aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="menu"
          aria-label={`Actions for the ${exam.title} course`}
          onKeyDown={onPanelKey}
          style={pos ? { top: pos.top, right: pos.right } : { visibility: "hidden" }}
          className="fixed z-40 w-[min(18rem,calc(100vw-1rem))] rounded-control border border-cl-line bg-cl-white p-1.5 text-left shadow-e2"
          data-course-menu-panel=""
        >
          {live && (
            <a role="menuitem" href={`/exams/${exam.slug}/course`} target="_blank" rel="noopener" className={menuItem} onClick={() => close(false)} data-course-view="">
              <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
              <span>
                View course on student site <span aria-hidden="true">↗</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </span>
            </a>
          )}
          <Link role="menuitem" href={`/admin/syllabus?exam=${exam.id}`} className={menuItem} onClick={() => close(false)} data-course-syllabus="">
            <ListTree aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
            <span>Open syllabus</span>
          </Link>
          {live && onPause && (
            <>
              <hr className="my-1 border-cl-line" />
              <button
                role="menuitem"
                type="button"
                className={cn(menuItem, "text-danger-700")}
                onClick={() => {
                  close(false);
                  onPause();
                }}
                data-course-pause=""
              >
                <PauseCircle aria-hidden="true" className="size-4 shrink-0" />
                <span>Pause course…</span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
