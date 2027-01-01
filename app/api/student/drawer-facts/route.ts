import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth/session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { loadDrawerFacts } from "@/lib/drawer/facts.server";
import { NO_FACTS } from "@/lib/drawer/facts";

/**
 * UI-1 avatar drawer — GET the signed-in student's own drawer facts (lib/drawer/facts.ts). Called only by the lazy
 * chunk when the drawer opens (components/nav/drawer-facts.ts), never by a page render. Read only; the caller's own
 * session (RLS); private, never cached. No session → 401; the session check itself failed → 503 with no facts (the
 * drawer keeps every fact hidden).
 */
export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "private, no-store" };

export async function GET() {
  const session = await getServerSession();
  if (session.state === "none") return NextResponse.json(NO_FACTS, { status: 401, headers: HEADERS });
  if (session.state === "error") return NextResponse.json(NO_FACTS, { status: 503, headers: HEADERS });
  try {
    const facts = await loadDrawerFacts(await createServerSupabaseClient(), session.user.id);
    return NextResponse.json(facts, { headers: HEADERS });
  } catch {
    return NextResponse.json(NO_FACTS, { status: 500, headers: HEADERS });
  }
}
