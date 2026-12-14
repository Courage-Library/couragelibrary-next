import { notFound } from "next/navigation";
import { TaxonomyManager } from "@/app/(site)/admin/master-tree/taxonomy-manager";
import type { NodeHistoryEntry, NodeUsage } from "@/lib/taxonomy/node-panel";
import type { SubjectType, TaxonomyAlias, TaxonomyNode, TaxonomyNodeType, TaxonomyTreeNode } from "@/services/taxonomy/taxonomy.rules";

/**
 * ADMIN-UX-10 test fixture: the REAL Master tree screen with made-up nodes, for the owner's screenshots (decision 146) — WITHOUT
 * any sign-in, session or Supabase call. Safety:
 *   - a route only in a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) — never in a deployed build; and a
 *     404 on a production deployment anyway (defence in depth)
 *   - no server read: every node below is invented (fake ids, topic names only, no people); buttons that save call the
 *     real server actions, which refuse without an admin session (nothing can change)
 * ?state= browse (default) | selected | reorder | merge | inactive | history | subject | concept
 */
export const dynamic = "force-dynamic";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Hindi names as escapes (the fixture source stays ASCII)
const HI = {
  quant: "मात्रात्मक योग्यता",
  number: "संख्या पद्धति",
  percent: "प्रतिशत",
  profit: "लाभ और हानि",
  ratio: "अनुपात और समानुपात",
  si: "साधारण ब्याज",
  ci: "चक्रवृद्धि ब्याज",
  avg: "औसत",
  work: "समय और कार्य",
};

type Row = [n: number, parent: number | null, type: TaxonomyNodeType, name: string, slug: string, opts?: Partial<TaxonomyNode>];
const ROWS: Row[] = [
  [1, null, "SUBJECT", "Quantitative Aptitude", "quantitative-aptitude", { nameHi: HI.quant, subjectType: "APTITUDE" as SubjectType }],
  [2, null, "SUBJECT", "Reasoning", "reasoning", { subjectType: "REASONING" as SubjectType }],
  [3, null, "SUBJECT", "General Awareness", "general-awareness"],
  [4, null, "SUBJECT", "Old Mathematics", "old-mathematics", { isActive: false }],
  [10, 1, "TOPIC", "Number System", "number-system", { nameHi: HI.number }],
  [11, 10, "SUBTOPIC", "Divisibility rules", "divisibility-rules"],
  [12, 10, "SUBTOPIC", "HCF and LCM", "hcf-and-lcm"],
  [20, 1, "TOPIC", "Percentage", "percentage", { nameHi: HI.percent }],
  [21, 20, "SUBTOPIC", "Successive percentage change", "successive-percentage-change"],
  [22, 20, "SUBTOPIC", "Percentage to fraction", "percentage-to-fraction"],
  [23, 22, "CONCEPT", "Common fraction equivalents", "common-fraction-equivalents"],
  [30, 1, "TOPIC", "Profit and Loss", "profit-and-loss", { nameHi: HI.profit }],
  [31, 30, "SUBTOPIC", "Discount", "discount"],
  [32, 30, "SUBTOPIC", "Marked price", "marked-price"],
  [40, 1, "TOPIC", "Ratio and Proportion", "ratio-and-proportion", { nameHi: HI.ratio }],
  [41, 40, "SUBTOPIC", "Partnership", "partnership"],
  [42, 41, "CONCEPT", "Profit sharing ratio", "profit-sharing-ratio"],
  [50, 1, "TOPIC", "Simple Interest", "simple-interest", { nameHi: HI.si }],
  [55, 1, "TOPIC", "Compound Interest", "compound-interest", { nameHi: HI.ci }],
  [60, 1, "TOPIC", "Average", "average", { nameHi: HI.avg }],
  [65, 1, "TOPIC", "Time and Work", "time-and-work", { nameHi: HI.work }],
  [70, 1, "TOPIC", "Mixed arithmetic (legacy)", "mixed-arithmetic-legacy", { isInternal: true }],
  [75, 1, "TOPIC", "Old percentage practice", "old-percentage-practice", { isActive: false }],
  [80, 1, "TOPIC", "Percent problems", "percent-problems", { isActive: false, mergedInto: id(20) }],
  [100, 2, "TOPIC", "Coding-Decoding", "coding-decoding"],
  [101, 2, "TOPIC", "Blood Relations", "blood-relations"],
  [110, 3, "TOPIC", "Indian Polity", "indian-polity"],
];

function nodes(): TaxonomyNode[] {
  const byN = new Map<number, Row>(ROWS.map((r) => [r[0], r]));
  const pathOf = (n: number): string => {
    const r = byN.get(n) as Row;
    return r[1] === null ? r[4].replace(/-/g, "_") : `${pathOf(r[1])}.${r[4].replace(/-/g, "_")}`;
  };
  const rootOf = (n: number): number => {
    const r = byN.get(n) as Row;
    return r[1] === null ? n : rootOf(r[1]);
  };
  return ROWS.map(([n, parent, type, name, slug, o], i) => ({
    id: id(n),
    parentId: parent === null ? null : id(parent),
    rootSubjectId: type === "SUBJECT" ? null : id(rootOf(n)),
    name,
    slug,
    nodeType: type,
    depth: pathOf(n).split(".").length,
    path: pathOf(n),
    displayOrder: i,
    isActive: true,
    nameHi: null,
    subjectType: null,
    stateCode: null,
    mergedInto: null,
    isInternal: false,
    lessonAtTopic: false,
    ...o,
  }));
}

/** the fixture's own tree build (rows are already in display order) — no service import */
function toTree(list: TaxonomyNode[]): TaxonomyTreeNode[] {
  const byId = new Map<string, TaxonomyTreeNode>(list.map((n) => [n.id, { ...n, children: [] }]));
  const roots: TaxonomyTreeNode[] = [];
  byId.forEach((n) => {
    const parent = n.parentId ? byId.get(n.parentId) : undefined;
    if (parent) parent.children.push(n);
    else roots.push(n);
  });
  return roots;
}

const ALIASES: TaxonomyAlias[] = [
  { id: id(901), nodeId: id(20), alias: "Percent", normalized: "percent", language: "en", source: "OWNER" },
  { id: id(902), nodeId: id(20), alias: "Percent problems", normalized: "percent problems", language: "en", source: "OWNER" },
  { id: id(903), nodeId: id(30), alias: "P and L", normalized: "p and l", language: "en", source: "INTAKE" },
  { id: id(904), nodeId: id(12), alias: "GCD and LCM", normalized: "gcd and lcm", language: "en", source: "INTAKE" },
];

const LESSONS: Record<string, "DRAFT" | "PUBLISHED"> = {
  [id(10)]: "PUBLISHED",
  [id(11)]: "DRAFT",
  [id(12)]: "PUBLISHED",
  [id(20)]: "PUBLISHED",
  [id(22)]: "PUBLISHED",
  [id(30)]: "PUBLISHED",
  [id(50)]: "DRAFT",
  [id(65)]: "PUBLISHED",
};

const EXAMS = [
  { examTitle: "SSC CGL", versionNumber: 3, status: "PUBLISHED" as const, via: "NODE" as const },
  { examTitle: "SSC CHSL", versionNumber: 2, status: "PUBLISHED" as const, via: "NODE" as const },
  { examTitle: "RRB NTPC", versionNumber: 1, status: "DRAFT" as const, via: "ANCESTOR" as const },
];
const USAGE: Record<string, NodeUsage> = {
  [id(1)]: { nodeId: id(1), questions: null, exams: EXAMS },
  [id(20)]: { nodeId: id(20), questions: 148, exams: EXAMS },
  [id(42)]: { nodeId: id(42), questions: null, exams: [EXAMS[2]] },
};
const HISTORY: Record<string, NodeHistoryEntry[]> = {
  [id(20)]: [
    { id: id(951), action: "TAXONOMY_NODE_MERGE", actor: "editor@example.com", at: "2026-12-10T09:12:00.000Z", reason: "Duplicate of Percentage" },
    { id: id(952), action: "TAXONOMY_ALIAS_ADD", actor: "editor@example.com", at: "2026-12-02T14:40:00.000Z", reason: null },
    { id: id(953), action: "TAXONOMY_NODE_DETAILS", actor: "editor@example.com", at: "2026-11-21T08:05:00.000Z", reason: null },
    { id: id(954), action: "TAXONOMY_NODE_CREATE", actor: "editor@example.com", at: "2026-10-30T11:00:00.000Z", reason: null },
  ],
};

export default async function MasterTreeFixturePage({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const { state = "browse" } = await searchParams;
  const pct = id(20);
  const start: Record<string, { selectedId?: string; reorder?: boolean; panelMode?: "merge" | "inactive" | "history" }> = {
    browse: {},
    selected: { selectedId: pct },
    reorder: { reorder: true },
    merge: { selectedId: pct, panelMode: "merge" },
    inactive: { selectedId: pct, panelMode: "inactive" },
    history: { selectedId: pct, panelMode: "history" },
    subject: { selectedId: id(1) },
    concept: { selectedId: id(42) },
  };
  return (
    <TaxonomyManager
      tree={toTree(nodes())}
      aliases={ALIASES}
      lessonStatus={LESSONS}
      loadError={null}
      fixture={{ usage: USAGE, history: HISTORY, subjectId: id(1), ...(start[state] || {}) }}
    />
  );
}
