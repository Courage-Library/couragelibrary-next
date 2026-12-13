import { cn } from "@/components/ui/cn";

/**
 * ADMIN-UX-3 (Design System v2 on the v3 tokens): the class names of the /admin/exams list — 12 px control corners,
 * 16 px cards, 48 px targets, focus rings, ≥ 12 px text, colour transitions only. Status pills: Live green, Draft
 * neutral (no amber / yellow — BRAND-1 B-08). Setup chips: green when present, grey when missing.
 */
const BTN =
  "focus-ring inline-flex h-12 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control px-4 text-body-sm font-semibold transition-colors duration-120 ease-standard disabled:cursor-not-allowed";
export const btnPrimary = cn(BTN, "adm-btn-primary bg-cl-blue text-cl-white hover:bg-cl-blue-hover disabled:bg-cl-fog disabled:text-cl-slate");
export const btnSecondary = cn(BTN, "adm-btn-secondary border border-cl-line bg-cl-white text-cl-charcoal hover:bg-cl-cloud disabled:text-cl-slate");
export const btnIcon = cn(BTN, "adm-btn-secondary adm-btn-icon w-12 border border-cl-line bg-cl-white px-0 text-cl-charcoal hover:bg-cl-cloud");
export const card = "rounded-card border border-cl-line bg-cl-white";
export const field = "focus-ring h-12 rounded-control border border-cl-line bg-cl-white px-3 text-body-sm font-medium text-cl-charcoal";
export const menuItem =
  "focus-ring flex min-h-12 w-full items-center gap-3 rounded-badge px-3 py-2.5 text-left text-body-sm text-cl-charcoal transition-colors duration-120 ease-standard hover:bg-cl-cloud";

const PILL = "inline-flex items-center whitespace-nowrap rounded-badge border px-2.5 py-0.5 text-caption font-semibold";
export const pillLive = cn(PILL, "border-success-200 bg-success-50 text-success-800");
export const pillDraft = cn(PILL, "border-cl-line bg-cl-cloud text-cl-slate");

const CHIP = "inline-flex items-center whitespace-nowrap rounded-badge px-2 py-0.5 text-caption font-semibold";
export const chipOn = cn(CHIP, "bg-success-50 text-success-800");
export const chipOff = cn(CHIP, "bg-cl-cloud text-cl-slate");
