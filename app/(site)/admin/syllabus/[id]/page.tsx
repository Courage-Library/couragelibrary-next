import type { Metadata } from "next";
import { QA_RUN_SLUG_LIKE } from "@/lib/qa/fixtures";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminPage } from "@/lib/auth/require-admin";
import { createAdminServerSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";
import { loadSyllabusEditorState } from "@/lib/syllabus/editor-state";
import { SyllabusEditor } from "@/components/admin/syllabus/syllabus-editor";
import { CA_CONTENT_SOURCE, type TopicRollup } from "@/lib/syllabus/editor-assist";
import { computePublishImpact } from "@/lib/syllabus/publish-impact";
import { loadTopicQuestionCounts } from "@/lib/syllabus/version-counts";
import type { TaxLite } from "@/lib/syllabus/version-view";
import type { SyllabusEditorNode, SyllabusTopicOption, SyllabusValidationReport, SyllabusVersionRow } from "@/types/syllabus";
import { StudioPageHeader } from "@/components/admin/studio/studio-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Syllabus editor | Courage Library Admin",
  robots: { index: false, follow: false },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GAP2-4b: draft editor (DRAFT) or read-only view (PUBLISHED / ARCHIVED). All writes go through server actions → RPCs.
 * ADMIN-UX-2 · Screen 2 (owner decision 134): the same reads plus, read-only and after the guard, the cycle year, the
 * publisher's display name, and published questions per topic / subtopic ("In bank", the checks' definition).
 */
export default async function AdminSyllabusVersionPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAdminPage({ permission: "syllabus.edit", path: "/admin/syllabus" });
  const { id: versionId } = await params;
  if (!UUID_RE.test(versionId)) notFound();
  const supabase = await createServerSupabaseClient();

  const { data: version } = await supabase
    .from("exam_syllabus_versions")
    .select("id, exam_id, exam_cycle_id, tier, version_number, version_tag, status, source_kind, is_active, created_at, published_at, archived_at, supersedes_version_id, updated_at")
    .eq("id", versionId)
    .maybeSingle();
  if (!version) {
    return (
      <div className="flex flex-col gap-3 font-sans text-fg">
        <StudioPageHeader title="Syllabus version not found" description="It may have been deleted (only drafts can be deleted)." />
        <Link href="/admin/syllabus" className="focus-ring w-fit rounded-badge text-body-sm text-link underline underline-offset-2">
          Back to all syllabus versions
        </Link>
      </div>
    );
  }
  const v = version as SyllabusVersionRow;

  const admin = createAdminServerSupabaseClient();
  const [examRes, editorState, taxRes, peerRes, cycleRes, auditRes, fromRes, savedRes] = await Promise.all([
    // inactive exams are invisible to the session client; read the title with the service role (after the guard)
    admin.from("exams").select("id, title, slug").eq("id", v.exam_id).maybeSingle(),
    loadSyllabusEditorState(supabase, v.id),
    // CA-2: a unit may map a TOPIC, SUBTOPIC or CONCEPT (shown as "Topic › Subtopic › Concept")
    supabase.from("canonical_taxonomy_nodes").select("id, name, slug, node_type, root_subject_id, parent_id, display_order, metadata").not("slug", "like", QA_RUN_SLUG_LIKE).in("node_type", ["SUBJECT", "TOPIC", "SUBTOPIC", "CONCEPT"]).eq("is_active", true),
    supabase
      .from("exam_syllabus_versions")
      .select("id, version_number, exam_cycle_id, tier")
      .eq("exam_id", v.exam_id)
      .eq("status", "PUBLISHED")
      .eq("is_active", true),
    v.exam_cycle_id ? admin.from("exam_cycles").select("cycle_year").eq("id", v.exam_cycle_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    // who published: the SYLLABUS_PUBLISH audit row (service role, after the guard); shown as a display name, never an e-mail
    v.published_at
      ? admin.from("admin_audit_logs").select("actor_id, created_at").eq("action_type", "SYLLABUS_PUBLISH").eq("target_id", v.id).order("created_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
    // ADMIN-UX-2 · Screen 2b (draft meta line): "Copied from Version N" and the latest node save
    v.supersedes_version_id ? supabase.from("exam_syllabus_versions").select("version_number").eq("id", v.supersedes_version_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    v.status === "DRAFT"
      ? supabase.from("exam_syllabus_nodes").select("updated_at").eq("syllabus_version_id", v.id).order("updated_at", { ascending: false }).limit(1)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const versionSavedAt = (version as { updated_at?: string | null }).updated_at ?? null;
  const nodeSavedAt = (savedRes.data ?? [])[0]?.updated_at ?? null;
  const lastSavedAt = [versionSavedAt, nodeSavedAt].filter((x): x is string => Boolean(x)).sort().pop() ?? null;
  const actorId = (auditRes.data ?? [])[0]?.actor_id ?? null;
  const { data: actor } = actorId ? await admin.from("user_profiles").select("full_name").eq("id", actorId).maybeSingle() : { data: null };
  const publishedBy = v.published_at ? String(actor?.full_name ?? "").trim() || "an admin" : null;

  const nodes: SyllabusEditorNode[] = editorState?.nodes ?? [];

  const tax = taxRes.data ?? [];
  const subjectName = new Map(tax.filter((t) => t.node_type === "SUBJECT").map((t) => [t.id, t.name]));
  const byId = new Map(tax.map((t) => [t.id, t]));
  const label = (t: (typeof tax)[number]): string => {
    const parent = t.node_type !== "TOPIC" && t.parent_id ? byId.get(t.parent_id) : undefined;
    return parent ? `${label(parent)} › ${t.name}` : t.name;
  };
  const topics: SyllabusTopicOption[] = tax
    .filter((t) => t.node_type === "TOPIC" || t.node_type === "SUBTOPIC" || t.node_type === "CONCEPT")
    .map((t) => ({ id: t.id, name: label(t), slug: t.slug, subject_id: t.root_subject_id, subject_name: t.root_subject_id ? subjectName.get(t.root_subject_id) ?? null : null }))
    .sort((a, b) => (a.subject_name ?? "").localeCompare(b.subject_name ?? "") || a.name.localeCompare(b.name));

  const report: SyllabusValidationReport | null = editorState?.report ?? null;
  // SYLLABUS-UI-1: every node's rolled-up TOPIC + level (unit labels, "Go to unit"); topics linked to Current Affairs
  const topicOf = (id: string): string => {
    let cur = byId.get(id);
    for (let hop = 0; cur && cur.node_type !== "TOPIC" && hop < 6; hop++) cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    return cur?.node_type === "TOPIC" ? cur.id : id;
  };
  const rollup: TopicRollup = Object.fromEntries(tax.filter((t) => t.node_type !== "SUBJECT").map((t) => [t.id, { topicId: topicOf(t.id), level: t.node_type }]));
  // ADMIN-UX-2 · Screen 2: a compact master-tree index (subtopic lists) + "In bank" counts for the version's topics
  const taxLite: TaxLite = Object.fromEntries(tax.filter((t) => t.node_type !== "SUBJECT").map((t) => [t.id, { name: t.name, parent: t.parent_id, level: t.node_type }]));
  const versionTopicIds = [...new Set(nodes.flatMap((n) => n.mappings.map((m) => rollup[m.topic_id]?.topicId ?? m.topic_id)))];
  const questionCounts = versionTopicIds.length ? await loadTopicQuestionCounts(supabase, versionTopicIds) : { byTopic: {}, bySubtopic: {} };
  const caLinked = tax
    .filter((t) => t.node_type === "TOPIC" && t.metadata && typeof t.metadata === "object" && !Array.isArray(t.metadata) && (t.metadata as Record<string, unknown>).content_source === CA_CONTENT_SOURCE)
    .map((t) => t.id);
  // CA-2: one PUBLISHED per (exam, cycle, tier)
  const peer = (peerRes.data ?? []).find((p) => (p.exam_cycle_id ?? null) === (v.exam_cycle_id ?? null) && (p.tier ?? null) === (v.tier ?? null) && p.id !== v.id) ?? null;
  const loadError = Boolean(!editorState || !editorState.report || taxRes.error || examRes.error);
  // SYLLABUS-PUBLISH-IMPACT: what publishing changes for students (admin + draft only; service role after the guard,
  // read only — student progress is not visible to an admin session); recomputed on every refresh after an edit
  const impact = ctx.can("syllabus.publish") && v.status === "DRAFT" ? await computePublishImpact(v.id).catch(() => null) : null;

  return (
    <SyllabusEditor
      version={v}
      exam={{ id: v.exam_id, title: examRes.data?.title ?? "Exam" }}
      cycleYear={cycleRes.data?.cycle_year ?? null}
      publishedBy={publishedBy}
      taxLite={taxLite}
      questionCounts={questionCounts}
      checkedAt={new Date().toISOString()}
      copiedFrom={fromRes.data?.version_number ?? null}
      lastSavedAt={v.status === "DRAFT" ? lastSavedAt : null}
      nodes={nodes}
      topics={topics}
      initialReport={report}
      publishedPeer={peer ? { id: peer.id, versionNumber: peer.version_number } : null}
      isAdmin={ctx.can("syllabus.publish")}
      loadError={loadError}
      rollup={rollup}
      caLinked={caLinked}
      impact={impact}
    />
  );
}
