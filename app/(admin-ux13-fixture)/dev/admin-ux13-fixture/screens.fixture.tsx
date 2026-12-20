"use client";

/**
 * ADMIN-UX-13 fixture screens (client) — invented rows only (fake ids, @example.com and test-domain e-mails); the panel
 * detail and the member search are answered from this file, never from a server. Part of the fixture route only.
 */
import { AdminUsersManager } from "@/components/admin/admin-users-manager";
import { LibraryProPanel } from "@/app/(site)/admin/students/library-pro/library-pro-panel";
import { SupportQueue, type QueueTicket } from "@/components/admin/support-queue";
import { AdminQuestionReportsManager, type AdminQuestionReportItem } from "@/components/admin/admin-question-reports-manager";
import { AdminCommunityManager } from "@/components/admin/admin-community-manager";
import type { FlagInboxItem } from "@/lib/admin/support-inbox";
import { buildStudentDirectory, matchesSearch, parseStudentQuery, toStudentRow } from "@/lib/admin/students-core";
import type { AuthUserLike } from "@/lib/admin/users-directory-core";
import type { LibraryGrantView, StudentDetail } from "@/lib/admin/students-view";

import { NOW, type FixtureScreen } from "./constants.fixture";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const daysAgo = (d: number, h = 0) => new Date(NOW - d * 86400e3 - h * 3600e3).toISOString();

const PEOPLE: Array<[string, string, number, number | null, string?]> = [
  // name, e-mail, joined (days ago), last sign-in (days ago), role
  ["Priya Nair", "priya.nair@example.com", 2, 0],
  ["Aarav Sharma", "aarav.sharma@example.com", 1, 0],
  ["Rohan Verma", "rohan.verma@example.com", 5, 1],
  ["Ananya Iyer", "ananya.iyer@example.com", 9, 3],
  ["Kabir Singh", "kabir.singh@example.com", 12, 12],
  ["Meera Pillai", "meera.pillai@example.com", 20, 2],
  ["Arjun Reddy", "arjun.reddy@example.com", 26, 40],
  ["Sneha Kulkarni", "sneha.kulkarni@example.com", 33, 6],
  ["Vikram Joshi", "vikram.joshi@example.com", 41, null],
  ["Isha Banerjee", "isha.banerjee@example.com", 48, 4],
  ["Farhan Ali", "farhan.ali@example.com", 55, 9],
  ["Divya Menon", "divya.menon@example.com", 61, 1],
  ["Neha Gupta", "neha.gupta@example.com", 90, 0, "staff"],
  ["Rahul Mehta", "rahul.mehta@example.com", 120, 0, "admin"],
  ["", "new.reader@example.com", 0, 0],
  ["QA Student", "qa-student@courage-library.test", 30, 0],
  ["Demo Learner", "demo@example.test", 15, 2],
  ["Ops Bot", "ops@couragelibrary.internal", 70, 1],
];
const USERS: AuthUserLike[] = PEOPLE.map(([name, email, joined, seen, role], i) => ({
  id: id(i + 1),
  email,
  created_at: daysAgo(joined, i % 5),
  last_sign_in_at: seen === null ? null : daysAgo(seen, 2),
  app_metadata: role ? { role } : {},
  user_metadata: name ? { full_name: name } : {},
}));
const PROFILES = new Map(PEOPLE.map(([name], i) => [id(i + 1), name ? { id: id(i + 1), full_name: name, username: name.split(" ")[0].toLowerCase() + (i + 7) } : undefined]));
const PRO = new Set([id(1), id(4), id(6), id(10), id(13)]);
// RBAC-FIX R-A: the role label comes from the team tables — the fixture builds that map from its own role column
const TEAM = new Map(PEOPLE.flatMap(([, , , , role], i) => (role ? [[id(i + 1), { isOwner: false, roleKeys: [role] }] as const] : [])));
const ROWS = USERS.map((u) => toStudentRow(u, PROFILES.get(u.id) ?? undefined, PRO, TEAM));

const DETAIL: StudentDetail = {
  id: id(1),
  name: "Priya Nair",
  email: "priya.nair@example.com",
  username: "priya7",
  role: "student",
  language: "English",
  hasProfile: true,
  isTest: false,
  joinedAt: daysAgo(2),
  lastActiveAt: daysAgo(0, 2),
  plan: { kind: "pro", source: "LIBRARY", until: "2027-03-13T18:29:59.000Z" },
  activity: { mocksTaken: 7, averageAccuracy: 68.4, mistakeVault: 23, examPreparing: "SSC CGL 2026", lastActiveAt: daysAgo(0, 2) },
  openTickets: 1,
  history: [{ id: id(901), kind: "Library Pro", from: daysAgo(2), to: "2027-03-13T18:29:59.000Z", state: "active" }],
};

const GRANTS: LibraryGrantView[] = [
  { id: id(801), memberId: id(1), memberName: "Priya Nair", memberEmail: "priya.nair@example.com", memberInitials: "PN", startsAt: daysAgo(2), expiresAt: "2027-03-13T18:29:59.000Z", grantedBy: "Rahul Mehta", active: true },
  { id: id(802), memberId: id(6), memberName: "Meera Pillai", memberEmail: "meera.pillai@example.com", memberInitials: "MP", startsAt: daysAgo(18), expiresAt: "2027-01-17T18:29:59.000Z", grantedBy: "Rahul Mehta", active: true },
  { id: id(803), memberId: id(10), memberName: "Isha Banerjee", memberEmail: "isha.banerjee@example.com", memberInitials: "IB", startsAt: daysAgo(40), expiresAt: "2027-05-30T18:29:59.000Z", grantedBy: "Rahul Mehta", active: true },
  { id: id(804), memberId: id(5), memberName: "Kabir Singh", memberEmail: "kabir.singh@example.com", memberInitials: "KS", startsAt: daysAgo(100), expiresAt: daysAgo(10), grantedBy: "Rahul Mehta", active: false },
];

const WAITING = { tickets: 3, reports: 2, flags: 2 };

const TICKETS: QueueTicket[] = [
  { id: id(701), ref: "CL-261214-A7K2QD", category: "TEST", subject: "My mock timer stopped at 12 minutes", message: "During the SSC CGL mock this morning the timer froze at 12:00 and the Submit button did nothing. I had answered 41 questions.", status: "OPEN", staffReply: null, createdAt: daysAgo(0, 3), updatedAt: null, student: { id: id(1), name: "Priya Nair", email: "priya.nair@example.com" } },
  { id: id(702), ref: "CL-261213-M3P9TX", category: "PAYMENT", subject: "Library Pro not showing on my account", message: "My library said they gave me Pro yesterday but the app still shows Free.", status: "IN_PROGRESS", staffReply: null, createdAt: daysAgo(1, 5), updatedAt: daysAgo(1, 2), student: { id: id(4), name: "Ananya Iyer", email: "ananya.iyer@example.com" } },
  { id: id(703), ref: "CL-261212-Z8R4WB", category: "QUESTION", subject: "Answer of Q.17 in Reasoning set 4", message: "I think option C is right, not B. The series goes up by squares.", status: "OPEN", staffReply: null, createdAt: daysAgo(2, 1), updatedAt: null, student: { id: id(3), name: "Rohan Verma", email: "rohan.verma@example.com" } },
  { id: id(704), ref: "CL-261210-K1N6VS", category: "ACCOUNT", subject: "Cannot change my username", message: "It says I changed it recently but I never did.", status: "RESOLVED", staffReply: "Hi Kabir, usernames can be changed once every 30 days. Your last change was on 20 Nov, so you can change it again from 20 Dec.", createdAt: daysAgo(4), updatedAt: daysAgo(3), student: { id: id(5), name: "Kabir Singh", email: "kabir.singh@example.com" } },
  { id: id(705), ref: "CL-261201-Q4D2HF", category: "OTHER", subject: "Thank you for the Hindi lessons", message: "Just wanted to say the Hindi lessons are very clear.", status: "CLOSED", staffReply: "Thank you, Meera — glad they help!", createdAt: daysAgo(13), updatedAt: daysAgo(12), student: { id: id(6), name: "Meera Pillai", email: "meera.pillai@example.com" } },
];

const Q1 = { questionId: id(601), questionVersionId: id(611), questionText: "Find the next number in the series: 4, 9, 16, 25, ?", options: [{ id: id(621), key: "A", text: "30" }, { id: id(622), key: "B", text: "35" }, { id: id(623), key: "C", text: "36" }, { id: id(624), key: "D", text: "49" }], correctOptionKey: "B", explanation: null };
const REPORTS: AdminQuestionReportItem[] = [
  { id: id(501), reporterUserId: id(3), issueType: "WRONG_ANSWER_KEY", description: "The series is squares of 2, 3, 4, 5 so the next is 6² = 36, which is option C.", suggestedFix: "Change the key to C (36).", status: "OPEN", resolutionNotes: null, rewardCoinsGranted: 0, createdAt: daysAgo(0, 4), ...Q1 },
  { id: id(502), reporterUserId: id(2), issueType: "WRONG_ANSWER_KEY", description: "Answer should be 36.", suggestedFix: null, status: "OPEN", resolutionNotes: null, rewardCoinsGranted: 0, createdAt: daysAgo(1), ...Q1 },
  { id: id(503), reporterUserId: id(8), issueType: "TYPO_OR_UNCLEAR", description: "‘Principle’ should be ‘principal’ in the second line.", suggestedFix: "principal", status: "UNDER_REVIEW", resolutionNotes: null, rewardCoinsGranted: 0, createdAt: daysAgo(3), questionId: id(602), questionVersionId: id(612), questionText: "The principle amount of a loan is ₹12,000 at 8% simple interest. Find the interest after 3 years.", options: [{ id: id(631), key: "A", text: "₹2,880" }, { id: id(632), key: "B", text: "₹2,400" }, { id: id(633), key: "C", text: "₹3,200" }, { id: id(634), key: "D", text: "₹2,600" }], correctOptionKey: "A", explanation: null },
  { id: id(504), reporterUserId: id(9), issueType: "OTHER", description: "Too hard.", suggestedFix: null, status: "REJECTED", resolutionNotes: "Not an error in the question.", rewardCoinsGranted: 0, createdAt: daysAgo(9), questionId: id(603), questionVersionId: id(613), questionText: "Which article of the Constitution deals with the Finance Commission?", options: [{ id: id(641), key: "A", text: "Article 280" }, { id: id(642), key: "B", text: "Article 315" }, { id: id(643), key: "C", text: "Article 324" }, { id: id(644), key: "D", text: "Article 360" }], correctOptionKey: "A", explanation: null },
];

const FLAGS: FlagInboxItem[] = [
  { id: id(401), status: "PENDING", reason: "TOXICITY", details: "Insulting another student.", createdAt: daysAgo(0, 1), targetType: "MESSAGE", targetId: id(411), flagCount: 3, threadId: id(421), threadTitle: "Best way to revise Polity in 30 days?", threadLocked: false, post: { text: "Only someone who has never opened Laxmikanth would ask this. Stop wasting everyone's time.", author: "A student", createdAt: daysAgo(0, 2), removed: false }, before: { text: "I have 30 days before the prelims. Which chapters of Polity should I start with?", author: "Ananya Iyer" } },
  { id: id(402), status: "PENDING", reason: "SPAM", details: null, createdAt: daysAgo(1, 3), targetType: "THREAD", targetId: id(422), flagCount: 1, threadId: id(422), threadTitle: "Free PDF of all mock tests — click here", threadLocked: false, post: { text: "Get every mock as a PDF for free at the link in my profile!!!", author: "A student", createdAt: daysAgo(1, 4), removed: false }, before: null },
  { id: id(403), status: "RESOLVED_DISMISSED", reason: "MISINFORMATION", details: "The date is wrong.", createdAt: daysAgo(5), targetType: "MESSAGE", targetId: id(412), flagCount: 1, threadId: id(423), threadTitle: "SSC CGL 2026 exam dates", threadLocked: false, post: { text: "Tier 1 is expected in June, going by the last two years.", author: "Farhan Ali", createdAt: daysAgo(5, 2), removed: false }, before: null },
];

export function FixtureScreens({ screen, open, showTest }: { screen: FixtureScreen; open: boolean; showTest: boolean }) {
  if (screen === "students") {
    const view = buildStudentDirectory(ROWS, parseStudentQuery(showTest ? { test: "1" } : {}), NOW, false);
    return <AdminUsersManager view={view} nowMs={NOW} initialStudentId={open ? id(1) : null} load={async () => ({ ok: true, data: DETAIL })} />;
  }
  if (screen === "library-pro") {
    return (
      <div className="flex max-w-6xl flex-col gap-5 pb-12" data-library-pro-page="">
        <header>
          <h1 className="text-h1 font-semibold text-cl-charcoal">Library Pro</h1>
          <p className="mt-1 text-body-sm text-cl-slate">Give Pro to a library member for a fixed time. No payment is taken. Ending a grant early keeps it in the list.</p>
        </header>
        <LibraryProPanel
          grants={GRANTS}
          nowMs={NOW}
          initialMember={open ? { id: id(3), name: "Rohan Verma", email: "rohan.verma@example.com", initials: "RV", plan: "free", isTest: false } : null}
          search={async (q) => ({ ok: true, data: ROWS.filter((r) => matchesSearch(r, q.toLowerCase())).slice(0, 8).map((r) => ({ id: r.id, name: r.name, email: r.email, initials: r.initials, plan: r.plan, isTest: r.isTest })) })}
        />
      </div>
    );
  }
  if (screen === "tickets") return <OpenFirst open={open}><SupportQueue tickets={TICKETS} waiting={WAITING} /></OpenFirst>;
  if (screen === "reports") return <OpenFirst open={open}><AdminQuestionReportsManager initialReports={REPORTS} waiting={WAITING} /></OpenFirst>;
  return <OpenFirst open={open}><AdminCommunityManager flags={screen === "flags" ? FLAGS : []} waiting={screen === "flags" ? WAITING : { tickets: 0, reports: 0, flags: 0 }} /></OpenFirst>;
}

/** opens the first row's panel for the screenshot (a click, as a person would) */
function OpenFirst({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <div
      ref={(el) => {
        if (open && el && !el.dataset.opened) {
          el.dataset.opened = "1";
          setTimeout(() => el.querySelector<HTMLButtonElement>("[data-inbox-row]")?.click(), 50);
        }
      }}
    >
      {children}
    </div>
  );
}
