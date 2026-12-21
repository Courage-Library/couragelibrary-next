import { useId } from "react";

/**
 * DESIGN-V2-1 P2 — the LARGE Courage Coin (32 px and up: celebrations, the footer card, the expo), LOCKED 5 Dec 2026
 * (docs/design/coin/; DESIGN_LANGUAGE §8): rim, centre → face → edge face, cream triangle with a soft stamped shadow.
 * Its own file so pages that show only the small coin (components/coins/coin.tsx) do not ship the gradient (route
 * JS budgets ratchet down only). Colours from the coin rules in app/globals.css (.coin-icon__*); no outer glow.
 * Decorative: the words next to it carry the meaning.
 */
export function CoinIconLarge({ size = 48, className }: { size?: number; className?: string }) {
  const gid = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false" className={className ? `coin-icon ${className}` : "coin-icon"} data-coin-icon="large">
      <circle className="coin-icon__rim" cx="32" cy="32" r="30" />
      <defs>
        <radialGradient id={`clc-face-${gid}`} cx="45%" cy="38%" r="70%">
          <stop offset="0" className="coin-icon__stop-centre" />
          <stop offset=".7" className="coin-icon__stop-face" />
          <stop offset="1" className="coin-icon__stop-edge" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="26.5" fill={`url(#clc-face-${gid})`} />
      <path className="coin-icon__mark-shadow" d="M32 22 L40.5 36.5 L23.5 36.5 Z" strokeWidth="9" strokeLinejoin="round" transform="translate(0 1.4)" />
      <path className="coin-icon__mark-large" d="M32 22 L40.5 36.5 L23.5 36.5 Z" strokeWidth="9" strokeLinejoin="round" />
    </svg>
  );
}
