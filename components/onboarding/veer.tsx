/**
 * ONBOARD-1 Phase A: Veer, the Courage Library tiger cub — PLACEHOLDER art (mockup decision 127). The real character art
 * replaces only this file; every caller uses <Veer /> and nothing else. Static (no animation in Phase A).
 */
export function Veer({ size = 64, label }: { size?: number; label: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={label} className="shrink-0" data-veer="placeholder">
      <circle cx="16" cy="16" r="9" fill="var(--color-warning-500)" />
      <circle cx="48" cy="16" r="9" fill="var(--color-warning-500)" />
      <circle cx="16" cy="16" r="4" fill="var(--color-warning-100)" />
      <circle cx="48" cy="16" r="4" fill="var(--color-warning-100)" />
      <circle cx="32" cy="36" r="24" fill="var(--color-warning-400)" />
      <path d="M32 12v9M22 15l3 8M42 15l-3 8" stroke="var(--color-ink-900)" strokeWidth="3" strokeLinecap="round" />
      <ellipse cx="32" cy="46" rx="13" ry="10" fill="var(--color-warning-50)" />
      <circle cx="23" cy="34" r="3.2" fill="var(--color-ink-900)" />
      <circle cx="41" cy="34" r="3.2" fill="var(--color-ink-900)" />
      <ellipse cx="32" cy="42" rx="4" ry="3" fill="var(--color-ink-900)" />
      <path d="M27 48q5 4 10 0" stroke="var(--color-ink-900)" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}
