import "server-only";
import { createHash } from "node:crypto";
import { imageProcessingUp, loadSharp } from "@/lib/logos/logo-image";
import { cleanImage } from "@/lib/images/clean";
import { logImageError } from "@/lib/images/image-error";
import { gifFirstFrame, gifFrameCount, imageDimensions, sniffImageType, type ImageType } from "@/lib/images/image-bytes";
import { IMAGE_PROCESSING_UNAVAILABLE } from "@/lib/images/unavailable";
import {
  CONTENT_IMAGE_FALLBACK_QUALITIES,
  CONTENT_IMAGE_MAX_BYTES,
  CONTENT_IMAGE_MAX_PIXELS,
  CONTENT_IMAGE_MAX_WIDTH,
  CONTENT_IMAGE_MESSAGES as M,
  CONTENT_IMAGE_QUALITY,
  CONTENT_IMAGE_STORED_MAX_BYTES,
} from "@/lib/images/content-image-rules";

/**
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): the ONLY way a question / option / reward image is stored. Same trust
 * rules as logos (lib/logos/logo-image.ts), in this order, each before anything more expensive:
 *   1. ≤ 1 MB; 2. the BYTES are PNG / JPEG / WebP / GIF (never the name or the browser's type; SVG / HTML refused);
 *   3. the header's width × height ≤ 25 megapixels (before any decoder sees the file);
 *   4. a GIF becomes a still image of its first frame (comments / application data dropped);
 *   5. the decoder must agree with the bytes; 6. re-encoded: EXIF orientation applied, ≤ 1600 px wide (shrink only),
 *      WebP q85; 7. metadata removed and checked (lib/images/clean.ts); 8. named by the content hash of the output.
 * A down pipeline (sharp / the Images binding) is "image processing unavailable", never "export it again".
 */
export type ContentImageResult =
  | { ok: true; webp: Buffer; sha256: string; width: number; height: number; inFormat: ImageType; stillFromAnimatedGif: boolean }
  | { ok: false; code: "EMPTY" | "TOO_LARGE" | "NOT_AN_IMAGE" | "TOO_MANY_PIXELS" | "UNREADABLE" | "UNAVAILABLE"; message: string };

/** `load` is injectable for the gates only (a broken / metadata-keeping pipeline); the app always uses loadSharp */
export async function processContentImage(input: Uint8Array, load: typeof loadSharp = loadSharp): Promise<ContentImageResult> {
  if (!input.length) return { ok: false, code: "EMPTY", message: M.notImage };
  if (input.length > CONTENT_IMAGE_MAX_BYTES) return { ok: false, code: "TOO_LARGE", message: M.tooLarge };
  const fmt = sniffImageType(input);
  if (!fmt) return { ok: false, code: "NOT_AN_IMAGE", message: M.notImage };
  const dims = imageDimensions(input);
  if (!dims) return { ok: false, code: "UNREADABLE", message: M.unreadable };
  if (dims.width * dims.height > CONTENT_IMAGE_MAX_PIXELS) return { ok: false, code: "TOO_MANY_PIXELS", message: M.tooManyPixels(dims.width, dims.height) };
  let source: Uint8Array = input;
  let stillFromAnimatedGif = false;
  if (fmt === "gif") {
    const frames = gifFrameCount(input);
    const first = gifFirstFrame(input);
    if (!frames || !first) return { ok: false, code: "UNREADABLE", message: M.unreadable };
    source = first;
    stillFromAnimatedGif = frames > 1;
  }
  let sharp: Awaited<ReturnType<typeof loadSharp>>;
  try {
    sharp = await load();
  } catch {
    return { ok: false, code: "UNAVAILABLE", message: IMAGE_PROCESSING_UNAVAILABLE };
  }
  const buf = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
  const opts = { failOn: "error" as const, limitInputPixels: CONTENT_IMAGE_MAX_PIXELS };
  try {
    const meta = await sharp(buf, opts).metadata();
    // the decoder must agree with the bytes (a PNG header on another format is refused)
    if (meta.format !== fmt || !meta.width || !meta.height) return { ok: false, code: "NOT_AN_IMAGE", message: M.notImage };
    const encode = (quality: number) => sharp(buf, opts).rotate().resize({ width: CONTENT_IMAGE_MAX_WIDTH, withoutEnlargement: true }).webp({ quality, effort: 4 }).toBuffer({ resolveWithObject: true });
    let out = await encode(CONTENT_IMAGE_QUALITY);
    // the stored file fits the buckets (<= 1 MB): lower qualities for a detailed image, then a clear refusal
    for (const q of CONTENT_IMAGE_FALLBACK_QUALITIES) {
      if (out.data.length <= CONTENT_IMAGE_STORED_MAX_BYTES) break;
      out = await encode(q);
    }
    if (out.data.length > CONTENT_IMAGE_STORED_MAX_BYTES) return { ok: false, code: "TOO_LARGE", message: M.tooDetailed };
    const webp = cleanImage(out.data);
    if (sniffImageType(webp) !== "webp") throw new Error("NOT_WEBP_OUTPUT");
    return { ok: true, webp, sha256: createHash("sha256").update(webp).digest("hex"), width: out.info.width, height: out.info.height, inFormat: fmt, stillFromAnimatedGif };
  } catch (e) {
    logImageError("content", e); // CF-IMAGES-HEALTH Part 2: the masked binding code only
    if (!(await imageProcessingUp(sharp))) return { ok: false, code: "UNAVAILABLE", message: IMAGE_PROCESSING_UNAVAILABLE };
    return { ok: false, code: "UNREADABLE", message: M.unreadable };
  }
}
