"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronRight, CornerDownRight, Lightbulb, Lock, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/components/ui/cn";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  createSyllabusDraftAction,
  deleteSyllabusNodeAction,
  moveSyllabusNodeAction,
  publishSyllabusVersionAction,
  setUnitMappingsAction,
  upsertSyllabusNodeAction,
  validateSyllabusVersionAction,
} from "@/app/(site)/admin/syllabus/actions";
import { setTaxonomyContentSourceAction } from "@/app/(site)/admin/taxonomy/actions";
import { SOURCE_LABEL, Disclosure, btnIcon, btnPrimary, btnSecondary, card, menuItem, tierLabel } from "@/components/admin/syllabus/syllabus-ui";
import { ChecksCard, PriorityPill, StatusPill, SummaryStrip } from "@/components/admin/syllabus/version-parts";
import { CA_CONTENT_SOURCE, confirmPhrase, groupWarnings, needsTypedConfirm, type PublishImpact, type TopicRollup } from "@/lib/syllabus/editor-assist";
import {
  buildChecks,
  buildLayout,
  buildSummary,
  buildUnitViews,
  formatChecked,
  formatDay,
  formatSaved,
  formatTotal,
  type QuestionCounts,
  type Row,
  type TaxLite,
} from "@/lib/syllabus/version-view";
import {
  WEIGHTAGE_TIER_LABEL,
  type SyllabusEditorNode,
  type SyllabusNodeKind,
  type SyllabusTopicOption,
  type SyllabusValidationReport,
  type SyllabusVersionRow,
  type SyllabusWeightageTier,
} from "@/types/syllabus";
import type { SyllabusEditorState } from "@/lib/syllabus/editor-state";
import { suggestTopics, type TopicSuggestion } from "@/lib/syllabus/topic-suggest";

type Props = {
  version: SyllabusVersionRow;
  exam: { id: string; title: string };
  nodes: SyllabusEditorNode[];
  topics: SyllabusTopicOption[];
  initialReport: SyllabusValidationReport | null;
  publishedPeer: { id: string; versionNumber: number } | null;
  isAdmin: boolean;
  loadError: boolean;
  /** SYLLABUS-UI-1: canonical node → its rolled-up topic + level (unit labels, "Go to unit") */
  rollup: TopicRollup;
  /** SYLLABUS-UI-1: topics whose content comes from Current Affairs (metadata.content_source) */
  caLinked: string[];
  /** SYLLABUS-PUBLISH-IMPACT: computed by the page (admin + draft); null = not available */
  impact: PublishImpact | null;
  /** ADMIN-UX-2 · Screen 2: header meta, subtopic lists, "In bank" counts and when the checks ran */
  cycleYear: number | null;
  publishedBy: string | null;
  taxLite: TaxLite;
  questionCounts: QuestionCounts;
  checkedAt: string;
  /** ADMIN-UX-2 · Screen 2b: the draft meta line ("Copied from Version N · last saved …") */
  copiedFrom: number | null;
  lastSavedAt: string | null;
};

type Result = { ok: true; state?: SyllabusEditorState | null } | { ok: false; message: string };
const sortNodes = (a: SyllabusEditorNode, b: SyllabusEditorNode) => a.display_order - b.display_order || a.title.localeCompare(b.title);
const intOrNull = (s: string) => (s.trim() === "" ? null : Number(s));
const kindWord = (k: SyllabusNodeKind) => k.charAt(0) + k.slice(1).toLowerCase();
const fold = "border-t border-cl-line first:border-t-0";
const foldSummary = "focus-ring flex min-h-12 cursor-pointer items-center rounded-badge text-body-sm font-semibold text-cl-charcoal";

/**
 * GAP2-4b editor / read-only view, redesigned for ADMIN-UX-2 · Screen 2 (owner decision 134; approved mockups
 * admin-syllabus-version-v2 and admin-syllabus-draft-v2): header + summary strip, papers → section tabs → a unit table, the
 * selected unit's details beside it, and one compact Checks card. UI only: every write is the same server action as
 * before (each guards itself), with the same confirmations; PUBLISHED / ARCHIVED versions show no edit controls.
 */
export function SyllabusEditor({
  version,
  exam,
  nodes: initialNodes,
  topics,
  initialReport,
  publishedPeer,
  isAdmin,
  loadError,
  rollup,
  caLinked: initialCaLinked,
  impact,
  cycleYear,
  publishedBy,
  taxLite,
  questionCounts,
  checkedAt: initialCheckedAt,
  copiedFrom,
  lastSavedAt: initialLastSavedAt,
}: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // Live state: updated from each action's own response (no dependency on a page refresh) and re-synced whenever a
  // background refresh delivers new props.
  const [nodes, setNodes] = useState(initialNodes);
  useEffect(() => setNodes(initialNodes), [initialNodes]);
  const [status, setStatus] = useState(version.status);
  useEffect(() => setStatus(version.status), [version.status]);
  const readOnly = status !== "DRAFT";
  const [message, setMessage] = useState<{
    tone: "success" | "danger";
    text: string;
  } | null>(null);
  const [report, setReport] = useState<SyllabusValidationReport | null>(initialReport);
  useEffect(() => setReport(initialReport), [initialReport]);
  const [checkedAt, setCheckedAt] = useState(initialCheckedAt);
  useEffect(() => setCheckedAt(initialCheckedAt), [initialCheckedAt]);
  const [lastSavedAt, setLastSavedAt] = useState(initialLastSavedAt);
  useEffect(() => setLastSavedAt(initialLastSavedAt), [initialLastSavedAt]);
  const [confirm, setConfirm] = useState<null | "delete" | "publish">(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [caLinked, setCaLinked] = useState(() => new Set(initialCaLinked));
  useEffect(() => setCaLinked(new Set(initialCaLinked)), [initialCaLinked]);
  // SYLLABUS-PUBLISH-IMPACT: the page's impact (refreshed with every edit); the owner's choices for this publish
  const [archiveOthers, setArchiveOthers] = useState<Set<string>>(new Set());
  const [typed, setTyped] = useState("");

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const children = useMemo(() => {
    const m = new Map<string | null, SyllabusEditorNode[]>();
    for (const n of nodes) m.set(n.parent_id, [...(m.get(n.parent_id) ?? []), n]);
    for (const list of m.values()) list.sort(sortNodes);
    return m;
  }, [nodes]);
  const topicById = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics]);

  // ---------------------------------------------------------------- what the page shows
  const views = useMemo(
    () => buildUnitViews(nodes, rollup, taxLite, report, caLinked, questionCounts),
    [nodes, rollup, taxLite, report, caLinked, questionCounts],
  );
  const summary = useMemo(() => buildSummary(nodes, views, Boolean(report)), [nodes, views, report]);
  const checks = useMemo(() => buildChecks(nodes, rollup, report, views), [nodes, rollup, report, views]);
  const grouped = useMemo(() => groupWarnings(report?.warnings ?? [], caLinked), [report, caLinked]);
  const groups = useMemo(() => buildLayout(nodes), [nodes]);

  const firstUnit = (rows: Row[]) => rows.find((r) => r.kind === "unit")?.node.id ?? null;
  const [paperKey, setPaperKey] = useState(() => groups[0]?.key ?? "root");
  const group = groups.find((g) => g.key === paperKey) ?? groups[0];
  const [tabKey, setTabKey] = useState(() => group?.tabs[0]?.key ?? "");
  const tab = group?.tabs.find((t) => t.key === tabKey) ?? group?.tabs[0] ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(() => (tab ? firstUnit(tab.rows) : null));
  const selected = selectedId ? (byId.get(selectedId) ?? null) : null;
  // Signature of the selected node's SAVED data: local edits reset only when that data really changes (another
  // node selected, or a save landed) — not on every router.refresh(), which creates new objects with equal data.
  const selectedSig = selected ? JSON.stringify(selected) : "";

  const run = (fn: () => Promise<Result>, success: string, after?: (state: SyllabusEditorState | null) => void) =>
    start(async () => {
      setMessage(null);
      const r = await fn();
      if (!r.ok) {
        setMessage({ tone: "danger", text: r.message });
        return;
      }
      if (r.state) {
        setNodes(r.state.nodes);
        if (r.state.report) {
          setReport(r.state.report);
          setCheckedAt(new Date().toISOString());
        }
      }
      setMessage({ tone: "success", text: success });
      setLastSavedAt(new Date().toISOString());
      after?.(r.state ?? null);
      // background sync outside the transition: a slow or failed refresh can never leave the editor pending
      setTimeout(() => router.refresh(), 0);
    });

  const unitTopicIds = (n: SyllabusEditorNode) => [...new Set(n.mappings.map((m) => rollup[m.topic_id]?.topicId ?? m.topic_id))];
  const setCaLink = (topicId: string, on: boolean) =>
    start(async () => {
      const r = await setTaxonomyContentSourceAction(topicId, on ? CA_CONTENT_SOURCE : null);
      if (!r.success) {
        setMessage({ tone: "danger", text: r.error });
        return;
      }
      setCaLinked((cur) => {
        const next = new Set(cur);
        if (on) next.add(topicId);
        else next.delete(topicId);
        return next;
      });
      setMessage({
        tone: "success",
        text: on ? "Linked to Current Affairs: its content comes from there." : "No longer linked to Current Affairs.",
      });
    });

  // ---------------------------------------------------------------- details form (draft)
  const [form, setForm] = useState({
    title: "",
    description: "",
    kind: "UNIT" as SyllabusNodeKind,
    tier: "",
    min: "",
    max: "",
    mandatory: true,
  });
  const savedForm = (n: SyllabusEditorNode) => ({
    title: n.title,
    description: n.description ?? "",
    kind: n.kind,
    tier: n.weightage_tier ?? "",
    min: n.expected_questions_min === null ? "" : String(n.expected_questions_min),
    max: n.expected_questions_max === null ? "" : String(n.expected_questions_max),
    mandatory: n.is_mandatory,
  });
  useEffect(() => {
    if (!selected) return;
    setForm(savedForm(selected));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the saved-data signature (see selectedSig)
  }, [selectedSig]);
  const rangeError = (() => {
    const lo = intOrNull(form.min);
    const hi = intOrNull(form.max);
    if ((lo !== null && (!Number.isInteger(lo) || lo < 0)) || (hi !== null && (!Number.isInteger(hi) || hi < 0)))
      return "Use whole numbers of 0 or more, or leave empty if unknown.";
    if (lo !== null && hi !== null && lo > hi) return "The minimum cannot be above the maximum.";
    return null;
  })();
  const saveDetails = () =>
    selected &&
    run(
      () =>
        upsertSyllabusNodeAction(version.id, {
          id: selected.id,
          title: form.title,
          description: form.description.trim() === "" ? null : form.description,
          kind: form.kind,
          weightage_tier: (form.tier || null) as SyllabusWeightageTier | null,
          expected_questions_min: intOrNull(form.min),
          expected_questions_max: intOrNull(form.max),
          is_mandatory: form.mandatory,
        }) as Promise<Result>,
      "Details saved.",
    );

  // ---------------------------------------------------------------- topic picker (UNIT, draft)
  const [query, setQuery] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("");
  const [picked, setPicked] = useState<Array<{ topic_id: string; weight: string }>>([]);
  const [useWeights, setUseWeights] = useState(false);
  // GAP2-4c: read-only suggestions from the unit title; staff still tick and press "Save topics" (no auto-mapping)
  const [suggestions, setSuggestions] = useState<Array<TopicSuggestion<(typeof topics)[number]>> | null>(null);
  const savedPicked = (n: SyllabusEditorNode) =>
    n.mappings.map((m) => ({
      topic_id: m.topic_id,
      weight: m.weight === null ? "" : String(m.weight),
    }));
  useEffect(() => {
    if (!selected) return;
    setSuggestions(null);
    setPicked(savedPicked(selected));
    setUseWeights(selected.mappings.some((m) => m.weight !== null));
    setQuery("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the saved-data signature (see selectedSig)
  }, [selectedSig]);
  const subjects = useMemo(
    () => Array.from(new Map(topics.filter((t) => t.subject_id).map((t) => [t.subject_id as string, t.subject_name ?? "Subject"])).entries()),
    [topics],
  );
  const filteredTopics = topics.filter(
    (t) =>
      (!subjectFilter || t.subject_id === subjectFilter) &&
      (!query.trim() || `${t.name} ${t.subject_name ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const weightSum = picked.reduce((a, p) => a + (Number(p.weight) || 0), 0);
  const weightError = useWeights
    ? picked.some((p) => p.weight.trim() === "" || !(Number(p.weight) > 0 && Number(p.weight) <= 1))
      ? "Every topic needs a weight above 0 and at most 1."
      : Math.abs(weightSum - 1) > 0.0001
        ? `Weights add up to ${weightSum.toFixed(2)}; they must add up to 1.`
        : null
    : null;
  const saveMappings = () =>
    selected &&
    run(
      () =>
        setUnitMappingsAction(
          version.id,
          selected.id,
          picked.map((p) => p.topic_id),
          useWeights ? picked.map((p) => Number(p.weight)) : null,
        ) as Promise<Result>,
      "Topics saved.",
    );

  // "Discard changes?": unsaved details or topics of the selected node, before another one is selected
  const dirty =
    !readOnly &&
    !!selected &&
    (JSON.stringify(form) !== JSON.stringify(savedForm(selected)) ||
      (selected.kind === "UNIT" &&
        (JSON.stringify(picked) !== JSON.stringify(savedPicked(selected)) || useWeights !== selected.mappings.some((m) => m.weight !== null))));
  const [pendingNav, setPendingNav] = useState<null | (() => void)>(null);
  const guard = (go: () => void) => {
    if (dirty) setPendingNav(() => go);
    else go();
  };

  // ---------------------------------------------------------------- selection, tabs, keyboard
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const focusRow = (id: string) => requestAnimationFrame(() => rowRefs.current.get(id)?.focus());
  /** From the checks: open the node's paper and tab, select it and move focus to its row. */
  const goToNode = (id: string) =>
    guard(() => {
      for (const g of groups) {
        for (const t of g.tabs) {
          if (t.section?.id === id || t.rows.some((r) => r.node.id === id)) {
            setPaperKey(g.key);
            setTabKey(t.key);
            setSelectedId(id);
            focusRow(id);
            return;
          }
        }
      }
      setSelectedId(id);
    });
  const selectTab = (key: string) =>
    guard(() => {
      setTabKey(key);
      const t = group?.tabs.find((x) => x.key === key);
      setSelectedId(t ? firstUnit(t.rows) : null);
    });
  const selectPaper = (key: string) =>
    guard(() => {
      setPaperKey(key);
      const g = groups.find((x) => x.key === key);
      setTabKey(g?.tabs[0]?.key ?? "");
      setSelectedId(g?.tabs[0] ? firstUnit(g.tabs[0].rows) : null);
    });
  // rows the keyboard moves through: units, plus (in a draft) the sub-section rows, which open their details
  const navRows = (tab?.rows ?? []).filter((r) => r.kind === "unit" || !readOnly);
  const onRowKey = (e: KeyboardEvent<HTMLTableRowElement>, id: string) => {
    const i = navRows.findIndex((r) => r.node.id === id);
    const to = (j: number) => {
      const r = navRows[j];
      if (!r) return;
      guard(() => setSelectedId(r.node.id));
      rowRefs.current.get(r.node.id)?.focus();
    };
    let handled = true;
    if (e.key === "ArrowDown") to(i + 1);
    else if (e.key === "ArrowUp") to(i - 1);
    else if (e.key === "Home") to(0);
    else if (e.key === "End") to(navRows.length - 1);
    else if (e.key === "Enter" || e.key === " ") guard(() => setSelectedId(id));
    else handled = false;
    if (handled) e.preventDefault();
  };
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, key: string) => {
    const list = group?.tabs ?? [];
    const i = list.findIndex((t) => t.key === key);
    const j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : -2;
    if (j === -2 || !list[j]) return;
    e.preventDefault();
    selectTab(list[j].key);
    tabRefs.current.get(list[j].key)?.focus();
  };
  const rovingId = navRows.some((r) => r.node.id === selectedId) ? selectedId : (navRows[0]?.node.id ?? null);

  // ---------------------------------------------------------------- structure actions (draft)
  const addNode = (kind: SyllabusNodeKind, parentId: string | null) => {
    const before = new Set(nodes.map((n) => n.id));
    run(
      () =>
        upsertSyllabusNodeAction(version.id, {
          kind,
          parent_id: parentId,
          title: kind === "UNIT" ? "New unit" : kind === "SECTION" ? "New section" : "New paper",
        }) as Promise<Result>,
      `${kindWord(kind)} added. Rename it in the side panel.`,
      (state) => {
        const added = state?.nodes.find((n) => !before.has(n.id));
        if (!added) return;
        if (kind === "SECTION" && parentId === (group?.paper?.id ?? null)) setTabKey(added.id);
        if (kind === "PAPER") setPaperKey(added.id);
        setSelectedId(added.id);
      },
    );
  };
  const moveBy = (node: SyllabusEditorNode, delta: -1 | 1) => {
    const siblings = children.get(node.parent_id) ?? [];
    const idx = siblings.findIndex((s) => s.id === node.id);
    const other = siblings[idx + delta];
    if (!other) return;
    const a = other.display_order === node.display_order ? node.display_order + delta : other.display_order;
    run(
      async () => {
        const r1 = await moveSyllabusNodeAction(version.id, node.id, node.parent_id, a);
        if (!r1.ok) return r1 as Result;
        return (await moveSyllabusNodeAction(version.id, other.id, other.parent_id, node.display_order)) as Result;
      },
      delta < 0 ? (node.kind === "SECTION" ? "Moved left." : "Moved up.") : node.kind === "SECTION" ? "Moved right." : "Moved down.",
    );
  };
  const sibIndex = (n: SyllabusEditorNode) => (children.get(n.parent_id) ?? []).findIndex((s) => s.id === n.id);
  const sibCount = (n: SyllabusEditorNode) => (children.get(n.parent_id) ?? []).length;
  const descendantsOf = (id: string | null) => {
    const out = new Set<string>();
    const walk = (p: string) => {
      for (const c of children.get(p) ?? []) {
        out.add(c.id);
        walk(c.id);
      }
    };
    if (id) walk(id);
    return out;
  };
  const selectedDesc = useMemo(() => descendantsOf(selected?.id ?? null), [selected, children]); // eslint-disable-line react-hooks/exhaustive-deps
  const parentOptions = useMemo(
    () =>
      nodes
        .filter((n) => n.kind !== "UNIT" && n.id !== selected?.id && !selectedDesc.has(n.id))
        .sort((a, b) => a.depth - b.depth || sortNodes(a, b))
        .map((n) => ({
          value: n.id,
          label: `${"— ".repeat(n.depth - 1)}${n.title} (${n.kind.toLowerCase()})`,
        })),
    [nodes, selected, selectedDesc],
  );
  const [moveTarget, setMoveTarget] = useState("__root");
  useEffect(() => setMoveTarget(selected?.parent_id ?? "__root"), [selected?.id, selected?.parent_id]);
  const deleteTarget = deleteId ? (byId.get(deleteId) ?? null) : null;
  const deleteDesc = descendantsOf(deleteId);
  const askDelete = (id: string) => {
    setDeleteId(id);
    setConfirm("delete");
  };

  // ---------------------------------------------------------------- checks, new draft, publish
  const validate = () =>
    start(async () => {
      const r = await validateSyllabusVersionAction(version.id);
      if (!r.ok) {
        setMessage({ tone: "danger", text: r.message });
        return;
      }
      setReport(r.report);
      setCheckedAt(new Date().toISOString());
      setMessage({
        tone: r.report.ok ? "success" : "danger",
        text: r.report.ok ? (readOnly ? "No errors." : "No errors. The draft can be published.") : `${r.report.error_count} error(s) to fix before publishing.`,
      });
    });
  // "New draft from this" = the versions page's "Copy of published": the same action, from this version (staff + admin)
  const newDraftFromThis = () =>
    start(async () => {
      setMessage(null);
      const r = await createSyllabusDraftAction(exam.id, version.exam_cycle_id, version.id);
      if (!r.ok) {
        setMessage({ tone: "danger", text: r.message });
        return;
      }
      setTimeout(() => router.push(`/admin/syllabus/${r.versionId}`), 0);
    });
  const publish = () =>
    start(async () => {
      const r = await publishSyllabusVersionAction(version.id, {
        archiveOtherIds: [...archiveOthers],
        confirm: typed.trim() || undefined,
      });
      setConfirm(null);
      if (!r.ok) {
        if ("report" in r && r.report) setReport(r.report);
        setMessage({ tone: "danger", text: r.message });
        return;
      }
      setMessage({
        tone: "success",
        text: `Version ${version.version_number} is published${r.archivedPreviousVersionId ? ` and version ${publishedPeer?.versionNumber ?? ""} was archived` : ""}${r.archivedOthers.length ? `; ${r.archivedOthers.length} other-tier version(s) archived` : ""}${r.archiveFailed.length ? `; ${r.archiveFailed.length} other version(s) could NOT be archived — archive them on the versions page` : ""}. Audit records were written.`,
      });
      setStatus("PUBLISHED");
      setTimeout(() => router.refresh(), 0);
    });
  const canPublish = isAdmin && !readOnly && report?.ok === true;
  const openPublish = () => {
    setTyped("");
    // a tier version next to an all-tiers one: students would keep seeing the other unless it is archived too
    setArchiveOthers(new Set((impact?.otherPublished ?? []).filter((o) => o.shownToStudents).map((o) => o.id)));
    setConfirm("publish");
  };
  const typedOk = !impact || !needsTypedConfirm(impact) || typed.trim() === confirmPhrase(version.version_number);

  // ---------------------------------------------------------------- header meta
  const when =
    status === "DRAFT"
      ? { word: "Created", day: formatDay(version.created_at) }
      : status === "ARCHIVED" && version.archived_at
        ? { word: "Archived", day: formatDay(version.archived_at) }
        : { word: "Published", day: formatDay(version.published_at) };
  const paperLabel = group?.paper?.title ?? (version.tier ? tierLabel(version.tier) : exam.title);
  const sectionPath = (n: SyllabusEditorNode) => {
    const parts: string[] = [];
    for (let p = n.parent_id ? byId.get(n.parent_id) : undefined; p && p.kind === "SECTION"; p = p.parent_id ? byId.get(p.parent_id) : undefined)
      parts.unshift(p.title);
    return parts.join(" › ");
  };

  // ---------------------------------------------------------------- side panel
  const plural = (label: string) => (label === "1" ? "1 question per paper" : `${label} questions per paper`);
  const weightText = (n: SyllabusEditorNode) =>
    n.mappings.some((m) => m.weight !== null)
      ? n.mappings.map((m) => `${taxLite[m.topic_id]?.name ?? topicById.get(m.topic_id)?.name ?? "Topic"} ${Math.round((m.weight ?? 0) * 100)}%`).join(" · ")
      : "Not set";

  const readPanel = (n: SyllabusEditorNode) => {
    const v = views.get(n.id);
    const topicIds = v?.topicIds ?? [];
    return (
      <>
        <p className="text-caption font-semibold uppercase tracking-wide text-cl-slate">Details</p>
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-body-sm" data-unit-details="">
          <dt className="text-cl-slate">Priority</dt>
          <dd>
            <PriorityPill tier={n.weightage_tier} />
          </dd>
          <dt className="text-cl-slate">Expected</dt>
          <dd>{v?.expected ? plural(v.expected.label) : "Unknown"}</dd>
          <dt className="text-cl-slate">Weightage</dt>
          <dd>{weightText(n)}</dd>
          {v?.uncertain && (
            <>
              <dt className="text-cl-slate">Uncertain</dt>
              <dd>{v.uncertain}</dd>
            </>
          )}
          {n.description && (
            <>
              <dt className="text-cl-slate">Notes</dt>
              <dd>{n.description}</dd>
            </>
          )}
        </dl>
        {v && v.subtopics.length > 0 ? (
          <div className="flex flex-col gap-1">
            <p className="text-caption font-semibold uppercase tracking-wide text-cl-slate">Subtopics ({v.subtopics.length})</p>
            <ul className="flex flex-col divide-y divide-cl-line text-body-sm" data-unit-subtopics="">
              {v.subtopics.map((s) => (
                <li key={s.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span>{s.name}</span>
                  <small className="whitespace-nowrap text-caption text-cl-slate">{s.questions === null ? "—" : `${s.questions} Q`}</small>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <p className="text-caption font-semibold uppercase tracking-wide text-cl-slate">Topics ({topicIds.length})</p>
            {topicIds.length ? (
              <ul className="flex flex-col divide-y divide-cl-line text-body-sm">
                {topicIds.map((t) => (
                  <li key={t} className="flex items-baseline justify-between gap-3 py-2">
                    <span>{taxLite[t]?.name ?? topicById.get(t)?.name ?? "Topic"}</span>
                    <small className="whitespace-nowrap text-caption text-cl-slate">{questionCounts ? `${questionCounts.byTopic[t] ?? 0} Q` : "—"}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-sm text-cl-slate">No topics linked yet.</p>
            )}
          </div>
        )}
        {topicIds.length > 0 && (
          <div className="flex flex-wrap gap-2" data-unit-links="">
            <Link href={`/admin/questions?topic=${topicIds[0]}`} className={btnSecondary}>
              Questions for this unit
            </Link>
            <Link href={`/admin/lessons/new?node=${topicIds[0]}`} className={btnSecondary}>
              Add a lesson
            </Link>
          </div>
        )}
      </>
    );
  };

  // ADMIN-UX-2 · Screen 2b (approved draft mockup): Details (open) → Topics (open) → Position (folded) → Current Affairs
  // link (admin, folded) → Delete …; the same actions and validation as before
  const editPanel = (n: SyllabusEditorNode) => (
    <div className="flex flex-col">
      <details open className={fold} data-edit-details="">
        <summary className={foldSummary}>Details</summary>
        <div className="flex flex-col gap-3 pb-4">
          <Field id="node-title" label="Title" required>
            <Input className="h-12" value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="node-kind" label="Kind">
              <Select
                className="h-12"
                value={form.kind}
                onChange={(e) => setForm({ ...form, kind: e.target.value as SyllabusNodeKind })}
                options={[
                  { value: "PAPER", label: "Paper" },
                  { value: "SECTION", label: "Section" },
                  { value: "UNIT", label: "Unit" },
                ]}
              />
            </Field>
            <Field id="node-tier" label="Priority">
              <Select
                className="h-12"
                value={form.tier}
                onChange={(e) => setForm({ ...form, tier: e.target.value })}
                options={[{ value: "", label: "Not set" }, ...Object.entries(WEIGHTAGE_TIER_LABEL).map(([value, label]) => ({ value, label }))]}
              />
            </Field>
            <Field id="node-min" label="Expected Q min">
              <Input className="h-12" inputMode="numeric" placeholder="Unknown" value={form.min} onChange={(e) => setForm({ ...form, min: e.target.value })} />
            </Field>
            <Field id="node-max" label="Expected Q max">
              <Input className="h-12" inputMode="numeric" placeholder="Unknown" value={form.max} onChange={(e) => setForm({ ...form, max: e.target.value })} />
            </Field>
          </div>
          {rangeError && (
            <p role="alert" className="text-body-sm font-medium text-danger-700" data-range-error="">
              {rangeError}
            </p>
          )}
          <Field id="node-description" label="Description">
            <Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Checkbox
            label="Mandatory"
            description="Untick for optional parts of the syllabus."
            checked={form.mandatory}
            onChange={(e) => setForm({ ...form, mandatory: e.target.checked })}
          />
          {/* the panel's main action (approved draft mockup); Publish… stays the page's primary in the header */}
          <Button className="h-12 w-full bg-cl-blue hover:bg-cl-blue-hover" onClick={saveDetails} loading={pending} disabled={Boolean(rangeError) || !form.title.trim()} data-save-details="">
            Save details
          </Button>
          {n.kind !== "UNIT" && (
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                className="h-12"
                onClick={() => addNode("UNIT", n.id)}
                disabled={pending}
                leadingIcon={<Plus aria-hidden="true" className="size-4" />}
              >
                Add unit inside
              </Button>
              <Button variant="secondary" className="h-12" onClick={() => addNode("SECTION", n.id)} disabled={pending}>
                Add sub-section
              </Button>
            </div>
          )}
        </div>
      </details>

      {n.kind === "UNIT" && (
        <details open className={fold} data-edit-topics="">
          <summary className={foldSummary}>Topics ({n.mappings.length} linked)</summary>
          <div className="flex flex-col gap-3 pb-4">
            <div className="grid grid-cols-2 gap-3">
              <Field id="topic-search" label="Search topics" hideLabel>
                <Input className="h-12" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search topics" />
              </Field>
              <Field id="topic-subject" label="Subject" hideLabel>
                <Select
                  className="h-12"
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                  options={[{ value: "", label: "All subjects" }, ...subjects.map(([value, label]) => ({ value, label }))]}
                />
              </Field>
            </div>
            <Button
              variant="secondary"
              className="h-12 w-full"
              onClick={() => setSuggestions(suggestTopics(n.title, topics))}
              leadingIcon={<Lightbulb aria-hidden="true" className="size-4" />}
            >
              Suggest topics
            </Button>
            {suggestions !== null &&
              (suggestions.length === 0 ? (
                <p className="text-body-sm text-cl-slate" role="status">
                  No close matches for &ldquo;{n.title}&rdquo;. Search the list below.
                </p>
              ) : (
                <fieldset className="rounded-control border border-cl-line px-3 pb-2">
                  <legend className="px-1 text-body-sm font-medium text-cl-charcoal">Suggested topics</legend>
                  <p className="text-body-sm text-cl-slate">Suggestions only. Tick the topics that apply, then save.</p>
                  {suggestions.map(({ topic: t, score }) => (
                    <Checkbox
                      key={t.id}
                      label={t.name}
                      description={`${t.subject_name ?? "Subject"} · ${Math.round(score * 100)}% match`}
                      checked={picked.some((p) => p.topic_id === t.id)}
                      onChange={(e) =>
                        setPicked((cur) => (e.target.checked ? [...cur, { topic_id: t.id, weight: "" }] : cur.filter((p) => p.topic_id !== t.id)))
                      }
                    />
                  ))}
                </fieldset>
              ))}
            <fieldset className="max-h-64 overflow-y-auto rounded-control border border-cl-line px-3">
              <legend className="sr-only">Active topics</legend>
              {filteredTopics.length === 0 ? (
                <p className="py-3 text-body-sm text-cl-slate">No topics match.</p>
              ) : (
                // the unit's saved topics first (approved draft mockup), then the rest in their usual order
                [...filteredTopics]
                  .sort((a, b) => Number(n.mappings.some((m) => m.topic_id === b.id)) - Number(n.mappings.some((m) => m.topic_id === a.id)))
                  .map((t) => {
                    const p = picked.find((x) => x.topic_id === t.id);
                    return (
                      <Checkbox
                        key={t.id}
                        label={t.name}
                        description={[t.subject_name, p && useWeights && p.weight ? `weight ${p.weight}` : null].filter(Boolean).join(" · ") || undefined}
                        checked={Boolean(p)}
                        onChange={(e) =>
                          setPicked((cur) => (e.target.checked ? [...cur, { topic_id: t.id, weight: "" }] : cur.filter((x) => x.topic_id !== t.id)))
                        }
                      />
                    );
                  })
              )}
            </fieldset>
            <Switch
              label="Use weights"
              description="Optional share of this unit per topic; they must add up to 1."
              checked={useWeights}
              onChange={(e) => setUseWeights(e.target.checked)}
            />
            {useWeights && picked.length > 0 && (
              <ul aria-label="Weights of the ticked topics" className="flex flex-col gap-2">
                {picked.map((p, i) => (
                  <li key={p.topic_id} className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 text-body-sm font-medium">{topicById.get(p.topic_id)?.name ?? "Topic no longer active"}</span>
                    <Field id={`weight-${p.topic_id}`} label={`Weight for ${topicById.get(p.topic_id)?.name ?? "topic"}`} hideLabel className="w-24">
                      <Input
                        className="h-12"
                        inputMode="decimal"
                        value={p.weight}
                        placeholder="0.5"
                        onChange={(e) => setPicked((cur) => cur.map((x, j) => (j === i ? { ...x, weight: e.target.value } : x)))}
                      />
                    </Field>
                  </li>
                ))}
              </ul>
            )}
            {useWeights && (
              <p role="status" className={cn("text-body-sm font-medium", weightError ? "text-danger-700" : "text-cl-result-green-text")}>
                {weightError ?? `Weights add up to ${weightSum.toFixed(2)}.`}
              </p>
            )}
            <Button variant="secondary" onClick={saveMappings} loading={pending} disabled={Boolean(weightError)} className="h-12 w-full">
              Save topics ({picked.length})
            </Button>
          </div>
        </details>
      )}

      <details className={fold} data-edit-position="">
        <summary className={foldSummary}>Position</summary>
        <div className="flex flex-col gap-3 pb-4">
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              className="h-12"
              onClick={() => moveBy(n, -1)}
              disabled={pending || sibIndex(n) <= 0}
              leadingIcon={<ArrowUp aria-hidden="true" className="size-4" />}
            >
              Move up
            </Button>
            <Button
              variant="secondary"
              className="h-12"
              onClick={() => moveBy(n, 1)}
              disabled={pending || sibIndex(n) < 0 || sibIndex(n) >= sibCount(n) - 1}
              leadingIcon={<ArrowDown aria-hidden="true" className="size-4" />}
            >
              Move down
            </Button>
          </div>
          <Field id="node-parent" label="Move to">
            <Select
              className="h-12"
              value={moveTarget}
              onChange={(e) => setMoveTarget(e.target.value)}
              options={[{ value: "__root", label: "Top level" }, ...parentOptions]}
            />
          </Field>
          <Button
            variant="secondary"
            className="h-12 w-full"
            disabled={pending || moveTarget === (n.parent_id ?? "__root")}
            onClick={() => run(() => moveSyllabusNodeAction(version.id, n.id, moveTarget === "__root" ? null : moveTarget, null) as Promise<Result>, "Moved.")}
            leadingIcon={<CornerDownRight aria-hidden="true" className="size-4" />}
          >
            Move
          </Button>
        </div>
      </details>

      {n.kind === "UNIT" && isAdmin && unitTopicIds(n).length > 0 && (
        <details className={fold} data-ca-link="">
          <summary className={foldSummary}>Current Affairs link</summary>
          <div className="flex flex-col gap-2 pb-4">
            {unitTopicIds(n).map((t) => (
              <Switch
                key={t}
                label={`${topicById.get(t)?.name ?? "This topic"}: linked to Current Affairs`}
                description="Its content comes from the Current Affairs section, so no lesson is expected."
                checked={caLinked.has(t)}
                disabled={pending}
                onChange={(e) => setCaLink(t, e.target.checked)}
              />
            ))}
          </div>
        </details>
      )}

      {/* red outline at the bottom; the confirm dialog carries the solid danger button */}
      <Button
        variant="dangerQuiet"
        className="mt-3 h-12 w-full border border-danger-200"
        onClick={() => askDelete(n.id)}
        disabled={pending}
        leadingIcon={<Trash2 aria-hidden="true" className="size-4" />}
        data-delete-node=""
      >
        Delete {kindWord(n.kind).toLowerCase()}…
      </Button>
    </div>
  );

  // ---------------------------------------------------------------- render
  return (
    <div className="flex flex-col gap-6 font-sans text-cl-charcoal">
      <header className="flex flex-col gap-3" data-version-header="">
        <Link
          href={`/admin/syllabus?exam=${exam.id}`}
          className="focus-ring inline-flex min-h-12 w-fit items-center rounded-badge text-body-sm font-semibold text-cl-blue-text hover:underline"
        >
          ← {exam.title} syllabus
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-80">
            <h1 className="flex flex-wrap items-center gap-3 font-heading text-h1 font-semibold text-cl-charcoal">
              Version {version.version_number} <StatusPill version={version} status={status} />
            </h1>
            <p className="mt-1 text-body-sm text-cl-slate" data-version-meta="">
              {exam.title} · Cycle <b className="font-semibold text-cl-charcoal">{cycleYear ?? "all cycles"}</b> ·{" "}
              <b className="font-semibold text-cl-charcoal">{tierLabel(version.tier)}</b>
              {status === "DRAFT" ? (
                <>
                  {copiedFrom !== null ? (
                    <>
                      {" "}
                      · Copied from <b className="font-semibold text-cl-charcoal">Version {copiedFrom}</b>
                    </>
                  ) : (
                    when.day && (
                      <>
                        {" "}
                        · Created <b className="font-semibold text-cl-charcoal">{when.day}</b>
                      </>
                    )
                  )}
                  {lastSavedAt && (
                    <>
                      {" "}
                      · last saved <b className="font-semibold text-cl-charcoal">{formatSaved(lastSavedAt)}</b>
                    </>
                  )}
                </>
              ) : (
                <>
                  {when.day && (
                    <>
                      {" "}
                      · {when.word} <b className="font-semibold text-cl-charcoal">{when.day}</b>
                      {when.word === "Published" && publishedBy && (
                        <>
                          {" "}
                          by <b className="font-semibold text-cl-charcoal">{publishedBy}</b>
                        </>
                      )}
                    </>
                  )}{" "}
                  · Source <b className="font-semibold text-cl-charcoal">{SOURCE_LABEL[version.source_kind] ?? version.source_kind}</b>
                </>
              )}
            </p>
          </div>
          {/* the screen's ONE primary action: New draft from this (published) or Publish… (admin, draft) */}
          <div className="flex flex-wrap items-center gap-2" data-header-actions="">
            {readOnly && (
              <span className="inline-flex min-h-12 items-center gap-1.5 px-1 text-body-sm font-semibold text-cl-slate" data-read-only="">
                <Lock aria-hidden="true" className="size-4" /> Read-only
              </span>
            )}
            <button type="button" className={btnSecondary} onClick={validate} disabled={pending} data-run-checks="">
              Run checks
            </button>
            {readOnly ? (
              status === "PUBLISHED" && (
                <button type="button" className={btnPrimary} onClick={newDraftFromThis} disabled={pending} data-new-draft-from-this="">
                  New draft from this
                </button>
              )
            ) : isAdmin ? (
              <button type="button" className={btnPrimary} onClick={openPublish} disabled={!canPublish || pending} data-publish="">
                Publish…
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-body-sm text-cl-slate" data-staff-publish-note="">
                <Lock aria-hidden="true" className="size-4" /> Only an admin can publish. Ask an admin to review this draft.
              </span>
            )}
          </div>
        </div>
        {!readOnly && isAdmin && report && !report.ok && <p className="text-body-sm text-cl-slate">Fix the errors in Checks to enable publishing.</p>}
      </header>

      {loadError && (
        <Alert tone="danger" title="Part of this page could not be loaded.">
          Reload the page. Nothing was changed.
        </Alert>
      )}
      {message && (
        <Alert tone={message.tone} live>
          {message.text}
        </Alert>
      )}

      <SummaryStrip summary={summary} />

      {/* paper level: only when the version has several papers (or a draft can add one) */}
      {(groups.length > 1 || (!readOnly && Boolean(group?.paper))) && (
        <div className="flex flex-wrap items-end gap-2" data-paper-bar="">
          {groups.length <= 1 && group?.paper && <p className="flex min-h-12 items-center text-body-sm font-semibold text-cl-charcoal">{group.paper.title}</p>}
          {groups.length > 1 && (
            <Field id="paper-picker" label="Paper" className="min-w-56">
              <Select
                className="h-12"
                value={group?.key ?? ""}
                onChange={(e) => selectPaper(e.target.value)}
                options={groups.map((g) => ({ value: g.key, label: g.title }))}
              />
            </Field>
          )}
          {!readOnly && group?.paper && (
            <Disclosure
              id="paper-menu"
              ariaLabel={`More for paper ${group.paper.title}`}
              button={<MoreHorizontal aria-hidden="true" className="size-5" />}
              buttonClassName={btnIcon}
              panelClassName="left-0 right-auto w-64"
            >
              {(close) => (
                <>
                  <button
                    type="button"
                    className={menuItem}
                    onClick={() => {
                      close();
                      guard(() => setSelectedId(group.paper!.id));
                    }}
                  >
                    Edit paper details
                  </button>
                  <button
                    type="button"
                    className={cn(menuItem, "text-danger-700")}
                    onClick={() => {
                      close();
                      askDelete(group.paper!.id);
                    }}
                  >
                    Delete paper…
                  </button>
                </>
              )}
            </Disclosure>
          )}
          {!readOnly && (
            <button type="button" className={btnSecondary} onClick={() => addNode("PAPER", null)} disabled={pending} data-add-paper="">
              <Plus aria-hidden="true" className="size-4" /> Add paper
            </button>
          )}
        </div>
      )}

      {/* ADMIN-UX-2 · Screen 2 (both mockups): ONE card — section tabs on top, the unit table and the side panel below */}
      <section aria-label="Sections and units" className={cn(card, "flex min-w-0 flex-col")} data-units-card="">
        {/* section tabs */}
        <div className="flex items-end gap-2 border-b border-cl-line px-2 pt-2">
          <div className="relative flex min-w-0 flex-1 overflow-x-auto">
            <div role="tablist" aria-label="Sections" className="flex gap-1" data-section-tabs="">
              {(group?.tabs ?? []).map((t) => {
                const on = t.key === tab?.key;
                return (
                  <button
                    key={t.key}
                    ref={(el) => {
                      if (el) tabRefs.current.set(t.key, el);
                      else tabRefs.current.delete(t.key);
                    }}
                    type="button"
                    role="tab"
                    id={`tab-${t.key}`}
                    aria-selected={on}
                    aria-controls="unit-table"
                    tabIndex={on ? 0 : -1}
                    onClick={() => selectTab(t.key)}
                    onKeyDown={(e) => onTabKey(e, t.key)}
                    className={cn(
                      "focus-ring flex min-h-12 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-control border-b-2 px-3.5 text-body-sm font-medium transition-colors duration-120 ease-standard",
                      on ? "border-cl-blue text-cl-blue-text" : "border-transparent text-cl-slate hover:bg-cl-cloud",
                    )}
                  >
                    {t.title}
                    <b
                      className={cn("rounded-full px-2 py-px text-caption font-medium", on ? "bg-cl-blue-tint text-cl-blue-text" : "bg-cl-cloud text-cl-slate")}
                      data-tab-meta=""
                    >
                      {t.units}
                      <span className="sr-only"> {t.units === 1 ? "unit" : "units"}</span>
                      {t.known ? ` · ${formatTotal(t.expected)} Q` : ""}
                    </b>
                  </button>
                );
              })}
            </div>
            {!readOnly && (
              <button
                type="button"
                onClick={() => addNode("SECTION", group?.paper?.id ?? null)}
                disabled={pending}
                className="focus-ring flex min-h-12 shrink-0 items-center gap-1 whitespace-nowrap rounded-t-control px-3 text-body-sm font-semibold text-cl-blue-text transition-colors duration-120 ease-standard hover:bg-cl-cloud"
                data-add-section=""
              >
                <Plus aria-hidden="true" className="size-4" /> Add section
              </button>
            )}
            {!readOnly && groups.length <= 1 && !group?.paper && (
              <button
                type="button"
                onClick={() => addNode("PAPER", null)}
                disabled={pending}
                className="focus-ring flex min-h-12 shrink-0 items-center gap-1 whitespace-nowrap rounded-t-control px-3 text-body-sm font-medium text-cl-slate transition-colors duration-120 ease-standard hover:bg-cl-cloud"
                data-add-paper=""
              >
                <Plus aria-hidden="true" className="size-4" /> Add paper
              </button>
            )}
          </div>
          {!readOnly && tab?.section && (
            <Disclosure
              id="section-menu"
              ariaLabel={`More for section ${tab.section.title}`}
              button={<MoreHorizontal aria-hidden="true" className="size-5" />}
              buttonClassName={cn(btnIcon, "mb-1")}
              panelClassName="right-0 w-64"
            >
              {(close) => {
                const s = tab.section as SyllabusEditorNode;
                const item = (label: string, fn: () => void, disabled = false, danger = false) => (
                  <button
                    type="button"
                    className={cn(menuItem, danger && "text-danger-700")}
                    disabled={disabled || pending}
                    onClick={() => {
                      close();
                      fn();
                    }}
                  >
                    {label}
                  </button>
                );
                return (
                  <div data-section-menu="">
                    {item("Edit section details", () => guard(() => setSelectedId(s.id)))}
                    {item("Move left", () => moveBy(s, -1), sibIndex(s) <= 0)}
                    {item("Move right", () => moveBy(s, 1), sibIndex(s) >= sibCount(s) - 1)}
                    {item("Add sub-section", () => addNode("SECTION", s.id))}
                    <hr className="my-1 border-cl-line" />
                    {item("Delete section…", () => askDelete(s.id), false, true)}
                  </div>
                );
              }}
            </Disclosure>
          )}
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          {/* unit table: scrolls inside its card, never the page */}
          <div className="relative overflow-x-auto" id="unit-table" role="tabpanel" aria-labelledby={tab ? `tab-${tab.key}` : undefined}>
            {!tab ? (
              <p className="p-4 text-body-sm text-cl-slate">
                {readOnly ? "This version has no sections." : "No sections yet. Add a section to start (or a paper for multi-paper exams)."}
              </p>
            ) : (
              <table role="grid" aria-label={`Units in ${tab.title}`} className="w-full min-w-[40rem] border-collapse text-body-sm" data-unit-table="">
                <thead>
                  <tr className="border-b border-cl-line text-left text-caption text-cl-slate">
                    <th scope="col" className="px-3 py-2 font-semibold">
                      Unit
                    </th>
                    <th scope="col" className="px-3 py-2 font-semibold">
                      Priority
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">
                      Exp. Q
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">
                      Subtopics
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-semibold">
                      In bank
                    </th>
                    <th scope="col" className="px-3 py-2 text-center font-semibold">
                      Lesson
                    </th>
                    <th scope="col" className="w-10 px-2 py-2">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {tab.rows.map((r) => {
                    const n = r.node;
                    const isSel = n.id === selectedId;
                    const ref = (el: HTMLTableRowElement | null) => {
                      if (el) rowRefs.current.set(n.id, el);
                      else rowRefs.current.delete(n.id);
                    };
                    if (r.kind === "group") {
                      const focusable = !readOnly;
                      return (
                        <tr
                          key={n.id}
                          ref={ref}
                          data-group-row=""
                          aria-selected={focusable ? isSel : undefined}
                          tabIndex={focusable ? (n.id === rovingId ? 0 : -1) : undefined}
                          onKeyDown={focusable ? (e) => onRowKey(e, n.id) : undefined}
                          onClick={focusable ? () => guard(() => setSelectedId(n.id)) : undefined}
                          className={cn(
                            "focus-ring border-b border-cl-line bg-cl-cloud outline-none",
                            focusable && "cursor-pointer",
                            isSel && "bg-cl-blue-tint",
                          )}
                        >
                          <td
                            colSpan={7}
                            className="px-3 py-2 text-caption font-semibold uppercase tracking-wide text-cl-slate"
                            style={{ paddingLeft: `${12 + r.depth * 16}px` }}
                          >
                            {n.title}
                          </td>
                        </tr>
                      );
                    }
                    const v = views.get(n.id);
                    return (
                      <tr
                        key={n.id}
                        ref={ref}
                        data-unit-row=""
                        aria-selected={isSel}
                        tabIndex={n.id === rovingId ? 0 : -1}
                        onKeyDown={(e) => onRowKey(e, n.id)}
                        onClick={() => guard(() => setSelectedId(n.id))}
                        className={cn(
                          "focus-ring cursor-pointer border-b border-cl-line outline-none transition-colors duration-120 ease-standard",
                          isSel ? "bg-cl-blue-tint" : "hover:bg-cl-cloud",
                        )}
                      >
                        <td className="px-3 py-2" style={{ paddingLeft: `${12 + r.depth * 16}px` }}>
                          <span className="flex min-h-8 flex-wrap items-center gap-2">
                            <span className="font-semibold text-cl-charcoal">{n.title}</span>
                            {v?.uncertain && (
                              <span
                                className="rounded-badge border border-warning-200 bg-warning-50 px-1.5 py-0.5 text-caption font-semibold text-warning-800"
                                data-uncertain=""
                              >
                                Uncertain
                              </span>
                            )}
                            {v?.lesson === "CA" && (
                              <span className="rounded-badge border border-cl-line px-1.5 py-0.5 text-caption text-cl-slate">Current Affairs</span>
                            )}
                            {v?.hasError && (
                              <span className="rounded-badge border border-danger-200 bg-danger-50 px-1.5 py-0.5 text-caption font-semibold text-danger-800">
                                <span className="sr-only">Has errors: </span>Fix
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <PriorityPill tier={n.weightage_tier} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums" data-exp-q="">
                          {v?.expected?.label ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{v?.subtopics.length ?? 0}</td>
                        <td className="px-3 py-2 text-right tabular-nums" data-in-bank="">
                          {v?.inBank !== null && v?.inBank !== undefined ? v.inBank : v?.hasQuestions === null ? "—" : v?.hasQuestions ? "✓" : "0"}
                        </td>
                        <td className="px-3 py-2 text-center" data-lesson="">
                          {v?.lesson === "YES" ? (
                            <span className="font-semibold text-cl-result-green-text">
                              ✓<span className="sr-only"> Has a lesson</span>
                            </span>
                          ) : v?.lesson === "CA" ? (
                            <span className="text-cl-slate">
                              —<span className="sr-only"> No lesson expected (Current Affairs)</span>
                            </span>
                          ) : (
                            <span className="text-cl-slate">
                              —<span className="sr-only">{v?.lesson === null ? " Not known" : " No lesson"}</span>
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-cl-slate">
                          <ChevronRight aria-hidden="true" className="size-4" />
                        </td>
                      </tr>
                    );
                  })}
                  {!readOnly && (
                    <tr>
                      <td colSpan={7} className="px-2 py-1">
                        <button
                          type="button"
                          onClick={() => addNode("UNIT", tab.addTo)}
                          disabled={pending}
                          className="focus-ring flex min-h-12 w-full items-center gap-2 rounded-control px-2 text-body-sm font-semibold text-cl-blue-text transition-colors duration-120 ease-standard hover:bg-cl-cloud"
                          data-add-unit=""
                        >
                          <Plus aria-hidden="true" className="size-4" /> Add unit
                        </button>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>

          {/* side panel: sticky beside the table on desktop, below it on a phone */}
          <aside
            aria-labelledby="panel-title"
            className="flex min-w-0 flex-col gap-4 self-start border-t border-cl-line p-4 sm:p-5 lg:sticky lg:top-4 lg:border-l lg:border-t-0"
            data-side-panel=""
          >
            {!selected ? (
              <>
                <h2 id="panel-title" className="font-heading text-h3 font-semibold">
                  No unit selected
                </h2>
                <p className="text-body-sm text-cl-slate">Select a unit in the table to see its details.</p>
              </>
            ) : (
              <>
                <div>
                  <p className="text-caption font-semibold uppercase tracking-wide text-cl-slate">
                    {readOnly ? kindWord(selected.kind) : `Editing ${selected.kind.toLowerCase()}`}
                  </p>
                  <h2 id="panel-title" className="font-heading text-h3 font-semibold text-cl-charcoal">
                    {selected.title}
                  </h2>
                  <p className="text-body-sm text-cl-slate">
                    {[sectionPath(selected), selected.kind === "PAPER" ? null : paperLabel].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {readOnly ? (selected.kind === "UNIT" ? readPanel(selected) : null) : editPanel(selected)}
              </>
            )}
          </aside>
        </div>
      </section>

      <ChecksCard
        key={report ? `${report.error_count}-${report.warning_count}` : "none"}
        checks={checks}
        hasReport={Boolean(report)}
        checkedLabel={formatChecked(checkedAt)}
        caLinkedNames={grouped.caLinked.map((t) => t.name)}
        coverageHref={`/admin/coverage?exam=${exam.id}`}
        onGo={goToNode}
      />

      {!readOnly && (
        <Dialog
          open={pendingNav !== null}
          onOpenChange={(o) => !o && setPendingNav(null)}
          title="Discard changes?"
          description={`Your edits to "${selected?.title ?? ""}" are not saved.`}
          footer={
            <>
              <Button variant="secondary" className="h-12" onClick={() => setPendingNav(null)}>
                Keep editing
              </Button>
              <Button
                variant="danger"
                className="h-12"
                onClick={() => {
                  const go = pendingNav;
                  setPendingNav(null);
                  if (selected) {
                    setForm(savedForm(selected));
                    setPicked(savedPicked(selected));
                    setUseWeights(selected.mappings.some((m) => m.weight !== null));
                  }
                  go?.();
                }}
                data-discard=""
              >
                Discard changes
              </Button>
            </>
          }
        />
      )}
      <Dialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Delete "${deleteTarget?.title ?? ""}"?`}
        description={deleteDesc.size ? `This also deletes ${deleteDesc.size} node(s) inside it and their topic links.` : "Its topic links are removed too."}
        footer={
          <>
            <Button variant="secondary" className="h-12" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              className="h-12"
              loading={pending}
              onClick={() => {
                const id = deleteTarget?.id;
                setConfirm(null);
                if (id)
                  run(
                    () => deleteSyllabusNodeAction(version.id, id) as Promise<Result>,
                    "Deleted.",
                    () => {
                      if (id === selectedId || selectedDesc.has(id) || deleteDesc.has(selectedId ?? "")) setSelectedId(null);
                    },
                  );
              }}
            >
              Delete
            </Button>
          </>
        }
      />
      <Dialog
        open={confirm === "publish"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Publish version ${version.version_number}?`}
        description="Published versions cannot be edited. Check what changes for students first."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button onClick={publish} loading={pending} disabled={!impact || !typedOk}>
              Publish now
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-body-sm" data-publish-impact="">
          {!impact && <Alert tone="danger">What publishing changes could not be worked out. Reload the page; publishing stays off until it is shown.</Alert>}
          {impact && (
            <>
              <p>
                {impact.current
                  ? `Students now see version ${impact.current.versionNumber}${impact.current.tier ? ` (${impact.current.tier})` : " (all tiers)"}.`
                  : "No version is published for this exam yet."}{" "}
                {publishedPeer ? `Version ${publishedPeer.versionNumber} (same tier) will be archived.` : ""}
              </p>
              <ul className="flex flex-col gap-1">
                <li>
                  Topics: {impact.topics} in this version · {impact.topicsAdded.length} new · {impact.topicsRemoved.length} removed
                </li>
                <li>
                  Units: {impact.unitsAdded} new · {impact.unitsRemoved} removed
                </li>
                <li>
                  Content already there: {impact.withLessons} topic(s) with a published lesson · {impact.withQuestions} with published questions
                </li>
              </ul>
              {impact.topicsRemoved.length > 0 && (
                <div>
                  <p className="font-semibold">Removed from this exam&apos;s syllabus:</p>
                  <ul className="list-disc pl-5">
                    {impact.topicsRemoved.map((t) => (
                      <li key={t.id}>
                        {t.name}: {t.publishedLessons} published lesson(s), {t.publishedQuestions} published question(s), {t.progressRows} student progress
                        record(s)
                      </li>
                    ))}
                  </ul>
                  <p className="text-fg-secondary">
                    Lessons, questions and progress stay in the master tree; they leave this exam&apos;s pages, course and sitemap.
                  </p>
                </div>
              )}
              {impact.otherPublished.map((o) => (
                <Checkbox
                  key={o.id}
                  label={`Also archive version ${o.versionNumber} (${o.tier ?? "all tiers"})`}
                  description={
                    o.shownToStudents
                      ? `It stays published otherwise, and the exam page keeps showing it instead of version ${version.version_number}.`
                      : "It stays published otherwise (another tier)."
                  }
                  checked={archiveOthers.has(o.id)}
                  onChange={(e) =>
                    setArchiveOthers((cur) => {
                      const next = new Set(cur);
                      if (e.target.checked) next.add(o.id);
                      else next.delete(o.id);
                      return next;
                    })
                  }
                />
              ))}
              {needsTypedConfirm(impact) && (
                <Field id="publish-confirm" label={`Published content leaves this exam. Type ${confirmPhrase(version.version_number)} to confirm.`}>
                  <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
                </Field>
              )}
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}
