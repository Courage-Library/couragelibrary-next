"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  AdminCategoryItem,
  AdminSectionItem,
} from "@/services/admin.service";
import { StudioField, StudioPageHeader, StudioPanel, studioControl, studioPrimaryAction, studioQuietAction } from "@/components/admin/studio/studio-page";
import { StudioDrawer } from "@/components/admin/studio/studio-drawer";
import { QuestionRenderer } from "@/components/ui/domain/question-renderer";
import { GoToReview, chipClass } from "@/components/admin/questions/question-ui";
import {
  uploadBulkImportImageAction,
  importBulkQuestionsAction,
  BulkImportQuestionRecord,
} from "@/app/(site)/admin/actions";
import { parseCSV } from "@/lib/admin/csv-parser";
import { ArrowLeft, ArrowRight, X, RotateCcw } from "lucide-react";

interface Props {
  categories: AdminCategoryItem[];
  sections: AdminSectionItem[];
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
}

export function AdminBulkImportStudio({ categories, sections }: Props) {
  const [activeTab, setActiveTab] = useState<"prompt" | "images" | "csv">("prompt");

  // ----------------------------------------------------
  // STEP 1: PROMPT GENERATOR STATE
  // ----------------------------------------------------
  const [selectedCategory, setSelectedCategory] = useState<string>("");
  const [selectedSection, setSelectedSection] = useState<string>("");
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

  const activeSectionObj = useMemo(
    () => sections.find((s) => s.slug === selectedSection || s.id === selectedSection || s.name === selectedSection),
    [sections, selectedSection]
  );

  const categoryUuid = activeCategoryObj?.id || "";
  const sectionUuid = activeSectionObj?.id || "";

  // ----------------------------------------------------
  // STEP 2: IMAGE UPLOADER STATE
  // ----------------------------------------------------
  const [uploadFolder, setUploadFolder] = useState<"questions" | "options">("questions");
  const [uploadQueue, setUploadQueue] = useState<UploadedImageItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [isDragOver, setIsDragOver] = useState(false);

  // ----------------------------------------------------
  // STEP 3: CSV VALIDATOR & IMPORT STATE
  // ----------------------------------------------------
  const [csvText, setCsvText] = useState("");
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
  function handleGeneratePrompt() {
    const exam = activeCategoryObj?.title || "the exam";
    const sectionName = activeSectionObj?.name || "General";
    const catId = categoryUuid || "REPLACE_WITH_CATEGORY_ID";
    const secId = sectionUuid || "REPLACE_WITH_SECTION_ID";

    const types: string[] = [];
    if (typeText) types.push("plain text question with text options (options_type = text)");
    if (typeFigText)
      types.push("text question + figure image (question_image = URL) + text options (options_type = text)");
    if (typeFigOpts)
      types.push("figure image question (question_image = URL) + text options (options_type = text)");
    if (typeImgOpts)
      types.push(
        "figure image question + image options — each option value is a URL (options_type = image)"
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
- I will provide image URLs with filenames like q1_A.png, q1_B.png, q3_fig.png etc.
- Match each URL to the correct question number and option from the filename.
- For image options, the options cell must contain a JSON object where each value is a plain URL string.
- For mixed options (text + image): options = {"A":{"text":"...","image":"URL"},...} and options_type = mixed.
- Leave question_image blank if the question has no figure.

CRITICAL — CSV escaping for image options:
The options column must be wrapped in double quotes, and every double quote INSIDE must be escaped by doubling it.

CORRECT example for image options:
"{""A"":""https://example.com/q1_A.png"",""B"":""https://example.com/q1_B.png"",""C"":""https://example.com/q1_C.png"",""D"":""https://example.com/q1_D.png""}"

WRONG — do NOT do this (unescaped quotes will break the CSV):
{"A":"https://example.com/q1_A.png","B":"https://example.com/q1_B.png"}`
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
                     Image example: "{""A"":""https://example.com/q1_A.png"",""B"":""https://example.com/q1_B.png"",""C"":""https://example.com/q1_C.png"",""D"":""https://example.com/q1_D.png""}"
                     NEVER output raw JSON without the outer quotes and inner "" escaping.
                     NEVER format URLs as markdown links like [text](url) — use the plain URL string only.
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
11. question_image — Plain URL string if question has a figure, else leave blank "".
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
- Double-check: URLs must be plain strings like https://... — NEVER as markdown [text](url) format.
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

      const formData = new FormData();
      formData.append("file", file);
      formData.append("folder", uploadFolder);

      try {
        const res = await uploadBulkImportImageAction(formData);
        if (res.success && res.url) {
          setUploadQueue((prev) =>
            prev.map((item) =>
              item.id === tempId ? { ...item, url: res.url!, status: "success" } : item
            )
          );
        } else {
          setUploadQueue((prev) =>
            prev.map((item) =>
              item.id === tempId ? { ...item, status: "failed" } : item
            )
          );
        }
      } catch {
        setUploadQueue((prev) =>
          prev.map((item) =>
            item.id === tempId ? { ...item, status: "failed" } : item
          )
        );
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
    setCsvText(
      `question_text,options,options_type,correct_answer,difficulty,topic,explanation,category_id,pattern_section_id,section_name,question_image,pyq_year,pyq_source,is_active,language
"What is the capital of India?","{""A"":""Mumbai"",""B"":""New Delhi"",""C"":""Chennai"",""D"":""Kolkata""}",text,B,easy,"Indian Geography","New Delhi became the capital of India in 1911 during British rule.","${catId}","${secId}","General Awareness","",,"","",true,english
"Who composed the Indian national song 'Vande Mataram'?","{""A"":""Bankim Chandra Chattopadhyay"",""B"":""Rabindranath Tagore"",""C"":""Sarojini Naidu"",""D"":""Sri Aurobindo""}",text,A,easy,"Indian History","Vande Mataram was written by Bankim Chandra Chattopadhyay in his 1882 novel Anandamath.","${catId}","${secId}","General Awareness","",2022,"SSC CGL",true,english`
    );
  }

  function handleResetCsv() {
    setCsvText("");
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

  useEffect(() => {
    if (activeTab !== "images") return;
    function onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
        .map((it) => it.getAsFile())
        .filter((f): f is File => !!f);
      if (files.length === 0) return;
      e.preventDefault();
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

  return (
    <div className="w-full space-y-4 pb-8" data-bulk-import="">
      <StudioPageHeader
        level={2}
        title="Bulk import"
        description="Prepare a CSV with any AI, add images, then check and import it. Imported questions are drafts until Review. Only an admin can import; staff can prepare and check."
        actions={
          <details className="text-[13px]" data-bulk-columns="">
            <summary className={studioQuietAction}>The 15 CSV columns</summary>
            <ol className="mt-2 grid list-decimal grid-cols-1 gap-x-6 pl-5 font-mono text-[12.5px] text-fg-secondary sm:grid-cols-3">
              {ALL_COLS.map((c) => (
                <li key={c}>
                  {c}
                  {REQUIRED_COLS.includes(c) ? " *" : ""}
                </li>
              ))}
            </ol>
          </details>
        }
      />

      {/* the step bar: real tabs — tablist / tab / tabpanel, arrow keys, underline (Courage Studio phase 3 batch 2) */}
      <div
        role="tablist"
        aria-label="Import steps"
        className="flex gap-6 overflow-x-auto border-b border-line"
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
          ["prompt", "1 · Prompt"],
          ["images", "2 · Images"],
          ["csv", "3 · Check & import CSV"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            id={`bi-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            aria-controls={`bi-panel-${key}`}
            tabIndex={activeTab === key ? 0 : -1}
            onClick={() => setActiveTab(key)}
            className={`focus-ring -mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-1 text-[14px] font-semibold ${activeTab === key ? "border-primary-700 text-primary-800" : "border-transparent text-fg-secondary hover:text-fg"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ============================== STEP 1 · PROMPT ============================== */}
      {activeTab === "prompt" && (
        <div role="tabpanel" id="bi-panel-prompt" aria-labelledby="bi-tab-prompt" className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
          <StudioPanel className="space-y-4">
            <h2 className="text-[15px] font-bold text-fg">Choose the batch</h2>
            <StudioField label="Exam" htmlFor="bi-category">
              <select id="bi-category" value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)} className={studioControl}>
                <option value="">Choose the exam…</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.slug}>
                    {cat.title}
                  </option>
                ))}
              </select>
            </StudioField>
            <StudioField label="Section" htmlFor="bi-section">
              <select id="bi-section" value={selectedSection} disabled={!selectedCategory} onChange={(e) => setSelectedSection(e.target.value)} className={studioControl}>
                <option value="">Choose the section…</option>
                {sections.map((sec) => (
                  <option key={sec.id} value={sec.slug || sec.name}>
                    {sec.name}
                  </option>
                ))}
              </select>
            </StudioField>

            <div role="radiogroup" aria-label="Difficulty" className="space-y-1">
              <p className="text-[11.5px] font-semibold uppercase tracking-[.08em] text-ink-500">Difficulty</p>
              <div className="flex flex-wrap gap-2">
                {(["easy", "medium", "hard", "mixed"] as const).map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={difficulty === d} onClick={() => setDifficulty(d)} className={`${chipClass(difficulty === d)} capitalize`}>
                    {d === "mixed" ? "Mixed (AI decides)" : d}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-[11.5px] font-semibold uppercase tracking-[.08em] text-ink-500">Question types</p>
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
                  Rows with an image are not imported today (the checks refuse them). See step 2.
                </p>
              )}
            </div>

            <div role="radiogroup" aria-label="Past paper batch" className="space-y-1">
              <p className="text-[11.5px] font-semibold uppercase tracking-[.08em] text-ink-500">Past paper (PYQ)?</p>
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
            </details>
          </StudioPanel>

          <StudioPanel className="flex min-w-0 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-fg">The prompt</h2>
              <button type="button" onClick={handleCopyPrompt} disabled={!generatedPrompt} className={studioQuietAction} data-copy-prompt="">
                {hasCopiedPrompt ? "Copied ✓" : "Copy prompt"}
              </button>
            </div>
            <p className="text-[13px] text-fg-secondary">Paste it into any AI chat, add your questions under the last line, and bring the CSV back to step 3.</p>
            <textarea readOnly value={generatedPrompt} aria-label="The prompt" className={`${studioControl} min-h-[28rem] flex-1 py-2 font-mono text-[12px]`} />
          </StudioPanel>
        </div>
      )}

      {/* ============================== STEP 2 · IMAGES ============================== */}
      {activeTab === "images" && (
        <div role="tabpanel" id="bi-panel-images" aria-labelledby="bi-tab-images" className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
          <StudioPanel className="space-y-4">
            <h2 className="text-[15px] font-bold text-fg">Add images</h2>
            <p role="note" className="rounded-control border border-warning-200 bg-warning-50 p-3 text-[13px] text-warning-900" data-bulk-image-limit="">
              You can upload images and copy their links, but today&apos;s checks do not import a row that uses an image (a figure, image options or an image in the text): such rows are listed as not imported. Import text-only rows.
            </p>
            <div role="radiogroup" aria-label="Image kind" className="flex flex-wrap gap-2">
              <button type="button" role="radio" aria-checked={uploadFolder === "questions"} onClick={() => setUploadFolder("questions")} className={chipClass(uploadFolder === "questions")}>Question figures</button>
              <button type="button" role="radio" aria-checked={uploadFolder === "options"} onClick={() => setUploadFolder("options")} className={chipClass(uploadFolder === "options")}>Option images</button>
            </div>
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
              <p className="mt-2 text-[12.5px] text-fg-secondary">PNG, JPG, WebP or GIF, at most 1 MB each.</p>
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
                      <p className="text-[12.5px] text-fg-secondary">{item.status === "uploading" ? "Uploading…" : item.status === "failed" ? "Not uploaded — try again" : "Uploaded"}</p>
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

      {/* ============================== STEP 3 · CHECK & IMPORT CSV ============================== */}
      {activeTab === "csv" && (
        <div role="tabpanel" id="bi-panel-csv" aria-labelledby="bi-tab-csv" className="space-y-4">
          <StudioPanel className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-bold text-fg">Paste the CSV</h2>
              <button type="button" onClick={handleLoadSample} className={studioQuietAction}>Load a sample</button>
            </div>
            <textarea
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              aria-label="The CSV"
              placeholder="Paste the AI's CSV here (the first line is the header row)."
              className={`${studioControl} h-56 py-2 font-mono text-[12px]`}
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={handleValidateCsv} disabled={!csvText.trim()} className={studioQuietAction}>Check the CSV</button>
              <button type="button" onClick={handleResetCsv} className={studioQuietAction}>
                <RotateCcw aria-hidden="true" className="size-3.5" /> Start over
              </button>
            </div>
          </StudioPanel>

          {validationErrorsCount !== null && (
            <StudioPanel className="space-y-3" aria-live="polite">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-bold text-fg">
                  {parsedRows.length} row{parsedRows.length === 1 ? "" : "s"} · {validationErrorsCount} problem{validationErrorsCount === 1 ? "" : "s"}
                  {validationWarningsCount > 0 ? ` · ${validationWarningsCount} to look at` : ""}
                </h2>
                {validationErrorsCount === 0 && parsedRows.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setExamPreviewIndex(0);
                        setIsExamPreviewOpen(true);
                      }}
                      className={studioQuietAction}
                    >
                      Preview as student
                    </button>
                    <button type="button" onClick={handleImportToDatabase} disabled={isImporting} className={studioPrimaryAction}>
                      {isImporting ? "Importing…" : `Import ${parsedRows.length} as drafts`}
                    </button>
                  </div>
                )}
              </div>
              <ul className="max-h-56 space-y-1 overflow-y-auto text-[14px]" data-bulk-messages="">
                {validationMessages.map((msg, idx) => (
                  <li key={idx} className={msg.type === "ok" ? "text-success-800" : msg.type === "error" ? "text-danger-700" : "text-warning-800"}>
                    {msg.type === "ok" ? "✓ " : msg.type === "error" ? "✕ " : "! "}
                    {plainMessage(msg.text)}
                  </li>
                ))}
              </ul>
              {parsedRows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[36rem] border-collapse text-left text-[13px]">
                    <caption className="pb-1 text-left text-[11.5px] font-semibold uppercase tracking-[.08em] text-ink-500">First 5 rows</caption>
                    <thead className="border-b border-line text-fg-secondary">
                      <tr>
                        <th scope="col" className="px-2 py-1.5">#</th>
                        <th scope="col" className="px-2 py-1.5">Question</th>
                        <th scope="col" className="px-2 py-1.5">Answer</th>
                        <th scope="col" className="px-2 py-1.5">Difficulty</th>
                        <th scope="col" className="px-2 py-1.5">Topic</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parsedRows.slice(0, 5).map((row, idx) => (
                        <tr key={idx} className="border-b border-line last:border-0">
                          <td className="px-2 py-1.5 text-fg-secondary">{idx + 1}</td>
                          <td className="max-w-xs truncate px-2 py-1.5 text-fg">{row.question_text}</td>
                          <td className="px-2 py-1.5 font-semibold text-fg">{row.correct_answer}</td>
                          <td className="px-2 py-1.5 capitalize">{row.difficulty}</td>
                          <td className="px-2 py-1.5">{row.topic}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </StudioPanel>
          )}

          {isImporting && (
            <StudioPanel className="space-y-2" aria-live="polite">
              <p className="text-[14px] font-semibold text-fg">
                Importing… {importProgress.done} / {importProgress.total}
              </p>
              <div className="h-2 overflow-hidden rounded-none bg-ink-100" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={importProgress.pct} aria-label="Import progress">
                <div className="h-full bg-primary-700" style={{ width: `${importProgress.pct}%` }} />
              </div>
            </StudioPanel>
          )}

          {importLogs.length > 0 && (
            <StudioPanel className="space-y-2">
              {!isImporting && imported > 0 && <GoToReview count={imported} what={imported === 1 ? "question imported and" : "questions imported and"} />}
              <ul className="max-h-56 space-y-1 overflow-y-auto text-[14px]" data-bulk-log="">
                {importLogs.map((log, idx) => (
                  <li key={idx} className={log.type === "ok" ? "text-success-800" : "text-danger-700"}>
                    {plainMessage(log.message)}
                  </li>
                ))}
              </ul>
            </StudioPanel>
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
              questionImageUrl={currentPreviewQuestion.question_image || null}
              optionsType={(currentPreviewQuestion.options_type || "text").toLowerCase()}
              options={(["A", "B", "C", "D"] as const).map((key) => {
                const val = previewOptions[key];
                const isImg = typeof val === "string" && /^https?:\/\//.test(val) && (currentPreviewQuestion.options_type || "").toLowerCase() === "image";
                if (isImg) return { key, text: "", imageUrl: val };
                if (val && typeof val === "object") return { key, text: String((val as { text?: string }).text ?? ""), imageUrl: (val as { image?: string }).image };
                return { key, text: String(val ?? "") };
              })}
              selectedOption={null}
              correctOption={(currentPreviewQuestion.correct_answer || "").trim().toUpperCase() || undefined}
              mode="review"
            />
            {currentPreviewQuestion.explanation && (
              <div>
                <h3 className="text-[13px] font-semibold uppercase tracking-[.08em] text-ink-500">Explanation</h3>
                <p className="whitespace-pre-wrap text-[14px] text-fg">{currentPreviewQuestion.explanation}</p>
              </div>
            )}
          </div>
        )}
      </StudioDrawer>
    </div>
  );
}

/**
 * ADMIN-UX-11: the importer's messages in plain words (display only — the checks and their messages are unchanged).
 * Unknown messages are shown as they are.
 */
export function plainMessage(text: string): string {
  const rules: Array<[RegExp, string | ((...m: string[]) => string)]> = [
    [/^Row (\d+): question_text is empty$/, (_, n) => `Row ${n}: the question is empty.`],
    [/^Row (\d+): options missing A\/B\/C\/D keys$/, (_, n) => `Row ${n}: the options need A, B, C and D.`],
    [/^Row (\d+): options is not valid JSON — check double-quote escaping$/, (_, n) => `Row ${n}: the options could not be read — check the quotes ("" inside the cell).`],
    [/^Row (\d+): correct_answer "(.*)" must be A, B, C, or D$/, (_, n, v) => `Row ${n}: the answer "${v}" must be A, B, C or D.`],
    [/^Row (\d+): difficulty "(.*)" must be easy, medium, or hard$/, (_, n, v) => `Row ${n}: the difficulty "${v}" must be easy, medium or hard.`],
    [/^Row (\d+): category_id doesn't look like a standard UUID$/, (_, n) => `Row ${n}: the exam ID looks wrong — copy the prompt again.`],
    [/^Row (\d+): pattern_section_id doesn't look like a standard UUID$/, (_, n) => `Row ${n}: the section ID looks wrong — copy the prompt again.`],
    [/^Missing required columns: (.*)$/, (_, c) => `These columns are missing: ${c}.`],
    [/^All required columns found \((\d+) total columns\)$/, (_, c) => `All needed columns are there (${c} columns).`],
    [/^Unknown columns \(will be ignored\): (.*)$/, (_, c) => `These columns are not used and will be ignored: ${c}.`],
    [/^All (\d+) rows passed structural validation$/, (_, n) => `All ${n} rows look right.`],
    [/^Rows (\d+)–(\d+): (\d+) questions saved as DRAFT for review ✓$/, (_, a, b, n) => `Rows ${a}–${b}: ${n} imported as drafts.`],
    [/^Import Finished: (\d+) saved as DRAFT \(review & publish in Question Factory\), (\d+) rejected\.$/, (_, n, r) => `Done: ${n} imported as drafts, ${r} not imported.`],
  ];
  let out = text;
  for (const [re, to] of rules) {
    if (re.test(out)) {
      out = typeof to === "string" ? out.replace(re, to) : out.replace(re, to as (...m: string[]) => string);
      break;
    }
  }
  // server check messages inside "Rows a–b: n rejected — Row k: …" lines
  return out
    .replace(/Image fields are not accepted in QF-1: [^.;]*\.?/g, "it uses an image, and rows with images are not imported yet.")
    .replace(/(\w+): images are not accepted in QF-1\.?/g, "an image inside the text is not imported yet.")
    .replace(/explanationMd must be at least (\d+) characters\.?/g, "the explanation needs at least $1 characters.")
    .replace(/ rejected — /g, " not imported — ");
}
