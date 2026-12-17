/**
 * CYCLE-AI-PREFILL (owner, 2026-12-18): the OFFICIAL WEBSITES an AI answer may cite for an exam's recruitment dates. This
 * list is the owner's to edit. Pure: no React, no env — the admin client, the prompt and the gate all read it.
 *
 * How an exam finds its entry: the FIRST entry (top to bottom) whose `match` words appear in the exam's title or address
 * (slug), or in its conducting body's name or address, wins. Specific exams (AFCAT, IAF Agniveer, RPF …) therefore come
 * BEFORE the general bodies (UPSC, RRB …). A word matches whole words only ("rrb" matches "RRB NTPC", not "rrbx").
 *
 * Domains: a source link counts as official only when it is https and its host IS one of the domains or a sub-domain of
 * one ("ssc.gov.in" also allows "www.ssc.gov.in", never "fake-ssc.gov.in" or "ssc.gov.in.example.com"). A domain whose
 * first part ends in "*" ("rrb*.gov.in") allows that first part followed by letters / digits only ("rrbchennai.gov.in").
 *
 * `fullName` (optional) is the exam's full official name used in the prompt; without it the exam title is used.
 * An exam with NO entry: "Fill from AI" is off with "Add this exam's official website first".
 */
export interface OfficialSourceEntry {
  /** a short label for this entry (shown nowhere to students) */
  body: string;
  /** whole words looked for in the exam title / slug and the conducting body's name / slug (lower case) */
  match: readonly string[];
  domains: readonly string[];
  /** exam full names by exam word (e.g. { cgl: "Combined Graduate Level Examination" }) */
  fullNames?: Readonly<Record<string, string>>;
}

export const OFFICIAL_SOURCES: readonly OfficialSourceEntry[] = [
  // ---- specific exams first
  { body: "Indian Air Force (AFCAT)", match: ["afcat"], domains: ["afcat.cdac.in"], fullNames: { afcat: "Air Force Common Admission Test" } },
  { body: "Indian Air Force (Agniveer Vayu)", match: ["agniveer vayu", "agniveervayu", "agnipath vayu", "iaf agniveer", "air force agniveer"], domains: ["agnipathvayu.cdac.in"] },
  { body: "Railway Protection Force", match: ["rpf", "railway protection force"], domains: ["indianrailways.gov.in"] },
  { body: "Indian Army", match: ["indian army", "army"], domains: ["joinindianarmy.nic.in"] },
  { body: "Indian Navy", match: ["indian navy", "navy"], domains: ["joinindiannavy.gov.in"] },
  { body: "Border Security Force", match: ["bsf", "border security force"], domains: ["rectt.bsf.gov.in"] },
  // ---- conducting bodies
  {
    body: "Staff Selection Commission",
    match: ["ssc", "staff selection commission"],
    domains: ["ssc.gov.in", "ssc.nic.in"],
    fullNames: {
      cgl: "Combined Graduate Level Examination",
      chsl: "Combined Higher Secondary (10+2) Level Examination",
      mts: "Multi-Tasking (Non-Technical) Staff and Havaldar Examination",
      gd: "Constable (GD) in Central Armed Police Forces (CAPFs), SSF, Rifleman (GD) in Assam Rifles and Sepoy in NCB Examination",
      cpo: "Sub-Inspector in Delhi Police and Central Armed Police Forces Examination",
    },
  },
  {
    body: "Union Public Service Commission",
    match: ["upsc", "union public service commission"],
    domains: ["upsc.gov.in", "upsconline.nic.in"],
    fullNames: { cds: "Combined Defence Services Examination", nda: "National Defence Academy and Naval Academy Examination", cse: "Civil Services Examination" },
  },
  {
    body: "Railway Recruitment Boards",
    match: ["rrb", "railway recruitment board", "railway recruitment boards"],
    domains: ["rrbcdg.gov.in", "rrb*.gov.in"],
    fullNames: { ntpc: "Non-Technical Popular Categories", "group d": "Level 1 (Group D) Posts", alp: "Assistant Loco Pilot", je: "Junior Engineer" },
  },
  { body: "Institute of Banking Personnel Selection", match: ["ibps", "institute of banking personnel selection"], domains: ["ibps.in"] },
  { body: "UP Police Recruitment and Promotion Board", match: ["upprpb", "uppbpb", "up police", "uttar pradesh police"], domains: ["uppbpb.gov.in"] },
  { body: "Bihar Public Service Commission", match: ["bpsc", "bihar public service commission"], domains: ["bpsc.bihar.gov.in"] },
];

/** what the Add / Edit cycle panel knows about an exam for the prompt (lib/admin/cycle-ai-exams.ts builds it) */
export interface CycleAiExam {
  shortName: string;
  fullName: string;
  body: string;
  /** null = no allowlist entry → "Fill from AI" is off */
  domains: string[] | null;
}

export interface ExamIdentity {
  title: string;
  slug: string;
  orgName?: string | null;
  orgSlug?: string | null;
}

const norm = (s: string | null | undefined) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[-_]+/g, " ")
    .replace(/[^a-z0-9+() ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const hasWord = (hay: string, word: string) => {
  const w = norm(word);
  return w !== "" && ` ${hay} `.includes(` ${w} `);
};

/** The allowlist entry of an exam, or null (then "Fill from AI" is off). */
export function sourceEntryFor(exam: ExamIdentity, list: readonly OfficialSourceEntry[] = OFFICIAL_SOURCES): OfficialSourceEntry | null {
  const examHay = `${norm(exam.title)} ${norm(exam.slug)}`;
  const orgHay = `${norm(exam.orgName)} ${norm(exam.orgSlug)}`;
  // a specific-exam word in the exam itself wins over a body word in the conducting body
  for (const e of list) if (e.match.some((w) => hasWord(examHay, w))) return e;
  for (const e of list) if (e.match.some((w) => hasWord(orgHay, w))) return e;
  return null;
}

/** The exam's full official name from its entry, else its title. */
export function fullNameFor(exam: ExamIdentity, entry: OfficialSourceEntry | null): string {
  const hay = `${norm(exam.title)} ${norm(exam.slug)}`;
  for (const [word, name] of Object.entries(entry?.fullNames ?? {})) if (hasWord(hay, word)) return name;
  return exam.title.trim();
}

const DOMAIN = /^(?:[a-z0-9-]+\*?|[a-z0-9-]+)(?:\.[a-z0-9-]+)+$/;

/** host matches one allowlist domain (exact or sub-domain; "rrb*.gov.in" = "rrb" + letters / digits + ".gov.in") */
export function hostMatches(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  const d = domain.toLowerCase();
  if (!DOMAIN.test(d)) return false;
  const star = /^([a-z0-9-]+)\*(\..+)$/.exec(d);
  if (star) {
    const [, prefix, rest] = star;
    const labels = h.split(".");
    // the starred label may sit at any depth (a sub-domain of rrbchennai.gov.in counts too)
    for (let i = 0; i < labels.length; i++) {
      const tail = `.${labels.slice(i + 1).join(".")}`;
      if (tail === rest && labels[i].startsWith(prefix) && /^[a-z0-9]+$/.test(labels[i].slice(prefix.length))) return true;
    }
    return false;
  }
  return h === d || h.endsWith(`.${d}`);
}

/** A link is official when it is https (default port, no user / password) and its host is on the exam's list. */
export function isOfficialUrl(url: unknown, domains: readonly string[]): boolean {
  if (typeof url !== "string" || url.length > 2048 || url !== url.trim() || !/^https:\/\//i.test(url)) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port !== "" || !u.hostname) return false;
  return domains.some((d) => hostMatches(u.hostname, d));
}

/** "{official_domains}" of the prompt */
export function domainsText(domains: readonly string[]): string {
  return domains.map((d) => (d.includes("*") ? `${d} (the regional websites of this pattern, e.g. ${d.replace("*", "chennai")})` : d)).join(", ");
}
