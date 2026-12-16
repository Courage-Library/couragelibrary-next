/**
 * BULK-IMPORT-IMAGES (owner, 2026-12-16): the ONE rule for question figures and option images. Pure; safe in client
 * components. Only our own stored files are images: https, OUR Supabase host, the public bucket question-images, a file
 * named by the SHA-256 of its bytes (lib/images/content-upload.ts), so the name says nothing about the answer.
 * The address is compared as a whole string, never parsed and repaired: another host, http, data:, a port, a user part,
 * a query, a fragment, "..", "%2e", another folder or another extension is simply not equal.
 *   stored in the database   https://<our host>/storage/v1/object/public/question-images/questions/<64 hex>.webp
 *   shown to people          /media/questions/<64 hex>.webp (our own address, app/media/questions/[file]/route.ts)
 */
import { CONTENT_IMAGE_MAX_WIDTH } from "@/lib/images/content-image-rules";

export const QUESTION_IMAGE_BUCKET = "question-images";
export const QUESTION_IMAGE_FOLDER = "questions";
export const QUESTION_MEDIA_PREFIX = "/media/questions";
/** never drawn larger than the stored file can be */
export const QUESTION_IMAGE_MAX_WIDTH = CONTENT_IMAGE_MAX_WIDTH;

const FILE = /^([0-9a-f]{64})\.webp$/;
const STORED_PATH = `/storage/v1/object/public/${QUESTION_IMAGE_BUCKET}/${QUESTION_IMAGE_FOLDER}/`;

/** the content hash of `<64 hex>.webp`; null for any other file name */
export function questionImageFileHash(file: string): string | null {
  return FILE.exec(file)?.[1] ?? null;
}

function storageOrigin(supabaseUrl: string | undefined): string | null {
  const base = (supabaseUrl ?? "").replace(/\/$/, "");
  return /^https:\/\/[a-z0-9.-]+$/.test(base) ? base : null;
}

/** the content hash of one of OUR stored question images; null for everything else (fails closed without our host) */
export function storedQuestionImageHash(url: unknown, supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): string | null {
  const origin = storageOrigin(supabaseUrl);
  if (!origin || typeof url !== "string" || !url.startsWith(origin + STORED_PATH)) return null;
  return questionImageFileHash(url.slice(origin.length + STORED_PATH.length));
}

export const questionMediaUrl = (hash: string) => `${QUESTION_MEDIA_PREFIX}/${hash}.webp`;

/** the address an image is loaded from: our own one, or null (a value that is not our stored image is never loaded) */
export function questionImageSrc(value: unknown, supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL): string | null {
  if (typeof value === "string" && value.startsWith(`${QUESTION_MEDIA_PREFIX}/`)) {
    const hash = questionImageFileHash(value.slice(QUESTION_MEDIA_PREFIX.length + 1));
    return hash ? questionMediaUrl(hash) : null;
  }
  const hash = storedQuestionImageHash(value, supabaseUrl);
  return hash ? questionMediaUrl(hash) : null;
}

const LINK_SCHEME = /^(?:https?|ftp|file|blob|data|javascript|vbscript):\S+$/i;
const LINK_OTHER = /^(?:\/\/\S+|www\.\S+|\S+\.(?:webp|png|jpe?g|gif|svg|avif|bmp|tiff?|ico)(?:[?#]\S*)?)$/i;
const LINK_MARKDOWN = /^!?\[[^\]]*\]\([^)]*\)$/;
/** is the WHOLE value a link or an image path? Such a value in an image / mixed option is an image, or it is refused;
 *  it never becomes option text. A sentence that mentions a link is text. */
export function looksLikeImageLink(value: string): boolean {
  const v = value.trim();
  return LINK_SCHEME.test(v) || LINK_OTHER.test(v) || LINK_MARKDOWN.test(v);
}

export interface FigureSource {
  question_image_url?: string | null;
  options?: ReadonlyArray<{ option_image_url?: string | null }> | null;
}
const hashAtEnd = (url: string | null | undefined) => /([0-9a-f]{64})\.webp$/.exec(url ?? "")?.[1] ?? null;

/** the figures of a question as one text; "" for a text-only question. The option images are sorted: another order is
 *  the same question. Migration 173 builds exactly this text in SQL. */
export function figureKey(q: FigureSource): string {
  const figure = hashAtEnd(q.question_image_url);
  const options = (q.options ?? []).map((o) => hashAtEnd(o.option_image_url)).filter((h): h is string => h !== null).sort();
  return [...(figure ? [`qimg${figure}`] : []), ...options.map((h) => `oimg${h}`)].join(" ");
}

/** what the duplicate checksum is taken of: the wording, plus the figures when there are any (owner, option B) */
export function duplicateText(stem: string, q: FigureSource): string {
  const key = figureKey(q);
  return key ? `${stem}\n${key}` : stem;
}

// alt texts: kept here, not in the "use client" component file — server pages call them (a client function cannot be called
// on the server)
export const figureAlt = (questionNumber?: number | null) => (questionNumber ? `Figure for question ${questionNumber}` : "Figure for the question");
export const optionImageAlt = (key: string) => `Option ${key} image`;
