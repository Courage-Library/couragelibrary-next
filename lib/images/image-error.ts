/**
 * CF-IMAGES-HEALTH Part 2 (owner, 2026-12-15): when image processing fails, log ONLY the Cloudflare Images binding's
 * numeric error code (9xxx, e.g. "9432") — never the message, a path, a file name, bytes or a stack. Before this the
 * error was swallowed in three layers and production had nothing to show (the 9432 cause was found only by a remote
 * diagnostic). `where` is a fixed label from the code, never user input. Pure.
 */
export function imageErrorCode(e: unknown): string {
  const msg = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e ?? "");
  const m = /\b(9\d{3})\b/.exec(msg);
  return m ? m[1] : "none";
}

export function logImageError(where: "logo" | "photo" | "brand" | "content", e: unknown): void {
  console.warn(`[image] ${where}: processing failed, binding error ${imageErrorCode(e)}`);
}
