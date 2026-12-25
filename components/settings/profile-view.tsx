import { Flame } from "lucide-react";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/components/ui/cn";
import { SETTINGS_COPY } from "@/content/settings";
import { CourageAvatar } from "@/components/avatar/courage-avatar";
import { EditProfile } from "./edit-profile";

const C = SETTINGS_COPY.profile;

/**
 * ONBOARD-1 Phase C v3 → ONBOARD-FIX-1 (mockup v4) — the Profile page, INSIDE the app shell (one top bar, one avatar, one
 * footer). The big avatar (approved animal art, Cub stage), @Courage ID, the student's own display name and the month
 * joined (this page is only ever shown to its owner), the exams, the current streak from REAL own data, and a "more
 * coming" note. The pencil opens Edit profile (avatar + display name) as a popup: editing never navigates away. The
 * public profile (/u/<id>) is unchanged: Courage ID and month joined only.
 */
export function ProfileView({
  username,
  displayName,
  avatarChoice,
  joinedAt,
  exams,
  streak,
  editable,
  openEdit,
}: {
  username: string | null;
  displayName: string | null;
  avatarChoice: string | null;
  joinedAt: string | null;
  exams: { slug: string; title: string; main: boolean }[];
  streak: number;
  /** ONBOARDING_ENABLED (the avatar save) */
  editable: boolean;
  /** /profile?edit=1 (the old /settings/avatar link) opens Edit profile on arrival */
  openEdit: boolean;
}) {
  const joined = joinedAt ? new Date(joinedAt).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : null;
  return (
    <div className="mx-auto w-full max-w-[980px] px-[clamp(14px,3vw,40px)] py-7" data-profile-page="">
      <section aria-labelledby="profile-name" className="relative flex flex-col items-center gap-[22px] rounded-[20px] border border-cl-line bg-cl-white px-4 py-[22px] text-center sm:flex-row sm:p-[26px] sm:text-left">
        <CourageAvatar choice={avatarChoice} username={username} size={104} />
        <div className="min-w-0">
          <h1 id="profile-name" className="font-heading text-[28px] font-semibold leading-tight text-cl-charcoal">
            {username ? `@${username}` : C.title}
          </h1>
          <p className="mb-2.5 mt-1 text-cl-slate">{[displayName, joined ? C.joined(joined) : null].filter(Boolean).join(" · ")}</p>
          {exams.length ? (
            <ul className="flex flex-wrap justify-center gap-2 sm:justify-start" aria-label="My exams">
              {exams.map((e) => (
                <li key={e.slug} className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-medium", e.main ? "bg-cl-blue-tint text-cl-blue-text" : "bg-cl-cloud text-cl-charcoal")}>
                  {e.title}
                  {e.main ? ` · ${C.main}` : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-cl-slate">{C.noExams}</p>
          )}
        </div>
        {editable && <EditProfile avatarChoice={avatarChoice} username={username} displayName={displayName} initiallyOpen={openEdit} />}
      </section>
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3.5" data-profile-stats="">
        <div className="rounded-card border border-cl-line bg-cl-white p-[18px]">
          <b className="flex items-center gap-1.5 font-heading text-[24px] font-semibold text-cl-charcoal">
            <Icon icon={Flame} size={20} className="text-cl-coral-text" />
            {C.streakValue(streak)}
          </b>
          <span className="text-[13.5px] text-cl-slate">{C.streak}</span>
        </div>
      </div>
      <p className="mt-4 rounded-card border border-dashed border-cl-line p-[18px] text-body-sm text-cl-slate" data-profile-later="">
        {C.later}
      </p>
    </div>
  );
}
