import "server-only";
import { redirect } from "next/navigation";
import { getAccess } from "@/lib/auth/access";
import { signedInLanding } from "@/lib/auth/signed-out-only";

/**
 * AUTH-SIGNED-IN-REDIRECT: the page-level guard behind the middleware's 307 (the middleware is the first layer, never
 * the only one). A signed-in visitor of a signed-out-only page goes to the safe `next` or /dashboard. A session that
 * cannot be read ("error") is treated as signed out here: the form shows, nothing is granted.
 */
export async function redirectIfSignedIn(next: unknown): Promise<void> {
  const session = await getAccess();
  if (session.state === "user") redirect(signedInLanding(next));
}
