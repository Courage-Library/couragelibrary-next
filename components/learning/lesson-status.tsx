import { CheckCircle2, Circle, CircleDot, Lock } from "@/components/icons/server-lucide";
import type { LessonStatus } from "@/lib/learning/course-view";

/**
 * A lesson's status icon + words (COURSE-UX-1: state = icon + words, never colour alone). Server component, moved out
 * of course-ui.tsx unchanged (ROUTE-HEADROOM-1): the lesson page needs only these two, and course-ui also imports the
 * shared Badge / ProgressRing, which client pages use too and which draw their icons with lucide-react. Importing this
 * file keeps those (and Lucide's client Icon) out of the lesson page.
 */
export const STATUS_TEXT: Record<LessonStatus, string> = { COMPLETED: "Done", READING: "In progress", NOT_STARTED: "New" };

export function LessonStatusIcon({ status, locked }: { status: LessonStatus; locked?: boolean }) {
  if (locked) return <Lock aria-hidden="true" className="size-5 shrink-0 text-fg-secondary" />;
  const Icon = status === "COMPLETED" ? CheckCircle2 : status === "READING" ? CircleDot : Circle;
  return <Icon aria-hidden="true" className={`size-5 shrink-0 ${status === "COMPLETED" ? "text-success-700" : status === "READING" ? "text-primary-700" : "text-fg-secondary"}`} />;
}
