import type { Metadata } from "next";

/**
 * ONBOARD-1 test fixture group — exists ONLY in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions); never
 * in a deployed build. The page renders THE student shell itself (fake account, no session), so no extra wrapper here.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function OnboardingFixtureLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
