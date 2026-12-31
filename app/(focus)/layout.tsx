import { isCoinsEnabled } from "@/lib/coins/flag";
import { CoinsFlagProvider } from "@/lib/coins/flag-context";

/**
 * UI-0 FOUNDATION (owner 31 Dec 2026): the FOCUS route group — practice, Memory Lock and drill sessions run with NO student
 * shell (no sidebar, top bar, bottom bar or footer), like the exam console in app/(exam). Chosen by the ROUTE GROUP, never
 * the request path (a layout is not re-rendered on client navigation, so only a group gives the right frame both ways).
 * Each session's own layout adds the FocusFrame with its one way out. Reads no session, cookie or header.
 */
export default function FocusLayout({ children }: { children: React.ReactNode }) {
  return <CoinsFlagProvider enabled={isCoinsEnabled()}>{children}</CoinsFlagProvider>;
}
