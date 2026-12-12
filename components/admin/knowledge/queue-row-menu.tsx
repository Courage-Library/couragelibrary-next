"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { FileText, MoreHorizontal, Trash2 } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { btnIcon, menuItem } from "@/components/admin/exam-onboarding/exams-ui";

/**
 * ADMIN-UX-6: the Queue row's ⋯ menu — "Open" and, for drafts ONLY, "Delete draft…" (it only opens the confirm; it never
 * deletes by itself). The red bin beside every row is gone. Keyboard as the coverage ⋯ menu: Enter / Space / ↓ opens on
 * the first item, ↑ / ↓ / Home / End move, Esc closes and returns focus, Tab leaves.
 */
export function QueueRowMenu({ id, title, openHref, onDelete }: { id: string; title: string; openHref: string; onDelete: (() => void) | null }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const menuId = `queue-menu-${id}`;

  const items = () => Array.from(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  const place = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const height = panel.current?.offsetHeight ?? 120;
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
        aria-controls={open ? menuId : undefined}
        aria-label={`More actions for ${title}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        data-queue-menu=""
      >
        <MoreHorizontal aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <div
          ref={panel}
          id={menuId}
          role="menu"
          aria-label={`Actions for ${title}`}
          onKeyDown={onPanelKey}
          style={pos ? { top: pos.top, right: pos.right } : { visibility: "hidden" }}
          className="fixed z-40 w-[min(16rem,calc(100vw-1rem))] rounded-control border border-cl-line bg-cl-white p-1.5 text-left shadow-e2"
          data-queue-menu-panel=""
        >
          <Link role="menuitem" href={openHref} className={menuItem} onClick={() => close(false)}>
            <FileText aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
            <span>Open</span>
          </Link>
          {onDelete && (
            <>
              <hr className="my-1 border-cl-line" />
              <button
                role="menuitem"
                type="button"
                className={cn(menuItem, "text-danger-700")}
                onClick={() => {
                  close(false);
                  onDelete();
                }}
                data-queue-delete=""
              >
                <Trash2 aria-hidden="true" className="size-4 shrink-0" />
                <span>Delete draft…</span>
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
