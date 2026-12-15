import "server-only";
import { imageMetadata, stripImageMetadata } from "@/lib/images/image-bytes";

/**
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): EVERY image the server stores goes through this — logo, home photo,
 * brand image, reward image, question / option image. Metadata (EXIF incl. GPS, XMP, PNG text, eXIf) is removed and
 * then checked to be gone; anything left throws, so nothing with metadata is ever stored. Needed because the
 * Cloudflare Images binding keeps EXIF in its output (sharp drops it, but the same step runs there too).
 */
export function cleanImage(b: Uint8Array): Buffer {
  const out = stripImageMetadata(b);
  const left = imageMetadata(out);
  if (left.exif || left.xmp || left.text) throw new Error("METADATA_LEFT");
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}
