import "server-only";

/**
 * CA-8.4 (owner decision AI = A, 31 Dec 2026; transport owner Option 1, 1 Jan 2027): the one Workers AI call, over the
 * Cloudflare REST API (`POST /client/v4/accounts/<account>/ai/run/<model>`), server-side only. No Worker binding: an
 * "ai" binding makes wrangler open a remote session in populateCache (prepush WORKER-PROBE + deploy).
 * The token and the account id are Worker SECRETS (CF_WORKERS_AI_TOKEN, CF_WORKERS_AI_ACCOUNT_ID), set by the owner;
 * they are read here only, sent only in the request to Cloudflare, never logged, never returned, never in the repo.
 * Either missing → AI_NOT_CONFIGURED and no call. Returns the model result or a stable code; the caller treats the
 * answer as UNTRUSTED (lib/current-affairs/ca-mcq.ts).
 */
export type AiRunner = { run(model: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> };
export type WorkersAiResult = { ok: true; body: unknown } | { ok: false; code: 'AI_NOT_CONFIGURED' | 'AI_TIMEOUT' | 'AI_FAILED' };
type Env = Record<string, string | undefined>;

const CF_API = "https://api.cloudflare.com/client/v4/accounts/";

/** both secrets present and well-formed (a 32-hex account id, a token of plausible length); never returns them */
export function workersAiConfigured(env: Env = process.env): boolean {
  return /^[0-9a-f]{32}$/.test((env.CF_WORKERS_AI_ACCOUNT_ID ?? "").trim()) && (env.CF_WORKERS_AI_TOKEN ?? "").trim().length >= 20;
}

function restRunner(env: Env, fetchImpl: typeof fetch = fetch): AiRunner | null {
  if (!workersAiConfigured(env)) return null;
  const account = (env.CF_WORKERS_AI_ACCOUNT_ID ?? "").trim();
  const token = (env.CF_WORKERS_AI_TOKEN ?? "").trim();
  return {
    async run(model, input, signal) {
      const res = await fetchImpl(`${CF_API}${account}/ai/run/${model}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(input),
        cache: "no-store",
        signal,
      });
      if (!res.ok) throw new Error("AI_HTTP");
      const json = (await res.json()) as { success?: unknown; result?: unknown } | null;
      if (!json || json.success !== true) throw new Error("AI_REST");
      return json.result;
    },
  };
}

export async function runWorkersAiJson(
  model: string,
  messages: Array<{ role: "system" | "user"; content: string }>,
  schema: Record<string, unknown>,
  opts: { maxTokens?: number; timeoutMs?: number; seam?: AiRunner | null; env?: Env; fetchImpl?: typeof fetch } = {},
): Promise<WorkersAiResult> {
  const ai = opts.seam !== undefined ? opts.seam : restRunner(opts.env ?? process.env, opts.fetchImpl);
  if (!ai) return { ok: false, code: "AI_NOT_CONFIGURED" };
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const call = ai.run(model, {
      messages,
      response_format: { type: "json_schema", json_schema: schema },
      max_tokens: opts.maxTokens ?? 700,
      temperature: 0.2,
    }, ctl.signal);
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), opts.timeoutMs ?? 30_000);
    });
    const res = await Promise.race([call, timeout]);
    if (res === "timeout") {
      ctl.abort();
      return { ok: false, code: "AI_TIMEOUT" };
    }
    return { ok: true, body: res };
  } catch {
    // nothing from the failure is passed on or logged (it can carry model output or request details)
    return { ok: false, code: "AI_FAILED" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
