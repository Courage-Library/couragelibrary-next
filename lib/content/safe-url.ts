/**
 * The one URL check for links built from untrusted text (AI-imported exam knowledge: sources, citations, callouts,
 * inline markdown links). Pure (no React, no server code) so the student renderer, the admin Knowledge pages and the
 * gates share exactly one rule.
 *
 * Allowed: https:, http:, mailto: (parsed by URL, so the scheme is compared lower-cased — "HTTPS:" is fine, "JaVaScRiPt:"
 * is refused), and same-site paths "/…" or fragments "#…".
 * Refused: every other scheme (javascript:, data:, vbscript:, file:, …), protocol-relative "//host" and "/\host"
 * (a browser treats both as another site), and any value with control characters or whitespace inside it (scheme
 * smuggling such as "java\tscript:").
 *
 * ADMIN-UX-6: moved here from components/exams/exam-mdx-article-renderer.tsx (which re-exports it, so its callers are
 * unchanged); "//host" and "/\host" were accepted before because they start with "/".
 */
const SAFE_PROTOCOLS = ["https:", "http:", "mailto:"];

export function isSafeUrl(url: unknown): url is string {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  // control characters (incl. tab / newline) or inner whitespace: never a link
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) return false;
  if (trimmed.startsWith("#")) return true;
  if (trimmed.startsWith("/")) {
    // "//host" and "/\host" are another site, not a path on this one
    return !(trimmed.startsWith("//") || trimmed.startsWith("/\\"));
  }
  try {
    const parsed = new URL(trimmed);
    return SAFE_PROTOCOLS.includes(parsed.protocol);
  } catch {
    return false;
  }
}

/** The URL when it is safe to put in an href, else null (the caller shows plain text). */
export function safeHref(url: unknown): string | null {
  return isSafeUrl(url) ? url.trim() : null;
}
