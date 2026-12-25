/**
 * F8 (#80) + USERNAME-1 + ONBOARD-1 (decision 120 as amended 19 Dec 2026, owner answers D3–D6, Q1–Q3) — username rules (pure;
 * unit-gated in scripts/test_onboard1.cjs, scripts/test_username1.cjs and scripts/test_f8_profile.cjs). The database is
 * authoritative (fn_username_rule_check, migration 177, seeded from THESE lists — the gates check they stay identical);
 * this module only gives instant feedback in the form.
 *   format       3–20 characters: lowercase letters, digits and "_"; starts with a letter; no "__"; does not end with "_".
 *                Unique case-insensitively (stored lower-case).
 *   reserved     route / service words, matched exactly (also with "_" removed)
 *   impersonation (D5) words of 5+ letters are blocked anywhere in the name; shorter words only at the start of the name
 *                when followed by "_", a digit or the end ("ssc_topper", "upsc2027" blocked; "navya", "veerendra"
 *                allowed). Look-alike characters count (0→o, 1→i, 3→e, 4→a, 5→s, 7→t).
 *   allow-list   (Q2) a word on it is taken out before the "anywhere" checks ("badminton_fan" is not "admin")
 *   abuse        PROFANITY = anywhere after folding look-alikes; PROFANITY_EXACT = only as a whole word, i.e. a part of
 *                the name between "_" / digits (Q3: "peacock" and "butterfly" stay allowed)
 *   contact      no phone numbers (a run of 6+ digits, or 8+ digits in all), mail providers or links
 *   automatic    (D3) a random Courage animal + "_" + 4 digits (5 on collision), e.g. eagle_4821 — never the real name or
 *                the e-mail; the 8 existing aspirant_NNNNNN names stay
 *   change       the first change is free; after that once every 30 days; a released name is held for 30 days (D4)
 */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const USERNAME_CHANGE_DAYS = 30;
/** a released username stays unavailable to OTHER users for this many days (D4) */
export const USERNAME_HOLD_DAYS = 30;
export const USERNAME_RX = /^[a-z][a-z0-9_]{2,19}$/;

/** D3: the automatic-name animals (never "tiger": that is Veer, the mascot) */
export const AUTO_ANIMALS = ["lion", "eagle", "elephant", "owl", "peacock", "horse", "rhino", "dolphin", "fox", "butterfly"] as const;
/** an automatic username: the new animal names (177) or the older aspirant_ names (134), which existing users keep */
export const AUTO_USERNAME_RX = /^(?:(?:lion|eagle|elephant|owl|peacock|horse|rhino|dolphin|fox|butterfly)_\d{4,5}|aspirant_\d{6,7})$/;

/** exact matches only (routes and service words); the D5 words live in IMPERSONATION_TERMS */
export const RESERVED_USERNAMES = [
  "about", "account", "accounts", "administrator", "anonymous", "api", "articles", "aspirant", "auth", "billing", "ceo",
  "contact", "courage_library", "dashboard", "email", "exam", "exams", "founder", "grievance", "guest", "help", "helpdesk",
  "learn", "legal", "library", "login", "logout", "mail", "me", "mock", "mocks", "mod", "null", "owner", "payments",
  "practice", "privacy", "profile", "profiles", "register", "root", "security", "settings", "signin", "signup", "system",
  "team", "terms", "test", "tests", "undefined", "user", "users", "www", "you",
] as const;

/** D5 (owner, 19 Dec 2026): impersonation of the service, staff, the mascot, government or exam bodies */
export const IMPERSONATION_TERMS = [
  "veer", "courage", "couragelibrary", "admin", "staff", "support", "moderator", "official", "govt", "sarkari", "army",
  "navy", "airforce", "police", "bsf", "crpf", "cisf", "itbp", "railway", "ssc", "upsc", "rrb", "ibps", "sbi", "rbi", "nta",
] as const;
/** a D5 word this long or longer is blocked anywhere in the name; a shorter one only at the start */
export const IMPERSONATION_CONTAINS_MIN = 5;

/** blocked anywhere in the name, after folding look-alikes (starter list D6; owner / staff maintain it later, Phase C) */
export const PROFANITY_TERMS = [
  "asshole", "bastard", "behenchod", "benchod", "bhenchod", "bhadwa", "bhadva", "bhosda", "bhosadi", "bhosdi", "bitch",
  "boobs", "bullshit", "chootiya", "chutia", "chutiya", "cunt", "dick", "faggot", "fuck", "gaandu", "gandu", "harami",
  "haramjada", "haramkhor", "haramzada", "jhaant", "jhatu", "lauda", "lavda", "lawda", "lund", "madarchod", "maderchod",
  "nigga", "nigger", "penis", "porno", "pornhub", "pussy", "rapist", "retard", "sexy", "shithead", "slut", "vagina",
  "whore", "xxx",
] as const;

/** blocked only as a whole word (a part of the name between "_" and digits): short words that live inside real names
 *  and words ("peacock", "butterfly", "Ishita", "Randive", "Pornima", "grapes" stay allowed) */
export const PROFANITY_EXACT_TERMS = [
  "anal", "ass", "bc", "bkc", "bkl", "bsdk", "butt", "chut", "cock", "cum", "fag", "lodu", "mc", "mkc", "porn", "randi",
  "rape", "sex", "shit", "tits",
] as const;

/** Q2: taken out of the name before the "anywhere" checks (owner / staff maintain it later, Phase C) */
export const ALLOWED_WORDS = ["badminton"] as const;

const CONTACT_RX = /(gmail|yahoo|outlook|hotmail|rediffmail|icloud|protonmail|http|www)/;
const FOLD: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" };

/** Lower-case, trimmed; the stored form. */
export function normalizeUsername(input: string): string {
  return String(input ?? "").trim().toLowerCase();
}

/** Look-alike characters → letters, then letters only (the "anywhere" checks). */
export function foldForProfanity(u: string): string {
  return normalizeUsername(u)
    .split("")
    .map((c) => FOLD[c] ?? c)
    .join("")
    .replace(/[^a-z]/g, "");
}

// the same order as the database (longest first, then alphabetical)
const ALLOWED_ORDER = [...ALLOWED_WORDS].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));

function removeAllowed(s: string): string {
  let out = s;
  for (const w of ALLOWED_ORDER) out = out.split(w).join("");
  return out;
}

/** The whole-word parts of a name: split on "_" (look-alikes folded) and on "_" / digits. */
export function usernameWords(u: string): string[] {
  const words = new Set<string>();
  for (const p of u.split(/_+/)) {
    const f = foldForProfanity(p);
    if (f) words.add(f);
  }
  for (const p of u.split(/[_0-9]+/)) if (p) words.add(p);
  return [...words];
}

/** D5 + Q1: a short impersonation word at the start, followed by "_", a digit or the end (look-alikes in the word count). */
function startsWithShortWord(u: string, w: string): boolean {
  const head = u.slice(0, w.length).split("").map((c) => FOLD[c] ?? c).join("");
  if (head !== w) return false;
  const next = u.charAt(w.length);
  return next === "" || next === "_" || /[0-9]/.test(next);
}

export type UsernameCheck = "OK" | "INVALID_FORMAT" | "NOT_ALLOWED";

export function checkUsername(input: string): UsernameCheck {
  const u = normalizeUsername(input);
  if (!USERNAME_RX.test(u) || u.includes("__") || u.endsWith("_")) return "INVALID_FORMAT";
  const plain = u.replace(/_/g, "");
  if ((RESERVED_USERNAMES as readonly string[]).some((t) => t === u || t.replace(/_/g, "") === plain)) return "NOT_ALLOWED";
  if (/[0-9]{6,}/.test(u) || u.replace(/[^0-9]/g, "").length >= 8) return "NOT_ALLOWED"; // phone-like
  if (CONTACT_RX.test(u)) return "NOT_ALLOWED"; // e-mail / link-like
  const plainA = removeAllowed(plain);
  const foldA = removeAllowed(foldForProfanity(u));
  for (const w of IMPERSONATION_TERMS) {
    if (w.length >= IMPERSONATION_CONTAINS_MIN ? plainA.includes(w) || foldA.includes(w) : startsWithShortWord(u, w)) return "NOT_ALLOWED";
  }
  if (PROFANITY_TERMS.some((t) => foldA.includes(t))) return "NOT_ALLOWED";
  const words = usernameWords(u);
  if (PROFANITY_EXACT_TERMS.some((t) => words.includes(t))) return "NOT_ALLOWED";
  return "OK";
}

/**
 * D3: one automatic-name candidate (the database trigger does the same and also checks the rules, uniqueness and the
 * hold). `digits` is 4, or 5 after collisions. `rand` returns a number in [0, 1).
 */
export function autoUsernameCandidate(rand: () => number = Math.random, digits: 4 | 5 = 4): string {
  // owner 24 Dec 2026 (bug): no generator may produce a name that fails our own rules — 1,970 of the 1,100,000 animal names
  // fold into a blocked word (e.g. digits read as letters). Like fn_username_auto_pick (EXIT only on rule check OK), a
  // candidate that fails checkUsername is never returned: the next number is tried (gate ONBOARD-1-C OC-11)
  const animal = AUTO_ANIMALS[Math.min(AUTO_ANIMALS.length - 1, Math.floor(rand() * AUTO_ANIMALS.length))];
  const size = 10 ** digits;
  const start = Math.min(size - 1, Math.floor(rand() * size));
  for (let i = 0; i < size; i++) {
    const name = `${animal}_${String((start + i) % size).padStart(digits, "0")}`;
    if (checkUsername(name) === "OK") return name;
  }
  throw new Error("USERNAME: no automatic name passes the rules");
}

/** The next day a username may change again (null = it may change now). */
export function nextChangeAllowedAt(changedAt: string | null, now: Date = new Date()): Date | null {
  if (!changedAt) return null;
  const next = new Date(new Date(changedAt).getTime() + USERNAME_CHANGE_DAYS * 86_400_000);
  return next.getTime() > now.getTime() ? next : null;
}

/** ONBOARD-FIX-1 (owner, mockup v4): students see "Courage ID" — the username keeps its name in code and the database. */
export const USERNAME_COPY = {
  rules: `${USERNAME_MIN}–${USERNAME_MAX} characters: lowercase letters, numbers and "_", starting with a letter. Others see only your Courage ID — never your name, e-mail or phone. Your first change is free; after that you can change it once every ${USERNAME_CHANGE_DAYS} days.`,
  results: {
    SET: "Courage ID saved.",
    UNCHANGED: "That is already your Courage ID.",
    INVALID_FORMAT: `Use ${USERNAME_MIN}–${USERNAME_MAX} characters: lowercase letters, numbers or "_" (not two "_" in a row, not at the end), starting with a letter.`,
    NOT_ALLOWED: "This Courage ID is not allowed (official names, rude words, phone numbers and e-mail addresses cannot be used). Please choose another.",
    TAKEN: "This Courage ID is not available. Please choose another.",
    TOO_SOON: `You can change your Courage ID once every ${USERNAME_CHANGE_DAYS} days.`,
    NOT_SIGNED_IN: "Sign in to choose a Courage ID.",
    FAILED: "Could not save your Courage ID. Please try again.",
  } as Record<string, string>,
  /** USERNAME-1: the availability check answers yes / no only */
  availability: {
    AVAILABLE: "Available.",
    NOT_AVAILABLE: "Not available. Please choose another.",
    INVALID_FORMAT: `Use ${USERNAME_MIN}–${USERNAME_MAX} characters: lowercase letters, numbers or "_", starting with a letter.`,
    NOT_ALLOWED: "This Courage ID is not allowed. Please choose another.",
    RATE_LIMITED: "Too many checks. Please wait a minute.",
    NOT_SIGNED_IN: "Sign in to check a Courage ID.",
    FAILED: "Could not check right now. Please try again.",
  } as Record<string, string>,
} as const;
