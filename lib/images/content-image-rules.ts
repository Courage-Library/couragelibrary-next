/**
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): the rules for CONTENT images — question figures / option images (bulk
 * importer + question editor) and store reward images. Pure; safe in client components (the browser preparation and
 * the upload panels show these messages, the server enforces the same numbers).
 *   accepted: PNG / JPEG / WebP / GIF by their bytes (never SVG); ≤ 1 MB sent; ≤ 25 megapixels
 *   stored:   WebP q85, at most 1600 px wide (shrink only), metadata removed, named by the content hash, at a path the
 *             server chooses (questions/<sha>.webp, rewards/<sha>.webp)
 *   animated GIF → a still image of its first frame (owner: no animation support)
 */
export const CONTENT_IMAGE_MAX_BYTES = 1024 * 1024; // what the server accepts (the browser shrinks bigger files first)
export const CONTENT_IMAGE_SOURCE_MAX_BYTES = 20 * 1024 * 1024; // what the browser will try to shrink
export const CONTENT_IMAGE_MAX_PIXELS = 25_000_000;
export const CONTENT_IMAGE_MAX_WIDTH = 1600;
export const CONTENT_IMAGE_QUALITY = 85;

export const CONTENT_IMAGE_MESSAGES = {
  notImage: "Upload a PNG, JPG, WebP or GIF image (SVG and other files are not accepted).",
  tooLarge: "The image must be at most 1 MB.",
  sourceTooLarge: (bytes: number) => `The file is ${(bytes / (1024 * 1024)).toFixed(1)} MB; the largest file that can be shrunk is 20 MB.`,
  tooManyPixels: (w: number, h: number) => `The image is ${w} × ${h} pixels; the limit is 25 megapixels.`,
  unreadable: "The image could not be read. Export it again as PNG or JPG and retry.",
  storeFailed: "The image could not be stored. Nothing was saved; try again.",
  animatedGif: "Animated GIF saved as a still image",
} as const;
