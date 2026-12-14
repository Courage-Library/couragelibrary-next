/**
 * ADMIN-UX-8: a page-provided label for the LAST part of the admin top-bar path (e.g. "SSC CGL" on an exam's page).
 * The default stays the URL path from breadcrumbs(pathname, nav); a page may only rename the last part's text — never
 * its link, never the other parts, never add a second path. A tiny client store (read with useSyncExternalStore by
 * the top bar, set by <AdminCrumbLabel>); every label is tied to the pathname it was set on, so it can never show on
 * another page (it is ignored as soon as the pathname changes, and removed when the page unmounts).
 * Pure module (no React, no env): the offline gate (scripts/test_admin_ux8.cjs) loads it.
 */
export interface CrumbLabelState {
  pathname: string;
  label: string;
}
export interface Crumb {
  label: string;
  href: string | null;
}

export const MAX_CRUMB_LABEL = 80;

let state: CrumbLabelState | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** A clean single-line label, or null (empty / not a string). */
export function cleanCrumbLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > MAX_CRUMB_LABEL ? `${s.slice(0, MAX_CRUMB_LABEL - 1)}…` : s;
}

export function setCrumbLabel(pathname: string, raw: unknown): void {
  const label = cleanCrumbLabel(raw);
  const next = label ? { pathname, label } : null;
  if (state?.pathname === next?.pathname && state?.label === next?.label) return;
  state = next;
  emit();
}

/** Removes the label only if it is still the one this page set (a newer page's label survives an older unmount). */
export function clearCrumbLabel(pathname: string): void {
  if (!state || state.pathname !== pathname) return;
  state = null;
  emit();
}

export function subscribeCrumbLabel(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getCrumbLabelState = (): CrumbLabelState | null => state;
export const getServerCrumbLabelState = (): CrumbLabelState | null => null;

/** The label for THIS pathname only (a label set on another page is never used). */
export function crumbLabelFor(s: CrumbLabelState | null, pathname: string): string | null {
  return s && s.pathname === pathname ? s.label : null;
}

/** The path with only the LAST part's text replaced (same href, same length); no label → the path unchanged. */
export function withCrumbLabel<T extends Crumb>(crumbs: T[], label: string | null): T[] {
  if (!label || crumbs.length === 0) return crumbs;
  return crumbs.map((c, i) => (i === crumbs.length - 1 ? { ...c, label } : c));
}
