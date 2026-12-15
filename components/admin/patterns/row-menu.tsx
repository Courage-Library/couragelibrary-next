"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/components/ui/cn";

export interface RowMenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/**
 * ADMIN-UX-12 (owner design 148): the row's "⋯" menu (Edit / Make inactive… / Delete…). A named button
 * (aria-haspopup, aria-expanded), a menu positioned under it (absolute — never a fixed overlay), arrow keys, Escape
 * and a click outside close it and give focus back to the button.
 */
export function RowMenu({ label, items, triggerClass }: { label: string; items: RowMenuItem[]; /** ADMIN-UX-17: the button look outside a table row */ triggerClass?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not([disabled])")?.focus();
    const away = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not([disabled])") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") return e.preventDefault(), close();
    if (e.key === "ArrowDown") return e.preventDefault(), all[(i + 1) % all.length]?.focus();
    if (e.key === "ArrowUp") return e.preventDefault(), all[(i - 1 + all.length) % all.length]?.focus();
    if (e.key === "Tab") setOpen(false);
  };

  return (
    <div className="relative">
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        className={triggerClass ?? "focus-ring inline-flex size-10 items-center justify-center rounded-control text-fg-secondary hover:bg-ink-100"}
        data-row-menu=""
      >
        <MoreHorizontal aria-hidden="true" className="size-4" />
      </button>
      {open && (
        <div ref={menu} id={id} role="menu" aria-label={label} onKeyDown={onKey} className="absolute right-0 z-20 mt-1 min-w-[11rem] rounded-card border border-line bg-surface p-1 shadow-lg">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              disabled={it.disabled}
              onClick={() => {
                close(); // focus is back on the button, so a dialog opened from here returns to it
                it.onSelect();
              }}
              className={cn(
                "focus-ring flex min-h-10 w-full items-center rounded-control px-3 text-left text-[13px] font-semibold disabled:opacity-40",
                it.danger ? "text-danger-700 hover:bg-danger-50" : "text-fg hover:bg-ink-100",
              )}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
