import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { SETTINGS_COPY as C } from "@/content/settings";
import { HOME_PATH, PROFILE_PATH } from "@/lib/settings/nav";
import { CourageAvatar } from "@/components/avatar/courage-avatar";

/**
 * ONBOARD-1 Phase C v3 (owner 24 Dec 2026) — Settings and Profile live OUTSIDE the dashboard shell: a slim top bar with the
 * logo, "← Back to Home" and the student's avatar (a link to the Profile page). The logo is the final logo suite's static
 * lock-up (never recoloured), as in the student shell.
 */
export function SettingsTopBar({ avatarChoice, username }: { avatarChoice: string | null; username: string | null }) {
  return (
    <header className="sticky top-0 z-30 border-b border-cl-line bg-cl-white" data-settings-topbar="">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center gap-3 px-4 sm:gap-5 lg:px-8">
        <Link href={HOME_PATH} aria-label="Courage Library" className="focus-ring hidden shrink-0 rounded-control sm:inline-flex">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/courage-library-logo-suite/svg/logo-horizontal.svg" alt="" width={132} height={28} decoding="async" />
        </Link>
        <Link href={HOME_PATH} className="focus-ring -ml-2 inline-flex min-h-12 items-center gap-1 rounded-control px-2 text-body-sm font-semibold text-cl-blue-text hover:underline">
          <ChevronLeft aria-hidden="true" className="size-4" />
          {C.backHome}
        </Link>
        <span className="flex-1" />
        <Link href={PROFILE_PATH} aria-label={C.avatarLink} className="focus-ring inline-flex size-12 items-center justify-center rounded-full">
          <CourageAvatar choice={avatarChoice} username={username} size={38} decorative />
        </Link>
      </div>
    </header>
  );
}
