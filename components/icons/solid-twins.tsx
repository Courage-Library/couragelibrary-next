/**
 * UI-0b ICONS (owner decision 202, 31 Dec 2026; active state = option B "outline → solid") — THE one file of solid
 * twins. Each twin is the Lucide icon itself (lucide-react 1.33, the exact paths; gate UI-ICONS-1 compares every path
 * with the installed package), split into a body (the outer shape, filled when solid) and holes (the inner strokes,
 * drawn in the surface colour when solid, so they stay readable). Outline by default: it is then the same drawing as
 * the Lucide component (24 grid, 2 px stroke, round caps and joins).
 *   nav     the student shell's sidebar / bottom bar / avatar sheet: outline, and solid on the current item only — the
 *           style comes from app/nav-student.css under aria-current="page" (no JavaScript; the shell's enhancer already
 *           moves aria-current after a client navigation, and the pop replays when it does)
 *   state   bookmark = saved, flame = today's streak done: pass solid for the "on" state
 * A server component: no "use client", no hooks, no ids. Decorative: aria-hidden (the link or button carries the name).
 * Only nav and state icons get a twin (rule 4); everything else stays a plain Lucide outline icon.
 */

export type TwinName = "house" | "square-pen" | "clipboard-check" | "book-open" | "newspaper" | "archive" | "bookmark" | "flame";

type Part = { kind: "path"; d: string; hole?: true } | { kind: "rect"; x: string; y: string; width: string; height: string; rx: string; ry?: string; hole?: true };

/** body parts first, then holes (holes paint over the filled body); order within each group as in Lucide */
export const TWINS: Record<TwinName, readonly Part[]> = {
  house: [
    { kind: "path", d: "M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" },
    { kind: "path", d: "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8", hole: true },
  ],
  "square-pen": [
    { kind: "path", d: "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" },
    { kind: "path", d: "M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z", hole: true },
  ],
  "clipboard-check": [
    { kind: "rect", x: "8", y: "2", width: "8", height: "4", rx: "1", ry: "1" },
    { kind: "path", d: "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" },
    { kind: "path", d: "m9 14 2 2 4-4", hole: true },
  ],
  "book-open": [
    { kind: "path", d: "M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z" },
    { kind: "path", d: "M12 5v16", hole: true },
  ],
  newspaper: [
    { kind: "path", d: "M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2" },
    { kind: "path", d: "M15 18h-5", hole: true },
    { kind: "path", d: "M18 14h-8", hole: true },
    { kind: "rect", x: "10", y: "6", width: "8", height: "4", rx: "1", hole: true },
  ],
  archive: [
    { kind: "rect", x: "2", y: "3", width: "20", height: "5", rx: "1" },
    { kind: "path", d: "M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8" },
    { kind: "path", d: "M10 12h4", hole: true },
  ],
  bookmark: [{ kind: "path", d: "M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z" }],
  flame: [{ kind: "path", d: "M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4" }],
};

export interface TwinIconProps {
  name: TwinName;
  /** 16 / 20 / 24 only (decision 202) */
  size: 16 | 20 | 24;
  /** state icons: the solid "on" form (nav icons never pass it — their solid form follows aria-current) */
  solid?: boolean;
  className?: string;
}

export function TwinIcon({ name, size, solid = false, className }: TwinIconProps) {
  const cls = ["cl-tw", solid ? "cl-tw--on" : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <svg
      className={cls}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-twin={name}
    >
      {TWINS[name].map((p, i) => {
        const c = p.hole ? "cl-tw__h" : "cl-tw__b";
        // the "on" state of a state icon needs no stylesheet: the fill / surface stroke are attributes
        const on = solid ? (p.hole ? { stroke: "var(--cl-tw-hole, var(--color-cl-white))" } : { fill: "currentColor" }) : {};
        return p.kind === "rect" ? <rect key={i} className={c} x={p.x} y={p.y} width={p.width} height={p.height} rx={p.rx} ry={p.ry} {...on} /> : <path key={i} className={c} d={p.d} {...on} />;
      })}
    </svg>
  );
}
