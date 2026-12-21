import { requireTeamPage, sanitizeAdminNext } from "@/lib/auth/require-admin";
import { getAccess } from "@/lib/auth/access";
import { AdminMfaPanel } from "@/components/admin/admin-mfa-panel";
import { MfaAccountRow } from "@/components/admin/mfa/mfa-account";
import { firstMfaScreen, maskEmail } from "@/lib/auth/mfa-ui";
import { footerEmail } from "@/lib/site/footer-config";

export const dynamic = "force-dynamic";

/**
 * AUTH-1 2b-3: authenticator (TOTP) enrol / verify for admin and staff ONLY. The single admin page an AAL1 admin session
 * may open (allowAal1) — every other admin page sends it here while ADMIN_MFA_REQUIRED is on.
 * ADMIN-MFA-LOOP-1: lives in the (admin-auth) route group (URL unchanged) so the AAL2-requiring admin layout never wraps
 * it; this guard must stay the FIRST awaited call (anonymous → login, no role → 404).
 * ADMIN-MFA-UX-1: THE auth layout (AuthShell) with the admin panel. The account row shows the e-mail MASKED, taken from
 * the guard's own session read (no new read); only the masked string reaches the HTML. `next` is sanitized here, as before.
 * MFA-PAGE-FIX: the first screen comes from the ACCOUNT's factors — user.factors of the guard's own auth-server read
 * (getAccess is cached per request: no new read) — plus the session level (firstMfaScreen). Only the screen kind and a
 * factor id reach the HTML; no secret exists on the server. The MFA rule itself (AAL2 for the admin studio) is unchanged.
 */
export default async function AdminMfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { userEmail } = await requireTeamPage({ path: "/admin/mfa", allowAal1: true });
  const s = await getAccess();
  const first = s.state === "user" ? firstMfaScreen((s.user as { factors?: unknown }).factors, s.access.aal) : firstMfaScreen(null, null);
  const { next } = await searchParams;
  const masked = maskEmail(userEmail);
  const email = footerEmail();
  return <AdminMfaPanel next={sanitizeAdminNext(next)} first={first} maskedEmail={masked} account={<MfaAccountRow masked={masked} />} helpHref={email ? `mailto:${email}` : null} />;
}
