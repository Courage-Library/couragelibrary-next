/** What the shell needs to know about the signed-in user (no DB calls: JWT data only). */
export type ShellAccount = {
  name: string;
  email: string | null;
  /** a team member (Owner or an active role, lib/auth/access.ts): shows the "Admin studio" link (the page authorizes itself). */
  isStaff: boolean;
  /** ONBOARD-1 Phase C v3: PROFILES_ENABLED — shows the "Settings" link (the Settings page; "Study preferences" removed). */
  settings?: boolean;
  /** F8 (#80): PROFILES_ENABLED — shows the "Profile" link (username + opt-in public profile). */
  profile?: boolean;
  /** BRAND-3 fix 1: COINS_ENABLED — shows the Wallet and Rewards store links (hidden while coins are paused). */
  coins?: boolean;
  /** COURSE-UX-1: COINS_LESSON_EARN — the header shows the coin balance (read by the browser from /api/coins/balance). */
  lessonCoins?: boolean;
};
