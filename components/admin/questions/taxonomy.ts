/** ADMIN-UX-11: the taxonomy tree the Add questions screens choose from (the question factory's taxonomy tree, read on the server by the page). */
export interface FactoryTaxonomy {
  subjects: Array<{ id: string; name: string }>;
  topics: Array<{ id: string; name: string; subjectId: string }>;
  subtopics: Array<{ id: string; name: string; topicId: string }>;
  exams: Array<{ id: string; title: string; slug: string }>;
}
