"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import {
  AdminCategoryItem,
  AdminSectionItem,
} from "@/services/admin.service";
import { looksLikeImageLink } from "@/lib/images/question-image";
import { StudioField, StudioPageHeader, StudioPanel, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { QuestionRenderer } from "@/components/ui/domain/question-renderer";
import { chipClass, SquareTag } from "@/components/admin/questions/question-ui";
import { plainMessage } from "@/components/admin/questions/plain-message";
import { ExamPicker } from "@/components/admin/exam-picker/exam-picker";
import type { PickerExam } from "@/lib/admin/exam-picker-core";
import {
  uploadBulkImportImageAction,
  importBulkQuestionsAction,
  BulkImportQuestionRecord,
} from "@/app/(site)/admin/actions";
import { bulkImportBatchIdsAction, bulkRecentImportsAction, bulkSubjectVocabAction } from "@/app/(site)/admin/questions/add/bulk/actions";
import { parseCSV } from "@/lib/admin/csv-parser";
import { prepareContentImage } from "@/lib/images/content-image-prepare";
import {
  answerSpread,
  checksForSlice,
  closestTopics,
  countChecks,
  explanationCheck,
  importLabel,
  markRepeats,
  matchTopic,
  reviewBatchHref,
  topicWrittenAs,
  withTopic,
  type RecentImport,
  type RowCheck,
  type TopicRef,
} from "@/lib/admin/bulk-check";
import { hasLeftoverMarker, sectionCode } from "@/lib/admin/image-markers";
import { BulkImageSlots, CodeText, RowPictures, useImageSlots } from "@/components/admin/questions/bulk-image-slots";
import { buildModels, suggestFor, type SubtopicVocab } from "@/lib/questions/subtopic-suggest";
import { ArrowLeft, ArrowRight, X, RotateCcw, Check } from "lucide-react";

interface Props {
  categories: AdminCategoryItem[];
  sections: AdminSectionItem[];
  /** BULK-IMPORTER-2: the shared exam picker's list (the same exams as `categories`) */
  pickerExams?: PickerExam[];
  /** BULK-IMPORTER-2: recent imports, read on the server (read-only) */
  initialRecent?: RecentImport[] | null;
  /** fixture only (screenshots): start on a step / with a pasted + checked CSV / after an import — never set by the page */
  preload?: BulkPreload;
  /** CF-IMAGES-HEALTH screenshot fixture only: replaces the image upload action. Default (every real page): the real
   *  uploadBulkImportImageAction */
  uploadImage?: typeof uploadBulkImportImageAction;
}

/** BULK-IMPORTER-2 fixture seam: made-up state for the owner's screenshots (no server call happens with it) */
export interface BulkPreload {
  tab?: "prompt" | "images" | "csv";
  examSlug?: string;
  sectionId?: string;
  csv?: string;
  checks?: RowCheck[];
  vocab?: Record<string, { topics: TopicRef[]; subtopics: SubtopicVocab[] }>;
  imported?: { count: number; batchIds: string[] };
  /** IMAGE-SLOTS: pictures already in their slots (marker name → link) */
  pictures?: Record<string, string>;
}

const REQUIRED_COLS = [
  "question_text",
  "options",
  "correct_answer",
  "difficulty",
  "topic",
  "category_id",
  "pattern_section_id",
];

const ALL_COLS = [
  "question_text",
  "options",
  "options_type",
  "correct_answer",
  "difficulty",
  "topic",
  "explanation",
  "category_id",
  "pattern_section_id",
  "section_name",
  "question_image",
  "pyq_year",
  "pyq_source",
  "is_active",
  "language",
];

/** BULK-IMPORTER-2: the 20-row slices the import sends — the check (dry-run) sends the SAME slices, so it sees the same */
const SLICE = 20;
type CheckFilter = "all" | "problems" | "duplicates";
const STATUS_TAG: Record<RowCheck["status"], { tone: "green" | "amber" | "red"; label: string }> = {
  ready: { tone: "green", label: "Ready" },
  inBank: { tone: "amber", label: "Already in bank · will be skipped" },
  repeat: { tone: "amber", label: "Repeated in this CSV · will be skipped" },
  problem: { tone: "red", label: "To fix · will be skipped" },
};
/** the row key a confirmed subtopic belongs to (a re-check keeps it while the question and topic are unchanged) */
const rowKey = (r: Record<string, string>) => `${(r.question_text ?? "").trim()}\u0001${(r.topic ?? "").trim().toLowerCase()}`;
/** a server reason without its gate code, in plain words */
const reasonText = (m: string) => plainMessage(m.replace(/^\[GATE_\d_[A-Z_]+\] /, ""));

// Full Exam Benchmark calibration dictionary matching legacy bulkImport.html
const EXAM_BENCHMARKS: Record<string, { profile: string; easy: string; medium: string; hard: string }> = {
  // SSC
  "ssc gd": {
    profile: "10th pass candidates, basic academic level, rural/semi-urban background",
    easy: "Direct recall or single-step problems. Standard 10th level. Most SSC GD aspirants solve in under 30 seconds.",
    medium: "Requires 2-3 steps or moderate reasoning. Needs some preparation. Aspirant takes about 1 minute.",
    hard: "Multi-step logic, tricky wording, or concepts uncommon at this level. Even well-prepared aspirants may struggle.",
  },
  "ssc cgl": {
    profile: "Graduate level candidates, moderate to high aptitude, competitive exam",
    easy: "Direct formula application or basic concept recall. Any prepared CGL aspirant solves in under 45 seconds.",
    medium: "Solid conceptual understanding needed. 2-3 step solving. Average aspirant takes 1-1.5 minutes.",
    hard: "Complex multi-step, advanced concepts, or time-consuming. Only well-prepared aspirants solve confidently.",
  },
  "ssc chsl": {
    profile: "12th pass candidates, moderate level, LDC/DEO/PA posts",
    easy: "Basic recall or single-step at 12th level. Standard knowledge sufficient.",
    medium: "Needs preparation beyond 12th. Moderate reasoning or 2-step calculation.",
    hard: "Advanced for 12th level. Requires deep preparation and careful analysis.",
  },
  "ssc cpo": {
    profile: "Graduate candidates for SI/ASI posts, physical + written exam",
    easy: "Direct GK recall or basic reasoning. Standard graduate level.",
    medium: "Moderate aptitude and awareness needed. 2-step problems.",
    hard: "Tricky reasoning or advanced GK. Requires dedicated preparation.",
  },
  "ssc mts": {
    profile: "10th pass candidates, entry level, basic academic standard",
    easy: "Very basic recall or arithmetic. 8th-10th level knowledge sufficient.",
    medium: "Simple reasoning or 2-step arithmetic at 10th level.",
    hard: "Moderate difficulty for MTS level — equivalent to easy for CGL.",
  },
  "ssc je": {
    profile: "Diploma/Graduate engineers, technical knowledge required",
    easy: "Direct formula or basic concept from diploma syllabus. Straightforward.",
    medium: "Application of engineering concepts. Standard diploma-level problem.",
    hard: "Multi-concept application or advanced engineering problem.",
  },
  "ssc steno": {
    profile: "12th pass candidates, focus on English and reasoning",
    easy: "Basic English grammar or direct reasoning. 12th level.",
    medium: "Moderate English comprehension or 2-step reasoning.",
    hard: "Advanced vocabulary, complex comprehension, or tricky reasoning.",
  },

  // RAILWAY
  "rrb ntpc": {
    profile: "12th/Graduate candidates for clerical and commercial posts",
    easy: "Direct recall or basic calculation at 12th level. Common GK questions.",
    medium: "Moderate reasoning or standard formula-based problems. Needs preparation.",
    hard: "Tricky multi-step or advanced for NTPC level. Requires strong preparation.",
  },
  ntpc: {
    profile: "12th/Graduate candidates for Railway NTPC posts",
    easy: "Direct recall or single-step problems within 12th level syllabus.",
    medium: "Moderate difficulty needing 2-3 step reasoning or calculation.",
    hard: "Complex for NTPC level. Needs strong preparation.",
  },
  "rrb group d": {
    profile: "10th pass candidates for Group D posts, basic level",
    easy: "Very basic arithmetic, science, GK at 10th level. Direct recall.",
    medium: "Moderate 10th level reasoning or 2-step arithmetic.",
    hard: "Challenging for Group D level — equivalent to medium for NTPC.",
  },
  "rrb alp": {
    profile: "10th pass + ITI candidates for Assistant Loco Pilot, technical focus",
    easy: "Basic trade knowledge or direct recall. ITI level technical questions.",
    medium: "Application of technical trade concepts. 2-step problems.",
    hard: "Advanced technical or multi-concept application for ALP level.",
  },
  "rrb je": {
    profile: "Diploma engineers for Junior Engineer posts in Railways",
    easy: "Direct formula or basic engineering concept from diploma syllabus.",
    medium: "Standard diploma-level engineering application problem.",
    hard: "Multi-concept or advanced engineering for JE level.",
  },
  "rrb paramedical": {
    profile: "Paramedical diploma/degree candidates for health posts in Railways",
    easy: "Direct medical/health knowledge recall. Standard paramedical level.",
    medium: "Applied medical knowledge. 2-step clinical reasoning.",
    hard: "Advanced paramedical concepts or tricky clinical scenarios.",
  },
  "rrb ministerial": {
    profile: "Graduate candidates for ministerial and isolated posts",
    easy: "Basic GK, reasoning, English at graduate level.",
    medium: "Moderate aptitude and awareness. Standard graduate level.",
    hard: "Competitive level — tricky reasoning or advanced questions.",
  },
  railway: {
    profile: "Railway exam candidates (10th/12th/Graduate depending on post)",
    easy: "Direct knowledge or basic calculation. General awareness easy for anyone following news.",
    medium: "Requires preparation. Moderate reasoning or standard formula problems.",
    hard: "Tricky or multi-step. Requires dedicated preparation.",
  },

  // BANKING
  "ibps po": {
    profile: "Graduate candidates for Probationary Officer, high competition",
    easy: "Standard banking prelims level. Well-prepared aspirant solves in under 45 seconds.",
    medium: "Mains level difficulty. Solid quantitative/verbal skills needed. 1-2 minutes.",
    hard: "High-level DI, complex reasoning, or advanced English. Only top aspirants solve.",
  },
  "ibps clerk": {
    profile: "Graduate candidates for Clerical Cadre, moderate competition",
    easy: "Basic banking prelims level. Direct formula or recall.",
    medium: "Moderate aptitude needed. Standard clerical level problem.",
    hard: "Challenging for clerk level. Multi-step or tricky.",
  },
  "ibps so": {
    profile: "Graduate/Specialist candidates for Specialist Officer posts",
    easy: "Direct specialist knowledge or basic aptitude. Standard SO level.",
    medium: "Applied specialist knowledge. Moderate aptitude problems.",
    hard: "Advanced specialist or high-level aptitude. Only strong aspirants solve.",
  },
  "ibps rrb": {
    profile: "Graduate candidates for Regional Rural Banks, moderate level",
    easy: "Basic banking aptitude or GK. Direct recall.",
    medium: "Moderate reasoning or arithmetic. Standard RRB level.",
    hard: "Competitive level for RRB. Multi-step problems.",
  },
  ibps: {
    profile: "Graduate candidates for banking exams, high aptitude required",
    easy: "Standard banking prelims formula questions. Prepared aspirant solves in under 45 seconds.",
    medium: "Requires solid quantitative/verbal skills. 1-2 minutes for a prepared aspirant.",
    hard: "High-level DI, complex reasoning, or advanced English. Only top aspirants solve.",
  },
  "sbi po": {
    profile: "Graduate candidates for SBI PO, highly competitive exam",
    easy: "Standard SBI prelims level. Direct application of concepts.",
    medium: "Mains level. Strong conceptual clarity needed.",
    hard: "Challenging even for top SBI aspirants. Multi-step or very tricky.",
  },
  "sbi clerk": {
    profile: "Graduate candidates for SBI Junior Associates, moderate level",
    easy: "Basic SBI prelims level. Direct recall or formula.",
    medium: "Moderate reasoning or arithmetic. Standard clerk level.",
    hard: "Competitive for clerk level. Tricky or multi-step.",
  },
  sbi: {
    profile: "Graduate candidates for SBI exams, competitive and high level",
    easy: "Direct application questions. Standard SBI prelims level.",
    medium: "Mains level difficulty. Needs strong conceptual clarity.",
    hard: "Challenging even for top SBI aspirants. Multi-step or tricky.",
  },
  "rbi grade b": {
    profile: "Graduate/Post-graduate candidates for RBI Grade B, very high level",
    easy: "Standard banking/economy concept. Any RBI aspirant knows this.",
    medium: "Requires deep economic/financial knowledge or complex aptitude.",
    hard: "Advanced economics, finance, or very complex reasoning. Elite level.",
  },
  "rbi assistant": {
    profile: "Graduate candidates for RBI Assistant, moderate-high level",
    easy: "Basic banking awareness or aptitude. Prelims level.",
    medium: "Moderate reasoning or economy awareness. Mains level.",
    hard: "Advanced for RBI Assistant level. Requires strong preparation.",
  },
  rbi: {
    profile: "Graduate candidates for RBI exams",
    easy: "Basic banking/economy concept recall. Prelims level.",
    medium: "Moderate financial/aptitude knowledge needed.",
    hard: "Advanced economics or complex reasoning. Competitive level.",
  },
  niacl: {
    profile: "Graduate candidates for insurance sector exams",
    easy: "Basic insurance awareness or aptitude. Direct recall.",
    medium: "Moderate aptitude or insurance knowledge.",
    hard: "Advanced for insurance exam level.",
  },
  lic: {
    profile: "Graduate candidates for LIC AAO/ADO, insurance focus",
    easy: "Basic insurance/financial awareness. Direct recall.",
    medium: "Moderate aptitude and insurance awareness.",
    hard: "Complex reasoning or advanced insurance concepts.",
  },

  // DEFENCE
  nda: {
    profile: "12th pass candidates (PCM) for National Defence Academy, high level",
    easy: "Direct 11th-12th PCM concept or basic GK. Any prepared NDA aspirant knows this.",
    medium: "Requires solid 11th-12th Maths/Science understanding. 2-3 step problems.",
    hard: "Advanced PCM application or tricky reasoning. Only well-prepared aspirants solve.",
  },
  cds: {
    profile: "Graduate candidates for Combined Defence Services, moderate-high level",
    easy: "Basic GK, English, or arithmetic at graduate level. Direct recall.",
    medium: "Moderate reasoning, English comprehension, or 2-step arithmetic.",
    hard: "Advanced English, complex reasoning, or tricky maths. Competitive level.",
  },
  afcat: {
    profile: "Graduate candidates for Air Force Common Admission Test, high level",
    easy: "Direct GK or basic reasoning/verbal. Standard graduate level.",
    medium: "Moderate verbal ability, reasoning, or numerical. 2-step problems.",
    hard: "Advanced for AFCAT level. Complex reasoning or tough GK.",
  },
  agniveer: {
    profile: "10th/12th pass candidates for Agnipath scheme (Army/Navy/Air Force)",
    easy: "Basic 10th-12th level recall. Simple arithmetic or GK.",
    medium: "Moderate 12th level. Needs some preparation.",
    hard: "Challenging for Agniveer level. Multi-step or tricky.",
  },
  capf: {
    profile: "Graduate candidates for Central Armed Police Forces (BSF/CRPF/CISF etc.)",
    easy: "Basic GK, reasoning, or arithmetic at graduate level.",
    medium: "Moderate current affairs, reasoning, or aptitude.",
    hard: "Advanced GK depth or complex reasoning. Competitive level.",
  },
  defence: {
    profile: "Candidates for defence exams (10th/12th/Graduate depending on post)",
    easy: "Basic science, maths, or GK at the relevant level. Direct recall.",
    medium: "Needs preparation. Moderate reasoning or standard concepts.",
    hard: "Advanced for this defence exam level. Multi-step or requires strong preparation.",
  },
};

interface UploadedImageItem {
  id: string;
  filename: string;
  url: string;
  status: "uploading" | "success" | "failed";
  /** CF-IMAGES-HEALTH Part 1: why it failed (the server's or the preparation's own words), or a note on success */
  message?: string;
}

export function AdminBulkImportStudio({ categories, sections, pickerExams = [], initialRecent = null, preload, uploadImage = uploadBulkImportImageAction }: Props) {
  const [activeTab, setActiveTab] = useState<"prompt" | "images" | "csv">(preload?.tab ?? "prompt");

  // ----------------------------------------------------
  // STEP 1: PROMPT GENERATOR STATE
  // ----------------------------------------------------
  const [selectedCategory, setSelectedCategory] = useState<string>(preload?.examSlug ?? "");
  const [selectedSection, setSelectedSection] = useState<string>(preload?.sectionId ?? "");
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard" | "mixed">("medium");
  const [typeText, setTypeText] = useState(true);
  const [typeFigText, setTypeFigText] = useState(false);
  const [typeFigOpts, setTypeFigOpts] = useState(false);
  const [typeImgOpts, setTypeImgOpts] = useState(false);
  const [isPyq, setIsPyq] = useState(false);
  const [pyqSource, setPyqSource] = useState("");
  const [pyqYear, setPyqYear] = useState("");
  // English only (decision #35): AI batches are always generated in English.
  const language = "english";

  const [generatedPrompt, setGeneratedPrompt] = useState<string>("");
  const [hasCopiedPrompt, setHasCopiedPrompt] = useState(false);

  // Auto-resolve Section ID and Category ID
  const activeCategoryObj = useMemo(
    () => categories.find((c) => c.slug === selectedCategory || c.id === selectedCategory),
    [categories, selectedCategory]
  );

  // BULK-IMPORTER-2 (owner #7): the Section list holds only the chosen exam's sections (its value is the section id)
  const examSections = useMemo(
    () => (activeCategoryObj ? sections.filter((s) => s.categoryId === activeCategoryObj.id) : []),
    [sections, activeCategoryObj]
  );

  const activeSectionObj = useMemo(
    () => examSections.find((s) => s.id === selectedSection) ?? sections.find((s) => s.slug === selectedSection || s.id === selectedSection || s.name === selectedSection),
    [examSections, sections, selectedSection]
  );

  const categoryUuid = activeCategoryObj?.id || "";
  const sectionUuid = activeSectionObj?.id || "";

  // ----------------------------------------------------
  // STEP 2: IMAGE UPLOADER STATE
  // ----------------------------------------------------
  const [uploadQueue, setUploadQueue] = useState<UploadedImageItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [isDragOver, setIsDragOver] = useState(false);

  // ----------------------------------------------------
  // STEP 3: CSV VALIDATOR & IMPORT STATE
  // ----------------------------------------------------
  // IMAGE-SLOTS: csvSource = the CSV as pasted (with its image markers); csvText = the same CSV with every filled marker
  // replaced by its picture's link. Only csvText is checked and imported.
  const [csvSource, setCsvSource] = useState(preload?.csv ?? "");
  const slots = useImageSlots({ csv: csvSource, setCsv: setCsvSource, uploadImage, save: !preload, initialFills: preload?.pictures });
  const csvText = slots.csvText;
  /** the CSV text the shown check belongs to: a changed CSV or picture makes the check old */
  const [checkedText, setCheckedText] = useState<string | null>(null);
  const [parsedRows, setParsedRows] = useState<Record<string, string>[]>([]);
  const [validationMessages, setValidationMessages] = useState<
    Array<{ type: "ok" | "error" | "warn"; text: string }>
  >([]);
  const [validationErrorsCount, setValidationErrorsCount] = useState<number | null>(null);
  const [validationWarningsCount, setValidationWarningsCount] = useState(0);

  // Import Progress
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0, pct: 0 });
  const [importLogs, setImportLogs] = useState<Array<{ type: "ok" | "err"; message: string }>>([]);

  // Exam View Preview Modal
  const [isExamPreviewOpen, setIsExamPreviewOpen] = useState(false);
  const [examPreviewIndex, setExamPreviewIndex] = useState(0);

  // Keyboard navigation for exam preview
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!isExamPreviewOpen) return;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        setExamPreviewIndex((prev) => Math.min(parsedRows.length - 1, prev + 1));
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        setExamPreviewIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === "Escape") {
        setIsExamPreviewOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isExamPreviewOpen, parsedRows.length]);

  // ----------------------------------------------------
  // PROMPT GENERATION LOGIC (MATCHING LEGACY FILE EXACTLY)
  // ----------------------------------------------------
  /** IMAGE-SLOTS: the first letter of the batch's image markers (Reasoning R, Maths M …) */
  const imgCode = sectionCode(activeSectionObj?.name || "General");

  function handleGeneratePrompt() {
    const exam = activeCategoryObj?.title || "the exam";
    const sectionName = activeSectionObj?.name || "General";
    const catId = categoryUuid || "REPLACE_WITH_CATEGORY_ID";
    const secId = sectionUuid || "REPLACE_WITH_SECTION_ID";

    const types: string[] = [];
    if (typeText) types.push("plain text question with text options (options_type = text)");
    if (typeFigText)
      types.push("text question + figure image (question_image = image marker) + text options (options_type = text)");
    if (typeFigOpts)
      types.push("figure image question (question_image = image marker) + text options (options_type = text)");
    if (typeImgOpts)
      types.push(
        "figure image question + image options — each option value is an image marker (options_type = image)"
      );

    // Match exam benchmark
    const examLower = exam.toLowerCase();
    let benchmark = null;
    const sortedKeys = Object.keys(EXAM_BENCHMARKS).sort((a, b) => b.length - a.length);
    for (const key of sortedKeys) {
      if (examLower.includes(key)) {
        benchmark = EXAM_BENCHMARKS[key];
        break;
      }
    }
    if (!benchmark) {
      benchmark = {
        profile: "Indian government exam aspirants",
        easy: "Direct recall or single-step problems. Most aspirants can solve quickly.",
        medium: "Requires preparation and 2-3 step reasoning or calculation.",
        hard: "Complex or multi-step. Only well-prepared aspirants solve comfortably.",
      };
    }

    const diffNote =
      difficulty === "mixed"
        ? `Decide difficulty per question based on the candidate level for ${exam}:
   - Candidate profile: ${benchmark.profile}
   - easy   = ${benchmark.easy}
   - medium = ${benchmark.medium}
   - hard   = ${benchmark.hard}
   Judge RELATIVE to this exam's aspirants — not as an absolute difficulty.`
        : `Set difficulty = "${difficulty}" for ALL rows.`;

    const pyqNote = isPyq
      ? `These ARE Previous Year Questions. Set pyq_source = "${pyqSource || "SOURCE_EXAM"}" and pyq_year = ${pyqYear || "YEAR"} for every row.`
      : "These are NOT previous year questions. Leave pyq_year and pyq_source blank.";

    const imgNote =
      typeFigText || typeFigOpts || typeImgOpts
        ? `\nIMAGE HANDLING — READ CAREFULLY:
- Where a question or an option has a picture, write an image marker in its place. I add the pictures later. NEVER write a link.
- The number in a marker is the question's number in the paper I give you. If there are no numbers, count 1, 2, 3. NEVER use the same marker twice.
- For image options, the options cell must contain a JSON object where each value is that option's image marker.
- For mixed options (text + image): options = {"A":{"text":"...","image":"[IMAGE ${imgCode}-Q1-A]"},...} and options_type = mixed.
- Leave question_image blank if the question has no figure.

CRITICAL — CSV escaping for image options:
The options column must be wrapped in double quotes, and every double quote INSIDE must be escaped by doubling it.

CORRECT example for image options:
"{""A"":""[IMAGE ${imgCode}-Q1-A]"",""B"":""[IMAGE ${imgCode}-Q1-B]"",""C"":""[IMAGE ${imgCode}-Q1-C]"",""D"":""[IMAGE ${imgCode}-Q1-D]""}"

WRONG — do NOT do this (unescaped quotes will break the CSV):
{"A":"[IMAGE ${imgCode}-Q1-A]","B":"[IMAGE ${imgCode}-Q1-B]"}`
        : "";

    const promptStr = `You are a question bank formatter for an Indian government exam prep platform.

Convert the questions I give you into a CSV with EXACTLY these 15 columns in this order:
question_text, options, options_type, correct_answer, difficulty, topic, explanation, category_id, pattern_section_id, section_name, question_image, pyq_year, pyq_source, is_active, language

STRICT RULES:
1. question_text   — Full question text. Escape internal double quotes by doubling them ("").
                     For underlined text use [[u]]text[[/u]] markers — do NOT use HTML tags like <u>.
                     Use actual newlines (line breaks) inside question_text for multi-line questions — do not put everything on one line.
2. options         — JSON object wrapped in double quotes. Every " inside MUST be escaped as "".
                     Text example:  "{""A"":""Paris"",""B"":""London"",""C"":""Rome"",""D"":""Berlin""}"
                     Image example: "{""A"":""[IMAGE ${imgCode}-Q1-A]"",""B"":""[IMAGE ${imgCode}-Q1-B]"",""C"":""[IMAGE ${imgCode}-Q1-C]"",""D"":""[IMAGE ${imgCode}-Q1-D]""}"
                     NEVER output raw JSON without the outer quotes and inner "" escaping.
                     An option that is a picture = its marker only, NEVER a link. All four are pictures: options_type = image. Only some are: options_type = mixed.
                     For underlined text inside any option value, use [[u]]text[[/u]] markers — do NOT use HTML tags like <u>.
3. options_type    — "text" | "image" | "mixed"
4. correct_answer  — Single uppercase letter: A, B, C, or D only. NOTHING else in this column.
5. difficulty      — ${diffNote}
6. topic           — Detect the topic/concept this question tests. Use short standard names.
                     Examples by section:
                     Reasoning      → "Blood Relations" | "Coding-Decoding" | "Syllogism" | "Venn Diagram" | "Number Series" | "Direction Sense" | "Analogy" | "Classification" | "Missing Number" | "Mirror Image" | "Paper Folding" | "Statement & Conclusion"
                     General Awareness → "History" | "Geography" | "Polity" | "Economy" | "Science & Technology" | "Current Affairs" | "Sports" | "Awards & Honours" | "Books & Authors" | "Defence"
                     Quantitative Aptitude → "Number System" | "Simplification" | "Percentage" | "Ratio & Proportion" | "Time & Work" | "Speed Distance Time" | "Profit & Loss" | "Average" | "Algebra" | "Geometry" | "Trigonometry" | "Data Interpretation"
                     Grammar/English → "Error Spotting" | "Fill in the Blanks" | "Synonyms" | "Antonyms" | "One Word Substitution" | "Idioms & Phrases" | "Comprehension" | "Sentence Rearrangement" | "Spelling" | "Active Passive"
                     If you are unsure, use the closest matching topic from the list above.
                     NEVER leave topic blank.
7. explanation     — Short explanation for why the answer is correct. Blank if unknown.
8. category_id     — Always use exactly: ${catId}
9. pattern_section_id — Always use exactly: ${secId}
10. section_name   — Always use exactly: ${sectionName}
11. question_image — Image marker [IMAGE ${imgCode}-Q<question number>] if question has a figure (example: [IMAGE ${imgCode}-Q4]), NEVER a link. Else leave blank "".
12. pyq_year       — ${isPyq ? (pyqYear || "year of the exam (number only)") : "leave blank"}.
13. pyq_source     — ${isPyq ? `"${pyqSource || "source exam name"}"` : "leave blank"}.
14. is_active      — Always: true
15. language       — Always: "${language}"
${imgNote}
EXAM CONTEXT:
- Exam: ${exam}
- Section: ${sectionName}
- ${pyqNote}

QUESTION TYPES IN THIS BATCH:
${types.length ? types.map((t, i) => `${i + 1}. ${t}`).join("\n") : "1. plain text question with text options"}

LANGUAGE:
- Questions are in English.
- Set language column = "english" for every row.

OUTPUT RULES:
- Output ONLY the raw CSV. No explanation, no markdown, no code fences.
- First line must be the header row.
- Every question = one row.
- Wrap ALL text fields in double quotes.
- Do not skip any column — use empty "" for blank fields.
- Double-check: the correct_answer column must contain ONLY a single letter (A, B, C or D).
- Double-check: every picture is an image marker like [IMAGE ${imgCode}-Q4], alone in its cell or option — NEVER a link, and never the same marker twice.
- Double-check: topic must NEVER be blank — every row must have a topic.

Paste your questions below this line:`;

    setGeneratedPrompt(promptStr);
  }

  function handleCopyPrompt() {
    if (!generatedPrompt) return;
    navigator.clipboard.writeText(generatedPrompt);
    setHasCopiedPrompt(true);
    setTimeout(() => setHasCopiedPrompt(false), 2000);
  }

  // ----------------------------------------------------
  // IMAGE UPLOAD HANDLER
  // ----------------------------------------------------
  async function handleFilesUpload(files: FileList | File[]) {
    const fileArray = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (fileArray.length === 0) return;

    setIsUploading(true);
    let done = 0;

    for (const file of fileArray) {
      const tempId = "img_" + Date.now() + "_" + Math.random().toString(36).slice(2);
      const tempItem: UploadedImageItem = {
        id: tempId,
        filename: file.name,
        url: "",
        status: "uploading",
      };
      setUploadQueue((prev) => [tempItem, ...prev]);

      // CF-IMAGES-HEALTH Part 1: shrink big files in the browser first (the server takes ≤ 1 MB); the server chooses the
      // stored path (no folder from here) and its message is shown, never a bare "try again"
      const settle = (patch: Partial<UploadedImageItem>) => setUploadQueue((prev) => prev.map((item) => (item.id === tempId ? { ...item, ...patch } : item)));
      try {
        const prepared = await prepareContentImage(file);
        if (!prepared.ok) {
          settle({ status: "failed", message: prepared.message });
        } else {
          const formData = new FormData();
          formData.append("file", prepared.file);
          const res = await uploadImage(formData);
          if (res.success && res.url) settle({ url: res.url, status: "success", message: res.note ?? prepared.note });
          else settle({ status: "failed", message: res.message ?? res.error });
        }
      } catch {
        settle({ status: "failed", message: "the upload could not be completed. Nothing was saved; try again." });
      }

      done++;
      setUploadPct(Math.round((done / fileArray.length) * 100));
    }

    setIsUploading(false);
  }

  // ----------------------------------------------------
  // CSV VALIDATION LOGIC
  // ----------------------------------------------------
  function handleValidateCsv() {
    if (!csvText.trim()) {
      alert("Please paste a CSV first.");
      return;
    }

    const { data: rows, fields } = parseCSV(csvText);
    const msgs: Array<{ type: "ok" | "error" | "warn"; text: string }> = [];
    let errors = 0;
    let warnings = 0;

    // Check missing required columns
    const missing = REQUIRED_COLS.filter((c) => !fields.includes(c));
    if (missing.length) {
      msgs.push({ type: "error", text: `Missing required columns: ${missing.join(", ")}` });
      errors++;
    } else {
      msgs.push({ type: "ok", text: `All required columns found (${fields.length} total columns)` });
    }

    // Check unknown columns
    const extra = fields.filter((c) => !ALL_COLS.includes(c));
    if (extra.length) {
      msgs.push({ type: "warn", text: `Unknown columns (will be ignored): ${extra.join(", ")}` });
      warnings++;
    }

    // Row-level validations
    let rowErr = 0;
    rows.forEach((row, i) => {
      const n = i + 2;
      if (!row.question_text?.trim()) {
        msgs.push({ type: "error", text: `Row ${n}: question_text is empty` });
        rowErr++;
        errors++;
      }
      if (row.options) {
        try {
          const o = JSON.parse(row.options);
          if (!["A", "B", "C", "D"].every((k) => k in o)) {
            msgs.push({ type: "error", text: `Row ${n}: options missing A/B/C/D keys` });
            rowErr++;
            errors++;
          }
        } catch {
          msgs.push({
            type: "error",
            text: `Row ${n}: options is not valid JSON — check double-quote escaping`,
          });
          rowErr++;
          errors++;
        }
      }
      if (!["A", "B", "C", "D"].includes(row.correct_answer?.trim()?.toUpperCase())) {
        msgs.push({
          type: "error",
          text: `Row ${n}: correct_answer "${row.correct_answer}" must be A, B, C, or D`,
        });
        rowErr++;
        errors++;
      }
      if (
        row.difficulty &&
        !["easy", "medium", "hard"].includes(row.difficulty.trim().toLowerCase())
      ) {
        msgs.push({
          type: "error",
          text: `Row ${n}: difficulty "${row.difficulty}" must be easy, medium, or hard`,
        });
        rowErr++;
        errors++;
      }
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (row.category_id && !uuidRegex.test(row.category_id.trim())) {
        msgs.push({ type: "warn", text: `Row ${n}: category_id doesn't look like a standard UUID` });
        warnings++;
      }
      if (row.pattern_section_id && !uuidRegex.test(row.pattern_section_id.trim())) {
        msgs.push({
          type: "warn",
          text: `Row ${n}: pattern_section_id doesn't look like a standard UUID`,
        });
        warnings++;
      }
    });

    if (rowErr === 0 && errors === 0) {
      msgs.push({ type: "ok", text: `All ${rows.length} rows passed structural validation` });
    }

    setParsedRows(rows);
    setValidationMessages(msgs);
    setValidationErrorsCount(errors);
    setValidationWarningsCount(warnings);
  }

  function handleLoadSample() {
    const catId = categoryUuid || "00000000-0000-0000-0000-000000000001";
    const secId = sectionUuid || "00000000-0000-0000-0000-000000000002";
    setCsvSource(
      `question_text,options,options_type,correct_answer,difficulty,topic,explanation,category_id,pattern_section_id,section_name,question_image,pyq_year,pyq_source,is_active,language
"What is the capital of India?","{""A"":""Mumbai"",""B"":""New Delhi"",""C"":""Chennai"",""D"":""Kolkata""}",text,B,easy,"Indian Geography","New Delhi became the capital of India in 1911 during British rule.","${catId}","${secId}","General Awareness","",,"","",true,english
"Who composed the Indian national song 'Vande Mataram'?","{""A"":""Bankim Chandra Chattopadhyay"",""B"":""Rabindranath Tagore"",""C"":""Sarojini Naidu"",""D"":""Sri Aurobindo""}",text,A,easy,"Indian History","Vande Mataram was written by Bankim Chandra Chattopadhyay in his 1882 novel Anandamath.","${catId}","${secId}","General Awareness","",2022,"SSC CGL",true,english`
    );
  }

  function handleResetCsv() {
    setCsvSource("");
    setParsedRows([]);
    setValidationMessages([]);
    setValidationErrorsCount(null);
    setValidationWarningsCount(0);
    setImportLogs([]);
  }

  // ----------------------------------------------------
  // DATABASE IMPORT EXECUTION
  // ----------------------------------------------------
  async function handleImportToDatabase() {
    if (parsedRows.length === 0 || validationErrorsCount !== 0) return;

    setIsImporting(true);
    setImportProgress({ done: 0, total: parsedRows.length, pct: 0 });
    setImportLogs([]);

    const BATCH_SIZE = 20;
    let totalSuccess = 0;
    let totalFailed = 0;

    for (let i = 0; i < parsedRows.length; i += BATCH_SIZE) {
      const slice = parsedRows.slice(i, i + BATCH_SIZE);
      const batchRecords: BulkImportQuestionRecord[] = slice.map((r) => ({
        question_text: r.question_text,
        options: r.options,
        options_type: r.options_type,
        correct_answer: r.correct_answer,
        difficulty: r.difficulty,
        topic: r.topic,
        explanation: r.explanation,
        category_id: r.category_id,
        pattern_section_id: r.pattern_section_id,
        section_name: r.section_name,
        question_image: r.question_image,
        pyq_year: r.pyq_year,
        pyq_source: r.pyq_source,
        is_active: r.is_active,
        language: r.language,
        ...(r.confirmed_subtopic_id ? { subtopic: r.confirmed_subtopic_id } : {}),
      }));

      const from = i + 1;
      const to = Math.min(i + BATCH_SIZE, parsedRows.length);

      try {
        const res = await importBulkQuestionsAction(batchRecords);
        // QF-1: rows land as DRAFT versions (never published); rejected rows report gate errors.
        totalSuccess += res.inserted;
        totalFailed += res.failed;
        if (res.inserted > 0) {
          setImportLogs((prev) => [
            ...prev,
            { type: "ok", message: `Rows ${from}–${to}: ${res.inserted} questions saved as DRAFT for review ✓` },
          ]);
        }
        if (res.failed > 0) {
          setImportLogs((prev) => [
            ...prev,
            { type: "err", message: `Rows ${from}–${to}: ${res.failed} rejected — ${res.errors.join("; ")}` },
          ]);
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } catch (err: any) {
        totalFailed += slice.length;
        setImportLogs((prev) => [
          ...prev,
          { type: "err", message: `Rows ${from}–${to}: Exception — ${err?.message || "Unknown error"}` },
        ]);
      }

      const doneCount = Math.min(i + BATCH_SIZE, parsedRows.length);
      setImportProgress({
        done: doneCount,
        total: parsedRows.length,
        pct: Math.round((doneCount / parsedRows.length) * 100),
      });
    }

    setIsImporting(false);
    setImportLogs((prev) => [
      ...prev,
      {
        type: totalFailed === 0 ? "ok" : "err",
        message: `Import Finished: ${totalSuccess} saved as DRAFT (review & publish in Question Factory), ${totalFailed} rejected.`,
      },
    ]);
  }

  // ----------------------------------------------------
  // EXAM VIEW PREVIEW HELPER
  // ----------------------------------------------------
  const currentPreviewQuestion = parsedRows[examPreviewIndex] || null;
  const previewOptions = useMemo(() => {
    if (!currentPreviewQuestion?.options) return { A: "", B: "", C: "", D: "" };
    try {
      return JSON.parse(currentPreviewQuestion.options);
    } catch {
      return { A: "", B: "", C: "", D: "" };
    }
  }, [currentPreviewQuestion]);

  // ----------------------------------------------------
  // ADMIN-UX-11 (UI only): the prompt sits beside the choices and is rebuilt by the SAME function whenever a choice
  // changes (the prompt text is unchanged); Ctrl V pastes an image into a name box, then the EXISTING upload path runs.
  // ----------------------------------------------------
  useEffect(() => {
    handleGeneratePrompt();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCategory, selectedSection, difficulty, typeText, typeFigText, typeFigOpts, typeImgOpts, isPyq, pyqSource, pyqYear]);

  const [pasted, setPasted] = useState<Array<{ id: string; file: File; preview: string; name: string }>>([]);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [imageNotice, setImageNotice] = useState<string | null>(null);

  const slotsRef = useRef(slots);
  useEffect(() => {
    slotsRef.current = slots;
  });
  useEffect(() => {
    if (activeTab !== "images") return;
    function onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
        .map((it) => it.getAsFile())
        .filter((f): f is File => !!f);
      if (files.length === 0) return;
      // cells copied from a spreadsheet carry a picture of themselves: in a text box their text is what is pasted
      if (e.target instanceof Element && e.target.matches("textarea, input") && e.clipboardData?.getData("text/plain")) return;
      e.preventDefault();
      // IMAGE-SLOTS: a picture goes into the chosen (or first empty) slot; the old panel takes it only when it is in use
      // or when no slot is open
      const old = document.querySelector<HTMLDetailsElement>("[data-old-upload]");
      if (!(old && e.target instanceof Node && old.contains(e.target)) && slotsRef.current.addPictures(files)) return;
      if (old) old.open = true;
      setPasted((prev) => [
        ...prev,
        ...files.map((f, i) => ({ id: `p_${Date.now()}_${i}`, file: f, preview: URL.createObjectURL(f), name: `q${prev.length + i + 1}_fig` })),
      ]);
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [activeTab]);

  /** a pasted image → a File carrying the typed name → the existing upload (handleFilesUpload → uploadBulkImportImageAction) */
  function uploadPasted(id: string) {
    const p = pasted.find((x) => x.id === id);
    if (!p) return;
    const name = p.name.trim().replace(/[^A-Za-z0-9_-]/g, "_");
    if (!name) {
      setImageNotice("Give the image a name first, e.g. q3_fig.");
      return;
    }
    const ext = (p.file.type.split("/")[1] || "png").replace("jpeg", "jpg");
    const file = new File([p.file], `${name}.${ext}`, { type: p.file.type });
    URL.revokeObjectURL(p.preview);
    setPasted((prev) => prev.filter((x) => x.id !== id));
    setImageNotice(null);
    handleFilesUpload([file]);
  }

  async function copyText(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLink(key);
      setTimeout(() => setCopiedLink((k) => (k === key ? null : k)), 1500);
    } catch {
      setImageNotice("Copying is blocked in this browser — select the link and copy it.");
    }
  }
  const uploadedOk = uploadQueue.filter((u) => u.status === "success" && u.url);
  /** "Copy all links": one "name: link" line per image, so the AI can match q3_fig to its question */
  const allLinks = uploadedOk.map((u) => `${u.filename}: ${u.url}`).join("\n");

  const imported = importLogs.length > 0 && !isImporting ? importLogs.reduce((n, l) => n + (Number((/: (\d+) questions saved as DRAFT/.exec(l.message) ?? [])[1]) || 0), 0) : 0;

  // ----------------------------------------------------
  // BULK-IMPORTER-2 (decision 157): the check step. Read-only until "Import": the server check is the EXISTING
  // importBulkQuestionsAction in "dry-run" mode (the same 5 gates, zero writes), sent in the import's own 20-row slices;
  // the topics / subtopics come from a read-only loader. ALL rows are still sent to the import (owner #2): Gate 5 skips
  // the duplicates and records them in the batch's report. A Pick edits the CSV text in this browser only.
  // ----------------------------------------------------
  const [checkRun, setCheckRun] = useState(0);
  const [checks, setChecks] = useState<RowCheck[] | null>(preload?.checks ?? null);
  const [isChecking, setIsChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [csvOpen, setCsvOpen] = useState(!preload?.checks);
  const [filter, setFilter] = useState<CheckFilter>("all");
  const [vocab, setVocab] = useState<Record<string, { topics: TopicRef[]; subtopics: SubtopicVocab[] } | null>>(preload?.vocab ?? {});
  const [confirmed, setConfirmed] = useState<Record<string, string>>({});
  const [recheckAfterPick, setRecheckAfterPick] = useState(false);
  const checkIsCurrent = checkedText === csvText;
  const [importFinished, setImportFinished] = useState(!!preload?.imported);
  const [batchIds, setBatchIds] = useState<string[] | null>(preload?.imported?.batchIds ?? null);
  const [recent, setRecent] = useState<RecentImport[] | null>(initialRecent);
  const [recentMine, setRecentMine] = useState(false);

  /** "Check the CSV": the unchanged structural check, then the server check (effect below) */
  function runCheck() {
    handleValidateCsv();
    setCheckedText(csvText);
    setCheckRun((n) => n + 1);
    setCsvOpen(false);
    setFilter("all");
  }

  /** step 2 → step 3: check at once (a check of the same CSV and pictures is kept) */
  function goToCheck() {
    setActiveTab("csv");
    if (csvText.trim() && !importFinished && (csvOpen || !checkIsCurrent)) runCheck();
  }

  function startOver() {
    handleResetCsv();
    slots.reset();
    setCheckedText(null);
    setChecks(null);
    setCheckError(null);
    setConfirmed({});
    setCsvOpen(true);
    setImportFinished(false);
    setBatchIds(null);
  }

  // fixture only: a preloaded CSV is parsed by the same structural check (no server call: its checks are preloaded)
  useEffect(() => {
    if (preload?.csv && preload.checks) {
      handleValidateCsv();
      setCheckedText(csvText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the server check: the existing action in "dry-run" mode, slice by slice (zero writes)
  useEffect(() => {
    if (checkRun === 0 || preload?.checks) return;
    const rows = parsedRows;
    const { fields } = parseCSV(csvText);
    setChecks(null);
    setCheckError(null);
    if (rows.length === 0 || REQUIRED_COLS.some((c) => !fields.includes(c))) return;
    let cancelled = false;
    (async () => {
      setIsChecking(true);
      const out: RowCheck[] = [];
      try {
        for (let i = 0; i < rows.length; i += SLICE) {
          const slice = rows.slice(i, i + SLICE);
          const res = await importBulkQuestionsAction(slice.map(checkRecord), "dry-run");
          if (cancelled) return;
          // every row must come back accepted or rejected — anything else (a refused session, an error) is not a check
          if (!res || res.inserted + res.failed !== slice.length) throw new Error("incomplete");
          out.push(...checksForSlice(slice.length, res.errors, res.warnings ?? []));
        }
        setChecks(markRepeats(out, rows));
      } catch {
        if (!cancelled) setCheckError("The server check did not finish. Check the CSV again.");
      } finally {
        if (!cancelled) setIsChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkRun]);

  // the sections' topics + subtopics (read-only), once per section subject
  useEffect(() => {
    if (checkRun === 0 || preload?.vocab) return;
    const want = new Set<string>();
    for (const r of parsedRows) {
      const sec = sections.find((s) => s.id === (r.pattern_section_id ?? "").trim());
      if (sec?.subjectId && !(sec.subjectId in vocab)) want.add(sec.subjectId);
    }
    for (const id of want) {
      setVocab((v) => ({ ...v, [id]: null }));
      bulkSubjectVocabAction(id)
        .then((r) => setVocab((v) => ({ ...v, [id]: dataOf<{ topics: TopicRef[]; subtopics: SubtopicVocab[] }>(r) })))
        .catch(() => setVocab((v) => ({ ...v, [id]: null })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkRun]);

  // a Pick rewrote the CSV text: check again with the new text (the next render's handleValidateCsv reads it)
  useEffect(() => {
    if (!recheckAfterPick) return;
    setRecheckAfterPick(false);
    runCheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [csvText]);

  // owner #4 (b): a CONFIRMED subtopic rides on its row as confirmed_subtopic_id; the import passes it as `subtopic`
  // (the server checks it belongs to the row's topic). Nothing is confirmed until the person chooses it.
  useEffect(() => {
    setParsedRows((rows) => {
      let changed = false;
      const next = rows.map((r) => {
        const id = confirmed[rowKey(r)] ?? "";
        if ((r.confirmed_subtopic_id ?? "") === id) return r;
        changed = true;
        return { ...r, confirmed_subtopic_id: id };
      });
      return changed ? next : rows;
    });
  }, [confirmed, checkRun]);

  const models = useMemo(() => {
    const m: Record<string, ReturnType<typeof buildModels>> = {};
    for (const [id, v] of Object.entries(vocab)) if (v) m[id] = buildModels(v.subtopics);
    return m;
  }, [vocab]);

  /** the structural check's row problems (its messages say "Row n" for the CSV line n = row index + 2) */
  const structural = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const msg of validationMessages) {
      const p = msg.type === "error" ? /^Row (\d+): /.exec(msg.text) : null;
      if (p) m.set(Number(p[1]) - 2, [...(m.get(Number(p[1]) - 2) ?? []), msg.text]);
    }
    return m;
  }, [validationMessages]);

  const rowsView = useMemo(
    () =>
      parsedRows.map((r, i) => {
        const sec = sections.find((s) => s.id === (r.pattern_section_id ?? "").trim());
        const v = sec?.subjectId ? (vocab[sec.subjectId] ?? null) : null;
        const server = checks?.[i] ?? null;
        const st = structural.get(i);
        // IMAGE-SLOTS: a row with a marker left is "To fix", whatever the server says (it takes some markers as plain text)
        const marker = slots.issues.get(i) ?? null;
        const check: RowCheck | null = st || marker ? { status: "problem", topicFound: server?.topicFound ?? null, reasons: st ?? [], warnings: server?.warnings ?? [] } : server;
        const topic = v ? matchTopic(r.topic ?? "", v.topics) : null;
        const subs = topic && v ? v.subtopics.filter((s) => s.topicId === topic.id) : [];
        const model = sec?.subjectId ? models[sec.subjectId] : undefined;
        const sug = topic && model && subs.length > 0 ? suggestFor({ id: String(i), topicId: topic.id, stem: r.question_text ?? "", options: optionTexts(r.options), explanation: r.explanation ?? null }, model) : null;
        const suggestion = sug && (sug.kind === "single" || sug.kind === "matched") ? subs.find((s) => s.id === sug.subtopicId) ?? null : null;
        return { i, r, check, marker, sectionName: sec?.name ?? "", topics: v?.topics ?? null, topic, subs, suggestion, confirmedId: confirmed[rowKey(r)] ?? "" };
      }),
    [parsedRows, sections, vocab, checks, structural, models, confirmed, slots.issues],
  );
  const counts = useMemo(() => countChecks(rowsView.map((x) => x.check)), [rowsView]);
  const shownRows = rowsView.filter((x) => filter === "all" || (filter === "problems" ? x.check?.status === "problem" : x.check?.status === "inBank" || x.check?.status === "repeat"));
  const spread = useMemo(() => answerSpread(parsedRows), [parsedRows]);
  const expl = useMemo(() => explanationCheck(parsedRows), [parsedRows]);
  const nearDupWarnings = rowsView.filter((x) => x.check?.status === "ready" && x.check.warnings.some((w) => /near-duplicate/i.test(w))).length;
  const suggestable = rowsView.filter((x) => x.suggestion && !x.confirmedId);
  const csvFields = useMemo(() => parseCSV(csvText).fields, [csvText]);
  const checked = checks !== null && !isChecking && checkIsCurrent;
  const markerRows = rowsView.filter((x) => x.marker).length;
  const addedPictures = slots.states.filter((s) => s.url).length;
  const importText = importLabel(counts);

  /** Pick: the row's topic in the CSV text (this browser only — never the master tree), then check again */
  function pickTopic(index: number, name: string) {
    if (!name) return;
    const pasted = parseCSV(csvSource); // the pasted CSV: its markers stay
    setCsvSource(withTopic(pasted.fields, pasted.data, index, name));
    setRecheckAfterPick(true);
  }

  function setRowSubtopic(r: Record<string, string>, id: string) {
    setConfirmed((c) => {
      const next = { ...c };
      if (id) next[rowKey(r)] = id;
      else delete next[rowKey(r)];
      return next;
    });
  }

  function applyAllSuggestions() {
    setConfirmed((c) => {
      const next = { ...c };
      for (const x of suggestable) if (x.suggestion) next[rowKey(x.r)] = x.suggestion.id;
      return next;
    });
  }

  /** "Import N as drafts": ALL rows go to the unchanged import; afterwards the batches it made are read (read-only) */
  async function runImport() {
    // IMAGE-SLOTS: the last look before anything is sent — no open slot, no marker text in any cell, no old check
    if (slots.blocked || !checkIsCurrent || hasLeftoverMarker(parsedRows)) return;
    const dayAgo = new Date(Date.now() - 23 * 3600_000).toISOString();
    const before = new Set(dataOf<string[]>(await bulkImportBatchIdsAction(dayAgo).catch(() => null)) ?? []);
    await handleImportToDatabase();
    const [after, rec] = await Promise.all([bulkImportBatchIdsAction(dayAgo).catch(() => null), bulkRecentImportsAction().catch(() => null)]);
    setBatchIds((dataOf<string[]>(after) ?? []).filter((id) => !before.has(id)));
    const r = dataOf<RecentImport[]>(rec);
    if (r) setRecent(r);
    setImportFinished(true);
  }

  // IMAGE-SLOTS: imported → this browser no longer needs the CSV; a refused import keeps it
  const { forget } = slots;
  useEffect(() => {
    if (importFinished && imported > 0) forget();
  }, [importFinished, imported, forget]);

  /** step 2's CSV box; typing after an import starts the next batch */
  function editSource(csv: string) {
    setCsvSource(csv);
    if (!importFinished) return;
    setImportFinished(false);
    setBatchIds(null);
    setImportLogs([]);
  }

  const importedCount = preload?.imported?.count ?? imported;
  const examChip = activeCategoryObj?.title ?? null;
  const sectionChip = activeSectionObj?.name ?? null;

  return (
    <div className="flex w-full flex-col gap-4 pb-8 lg:h-[calc(100dvh-7rem)] lg:overflow-hidden lg:pb-0" data-bulk-import="" data-bulk-importer-page="">
      <StudioPageHeader
        title="Bulk importer"
        description="Turn the AI's CSV and its figures into draft questions."
        actions={
          <>
            <span className="flex flex-wrap items-center gap-2 text-[14px] text-fg-secondary" data-bulk-batch="">
              {examChip ? <span className="inline-flex items-center rounded-control border border-line bg-surface px-2.5 py-1 font-semibold text-fg">{examChip}</span> : <span>Choose the exam and section</span>}
              {sectionChip && <span aria-hidden="true">·</span>}
              {sectionChip && <span className="inline-flex items-center rounded-control border border-line bg-surface px-2.5 py-1 font-semibold text-fg">{sectionChip}</span>}
            </span>
            <button type="button" onClick={() => setActiveTab("prompt")} className={studioQuietAction} data-bulk-change="">
              Change
            </button>
          </>
        }
      />

      {/* the step bar: real tabs — tablist / tab / tabpanel, arrow keys, underline (Courage Studio phase 3 batch 2); a
          finished step ✓, step 2 "!" while a picture or marker is open (IMAGE-SLOTS) */}
      <div
        role="tablist"
        aria-label="Import steps"
        className="flex flex-none gap-4 overflow-x-auto border-b border-line sm:gap-6"
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          const order = ["prompt", "images", "csv"] as const;
          const next = order[(order.indexOf(activeTab) + (e.key === "ArrowRight" ? 1 : order.length - 1)) % order.length];
          setActiveTab(next);
          document.getElementById(`bi-tab-${next}`)?.focus();
        }}
      >
        {([
          ["prompt", "1", "Prompt"],
          ["images", "2", "Images"],
          ["csv", "3", "Check & import"],
        ] as const).map(([key, n, label]) => {
          const on = activeTab === key;
          const hold = key === "images" && !!slots.blocked && !importFinished;
          const done = key === "csv" ? importFinished : key === "prompt" ? !on && !!csvSource.trim() : activeTab === "csv" && !!csvSource.trim();
          return (
          <button
            key={key}
            id={`bi-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            aria-controls={`bi-panel-${key}`}
            tabIndex={activeTab === key ? 0 : -1}
            onClick={() => setActiveTab(key)}
            className={`focus-ring -mb-px inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-1 text-[14px] font-semibold ${activeTab === key ? "border-primary-700 text-primary-800" : "border-transparent text-fg-secondary hover:text-fg"}`}
          >
            <span
              aria-hidden="true"
              className={`inline-flex size-6 items-center justify-center rounded-full border text-[12px] ${on ? "border-primary-700 text-primary-800" : hold ? "border-warning-200 bg-warning-50 font-bold text-warning-800" : done ? "border-success-200 bg-success-50 text-success-800" : "border-line"}`}
              data-step-mark={hold ? "hold" : done ? "done" : "open"}
            >
              {hold && !on ? "!" : done ? <Check className="size-3.5" /> : n}
            </span>
            {label}
            {hold && <span className="sr-only">, pictures or markers still to fix</span>}
          </button>
          );
        })}
      </div>

      {/* ============================== STEP 1 · PROMPT ============================== */}
      {activeTab === "prompt" && (
        <div role="tabpanel" id="bi-panel-prompt" aria-labelledby="bi-tab-prompt" className="grid grid-cols-1 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
          <StudioPanel className="space-y-4 lg:min-h-0 lg:overflow-y-auto">
            <h2 className="text-[15px] font-bold text-fg">Choose the batch</h2>
            <ExamPicker
              exams={pickerExams}
              label="Exam"
              valueKey="slug"
              selectedId={selectedCategory}
              onChange={(v) => {
                setSelectedCategory(v);
                setSelectedSection("");
              }}
            />
            <StudioField label="Section" htmlFor="bi-section">
              <select id="bi-section" value={selectedSection} disabled={!selectedCategory} onChange={(e) => setSelectedSection(e.target.value)} className={studioControl}>
                <option value="">{selectedCategory ? "Choose the section…" : "Choose the exam first"}</option>
                {examSections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    {sec.patternName ? `${sec.name} · ${sec.patternName}` : sec.name}
                  </option>
                ))}
              </select>
            </StudioField>
            {selectedCategory && examSections.length === 0 && (
              <p className="text-[13px] text-warning-800">This exam has no sections yet. Add them to its test pattern first.</p>
            )}

            <div role="radiogroup" aria-label="Difficulty" className="space-y-1">
              <p className="text-caption font-medium text-cl-slate">Difficulty</p>
              <div className="flex flex-wrap gap-2">
                {(["easy", "medium", "hard", "mixed"] as const).map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={difficulty === d} onClick={() => setDifficulty(d)} className={`${chipClass(difficulty === d)} capitalize`}>
                    {d === "mixed" ? "Mixed (AI decides)" : d}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-caption font-medium text-cl-slate">Question types</p>
              <div className="flex flex-wrap gap-2">
                {([
                  ["Text only", typeText, setTypeText],
                  ["Text + figure", typeFigText, setTypeFigText],
                  ["Figure + text options", typeFigOpts, setTypeFigOpts],
                  ["Image options", typeImgOpts, setTypeImgOpts],
                ] as const).map(([label, on, set]) => (
                  <button key={label} type="button" aria-pressed={on} onClick={() => set(!on)} className={chipClass(on)}>
                    {label}
                  </button>
                ))}
              </div>
              {(typeFigText || typeFigOpts || typeImgOpts) && (
                <p className="text-[13px] text-warning-800" data-bulk-image-limit="">
                  The AI writes a marker for each picture. Add the pictures in step 2. Links to other websites are not imported.
                </p>
              )}
            </div>

            <div role="radiogroup" aria-label="Past paper batch" className="space-y-1">
              <p className="text-caption font-medium text-cl-slate">Past paper (PYQ)?</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" role="radio" aria-checked={!isPyq} onClick={() => setIsPyq(false)} className={chipClass(!isPyq)}>No</button>
                <button type="button" role="radio" aria-checked={isPyq} onClick={() => setIsPyq(true)} className={chipClass(isPyq)}>Yes</button>
              </div>
              {isPyq && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <StudioField label="Source exam" htmlFor="bi-pyq-source">
                    <input id="bi-pyq-source" value={pyqSource} onChange={(e) => setPyqSource(e.target.value)} placeholder="e.g. SSC GD" className={studioControl} />
                  </StudioField>
                  <StudioField label="Year" htmlFor="bi-pyq-year">
                    <input id="bi-pyq-year" type="number" inputMode="numeric" value={pyqYear} onChange={(e) => setPyqYear(e.target.value)} placeholder="e.g. 2024" className={studioControl} />
                  </StudioField>
                </div>
              )}
            </div>

            <details className="rounded-control border border-line p-3 text-[13px]" data-bulk-technical="">
              <summary className="cursor-pointer font-semibold text-fg">Technical details</summary>
              <dl className="mt-2 space-y-2">
                <div>
                  <dt className="text-fg-secondary">category_id (the exam)</dt>
                  <dd className="break-all font-mono text-fg">{categoryUuid || "Choose an exam"}</dd>
                </div>
                <div>
                  <dt className="text-fg-secondary">pattern_section_id (the section)</dt>
                  <dd className="break-all font-mono text-fg">{sectionUuid || "Choose a section"}</dd>
                </div>
              </dl>
              <p className="mt-2 text-fg-secondary">The prompt already puts these IDs in every row.</p>
              <p className="mt-3 font-semibold text-fg" data-bulk-columns="">The 15 CSV columns</p>
              <ol className="mt-1 grid list-decimal grid-cols-1 gap-x-6 pl-5 font-mono text-[12.5px] text-fg-secondary sm:grid-cols-2">
                {ALL_COLS.map((c) => (
                  <li key={c}>
                    {c}
                    {REQUIRED_COLS.includes(c) ? " *" : ""}
                  </li>
                ))}
              </ol>
            </details>
          </StudioPanel>

          <StudioPanel className="flex min-w-0 flex-col gap-3 lg:min-h-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-fg">The prompt</h2>
              <button type="button" onClick={handleCopyPrompt} disabled={!generatedPrompt} className={studioQuietAction} data-copy-prompt="">
                {hasCopiedPrompt ? "Copied ✓" : "Copy prompt"}
              </button>
            </div>
            <p className="text-[13px] text-fg-secondary">Paste it into any AI chat, add your questions under the last line, and bring the CSV back to step 2.</p>
            <textarea readOnly value={generatedPrompt} aria-label="The prompt" className={`${studioControl} min-h-[28rem] flex-1 py-2 font-mono text-[12px] lg:min-h-0`} />
            <div className="flex flex-none justify-end">
              <button type="button" onClick={() => setActiveTab("images")} className={studioQuietAction}>
                Next: Images <ArrowRight aria-hidden="true" className="size-4" />
              </button>
            </div>
          </StudioPanel>
        </div>
      )}

      {/* IMAGE-SLOTS: step 2 = the CSV + one slot per marker; the old upload panel is folded inside it, unchanged (B-10: byte-
          pinned, only its tabpanel role moved to this wrapper) */}
      <div role="tabpanel" id="bi-panel-images" aria-labelledby="bi-tab-images" className={activeTab === "images" ? "lg:min-h-0 lg:flex-1 lg:overflow-y-auto" : "hidden"} data-bulk-images-wrap="">
      <BulkImageSlots slots={slots} csv={csvSource} onCsv={editSource} onStartOver={startOver} onNext={goToCheck}>
      {/* ============================== STEP 2 · IMAGES ============================== */}
      {activeTab === "images" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
          <StudioPanel className="space-y-4">
            <h2 className="text-[15px] font-bold text-fg">Add images</h2>
            <p role="note" className="rounded-control border border-warning-200 bg-warning-50 p-3 text-[13px] text-warning-900" data-bulk-image-limit="">
              Only images uploaded here are accepted. Paste a copied link into the question_image column, or use it as an option (options_type image or mixed). A link to another website, or an image written into the text itself, is not imported. A plain link typed into the text is imported, but as text: students see the link, not the picture.
            </p>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                if (e.dataTransfer.files) handleFilesUpload(e.dataTransfer.files);
              }}
              className={`rounded-card border-2 border-dashed p-5 text-center ${isDragOver ? "border-primary-700 bg-primary-50" : "border-line bg-ink-50"}`}
            >
              <p className="text-[14px] font-semibold text-fg">Press Ctrl V to paste an image</p>
              <p className="mt-1 text-[13px] text-fg-secondary">or drop files here, or</p>
              <label className={`${studioQuietAction} mt-1 cursor-pointer`}>
                choose files
                <input
                  id="bulkImgInput"
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only"
                  onChange={(e) => {
                    if (e.target.files) handleFilesUpload(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
              <p className="mt-2 text-[12.5px] text-fg-secondary">PNG, JPG, WebP or GIF. Images over 1 MB are shrunk before upload.</p>
            </div>
            {isUploading && (
              <p className="text-[13px] text-fg-secondary" aria-live="polite">Uploading… {uploadPct}%</p>
            )}

            {pasted.length > 0 && (
              <ul className="space-y-2" aria-label="Pasted images to name" data-bulk-pasted="">
                {pasted.map((p) => (
                  <li key={p.id} className="flex items-end gap-2 rounded-control border border-line p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the pasted image */}
                    <img src={p.preview} alt="Pasted image" className="size-14 shrink-0 rounded-control border border-line object-contain" />
                    <StudioField label="Name" htmlFor={`bi-paste-${p.id}`} className="min-w-0 flex-1">
                      <input
                        id={`bi-paste-${p.id}`}
                        value={p.name}
                        placeholder="e.g. q3_fig"
                        onChange={(e) => setPasted((prev) => prev.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)))}
                        className={studioControl}
                      />
                    </StudioField>
                    <button type="button" onClick={() => uploadPasted(p.id)} className={studioQuietAction}>Upload</button>
                    <button
                      type="button"
                      aria-label={`Remove ${p.name || "pasted image"}`}
                      onClick={() => {
                        URL.revokeObjectURL(p.preview);
                        setPasted((prev) => prev.filter((x) => x.id !== p.id));
                      }}
                      className="focus-ring inline-flex size-10 items-center justify-center rounded-control text-fg-secondary hover:bg-ink-50"
                    >
                      <X aria-hidden="true" className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {imageNotice && <p role="alert" className="text-[13px] font-semibold text-danger-700">{imageNotice}</p>}
          </StudioPanel>

          <StudioPanel className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-fg">Uploaded ({uploadQueue.length})</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => copyText(allLinks, "all")} disabled={uploadedOk.length === 0} className={studioQuietAction} data-copy-all-links="">
                  {copiedLink === "all" ? "Copied ✓" : "Copy all links"}
                </button>
                <button type="button" onClick={() => setUploadQueue([])} disabled={uploadQueue.length === 0} className={studioQuietAction}>Clear list</button>
              </div>
            </div>
            {uploadQueue.length === 0 ? (
              <p className="text-[14px] text-fg-secondary">No images yet. Paste, drop or choose images on the left.</p>
            ) : (
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-bulk-uploaded="">
                {uploadQueue.map((item) => (
                  <li key={item.id} className="flex items-center gap-3 rounded-control border border-line p-2">
                    {item.status === "success" && item.url ? (
                      /* eslint-disable-next-line @next/next/no-img-element -- the uploaded image's thumbnail */
                      <img src={item.url} alt={item.filename} className="size-14 shrink-0 rounded-control border border-line object-contain" />
                    ) : (
                      <span className="flex size-14 shrink-0 items-center justify-center rounded-control border border-line text-[12px] text-fg-secondary">
                        {item.status === "uploading" ? "…" : "Failed"}
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-[13px] font-semibold text-fg">{item.filename}</p>
                      <p className="text-[12.5px] text-fg-secondary">{item.status === "uploading" ? "Uploading…" : item.status === "failed" ? `Not uploaded — ${item.message || "try again"}` : item.message ? `Uploaded · ${item.message}` : "Uploaded"}</p>
                    </div>
                    {item.status === "success" && item.url && (
                      <button type="button" onClick={() => copyText(item.url, item.id)} className={studioQuietAction}>
                        {copiedLink === item.id ? "Copied ✓" : "Copy link"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </StudioPanel>
        </div>
      )}

      </BulkImageSlots>
      </div>

      {/* ============================== STEP 3 · CHECK & IMPORT ============================== */}
      {activeTab === "csv" && (
        <div role="tabpanel" id="bi-panel-csv" aria-labelledby="bi-tab-csv" className="flex flex-col gap-4 lg:min-h-0 lg:flex-1">
          {importFinished ? (
            /* ---------- after the import ---------- */
            <StudioPanel className="flex flex-col items-center gap-3 text-center lg:min-h-0 lg:flex-1 lg:overflow-y-auto" aria-live="polite" data-bulk-done="">
              <SquareTag tone={importedCount > 0 ? "green" : "amber"}>{importedCount > 0 ? "Imported" : "Nothing imported"}</SquareTag>
              <h2 className="text-[24px] font-bold text-fg">
                {importedCount} draft{importedCount === 1 ? "" : "s"} imported
              </h2>
              <p className="text-[14px] text-fg-secondary">
                {counts.inBank + counts.repeat} duplicate{counts.inBank + counts.repeat === 1 ? "" : "s"} skipped · {counts.problem} row{counts.problem === 1 ? "" : "s"} left to fix
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {importedCount > 0 && (
                  <Link href={batchIds && batchIds.length > 0 ? reviewBatchHref(batchIds) : "/admin/questions/review"} className={studioPrimaryAction} data-review-batch="">
                    Review this batch →
                  </Link>
                )}
                <button type="button" onClick={startOver} className={studioQuietAction}>
                  Import more
                </button>
              </div>
              <RecentImports items={recent} mine={recentMine} onMine={setRecentMine} />
              {importLogs.length > 0 && (
                <details open={importedCount === 0} className="w-full max-w-2xl text-left text-[14px]">
                  <summary className="cursor-pointer font-semibold text-fg">What the import said</summary>
                  <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto" data-bulk-log="">
                    {importLogs.map((log, idx) => (
                      <li key={idx} className={log.type === "ok" ? "text-success-800" : "text-danger-700"}>
                        {plainMessage(log.message)}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </StudioPanel>
          ) : csvOpen || validationErrorsCount === null || (!checkIsCurrent && !recheckAfterPick) ? (
            /* ---------- paste the CSV ---------- */
            <StudioPanel className="flex flex-col gap-3 lg:min-h-0 lg:flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-bold text-fg">Paste the CSV</h2>
                <button type="button" onClick={handleLoadSample} className={studioQuietAction}>Load a sample</button>
              </div>
              <textarea
                value={csvSource}
                onChange={(e) => setCsvSource(e.target.value)}
                aria-label="The CSV"
                placeholder="Paste the AI's CSV here (the first line is the header row)."
                className={`${studioControl} h-56 py-2 font-mono text-[12px] lg:h-auto lg:min-h-0 lg:flex-1`}
              />
              {slots.blocked && (
                <p role="status" className="flex flex-wrap items-center gap-x-2 text-[13px] font-semibold text-danger-700" data-bulk-paste-blocked="">
                  {slots.blocked}
                  <button type="button" onClick={() => setActiveTab("images")} className={studioQuietAction}>Open step 2</button>
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={runCheck} disabled={!csvText.trim()} className={studioQuietAction}>Check the CSV</button>
                <button type="button" onClick={startOver} className={studioQuietAction}>
                  <RotateCcw aria-hidden="true" className="size-3.5" /> Start over
                </button>
              </div>
              <details className="text-[14px]">
                <summary className="cursor-pointer font-semibold text-fg">Recent imports</summary>
                <RecentImports items={recent} mine={recentMine} onMine={setRecentMine} />
              </details>
            </StudioPanel>
          ) : (
            /* ---------- checked: every row, the chips, the import bar ---------- */
            <>
              <StudioPanel className="flex flex-none flex-wrap items-center justify-between gap-2 py-3" data-bulk-csv-bar="">
                <p className="text-[14px] text-fg">
                  <span className="font-semibold">CSV pasted</span> · {parsedRows.length} row{parsedRows.length === 1 ? "" : "s"} · {csvFields.length} columns{" "}
                  {validationErrorsCount === 0 ? <span className="text-success-800">✓</span> : <span className="text-danger-700">· {validationErrorsCount} to fix</span>}
                  {validationWarningsCount > 0 && <span className="text-warning-800"> · {validationWarningsCount} to look at</span>}
                  {slots.states.length > 0 && <span> · {addedPictures} of {slots.states.length} pictures added</span>}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setActiveTab("images")} className={studioQuietAction}>Edit CSV</button>
                  <button type="button" onClick={startOver} className={studioQuietAction}>
                    <RotateCcw aria-hidden="true" className="size-3.5" /> Start over
                  </button>
                </div>
                <details className="w-full text-[13px]">
                  <summary className="cursor-pointer font-semibold text-fg-secondary">CSV checks ({validationMessages.length})</summary>
                  <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto" data-bulk-messages="">
                    {validationMessages.map((msg, idx) => (
                      <li key={idx} className={msg.type === "ok" ? "text-success-800" : msg.type === "error" ? "text-danger-700" : "text-warning-800"}>
                        {msg.type === "ok" ? "✓ " : msg.type === "error" ? "✕ " : "! "}
                        {plainMessage(msg.text)}
                      </li>
                    ))}
                  </ul>
                </details>
              </StudioPanel>

              <StudioPanel className="flex flex-col gap-3 lg:min-h-0 lg:flex-1" data-bulk-check="">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex flex-wrap items-center gap-2 text-[14px]" aria-live="polite">
                    <span className="text-[17px] font-bold text-fg">{parsedRows.length} rows</span>
                    {isChecking ? (
                      <span className="text-fg-secondary">Checking each row with the server…</span>
                    ) : checked ? (
                      <>
                        <SquareTag tone="green">{counts.ready} ready</SquareTag>
                        {counts.problem > 0 && <SquareTag tone="red">{counts.problem} to fix</SquareTag>}
                        {counts.inBank > 0 && <SquareTag tone="amber">{counts.inBank} already in bank</SquareTag>}
                        {counts.repeat > 0 && <SquareTag tone="amber">{counts.repeat} repeated</SquareTag>}
                      </>
                    ) : null}
                  </p>
                  <div role="group" aria-label="Show rows" className="flex flex-wrap gap-2" data-bulk-filter="">
                    {([
                      ["all", "All", rowsView.length],
                      ["problems", "Problems", counts.problem],
                      ["duplicates", "Duplicates", counts.inBank + counts.repeat],
                    ] as const).map(([k, l, n]) => (
                      <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={chipClass(filter === k)}>
                        {l} <span className="tabular-nums text-fg-secondary">{n}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <p className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]" data-bulk-warnings="">
                  <span className={spread.warn ? "text-warning-800" : "text-fg-secondary"}>
                    Answers spread: A {spread.counts.A} · B {spread.counts.B} · C {spread.counts.C} · D {spread.counts.D} {spread.warn ? "— uneven, worth a look" : "✓"}
                  </span>
                  <span className={expl.warn ? "text-warning-800" : "text-fg-secondary"}>
                    Explanations: {expl.have} of {expl.total} {expl.warn ? "— some are missing" : "✓"}
                  </span>
                  {nearDupWarnings > 0 && <span className="text-warning-800">{nearDupWarnings} possible near-duplicate{nearDupWarnings === 1 ? "" : "s"}: they import, check them in Review</span>}
                  {suggestable.length > 0 && (
                    <button type="button" onClick={applyAllSuggestions} className={`${studioQuietAction} min-h-0 px-1`} data-bulk-use-suggestions="">
                      Use the {suggestable.length} suggested subtopic{suggestable.length === 1 ? "" : "s"}
                    </button>
                  )}
                </p>
                {checkError && <p role="alert" className="text-[14px] font-semibold text-danger-700">{checkError}</p>}

                <div className="-mx-4 overflow-auto border-t border-line sm:-mx-5 lg:min-h-0 lg:flex-1" data-bulk-table="">
                  {/* phone: every row is a card (same cells and controls, stacked); sm and up: the table */}
                  <table className="w-full border-collapse text-left text-[13px] max-sm:block sm:min-w-[52rem]">
                    <caption className="sr-only">Every row of the CSV with what the checks found</caption>
                    <thead className="sticky top-0 z-10 border-b border-line bg-surface text-fg-secondary max-sm:sr-only">
                      <tr>
                        <th scope="col" className="px-3 py-2">#</th>
                        <th scope="col" className="px-3 py-2">Question</th>
                        <th scope="col" className="px-3 py-2">Answer</th>
                        <th scope="col" className="hidden px-3 py-2 sm:table-cell">Difficulty</th>
                        <th scope="col" className="px-3 py-2">Topic</th>
                        <th scope="col" className="px-3 py-2">Subtopic</th>
                        <th scope="col" className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="max-sm:block">
                      {shownRows.map((x) => {
                        const st = x.check?.status;
                        return (
                          <tr key={x.i} className={`border-b border-line align-top last:border-0 max-sm:grid max-sm:grid-cols-[2rem_1fr_auto] max-sm:gap-x-2 max-sm:gap-y-3 max-sm:px-4 max-sm:py-3 ${st === "problem" ? "bg-danger-50/40" : st === "inBank" || st === "repeat" ? "bg-warning-50/40" : ""}`} data-bulk-row={st ?? "unchecked"}>
                            <td className="px-3 py-2 tabular-nums text-fg-secondary max-sm:p-0">{x.i + 1}</td>
                            <td className="max-w-[26rem] px-3 py-2 text-fg max-sm:p-0">
                              <span className="line-clamp-2" title={x.r.question_text}>{x.r.question_text}</span>
                              <RowPictures row={x.r} states={slots.states.filter((s) => s.row === x.i)} />
                            </td>
                            <td className="px-3 py-2 font-semibold text-fg max-sm:p-0"><span className="font-normal text-fg-secondary sm:hidden">Answer </span>{x.r.correct_answer}</td>
                            <td className="hidden px-3 py-2 capitalize sm:table-cell">{x.r.difficulty}</td>
                            <td className="px-3 py-2 max-sm:col-span-2 max-sm:col-start-2 max-sm:p-0">
                              <span className="mb-1 block text-[12px] font-semibold text-fg-secondary sm:hidden">Topic</span>
                              {x.check?.topicFound === false ? (
                                <div className="space-y-1">
                                  <p className="font-semibold text-danger-700">✕ {x.r.topic || "No topic"} <span className="font-normal">· not found</span></p>
                                  {x.topics ? (
                                    <select aria-label={`Pick the topic for row ${x.i + 1}`} value="" onChange={(e) => pickTopic(x.i, e.target.value)} className={`${studioControl} h-10 py-1 text-[13px]`} data-bulk-pick="">
                                      <option value="">Pick a topic…</option>
                                      {closestTopics(x.r.topic ?? "", x.topics).length > 0 && (
                                        <optgroup label="Closest">
                                          {closestTopics(x.r.topic ?? "", x.topics).map((t) => (
                                            <option key={`c-${t.id}`} value={t.name}>{t.name}</option>
                                          ))}
                                        </optgroup>
                                      )}
                                      <optgroup label={`All topics${x.sectionName ? ` in ${x.sectionName}` : ""}`}>
                                        {x.topics.map((t) => (
                                          <option key={t.id} value={t.name}>{t.name}</option>
                                        ))}
                                      </optgroup>
                                    </select>
                                  ) : (
                                    <p className="text-[12.5px] text-fg-secondary">Loading the topics…</p>
                                  )}
                                </div>
                              ) : (
                                <span className={x.check ? "text-fg" : "text-fg-secondary"}>
                                  {x.check ? <span className="text-success-800">✓ </span> : null}
                                  {topicWrittenAs(x.r.topic ?? "", x.topic) ? <span className="text-fg-secondary">{topicWrittenAs(x.r.topic ?? "", x.topic)} → </span> : null}
                                  {x.topic?.name ?? x.r.topic}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 max-sm:col-span-2 max-sm:col-start-2 max-sm:p-0">
                              <span className="mb-1 block text-[12px] font-semibold text-fg-secondary sm:hidden">Subtopic</span>
                              {x.subs.length > 0 ? (
                                <div className="space-y-1">
                                  <select aria-label={`Subtopic for row ${x.i + 1}`} value={x.confirmedId} onChange={(e) => setRowSubtopic(x.r, e.target.value)} className={`${studioControl} h-10 py-1 text-[13px]`} data-bulk-subtopic="">
                                    <option value="">Not set</option>
                                    {x.subs.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.name}
                                        {x.suggestion?.id === s.id ? " (suggested)" : ""}
                                      </option>
                                    ))}
                                  </select>
                                  {!x.confirmedId && x.suggestion && <p className="text-[12.5px] text-fg-secondary">Suggested: {x.suggestion.name}</p>}
                                </div>
                              ) : (
                                <span className="text-fg-secondary">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 max-sm:col-span-2 max-sm:col-start-2 max-sm:p-0">
                              {x.check ? (
                                <div className="space-y-1">
                                  <SquareTag tone={STATUS_TAG[x.check.status].tone}>{x.marker ? "To fix" : STATUS_TAG[x.check.status].label}</SquareTag>
                                  {x.marker && (
                                    <div className="max-w-[24rem] text-[12.5px] text-fg" data-bulk-marker-row={x.marker.fix}>
                                      {x.marker.texts.map((t) => (
                                        <p key={t}><CodeText text={t} /></p>
                                      ))}
                                      <button type="button" onClick={() => setActiveTab("images")} className={`${studioQuietAction} -ml-3`}>
                                        {x.marker.fix === "picture" ? "Add the picture" : "Edit CSV"}
                                      </button>
                                    </div>
                                  )}
                                  {x.check.reasons.slice(0, 2).map((m, k) => (
                                    <p key={k} className="max-w-[18rem] text-[12.5px] text-fg-secondary">{reasonText(m)}</p>
                                  ))}
                                  {x.check.status === "ready" && x.check.warnings.some((w) => /near-duplicate/i.test(w)) && <p className="text-[12.5px] text-warning-800">Possible near-duplicate: it imports; check it in Review.</p>}
                                </div>
                              ) : (
                                <span className="text-fg-secondary">{isChecking ? "Checking…" : "Not checked"}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {shownRows.length === 0 && (
                        <tr className="max-sm:block">
                          <td colSpan={7} className="px-3 py-6 text-center text-fg-secondary max-sm:block">No rows here.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {/* the import bar: fixed at the bottom of the step (one primary) */}
                <div className="-mx-4 -mb-4 flex flex-none flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 sm:-mx-5 sm:-mb-5 sm:px-5" data-bulk-import-bar="">
                  <div className="text-[13px] text-fg-secondary">
                    {isImporting ? (
                      <span aria-live="polite" className="font-semibold text-fg">Importing… {importProgress.done} / {importProgress.total}</span>
                    ) : validationErrorsCount !== 0 ? (
                      <span className="font-semibold text-danger-700">Fix the CSV problems first (Edit CSV), then check it again.</span>
                    ) : slots.blocked ? (
                      <span data-bulk-markers-blocked="">
                        <span className="block text-[14px] font-semibold text-danger-700">{markerRows > 0 ? `Import is blocked: ${markerRows} row${markerRows === 1 ? " has" : "s have"} image markers to fix` : slots.blocked}</span>
                        Nothing is imported until every marker is fixed.
                      </span>
                    ) : (
                      importText.note && <span className="font-semibold text-fg">{importText.note}</span>
                    )}
                    <span className="block">Only an admin can import; staff can prepare and check.</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setExamPreviewIndex(0);
                        setIsExamPreviewOpen(true);
                      }}
                      disabled={parsedRows.length === 0}
                      className={studioQuietAction}
                    >
                      Preview as student
                    </button>
                    <button type="button" onClick={runImport} disabled={isImporting || !checked || slots.blocked !== null || counts.ready === 0 || validationErrorsCount !== 0} className={studioPrimaryAction} data-bulk-import-button="">
                      {isImporting ? "Importing…" : importText.button}
                    </button>
                  </div>
                </div>
              </StudioPanel>
            </>
          )}
        </div>
      )}

      {/* PREVIEW AS STUDENT (the parsed rows, one at a time; ← → keys) */}
      <StudioDrawer
        open={isExamPreviewOpen && !!currentPreviewQuestion}
        onClose={() => setIsExamPreviewOpen(false)}
        title={`Preview ${examPreviewIndex + 1} of ${parsedRows.length}`}
        subtitle={currentPreviewQuestion ? [currentPreviewQuestion.section_name, currentPreviewQuestion.topic, currentPreviewQuestion.difficulty].filter(Boolean).join(" · ") : undefined}
        wide
        footer={
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setExamPreviewIndex((prev) => Math.max(0, prev - 1))} disabled={examPreviewIndex === 0} className={studioQuietAction}>
              <ArrowLeft aria-hidden="true" className="size-4" /> Previous
            </button>
            <button type="button" onClick={() => setExamPreviewIndex((prev) => Math.min(parsedRows.length - 1, prev + 1))} disabled={examPreviewIndex === parsedRows.length - 1} className={studioQuietAction}>
              Next <ArrowRight aria-hidden="true" className="size-4" />
            </button>
          </div>
        }
      >
        {currentPreviewQuestion && (
          <div className="space-y-4">
            <QuestionRenderer
              questionNumber={examPreviewIndex + 1}
              totalQuestions={parsedRows.length}
              questionText={currentPreviewQuestion.question_text || ""}
              questionImageUrl={currentPreviewQuestion.question_image?.trim() || null}
              optionsType={(currentPreviewQuestion.options_type || "text").toLowerCase()}
              options={(["A", "B", "C", "D"] as const).map((key) => {
                const val = previewOptions[key];
                const type = (currentPreviewQuestion.options_type || "").trim().toLowerCase();
                if (typeof val === "string" && val.trim() && (type === "image" || (type === "mixed" && looksLikeImageLink(val)))) return { key, text: "", imageUrl: val.trim() };
                if (val && typeof val === "object") return { key, text: String((val as { text?: string }).text ?? ""), imageUrl: (val as { image?: string }).image };
                return { key, text: String(val ?? "") };
              })}
              selectedOption={null}
              correctOption={(currentPreviewQuestion.correct_answer || "").trim().toUpperCase() || undefined}
              mode="review"
            />
            {currentPreviewQuestion.explanation && (
              <div>
                <h3 className="text-body-sm font-semibold text-cl-charcoal">Explanation</h3>
                <p className="whitespace-pre-wrap text-[14px] text-fg">{currentPreviewQuestion.explanation}</p>
              </div>
            )}
          </div>
        )}
      </StudioDrawer>
    </div>
  );
}

/** the 15 import fields of a row — the same mapping the import sends (the check must see what the import will send) */
function checkRecord(r: Record<string, string>): BulkImportQuestionRecord {
  return {
    question_text: r.question_text,
    options: r.options,
    options_type: r.options_type,
    correct_answer: r.correct_answer,
    difficulty: r.difficulty,
    topic: r.topic,
    explanation: r.explanation,
    category_id: r.category_id,
    pattern_section_id: r.pattern_section_id,
    section_name: r.section_name,
    question_image: r.question_image,
    pyq_year: r.pyq_year,
    pyq_source: r.pyq_source,
    is_active: r.is_active,
    language: r.language,
  };
}

/** a read action's data, or null for a refusal / failure */
function dataOf<T>(r: unknown): T | null {
  return r && typeof r === "object" && (r as { success?: unknown }).success === true ? ((r as { data?: T }).data ?? null) : null;
}

/** the option texts of a row (for the subtopic suggestion only) */
function optionTexts(raw: string | undefined): string[] {
  try {
    const o = JSON.parse(raw ?? "");
    if (!o || typeof o !== "object") return [];
    return Object.values(o as Record<string, unknown>).map((v) => (v && typeof v === "object" ? String((v as { text?: unknown }).text ?? "") : String(v ?? "")));
  } catch {
    return [];
  }
}

const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Recent imports (owner #5): everyone's, with a Mine chip; approved = approved + published */
function RecentImports({ items, mine, onMine }: { items: RecentImport[] | null; mine: boolean; onMine: (v: boolean) => void }) {
  if (items === null) return <p className="mt-2 text-[13px] text-fg-secondary">Recent imports could not be read.</p>;
  const shown = mine ? items.filter((x) => x.mine) : items;
  return (
    <section className="mt-3 w-full max-w-2xl text-left" aria-label="Recent imports" data-bulk-recent="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14px] font-bold text-fg">Recent imports</h3>
        <div role="group" aria-label="Whose imports" className="flex gap-2">
          <button type="button" aria-pressed={!mine} onClick={() => onMine(false)} className={chipClass(!mine)}>All</button>
          <button type="button" aria-pressed={mine} onClick={() => onMine(true)} className={chipClass(mine)}>Mine</button>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="mt-2 text-[13px] text-fg-secondary">No imports yet.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line rounded-control border border-line">
          {shown.map((x) => (
            <li key={x.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13.5px]">
              <span className="min-w-0 text-fg">
                {IST.format(new Date(x.at))} · {x.examTitle}
                {x.sectionName ? ` · ${x.sectionName}` : ""} · {x.count} draft{x.count === 1 ? "" : "s"}
              </span>
              <span className="flex items-center gap-3">
                <span className="tabular-nums text-fg-secondary" title="Approved or published / imported">
                  {x.approved} / {x.count} approved
                </span>
                <Link href={reviewBatchHref(x.batchIds)} className="focus-ring font-semibold text-link underline-offset-2 hover:underline">
                  Review →
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[12.5px] text-fg-secondary">A draft that is edited in Review becomes a new version and may leave its batch&apos;s view and counts.</p>
    </section>
  );
}
