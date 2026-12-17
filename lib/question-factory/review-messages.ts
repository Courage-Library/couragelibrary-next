/**
 * REVIEW-STUDENT-FIXPACK F14: every review / publish refusal in plain English. The codes (errorCode) are unchanged; only
 * the text the reviewer reads is mapped. Pure (no server imports): the offline gate loads it directly.
 */

const STAGE: Record<string, string> = {
  DRAFT: "a draft",
  IN_REVIEW: "in review",
  CHANGES_REQUESTED: "waiting for changes",
  APPROVED: "approved",
  PUBLISHED: "published",
  REJECTED: "rejected",
  SUPERSEDED: "replaced by a newer version",
};

/** a refused move from one stage to another, e.g. IN_REVIEW → IN_REVIEW = "Already sent for review." */
export function transitionRefusal(from: string, to: string): string {
  if (to === "IN_REVIEW" && from === "IN_REVIEW") return "Already sent for review.";
  if (to === "APPROVED" && from === "APPROVED") return "This question is already approved.";
  if (to === "REJECTED" && from === "REJECTED") return "This question is already rejected.";
  if (to === "CHANGES_REQUESTED" && from === "CHANGES_REQUESTED") return "Changes were already requested for this question.";
  if (from === "PUBLISHED") return "This question is already published. Make a new version to change it.";
  if (from === "SUPERSEDED") return "This version was replaced by a newer one. Open the newest version.";
  if (from === "REJECTED") return "This question was rejected. It cannot be reviewed again.";
  if (to === "IN_REVIEW") return `This question is ${STAGE[from] ?? "not a draft"}, so it cannot be sent for review.`;
  if (to === "APPROVED" && (from === "DRAFT" || from === "CHANGES_REQUESTED")) return "Send this question for review first.";
  if (to === "APPROVED") return `This question is ${STAGE[from] ?? "not in review"}, so it cannot be approved.`;
  if (to === "REJECTED" || to === "CHANGES_REQUESTED") return `Only a question in review can be ${to === "REJECTED" ? "rejected" : "sent back for changes"}. This one is ${STAGE[from] ?? "not in review"}.`;
  return "This change is not possible for the question's current stage. Reload to see its stage.";
}

/** the plain text for a QF error code from the review / publish path; `raw` keeps a reason the server wrote in plain words */
export function reviewErrorMessage(code: string | null | undefined, ctx: { from?: string; to?: string; raw?: string } = {}): string {
  switch (code) {
    case "QF_ILLEGAL_TRANSITION": {
      if (ctx.to === "PUBLISHED") return ctx.from === "PUBLISHED" ? "This question is already published." : `Only an approved question can be published. This one is ${STAGE[ctx.from ?? ""] ?? "not approved"}.`;
      if (ctx.from && ctx.to) return transitionRefusal(ctx.from, ctx.to);
      const m = /(\b[A-Z_]+)\s*(?:->|→)\s*([A-Z_]+)/.exec(ctx.raw ?? "");
      return m ? transitionRefusal(m[1], m[2]) : "This change is not possible for the question's current stage. Reload to see its stage.";
    }
    case "QF_CHECKLIST_REQUIRED":
      return "Tick all six checks before you approve.";
    case "QF_NOTES_REQUIRED":
      return "Write a short reason first.";
    case "QF_AUTO_CHECK_FAILED":
      return (ctx.raw ?? "").replace(/^QF_AUTO_CHECK_FAILED:?\s*/, "") || "Approval is blocked by an automatic check.";
    case "QF_SECOND_REVIEWER_REQUIRED":
      return "You approved this question yourself, so another admin has to publish it.";
    case "QF_KEY_INVALID":
      return "The answer key is not valid (it needs four options A–D and a correct answer among them). Edit the question first.";
    case "QF_VERSION_NOT_FOUND":
      return "This question no longer exists. Reload the list.";
    case "QF_ADMIN_ONLY":
      return "Only an admin can do this.";
    case "QF_NOT_VIEWED":
      return "Not opened in this review session. Open it in the review panel first.";
    case "QF_BATCH_TOO_LARGE":
      return "At most 50 questions at a time.";
    case "QF_ACTOR_REQUIRED":
    case "UNAUTHORIZED":
      return "Sign in again as an admin or staff member.";
    default:
      return "The change did not go through. Nothing was changed. Reload and try again.";
  }
}
