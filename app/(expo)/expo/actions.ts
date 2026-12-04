"use server";

import { cookies, headers } from "next/headers";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { feedbackStore } from "@/lib/expo/feedback-store.server";
import { beginFeedback, handleExpoFeedback, HONEYPOT_FIELD, type CookieJar, type SubmitResult } from "@/lib/expo/feedback";
import { logger } from "@/lib/logger";

/**
 * FEEDBACK-1 server actions for /expo scene 8 — thin wiring around lib/expo/feedback.ts (every rule lives there).
 * The client sends ONLY the form fields + ref; user_id comes from the session, the device id from the httpOnly cookie.
 */
async function jar(): Promise<CookieJar> {
  const store = await cookies();
  return { get: (n) => store.get(n)?.value, set: (n, v, o) => store.set(n, v, o) };
}

function clientIp(h: Headers): string {
  return (h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0] ?? "").trim().slice(0, 64);
}

/** scene 8 became visible: stamp the start time (signed, httpOnly) */
export async function beginExpoFeedback(): Promise<void> {
  try {
    beginFeedback({ env: process.env, now: () => new Date(), cookies: await jar() });
  } catch {
    // never surfaces: a missing stamp makes the submit ask the visitor to try again
  }
}

const FIELDS = ["visitor_role", "rating", "liked", "would_use", "comment", "ref", HONEYPOT_FIELD] as const;

export async function submitExpoFeedback(formData: FormData): Promise<SubmitResult> {
  const input: Record<string, unknown> = {};
  for (const f of FIELDS) {
    const v = formData.get(f);
    if (typeof v === "string") input[f] = v;
  }
  return handleExpoFeedback(input, {
    env: process.env,
    now: () => new Date(),
    cookies: await jar(),
    ip: clientIp(await headers()),
    userId: async () => {
      const sb = await createServerSupabaseClient();
      const { data } = await sb.auth.getUser();
      return data.user?.id ?? null;
    },
    store: feedbackStore,
    log: (reason) => logger.warn(reason, "expo-feedback"),
  });
}
