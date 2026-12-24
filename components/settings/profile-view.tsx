import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { SETTINGS_PATHS, aboutValue, avatarValue } from "@/lib/settings/nav";
import type { ProfileStats } from "@/lib/settings/server";
import { CourageAvatar } from "@/components/avatar/courage-avatar";
import { RowCard, RowLink, SettingsSection } from "./settings-frame";

const C = SETTINGS_COPY.profile;

/**
 * ONBOARD-1 Phase C v3 (owner 24 Dec 2026) — the Profile page: who you are on Courage Library. The big avatar (approved
 * animal art, Cub stage — no stage label until levels exist), @username, the month you joined, your exams, progress at a
 * glance from REAL own data only (Back to Home is in the top bar) (an empty state when there is none — never a made-up number), and Edit profile (username,
 * avatar, qualification + state — private). Public profile on/off stays in Settings › Privacy. The real name is never shown.
 */
export function ProfileView({
  username,
  avatarChoice,
  joinedAt,
  exams,
  stats,
  qualification,
  homeState,
}: {
  username: string | null;
  avatarChoice: string | null;
  joinedAt: string | null;
  exams: { title: string; main: boolean }[];
  stats: ProfileStats;
  qualification: string | null;
  homeState: string | null;
}) {
  const joined = joinedAt ? new Date(joinedAt).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : null;
  type Tile = { k: string; v: string; l: string };
  const tiles = ([
    stats.mocks > 0 ? { k: "mocks", v: String(stats.mocks), l: C.stats.mocks } : null,
    stats.accuracy !== null ? { k: "accuracy", v: `${stats.accuracy}%`, l: C.stats.accuracy } : null,
    stats.streak > 0 ? { k: "streak", v: C.streakValue(stats.streak), l: C.stats.streak } : null,
    stats.lessons > 0 ? { k: "lessons", v: String(stats.lessons), l: C.stats.lessons } : null,
  ] as (Tile | null)[]).filter((t): t is Tile => t !== null);

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:py-8" data-profile-page="">
      <section aria-labelledby="profile-name" className="flex flex-col items-center gap-5 rounded-panel border border-cl-line bg-cl-white p-5 text-center sm:flex-row sm:p-6 sm:text-left">
        <CourageAvatar choice={avatarChoice} username={username} size={96} />
        <div className="min-w-0 flex-1">
          <h1 id="profile-name" className="break-words font-heading text-h2 font-semibold text-cl-charcoal">
            {username ? `@${username}` : C.title}
          </h1>
          <p className="mt-1 text-body-sm text-cl-slate">{[joined ? C.joined(joined) : null, avatarValue(avatarChoice, username), C.realNameHidden].filter(Boolean).join(" · ")}</p>
          <ul className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-start" aria-label="Exams">
            {exams.length ? (
              exams.map((e) => (
                <li key={e.title} className={cn("rounded-full px-3 py-1 text-caption font-semibold", e.main ? "bg-cl-blue-tint text-cl-blue-text" : "bg-cl-cloud text-cl-slate")}>
                  {e.main ? `${e.title} · ${C.main}` : e.title}
                </li>
              ))
            ) : (
              <li className="text-body-sm text-cl-slate">{C.noExams}</li>
            )}
          </ul>
        </div>
        <a href="#edit-profile" className="focus-ring inline-flex min-h-12 w-full shrink-0 items-center justify-center rounded-control bg-cl-blue px-5 text-body font-semibold text-white hover:bg-cl-blue-hover sm:w-auto">
          {C.edit}
        </a>
      </section>

      {tiles.length ? (
        <ul className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Progress at a glance" data-profile-stats="">
          {tiles.map((t) => (
            <li key={t.k} className="rounded-card border border-cl-line bg-cl-white p-4">
              <b className="block font-heading text-h3 font-semibold text-cl-charcoal">{t.v}</b>
              <span className="text-body-sm text-cl-slate">{t.l}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded-card border border-cl-line bg-cl-white p-4 text-body-sm text-cl-slate" data-profile-stats="empty">
          {C.empty}
        </p>
      )}

      <div id="edit-profile" className="mt-7 scroll-mt-20">
        <SettingsSection id="profile-edit" title={C.edit} sub={C.editSub}>
          <RowCard>
            <RowLink href={SETTINGS_PATHS.username} label={SETTINGS_COPY.nav.username} value={username ? `@${username}` : "Not set"} />
            <RowLink href={SETTINGS_PATHS.avatar} label={SETTINGS_COPY.nav.avatar} value={avatarValue(avatarChoice, username)} />
            <RowLink href={SETTINGS_PATHS.about} label={SETTINGS_COPY.nav.aboutYou} value={aboutValue(qualification, homeState)} note={C.privateNote} />
          </RowCard>
        </SettingsSection>
      </div>
    </div>
  );
}
