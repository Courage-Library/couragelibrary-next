import type { LucideIcon } from "lucide-react";

/**
 * THE wrapper for Lucide interface icons (help, user, sign out, close, chevrons, arrows, search …). UI-0b ICONS (owner
 * decision 202): Lucide only, sizes 16 / 20 / 24, Lucide's own 2 px stroke with round caps and joins, aria-hidden by
 * default (the button or link carries the name). Nav and state icons with a solid form use components/icons/solid-twins.tsx.
 */
export interface IconProps {
  icon: LucideIcon;
  /** px: 16 / 20 / 24 (older off-size uses are counted by the UI-ICONS-1 ratchet and only go down) */
  size?: number;
  className?: string;
}

export function Icon({ icon: Glyph, size = 20, className }: IconProps) {
  return <Glyph size={size} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className} data-icon="" />;
}
