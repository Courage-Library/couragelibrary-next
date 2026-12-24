/**
 * AUTH-SIGNED-IN-REDIRECT (owner bug 24 Dec 2026): after a successful sign-in the page is LEFT with a full page load
 * (never a soft navigation that could leave the form on screen under the student shell). The target was already chosen
 * on the server through THE safe-next rule (sanitizeRedirectPath + postLoginTarget); this re-checks the shape in the
 * browser as defence in depth: a same-site path only ("/x", never "//x" or "/\x"), otherwise /dashboard.
 */
export const SAME_SITE_PATH = /^\/(?![/\\])/;

export function leaveForSignedIn(to: string | undefined): void {
  window.location.replace(to && SAME_SITE_PATH.test(to) ? to : "/dashboard");
}
