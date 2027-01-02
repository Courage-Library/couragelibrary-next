import type { ReactNode } from "react";
import s from "../student-ui.module.css";
import a from "./player.module.css";

/**
 * UI-3 — the action bar of the answer player: at most one primary button (Check answer / Next question / Next wrong),
 * the rest secondary (Skip / Previous). `sticky` keeps it at the bottom of the screen in a focus route, where no other
 * bar is fixed there. The buttons are the student buttons (12 px radius, 48 px tall). No hooks.
 */
export function PlayerBar({ sticky = false, children }: { sticky?: boolean; children: ReactNode }) {
  return (
    <div className={sticky ? `${a.bar} ${a.barSticky}` : a.bar} data-player-bar="">
      {children}
    </div>
  );
}

export function BarButton({
  kind,
  onClick,
  disabled = false,
  children,
  data,
}: {
  kind: "primary" | "secondary";
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
  /** a data-player-action value for tests and screenshots */
  data?: string;
}) {
  return (
    <button type="button" className={kind === "primary" ? s.primary : s.secondary} onClick={onClick} disabled={disabled} data-student-button={kind} data-player-action={data}>
      {children}
    </button>
  );
}
