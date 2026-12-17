import { notFound } from "next/navigation";
import { MistakeCard } from "@/components/mistakes/mistake-card";
import { StudentShell } from "@/components/nav/student-shell";
import { PracticeRunner } from "@/components/practice/practice-runner";
import { navLabels } from "@/content/nav/labels";
import { pastPaperTag } from "@/lib/questions/past-paper";

/**
 * IMPORTER-POLISH-B fixture: the past-paper tag in practice (also Memory Lock) and on a Mistake Vault card, for the owner's
 * screenshots. The result page's tag is in dev/result-fixture. Made-up questions, no session, no server read; a route only in
 * a build made with EXAM_UX_FIXTURE=1 (next.config pageExtensions) and a 404 on a production deployment anyway.
 */
export const dynamic = "force-dynamic";

const TAG = pastPaperTag({ examTitle: "SSC CGL", year: 2026, examDate: "2026-10-22", shift: 2 });

export default function PyqTagFixturePage() {
  if (process.env.VERCEL_ENV === "production" || process.env.EXAM_UX_FIXTURE !== "1") notFound();
  const options = ["Long", "Short", "Loud", "Late"].map((text, i) => ({ key: "ABCD"[i], text, imageUrl: null }));
  const question = { questionId: "fx-q1", versionId: "fx-v1", language: "en" as const, text: 'Fixture question: choose the word closest in meaning to "brief".', imageUrl: null, options, topicId: null, pyqTag: TAG, alternates: [] };
  const mistake = {
    vaultId: "fx-m1", questionId: "fx-q1", questionText: question.text, pyqTag: TAG, topicName: "Synonyms", subjectName: "English", totalMistakesCount: 2, consecutiveCorrect: 1, lifecycleStatus: "UNRESOLVED" as const,
    primaryCognitiveTypeId: "UNCLASSIFIED", primaryCognitiveName: "Unclassified", userOverrideCognitiveTypeId: null, hasNote: false, lastMistakeAt: "2026-12-15T09:00:00Z", masteredAt: null,
  };
  return (
    <StudentShell t={navLabels("en")} account={{ name: "Fixture Student", isStaff: false }} flags={{ practice: true, payments: false }} paywall={Promise.resolve(false)} pathname="/practice" lessonCoins={false} studyPreferencesLabel="Study preferences" footer={null}>
      <div className="mx-auto max-w-3xl space-y-8 p-4 md:p-8">
        <section data-pyq-fixture="practice" aria-label="Practice">
          <PracticeRunner setId="fx-set" mode="TOPIC" title="Synonyms" questions={[question, { ...question, questionId: "fx-q2", versionId: "fx-v2", pyqTag: null }]} topicNames={{}} articles={{}} againHref="/practice" nextTopicHref={null} chooseHref="/practice" />
        </section>
        <section data-pyq-fixture="mistake" aria-label="Mistake Vault">
          <MistakeCard mistake={mistake} />
        </section>
      </div>
    </StudentShell>
  );
}
