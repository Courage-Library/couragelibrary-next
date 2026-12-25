import type { Metadata } from "next";
import { parseEraseAfter } from "@/lib/privacy/account-deletion";
import { PendingScreen } from "@/components/privacy/deletion-screens";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Account set to be deleted", robots: { index: false, follow: false } };

/**
 * PRIVACY-1 Phase A, screen 4 (mockup 127): shown signed OUT, right after the request. The date comes only from
 * ?until= (a valid time within the next UNDO_DAYS + 1 = 16 days, else the general wording) — it reveals nothing about any account.
 */
export default async function AccountDeletedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const until = parseEraseAfter(typeof sp.until === "string" ? sp.until : null);
  return <PendingScreen until={until} />;
}
