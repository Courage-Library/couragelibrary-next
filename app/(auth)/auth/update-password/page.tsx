import { redirect } from "next/navigation";
import { paywallSwitchForDisplay } from "@/lib/access/policy";
import { getAccess } from "@/lib/auth/access";
import { AuthShell } from "@/components/auth/auth-shell";
import { UpdatePasswordForm } from "./update-password-form";

/** Reset password (from the e-mail link). AUTH-UX-1: inside THE auth layout; the form and its action are unchanged in behaviour. */
export const dynamic = "force-dynamic";

export default async function UpdatePasswordPage() {
  // AUTH-FRAME-1 (owner OK 26 Dec 2026): the form needs the session a reset code or reset link just made — with no
  // session there is nothing to update, so the visitor is sent to sign in with the "link expired" notice (as
  // /auth/confirm does). A Supabase outage ("error") keeps the page: THE auth frame shows the session banner.
  const session = await getAccess();
  if (session.state === "none") redirect("/auth/login?m=link-expired");
  const paywall = await paywallSwitchForDisplay();
  return (
    <AuthShell earlyAccess={paywall === "off"}>
      <UpdatePasswordForm />
    </AuthShell>
  );
}
