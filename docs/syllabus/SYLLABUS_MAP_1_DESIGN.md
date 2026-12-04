# SYLLABUS-MAP-1: shared master tree + per-exam mapping (Phase A: inspection and design)

- **Date:** 2026-11-12.
- **Status:** Phase A **APPROVED by the owner (2026-11-12)**, with the answers in §4 and the additions marked "owner 2026-11-12". Design only: no code, no migrations and no DB writes. The DB was read once, in a read-only transaction that was rolled back, with masked output.
- **Next:** B1 starts only when the owner says "start B1".
- **Owner decision (locked):** lessons and outlines live **once** on the master tree (subject → topic → subtopic, exam-neutral). An exam intake declares only:
  - the pattern;
  - the master nodes it uses;
  - per-exam weightage;
  - truly new nodes, which go to a review queue.

  Non-written stages (PET, PST, Medical, DV) are **not** syllabus: they become a structured "Selection process" section on the exam info page. The design must scale to 50+ exams.
- **Trigger:** the SSC GD 2026 intake failed:
  - about 3,500 items against the 1,000 cap, because outline lines count as items;
  - 2 outlines were over 30 lines;
  - PET, PST, Medical and DV were entered as papers;
  - the English OR Hindi section cannot add up to the paper total.

---

## 1. Inspection findings

### 1.1 Intake today (SYLLABUS_INTAKE v3)

| Piece | Where | Facts |
|---|---|---|
| Contract and validator | `lib/syllabus/intake-contract.ts` | v3 / v3.1 / v3.2. Strict JSON: PAPER → SUBJECT → TOPIC → SUBTOPIC → CONCEPT; v2 still accepted.<br>Caps: `INTAKE_MAX_ITEMS = 1000`, `INTAKE_MAX_BYTES = 256 KB`, `INTAKE_OUTLINE_MAX = 30` lines per subtopic, 10 aliases, 50 headings.<br>**The cap counts every item at every level, and each outline line becomes one EXPANDED CONCEPT item** (v3.2, lines 366–371). That is why GD reached ~3,500.<br>Sum checks between subjects and the paper are **warnings** only (v3.1), and there is no notion of alternative sections. |
| Prompt | `lib/syllabus/intake-prompt.ts`, `lib/syllabus/syllabus-template-v3.ts` | One prompt asks the AI for the whole exam tree **including outlines**, so every exam re-sends the master content. |
| Matcher | `lib/syllabus/tree-matcher.ts` | Pure and deterministic, level by level under the matched parent. One normalization (`lib/taxonomy/normalize.ts` = `fn_taxonomy_normalize`). |
| Staging | migration 116 (`syllabus_intake_sessions`, `syllabus_intake_items`, `fn_syllabus_intake_create`); 124 INTAKE-ASSIST-1 | Each item gets a `match_status` (EXACT / ALIAS / CLOSE / NEW / NOT_APPLICABLE) and ≤ 3 candidates. The owner decides each item: LINK / ALIAS / APPROVE_NEW / IGNORE / **OUTLINE** (124), with bulk steps and undo (`fn_syllabus_intake_bulk`, `_bulk_undo`). Every decision is audited; the DB refuses EXACT / ALIAS claims that are not under the matched parent. |
| Import | `fn_syllabus_intake_import` (116, extended in 124) | Writes **one DRAFT** `exam_syllabus_versions` row: PAPER and SECTION nodes, a UNIT per topic, and mappings to master nodes. **OUTLINE items are written into the unit's `metadata.outlines[<subtopic node id>].items`** (per exam). |
| Review and publish | `app/(site)/admin/syllabus/intake/[id]`, `app/(site)/admin/syllabus/[id]`, `lib/syllabus/publish-impact.ts`, migration 125 PUBLISH-CONFIRM-SERVER | The existing editor publishes after a server-side confirmation that shows the impact. PUBLISHED versions are immutable (078 `SYLLABUS_IMMUTABLE`): they can only be archived. Only one PUBLISHED version per exam and cycle (`uq_exam_syllabus_one_published`). |
| Older map importer | `lib/syllabus/import-contract.ts` + `fn_syllabus_import_draft` (086, `docs/syllabus/IMPORT_CONTRACT.md`, contract v1) | Already imports **PAPER → SECTION → UNIT + unit → master topic mappings** and **never creates nodes**. It is the closest thing to the requested EXAM_MAP. |

### 1.2 Tables: the per-exam mapping already exists (reuse it, never build a parallel tree)

| Need | Existing table / column |
|---|---|
| Master nodes | `canonical_taxonomy_nodes`: SUBJECT / TOPIC / SUBTOPIC / CONCEPT. It has `name`, `name_hi`, `slug`, `hierarchy_path`, `display_order`, `is_active`, `is_internal` (122) and `metadata`, which holds `lesson_at_topic` (SEO-TOPIC-CANON-1), `content_source`, `merged_into` and `source`. The trigger `trg_guard_master_tree` (115) limits depth to 4 and refuses a name or alias that clashes with a sibling. |
| Aliases | `taxonomy_node_aliases` (115): `alias`, `normalized_alias`, `language` en/hi, `source` OWNER/INTAKE/IMPORT. Unique per node and normalized alias. |
| Lessons | `learning_documents.node_id` (119, NODE_LESSON) on master nodes; versions in `document_versions` (BLOCKS). |
| Exam map version | `exam_syllabus_versions`: `exam_id`, `exam_cycle_id`, `tier` (116), `version_number`, `status` DRAFT/PUBLISHED/ARCHIVED, `source_kind`, `metadata`, publish audit columns. |
| Exam pattern and weightage | `exam_syllabus_nodes`: `node_kind` PAPER / SECTION / UNIT (078); `raw_title`; `weightage_tier`; `expected_questions_min/max`; `required_cognitive_depth`; `metadata` (116), which holds `marks`, `avg_questions`, `duration_minutes`, `negative_marking`, `uncertain` and `outlines`. *(Corrected in B2: the `origin` / `avg_questions` / `duration_minutes` / `negative_marking` columns of 119 are on `syllabus_intake_items`, not on `exam_syllabus_nodes`.)* |
| Exam node → master | `exam_syllabus_canonical_mappings`: `canonical_node_id` + `canonical_node_type` TOPIC / SUBTOPIC / CONCEPT (116), `rollup_topic_id` / `topic_id`, `match_status`, `match_method`, `mapping_weight`, `candidate_matches`, `reviewed_by/at`. |
| Public read | `fn_exam_syllabus_read_model` (079 and later), `fn_exam_course_outline`: **PUBLISHED versions only**. Drafts are never visible to candidates. |
| SEO | Master URLs `/learn/<path>`, `/exams/<exam>/<path>` (`lib/learn/paths.ts`); `lesson_at_topic` 308 rules (`lib/learn/topic-canon.ts`). |

**Conclusion:** the model the owner chose is already the model in the database. The master tree holds the content, and `exam_syllabus_*` is each exam's map with its weightage. What is wrong is the **intake**: one contract mixes master content (outlines) with the exam map. And outlines are stored **per exam** (in unit metadata), not on the master.

### 1.3 How SSC CGL is stored (live read, 2026-11-12)

- **Master:** 4 subjects, 63 topics (4 of them internal catch-alls) and 147 subtopics, all active. **No duplicates:** no two active siblings share a normalized name, and no topic or subtopic name repeats across parents. There are 8 aliases (en, source INTAKE).
- **CGL map:** version 4, `tier-1`, PUBLISHED, from IMPORT. It has 1 PAPER, 4 SECTION and 59 UNIT nodes. Each unit has `weightage_tier`, `avg_questions` and `outlines`. There are **147 mappings, all to SUBTOPIC nodes (MANUALLY_MAPPED)**. Versions 1–3 are ARCHIVED.
- **Outlines:** **512 outline lines** are stored in CGL's unit metadata, keyed by master subtopic id. They are the only master content held per exam. The lesson generator reads them with `mustCoverFor()` (`services/lessons/lesson-authoring.service.ts:160`): PUBLISHED versions first, then DRAFTs.
- **Intake history:** one IMPORTED session (v3, 723 items).
- **SSC GD** (`ssc-gd-constable`, inactive) has one DRAFT version 1 (LEGACY_MIGRATION, 22 nodes).
- The 20 exams in `exams` are all inactive except `ssc-cgl`.

### 1.4 Exam info and hub data (for "Selection process")

- `exam_knowledge_documents` / `exam_doc_versions` (054) are the exam info modules. `services/exam-knowledge/exam-module-registry.ts` already defines the modules **"Selection Process & Recruitment Stages"** and **"Physical Standards & Medical Requirements"** (PET/PST). They are **prose** (MDX / blocks), not structured data.
- `exam_node_notes` (122, EXAM_NOTE template 127): per exam, per master node notes.
- `exam_categories` (128): hub tiles.
- `exam_cycles` (`cycle_year`, `status`): **has no metadata column**.
- There is no structured selection-stage data anywhere today.

### 1.5 Matching today

1. **Exact:** the normalized name or Hindi name under the matched parent.
2. **Alias:** a node alias, or an item alias equal to a node name.
3. **CLOSE:** bigram Dice ≥ 0.55, or every word of the shorter name in the longer; at most 3 **suggestions**.
4. **NEW:** no match.

Children of a non-matched item only get suggestions. **Nothing is ever auto-created:** an APPROVE_NEW is an explicit owner decision. There is no matching by slug or path.

---

## 2. Design

### A. Data model: the smallest change to existing tables

No new tree and no new exam tables. `exam_syllabus_versions`, `exam_syllabus_nodes` and `exam_syllabus_canonical_mappings` stay the per-exam map.

| # | Change | Why |
|---|---|---|
| A1 | **New table `taxonomy_node_outlines`**: `node_id` (PK, FK `canonical_taxonomy_nodes`, TOPIC / SUBTOPIC only), `items text[]` (1–30 lines, each 1–200 characters), `source` (MASTER_INTAKE / MIGRATED_FROM_EXAM / OWNER), `updated_at`, `updated_by`; RLS admin-only; written only by an audited `fn_` | Outlines live once on the master. JSON in `metadata` could not enforce the 30-line and line-length limits, and history goes to `admin_audit_logs`. *Alternative: `canonical_taxonomy_nodes.metadata.outline` (no table) — see Q2.* |
| A2 | **`exam_syllabus_nodes.choice_group text NULL`** (SECTION only; format `^[a-z0-9-]{1,40}$`) and `exam_syllabus_versions.metadata.choice_groups = { "<group>": { "pick": 1, "label": "Language" } }` | Alternatives such as "English OR Hindi". The validator sums the sections **outside** groups, plus **one** member per group (every member must have equal questions, marks and time). |
| A3 | **New table `exam_selection_stages`**: `exam_id`, `exam_cycle_id NULL`, `position`, `stage_kind` (CBT / WRITTEN / TYPING / SKILL / PET / PST / MEDICAL / DV / INTERVIEW / OTHER), `name`, `nature` (QUALIFYING / MERIT), `paper_node_ref NULL` (links the written stage to its PAPER), `details jsonb` (e.g. PET distances and times per gender, plain values), `status` DRAFT/PUBLISHED, published audit columns | A structured "Selection process" for the exam info page. It is cycle-specific but spans tiers, which is why it is not on the syllabus version. *Alternatives: Q4.* |
| A4 | `exam_syllabus_canonical_mappings`: **no change** | Already TOPIC / SUBTOPIC / CONCEPT, with `match_status`, `match_method` and `mapping_weight`. |
| A5 | `canonical_taxonomy_nodes`: **no change** | Slug, path, `name_hi`, aliases and `metadata` already exist. |

**Read path change (B3):** `mustCoverFor(node)` reads `taxonomy_node_outlines` **first**. It falls back to the unit `metadata.outlines` only until B3 has moved them, and the fallback is then removed.

### B. Two contracts (replacing v3 for new work; v3 stays readable for old sessions)

**B1. `MASTER_INTAKE v1`**: adds or extends master nodes. Chunked **per subject**.

```json
{ "contract": "MASTER_INTAKE", "contract_version": 1, "subject": "english-comprehension",
  "based_on": "SSC / Railways / Banking English syllabi 2023–2026",
  "nodes": [
    { "ref": "english-comprehension.antonyms", "name": "Antonyms", "level": "TOPIC" },
    { "ref": "english-comprehension.antonyms.opposite-word-meaning", "level": "SUBTOPIC",
      "outline": ["Direct antonyms", "Prefix antonyms (un-, in-, dis-)", "…"] },
    { "new": true, "parent_ref": "english-comprehension", "level": "TOPIC", "name": "Sentence Rearrangement",
      "name_hi": "वाक्य पुनर्व्यवस्था", "aliases": ["Para jumbles"],
      "subtopics": [{ "name": "PQRS Sequencing", "outline": ["…"] }] } ] }
```

- **Items = nodes** (≤ 1,000 per file). **Outline lines do not count as items.** They have **separate caps** (owner 2026-11-12):
  - ≤ 30 lines per node;
  - ≤ 200 characters per line;
  - **≤ 6,000 outline lines per file in total** (`MASTER_OUTLINE_LINES_MAX`);
  - and the file must stay ≤ 256 KB.

  Every cap is a hard error that names the node path and the count.
- **Idempotent upsert:**
  - Existing nodes are addressed by `ref` (the hierarchy path, i.e. the canonical slug path).
  - New nodes go through the matcher (§C) and become **review items**.
  - Re-running the same file changes nothing (outline equal → no-op; no duplicate node, because the slug is unique under the parent).
- A different outline for an existing node is a **review item** ("replace outline"), never a silent overwrite.

**B2. `EXAM_MAP v1`**: replaces SYLLABUS_INTAKE v3 for new exams. **No outlines, no lesson content.**

```json
{ "contract": "EXAM_MAP", "contract_version": 1, "exam": "ssc-gd-constable", "cycle_year": 2026, "tier": null,
  "based_on": "SSC GD Constable 2026 notice", "source_url": "https://…", "as_of": "2026-11-01",
  "papers": [{ "name": "Computer Based Examination", "questions": 80, "marks": 160, "duration_minutes": 60,
    "negative_marking": "0.25 per wrong answer",
    "choice_groups": [{ "id": "language", "label": "English or Hindi", "pick": 1 }],
    "sections": [
      { "name": "General Intelligence and Reasoning", "questions": 20, "marks": 40,
        "map": [{ "ref": "reasoning.analogy", "weightage_tier": "CORE", "avg_questions": 3 }, "…"] },
      { "name": "Elementary Mathematics", "questions": 20, "marks": 40, "map": ["…"] },
      { "name": "General Knowledge and General Awareness", "questions": 20, "marks": 40, "map": ["…"] },
      { "name": "English Language", "choice_group": "language", "questions": 20, "marks": 40, "map": ["…"] },
      { "name": "Hindi Language", "choice_group": "language", "questions": 20, "marks": 40,
        "map": [{ "new": true, "level": "TOPIC", "parent_ref": "hindi", "name": "संधि", "name_en": "Sandhi" }] } ] }],
  "selection_process": [
    { "stage": "CBT", "name": "Computer Based Examination", "nature": "MERIT", "paper": "Computer Based Examination" },
    { "stage": "PET", "name": "Physical Efficiency Test", "nature": "QUALIFYING",
      "details": { "male": "5 km in 24 minutes", "female": "1.6 km in 8.5 minutes" } },
    { "stage": "PST", "name": "Physical Standard Test", "nature": "QUALIFYING" },
    { "stage": "MEDICAL", "name": "Detailed Medical Examination", "nature": "QUALIFYING" },
    { "stage": "DV", "name": "Document Verification", "nature": "QUALIFYING" } ] }
```

- **Map entries:** `ref` (path), or `name` / `aliases` resolved by §C; plus per-exam `weightage_tier`, `avg_questions` and optional `origin`.
- **Unit grouping** is implied by the section, so one unit per mapped topic, as CGL does today.
- **`new: true` entries** are never created by the import. They become **master review items** (the same queue as MASTER_INTAKE), and their outlines come later through the master-gap prompt.
- **Hard validation errors** (no longer warnings):
  - (a) the sections outside groups plus one member per group must sum to the paper's questions and marks;
  - (b) every member of a group must have equal questions, marks and time;
  - (c) a `stage` of PET / PST / MEDICAL / DV / INTERVIEW / TYPING / SKILL **must not** appear as a paper;
  - (d) a `paper` must have ≥ 1 section with ≥ 1 map entry;
  - (e) any `outline` key is an error ("outlines belong to MASTER_INTAKE");
  - (f) the Σ `avg_questions` of a section stays within ±20 % of its questions. This one is a warning.
- **Items = sections + map entries** (≤ 1,000). A large exam is far below the cap: GD is about 4 sections × 25 entries.

### C. Matching rules (`lib/syllabus/tree-matcher.ts`, extended, still pure)

1. **`ref` / path:** an exact `hierarchy_path` among active nodes → linked. A `ref` to an inactive or merged node → follow `metadata.merged_into` once, else a review item.
2. **Exact:** the normalized name or `name_hi` under the matched parent → linked.
3. **Alias:** the node alias (en / hi), or an item alias equal to a node name → linked.
4. **Fuzzy:** at most 3 **suggestions** (the existing CLOSE rule, threshold 0.55, plus "words contained"). Never linked automatically and **never created on fuzzy**. The admin confirms in review.
5. **Unknown** (nothing similar, or `new: true`) → a "NEW" **review item**. Never a silent create.

The scope stays "under the matched parent". An EXAM_MAP entry's parent is the master **subject** of its section, which the reviewer confirms once per section.

### D. Review UX in admin (reuse `/admin/syllabus/intake/[id]`)

- **Map preview** per section: counts by state and colour (`matched by ref`, `matched`, `alias-matched`, `suggested`, `new`), then a list. A suggested item shows its ≤ 3 candidates with the path and current lesson state (from `listNodeLessonStatus`).
- **Pattern panel:** papers and sections with their sums; choice groups shown as "English **or** Hindi (pick 1)"; the sum check is green or red and blocks import while red.
- **Per-exam weightage edit:** `weightage_tier` and `avg_questions` per map entry, inline. This is the exam's own data and never touches the master.
- **New nodes:** routed to the **master review queue** (one queue for both contracts). Approving one creates the master node through the existing audited path (`fn_syllabus_intake_decide` APPROVE_NEW); the outline can follow via MASTER_INTAKE.
- **Selection process panel:** the stages in order with qualifying or merit, and a preview of the exam-info section.
- **Import then publish:** "Create draft map" writes a DRAFT version, and publish uses the existing PUBLISH-CONFIRM-SERVER impact screen. **Drafts are never visible to candidates:** public reads use PUBLISHED only (`fn_exam_syllabus_read_model`), and the selection stages are published with the version (status DRAFT → PUBLISHED).

### E. Migrating existing CGL data (no data loss, no duplicates, URLs unchanged)

1. **Nothing in the CGL map changes.** Version 4 stays PUBLISHED (it is immutable anyway), with the same nodes, mappings and weightage.
2. **Copy the outlines to the master:** the 512 lines in the CGL unit `metadata.outlines[<subtopic id>]` are copied to `taxonomy_node_outlines(<subtopic id>)`, de-duplicated and in order, ≤ 30 per node, with source `MIGRATED_FROM_EXAM`. It is one audited `fn_`, idempotent: a second run is a no-op.
   - Before: backup, dry-run and a count check (Σ lines per node equal before and after).
   - The CGL unit metadata is **left as is**: no edit of published content.
3. **Read-path switch:** `mustCoverFor` reads the master outline first. A gate proves that the lesson prompt for every CGL subtopic is byte-identical before and after.
4. **URLs and SEO:** untouched. No master node is renamed, moved or created, and the `lesson_at_topic` 308 rules are unchanged. The SEO-TOPIC-CANON-1 gate stays green.
5. The legacy unit-metadata fallback is removed one release after B3 is verified in production.

### F. Generation prompts

**F1. "Master gap" prompt** (input: the subject's current master list = paths + names + aliases + whether it has an outline; output: MASTER_INTAKE v1 only):

> You are given the CURRENT master list for one subject. Output ONLY what is missing: new topics or subtopics that competitive exams such as SSC, Banking and Railways actually ask, and outlines for listed nodes that have none. Never repeat a listed node, never rename one, never output an exam name, pattern, marks or weightage. Each outline ≤ 30 short lines, exam-neutral. If a candidate node is a synonym of a listed one, output it as an alias of that node, not as a new node.

**F2. "Exam map" prompt** (input: the exam notice + the master path list; output: EXAM_MAP v1 only):

> Declare the exam's pattern (papers, sections, questions, marks, time, negative marking), map every section to master nodes by their path, and give per-exam weightage_tier and avg_questions. Do NOT write outlines or lesson content. Use `new: true` only when no listed node covers the item. List physical, medical and document stages under selection_process, never as papers. Sections that a candidate chooses between share one choice_group.

**Negative examples (the GD failure), included in F2:**
- ✗ `{"papers":[{"name":"Physical Efficiency Test (PET)", …}]}` → ✓ a `selection_process` stage `PET`, `QUALIFYING`.
- ✗ `{"name":"English/Hindi","questions":20}` combined, or English 20 **and** Hindi 20 summed to 100 → ✓ two sections in `choice_group: "language"`, which sum to 80.
- ✗ a subtopic with a 45-line `outline` inside the exam map → ✓ no outline in EXAM_MAP; the master-gap prompt writes ≤ 30 lines once.
- ✗ re-sending all of English with outlines for every exam (≈ 3,500 items) → ✓ `ref`s to existing master paths (≈ 100 items).

### G. Phase plan

Rules for every phase:
- Each phase has its own branch and runs the offline list; nothing ships without the owner's "release".
- **Migrations (owner 2026-11-12):** written and tested **locally** (dry-run, rollback script, live gates with `--pre`). They are **applied only per `docs/database/MIGRATION_RUNBOOK.md`, with the owner present**: backup, one TLS check, dry-run, apply via the runner, verify, ledger.
- No phase starts until the owner says so, starting with "start B1".

| Phase | Scope | Tests (offline + live, negative controls) |
|---|---|---|
| **B1** schema + validators | Migration: `taxonomy_node_outlines` + `fn_taxonomy_outline_set` (audited, admin); `exam_syllabus_nodes.choice_group`; `exam_selection_stages` + `fn_selection_stages_*`; RLS; SECDEF allow-list. Validators: `lib/syllabus/master-intake-contract.ts`, `lib/syllabus/exam-map-contract.ts` (pure). **Separate outline caps:** ≤ 30 lines per node and ≤ 6,000 outline lines per file, neither counted as items. | Valid and invalid fixtures for each rule; outline caps (30 lines per node passes, 31 fails; 6,000 lines per file passes, 6,001 fails; 1,000 nodes with 6,000 lines passes); choice-group sums (pass; fail when the members differ; fail when summed twice); stage-as-paper refused; outline in EXAM_MAP refused; outline > 30 lines refused; item counting (outline lines are not items); the existing v3 validator unchanged; live RLS (student and staff denied, admin allowed); **unrelated tables unchanged** (taxonomy-link snapshot, CA-1 L-01). |
| **B2** importer + review UI | `fn_master_intake_*` and `fn_exam_map_*` on the existing session/item tables (a new `contract` column) or a sibling session kind; the matcher ref step; map preview, weightage edit, selection panel; publish via 125. | **Idempotency:** the same file twice gives 0 new rows. **Duplicate run** in parallel: one wins, no duplicate node (unique slug). **Alias match** links. **Fuzzy never auto-creates:** a CLOSE item stays undecided and the import is refused until it is decided. `new` creates a node only on APPROVE_NEW. **Drafts isolated:** an anon or student read of a DRAFT map or selection stages returns nothing. Every decision has an audit row. |
| **B3** CGL migration | Two steps in this order (owner 2026-11-12):<br>(1) **copy** the outlines → `taxonomy_node_outlines` (§E), applied and verified in production;<br>(2) **only then** the `mustCoverFor` reader switch, released separately.<br>**Hard stop:** if any of the 147 CGL subtopic lesson prompts is not byte-identical before and after the switch, stop and report; nothing is switched. | Line counts before = after per node; the lesson prompt byte-identical for all 147 subtopics; CGL v4 rows unchanged (hash of the nodes and mappings); a second run is a no-op; SEO-TOPIC-CANON-1 and the sitemap unchanged; backup + dry-run first. |
| **TAXONOMY-HINDI-1** (between B3 and B4, owner 2026-11-12) | The Hindi master subject and its topics and subtopics, through MASTER_INTAKE v1 (F1 prompt) and owner review in the master queue; outlines ≤ 30 lines. No exam data. Backlog entry TAXONOMY-HINDI-1 closes here. | One subject, idempotent re-run; no clash with English topic names (language-scoped parent); `name_hi` present; master gap re-run returns nothing new; no CGL or English node changed. |
| **B4** GD import | F2 for GD 2026 (the Hindi subject already exists from TAXONOMY-HINDI-1); review; publish; selection stages on the exam info page. | Pattern sums with the language group (80 Q / 160 marks); PET/PST/Medical/DV only as stages; the GD map refs resolve to CGL's shared nodes (no duplicate English topics); the exam-info section renders the stages; the CGL map and lessons unchanged. |

### H. B2 as built (2026-11-15; branch `feat/syllabus-map-b2`, migration 139, not applied)

- **A sibling session kind, not v3:** new staging tables `syllabus_map_sessions` / `syllabus_map_items` and `fn_syllabus_map_*` functions. The v3 intake tables, functions, service and UI are unchanged and keep working (gate M-1c proves the v3 function definitions are identical before and after 139). It writes into the same exam-map tables and master tree, and uses the same audited helpers.
- **Matching** (`lib/syllabus/map-matcher.ts`, pure; the same normalization and similarity rule as v3):
  - path → `EXACT_REF`; name → `EXACT`; alias → `ALIAS`. These are linked at create time and **re-checked by the database**; a forged claim fails with 22023.
  - Two or more exact or alias hits → `CLOSE`. A similar name → `CLOSE`. Nothing → `NEW`. A missing path → `UNKNOWN_REF`.
  - Every non-exact item stays **undecided**. Nothing is linked or created from a fuzzy match.
- **Decisions:** `LINK` (to a suggestion, or a master path the owner types), `APPROVE_NEW` (only a proposed item: `kind = NEW`, enforced in the function **and** by `chk_map_item_parent`; admin only), `IGNORE`.
  - An outline that differs from the master's needs `REPLACE` / `KEEP`.
  - The per-exam weightage can be edited under review.
- **Idempotent:** the same file (contract + sha256 of its JSON) returns the session already under review, with 0 new rows. A unique index stops a parallel duplicate. After import, the same file is refused.
- **Import, MASTER_INTAKE:**
  - outlines through `fn_taxonomy_outline_set` (138);
  - aliases through `fn_taxonomy_add_alias`;
  - a Hindi name only where the node has none.
- **Import, EXAM_MAP:** one DRAFT version:
  - PAPER and SECTION nodes (with `choice_group`); time, marks and negative marking in node metadata, as v3 does;
  - **one UNIT per master TOPIC** (Q1), in first-appearance order, mapped to the subtopics the file names (else the topic);
  - the unit's weightage: the topic entry's tier, else the best of its subtopics; `avg_questions`: the topic entry's, else the sum of its subtopics';
  - the selection stages saved as a DRAFT set.
- **Publishing:** the syllabus draft is published from the existing editor (PUBLISH-CONFIRM-SERVER). The stages have their own "Publish the selection process" button on the review page. Drafts are never visible to candidates (M-7c).
- **Types:** typed client. During the build the service read through the quarantine client `TYPES-1:C-SYLLABUS-MAP-B2`; at the B2 release (139 applied 2026-11-14, `npm run db:types`) the quarantine and its register entry were removed. Nullable RPC arguments go through `sqlNullArg`, jsonb results through `rpcJsonObject` (`lib/supabase/rpc.ts`).
- **Admin:** `/admin/syllabus/map` (paste, recent files) and `/admin/syllabus/map/[id]` (review). Both are admin-only routes (nav `ADMIN_ONLY_ROUTES`, SEC-1C). The Syllabus area has a "Master & exam maps" tab.
- **Samples** for the generation prompts: `data/syllabus-map/master-intake.sample.json` and `data/syllabus-map/exam-map.sample.json`. Both are valid, warning-free and used by the gates. The exam sample uses the inactive `qa-syllabus-test` exam and a "History or Geography" choice group, because "English or Hindi" needs the Hindi subject (TAXONOMY-HINDI-1).
- **Tests:**
  - offline `scripts/test_syllabus_map_b2.cjs` (6 tests);
  - DB gate `scripts/live/test_syllabus_map_b2.cjs` (29 checks);
  - the full LOCAL_PG_TEST cycle (`--pre`, apply, rollback, strict compare, re-apply), plus 6 negative controls that each fail their check:
    - no claim re-check;
    - import while undecided;
    - creating any kind of item;
    - no idempotency;
    - stages published at import;
    - fuzzy matches linked automatically.

### I. B3 step 1: the copy, APPLIED 2026-12-03 (data change ledger)

| Field | Value |
|---|---|
| What | the CGL unit outlines copied to `taxonomy_node_outlines` — **147 SUBTOPIC nodes, 512 lines**, each node equal to the lesson-prompt reader's MUST COVER lines (same order) |
| Tool | `scripts/content/syllabus-map-b3-copy-outlines.cjs --apply` (commit 2c25a04 + this release); through the audited `fn_taxonomy_outline_set` (138); no migration, no reader change. Script + its gate SYLLABUS-MAP-B3-COPY retired 2026-12-04 (MUSTCOVER-FALLBACK-REMOVAL; one-time copy done, see git history) |
| Actor / source | system actor: actor id NULL, `system:syllabus-map-b3` (never a person); source `MIGRATED_FROM_EXAM`; 147 `TAXONOMY_OUTLINE_SET` audit rows |
| Provenance | every node from ssc-cgl PUBLISHED `ce6d9fd3-27e3-486f-ae76-016571afe6b7`; per node in `docs/syllabus/provenance/syllabus-map-b3-copy-2026-12-03.json` (the table has no source column yet: backlog OUTLINE-SOURCE-REF) |
| Safety | backup `pre-b3-copy-2026-12-03T12-47-49-resilient` (190 tables, verified 100%); TLS OK; CI idle; a rolled-back dry run first (all PASS, 0 rows left) |
| Checks at apply | C-1…C-7 all PASS: plan; 147 / 147 written; rows equal the reader; 147 audit rows; rerun = 0 changes; CGL + GD versions, units (incl. `metadata.outlines`), mappings, master nodes and aliases hash the same; GD DRAFT untouched; the reader unchanged |
| Recheck after commit | separate session: 147 rows / 512 lines, all `MIGRATED_FROM_EXAM` + the system actor; 147 / 147 equal to the reader; a rerun in a rolled-back transaction changed 0 of 147 |
| Not in the migration ledger | `schema_migration_ledger` is keyed by migration file (and read by the runner and the live gates); a data change is recorded here instead |
| Next | the reader switch, a SEPARATE release with the byte-identical hard-stop gate |

### J. B3 step 2: the reader switch (code only, no migration; 2026-12-03)

- `mustCoverFor` (`services/lessons/lesson-authoring.service.ts`) reads the node's master outline
  (`taxonomy_node_outlines`) first. No master row, or a failed read → `mustCoverFromUnits`, the old reader with its body
  unchanged (sha256 pinned by INTAKE-ASSIST-1 L-01). Same de-duplication and 50-line cap.
- Hard stop **SYLLABUS-MAP-B3-READER-LIVE** (read only): the real generator renders the full LESSON prompt for all 147
  nodes with the PRE reader and the POST reader → **147 / 147 byte-identical**, POST took the master row for 147 / 147.
  Negative controls through a proxy client: one line altered → differs; the row removed → the fallback is identical;
  lines reordered → differs. Local run 2026-12-03, CI idle: 9 / 9.
- Next: the single-source migration (no more writes to unit `metadata.outlines`: trigger + writers W1–W3; the editor's
  count labelled "legacy copy" in code, owner (a)), then the fallback removal one release later, then MUSTCOVER-HEADING.

### J2. SINGLE-SOURCE: migration 153 (built 2026-12-03; APPLIED 2026-12-03 22:02 IST)

**Ledger:** `20261203000153_single_source_outlines.sql` APPLIED 2026-12-03 22:02 IST via `scripts/db/apply-migration.cjs`
(sha256 8a3631793b0f983b…), backup `pre-153-apply-2026-12-03T16-23-04-resilient` (190 tables, 17,785 rows, verified
100%); TLS clean, CI idle. Post-apply gates, all green locally: SINGLE-SOURCE-LIVE, SYLLABUS-MAP-B3-READER-LIVE (147 / 147
byte-identical), INTAKE-ASSIST-1-LIVE (E-2 post-153 branch), CA1-TAXONOMY-LIVE, CA2-INTAKE-LIVE, PUBLISH-CONFIRM-LIVE,
SYLLABUS-MAP-B1-LIVE, SYLLABUS-MAP-B2-LIVE, SECDEF-RATCHET, SECDEF-S2-1. Master outlines 147 rows / 512 lines before and
after.

- Guard trigger `trg_guard_exam_syllabus_nodes_no_outlines` on `exam_syllabus_nodes`: a new or changed
  `metadata.outlines` is refused (22023); unchanged / removed passes. W1 (the closed v3 import) is left to the trigger
  (owner decision 1): with outline lines it is refused, without them it imports.
- W2 `fn_syllabus_create_draft` / W3 `fn_syllabus__repointed_draft`: copies keep metadata minus `outlines`.
- `fn_taxonomy_merge_nodes` (owner decisions 2 + 3): the master outline is handled before the source is retired.
  Different outlines → P0001 naming both nodes and how to resolve; source only → moved through the audited
  `fn_taxonomy_outline_set`; the same lines → kept. Before 153 the generic step-5 re-point already moved the row
  (unaudited) or failed with a generic unique-key message; step 5 now skips the outline table.
- Editor count labelled `legacy_outline_lines` (owner (a), code only). Gates SINGLE-SOURCE (offline) and
  SINGLE-SOURCE-LIVE; INTAKE-ASSIST-1-LIVE E-2 has the post-153 branch. No SECURITY DEFINER / allow-list change.
- Then MUSTCOVER-FALLBACK-REMOVAL (a failed master read must raise; owner rule), then MUSTCOVER-HEADING.

### K. Decision #87 compliance: what B4 must include (owner, 2026-12-03, Step 0b PASS)

1. **Rule 2 (an exam shows only its own nodes):** the GD map links at subtopic level; a gate: an exam's course lessons ⊆
   its mapped nodes (+ their CONCEPT children).
2. **Rule 4 ("Used by"):** each outline-conflict row lists the exams that use the node — mappings on the node AND on its
   ancestors, PUBLISHED and DRAFT versions ("Used by: SSC CGL (published), SSC GD (draft)").
3. **Rule 5 (per-exam order):** a nullable `position` on `exam_syllabus_canonical_mappings`, set by the EXAM_MAP import;
   the course orders by the exam's unit order and `position`, falling back to the master order.
4. **Cross-exam isolation:** Step 0 of B4 reports how SSC CGL's PUBLISHED version maps today (count of L2 topic-level vs
   L3 subtopic-level mappings). Gate: adding GD's NEW master subtopics must not change the CGL course — the CGL course
   outline + lesson list hash identical before / after the B4 import, both in the rolled-back run and after apply. If CGL
   has topic-level mappings that would absorb new subtopics, B4 stops and proposes the fix (explicit subtopic mappings for
   CGL, or a course-rule change) before anything is written.

## 3. Risks

1. **Shared-outline conflicts:** a second exam may want a different outline for the same master node. Owner rule: the master outline is a superset that serves the deepest exam; differences go to EXAM_NOTE. The review shows a "replace outline" diff.
2. **Fuzzy over-matching:** "Analogy" (reasoning) versus "Analogy" (verbal) under the wrong subject. The parent scope (the section's subject) and owner confirmation prevent this; there are no auto-links.
3. **Hindi subject:** GD needs a Hindi master subject before B4. This is now its own phase, TAXONOMY-HINDI-1, between B3 and B4, with owner review.
4. **Migration read-path:** if the switch shipped before the copy, lesson prompts would lose their MUST COVER lines. Mitigation: B3 copies first (verified in production), switches the reader second, and stops unless all 147 CGL lesson prompts are byte-identical. The fallback stays for one release.
5. **Selection-stage details** (PET numbers by gender) are legal-sensitive facts from the notice. Mark them `uncertain` when unsure, and show the source and as-of date on the page.
6. **The v3 contract stays for old sessions only.** New intakes of v3 should be refused in the UI after B2, so no two contracts are used for new work. **Done 2026-12-03 (SYLLABUS-V3-CLOSE):** the server action and the service refuse a new v2 / v3 intake (`INTAKE_NEW_CLOSED`, `lib/syllabus/intake-types.ts`); `/admin/syllabus/intake` shows a notice + a link to `/admin/syllabus/map` and the existing intakes, which still review and import; no migration (gate SYLLABUS-V3-CLOSE).

## 4. Owner decisions (2026-11-12, all answered)

| # | Question | Answer |
|---|---|---|
| Q1 | Units for a new exam's paper | **One unit per mapped master TOPIC**, subtopics mapped under it (as CGL) |
| Q2 | Storage for master outlines | **New table `taxonomy_node_outlines`** |
| Q3 | Choice groups | **Column `exam_syllabus_nodes.choice_group`** + version `metadata.choice_groups` |
| Q4 | Home for the selection process | **New table `exam_selection_stages`** |
| Q5 | Who approves a NEW master node | **Admin only**, in the master queue |
| Q6 | CGL unit `metadata.outlines` after B3 | **Keep it; stop reading it** (fallback removed after one release) |
| Q7 | SSC GD English / Hindi | **Choose one** (`choice_group`, pick 1) |
| Q8 | MASTER_INTAKE chunking | **One file per subject** |

**Additions (owner 2026-11-12):**
- B1 gets separate outline caps (≤ 30 lines per node, ≤ 6,000 per file).
- B3 copies before the reader switch and stops unless the prompts are byte-identical.
- TAXONOMY-HINDI-1 runs between B3 and B4.
- Migrations are written and tested locally and applied only per MIGRATION_RUNBOOK, with the owner present.
