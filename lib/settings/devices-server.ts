import "server-only";

import type { createServerSupabaseClient } from "@/lib/supabase/server";
import { parseSessions, type DevicesView } from "@/lib/settings/devices";

type SessionClient = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/**
 * SIGNED-IN-DEVICES (189): the session user's OWN sessions, through public.fn_my_sessions() on THEIR client (auth.uid()
 * inside; never the service role). The raw user agent stays in this function: parseSessions turns it into a label.
 * Nothing about the rows is ever logged (owner decision 6) — only a database error code. null = not available.
 */
export async function loadOwnDevices(supabase: SessionClient): Promise<DevicesView | null> {
  try {
    const { data, error } = await supabase.rpc("fn_my_sessions");
    if (error) {
      console.error("[settings] devices read failed", { code: error.code ?? null });
      return null;
    }
    return parseSessions(data, new Date());
  } catch {
    console.error("[settings] devices read failed", { code: "THROWN" });
    return null;
  }
}
