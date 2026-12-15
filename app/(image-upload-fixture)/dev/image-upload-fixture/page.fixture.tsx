import { notFound } from "next/navigation";
import { ImageUploadFixture, type ImageFixtureScreen } from "./client.fixture";
import { fixtureResults } from "./store.fixture";

/**
 * CF-IMAGES-HEALTH screenshot fixture: the REAL logo drawer, brand panel and bulk importer images step, each with its
 * upload action swapped for a fixture action that runs the REAL server image pipeline on the chosen file and stores
 * NOTHING (no sign-in, session, Supabase, storage or database). Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth); the fixture actions refuse in both cases too
 *   - the results live in this local server's memory only (store.fixture.ts)
 * ?screen= logo (default) | brand | bulk
 */
export const dynamic = "force-dynamic";

const SCREENS: ImageFixtureScreen[] = ["logo", "brand", "bulk"];

export default async function ImageUploadFixturePage({ searchParams }: { searchParams: Promise<{ screen?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { screen } = await searchParams;
  const s = SCREENS.find((x) => x === screen) ?? "logo";
  return <ImageUploadFixture screen={s} results={[...fixtureResults.values()]} />;
}
