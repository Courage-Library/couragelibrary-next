/**
 * GATE-SCOPE-SWEEP (architect 2026-10-29) — self-owned QA course fixtures for the live gates. Every helper runs INSIDE the
 * caller's open, rolled-back live transaction (safeBegin / withLiveTransaction); nothing here commits. The owner publishes
 * real lessons, questions and syllabi in the same database, so a gate never picks "a real published topic / lesson /
 * course": it builds its own and asserts on exactly that.
 *   qaTopic(q, qaTopicId, slug, name)          → a TOPIC under the QA lesson topic's SUBJECT (metadata.source = QA_FIXTURE)
 *   publishNodeLesson(svc, node, example, by)  → a node lesson document with a PUBLISHED English version
 *   publishNodeLessons(svc, [[node, example]], by) → the same for several nodes in 3 calls; document ids in the same order
 *   publishQaSyllabus(q, examId, topicIds, tag, { tier, draft })
 *                                              → a PUBLISHED (or, with draft: true, a DRAFT) syllabus version of the QA exam
 *                                                 mapping exactly those topics (one SECTION → one UNIT per topic, MANUALLY_MAPPED)
 *   publishQaQuestion(q, topicId, actorId, tag, { examId, language }?) → a QA question PUBLISHED through the official path (import
 *                                                 draft → IN_REVIEW → APPROVED with the review checklist → fn_publish_question_version);
 *                                                 language 'en' (default) or 'hi' (MOCK-MEDIUM: a Hindi-medium fixture)
 *   readModelCountingAllExams(q)                → EXAM-QUESTION-LINK-1 negative control: re-creates fn_exam_syllabus_read_model
 *                                                 WITHOUT the 159 exam filter (it then counts every exam's questions)
 *   qaExamLogo(q, examId)                       → EXAM-LOGO-1 (126): the QA exam gets a logo OVERRIDE (a launch needs a
 *                                                 logo) — never the real conducting body's logo
 * `q(sql, params)` returns rows (postgres connection); `svc(sql, params)` returns { ok, rows | msg } as service_role.
 */
async function qaTopic(q, qaTopicId, slug, name) {
  const [t] = await q(`insert into public.canonical_taxonomy_nodes (parent_id, node_type, name, slug, metadata)
      select root_subject_id, 'TOPIC', $2, $3, '{"source":"QA_FIXTURE"}'::jsonb from public.canonical_taxonomy_nodes where id = $1
      returning id`, [qaTopicId, name, slug]);
  if (!t) throw new Error('QA fixture: the QA lesson topic is missing');
  return t.id;
}

async function publishNodeLesson(svc, node, example, by) {
  const d = await svc(`select public.fn_lesson_create_node_document($1, 'FREE', null, $2) r`, [node, by]);
  if (!d.ok) throw new Error(`QA fixture node document: ${d.msg}`);
  const s = await svc(`select public.fn_lesson_save_draft($1, 'en', $2::jsonb, $3::jsonb, 'AI_ASSISTED', null, $4) r`,
    [d.rows[0].r.document_id, JSON.stringify(example.meta), JSON.stringify(example.blocks), by]);
  if (!s.ok) throw new Error(`QA fixture draft: ${s.msg}`);
  const p = await svc(`select public.fn_lesson_publish($1, null, $2)`, [s.rows[0].r.version_id, by]);
  if (!p.ok) throw new Error(`QA fixture publish: ${p.msg}`);
  return d.rows[0].r.document_id;
}

/** E1-LIVE-TIME-CAP (2026-12-16): publishNodeLesson for several nodes — the same three functions and arguments per node, each
 *  stage for all nodes in one statement (3 calls instead of 3 per node). Returns the document ids in the order of the list. */
async function publishNodeLessons(svc, list, by) {
  const stage = async (what, s, p) => {
    const r = await svc(s, p);
    if (!r.ok) throw new Error(`QA fixture ${what}: ${r.msg}`);
    if (r.rows.length !== list.length) throw new Error(`QA fixture ${what}: ${r.rows.length} of ${list.length}`);
    return r.rows.sort((a, b) => a.i - b.i).map((x) => x.r);
  };
  const docs = (await stage('node document', `select x.i::int i, public.fn_lesson_create_node_document(x.node, 'FREE', null, $2) r
      from unnest($1::uuid[]) with ordinality x(node, i)`, [list.map(([node]) => node), by])).map((r) => r.document_id);
  const versions = (await stage('draft', `select x.i::int i, public.fn_lesson_save_draft(x.doc, 'en', ($2::jsonb) -> (x.i::int - 1) -> 'meta', ($2::jsonb) -> (x.i::int - 1) -> 'blocks', 'AI_ASSISTED', null, $3) r
      from unnest($1::uuid[]) with ordinality x(doc, i)`, [docs, JSON.stringify(list.map(([, ex]) => ({ meta: ex.meta, blocks: ex.blocks }))), by])).map((r) => r.version_id);
  await stage('publish', `select x.i::int i, public.fn_lesson_publish(x.version, null, $2) r from unnest($1::uuid[]) with ordinality x(version, i)`, [versions, by]);
  return docs;
}

async function publishQaSyllabus(q, examId, topicIds, tag = 'qa-fixture', { tier = null, draft = false } = {}) {
  const [v] = await q(`insert into public.exam_syllabus_versions (exam_id, version_tag, version_number, status, tier)
      values ($1, $2, (select coalesce(max(version_number), 0) + 1 from public.exam_syllabus_versions where exam_id = $1), 'DRAFT', $3) returning id`, [examId, tag, tier]);
  const [sec] = await q(`select public.fn_syllabus__insert_node($1, null, 'SECTION', 'QA fixture section', null, 1, null, null, null, null, true) id`, [v.id]);
  let order = 1;
  for (const topic of topicIds) {
    const [unit] = await q(`select public.fn_syllabus__insert_node($1, $2, 'UNIT', $3, null, $4, null, null, null, null, true) id`, [v.id, sec.id, `QA fixture unit ${order}`, order]);
    await q(`insert into public.exam_syllabus_canonical_mappings (syllabus_node_id, canonical_node_id, match_status, match_confidence, match_method)
        values ($1, $2, 'MANUALLY_MAPPED', 1.00, 'MANUAL')`, [unit.id, topic]);
    order++;
  }
  if (!draft) await q(`update public.exam_syllabus_versions set status = 'PUBLISHED', is_active = true, published_at = now() where id = $1`, [v.id]);
  return v.id;
}

const REVIEW_CHECKLIST = JSON.stringify({ correct_key_verified: true, explanation_correct: true, no_ambiguity: true, topic_correct: true, difficulty_sensible: true, provenance_verified: true });
/** the one QA fixture question shape (publishQaQuestion and the batched publishQaQuestions share it) */
const qaQuestionItem = (ref, tag, language) => ({ client_ref: ref, stem: `${tag} QA fixture question stem for the live gate`, difficulty: 'medium', language,
  options: [{ key: 'A', text: 'alpha' }, { key: 'B', text: 'beta' }, { key: 'C', text: 'gamma' }, { key: 'D', text: 'delta' }],
  correct_key: 'B', explanation_md: 'Option B is correct by the fixture rule; option A is the trap.', source_type: 'ORIGINAL',
  authoring_metadata: { clientRef: ref, sourceType: 'ORIGINAL', distractorRationale: { A: 'trap' } } });

async function publishQaQuestion(q, topicId, actorId, tag, { examId = null, language = 'en' } = {}) {
  // EXAM-QUESTION-LINK-1 (158): every question belongs to ONE exam — a QA fixture question belongs to the internal QA exam
  // (allowed for QA_FIXTURE topics only). Before 158 is applied the old import takes no exam (schema-aware, both work).
  const [{ has }] = await q(`select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'questions' and column_name = 'exam_id') has`);
  // MOCK-SAFETY-1: { examId } puts the QA fixture question on another exam (a QA_FIXTURE topic is allowed on any exam)
  const qaExam = has ? (examId ? { id: examId } : (await q(`select id from public.exams where slug = 'qa-syllabus-test'`))[0]) : null;
  if (has && !qaExam) throw new Error('publishQaQuestion: the QA exam (qa-syllabus-test) is missing');
  const [{ r }] = await q(`select public.fn_import_question_drafts($1::jsonb, $2::uuid) r`, [JSON.stringify({
    origin: 'AI_EXTERNAL', contract_version: 'CL-QUESTION-AUTHOR-v1.0', context_hash: 'f'.repeat(64), target_topic_id: topicId,
    ...(qaExam ? { target_exam_id: qaExam.id } : {}),
    items: [qaQuestionItem('qa1', tag, language)],
  }), actorId]);
  const v = r.items[0].version_id;
  await q(`select public.fn_transition_question_version($1, 'IN_REVIEW', $2, null, null)`, [v, actorId]);
  await q(`select public.fn_transition_question_version($1, 'APPROVED', $2, null, $3::jsonb)`, [v, actorId, REVIEW_CHECKLIST]);
  await q(`select public.fn_publish_question_version($1, $2)`, [v, actorId]);
  return r.items[0].question_id;
}

/** GATE-SPEED (2026-12-10): publishQaQuestion for up to 25 questions on ONE topic + exam in 5 round trips (was 5 each):
 *  the same item shape, ONE import batch, then each review stage for all versions in one statement (the same functions,
 *  actor and checklist). Returns [{ qid, vid }] in the order of tags. Exam required (158 applied). */
async function publishQaQuestions(q, topicId, actorId, tags, { examId = null, language = 'en' } = {}) {
  if (!tags.length || tags.length > 25) throw new Error(`publishQaQuestions: ${tags.length} tags (1-25)`);
  const exam = examId || (await q(`select id::text id from public.exams where slug = 'qa-syllabus-test'`))[0]?.id;
  if (!exam) throw new Error('publishQaQuestions: the QA exam (qa-syllabus-test) is missing');
  const [{ r }] = await q(`select public.fn_import_question_drafts($1::jsonb, $2::uuid) r`, [JSON.stringify({
    origin: 'AI_EXTERNAL', contract_version: 'CL-QUESTION-AUTHOR-v1.0', context_hash: 'f'.repeat(64), target_topic_id: topicId,
    target_exam_id: exam, items: tags.map((t, i) => qaQuestionItem(`qa${i + 1}`, t, language)),
  }), actorId]);
  const byRef = Object.fromEntries(r.items.map((x) => [x.client_ref, x]));
  const out = tags.map((_, i) => ({ qid: String(byRef[`qa${i + 1}`].question_id), vid: String(byRef[`qa${i + 1}`].version_id) }));
  const vids = out.map((x) => x.vid);
  await q(`select count(public.fn_transition_question_version(v, 'IN_REVIEW', $2, null, null)) from unnest($1::uuid[]) v`, [vids, actorId]);
  await q(`select count(public.fn_transition_question_version(v, 'APPROVED', $2, null, $3::jsonb)) from unnest($1::uuid[]) v`, [vids, actorId, REVIEW_CHECKLIST]);
  await q(`select count(public.fn_publish_question_version(v, $2)) from unnest($1::uuid[]) v`, [vids, actorId]);
  return out;
}

/** EXAM-QUESTION-LINK-1 (159) negative control — inside the caller's rolled-back transaction, owner role: the read model
 *  as it would be if it counted every exam's questions (both `q.exam_id = p_exam_id` filters → true). A gate that compares
 *  per-exam counts must FAIL against it. */
async function readModelCountingAllExams(q) {
  const [{ d }] = await q(`select pg_get_functiondef('public.fn_exam_syllabus_read_model(uuid, uuid)'::regprocedure) d`);
  const parts = d.split('q.exam_id = p_exam_id');
  if (parts.length !== 3) throw new Error(`negative control: expected 2 exam filters in the read model, found ${parts.length - 1}`);
  await q(parts.join('true'));
}

async function qaExamLogo(q, examId) {
  await q(`update public.exams set logo_override_sha256 = repeat('a', 64), logo_override_alt = 'QA fixture exam logo' where id = $1`, [examId]);
}

module.exports = { qaTopic, publishNodeLesson, publishNodeLessons, publishQaSyllabus, publishQaQuestion, publishQaQuestions, readModelCountingAllExams, qaExamLogo };
