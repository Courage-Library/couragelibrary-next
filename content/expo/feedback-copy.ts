/** FEEDBACK-1 scene 8 form copy (English). The values are the DB allowlists of migration 156. */
export const EXPO_FEEDBACK_COPY = {
  roleQ: "You are:",
  roles: [
    { value: "STUDENT", label: "Student" },
    { value: "FACULTY", label: "Faculty" },
    { value: "JUDGE", label: "Judge" },
    { value: "INDUSTRY", label: "Industry" },
    { value: "ASPIRANT", label: "Exam aspirant" },
  ],
  ratingQ: "How useful is this idea?",
  stars: (n: number) => `${n} of 5`,
  likedQ: "What impressed you most?",
  liked: [
    { value: "LEARNING_LOOP", label: "Learning loop" },
    { value: "EXAM_ENGINE", label: "Secure exam engine" },
    { value: "RESPONSIBLE_AI", label: "Responsible AI" },
    { value: "GAMIFICATION", label: "Gamification" },
    { value: "DESIGN", label: "Design" },
  ],
  useQ: "Would you use or recommend it?",
  use: [
    { value: "YES", label: "Yes" },
    { value: "MAYBE", label: "Maybe" },
    { value: "NO", label: "No" },
  ],
  commentQ: "Anything else?",
  optional: "(optional)",
  required: "Choose who you are, a rating and Yes / Maybe / No to send.",
  send: "Send",
  sending: "Sending…",
  thanksH: "Thank you!",
  offline: "We could not reach the server. Check your connection and try again.",
} as const;
