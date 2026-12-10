import "server-only";
import { readFile } from "fs/promises";
import { join } from "path";

/**
 * OG-IMAGE-1: the bytes of a file under public/ for a server route — from disk on Node, and on Cloudflare Workers (no
 * filesystem) from the static assets binding (the same split as the official logo in lib/og/og-card.tsx).
 */
export async function readPublicAsset(rel: string): Promise<Buffer> {
  const clean = rel.replace(/^\/+/, "");
  if (!/^[a-z0-9][a-z0-9/_.-]*$/i.test(clean) || clean.includes("..")) throw new Error("PUBLIC_ASSET_PATH");
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const assets = (getCloudflareContext().env as unknown as { ASSETS: { fetch(u: string): Promise<Response> } }).ASSETS;
    const r = await assets.fetch(`https://assets.local/${clean}`);
    if (!r.ok) throw new Error(`PUBLIC_ASSET_${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  return readFile(join(process.cwd(), "public", clean));
}
