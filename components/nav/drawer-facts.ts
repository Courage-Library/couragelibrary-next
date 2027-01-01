import { DRAWER_FACTS_PATH, type DrawerFacts } from "@/lib/drawer/facts";

/**
 * UI-1 avatar drawer — the LAZY chunk (owner: no extra read on every page, the shell's first client script must not
 * grow). StudentNavEnhancer imports this with import() only when the drawer opens; it fetches the student's own facts
 * once (again after a minute) and fills the drawer's hidden [data-fact] spots. Each spot is shown only when its fact is
 * a real string; a failed fetch, a non-OK answer or a missing fact keeps (or puts) it hidden.
 */
const TTL_MS = 60_000;
let last: { at: number; facts: Promise<DrawerFacts | null> } | null = null;

function load(): Promise<DrawerFacts | null> {
  if (!last || Date.now() - last.at > TTL_MS) {
    const facts = fetch(DRAWER_FACTS_PATH, { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<DrawerFacts>) : null))
      .catch(() => null);
    last = { at: Date.now(), facts };
  }
  return last.facts;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function put(panel: HTMLElement, key: string, text: string | null): boolean {
  panel.querySelectorAll<HTMLElement>(`[data-fact="${key}"]`).forEach((el) => {
    const slot = el.querySelector<HTMLElement>("[data-fact-text]") ?? el;
    if (text) slot.textContent = text;
    el.hidden = !text;
  });
  return !!text;
}

export async function fillFacts(panel: HTMLElement): Promise<void> {
  const f = await load();
  put(panel, "exam", str(f?.exam));
  const streak = put(panel, "streak", str(f?.streak?.text));
  panel.querySelectorAll<HTMLElement>('[data-fact="streak"]').forEach((el) => el.toggleAttribute("data-on", streak && f?.streak?.on === true));
  const locked = put(panel, "locked", str(f?.locked));
  put(panel, "due", str(f?.due));
  put(panel, "caToday", str(f?.caToday));
  put(panel, "plan", str(f?.plan));
  panel.querySelectorAll<HTMLElement>("[data-fact-chips]").forEach((el) => (el.hidden = !(streak || locked)));
}
