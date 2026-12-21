import type { Metadata } from "next";
import Link from "next/link";
import { daysLeft, formatEraseDate, parseEraseAfter, UNDO_DAYS } from "@/lib/privacy/account-deletion";
import { AmberBox, DeletionScreen, PRIMARY_CLASS } from "@/components/privacy/deletion-ui";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Account set to be deleted", robots: { index: false, follow: false } };

/**
 * PRIVACY-1 Phase A, screen 4 (mockup 127): shown signed OUT, right after the request. The date comes only from
 * ?until= (a valid time within the next 8 days, else the general wording) — it reveals nothing about any account.
 */
export default async function AccountDeletedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const until = parseEraseAfter(typeof sp.until === "string" ? sp.until : null);
  const left = until ? daysLeft(until) : UNDO_DAYS;
  return (
    <DeletionScreen title="Account set to be deleted" marker="pending">
      <AmberBox title={until ? `Your account will be deleted on ${formatEraseDate(until)}` : `Your account will be deleted in ${UNDO_DAYS} days`} marker="pending">
        You&apos;ve been signed out on all devices. Sign in before then to restore it.
      </AmberBox>
      <div className="flex flex-col items-center gap-1 py-4" data-days-left={left}>
        <p className="font-heading text-display font-bold text-cl-charcoal">{left}</p>
        <p className="text-body text-cl-slate">{left === 1 ? "day left to change your mind" : "days left to change your mind"}</p>
      </div>
      <Link href="/" className={PRIMARY_CLASS} data-back-home="">
        Back to home
      </Link>
    </DeletionScreen>
  );
}
