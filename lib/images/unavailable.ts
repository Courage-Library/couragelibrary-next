/**
 * CF-IMAGES-HEALTH (owner decision, 2026-12-07): the ONE message an admin sees when the image pipeline itself is down
 * (sharp cannot load, or the Cloudflare Images binding fails) — for logo, home-photo and brand uploads alike. It says
 * the file is fine, so nobody re-exports a good image. Pure; safe in client components.
 */
export const IMAGE_PROCESSING_UNAVAILABLE =
  "Image processing unavailable: the server cannot process images right now, so nothing was saved. Your file is fine — try again later; if it keeps failing, tell the developer.";
