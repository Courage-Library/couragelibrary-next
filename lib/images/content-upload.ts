import "server-only";
import { processContentImage } from "@/lib/images/content-image";
import { CONTENT_IMAGE_MAX_BYTES, CONTENT_IMAGE_MESSAGES as M } from "@/lib/images/content-image-rules";
import type { loadSharp } from "@/lib/logos/logo-image";

/**
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): stores ONE content image (question / option / reward) after
 * processContentImage. The caller (an admin- or staff-guarded Server Action) passes the form's file and a FIXED
 * bucket + folder; nothing from the form reaches the path: no folder field, no file name, no extension, no browser
 * type. The path is `<folder>/<sha256 of the stored WebP>.webp`, written with upsert: false — the same bytes already
 * stored are reused (same name, same content), anything else that exists is never overwritten.
 */
export const CONTENT_IMAGE_TARGETS = {
  question: { bucket: "question-images", folder: "questions" },
  reward: { bucket: "store-rewards", folder: "rewards" },
} as const;
export type ContentImageTarget = keyof typeof CONTENT_IMAGE_TARGETS;

type UploadResult = { error: { message: string } | null };
export interface ContentImageStorage {
  storage: {
    from(bucket: string): {
      upload(path: string, body: Buffer, opts: { contentType: string; cacheControl: string; upsert: boolean }): PromiseLike<UploadResult>;
      getPublicUrl(path: string): { data: { publicUrl: string } };
    };
  };
}

export type StoredContentImage =
  | { ok: true; path: string; url: string; width: number; height: number; bytes: number; note?: string }
  | { ok: false; message: string };

const isFileLike = (f: unknown): f is Blob => typeof f === "object" && f !== null && typeof (f as Blob).arrayBuffer === "function" && typeof (f as Blob).size === "number";

export async function storeContentImage(file: unknown, db: ContentImageStorage, target: ContentImageTarget, load?: typeof loadSharp): Promise<StoredContentImage> {
  if (!isFileLike(file) || file.size === 0) return { ok: false, message: M.notImage };
  if (file.size > CONTENT_IMAGE_MAX_BYTES) return { ok: false, message: M.tooLarge }; // before reading it
  const processed = await processContentImage(new Uint8Array(await file.arrayBuffer()), load);
  if (!processed.ok) return { ok: false, message: processed.message };
  const { bucket, folder } = CONTENT_IMAGE_TARGETS[target];
  const path = `${folder}/${processed.sha256}.webp`;
  const up = await db.storage.from(bucket).upload(path, processed.webp, { contentType: "image/webp", cacheControl: "31536000", upsert: false });
  // the same content hash already stored (a re-upload of the same image) is fine; anything else is a failure
  if (up.error && !/exist|duplicate/i.test(up.error.message)) return { ok: false, message: M.storeFailed };
  const url = db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  return { ok: true, path, url, width: processed.width, height: processed.height, bytes: processed.webp.length, ...(processed.stillFromAnimatedGif ? { note: M.animatedGif } : {}) };
}
