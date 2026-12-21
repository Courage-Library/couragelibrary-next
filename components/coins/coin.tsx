/**
 * DESIGN-V2-1 P2 — the SMALL Courage Coin (16–24 px: header chip, prices, "+20 coins"), LOCKED 5 Dec 2026
 * (docs/design/coin/; DESIGN_LANGUAGE §8): rim, flat face, plain white rounded triangle. The large coin (32 px and up,
 * gradient face) is components/coins/coin-large.tsx. Colours come from the coin rules in app/globals.css (.coin-icon__*),
 * the only place gold may live (BRAND-1 B-08). No outer glow. No class-merge helper here on purpose: it would add
 * tailwind-merge to pages that never loaded it (route JS budgets ratchet down only).
 * Decorative: the number next to it carries the meaning ("always icon + number").
 */
const cls = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export function CoinIcon({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false" className={cls("coin-icon", className)} data-coin-icon="small">
      <circle className="coin-icon__rim" cx="32" cy="32" r="30" />
      <circle className="coin-icon__face" cx="32" cy="32" r="26" />
      <path className="coin-icon__mark" d="M32 21 L42 38 L22 38 Z" strokeWidth="10" strokeLinejoin="round" />
    </svg>
  );
}

export function CoinChip({ amount, label, box = false, className }: { amount?: number | string; label?: string; box?: boolean; className?: string }) {
  return (
    <span className={cls("coin-chip", box && "coin-chip--box", className)} data-coin-chip="">
      <CoinIcon size={box ? 20 : 18} />
      {amount !== undefined && <span>{typeof amount === "number" ? amount.toLocaleString("en-IN") : amount}</span>}
      {label && <span>{label}</span>}
    </span>
  );
}
