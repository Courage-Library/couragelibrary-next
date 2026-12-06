// CF-MIGRATE-1: OpenNext adapter config for Cloudflare Workers (Next.js 15).
// ISR / fetch cache → KV (behind the per-colo regional cache); revalidateTag / revalidatePath → D1 tag cache;
// time-based ISR revalidation → Durable Object queue. KV instead of R2: R2 needs a payment method on the account.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import kvIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/kv-incremental-cache";
import { withRegionalCache } from "@opennextjs/cloudflare/overrides/incremental-cache/regional-cache";
import d1NextTagCache from "@opennextjs/cloudflare/overrides/tag-cache/d1-next-tag-cache";
import doQueue from "@opennextjs/cloudflare/overrides/queue/do-queue";

export default defineCloudflareConfig({
  incrementalCache: withRegionalCache(kvIncrementalCache, { mode: "long-lived" }),
  tagCache: d1NextTagCache,
  queue: doQueue,
  enableCacheInterception: true,
});
