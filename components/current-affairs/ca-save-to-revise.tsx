"use client";

/**
 * CA-8.4 (owner D5): "Save to revise" — rendered only once the server says this student has answered the story's
 * question (caSaveToReviseAction). Before that, nothing is shown (no disabled or coming-soon control, owner 30 Dec).
 * The save is the existing Memory Lock add (fixed result copy from content/memory-lock).
 */
import { useEffect, useState, useTransition } from "react";
import { caSaveToReviseAction } from "@/app/(site)/current-affairs/actions";
import { addToMemoryLockAction } from "@/app/(site)/memory-lock/actions";
import { MEMORY_LOCK } from "@/content/memory-lock";

export function CaSaveToRevise({ slug }: { slug: string }) {
  const [questionId, setQuestionId] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let live = true;
    caSaveToReviseAction({ slug })
      .then((r) => live && setQuestionId(r?.questionId ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [slug]);

  if (!questionId) return null;
  const done = code === "ADDED" || code === "ALREADY_ADDED";
  return (
    <span data-ca-save-to-revise="">
      <button
        type="button"
        className="cas-btn"
        disabled={pending || done}
        onClick={() => start(async () => setCode(await addToMemoryLockAction({ questionId }).catch(() => "FAILED")))}
      >
        {done ? "Saved to revise" : "Save to revise"}
      </button>
      <span role="status" style={{ marginLeft: 8, fontSize: 14 }}>
        {code ? MEMORY_LOCK.addResults[code] ?? MEMORY_LOCK.addResults.FAILED : ""}
      </span>
    </span>
  );
}
