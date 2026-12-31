import "server-only";

/**
 * CA-8.4 (owner decision AI = A, 31 Dec 2026): the one Workers AI call. Server only, inside the Worker only (binding
 * "AI" in wrangler.jsonc). No key, no outside vendor: the call stays on the Cloudflare account that runs the site.
 * Returns the raw answer or a stable code; the caller treats the answer as UNTRUSTED (lib/current-affairs/ca-mcq.ts).
 */
type AiBinding = { run(model: string, input: Record<string, unknown>): Promise<unknown> };
export type WorkersAiResult = { ok: true; body: unknown } | { ok: false; code: 'AI_BINDING_MISSING' | 'AI_TIMEOUT' | 'AI_FAILED' };

async function binding(): Promise<AiBinding | null> {
  // local builds, CI and fixtures have no bindings
  if (typeof navigator === "undefined" || navigator.userAgent !== "Cloudflare-Workers") return null;
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const b = (getCloudflareContext().env as Record<string, unknown>).AI as AiBinding | undefined;
  return b && typeof b.run === "function" ? b : null;
}

export async function runWorkersAiJson(
  model: string,
  messages: Array<{ role: "system" | "user"; content: string }>,
  schema: Record<string, unknown>,
  opts: { maxTokens?: number; timeoutMs?: number; seam?: AiBinding | null } = {},
): Promise<WorkersAiResult> {
  const ai = opts.seam !== undefined ? opts.seam : await binding();
  if (!ai) return { ok: false, code: "AI_BINDING_MISSING" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const call = ai.run(model, {
      messages,
      response_format: { type: "json_schema", json_schema: schema },
      max_tokens: opts.maxTokens ?? 700,
      temperature: 0.2,
    });
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), opts.timeoutMs ?? 30_000);
    });
    const res = await Promise.race([call, timeout]);
    if (res === "timeout") return { ok: false, code: "AI_TIMEOUT" };
    return { ok: true, body: res };
  } catch {
    // the message is never passed on (it can carry model output)
    return { ok: false, code: "AI_FAILED" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
