"use client";

import { useSyncExternalStore } from "react";

/**
 * RESIL-ACCESS R21 (owner 31 Dec 2026): which third-party sign-in scripts could not load on THIS page — Cloudflare's
 * Turnstile (how many times: the first failure, then a failed reload) and Google's sign-in button. An ad-blocker, a VPN
 * or a school / office DNS filter blocks them. The security card reads this to tell the truth ("couldn't load on this
 * network") and to offer only a way around that can work. Page memory only; nothing is stored or sent.
 */
export type ScriptBlocks = { turnstile: number; google: boolean };

const NONE: ScriptBlocks = { turnstile: 0, google: false };
let current: ScriptBlocks = NONE;
const listeners = new Set<() => void>();

function emit(next: ScriptBlocks) {
  current = next;
  listeners.forEach((l) => l());
}

export function reportScriptBlocked(kind: "turnstile" | "google") {
  emit(kind === "turnstile" ? { ...current, turnstile: current.turnstile + 1 } : { ...current, google: true });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The blocks seen so far (server render: none). */
export function useScriptBlocks(): ScriptBlocks {
  return useSyncExternalStore(subscribe, () => current, () => NONE);
}
