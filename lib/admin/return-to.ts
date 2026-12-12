/**
 * ADMIN-UX-2 fixes (decision 134): the only accepted `returnTo` — a RELATIVE admin path, checked on the server before
 * any page passes it on. Anything else (another site, a scheme, "//host", a backslash, a control character, an
 * encoded slash or backslash, "..", or a non-admin path) is ignored: the caller gets null and keeps its usual flow.
 * Pure (no React, no env) so the gate can load it.
 */
const MAX = 512;

export function safeAdminReturnTo(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX) return null;
  if (!value.startsWith("/admin/")) return null;
  // only plain URL characters: path, query and percent escapes (no spaces, quotes, angle brackets, backslash, #)
  if (!/^[A-Za-z0-9\-._~/?=&%+,]+$/.test(value)) return null;
  if (value.includes("//")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  // an escape must not smuggle back a slash run, a backslash, a scheme, a control character or a parent segment
  if (decoded.includes("//") || decoded.includes("\\") || /[\u0000-\u001f\u007f]/.test(decoded) || /:/.test(decoded.split("?")[0])) return null;
  if (/(^|\/)\.\.?(\/|$|\?)/.test(decoded.split("?")[0])) return null;
  if (!decoded.startsWith("/admin/")) return null;
  return value;
}
