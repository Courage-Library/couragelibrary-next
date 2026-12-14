import { notFound } from "next/navigation";
import { AdminUx8FixtureShell } from "./shell.fixture";

/**
 * ADMIN-UX-8 test fixture: the REAL admin top bar (path, search panel, avatar menu) and sidebar with made-up data — no
 * sign-in, session or Supabase call. A route only in a build made with EXAM_UX_FIXTURE=1, and a 404 on production anyway.
 * The search runs a stand-in that filters invented rows (no request). ?role=staff · ?label=1 (page crumb label) ·
 * ?recent=1 (seeds three Recent searches in this browser).
 */
export const dynamic = "force-dynamic";

export default async function AdminUx8FixturePage({ searchParams }: { searchParams: Promise<{ role?: string; label?: string; recent?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const sp = await searchParams;
  return <AdminUx8FixtureShell role={sp.role === "staff" ? "staff" : "admin"} label={sp.label === "1"} seedRecent={sp.recent === "1"} />;
}
