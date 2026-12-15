/**
 * CF-MIGRATE-1: a sharp-compatible subset over the Cloudflare Images binding (env.IMAGES), for Cloudflare Workers where
 * sharp (a native library) cannot load. lib/logos/logo-image.ts loadSharp() returns this on Workers and the real sharp
 * everywhere else, so the logo, home-photo and brand pipelines run unchanged. Covered (exactly what those pipelines use):
 *   sharp(input[, { limitInputPixels }]).metadata()            → { format, width, height } (format: png | jpeg | webp | gif)
 *   .rotate()                                                   → EXIF auto-orientation (the binding applies it itself)
 *   .resize(w, h, { fit: "contain", background })               → binding fit "pad" (letterbox to the exact size)
 *   .resize({ width, height, fit: "cover" })                    → fit "cover"
 *   .resize({ width, withoutEnlargement: true })                → fit "scale-down"
 *   .resize({ width } | { height })                             → fit "contain" (keeps the aspect ratio, may enlarge)
 *   .webp({ quality }) / .png()                                 → output format (effort / alphaQuality / compressionLevel ignored)
 *   .toBuffer() / .toBuffer({ resolveWithObject: true })        → bytes (+ { info: { width, height } } of the output)
 *   sharp({ create }) (the health probe only)                   → a fixed 256 × 256 PNG
 * Metadata: the binding KEEPS EXIF (incl. GPS) in its output, even with metadata:"none" (CF-IMAGES-HEALTH diagnostic,
 * 2026-12-15), so every output goes through cleanImage (lib/images/clean.ts) before it leaves this shim.
 */
import { cleanImage } from "@/lib/images/clean";

type Fit = "pad" | "cover" | "scale-down" | "contain";
type Op = { width?: number; height?: number; fit?: Fit; background?: string };
type Out = { format: "image/webp" | "image/png"; quality?: number };
type ImagesBinding = {
  info(stream: ReadableStream<Uint8Array>): Promise<{ format: string; fileSize?: number; width?: number; height?: number }>;
  input(stream: ReadableStream<Uint8Array>): {
    transform(t: Record<string, unknown>): ReturnType<ImagesBinding["input"]>;
    output(o: Record<string, unknown>): Promise<{ response(): Response }>;
  };
};

/** the health probe's input: 256 × 256 opaque blue PNG (what sharp({ create }) drew) */
const CREATE_PNG = "iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAYAAABccqhmAAAACXBIWXMAAAPoAAAD6AG1e1JrAAACYUlEQVR42u3UMQEAAAQAQUVUkl8bCmjghivww0dWD/BTiAAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAYABiAAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAYABiAAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAYABCAEGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAYABAAYAGABgAIABAAYAGABgAIABAAYAGABgAIABAAYAGABgAIABAAYAGABgAIABAAYAGABgAIABAAYAGABgAIABAAYAGABgAIABAAYAGABgAIABgAEABgAYAGAAgAEABgAYAGAAgAEABgAYAGAAgAEABgAYAGAAgAEABgAYAGAAgAEABgAYAGAAgAEABgAYAGAAgAEABgAYAGAAgAEABgAYAGAAgAGAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQAGABgAYACAAQCXBdGEId/oh59tAAAAAElFTkSuQmCC";

const toStream = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]).stream() as ReadableStream<Uint8Array>;
const FORMATS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp", "image/gif": "gif" };
/**
 * sharp's { r, g, b, alpha } in the CSS rgba form (the only colour syntax here; BRAND1 B-03 pins it). CF-IMAGES-HEALTH Part 2 (root cause, diagnostic 2026-12-15): the binding
 * REJECTS an 8-digit (#RRGGBBAA) or 4-digit hex `background` with error 9432 — that broke every fit "pad" call (the logo
 * pipeline and its health probe). The rgba form, "transparent" and #RRGGBB work; rgba keeps the transparent letterbox.
 */
const channel = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
const cssColour = (c?: { r: number; g: number; b: number; alpha?: number }) =>
  c ? `rgba(${channel(c.r)}, ${channel(c.g)}, ${channel(c.b)}, ${Math.max(0, Math.min(1, c.alpha ?? 1))})` : undefined;

export function makeCfSharp(images: ImagesBinding) {
  function sharp(input: Uint8Array | { create: unknown }, opts: { limitInputPixels?: number } = {}) {
    const bytes = input instanceof Uint8Array ? input : Uint8Array.from(Buffer.from(CREATE_PNG, "base64"));
    const ops: Op[] = [];
    let out: Out = { format: "image/png" };
    const info = async () => {
      const i = await images.info(toStream(bytes));
      const format = FORMATS[i.format];
      if (!format || !i.width || !i.height) throw new Error("UNREADABLE_IMAGE");
      if (opts.limitInputPixels && i.width * i.height > opts.limitInputPixels) throw new Error("INPUT_TOO_LARGE");
      return { format, width: i.width, height: i.height };
    };
    const chain = {
      metadata: async () => ({ ...(await info()), orientation: undefined as number | undefined }),
      rotate: () => chain,
      resize(a: number | { width?: number; height?: number; fit?: string; withoutEnlargement?: boolean }, b?: number, c?: { fit?: string; background?: { r: number; g: number; b: number; alpha?: number } }) {
        if (typeof a === "number") ops.push({ width: a, height: b, fit: c?.fit === "cover" ? "cover" : "pad", background: cssColour(c?.background) });
        else ops.push({ width: a.width, height: a.height, fit: a.fit === "cover" ? "cover" : a.withoutEnlargement ? "scale-down" : "contain" });
        return chain;
      },
      webp: (o: { quality?: number } = {}) => ((out = { format: "image/webp", quality: o.quality }), chain),
      png: () => ((out = { format: "image/png" }), chain),
      async toBuffer(o?: { resolveWithObject?: boolean }): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
        await info(); // decodes + enforces the pixel limit first (as sharp's failOn / limitInputPixels did)
        let t = images.input(toStream(bytes));
        for (const op of ops) t = t.transform(Object.fromEntries(Object.entries(op).filter(([, v]) => v !== undefined)));
        if (ops.length === 0) t = t.transform({});
        const res = (await t.output({ format: out.format, ...(out.quality ? { quality: out.quality } : {}) })).response();
        const data = cleanImage(new Uint8Array(await res.arrayBuffer()));
        if (!o?.resolveWithObject) return data;
        const oi = await images.info(toStream(data));
        return { data, info: { width: oi.width, height: oi.height, format: FORMATS[oi.format] } };
      },
    };
    return chain;
  }
  return sharp;
}

/** the Images binding when running on Cloudflare Workers, else null (Node: the real sharp is used) */
export async function cloudflareImages(): Promise<ImagesBinding | null> {
  if (typeof navigator === "undefined" || navigator.userAgent !== "Cloudflare-Workers") return null;
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const images = (getCloudflareContext().env as Record<string, unknown>).IMAGES as ImagesBinding | undefined;
  return images ?? null;
}
