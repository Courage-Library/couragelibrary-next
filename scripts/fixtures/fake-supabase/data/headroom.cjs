/**
 * ROUTE-HEADROOM-1 fixture data for the fake Supabase. It is the made-up student and lessons of learn.cjs (UI-4 LEARN,
 * copied verbatim), plus a public mock list with English-, Hindi- and no-medium papers. That way the exam page shows the
 * client pieces this lane changes:
 *   /exams/ssc-chsl  signed in, not following → "Add to my exams" (AddExamButton) + the medium filter (MockMediumFilter)
 *   /exams/ssc-cgl   signed in, following → "Continue" + the medium filter
 * learn.cjs keeps its syllabus read model minimal (its pages read ids only); the exam page draws the whole shape, so this
 * file fills it in (topic names from the taxonomy, invented counts). Mock titles and figures are invented. The fake ignores every write (screenshots never write).
 */
'use strict';
const learnFixture = require('./learn.cjs');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

module.exports = function headroomFixture() {
  const base = learnFixture();
  const mock = (n, title, type, medium, free) => ({ id: id(2100 + n), title, test_type: type, total_questions: 100, duration_minutes: 60, total_marks: 200, is_free: free, medium });
  const MOCKS = [
    mock(1, 'Full Mock 1 (English)', 'full_length', 'en', true),
    mock(2, 'Full Mock 1 (Hindi)', 'full_length', 'hi', true),
    mock(3, 'Full Mock 2 (English)', 'full_length', 'en', false),
    mock(4, 'Quant Sectional 1', 'sectional', null, false),
  ];
  // learn.cjs keeps its read model minimal (its pages read only ids); the exam page draws the full types/syllabus.ts shape
  const tax = new Map(base.tables.canonical_taxonomy_nodes.map((n) => [n.id, n]));
  const rm = base.rpc.fn_exam_syllabus_read_model;
  const byId = new Map(rm.nodes.map((n) => [n.id, n]));
  const depth = (n) => { let d = 0; for (let p = n.parent_id && byId.get(n.parent_id); p && d < 8; p = p.parent_id && byId.get(p.parent_id)) d++; return d; };
  const nodes = rm.nodes.map((n) => {
    const topics = (n.topics || []).map((t) => {
      const node = tax.get(t.node_id) || {};
      return { ...t, name: node.name, node_name: node.name, node_type: node.node_type || "TOPIC", slug: node.slug, subject_id: node.root_subject_id || null, weight: null, published_questions: 12, servable_documents: 1 };
    });
    return { description: null, expected_questions_min: null, expected_questions_max: null, is_mandatory: true, weightage_tier: null, ...n, depth: depth(n), topics,
      counts: { topics: topics.length, published_questions: topics.length * 12, servable_documents: topics.length, topics_with_questions: topics.length, topics_with_documents: topics.length } };
  });
  const all = nodes.flatMap((n) => n.topics);
  const readModel = { state: "AVAILABLE", exam_id: id(101), version: { id: id(2190), version_number: 1, version_tag: "2026", exam_cycle_id: null, published_at: "2026-11-01T10:00:00.000Z" }, nodes,
    totals: { nodes: nodes.length, topics: all.length, published_questions: all.length * 12, servable_documents: all.length } };
  return {
    ...base,
    rpc: {
      ...base.rpc,
      fn_exam_syllabus_read_model: readModel,
      fn_public_exam_mocks: () => MOCKS,
    },
  };
};
