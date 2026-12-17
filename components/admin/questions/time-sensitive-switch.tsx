"use client";

import React, { useState, useTransition } from "react";
import { qfSetTimeSensitiveAction } from "@/actions/question-factory.actions";

/**
 * IMPORTER-POLISH-B — the reviewer's switch (Review and Bank). It saves at once and is written to the audit log. A question that
 * is marked is never selected for mocks, practice or Daily 10Q; a mock test that already has it is not changed (said here).
 */
export function TimeSensitiveSwitch({ questionId, initial }: { questionId: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [isPending, start] = useTransition();

  const change = (value: boolean) => {
    setNote(null);
    start(async () => {
      const res = (await qfSetTimeSensitiveAction(questionId, value).catch(() => null)) as { success?: boolean; error?: unknown; message?: unknown; data?: { mocks: number } } | null;
      if (res?.success !== true) {
        const why = typeof res?.message === "string" ? res.message : typeof res?.error === "string" ? res.error : "The change was not saved.";
        setNote({ text: why, error: true });
        return;
      }
      setOn(value);
      const mocks = res.data?.mocks ?? 0;
      setNote({
        text: value && mocks > 0 ? `Saved. It is already in ${mocks} mock ${mocks === 1 ? "test, which is" : "tests, which are"} not changed. Replace it there if its answer is out of date.` : "Saved.",
        error: false,
      });
    });
  };

  return (
    <div data-time-sensitive={on ? "on" : "off"}>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[14px] text-fg">
        <input type="checkbox" checked={on} disabled={isPending} onChange={(e) => change(e.target.checked)} className="size-5 shrink-0" />
        Time-sensitive: its answer can change
      </label>
      <p className="pl-7 text-[13px] text-fg-secondary">Not used in mock tests, practice or Daily 10Q while this is on.</p>
      <p role="status" className={`pl-7 text-[13px] ${note?.error ? "font-semibold text-danger-700" : "text-fg"}`}>{note?.text}</p>
    </div>
  );
}
