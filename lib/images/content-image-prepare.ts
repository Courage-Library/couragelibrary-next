/**
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): browser-side preparation of a question / option image BEFORE upload.
 * Root cause of "Not uploaded — try again": the server refuses anything over 1 MB (and the Server Action itself fails
 * over 2 MB), and typical screenshots are bigger — the studio sent them as they were and never showed the reason.
 * Now: the bytes must be PNG / JPEG / WebP / GIF (SVG and others refused here and on the server); a file that is
 * already ≤ 1 MB is sent as it is (the server re-encodes it); a bigger one (≤ 20 MB) is drawn on a canvas, shrunk to
 * ≤ 1600 px wide and encoded WebP (JPEG if the browser cannot encode WebP) until it fits under 1 MB. A shrunk GIF keeps
 * only its first frame — the note says so. The server re-checks everything.
 */
import { gifFrameCount, sniffImageType } from "@/lib/images/image-bytes";
import { CONTENT_IMAGE_MAX_BYTES, CONTENT_IMAGE_MAX_WIDTH, CONTENT_IMAGE_MESSAGES as M, CONTENT_IMAGE_SOURCE_MAX_BYTES } from "@/lib/images/content-image-rules";

export type PreparedContentImage = { ok: true; file: File; note?: string } | { ok: false; message: string };

const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, q));

export async function prepareContentImage(file: File): Promise<PreparedContentImage> {
  if (!file || file.size === 0) return { ok: false, message: M.notImage };
  const type = sniffImageType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (!type) return { ok: false, message: M.notImage };
  if (file.size <= CONTENT_IMAGE_MAX_BYTES) return { ok: true, file };
  if (file.size > CONTENT_IMAGE_SOURCE_MAX_BYTES) return { ok: false, message: M.sourceTooLarge(file.size) };
  const animated = type === "gif" && (gifFrameCount(new Uint8Array(await file.arrayBuffer())) ?? 1) > 1;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return { ok: false, message: M.unreadable };
  }
  try {
    const scale = Math.min(1, CONTENT_IMAGE_MAX_WIDTH / bmp.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return { ok: false, message: M.unreadable };
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    let blob: Blob | null = null;
    for (const q of [0.85, 0.75, 0.65, 0.5]) {
      blob = await toBlob(canvas, "image/webp", q);
      if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", q);
      if (blob && blob.size <= CONTENT_IMAGE_MAX_BYTES) break;
    }
    if (!blob) return { ok: false, message: M.unreadable };
    if (blob.size > CONTENT_IMAGE_MAX_BYTES) return { ok: false, message: M.tooLarge };
    const ext = blob.type === "image/webp" ? "webp" : "jpg";
    const name = `${file.name.replace(/\.[^.]*$/, "") || "image"}.${ext}`;
    return { ok: true, file: new File([blob], name, { type: blob.type }), ...(animated ? { note: M.animatedGif } : {}) };
  } finally {
    bmp.close();
  }
}
