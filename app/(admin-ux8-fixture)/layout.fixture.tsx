import type { Metadata } from "next";
import "../(site)/admin/admin-buttons.css";

/**
 * ADMIN-UX-8 test fixture group — exists ONLY in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions);
 * never in a deployed build. The real admin top bar + sidebar with made-up data, for the owner's screenshots.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AdminUx8FixtureLayout({ children }: { children: React.ReactNode }) {
  return children;
}
