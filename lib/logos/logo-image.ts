import "server-only";
import { createHash } from "node:crypto";
import type SharpFn from "sharp";
import { sniffLogoFormat, type LogoFormat } from "@/lib/logos/logo-sniff";
import { IMAGE_PROCESSING_UNAVAILABLE } from "@/lib/images/unavailable";
import { cleanImage } from "@/lib/images/clean";
import { logImageError } from "@/lib/images/image-error";

/**
 * EXAM-LOGO-1: the ONLY way an image becomes a logo. Content-sniffed (never the extension or the browser's type),
 * PNG / JPEG / WebP only — NO SVG (script risk); HTML or SVG renamed to .png is refused by its bytes before sharp ever
 * parses it. At most 1 MB in, at least 256 × 256. Re-encoded server-side: EXIF orientation applied, padded to a
 * transparent square, 512 × 512 WebP, every metadata chunk removed by cleanImage (CF-IMAGES-HEALTH Part 1: the
 * Cloudflare Images binding keeps EXIF, so this never relies on the encoder). The stored name is the content hash of the
 * OUTPUT, so a path always names exactly one image.
 * LOGO-P0 (2026-10-31): sharp (a native library) is loaded LAZILY, only when an image is processed — a missing or broken
 * native binary must never take down the page that imports this module; it becomes code UNAVAILABLE ("nothing was saved").
 */
export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_MIN_SIDE = 256;
export const LOGO_OUT_SIDE = 512;
const LOGO_MAX_PIXELS = 25_000_000; // decompression-bomb guard

export { sniffLogoFormat, type LogoFormat } from "@/lib/logos/logo-sniff";
export type LogoResult =
  | { ok: true; webp: Buffer; sha256: string; inFormat: LogoFormat; inWidth: number; inHeight: number; variants: Record<LogoVariant, Buffer> }
  | { ok: false; code: "EMPTY" | "TOO_LARGE" | "NOT_AN_IMAGE" | "TOO_SMALL" | "UNREADABLE" | "UNAVAILABLE"; message: string };

/** HOME-1: sized copies stored next to the 512 px original (<sha>-64.webp, <sha>-128.webp): a 32 px slot loads a few KB,
 *  not the 512 px file (lib/logos/exam-logo.ts picks one per display size). */
export const LOGO_VARIANTS = [64, 128] as const;
export type LogoVariant = (typeof LOGO_VARIANTS)[number];

/** the two sized copies of a processed 512 px logo */
export async function logoVariants(sharp: typeof SharpFn, webp512: Buffer): Promise<Record<LogoVariant, Buffer>> {
  const out = {} as Record<LogoVariant, Buffer>;
  for (const px of LOGO_VARIANTS) out[px] = cleanImage(await sharp(webp512).resize(px, px, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 85, effort: 4 }).toBuffer());
  return out;
}

/** CF-IMAGES-HEALTH: the pipeline is down (not the file) → one clear "image processing unavailable" message */
export const LOGO_UNAVAILABLE = IMAGE_PROCESSING_UNAVAILABLE;

let sharpModule: Promise<typeof SharpFn> | null = null;
/** sharp, loaded on first use; a failed load is retried next time (never cached as a failure). */
export async function loadSharp(): Promise<typeof SharpFn> {
  // CF-MIGRATE-1: on Cloudflare Workers sharp cannot load → the same calls over the Images binding (lib/images/cf-sharp.ts)
  sharpModule ??= import("@/lib/images/cf-sharp").then(async ({ cloudflareImages, makeCfSharp }) => {
    const images = await cloudflareImages();
    return images ? (makeCfSharp(images) as unknown as typeof SharpFn) : (await import("sharp")).default;
  });
  try {
    return await sharpModule;
  } catch (e) {
    sharpModule = null;
    throw e;
  }
}

/**
 * CF-IMAGES-HEALTH: after a processing failure, is the PIPELINE down (sharp / the Images binding) or is the FILE bad?
 * Draws a known-good image and reads it back; any failure there means the pipeline is down → "image processing
 * unavailable", never "export it again" (which would blame a good file). Used by the logo, home-photo and brand pipelines.
 */
export async function imageProcessingUp(sharp: typeof SharpFn): Promise<boolean> {
  try {
    const png = await sharp({ create: { width: 256, height: 256, channels: 4, background: { r: 29, g: 78, b: 216, alpha: 1 } } }).png().toBuffer();
    const meta = await sharp(png).metadata();
    return Boolean(png.length && meta.width && meta.height);
  } catch {
    return false;
  }
}

/** `load` is injectable for the gates only (a broken pipeline); the app always uses loadSharp */
export async function processLogo(input: Buffer, load: () => Promise<typeof SharpFn> = loadSharp): Promise<LogoResult> {
  if (!input.length) return { ok: false, code: "EMPTY", message: "Choose an image file." };
  if (input.length > LOGO_MAX_BYTES) return { ok: false, code: "TOO_LARGE", message: "The logo must be at most 1 MB." };
  const fmt = sniffLogoFormat(input);
  if (!fmt) return { ok: false, code: "NOT_AN_IMAGE", message: "Upload a PNG, JPG or WebP image (SVG and other files are not accepted)." };
  let sharp: typeof SharpFn;
  try {
    sharp = await load();
  } catch {
    return { ok: false, code: "UNAVAILABLE", message: LOGO_UNAVAILABLE };
  }
  try {
    const meta = await sharp(input, { failOn: "error", limitInputPixels: LOGO_MAX_PIXELS }).metadata();
    // the decoder must agree with the bytes (a PNG header on another format is refused)
    if (meta.format !== fmt || !meta.width || !meta.height) return { ok: false, code: "NOT_AN_IMAGE", message: "Upload a PNG, JPG or WebP image (SVG and other files are not accepted)." };
    const oriented = meta.orientation && meta.orientation >= 5 ? { w: meta.height, h: meta.width } : { w: meta.width, h: meta.height };
    if (oriented.w < LOGO_MIN_SIDE || oriented.h < LOGO_MIN_SIDE) return { ok: false, code: "TOO_SMALL", message: `The logo must be at least ${LOGO_MIN_SIDE} × ${LOGO_MIN_SIDE} pixels.` };
    const webp = cleanImage(
      await sharp(input, { failOn: "error", limitInputPixels: LOGO_MAX_PIXELS })
        .rotate()
        .resize(LOGO_OUT_SIDE, LOGO_OUT_SIDE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 90, effort: 4 })
        .toBuffer(),
    );
    return { ok: true, webp, sha256: createHash("sha256").update(webp).digest("hex"), inFormat: fmt, inWidth: oriented.w, inHeight: oriented.h, variants: await logoVariants(sharp, webp) };
  } catch (e) {
    logImageError("logo", e); // CF-IMAGES-HEALTH Part 2: the masked binding code only
    if (!(await imageProcessingUp(sharp))) return { ok: false, code: "UNAVAILABLE", message: LOGO_UNAVAILABLE };
    return { ok: false, code: "UNREADABLE", message: "The image could not be read. Export it again as PNG and retry." };
  }
}
