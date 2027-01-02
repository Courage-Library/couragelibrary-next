/**
 * ROUTE-HEADROOM-1 (owner D2/D3, 2 Jan 2027; allowed under decision 202 "Lucide only") — SERVER-DRAWN LUCIDE ICONS.
 *
 * Why: lucide-react 1.x marks its <Icon> "use client". So every server component that renders a lucide-react icon ships
 * Lucide's Icon (+ its class helper, about 0.5 KB gzip) to the browser as a client reference, even on a page with no
 * client icon at all. The icons below are the same Lucide icons, drawn by a plain module (no "use client", no hooks, no
 * context). A server page that imports only from here ships no icon code.
 *
 * The drawing and the markup are Lucide's own:
 *   - each node is the installed lucide-react icon's __iconNode, copied verbatim (same elements, attributes and keys);
 *   - the <svg> gets Lucide's default attributes, its class ("lucide lucide-<name> …", with Lucide's own merge rule) and
 *     its aria-hidden rule.
 * Gate UI-ICONS-1 IC-10 renders every icon here next to the installed lucide-react icon (react-dom/server) with the
 * prop sets the repo uses, and the HTML must be byte-identical. A lucide-react upgrade that changes a drawing fails the
 * gate until the copy is refreshed. IC-8 counts these icons' sizes like any Lucide import.
 *
 * Use (the approved pattern for server pages, CLAUDE.md "Icons on server pages"): a server component imports its icons
 * from "@/components/icons/server-lucide" instead of "lucide-react", with the same names and the same props (className,
 * aria-*, other svg attributes; no size / color / strokeWidth props: set the size with a size-N class). Add an icon by
 * copying its __iconNode from node_modules/lucide-react/dist/esm/icons/<name>.mjs. Client components, and shared
 * components they also import (ui/badge, ui/progress), keep importing lucide-react (gate ROUTE-HEADROOM-1 RH-7).
 */
import { createElement, type ComponentProps, type ReactElement } from "react";

type Node = readonly (readonly [string, Record<string, string>])[];
export type ServerLucideProps = Omit<ComponentProps<"svg">, "ref" | "children">;
export type ServerLucideIcon = ((props: ServerLucideProps) => ReactElement) & { displayName: string };

// lucide-react/dist/esm/defaultAttributes.mjs (the width / height / stroke / strokeWidth that Lucide's Icon writes again
// keep these values and this order when no size / color / strokeWidth prop is given)
const ATTRS = { xmlns: "http://www.w3.org/2000/svg", width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

// lucide-react/dist/esm/shared/src/utils/mergeClasses.mjs
const merge = (...c: (string | undefined)[]) => c.filter((x, i, a) => Boolean(x) && (x as string).trim() !== "" && a.indexOf(x) === i).join(" ").trim();

// lucide-react/dist/esm/shared/src/utils/hasA11yProp.mjs
const hasA11y = (p: object) => Object.keys(p).some((k) => k.startsWith("aria-") || k === "role" || k === "title");

function icon(name: string, displayName: string, node: Node): ServerLucideIcon {
  const C = ({ className, ...rest }: ServerLucideProps) =>
    createElement(
      "svg",
      { ...ATTRS, className: merge("lucide", merge(`lucide-${name}`, className)), ...(!hasA11y(rest) && { "aria-hidden": "true" }), ...rest },
      node.map(([tag, attrs]) => createElement(tag, attrs)),
    );
  C.displayName = displayName;
  return C;
}

// lucide-react 1.33 __iconNode values, verbatim (name = the icon file; the export = the lucide-react name this repo imports).
// Server components only: a client module never imports this file, not even through a shared component (gate
// ROUTE-HEADROOM-1 RH-7). In a browser bundle it would cost more than lucide-react, whose Icon is already shared.
// /*#__PURE__*/ on every icon keeps a bundle to the icons it draws (gate UI-ICONS-1 IC-10 checks the mark).
export const BookOpen = /*#__PURE__*/ icon("book-open", "BookOpen", [["path", { d: "M12 5v16", key: "1f6ucr" }], ["path", { d: "M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z", key: "1fyvmf" }]]);
export const Check = /*#__PURE__*/ icon("check", "Check", [["path", { d: "M20 6 9 17l-5-5", key: "1gmf2c" }]]);
export const CheckCircle2 = /*#__PURE__*/ icon("circle-check", "CircleCheck", [["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }], ["path", { d: "m9 12 2 2 4-4", key: "dzmm74" }]]);
export const ChevronLeft = /*#__PURE__*/ icon("chevron-left", "ChevronLeft", [["path", { d: "m15 18-6-6 6-6", key: "1wnfg3" }]]);
export const ChevronRight = /*#__PURE__*/ icon("chevron-right", "ChevronRight", [["path", { d: "m9 18 6-6-6-6", key: "mthhwq" }]]);
export const Circle = /*#__PURE__*/ icon("circle", "Circle", [["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }]]);
export const CircleDot = /*#__PURE__*/ icon("circle-dot", "CircleDot", [["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }], ["circle", { cx: "12", cy: "12", r: "1", key: "41hilf" }]]);
export const Clock = /*#__PURE__*/ icon("clock", "Clock", [["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }], ["path", { d: "M12 6v6l4 2", key: "mmk7yg" }]]);
export const Coins = /*#__PURE__*/ icon("coins", "Coins", [["path", { d: "M13.744 17.736a6 6 0 1 1-7.48-7.48", key: "bq4yh3" }], ["path", { d: "M15 6h1v4", key: "11y1tn" }], ["path", { d: "m6.134 14.768.866-.5 2 3.464", key: "17snzx" }], ["circle", { cx: "16", cy: "8", r: "6", key: "14bfc9" }]]);
export const Focus = /*#__PURE__*/ icon("focus", "Focus", [["circle", { cx: "12", cy: "12", r: "3", key: "1v7zrd" }], ["path", { d: "M3 7V5a2 2 0 0 1 2-2h2", key: "aa7l1z" }], ["path", { d: "M17 3h2a2 2 0 0 1 2 2v2", key: "4qcy5o" }], ["path", { d: "M21 17v2a2 2 0 0 1-2 2h-2", key: "6vwrx8" }], ["path", { d: "M7 21H5a2 2 0 0 1-2-2v-2", key: "ioqczr" }]]);
export const Lock = /*#__PURE__*/ icon("lock", "Lock", [["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2", key: "1w4ew1" }], ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4", key: "fwvmzm" }]]);
export const Plus = /*#__PURE__*/ icon("plus", "Plus", [["path", { d: "M5 12h14", key: "1ays0h" }], ["path", { d: "M12 5v14", key: "s699le" }]]);
export const RefreshCw = /*#__PURE__*/ icon("refresh-cw", "RefreshCw", [["path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", key: "v9h5vc" }], ["path", { d: "M21 3v5h-5", key: "1q7to0" }], ["path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", key: "3uifl3" }], ["path", { d: "M8 16H3v5", key: "1cv678" }]]);
export const X = /*#__PURE__*/ icon("x", "X", [["path", { d: "M18 6 6 18", key: "1bl5f8" }], ["path", { d: "m6 6 12 12", key: "d8bk6v" }]]);
