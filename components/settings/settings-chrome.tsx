import "server-only";

import { getAccess } from "@/lib/auth/access";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { StudentFooter } from "@/components/footer/student-footer";
import { SettingsTopBar } from "./settings-top-bar";

/**
 * ONBOARD-1 Phase C v3 — the frame of Settings and Profile (their own pages OUTSIDE the dashboard shell: AppShell renders
 * only <main> for them, lib/nav/student-nav.ts isSettingsFocus). Signed in: the slim top bar (logo, Back to Home, the
 * student's own avatar), THE one <main id="main-content"> (AppShell renders none here) + the student footer. Signed out: nothing extra — the page itself sends the visitor to sign-in.
 * Reads only the session user's own username + avatar choice (session client, RLS).
 */
export async function SettingsChrome({ children }: { children: React.ReactNode }) {
  const access = await getAccess();
  if (access.state !== "user") return <>{children}</>;
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase
    .from("user_profiles")
    .select("username, avatar_choice")
    .eq("id", access.user.id)
    .maybeSingle()
    .then((r) => r, () => ({ data: null }));
  return (
    <div className="flex min-h-dvh flex-col bg-cl-cloud">
      <SettingsTopBar avatarChoice={data?.avatar_choice ?? null} username={data?.username ?? null} />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none" data-settings-focus="">
        {children}
      </main>
      <StudentFooter />
    </div>
  );
}
