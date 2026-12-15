"use server";

import { revalidatePath } from "next/cache";
import { processLogo } from "@/lib/logos/logo-image";
import { processBrandImage } from "@/lib/brand/brand-image";
import { processContentImage } from "@/lib/images/content-image";
import { imageMetadata, imageDimensions, sniffImageType } from "@/lib/images/image-bytes";
import { isBrandKey } from "@/lib/brand/brand-rules";
import { fixtureResults, type FixtureResult } from "./store.fixture";

/**
 * CF-IMAGES-HEALTH screenshot fixture actions: the REAL server pipelines (processLogo / processBrandImage /
 * processContentImage — byte checks, re-encode, metadata removal) on the uploaded file, but NOTHING is stored: no
 * Supabase, no storage, no database. The result is kept in this local process's memory (store.fixture.ts) and shown
 * by the fixture page. Refused outside a local EXAM_UX_FIXTURE=1 build, and on production in any case.
 */
const off = () => process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1";
/** the logo drawer expects the real logo actions' result shape */
const refuse = (message: string) => ({ ok: false as const, success: false as const, error: "VALIDATION" as const, code: "VALIDATION" as const, message });
const OFF = refuse("Fixture only.");

const metaText = (b: Uint8Array) => {
  const m = imageMetadata(b);
  const left = [m.exif && "EXIF", m.xmp && "XMP", m.text && "text"].filter(Boolean);
  return left.length ? left.join(" + ") : "none";
};
async function readFile(fd: FormData) {
  const f = fd.get("file");
  if (!f || typeof f === "string") return null;
  const b = new Uint8Array(await f.arrayBuffer());
  const m = imageMetadata(b);
  return { b, hadMeta: m.exif || m.xmp || m.text };
}
/** one entry per logo / brand image; one per file name for content images (a batch shows each file) */
function remember(r: Omit<FixtureResult, "format" | "width" | "height" | "bytes" | "dataUrl" | "outputMetadata">, out: Buffer, mime: string, key: string = r.kind) {
  const d = imageDimensions(out);
  fixtureResults.set(key, { ...r, format: sniffImageType(out) ?? "?", width: d?.width ?? 0, height: d?.height ?? 0, bytes: out.length, outputMetadata: metaText(out), dataUrl: `data:${mime};base64,${out.toString("base64")}` });
  revalidatePath("/dev/image-upload-fixture");
}

export async function fixtureLogoUpload(fd: FormData) {
  if (off()) return OFF;
  const f = await readFile(fd);
  if (!f) return refuse("Choose an image file.");
  const r = await processLogo(Buffer.from(f.b));
  if (!r.ok) return refuse(r.message);
  remember({ kind: "logo", label: "Exam logo (body: Example Recruitment Board)", storedAt: `org-logos/orgs/<body id>/${r.sha256.slice(0, 12)}….webp (+ -64 / -128 copies)`, inputBytes: f.b.length, inputHadMetadata: f.hadMeta }, r.webp, "image/webp");
  return { success: true as const, path: null };
}

export async function fixtureBrandUpload(fd: FormData): Promise<{ success: boolean; message?: string }> {
  if (off()) return OFF;
  const key = fd.get("key");
  const f = await readFile(fd);
  if (!f || !isBrandKey(key)) return { success: false, message: "Choose an image file." };
  const r = await processBrandImage(key, Buffer.from(f.b));
  if (!r.ok) return { success: false, message: r.message };
  const main = r.files[0];
  remember({ kind: "brand", label: `Brand image (${key})`, storedAt: `org-logos/brand/${r.sha256.slice(0, 12)}….${r.ext} (+ ${r.files.length - 1} sized copies)`, inputBytes: f.b.length, inputHadMetadata: f.hadMeta }, main.buf, main.type);
  return { success: true };
}

export async function fixtureContentUpload(fd: FormData): Promise<{ success: boolean; url?: string; filename?: string; note?: string; error?: string }> {
  if (off()) return { success: false, error: OFF.message };
  const f = await readFile(fd);
  if (!f) return { success: false, error: "Choose an image file." };
  const r = await processContentImage(f.b);
  if (!r.ok) return { success: false, error: r.message };
  const file = fd.get("file");
  const name = file && typeof file !== "string" ? file.name : "image";
  remember({ kind: "content", label: `Bulk importer image (${name})`, storedAt: `question-images/questions/${r.sha256.slice(0, 12)}….webp`, inputBytes: f.b.length, inputHadMetadata: f.hadMeta, ...(r.stillFromAnimatedGif ? { note: "Animated GIF saved as a still image" } : {}) }, r.webp, "image/webp", `content:${name}`);
  return { success: true, url: fixtureResults.get(`content:${name}`)!.dataUrl, filename: name, ...(r.stillFromAnimatedGif ? { note: "Animated GIF saved as a still image" } : {}) };
}
