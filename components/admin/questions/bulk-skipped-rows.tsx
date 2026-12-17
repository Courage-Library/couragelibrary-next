"use client";

import React, { useState } from "react";
import { studioControl, studioQuietAction } from "@/components/admin/studio/studio-page";
import type { SkippedRow } from "@/lib/admin/import-rows";
import { readReason, realReasons } from "@/lib/admin/check-groups";
import { plainMessage } from "@/components/admin/questions/plain-message";

/**
 * ROW-NUMBERS — after a bulk import: every row that was not imported, with its number in the CSV (as in step 3's table)
 * and why, and the same rows as CSV for the next import. Display only; every text is a React text node.
 * IMPORTER-FIXPACK (F13): each row shows its REAL reasons, as step 3 does ("Skipped: earlier gate failed." is a consequence,
 * never a reason); a duplicate links to the question in the Bank.
 * Gate: scripts/test_row_numbers.cjs.
 */
export function SkippedRowsList({ rows, unread, csv }: { rows: ReadonlyArray<SkippedRow>; unread: boolean; csv: string | null }) {
  const [copied, setCopied] = useState<"no" | "yes" | "blocked">("no");
  if (rows.length === 0 && !unread) return null;

  async function copy() {
    if (!csv) return;
    try {
      await navigator.clipboard.writeText(csv);
      setCopied("yes");
    } catch {
      setCopied("blocked");
    }
  }

  return (
    <section className="w-full max-w-2xl text-left" aria-label="Rows not imported" data-bulk-skipped="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[14px] font-bold text-fg">
          {rows.length > 0 ? `${rows.length} row${rows.length === 1 ? "" : "s"} not imported` : "Rows not imported"}
        </h3>
        {csv && (
          <button type="button" onClick={copy} className={studioQuietAction} data-bulk-copy-skipped="">
            {copied === "yes" ? "Copied ✓" : "Copy skipped rows as CSV"}
          </button>
        )}
      </div>
      {rows.length > 0 && (
        <ul className="mt-2 max-h-72 divide-y divide-line overflow-y-auto rounded-control border border-line text-[13.5px]" tabIndex={0} aria-label="Skipped rows and reasons">
          {rows.map((x) => (
            <li key={x.row} className="flex gap-3 px-3 py-2" data-skipped-row={x.row}>
              <span className="w-16 flex-none font-semibold tabular-nums text-fg">Row {x.row}</span>
              <SkippedReason reasons={x.reasons} />
            </li>
          ))}
        </ul>
      )}
      {unread && <p className="mt-2 text-[13px] text-danger-700">For some rows the numbers could not be read. Their message is under “What the import said”, where the numbers count from the start of that group.</p>}
      {copied === "blocked" && csv && (
        <div className="mt-2">
          <p role="status" className="text-[13px] text-danger-700">Copying is blocked in this browser. Select the text and copy it.</p>
          <textarea readOnly value={csv} aria-label="The skipped rows as CSV" onFocus={(e) => e.currentTarget.select()} className={`${studioControl} mt-1 h-32 py-2 font-mono text-[12px]`} />
        </div>
      )}
      <p aria-live="polite" className="sr-only">{copied === "yes" ? "The skipped rows are copied." : ""}</p>
    </section>
  );
}

/** a skipped row's real reasons in plain words (follow-on messages folded), with "Open it in the Bank" for a duplicate */
function SkippedReason({ reasons }: { reasons: ReadonlyArray<string> }) {
  const read = realReasons(reasons).map(readReason);
  if (read.length === 0) return <span className="min-w-0 break-words text-fg-secondary">Not imported.</span>;
  const questionId = read.find((r) => r.questionId)?.questionId ?? null;
  return (
    <span className="min-w-0 break-words text-fg-secondary">
      {read.map((r) => plainMessage(r.text)).join(" ")}
      {questionId && (
        <>
          {" "}
          <a href={`/admin/questions?question=${encodeURIComponent(questionId)}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-link hover:underline" data-bulk-bank-link="">
            Open it in the Bank
          </a>
        </>
      )}
    </span>
  );
}
