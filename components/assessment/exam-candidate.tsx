import { Suspense } from "react";
import { CourageAvatar } from "@/components/avatar/courage-avatar";
import type { ShellProfile } from "@/lib/settings/server";

/**
 * UI-2 EXAM CONSOLE (owner D8, 31 Dec 2026): the candidate in the console's top bar, as on the real exam screen — the
 * student's Courage animal avatar (never a photo) and their own name. SERVER components: the take page renders them and
 * hands them to the player as finished markup, so the avatar artwork never reaches the console's JavaScript (the take
 * route's size cap). Streamed: the console never waits for the profile; a neutral circle (and no name) meanwhile, and
 * for good when the read fails — never a "?" or initials from the real name. The watermark is unchanged.
 */
const SIZE = 36;
const Placeholder = () => <span className="cx-av-ph" aria-hidden="true" />;

async function ResolvedAvatar({ profile }: { profile: Promise<ShellProfile | null> }) {
  const p = await profile;
  if (!p) return <Placeholder />;
  return <CourageAvatar choice={p.avatarChoice} username={p.username} size={SIZE} decorative />;
}

async function ResolvedName({ profile }: { profile: Promise<ShellProfile | null> }) {
  const p = await profile;
  const name = p?.displayName || (p?.username ? `@${p.username}` : "");
  return name ? <>{name}</> : null;
}

export function ExamAvatar({ profile }: { profile: Promise<ShellProfile | null> }) {
  return (
    <Suspense fallback={<Placeholder />}>
      <ResolvedAvatar profile={profile} />
    </Suspense>
  );
}

export function ExamName({ profile }: { profile: Promise<ShellProfile | null> }) {
  return (
    <Suspense fallback={null}>
      <ResolvedName profile={profile} />
    </Suspense>
  );
}
