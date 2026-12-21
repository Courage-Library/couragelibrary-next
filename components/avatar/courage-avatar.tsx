import { useId } from "react";
import { ART_TRANSFORM, COURAGE_ANIMAL_ART, CUB_RING } from "@/lib/avatars/courage-animal-data";
import { ANIMAL_NAME, resolveAvatar, type ResolvedAvatar } from "@/lib/settings/avatar";
import { cn } from "@/components/ui/cn";

/**
 * ONBOARD-1 Phase C (decision 131) — THE Courage animal avatar: one component, the approved artwork (generated module, colours
 * unchanged), Cub stage only until levels exist (no stage label, no crown, the grey Cub ring). Initials when the student
 * chose them, or when the username carries no animal. Server- and client-safe (useId gives each drawing its own clip).
 */
export function CourageAvatar({
  choice,
  username,
  resolved,
  size = 56,
  className,
  decorative = false,
}: {
  choice?: unknown;
  username?: string | null;
  /** already resolved (the picker draws every option) */
  resolved?: ResolvedAvatar;
  size?: number;
  className?: string;
  /** true when a visible text next to it already names it */
  decorative?: boolean;
}) {
  const clip = `cl-av-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const r = resolved ?? resolveAvatar(choice, username);
  const label = r.kind === "animal" ? `${ANIMAL_NAME[r.animal]} avatar` : `Avatar with the initials ${r.text}`;
  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img" as const, "aria-label": label };

  if (r.kind === "initials") {
    return (
      <svg viewBox="0 -14 200 214" width={size} height={size * 1.07} className={cn("shrink-0", className)} {...a11y} data-avatar="initials">
        <circle cx="100" cy="100" r="88" className="fill-cl-blue-tint" />
        <text x="100" y="100" textAnchor="middle" dominantBaseline="central" className="fill-cl-blue-text font-heading font-semibold" fontSize={r.text.length > 1 ? 64 : 76}>
          {r.text}
        </text>
        <circle cx="100" cy="100" r="93" fill="none" stroke={CUB_RING} strokeWidth="4" />
      </svg>
    );
  }

  const art = COURAGE_ANIMAL_ART[r.animal];
  return (
    <svg viewBox="0 -14 200 214" width={size} height={size * 1.07} className={cn("shrink-0", className)} {...a11y} data-avatar={r.animal} data-stage="cub">
      <defs>
        <clipPath id={clip}>
          <circle cx="100" cy="100" r="88" />
        </clipPath>
      </defs>
      <circle cx="100" cy="100" r="88" fill={art.bg} />
      <g clipPath={`url(#${clip})`}>
        <g transform={ART_TRANSFORM}>
          {art.shapes.map(([Tag, attrs], i) => (
            <Tag key={i} {...attrs} />
          ))}
        </g>
      </g>
      <circle cx="100" cy="100" r="93" fill="none" stroke={CUB_RING} strokeWidth="4" />
    </svg>
  );
}
