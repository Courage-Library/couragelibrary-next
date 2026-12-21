/**
 * ONBOARD-1 Phase C (decision 131) — the Courage animal a student shows. Pure; shared by the screens, the server action and
 * the offline gate (scripts/test_onboard1_c.cjs). The database (migration 183, user_profiles.avatar_choice CHECK) allows
 * the same 11 values again. The tiger is Veer's (Courage Library) and is never a student choice.
 *   avatar_choice NULL (default) → the animal in the automatic username ("eagle_4821" → eagle), else initials.
 *   Initials come from the USERNAME, never the real name: the real name stays hidden (decision 105 default).
 */
import { AUTO_ANIMALS } from "@/lib/profile/username";

export const AVATAR_ANIMALS = AUTO_ANIMALS;
export type AvatarAnimal = (typeof AVATAR_ANIMALS)[number];
export type AvatarChoice = AvatarAnimal | "initials";
export const AVATAR_CHOICES: readonly AvatarChoice[] = [...AVATAR_ANIMALS, "initials"];

/** the strength each animal stands for (decision 131 design) */
export const ANIMAL_STRENGTH: Record<AvatarAnimal, string> = {
  lion: "Leadership",
  eagle: "Focus",
  elephant: "Memory",
  owl: "Wisdom",
  peacock: "Confidence",
  horse: "Stamina",
  rhino: "Determination",
  dolphin: "Smart thinking",
  fox: "Strategy",
  butterfly: "Transformation",
};

export const ANIMAL_NAME: Record<AvatarAnimal, string> = {
  lion: "Lion",
  eagle: "Eagle",
  elephant: "Elephant",
  owl: "Owl",
  peacock: "Peacock",
  horse: "Horse",
  rhino: "Rhino",
  dolphin: "Dolphin",
  fox: "Fox",
  butterfly: "Butterfly",
};

export function isAvatarChoice(v: unknown): v is AvatarChoice {
  return typeof v === "string" && (AVATAR_CHOICES as readonly string[]).includes(v);
}

/** "prakash_cgl" → "PC", "eagle_4821" → "E", "aspirant_123456" → "A"; no username → "?" */
export function usernameInitials(username: string | null | undefined): string {
  const parts = String(username ?? "")
    .toLowerCase()
    .split("_")
    .map((p) => p.replace(/[^a-z]/g, ""))
    .filter(Boolean);
  return (parts.slice(0, 2).map((p) => p[0]).join("") || "?").toUpperCase();
}

export type ResolvedAvatar = { kind: "animal"; animal: AvatarAnimal } | { kind: "initials"; text: string };

/** What to draw: the saved choice; else the username's animal; else initials. */
export function resolveAvatar(choice: unknown, username: string | null | undefined): ResolvedAvatar {
  if (isAvatarChoice(choice)) return choice === "initials" ? { kind: "initials", text: usernameInitials(username) } : { kind: "animal", animal: choice };
  const m = /^([a-z]+)_\d{4,5}$/.exec(String(username ?? ""));
  const fromName = m && (AVATAR_ANIMALS as readonly string[]).includes(m[1]) ? (m[1] as AvatarAnimal) : null;
  return fromName ? { kind: "animal", animal: fromName } : { kind: "initials", text: usernameInitials(username) };
}
