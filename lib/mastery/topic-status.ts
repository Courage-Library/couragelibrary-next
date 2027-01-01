import "server-only";

import { cache } from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { STATUSES, type TopicStatus } from "@/components/student/status-chip";
import { RAIL_STEPS, type RailState } from "@/components/student/topic-rail";

/**
 * TOPIC-MASTERY-1b — THE one way a page reads the signed-in student's per-topic status and topic-rail steps
 * (fn_topic_status, migration 197). Owner decisions 1 Jan 2027 (docs/ops/TOPIC_MASTERY_1B_STEP0.md §8):
 *
 * - FAILS CLOSED: signed out, an error, a thrown call, a wrong shape, an unknown status value or an id the function did
 *   not return → that topic is "unknown" with no steps and no numbers. Never a made-up status: StatusChip and TopicRail
 *   render nothing for it, and the caller keeps its own learned-only rail (D3).
 * - The student's own session client ONLY (auth.uid() inside the function = the student's own rows; anon and
 *   service_role cannot execute it). Never the service-role client.
 * - Cached per request (React cache on a key string): two parts of one page asking for the same topics make one call.
 * - At most 200 ids per call (the function's TOO_MANY_TOPICS limit): longer lists go in chunks.
 * - D2: status + steps + answered + accuracy. Accuracy is given only for a rated status (weak / improving / strong /
 *   mastered) — never for "not started" / "not enough data", where a percentage would claim more than the data says.
 * - Logs only the error code (no user id, no topic id).
 */

export type TopicMastery = {
  status: TopicStatus | "unknown";
  steps: RailState | null;
  /** distinct questions answered in the window (null when unknown) */
  answered: number | null;
  /** whole percent, only for a rated status (null otherwise) */
  accuracy: number | null;
};

export const UNKNOWN: Readonly<TopicMastery> = Object.freeze({ status: "unknown", steps: null, answered: null, accuracy: null });
export const MAX_IDS_PER_CALL = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RATED: ReadonlySet<string> = new Set(["weak", "improving", "strong", "mastered"]);

const unknownFor = (ids: readonly string[]) => new Map(ids.map((id) => [id, { ...UNKNOWN }] as [string, TopicMastery]));
const logFail = (code: string) => console.error(`[topic-status] fn_topic_status ${code}`);

/** one topic row of the function's answer → TopicMastery, or null when anything about it is not as 197 promises */
export function parseTopicRow(row: unknown): { id: string; value: TopicMastery } | null {
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.topic_id !== "string" || !UUID.test(r.topic_id)) return null;
  if (typeof r.status !== "string" || !(STATUSES as readonly string[]).includes(r.status)) return null;
  if (typeof r.steps !== "object" || r.steps === null) return null;
  const s = r.steps as Record<string, unknown>;
  const steps: RailState = {};
  for (const k of RAIL_STEPS) {
    const v = s[k];
    if (v !== true && v !== false && v !== null) return null;
    steps[k] = v;
  }
  const answered = typeof r.answered === "number" && Number.isInteger(r.answered) && r.answered >= 0 ? r.answered : null;
  if (answered === null) return null;
  const acc = typeof r.accuracy === "number" && Number.isInteger(r.accuracy) && r.accuracy >= 0 && r.accuracy <= 100 ? r.accuracy : null;
  const status = r.status as TopicStatus;
  return { id: r.topic_id.toLowerCase(), value: { status, steps, answered, accuracy: RATED.has(status) ? acc : null } };
}

/** the whole answer of one call → a map for the asked ids (every id present; anything not trustworthy is unknown) */
export function parseAnswer(data: unknown, asked: readonly string[]): Map<string, TopicMastery> {
  const out = unknownFor(asked);
  if (typeof data !== "object" || data === null) {
    logFail("BAD_SHAPE");
    return out;
  }
  const d = data as Record<string, unknown>;
  if (d.success !== true || d.code !== "OK") {
    logFail(typeof d.code === "string" ? d.code.slice(0, 32) : "NOT_OK");
    return out;
  }
  if (!Array.isArray(d.topics)) {
    logFail("BAD_SHAPE");
    return out;
  }
  const want = new Set(asked);
  for (const row of d.topics) {
    const p = parseTopicRow(row);
    if (p && want.has(p.id)) out.set(p.id, p.value);
  }
  return out;
}

/** the ids a caller may ask about: uuids only, lower case, de-duplicated, sorted (the cache key is stable) */
export function normaliseIds(ids: readonly unknown[]): string[] {
  return [...new Set(ids.filter((x): x is string => typeof x === "string" && UUID.test(x)).map((x) => x.toLowerCase()))].sort();
}

async function readKey(key: string): Promise<Map<string, TopicMastery>> {
  const ids = key ? key.split(",") : [];
  const out = unknownFor(ids);
  if (!ids.length) return out;
  try {
    const supabase = await createServerSupabaseClient();
    for (let i = 0; i < ids.length; i += MAX_IDS_PER_CALL) {
      const chunk = ids.slice(i, i + MAX_IDS_PER_CALL);
      try {
        const { data, error } = await supabase.rpc("fn_topic_status", { p_topic_ids: chunk });
        if (error) {
          logFail(typeof error.code === "string" && error.code ? error.code.slice(0, 16) : "ERROR");
          continue; // this chunk stays unknown
        }
        for (const [id, v] of parseAnswer(data, chunk)) out.set(id, v);
      } catch {
        logFail("THREW");
      }
    }
  } catch {
    logFail("NO_CLIENT"); // no session client: every id stays unknown
  }
  return out;
}

const readCached = cache(readKey);

/**
 * The signed-in student's status + rail steps for these topics. Every valid id asked for is in the map; anything the
 * database did not vouch for is "unknown". Never throws.
 */
export async function getTopicMastery(topicIds: readonly unknown[]): Promise<ReadonlyMap<string, Readonly<TopicMastery>>> {
  try {
    return await readCached(normaliseIds(topicIds).join(","));
  } catch {
    logFail("THREW");
    return unknownFor(normaliseIds(topicIds));
  }
}
