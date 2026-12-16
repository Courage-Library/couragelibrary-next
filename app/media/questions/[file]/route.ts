import { serveQuestionImage, type QuestionMediaCache } from "@/lib/images/question-media";

/** BULK-IMPORT-IMAGES: public question images from our own address; every rule is in lib/images/question-media.ts. */
export const dynamic = "force-dynamic";

/** Cloudflare's edge cache (caches.default); absent under Node (next dev, server checks) */
const edgeCache = () => (globalThis as { caches?: { default?: QuestionMediaCache } }).caches?.default ?? null;

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await params;
  return serveQuestionImage(request.url, file, { supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, fetch: (url, init) => fetch(url, init), cache: edgeCache() });
}
