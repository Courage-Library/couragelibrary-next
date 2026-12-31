import Link from "next/link";
import type { ReactNode } from "react";
import s from "./student-ui.module.css";

/**
 * UI-0 FOUNDATION — the frame of a focus route (app/(focus): practice, Memory Lock and drill sessions; owner 31 Dec
 * 2026): no student shell, no visitor header, no footer — the question first. One way out: "Close" back to the hub the
 * session belongs to. A server component; reads no session (each page does its own checks).
 */
export function FocusFrame({ exitHref, exitLabel, children }: { exitHref: string; exitLabel: string; children: ReactNode }) {
  return (
    <div className={s.focus} data-focus-frame="">
      <header className={s.focusTop}>
        <Link className={s.exit} href={exitHref} aria-label={exitLabel} data-focus-exit="">
          <svg className={s.exitIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
          <span>Close</span>
        </Link>
      </header>
      <main id="main-content" tabIndex={-1} className={s.focusMain}>
        {children}
      </main>
    </div>
  );
}
