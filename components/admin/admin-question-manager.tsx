"use client";

import { QuestionImage } from "@/components/questions/question-image";
import { figureAlt, optionImageAlt } from "@/lib/images/question-image";
import { actionErrorMessage } from "@/lib/actions/action-result";
import React, { useState, useMemo, useTransition, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AdminQuestionHierarchyItem,
  AdminQuestionTaxonomy,
  AdminQuestionSummaryKPIs,
} from "@/services/admin.service";
import {
  updateQuestionHierarchyAction,
  deleteQuestionAction,
  uploadBulkImportImageAction,
} from "@/app/(site)/admin/actions";
import { applySubtopicsAction } from "@/app/(site)/admin/questions/subtopics/actions";
import type { ApplyItem } from "@/services/questions/subtopic-map.service";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { StudioField, StudioPageHeader, StudioPanel, StudioStatStrip, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { QuestionRenderer } from "@/components/ui/domain/question-renderer";
import { TimeSensitiveSwitch } from "@/components/admin/questions/time-sensitive-switch";
import { ORIGIN_LABEL, STAGE_LABEL, SquareTag, chipClass, stageTone } from "@/components/admin/questions/question-ui";
import { Button } from "@/components/ui/legacy/button";
import { Alert } from "@/components/ui/legacy/alert";
import { PlusCircle, Search, RotateCcw, Edit2, Trash2, Upload, ChevronLeft, ChevronRight, Underline, SlidersHorizontal } from "lucide-react";
import { prepareContentImage } from "@/lib/images/content-image-prepare";
import { UnderlineText } from "@/components/questions/underline-text";

/**
 * ADMIN-UX-11 (owner design 147) — Questions › BANK. One exam at a time (the shared exam picker; "All exams" too),
 * four counts (Published, Drafts, Waiting for review, Without a subtopic), search + Section / Topic / Difficulty, "More
 * filters" (type, origin, batch — no language filter: English only, decisions #35 / #85), status chips, a table (stem on two lines + its path + ID, difficulty, a
 * square status tag + PYQ tag, updated), a side panel per row (student view, answer, explanation, details, mock tests;
 * Edit) and a bulk "Set subtopic" on the selected rows through the EXISTING audited path (applySubtopicsAction →
 * fn_question_subtopic_apply; it refuses a subtopic of another topic). Correct rate, attempts and history are not shown
 * (owner D5: no server read exists). Every server path is unchanged; the edit form is the one this page always had.
 */
interface Props {
  questions: AdminQuestionHierarchyItem[];
  taxonomy: AdminQuestionTaxonomy;
  kpis: AdminQuestionSummaryKPIs;
  pickerExams: PickerExam[];
  initialCategory?: string;
  initialPattern?: string;
  initialSection?: string;
  initialTopic?: string;
  /** Q7: open this question's edit dialog on load (the "Open question" link on a question report) */
  initialQuestionId?: string;
}

const PAGE_SIZE = 20;
/** the existing apply path takes at most 500 questions per call (APPLY_MAX) */
const SUBTOPIC_BATCH_MAX = 500;

type Chip = "all" | "published" | "draft" | "review" | "rejected" | "nosubtopic";
const CHIPS: Array<{ key: Chip; label: string }> = [
  { key: "all", label: "All" },
  { key: "published", label: "Published" },
  { key: "draft", label: "Draft" },
  { key: "review", label: "In review" },
  { key: "rejected", label: "Rejected" },
  { key: "nosubtopic", label: "No subtopic" },
];

/** the Bank's view of a question's stage (archived questions count as neither published nor draft) */
export function bankBucket(q: Pick<AdminQuestionHierarchyItem, "status" | "stage">): Exclude<Chip, "all" | "nosubtopic"> | "archived" {
  if (q.status === "archived") return "archived";
  if (q.stage === "REJECTED") return "rejected";
  if (q.stage === "IN_REVIEW" || q.stage === "APPROVED") return "review";
  if (q.status === "published" || q.stage === "PUBLISHED") return "published";
  return "draft";
}

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "–" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

export function AdminQuestionManager({
  questions,
  taxonomy,
  pickerExams,
  initialCategory,
  initialSection,
  initialTopic,
  initialQuestionId,
}: Props) {
  const router = useRouter();
  // Edit Modal State (the existing edit form — unchanged fields and action)
  const [editingQuestion, setEditingQuestion] = useState<AdminQuestionHierarchyItem | null>(null);
  const [editStatement, setEditStatement] = useState("");
  const [editImgUrl, setEditImgUrl] = useState("");
  const [editOptAText, setEditOptAText] = useState("");
  const [editOptBText, setEditOptBText] = useState("");
  const [editOptCText, setEditOptCText] = useState("");
  const [editOptDText, setEditOptDText] = useState("");
  const [editCorrectAnswer, setEditCorrectAnswer] = useState("A");
  const [editDifficulty, setEditDifficulty] = useState("easy");
  const [editPyqSource, setEditPyqSource] = useState("");
  const [editPyqYear, setEditPyqYear] = useState("");
  const [editPyqDate, setEditPyqDate] = useState("");
  const [editPyqShift, setEditPyqShift] = useState("");
  const [editLanguage, setEditLanguage] = useState("english");
  const [editExplanation, setEditExplanation] = useState("");
  const [isUploadingImg, setIsUploadingImg] = useState(false);

  // the row side panel
  const [panelQuestion, setPanelQuestion] = useState<AdminQuestionHierarchyItem | null>(null);

  // Search & Filter State — the exam comes from ?category= (an id or a slug) like before
  const initialExam = taxonomy.exams.find((e) => e.id === initialCategory || e.slug === initialCategory)?.id ?? "ALL";
  const [examId, setExamId] = useState<string>(initialExam);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterSection, setFilterSection] = useState<string>(initialSection && taxonomy.subjects.some((s) => s.id === initialSection) ? initialSection : "ALL");
  const [filterTopic, setFilterTopic] = useState<string>(initialTopic && taxonomy.topics.some((t) => t.id === initialTopic) ? initialTopic : "ALL");
  const [filterDifficulty, setFilterDifficulty] = useState<string>("ALL");
  const [moreOpen, setMoreOpen] = useState(false);
  const [filterPyq, setFilterPyq] = useState<string>("ALL");
  const [filterOrigin, setFilterOrigin] = useState<string>("ALL");
  const [filterBatch, setFilterBatch] = useState<string>("ALL");
  const [chip, setChip] = useState<Chip>("all");
  const [currentPage, setCurrentPage] = useState(1);

  // bulk "Set subtopic"
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkSubtopic, setBulkSubtopic] = useState("");

  // Feedback State
  const [actionFeedback, setActionFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const resetPage = () => setCurrentPage(1);
  const resetAllFilters = () => {
    setSearchQuery("");
    setFilterSection("ALL");
    setFilterTopic("ALL");
    setFilterDifficulty("ALL");
    setFilterPyq("ALL");
    setFilterOrigin("ALL");
    setFilterBatch("ALL");
    setChip("all");
    setCurrentPage(1);
  };

  // ----------------------------------------------------
  // Underline Formatter (edit form)
  // ----------------------------------------------------
  const applyUnderline = () => {
    const ta = editTextareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    if (start === end) {
      alert("Please select the text first, then click Underline.");
      return;
    }
    const val = ta.value;
    const wrapped = `[[u]]${val.substring(start, end)}[[/u]]`;
    setEditStatement(val.substring(0, start) + wrapped + val.substring(end));
  };

  // ----------------------------------------------------
  // Image Upload Handler (edit form)
  // ----------------------------------------------------
  const handleImageUpload = async (file: File) => {
    setIsUploadingImg(true);
    // CF-IMAGES-HEALTH Part 1: a file over 1 MB is shrunk in the browser first (PNG / JPEG / WebP / GIF only); the server
    // re-checks the bytes and chooses the stored path itself (no folder is sent)
    const prepared = await prepareContentImage(file).catch(() => ({ ok: false as const, message: "the image could not be prepared. Nothing was saved; try again." }));
    if (!prepared.ok) {
      setIsUploadingImg(false);
      alert("Image upload failed: " + prepared.message);
      return;
    }
    const formData = new FormData();
    formData.append("file", prepared.file);

    // LOGO-P0b audit: a thrown call (413 / network / server error) must not leave the spinner on forever
    const res = await uploadBulkImportImageAction(formData).catch(() => ({ success: false, error: "the upload could not be completed. Nothing was saved; try again." }) as Awaited<ReturnType<typeof uploadBulkImportImageAction>>);
    setIsUploadingImg(false);

    if (res.error || !res.success) {
      alert("Image upload failed: " + (res.message ?? res.error));
      return;
    }
    if (res.url) setEditImgUrl(res.url);
    const note = res.note ?? prepared.note;
    if (note) alert(note);
  };

  // ----------------------------------------------------
  // Open Edit Modal
  // ----------------------------------------------------
  const openEditModal = (q: AdminQuestionHierarchyItem) => {
    setPanelQuestion(null);
    setEditingQuestion(q);
    setEditStatement(q.statement || "");
    setEditImgUrl(q.imageUrl || "");
    const optA = q.options.find((o) => o.key === "A");
    const optB = q.options.find((o) => o.key === "B");
    const optC = q.options.find((o) => o.key === "C");
    const optD = q.options.find((o) => o.key === "D");
    setEditOptAText(optA?.text || "");
    setEditOptBText(optB?.text || "");
    setEditOptCText(optC?.text || "");
    setEditOptDText(optD?.text || "");
    // QB-KEY-1: no default key — an invalid / missing key stays empty and must be chosen explicitly
    setEditCorrectAnswer(q.correctOptionKey ?? "");
    setEditDifficulty(q.difficulty || "easy");
    setEditPyqSource(q.pyqSource || "");
    setEditPyqYear(q.pyqYear ? String(q.pyqYear) : "");
    setEditPyqDate(q.pyqExamDate ?? "");
    setEditPyqShift(q.pyqShift ? String(q.pyqShift) : "");
    setEditLanguage(q.language || "english");
    setEditExplanation(q.explanationMd || "");
  };

  // Q7: /admin/questions?question=<id> opens that question once (a question not in the list opens nothing)
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (openedFromLink.current || !initialQuestionId) return;
    openedFromLink.current = true;
    const target = questions.find((x) => x.id === initialQuestionId);
    if (target) openEditModal(target);
  }, [initialQuestionId, questions]);

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingQuestion || !editStatement) return;

    const formData = new FormData();
    formData.append("questionId", editingQuestion.id);
    formData.append("versionId", editingQuestion.versionId);
    formData.append("statement", editStatement);
    formData.append("topicId", editingQuestion.topicId || (taxonomy.topics[0]?.id || ""));
    formData.append("difficulty", editDifficulty);
    formData.append("language", editLanguage);
    formData.append("optionsType", editingQuestion.optionsType || "text");
    if (editImgUrl) formData.append("questionImageUrl", editImgUrl);
    formData.append("correctOptionKey", editCorrectAnswer);
    if (editExplanation) formData.append("explanation", editExplanation);
    if (editPyqSource) formData.append("pyqSource", editPyqSource);
    if (editPyqYear) formData.append("pyqYear", editPyqYear);
    // IMPORTER-POLISH-B: always sent, so emptying one clears it
    formData.append("pyqExamDate", editPyqDate);
    formData.append("pyqShift", editPyqShift);

    formData.append("optAText", editOptAText);
    formData.append("optBText", editOptBText);
    formData.append("optCText", editOptCText);
    formData.append("optDText", editOptDText);
    // BULK-IMPORT-IMAGES: the saved item is complete, so the option images are sent back unchanged
    for (const o of editingQuestion.options) if (o.imageUrl) formData.append(`opt${o.key}Img`, o.imageUrl);

    startTransition(async () => {
      const res = await updateQuestionHierarchyAction(null, formData);
      if (res.error) {
        setActionFeedback({ type: "error", text: actionErrorMessage(res).replace(/ \[question:[0-9a-f-]{36}\]/g, "") }); // IMPORTER-FIXPACK (F12): the Bank id is never text
      } else {
        setActionFeedback({ type: "success", text: res.message || "Question updated." });
        setEditingQuestion(null);
      }
    });
  };

  const deleteQuestion = (q: AdminQuestionHierarchyItem) => {
    if (confirm(`Are you sure you want to delete this question?`)) {
      startTransition(async () => {
        const res = await deleteQuestionAction(q.id);
        if (res.error) setActionFeedback({ type: "error", text: actionErrorMessage(res) });
        if (res.message) setActionFeedback({ type: "success", text: res.message });
        setPanelQuestion(null);
      });
    }
  };

  // ----------------------------------------------------
  // Scope (exam) → counts → filters → chips → page
  // ----------------------------------------------------
  const inExam = useMemo(() => (examId === "ALL" ? questions : questions.filter((q) => q.categoryId === examId)), [questions, examId]);

  const counts = useMemo(() => {
    const c = { published: 0, draft: 0, review: 0, rejected: 0, nosubtopic: 0 };
    for (const q of inExam) {
      const b = bankBucket(q);
      if (b !== "archived") c[b] += 1;
      if (!q.subtopicId) c.nosubtopic += 1;
    }
    return c;
  }, [inExam]);

  const topicsForFilter = useMemo(
    () => (filterSection === "ALL" ? taxonomy.topics : taxonomy.topics.filter((t) => t.subjectId === filterSection)),
    [filterSection, taxonomy.topics],
  );
  const batches = useMemo(() => [...new Set(inExam.map((q) => q.batchId).filter((b): b is string => !!b))].sort(), [inExam]);

  const filteredQuestions = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    return inExam.filter((q) => {
      if (query) {
        const hay = [q.statement, q.topicName, q.sectionName, q.subtopicName ?? "", q.id, q.pyqSource ?? "", String(q.pyqYear ?? "")].join(" ").toLowerCase();
        if (!hay.includes(query)) return false;
      }
      if (filterSection !== "ALL" && q.sectionId !== filterSection) return false;
      if (filterTopic !== "ALL" && q.topicId !== filterTopic) return false;
      if (filterDifficulty !== "ALL" && q.difficulty.toLowerCase() !== filterDifficulty) return false;
      if (filterPyq === "pyq" && !q.isPyq && !q.pyqYear) return false;
      if (filterPyq === "original" && (q.isPyq || q.pyqYear)) return false;
      if (filterOrigin !== "ALL" && (q.origin ?? "LEGACY_UNKNOWN") !== filterOrigin) return false;
      if (filterBatch !== "ALL" && q.batchId !== filterBatch) return false;
      if (chip === "nosubtopic") return !q.subtopicId;
      if (chip !== "all" && bankBucket(q) !== chip) return false;
      return true;
    });
  }, [inExam, searchQuery, filterSection, filterTopic, filterDifficulty, filterPyq, filterOrigin, filterBatch, chip]);

  const totalItems = filteredQuestions.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const validPage = Math.min(currentPage, totalPages);
  const startIndex = (validPage - 1) * PAGE_SIZE;
  const paginatedQuestions = filteredQuestions.slice(startIndex, startIndex + PAGE_SIZE);

  // ----------------------------------------------------
  // Bulk "Set subtopic" (existing path: one topic at a time — the DB refuses a subtopic of another topic)
  // ----------------------------------------------------
  const selectedRows = useMemo(() => questions.filter((q) => selected.has(q.id)), [questions, selected]);
  const selectedTopics = useMemo(() => [...new Set(selectedRows.map((q) => q.topicId ?? ""))], [selectedRows]);
  const oneTopic = selectedTopics.length === 1 && selectedTopics[0] !== "" ? selectedTopics[0] : null;
  const subtopicsOfTopic = useMemo(() => (oneTopic ? taxonomy.subtopics.filter((s) => s.topicId === oneTopic) : []), [oneTopic, taxonomy.subtopics]);
  const pageIds = paginatedQuestions.map((q) => q.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const togglePage = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPage) pageIds.forEach((id) => next.delete(id));
      else pageIds.forEach((id) => next.add(id));
      return next;
    });

  const setSubtopicForSelected = () => {
    if (!oneTopic || !bulkSubtopic || selectedRows.length === 0) return;
    if (selectedRows.length > SUBTOPIC_BATCH_MAX) {
      setActionFeedback({ type: "error", text: `Select at most ${SUBTOPIC_BATCH_MAX} questions at a time.` });
      return;
    }
    const items: ApplyItem[] = selectedRows.map((q) => ({ questionId: q.id, action: "change", subtopicId: bulkSubtopic }));
    startTransition(async () => {
      const res = await applySubtopicsAction(items);
      if (!res.success) {
        setActionFeedback({ type: "error", text: actionErrorMessage(res, "The subtopic could not be set. Nothing was changed.") });
        return;
      }
      const d = (res as { data?: { set: number; skipped: number } }).data;
      setActionFeedback({ type: "success", text: `Subtopic set on ${d?.set ?? selectedRows.length} question${(d?.set ?? selectedRows.length) === 1 ? "" : "s"}.` });
      setSelected(new Set());
      setBulkSubtopic("");
      router.refresh();
    });
  };

  const examTitle = examId === "ALL" ? "all exams" : taxonomy.exams.find((e) => e.id === examId)?.title ?? "this exam";
  const pathOf = (q: AdminQuestionHierarchyItem) => [q.sectionName, q.topicName, q.subtopicName ?? "No subtopic"].join(" › ");

  return (
    <div className="max-w-7xl space-y-5 pb-16" data-questions-bank="">
      <StudioPageHeader
        title="Question bank"
        description="Every question, by exam: what students see, what is waiting for review and what still needs a subtopic."
        picker={
          <div className="max-w-md" data-bank-exam-picker="">
            <ExamPicker
              exams={pickerExams}
              label="Exam"
              allowAll={{ value: "ALL", label: "All exams" }}
              selectedId={examId}
              onChange={(v) => {
                setExamId(v);
                setSelected(new Set());
                resetPage();
              }}
            />
          </div>
        }
        primary={
          <Link href="/admin/questions/add" className={studioPrimaryAction}>
            <PlusCircle aria-hidden="true" className="size-4" />
            Add questions
          </Link>
        }
      />

      {actionFeedback && (
        <Alert variant={actionFeedback.type === "success" ? "success" : "error"}>
          {actionFeedback.text}
        </Alert>
      )}


      <StudioStatStrip
        label={`Questions of ${examTitle}`}
        onSelect={(k) => {
          setChip((cur) => (cur === k ? "all" : (k as Chip)));
          resetPage();
        }}
        stats={[
          { key: "published", label: "Published", value: counts.published, active: chip === "published" },
          { key: "draft", label: "Drafts", value: counts.draft, active: chip === "draft" },
          { key: "review", label: "Waiting for review", value: counts.review, active: chip === "review" },
          { key: "nosubtopic", label: "Without a subtopic", value: counts.nosubtopic, active: chip === "nosubtopic" },
        ]}
      />

      <StudioPanel className="space-y-3">
        <div className="relative w-full">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-500" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              resetPage();
            }}
            placeholder="Search question text, topic or ID"
            aria-label="Search questions"
            className={`${studioControl} pl-9`}
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <StudioField label="Section" htmlFor="qb-section">
            <select id="qb-section" value={filterSection} onChange={(e) => { setFilterSection(e.target.value); setFilterTopic("ALL"); resetPage(); }} className={studioControl}>
              <option value="ALL">All sections</option>
              {taxonomy.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </StudioField>
          <StudioField label="Topic" htmlFor="qb-topic">
            <select id="qb-topic" value={filterTopic} onChange={(e) => { setFilterTopic(e.target.value); resetPage(); }} className={studioControl}>
              <option value="ALL">All topics</option>
              {topicsForFilter.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </StudioField>
          <StudioField label="Difficulty" htmlFor="qb-difficulty">
            <select id="qb-difficulty" value={filterDifficulty} onChange={(e) => { setFilterDifficulty(e.target.value); resetPage(); }} className={studioControl}>
              <option value="ALL">All difficulties</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </StudioField>
        </div>

        <button type="button" aria-expanded={moreOpen} aria-controls="qb-more" onClick={() => setMoreOpen((o) => !o)} className={studioQuietAction}>
          <SlidersHorizontal aria-hidden="true" className="size-4" /> More filters
        </button>
        {moreOpen && (
          <div id="qb-more" className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <StudioField label="Type" htmlFor="qb-type">
              <select id="qb-type" value={filterPyq} onChange={(e) => { setFilterPyq(e.target.value); resetPage(); }} className={studioControl}>
                <option value="ALL">All types</option>
                <option value="pyq">Past paper (PYQ)</option>
                <option value="original">Original</option>
              </select>
            </StudioField>
            <StudioField label="Origin" htmlFor="qb-origin">
              <select id="qb-origin" value={filterOrigin} onChange={(e) => { setFilterOrigin(e.target.value); resetPage(); }} className={studioControl}>
                <option value="ALL">Any origin</option>
                {Object.entries(ORIGIN_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </StudioField>
            <StudioField label="Batch" htmlFor="qb-batch">
              <select id="qb-batch" value={filterBatch} onChange={(e) => { setFilterBatch(e.target.value); resetPage(); }} className={studioControl}>
                <option value="ALL">Any batch</option>
                {batches.map((b) => <option key={b} value={b}>Batch {b.slice(0, 8)}</option>)}
              </select>
            </StudioField>
          </div>
        )}

        <div role="group" aria-label="Show" className="flex flex-wrap gap-2" data-bank-chips="">
          {CHIPS.map((c) => (
            <button key={c.key} type="button" aria-pressed={chip === c.key} onClick={() => { setChip(c.key); resetPage(); }} className={chipClass(chip === c.key)}>
              {c.label}
            </button>
          ))}
        </div>

        {chip === "nosubtopic" && (
          <p className="text-[13px] text-fg-secondary" data-bank-subtopic-help="">
            Pick questions below and use <b>Set subtopic</b>, or let keyword and AI suggestions do the work:{" "}
            <Link href="/admin/questions/subtopics" className="focus-ring font-semibold text-link underline-offset-2 hover:underline">
              Open subtopic suggestions →
            </Link>
          </p>
        )}

        <div className="flex items-center justify-between text-[13px]">
          <span className="text-fg-secondary" aria-live="polite">
            {totalItems === 0 ? "No questions found" : `Showing ${startIndex + 1}–${Math.min(startIndex + PAGE_SIZE, totalItems)} of ${totalItems} questions`}
          </span>
          <button type="button" onClick={resetAllFilters} className={studioQuietAction}>
            <RotateCcw aria-hidden="true" className="size-3.5" /> Reset filters
          </button>
        </div>
      </StudioPanel>

      {selected.size > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-end gap-3 rounded-card border border-primary-200 bg-primary-50 p-3" role="region" aria-label="Selected questions" data-bank-bulk="">
          <p className="min-h-10 self-center text-[14px] font-semibold text-fg">{selected.size} selected</p>
          {oneTopic ? (
            subtopicsOfTopic.length > 0 ? (
              <>
                <StudioField label="Set subtopic" htmlFor="qb-bulk-subtopic" className="min-w-[14rem]">
                  <select id="qb-bulk-subtopic" value={bulkSubtopic} onChange={(e) => setBulkSubtopic(e.target.value)} className={studioControl}>
                    <option value="">Choose a subtopic…</option>
                    {subtopicsOfTopic.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </StudioField>
                <button type="button" onClick={setSubtopicForSelected} disabled={!bulkSubtopic || isPending} className={`${studioQuietAction} border border-primary-700 bg-surface`}>
                  Set subtopic on {selected.size}
                </button>
              </>
            ) : (
              <p className="self-center text-[13px] text-fg-secondary">This topic has no subtopics yet (add them in the syllabus).</p>
            )
          ) : (
            <p className="self-center text-[13px] text-fg-secondary">To set a subtopic, select questions of one topic.</p>
          )}
          <button type="button" onClick={() => setSelected(new Set())} className={studioQuietAction}>Clear selection</button>
        </div>
      )}

      {paginatedQuestions.length === 0 ? (
        <StudioPanel className="space-y-2 text-center">
          <p className="text-[15px] font-semibold text-fg">No questions match these filters.</p>
          <button type="button" onClick={resetAllFilters} className={studioQuietAction}>Clear all filters</button>
        </StudioPanel>
      ) : (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full border-collapse sm:min-w-[44rem] text-left text-[14px]" data-bank-table="">
            <caption className="sr-only">Questions of {examTitle}</caption>
            <thead className="border-b border-line bg-ink-50 text-caption font-medium text-cl-slate">
              <tr>
                <th scope="col" className="w-12 px-3 py-2">
                  <input type="checkbox" checked={allOnPage} onChange={togglePage} aria-label="Select all questions on this page" className="size-5" />
                </th>
                <th scope="col" className="px-3 py-2">Question</th>
                <th scope="col" className="hidden px-3 py-2 sm:table-cell">Difficulty</th>
                <th scope="col" className="hidden px-3 py-2 sm:table-cell">Status</th>
                <th scope="col" className="hidden px-3 py-2 sm:table-cell">Updated</th>
              </tr>
            </thead>
            <tbody>
              {paginatedQuestions.map((q) => {
                const b = bankBucket(q);
                return (
                  <tr key={q.id} className="border-b border-line last:border-0 hover:bg-ink-50" data-bank-row="">
                    <td className="px-3 py-2 align-top">
                      <input type="checkbox" checked={selected.has(q.id)} onChange={() => toggle(q.id)} aria-label={`Select question ${q.id.slice(0, 8)}`} className="size-5" />
                    </td>
                    <td className="max-w-[36rem] px-3 py-2 align-top">
                      <button type="button" onClick={() => setPanelQuestion(q)} className="focus-ring block w-full rounded-control text-left">
                        <span className="line-clamp-2 font-semibold text-fg"><UnderlineText text={q.statement} /></span>
                        <span className="mt-0.5 block text-[12.5px] text-fg-secondary sm:truncate">{pathOf(q)}</span>
                        <span className="block font-mono text-[11.5px] text-ink-500">ID {q.id.slice(0, 8)}</span>
                        {/* phone: the status sits under the question (its column is hidden) */}
                        <span className="mt-1 flex flex-wrap items-center gap-1 text-[12.5px] capitalize text-fg-secondary sm:hidden">
                          <SquareTag tone={stageTone(q.stage, b === "archived")}>
                            {b === "archived" ? "Archived" : b === "published" ? "Published" : STAGE_LABEL[q.stage ?? "DRAFT"] ?? "Draft"}
                          </SquareTag>
                          {q.difficulty}
                        </span>
                      </button>
                    </td>
                    <td className="hidden px-3 py-2 align-top capitalize text-fg-secondary sm:table-cell">{q.difficulty}</td>
                    <td className="hidden px-3 py-2 align-top sm:table-cell">
                      <div className="flex flex-wrap gap-1">
                        <SquareTag tone={stageTone(q.stage, b === "archived")}>
                          {b === "archived" ? "Archived" : b === "published" ? "Published" : STAGE_LABEL[q.stage ?? "DRAFT"] ?? "Draft"}
                        </SquareTag>
                        {(q.isPyq || q.pyqYear) && <SquareTag tone="muted" title={q.pyqTag ?? `${q.pyqSource ?? ""} ${q.pyqYear ?? ""}`.trim()}>PYQ</SquareTag>}
                        {q.timeSensitive && <SquareTag tone="amber" title="Not used in mock tests, practice or Daily 10Q">Time-sensitive</SquareTag>}
                      </div>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2 align-top text-fg-secondary sm:table-cell">{fmtDate(q.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-center gap-2 pt-2">
          <Button variant="outline" size="sm" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={validPage === 1} aria-label="Previous page" className="min-h-10">
            <ChevronLeft className="size-4" />
          </Button>
          <span className="text-[13px] text-fg-secondary">
            Page {validPage} of {totalPages}
          </span>
          <Button variant="outline" size="sm" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={validPage === totalPages} aria-label="Next page" className="min-h-10">
            <ChevronRight className="size-4" />
          </Button>
        </nav>
      )}

      {/* the row side panel: student view, answer, explanation, details, mock tests; Edit */}
      <StudioDrawer
        open={!!panelQuestion}
        onClose={() => setPanelQuestion(null)}
        title="Question"
        subtitle={panelQuestion ? <span className="font-mono">ID {panelQuestion.id.slice(0, 8)}</span> : undefined}
        wide
        footer={
          panelQuestion && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => deleteQuestion(panelQuestion)}
                disabled={isPending}
                className="focus-ring inline-flex min-h-10 items-center gap-1.5 rounded-control border border-danger-200 px-3 text-[13px] font-semibold text-danger-700 hover:bg-danger-50"
                aria-label="Delete question"
                title="Delete question"
              >
                <Trash2 aria-hidden="true" className="size-4" /> Delete
              </button>
              <button type="button" onClick={() => openEditModal(panelQuestion)} className={studioPrimaryAction}>
                <Edit2 aria-hidden="true" className="size-4" /> Edit
              </button>
            </div>
          )
        }
      >
        {panelQuestion && <QuestionPanelBody q={panelQuestion} />}
      </StudioDrawer>

      {/* EDIT QUESTION (Courage Studio drawer) — the form and action this page always used */}
      <StudioDrawer open={!!editingQuestion} onClose={() => setEditingQuestion(null)} title="Edit question" subtitle="Saving creates or updates a draft; the published version stays live until the draft is reviewed.">
        {editingQuestion && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="qm-edit-statement" className="block text-[13px] font-semibold text-fg">Question</label>
                <button type="button" onClick={applyUnderline} className={studioQuietAction}>
                  <Underline aria-hidden="true" className="size-3.5" /> Underline
                </button>
              </div>
              <textarea id="qm-edit-statement" ref={editTextareaRef} value={editStatement} onChange={(e) => setEditStatement(e.target.value)} rows={4} className={`${studioControl} py-2 font-mono`} required />
            </div>

            <div>
              <p className="mb-1 text-[13px] font-semibold text-fg">Figure</p>
              <QuestionImage key={editImgUrl || "none"} src={editImgUrl} alt={figureAlt()} className="mb-2" />
              <div className="flex items-center gap-3">
                <label className="focus-within:ring-2 flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-control border border-dashed border-line bg-ink-50 p-2.5 text-[13px] font-semibold text-fg">
                  <Upload aria-hidden="true" className="size-4" />
                  <span>{isUploadingImg ? "Uploading…" : editImgUrl ? "Replace figure" : "Upload figure"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleImageUpload(file);
                    }}
                  />
                </label>
                {editImgUrl && (
                  <button type="button" onClick={() => setEditImgUrl("")} className={studioQuietAction}>
                    Remove
                  </button>
                )}
              </div>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-[13px] font-semibold text-fg">Options</legend>
              {[
                { key: "A", val: editOptAText, setVal: setEditOptAText },
                { key: "B", val: editOptBText, setVal: setEditOptBText },
                { key: "C", val: editOptCText, setVal: setEditOptCText },
                { key: "D", val: editOptDText, setVal: setEditOptDText },
              ].map((o) => ({ ...o, image: editingQuestion.options.find((x) => x.key === o.key)?.imageUrl ?? null })).map((opt) => (
                <div key={opt.key} className="flex items-center gap-2">
                  <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-control border border-line text-[13px] font-bold text-fg-secondary">{opt.key}</span>
                  <input type="text" aria-label={`Option ${opt.key}`} value={opt.val} onChange={(e) => opt.setVal(e.target.value)} className={studioControl} required={!opt.image} placeholder={opt.image ? "Image only" : undefined} />
                  <QuestionImage src={opt.image} alt={optionImageAlt(opt.key)} kind="option" className="w-40 shrink-0" />
                </div>
              ))}
            </fieldset>

            <div className="grid grid-cols-2 gap-3">
              <StudioField label="Correct answer" htmlFor="qm-edit-correct">
                <select id="qm-edit-correct" value={editCorrectAnswer} onChange={(e) => setEditCorrectAnswer(e.target.value)} className={studioControl}>
                  <option value="">Choose…</option>
                  <option value="A">Option A</option>
                  <option value="B">Option B</option>
                  <option value="C">Option C</option>
                  <option value="D">Option D</option>
                </select>
              </StudioField>
              <StudioField label="Difficulty" htmlFor="qm-edit-difficulty">
                <select id="qm-edit-difficulty" value={editDifficulty} onChange={(e) => setEditDifficulty(e.target.value)} className={studioControl}>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </StudioField>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <StudioField label="Past paper (exam)" htmlFor="qm-edit-pyq-source">
                <input id="qm-edit-pyq-source" type="text" value={editPyqSource} onChange={(e) => setEditPyqSource(e.target.value)} placeholder="e.g. SSC CGL" className={studioControl} />
              </StudioField>
              <StudioField label="Past paper (year)" htmlFor="qm-edit-pyq-year">
                <input id="qm-edit-pyq-year" type="number" value={editPyqYear} onChange={(e) => setEditPyqYear(e.target.value)} placeholder="e.g. 2022" aria-label="PYQ year" className={studioControl} />
              </StudioField>
              <StudioField label="Exam date" htmlFor="qm-edit-pyq-date">
                <input id="qm-edit-pyq-date" type="date" value={editPyqDate} onChange={(e) => setEditPyqDate(e.target.value)} className={studioControl} />
              </StudioField>
              <StudioField label="Shift" htmlFor="qm-edit-pyq-shift">
                <select id="qm-edit-pyq-shift" value={editPyqShift} onChange={(e) => setEditPyqShift(e.target.value)} className={studioControl}>
                  <option value="">Not known</option>
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>Shift {n}</option>
                  ))}
                </select>
              </StudioField>
            </div>

            <StudioField label="Language" htmlFor="qm-edit-language">
              <select id="qm-edit-language" value={editLanguage} onChange={(e) => setEditLanguage(e.target.value)} className={studioControl}>
                <option value="english">English</option>
              </select>
            </StudioField>

            <StudioField label="Explanation" htmlFor="qm-edit-explanation">
              <textarea id="qm-edit-explanation" value={editExplanation} onChange={(e) => setEditExplanation(e.target.value)} rows={3} className={`${studioControl} py-2`} />
            </StudioField>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button type="button" onClick={() => setEditingQuestion(null)} className={studioQuietAction}>
                Cancel
              </button>
              <button type="submit" disabled={isPending} className={studioPrimaryAction}>
                {isPending ? "Saving…" : "Save changes"}
              </button>
            </div>
          </form>
        )}
      </StudioDrawer>
    </div>
  );
}

/** the side panel body: what the student sees, the answer, the explanation and the question's facts */
function QuestionPanelBody({ q }: { q: AdminQuestionHierarchyItem }) {
  const b = bankBucket(q);
  const facts: Array<[string, React.ReactNode]> = [
    ["Exam", q.categoryName],
    ["Path", [q.sectionName, q.topicName, q.subtopicName ?? "No subtopic"].join(" › ")],
    ["Status", <SquareTag key="s" tone={stageTone(q.stage, b === "archived")}>{b === "archived" ? "Archived" : b === "published" ? "Published" : STAGE_LABEL[q.stage ?? "DRAFT"] ?? "Draft"}</SquareTag>],
    ["Difficulty", <span key="d" className="capitalize">{q.difficulty}</span>],
    ["Language", q.language],
    ["Past paper", q.pyqTag ?? (q.isPyq || q.pyqYear ? `${q.pyqSource ?? ""} ${q.pyqYear ?? ""}`.trim() : "No (original)")],
    ["How it was added", ORIGIN_LABEL[q.origin ?? "LEGACY_UNKNOWN"] ?? "Older question"],
    ["Batch", q.batchId ? q.batchId.slice(0, 8) : "–"],
    ["Created", fmtDate(q.createdAt)],
    ["Updated", fmtDate(q.updatedAt)],
    ["Question ID", <span key="id" className="font-mono text-[12.5px]">{q.id}</span>],
  ];
  return (
    <div className="space-y-5" data-bank-panel="">
      <section aria-labelledby="qb-panel-student">
        <h3 id="qb-panel-student" className="mb-2 text-body-sm font-semibold text-cl-charcoal">Student view</h3>
        <div className="rounded-card border border-line p-3">
          <QuestionRenderer
            questionNumber={1}
            questionText={q.statement}
            questionImageUrl={q.imageUrl}
            optionsType={q.optionsType}
            options={q.options.map((o) => ({ key: o.key, text: o.text, imageUrl: o.imageUrl ?? undefined }))}
            selectedOption={null}
            correctOption={q.correctOptionKey ?? undefined}
            mode="review"
          />
        </div>
      </section>
      <section aria-labelledby="qb-panel-answer">
        <h3 id="qb-panel-answer" className="mb-1 text-body-sm font-semibold text-cl-charcoal">Answer</h3>
        <p className="text-[15px] font-semibold text-fg">{q.correctOptionKey ? `Option ${q.correctOptionKey}` : "No valid answer key — choose one in Edit"}</p>
      </section>
      <section aria-labelledby="qb-panel-expl">
        <h3 id="qb-panel-expl" className="mb-1 text-body-sm font-semibold text-cl-charcoal">Explanation</h3>
        <p className="whitespace-pre-wrap text-[14px] text-fg"><UnderlineText text={q.explanationMd} /></p>
      </section>
      <section aria-labelledby="qb-panel-facts">
        <h3 id="qb-panel-facts" className="mb-1 text-body-sm font-semibold text-cl-charcoal">Details</h3>
        <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1.5 text-[14px]">
          {facts.map(([k, v]) => (
            <React.Fragment key={k}>
              <dt className="text-fg-secondary">{k}</dt>
              <dd className="min-w-0 break-words text-fg">{v}</dd>
            </React.Fragment>
          ))}
        </dl>
      </section>
      <TimeSensitiveSwitch key={q.id} questionId={q.id} initial={q.timeSensitive} />
      <section aria-labelledby="qb-panel-mocks">
        <h3 id="qb-panel-mocks" className="mb-1 text-body-sm font-semibold text-cl-charcoal">In mock tests</h3>
        {q.mockTestAssociations.length === 0 ? (
          <p className="text-[14px] text-fg-secondary">Not used in a mock test yet.</p>
        ) : (
          <ul className="space-y-1 text-[14px]">
            {q.mockTestAssociations.map((m) => (
              <li key={`${m.mockTestId}-${m.questionOrder}`}>
                {m.mockTestTitle} <span className="text-fg-secondary">· question {m.questionOrder}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
