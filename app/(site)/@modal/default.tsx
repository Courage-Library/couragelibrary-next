/**
 * ONBOARD-FIX-1: the popup slot of the site layout is empty on every page (a direct load, a refresh, any page that is
 * not an intercepted /settings URL). The Settings popup lives in (.)settings.
 */
export default function NoPopup() {
  return null;
}
