"use client";

import React, { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { InlineConfirm } from "@/components/admin/patterns/inline-confirm";

/**
 * STEP3-ALIGN — "Start over" of the bulk importer (steps 2 and 3): it asks inside the page before anything is cleared (no
 * browser dialog). Nothing runs before the second click; Keep and Escape change nothing. Gate: scripts/test_step3_align.cjs.
 */
export function StartOver({ onConfirm, className }: { onConfirm: () => void; className: string }) {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const kept = useRef(false);

  // Keep: the keyboard is back on the button that opened the question
  useEffect(() => {
    if (!asking && kept.current) {
      kept.current = false;
      trigger.current?.focus();
    }
  }, [asking]);

  if (!asking) {
    return (
      <button ref={trigger} type="button" onClick={() => setAsking(true)} className={className} data-start-over="">
        <RotateCcw aria-hidden="true" className="size-3.5" /> Start over
      </button>
    );
  }
  return (
    <InlineConfirm
      question="Start over?"
      detail="The pasted CSV, the rows you fixed here and the pictures you added are cleared from this page."
      confirmLabel="Yes, clear it"
      danger
      onConfirm={() => {
        setAsking(false);
        onConfirm();
      }}
      onCancel={() => {
        kept.current = true;
        setAsking(false);
      }}
      className="w-full [&>p]:basis-60"
    />
  );
}
