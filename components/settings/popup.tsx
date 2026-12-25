"use client";

import { useEffect, useId, useRef } from "react";
import { X, type LucideIcon } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/components/ui/cn";

/**
 * ONBOARD-FIX-1 (settings mockup v4) — THE popup of Settings and Profile: every edit opens one, nothing navigates away.
 * A native modal <dialog> (focus stays inside, the page behind is inert, Esc closes it — only it, never the Settings
 * window behind it: the browser sends Esc to the top dialog). A centred card on desktop, a bottom sheet on phones.
 * Tapping outside or the cross closes it. The content mounts only while open, so each opening starts fresh.
 */
export function Popup({
  open,
  onClose,
  title,
  icon,
  titleLead,
  children,
  name,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  icon?: LucideIcon;
  /** something drawn before the title instead of an icon (an exam logo) */
  titleLead?: React.ReactNode;
  children: React.ReactNode;
  /** data-popup="<name>" (gates and screenshots find a popup by it) */
  name: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      data-popup={name}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={cn(
        "m-auto max-h-[calc(100dvh-40px)] w-[min(480px,calc(100%-40px))] overflow-visible rounded-[18px] border-0 bg-transparent p-0 text-left text-cl-charcoal backdrop:bg-cl-charcoal/45",
        "max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-full",
      )}
    >
      {open && (
        <div className="max-h-[inherit] overflow-auto rounded-[18px] bg-cl-white p-[22px] shadow-e3 max-sm:rounded-b-none">
          <div className="flex items-start gap-2">
            <h2 id={`${id}-t`} className="flex min-h-10 flex-1 items-center gap-2.5 font-heading text-h3 font-semibold leading-tight">
              {titleLead}
              {icon && <Icon icon={icon} size={20} />}
              {title}
            </h2>
            <button type="button" onClick={onClose} aria-label="Close" className="focus-ring -mr-2 -mt-1 grid size-10 shrink-0 place-items-center rounded-[10px] text-cl-slate hover:bg-cl-cloud hover:text-cl-charcoal" data-popup-close="">
              <Icon icon={X} size={18} />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** the line under a popup title */
export function PopupText({ children }: { children: React.ReactNode }) {
  return <p className="mb-3.5 mt-2 text-body-sm text-cl-slate">{children}</p>;
}

export function PopupActions({ children }: { children: React.ReactNode }) {
  return <div className="mt-[18px] flex flex-wrap justify-end gap-2.5">{children}</div>;
}
