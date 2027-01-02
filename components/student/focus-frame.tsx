import Link from "next/link";
import type { ReactNode } from "react";
import "./student-ui.css";

/**
 * UI-0 FOUNDATION — the frame of a focus route (app/(focus): practice, Memory Lock and drill sessions; owner 31 Dec
 * 2026): no student shell, no visitor header, no footer — the question first. One way out: "Close" back to the hub the
 * session belongs to. A server component; reads no session (each page does its own checks).
 */
export function FocusFrame({ exitHref, exitLabel, children }: { exitHref: string; exitLabel: string; children: ReactNode }) {
  return (
    <div className="sui-focus" data-focus-frame="">
      <header className="sui-focus-top">
        <Link className="sui-exit" href={exitHref} aria-label={exitLabel} data-focus-exit="">
          <svg className="sui-exit-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
          <span>Close</span>
        </Link>
      </header>
      <main id="main-content" tabIndex={-1} className="sui-focus-main">
        {children}
      </main>
    </div>
  );
}
