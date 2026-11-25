import { BRAND_DEPTH, BRAND_ICONS, type BrandIconName } from "@/lib/icons/brand-icon-data";

/** the six small-signature icons never render below 18 px (BRAND-ICONS-1; the same list as BRAND_ICON_MIN_18 in the
 *  client component — not imported from it: a server component cannot call a "use client" module's function) */
const MIN_18: readonly BrandIconName[] = ["practice", "mocks", "memory-lock", "mistake-vault", "results", "current-affairs"];

/**
 * LANDING-2: the brand icon in its IDLE form (outline triangle, currentColor; no gradient, no ids) as a SERVER
 * component — for public cached pages (landing "How it works", the footer's Prepare column) where the client
 * <BrandIcon> would only add JavaScript. Same masters (lib/icons/brand-icon-data.ts), same 24 grid / 1.75 stroke, the
 * same ≥ 18 px floor for the six small-signature icons. Decorative: aria-hidden.
 */
export function BrandIconStatic({ name, size = 20, className }: { name: BrandIconName; size?: number; className?: string }) {
  const shape = BRAND_ICONS[name];
  const px = MIN_18.includes(name) ? Math.max(18, size) : size;
  return (
    <svg
      className={className ? `cl-bi ${className}` : "cl-bi"}
      width={px}
      height={px}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-brand-icon={name}
      data-variant="idle"
    >
      {shape.outlines.map((d) => (
        <path key={d} d={d} />
      ))}
      {shape.depth && <path d={shape.depth.d} transform={shape.depth.transform} fill="none" stroke={BRAND_DEPTH.idleStroke} />}
      <path d={shape.triangle.d} transform={shape.triangle.transform} />
    </svg>
  );
}
