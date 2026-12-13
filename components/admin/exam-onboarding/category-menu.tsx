"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ExternalLink, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { btnIcon, menuItem } from "@/components/admin/exam-onboarding/exams-ui";
import { cn } from "@/components/ui/cn";

/**
 * ADMIN-UX-5 (approved mockup section 1): the ⋯ menu of a category card — EXISTING actions only:
 *   - Edit name and address (admins; opens the existing drawer → saveCategoryAction)
 *   - View on student site ↗ (Live categories only: shown, with an active exam)
 *   - Delete category… (ADMIN-DATA-1: admins only, and only when the category has 0 exams and is not internal; opens the
 *     typed-address confirm → deleteCategoryAction, which repeats every check on the server)
 * Keyboard as the coverage ⋯ menu: Enter / Space / ↓ opens on the first item, ↑ / ↓ / Home / End move, Esc closes and
 * returns focus, Tab leaves. Renders nothing when it would be empty.
 */
export function CategoryMenu({ name, slug, live, onEdit, onDelete = null }: { name: string; slug: string; live: boolean; onEdit: (() => void) | null; onDelete?: (() => void) | null }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = `category-menu-${slug}`;

  const items = () => Array.from(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  const place = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const height = panel.current?.offsetHeight ?? 112;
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

  if (!onEdit && !live && !onDelete) return null;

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
        aria-label={`More actions for ${name}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKey}
        data-category-menu=""
      >
        <MoreHorizontal aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="menu"
          aria-label={`Actions for ${name}`}
          onKeyDown={onPanelKey}
          style={pos ? { top: pos.top, right: pos.right } : { visibility: "hidden" }}
          className="fixed z-40 w-[min(17rem,calc(100vw-1rem))] rounded-control border border-cl-line bg-cl-white p-1.5 text-left shadow-e2"
          data-category-menu-panel=""
        >
          {onEdit && (
            <button
              role="menuitem"
              type="button"
              className={menuItem}
              onClick={() => {
                close(false);
                onEdit();
              }}
              data-category-edit=""
            >
              <Pencil aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
              <span>Edit name and address</span>
            </button>
          )}
          {live && (
            <a role="menuitem" href={`/exams/${slug}`} target="_blank" rel="noopener" className={menuItem} onClick={() => close(false)} data-category-view="">
              <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-cl-slate" />
              <span>
                View on student site <span aria-hidden="true">↗</span>
                <span className="sr-only"> (opens in a new tab)</span>
              </span>
            </a>
          )}
          {onDelete && (
            <button
              role="menuitem"
              type="button"
              className={cn(menuItem, "text-danger-800")}
              onClick={() => {
                close(false);
                onDelete();
              }}
              data-category-delete=""
            >
              <Trash2 aria-hidden="true" className="size-4 shrink-0" />
              <span>Delete category…</span>
            </button>
          )}
        </div>
      )}
    </>
  );
}
