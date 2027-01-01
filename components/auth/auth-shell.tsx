import type { ReactNode } from "react";
import { Archive, ClipboardCheck, SquarePen, type LucideIcon } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { AuthCarousel } from "@/components/auth/auth-carousel";

/**
 * AUTH-UX-1 (spec §2) — THE layout of every auth page (sign in, create account, forgot / reset password, confirm),
 * under the visitor header and above the footer (SIGNIN-REDESIGN-1: THE small auth footer on the four auth pages).
 *   ≥ 1024 px: 50 / 50 — the brand panel (band gradient, logo-mark watermark ≈ 12 % white) and the form column (max
 *              400 px, vertically centred)
 *   < 1024 px: SIGNIN-REDESIGN-1 — a compact rotating strip above the form; the form, 20 px side padding
 * SIGNIN-REDESIGN-1 Part 1: the default panel is THE rotating carousel (components/auth/auth-carousel.tsx); its card 1
 * is the AUTH-UX-1 promise — tagline, one sentence, three true features, "Free during early access." only while the
 * paywall switch is KNOWN to be off. The features are static and true (owner decision 3 — no current-affairs read on
 * auth pages, no daily-mock claim).
 */
type AuthFeature = "mocks" | "practice" | "mistake-vault";
/** UI-0b ICONS (decision 202): each feature's Lucide icon, outline, white on the band */
const FEATURE_ICON: Record<AuthFeature, LucideIcon> = { mocks: ClipboardCheck, practice: SquarePen, "mistake-vault": Archive };
export const AUTH_PANEL_FEATURES: ReadonlyArray<{ icon: AuthFeature; text: string }> = [
  { icon: "mocks", text: "Timed mock tests with full analysis" },
  { icon: "practice", text: "Practice by topic" },
  { icon: "mistake-vault", text: "Mistake Vault for smart revision" },
];
export const AUTH_PANEL_TAGLINE = "Learn smarter. Prepare independently.";
export const AUTH_PANEL_SENTENCE = "Prepare for government exams with mock tests, topic practice and a Mistake Vault that turns every wrong answer into revision.";
export const AUTH_EARLY_ACCESS = "Free during early access.";

/**
 * ADMIN-MFA-UX-1: `panel` (optional) replaces the panel's CONTENT (same frame, gradient and watermark; desktop only, no
 * carousel) — used only by /admin/mfa. Without it: the SIGNIN-REDESIGN-1 carousel (every other auth page passes no panel).
 */
export function AuthShell({ earlyAccess, children, panel, panelLabel }: { earlyAccess: boolean; children: ReactNode; panel?: ReactNode; panelLabel?: string }) {
  return (
    <div className="cl-auth" data-auth-shell="">
      <aside className={panel ? "cl-auth__panel" : "cl-auth__panel cl-auth__panel--carousel"} aria-label={panelLabel ?? "About Courage Library"} data-auth-panel="">
        {/* decoration: the logo mark as a ≈ 12 % white watermark */}
        {/* eslint-disable-next-line @next/next/no-img-element -- a static decorative SVG of the logo suite */}
        <img className="cl-auth__mark" src="/brand/courage-library-logo-suite/svg/mark-mono-white.svg" alt="" aria-hidden="true" width={420} height={420} />
        {panel ? (
          <div className="cl-auth__panel-in">{panel}</div>
        ) : (
          <AuthCarousel
            first={
              <>
                <p className="cl-auth__tag font-heading">{AUTH_PANEL_TAGLINE}</p>
                <p className="cl-auth__sentence">{AUTH_PANEL_SENTENCE}</p>
                <ul className="cl-auth__features">
                  {AUTH_PANEL_FEATURES.map((f) => (
                    <li key={f.icon} data-auth-feature={f.icon}>
                      <Icon icon={FEATURE_ICON[f.icon]} size={24} />
                      <span>{f.text}</span>
                    </li>
                  ))}
                </ul>
                {earlyAccess && (
                  <p className="cl-auth__note" data-auth-early-access="">
                    {AUTH_EARLY_ACCESS}
                  </p>
                )}
              </>
            }
          />
        )}
      </aside>
      <div className="cl-auth__main">
        <div className="cl-auth__col">{children}</div>
      </div>
    </div>
  );
}
