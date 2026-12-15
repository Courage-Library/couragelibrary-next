"use client";

import { useEffect, useRef, useState } from "react";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * ADMIN-UX-17: a tab's form values against what is saved. `dirty` is true only while they differ, so Save is on only when
 * there is something to save. New values from the server replace the form unless the person is in the middle of an edit.
 */
export function useDraft<T extends Record<string, string>>(server: T, onDirty: (dirty: boolean) => void) {
  const [base, setBase] = useState(server);
  const [form, setForm] = useState(server);
  const last = useRef(server);
  const key = JSON.stringify(server);
  useEffect(() => {
    const next = JSON.parse(key) as T;
    const before = last.current;
    last.current = next;
    setBase(next);
    setForm((f) => (same(f, before) ? next : f));
  }, [key]);
  const dirty = !same(form, base);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  return {
    form,
    dirty,
    set: (patch: Partial<T>) => setForm((f) => ({ ...f, ...patch })),
    /** the values the server just accepted */
    saved: (values: T) => {
      last.current = values;
      setBase(values);
      setForm(values);
    },
  };
}
