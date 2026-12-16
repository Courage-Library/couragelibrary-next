import { questionImageFileHash, QUESTION_IMAGE_BUCKET, QUESTION_IMAGE_FOLDER, QUESTION_MEDIA_PREFIX } from "@/lib/images/question-image";

/**
 * BULK-IMPORT-IMAGES (owner, 2026-12-16): question images from OUR address. /media/questions/<64 hex>.webp serves exactly
 * question-images/questions/<64 hex>.webp and nothing else: any other name, any query string and any file that is not
 * there is a 404. The name is the hash of the bytes, so a served image never changes: browsers keep it for a year and
 * Cloudflare keeps a copy at the edge (Cache API: a Worker's own answer is not cached by itself), so storage is read about
 * once per image and location. Nothing of the visitor's request (cookies, headers) is sent to storage.
 */
export interface QuestionMediaCache {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
}
export interface QuestionMediaDeps {
  supabaseUrl: string | undefined;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  cache?: QuestionMediaCache | null;
}

export const QUESTION_MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable";
const MAX_BYTES = 2 * 1024 * 1024; // the bucket's own limit
const TIMEOUT_MS = 10_000;

const refuse = (status: 404 | 502) =>
  new Response(status === 404 ? "Not found" : "The image could not be loaded", { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

const isWebp = (b: Uint8Array) => b.length > 12 && String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP";

export async function serveQuestionImage(requestUrl: string, file: string, deps: QuestionMediaDeps): Promise<Response> {
  const hash = questionImageFileHash(file);
  const url = new URL(requestUrl);
  const path = `${QUESTION_MEDIA_PREFIX}/${file}`;
  if (!hash || url.search || url.pathname !== path) return refuse(404);
  const base = (deps.supabaseUrl ?? "").replace(/\/$/, "");
  if (!base) return refuse(502);

  const key = `${url.origin}${path}`;
  const kept = await deps.cache?.match(key).catch(() => undefined);
  if (kept) return kept;

  let body: Uint8Array;
  try {
    const res = await deps.fetch(`${base}/storage/v1/object/public/${QUESTION_IMAGE_BUCKET}/${QUESTION_IMAGE_FOLDER}/${hash}.webp`, {
      cache: "no-store", // never into Next's data cache: the edge copy below is the cache
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // storage answers 400 or 404 for a file that is not there; busy or broken is not "not there"
    if (res.status !== 200) return refuse(res.status >= 400 && res.status < 500 && res.status !== 429 ? 404 : 502);
    body = new Uint8Array(await res.arrayBuffer());
  } catch {
    return refuse(502);
  }
  if (body.length > MAX_BYTES || !isWebp(body)) return refuse(404);

  const image = () =>
    new Response(body.slice().buffer, {
      status: 200,
      headers: { "Content-Type": "image/webp", "Content-Length": String(body.length), "Cache-Control": QUESTION_MEDIA_CACHE_CONTROL, "X-Content-Type-Options": "nosniff" },
    });
  await deps.cache?.put(key, image()).catch(() => undefined); // a failed edge copy never fails the image
  return image();
}
