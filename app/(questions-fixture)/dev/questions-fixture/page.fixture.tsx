import { notFound } from "next/navigation";
import { QuestionsFixture, type FixtureScreen } from "./questions-fixture-client.fixture";
import { FixtureAdminShell } from "./shell.fixture";

/**
 * ADMIN-UX-11 screenshot fixture: the REAL Questions screens (Bank + side panel, Add questions › Type / Generate / Bulk
 * import, Review + panel) with made-up data, for the owner's screenshots — WITHOUT any sign-in, session or Supabase call.
 * Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every row is invented (fake ids, no people); buttons that submit call the real server actions,
 *     which refuse without an admin session (nothing can change)
 * ?screen= bank (default) | panel | type | generate | bulk1 | bulk2 | bulk3 | bulk4 | bulk5 | bulk6 | bulk7 | bulk8 | bulk9 | bulk10 | bulk11 | bulk12 | bulk13 | bulk14 | bulk15 | review | review-panel | review-set | review-set-panel | review-slow | review-skeleton | review-staff | review-staff-panel
 * &shell=1 puts the real admin shell (sidebar, top bar, its one scroller) around the screen
 */
export const dynamic = "force-dynamic";

const SCREENS: FixtureScreen[] = ["bank", "panel", "type", "generate", "bulk1", "bulk2", "bulk3", "bulk4", "bulk5", "bulk6", "bulk7", "bulk8", "bulk9", "bulk10", "bulk11", "bulk12", "bulk13", "bulk14", "bulk15", "review", "review-panel", "review-set", "review-set-panel", "review-slow", "review-skeleton", "review-staff", "review-staff-panel"];

export default async function QuestionsFixturePage({ searchParams }: { searchParams: Promise<{ screen?: string; shell?: string }> }) {
  if (process.env.APP_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { screen, shell } = await searchParams;
  const s = SCREENS.find((x) => x === screen) ?? "bank";
  const page = <QuestionsFixture screen={s} storage={process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""} />;
  return shell === "1" ? <FixtureAdminShell>{page}</FixtureAdminShell> : page;
}
