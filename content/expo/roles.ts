/**
 * EXPO-2 scene 9 role tiles (spec §2.9). `image` is a path under /public (a free-licence or AI image the owner adds) with
 * its `alt`; while it is null the tile shows its icon — never a visible placeholder label. Gated by scripts/test_expo2.cjs.
 */
export type ExpoRoleIcon = "office" | "shield" | "star" | "train";

export interface ExpoRole {
  key: string;
  label: string;
  icon: ExpoRoleIcon;
  image: { src: string; alt: string } | null;
}

export const EXPO_ROLES: readonly ExpoRole[] = [
  { key: "ssc", label: "SSC officer", icon: "office", image: null },
  { key: "defence", label: "Army & Defence", icon: "shield", image: null },
  { key: "police", label: "Police", icon: "star", image: null },
  { key: "rail-bank", label: "Railway & Banking", icon: "train", image: null },
];

/** scene 3's five exam chips: only `slug` "ssc-cgl" may ever read "Live" (spec §0), and only when the live-category read says so */
export const EXPO_EXAM_CHIPS: readonly { label: string; slug: string | null }[] = [
  { label: "SSC CGL", slug: "ssc-cgl" },
  { label: "SSC GD", slug: null },
  { label: "Railway", slug: null },
  { label: "Police", slug: null },
  { label: "Banking", slug: null },
];

/** scene 5's learn card links to the real lesson only once it is published; null = no link (spec §2.5) */
export const EXPO_SUCCESSIVE_LESSON_HREF: string | null = null;

/** kiosk QR (owner 4 Dec 2026): a static image that opens https://couragelibrary.in/expo?ref=booth — kiosk mode only */
export const EXPO_QR_SRC = "/expo/qr.png";
