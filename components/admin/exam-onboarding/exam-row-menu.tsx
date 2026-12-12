"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { BookOpen, ExternalLink, ImageIcon, MoreHorizontal } from "lucide-react";
import { ExamLogoDrawer } from "@/components/admin/exam-onboarding/exam-logo-override";
import type { ExamLogo } from "@/lib/logos/exam-logo";
import { btnIcon, menuItem } from "./exams-ui";

/**
 * ADMIN-UX-3: the ⋯ menu of one exam row — View student page ↗ (live exams only), Guides & sources · N, and for admins
 * Change logo (advanced) = the existing exam-logo drawer. Keyboard: Enter / Space / ↓ opens it on the first item,
 * ↑ / ↓ / Home / End move, Esc closes and returns focus to the button, Tab leaves it. The panel is fixed-positioned so
 * the table's horizontal scroller never clips it. Visibility is UI only: the logo actions authorize on the server.
 */
export function ExamRowMenu({
  exam,
  guidesHref,
  canEditLogos,
  currentOverride,
  onNotice,
}: {
  exam: { id: string; title: string; slug: string; isActive: boolean; bodyName: string; guides: number };
  guidesHref: string;
  canEditLogos: boolean;
  currentOverride: ExamLogo | null;
  onNotice: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [logoOpen, setLogoOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = `exam-menu-${exam.id}`;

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
  // focus the first item once the panel is placed (a visibility:hidden panel cannot take focus)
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
        aria-label={`More actions for ${exam.title}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKey}
        data-exam-menu=""
      >
        <MoreHorizontal aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="menu"
          aria-label={`Actions for ${exam.title}`}
          onKeyDown={onPanelKey}
          style={pos ? { top: pos.top, right: pos.right } : { visibility: "hidden" }}
          className="fixed z-40 w-[min(17rem,calc(100vw-1rem))] rounded-control border border-cl-line bg-cl-white p-1.5 text-left shadow-e2"
          data-exam-menu-panel=""
        >
          {exam.isActive && (
            <a role="menuitem" href={`/exams/${exam.slug}`} target="_blank" rel="noopener" className={menuItem} onClick={() => close(false)} data-exam-view="">
              <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
              <span>
                View student page <span aria-hidden="true">↗</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </span>
            </a>
          )}
          <Link role="menuitem" href={guidesHref} className={menuItem} onClick={() => close(false)} data-exam-guides="">
            <BookOpen aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
            <span>Guides &amp; sources · {exam.guides}</span>
          </Link>
          {canEditLogos && (
            <button
              role="menuitem"
              type="button"
              className={menuItem}
              onClick={() => {
                close(false);
                setLogoOpen(true);
              }}
              data-exam-logo-advanced=""
            >
              <ImageIcon aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
              <span>{currentOverride ? "Change logo (advanced) — uses its own logo" : "Change logo (advanced)"}</span>
            </button>
          )}
        </div>
      )}
      {canEditLogos && logoOpen && (
        <ExamLogoDrawer
          examId={exam.id}
          examTitle={exam.title}
          bodyName={exam.bodyName}
          current={currentOverride}
          onClose={() => {
            setLogoOpen(false);
            trigger.current?.focus();
          }}
          onDone={(m) => {
            setLogoOpen(false);
            onNotice(m);
          }}
        />
      )}
    </>
  );
}
