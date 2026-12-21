/**
 * PAY-1 B5 (owner D8): the ZeptoMail send-mail API client — pure (fetch is injected), no imports, so the offline gate
 * drives this exact code. India data centre: POST https://cpaas.zoho.in/v1.1/email (ZEPTOMAIL-ENDPOINT, 2026-12-08).
 *   - the endpoint is the env value ZEPTOMAIL_API_URL (a plain, non-secret worker var), default ZEPTOMAIL_DEFAULT_URL.
 *     It must be https, a host on ZEPTOMAIL_HOSTS (exact match), path /v1.1/email, no user / password / port / query /
 *     fragment. Anything else is refused: FAILED "BAD_ENDPOINT_<reason>" and NO request (fail closed — never a silent
 *     fallback to another host). The reason is a fixed code; the configured value itself is never returned or logged.
 *   - the token comes from the server env only (Worker secret ZEPTOMAIL_TOKEN) and is never logged or returned
 *   - plain text + HTML in every message; no open / click tracking
 *   - the outcome decides what the caller may do next (owner rule: each e-mail at most once):
 *       SENT    — the API accepted it (2xx with a request id)
 *       FAILED  — the API answered and did not take it (4xx, 503): safe to try again later
 *       UNKNOWN — no clear answer (timeout, network error, another 5xx): it MAY have been sent → never retried
 *   - nothing here logs; the caller logs ids only
 */

export const ZEPTOMAIL_DEFAULT_URL = "https://cpaas.zoho.in/v1.1/email";
/** Zoho's official send-mail API hosts (India + US data centres). Exact hostnames only — no suffix / wildcard match. */
export const ZEPTOMAIL_HOSTS: readonly string[] = ["cpaas.zoho.in", "cpaas.zoho.com", "api.zeptomail.in", "api.zeptomail.com"];
export const ZEPTOMAIL_PATH = "/v1.1/email";

export type EndpointCheck = { ok: true; url: string } | { ok: false; reason: "PARSE" | "SCHEME" | "USERINFO" | "PORT" | "QUERY" | "HOST" | "PATH" };

/** Unset / blank → the default. Otherwise the value must be exactly https://<allowed host>/v1.1/email. */
export function resolveZeptoMailUrl(raw: string | undefined | null): EndpointCheck {
  const v = (raw ?? "").trim();
  if (!v) return { ok: true, url: ZEPTOMAIL_DEFAULT_URL };
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return { ok: false, reason: "PARSE" };
  }
  if (u.protocol !== "https:") return { ok: false, reason: "SCHEME" };
  if (u.username || u.password || v.includes("@")) return { ok: false, reason: "USERINFO" };
  if (u.port) return { ok: false, reason: "PORT" };
  if (u.search || u.hash || v.includes("?") || v.includes("#")) return { ok: false, reason: "QUERY" };
  if (!ZEPTOMAIL_HOSTS.includes(u.hostname)) return { ok: false, reason: "HOST" };
  if (u.pathname !== ZEPTOMAIL_PATH) return { ok: false, reason: "PATH" };
  // the raw text must be the canonical form too (no backslashes, encoded tricks or trailing junk)
  if (v.toLowerCase() !== `https://${u.hostname}${ZEPTOMAIL_PATH}`) return { ok: false, reason: "PARSE" };
  return { ok: true, url: `https://${u.hostname}${ZEPTOMAIL_PATH}` };
}
export const SEND_TIMEOUT_MS = 10_000;

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface MailIdentity {
  from: string;
  fromName: string;
  replyTo: string;
}

export type SendOutcome = { kind: "SENT"; ref: string } | { kind: "FAILED"; code: string } | { kind: "UNKNOWN"; code: string };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  json(): Promise<unknown>;
}>;

const ADDRESS = /^[^\s@<>()"',;:]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
export const isMailAddress = (a: unknown): a is string => typeof a === "string" && a.length <= 254 && ADDRESS.test(a);

/** The console shows the token as "Zoho-enczapikey <key>"; a bare key gets the prefix. */
export function authHeader(token: string): string {
  const t = token.trim();
  return /^Zoho-enczapikey\s+\S+$/.test(t) ? t : `Zoho-enczapikey ${t}`;
}

export function createZeptoMail(cfg: { token: string; identity: MailIdentity; fetch: FetchLike; timeoutMs?: number; apiUrl?: string }) {
  return {
    async send(m: MailMessage): Promise<SendOutcome> {
      if (!cfg.token || cfg.token.trim().length < 20) return { kind: "FAILED", code: "NO_TOKEN" };
      if (!isMailAddress(m.to) || !isMailAddress(cfg.identity.from) || !isMailAddress(cfg.identity.replyTo)) return { kind: "FAILED", code: "BAD_ADDRESS" };
      if (!m.subject || !m.html || !m.text) return { kind: "FAILED", code: "EMPTY_MESSAGE" };
      const endpoint = resolveZeptoMailUrl(cfg.apiUrl);
      if (!endpoint.ok) return { kind: "FAILED", code: `BAD_ENDPOINT_${endpoint.reason}` };
      const body = JSON.stringify({
        from: { address: cfg.identity.from, name: cfg.identity.fromName },
        to: [{ email_address: { address: m.to } }],
        reply_to: [{ address: cfg.identity.replyTo }],
        subject: m.subject,
        htmlbody: m.html,
        textbody: m.text,
        track_clicks: false,
        track_opens: false,
      });
      let res: { status: number; json(): Promise<unknown> };
      try {
        res = await cfg.fetch(endpoint.url, {
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: authHeader(cfg.token) },
          body,
          signal: AbortSignal.timeout(cfg.timeoutMs ?? SEND_TIMEOUT_MS),
        });
      } catch (e) {
        // no answer: the message may or may not have left — never retry it
        const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
        return { kind: "UNKNOWN", code: name === "TimeoutError" || name === "AbortError" ? "TIMEOUT" : "NETWORK" };
      }
      if (res.status >= 200 && res.status < 300) {
        const j = (await res.json().catch(() => null)) as { request_id?: unknown } | null;
        const ref = j && typeof j.request_id === "string" ? j.request_id.slice(0, 120) : "";
        return { kind: "SENT", ref: ref || `http_${res.status}` };
      }
      if ((res.status >= 400 && res.status < 500) || res.status === 503) return { kind: "FAILED", code: `HTTP_${res.status}` };
      return { kind: "UNKNOWN", code: `HTTP_${res.status}` };
    },
  };
}

export type MailTransport = ReturnType<typeof createZeptoMail>;
