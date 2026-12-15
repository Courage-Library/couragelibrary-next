/**
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): what an image's BYTES say — never its name or the browser's type.
 * Pure (Uint8Array in, Uint8Array out; no Node APIs), so the server pipelines, the browser preparation and the gates
 * all use the same code.
 *   sniffImageType     PNG / JPEG / WebP / GIF by magic bytes, else null (SVG, HTML, anything else)
 *   imageDimensions    width × height read from the header (PNG IHDR, JPEG SOFn, WebP VP8 / VP8L / VP8X, GIF screen)
 *                      — checked against the pixel limit BEFORE any decoder sees the file (decompression bombs)
 *   gifFrameCount      how many frames a GIF has; gifFirstFrame: a still GIF of frame 1 (comments / app data dropped)
 *   stripImageMetadata EXIF, XMP, PNG text (tEXt / zTXt / iTXt), eXIf, tIME, JPEG comments / APP1 / APP3–13 / APP15
 *                      removed; the pixels and the colour data (ICC, JFIF, Adobe) are kept byte for byte
 *   imageMetadata      what metadata is still present (the gates and cleanImage use it)
 * Why our own stripping: the Cloudflare Images binding KEEPS EXIF (incl. GPS) in its output, even with
 * metadata:"none" (CF-IMAGES-HEALTH diagnostic, 2026-12-15).
 */
export type ImageType = "png" | "jpeg" | "webp" | "gif";
export type ImageMetadata = { exif: boolean; xmp: boolean; text: boolean };

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

export function sniffImageType(b: Uint8Array): ImageType | null {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === "PNG" && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (b.length >= 6 && (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")) return "gif";
  return null;
}

/** width × height from the header, or null when the header is missing / malformed */
export function imageDimensions(b: Uint8Array): { width: number; height: number } | null {
  const t = sniffImageType(b);
  const ok = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  if (t === "png") return b.length >= 24 && ascii(b, 12, 4) === "IHDR" ? ok(u32be(b, 16), u32be(b, 20)) : null;
  if (t === "gif") return b.length >= 10 ? ok(u16le(b, 6), u16le(b, 8)) : null;
  if (t === "webp") {
    if (b.length < 30) return null;
    const id = ascii(b, 12, 4);
    if (id === "VP8X") return ok(u24le(b, 24) + 1, u24le(b, 27) + 1);
    if (id === "VP8 ") return b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a ? ok(u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff) : null;
    if (id === "VP8L") {
      if (b[20] !== 0x2f) return null;
      const bits = u32le(b, 21);
      return ok((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    return null;
  }
  if (t === "jpeg") {
    let p = 2;
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) return null;
      const m = b[p + 1];
      if (m === 0xff) {
        p++; // fill byte
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        p += 2;
        continue;
      }
      if (m === 0xd9 || m === 0xda) return null; // no frame header before the image data
      const len = u16be(b, p + 2);
      if (len < 2) return null;
      const sof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
      if (sof) return p + 9 <= b.length ? ok(u16be(b, p + 7), u16be(b, p + 5)) : null;
      p += 2 + len;
    }
    return null;
  }
  return null;
}

type GifBlock = { kind: "image" | "gce" | "other"; start: number; end: number };
/** the GIF's blocks after the header / screen descriptor / global colour table, or null when malformed */
function gifBlocks(b: Uint8Array): { head: number; blocks: GifBlock[] } | null {
  if (sniffImageType(b) !== "gif" || b.length < 13) return null;
  let p = 13;
  if (b[10] & 0x80) p += 3 * (1 << ((b[10] & 0x07) + 1));
  const head = p;
  const blocks: GifBlock[] = [];
  const skipSubBlocks = (q: number) => {
    while (q < b.length) {
      const n = b[q];
      q += 1 + n;
      if (n === 0) return q;
    }
    return -1;
  };
  while (p < b.length) {
    const start = p;
    if (b[p] === 0x3b) return { head, blocks }; // trailer
    if (b[p] === 0x21) {
      if (p + 2 > b.length) return null;
      const label = b[p + 1];
      const end = skipSubBlocks(p + 2);
      if (end < 0) return null;
      blocks.push({ kind: label === 0xf9 ? "gce" : "other", start, end });
      p = end;
    } else if (b[p] === 0x2c) {
      if (p + 10 > b.length) return null;
      let q = p + 10;
      if (b[p + 9] & 0x80) q += 3 * (1 << ((b[p + 9] & 0x07) + 1));
      const end = skipSubBlocks(q + 1); // + the LZW minimum code size byte
      if (end < 0) return null;
      blocks.push({ kind: "image", start, end });
      p = end;
    } else return null;
  }
  return null; // no trailer
}

export function gifFrameCount(b: Uint8Array): number | null {
  const g = gifBlocks(b);
  return g ? g.blocks.filter((x) => x.kind === "image").length : null;
}

/** a still GIF holding only frame 1 (and its graphic control extension); comments / application data dropped */
export function gifFirstFrame(b: Uint8Array): Uint8Array | null {
  const g = gifBlocks(b);
  if (!g) return null;
  const i = g.blocks.findIndex((x) => x.kind === "image");
  if (i < 0) return null;
  const gce = i > 0 && g.blocks[i - 1].kind === "gce" ? [b.subarray(g.blocks[i - 1].start, g.blocks[i - 1].end)] : [];
  return concat([b.subarray(0, g.head), ...gce, b.subarray(g.blocks[i].start, g.blocks[i].end), Uint8Array.of(0x3b)]);
}

const PNG_DROP = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
const JPEG_KEEP_APP = new Set([0xe0, 0xe2, 0xee]); // JFIF, ICC profile, Adobe (colour transform)

/** the image without metadata; throws MALFORMED_IMAGE for a broken container, UNSUPPORTED_IMAGE for other types */
export function stripImageMetadata(b: Uint8Array): Uint8Array {
  const t = sniffImageType(b);
  if (t === "webp") {
    const parts: Uint8Array[] = [];
    let p = 12;
    while (p + 8 <= b.length) {
      const id = ascii(b, p, 4);
      const len = u32le(b, p + 4);
      const end = p + 8 + len + (len & 1);
      if (end > b.length + (len & 1)) throw new Error("MALFORMED_IMAGE");
      if (id !== "EXIF" && id !== "XMP ") {
        const chunk = b.slice(p, Math.min(end, b.length));
        if (id === "VP8X") chunk[8] &= ~(0x08 | 0x04); // the EXIF / XMP flags
        parts.push(chunk);
      }
      p = end;
    }
    if (p !== b.length && p !== b.length + 1) throw new Error("MALFORMED_IMAGE");
    const body = concat(parts);
    const out = new Uint8Array(12 + body.length);
    out.set(b.subarray(0, 12));
    out.set(body, 12);
    const size = out.length - 8;
    out[4] = size & 0xff;
    out[5] = (size >>> 8) & 0xff;
    out[6] = (size >>> 16) & 0xff;
    out[7] = (size >>> 24) & 0xff;
    return out;
  }
  if (t === "png") {
    const parts: Uint8Array[] = [b.subarray(0, 8)];
    let p = 8;
    while (p + 12 <= b.length) {
      const len = u32be(b, p);
      const id = ascii(b, p + 4, 4);
      const end = p + 12 + len;
      if (end > b.length) throw new Error("MALFORMED_IMAGE");
      if (!PNG_DROP.has(id)) parts.push(b.subarray(p, end));
      p = end;
      if (id === "IEND") break;
    }
    if (ascii(b, p - 8, 4) !== "IEND") throw new Error("MALFORMED_IMAGE");
    return concat(parts);
  }
  if (t === "jpeg") {
    const parts: Uint8Array[] = [b.subarray(0, 2)];
    let p = 2;
    while (p + 4 <= b.length) {
      if (b[p] !== 0xff) throw new Error("MALFORMED_IMAGE");
      const m = b[p + 1];
      if (m === 0xda) {
        parts.push(b.subarray(p)); // the scan data and everything after it, unchanged
        return concat(parts);
      }
      const len = u16be(b, p + 2);
      if (len < 2 || p + 2 + len > b.length) throw new Error("MALFORMED_IMAGE");
      const isApp = m >= 0xe0 && m <= 0xef;
      if (!(m === 0xfe || (isApp && !JPEG_KEEP_APP.has(m)))) parts.push(b.subarray(p, p + 2 + len));
      p += 2 + len;
    }
    throw new Error("MALFORMED_IMAGE");
  }
  throw new Error("UNSUPPORTED_IMAGE");
}

/** which metadata an image still carries (GIF: comment / application extensions count as text) */
export function imageMetadata(b: Uint8Array): ImageMetadata {
  const r: ImageMetadata = { exif: false, xmp: false, text: false };
  const t = sniffImageType(b);
  if (t === "webp") {
    for (let p = 12; p + 8 <= b.length; ) {
      const id = ascii(b, p, 4);
      const len = u32le(b, p + 4);
      if (id === "EXIF") r.exif = true;
      if (id === "XMP ") r.xmp = true;
      p += 8 + len + (len & 1);
    }
  } else if (t === "png") {
    for (let p = 8; p + 12 <= b.length; ) {
      const len = u32be(b, p);
      const id = ascii(b, p + 4, 4);
      if (id === "eXIf") r.exif = true;
      if (id === "tEXt" || id === "zTXt" || id === "iTXt") {
        r.text = true;
        if (ascii(b, p + 8, 17) === "XML:com.adobe.xmp") r.xmp = true;
      }
      p += 12 + len;
    }
  } else if (t === "jpeg") {
    for (let p = 2; p + 4 <= b.length && b[p] === 0xff; ) {
      const m = b[p + 1];
      if (m === 0xda || m === 0xd9) break;
      const len = u16be(b, p + 2);
      if (m === 0xe1) {
        if (ascii(b, p + 4, 4) === "Exif") r.exif = true;
        else r.xmp = true;
      } else if (m === 0xfe || (m >= 0xe3 && m <= 0xef && m !== 0xee)) r.text = true;
      p += 2 + len;
    }
  } else if (t === "gif") {
    const g = gifBlocks(b);
    if (g) for (const x of g.blocks) if (x.kind === "other") r.text = true;
  }
  return r;
}
