import { AuthFrame } from "@/components/shell/auth-frame";

/**
 * AUTH-FRAME-1 (owner 26 Dec 2026): the four auth pages' own route group. Its layout IS the frame — the route group, not
 * the request path, decides it — so leaving for app/(site) (sign-in, the signed-in redirect, a footer link) always renders
 * THE app shell fresh, and arriving here from the app renders this frame fresh. The URLs are unchanged (/auth/…); the
 * auth actions and the /auth/callback · /auth/confirm routes stay in app/(site)/auth.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <AuthFrame>{children}</AuthFrame>;
}
