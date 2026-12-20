"use server";


import { guardAdminAction, sanitizeActionResult } from "@/lib/auth/require-admin";
import { revalidatePath } from "next/cache";
import { GamificationService, AdminRewardCatalogItem } from "@/services/gamification.service";
import { createAdminServerSupabaseClient } from "@/lib/supabase/server";
import { IMAGE_PROCESSING_UNAVAILABLE } from "@/lib/images/unavailable";

/**
 * Server Action: Create new reward in catalog
 */
export async function createRewardAction(input: {
  title: string;
  slug?: string;
  description?: string;
  rewardType: string;
  coinCost: number;
  stockQuantity?: number;
  imageUrl?: string | null;
  isActive?: boolean;
  displayOrder?: number;
  metadata?: Record<string, unknown>;
}): Promise<{ success: boolean; reward?: AdminRewardCatalogItem; error?: string }> {
  const __auth = await guardAdminAction({ permission: "rewards.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth.ok) return __auth;

  const result = await GamificationService.adminCreateReward(input);
  if (result.success) {
    revalidatePath("/admin/rewards");
    revalidatePath("/admin/gamification");
    revalidatePath("/store");
    revalidatePath("/wallet");
  }
  return sanitizeActionResult("createRewardAction", await (result));
}

/**
 * Server Action: Update existing reward in catalog
 */
export async function updateRewardAction(
  id: string,
  updates: Partial<{
    title: string;
    slug: string;
    description: string;
    rewardType: string;
    coinCost: number;
    stockQuantity: number;
    imageUrl: string | null;
    isActive: boolean;
    displayOrder: number;
    metadata: Record<string, unknown>;
  }>
): Promise<{ success: boolean; error?: string }> {
  const __auth1 = await guardAdminAction({ permission: "rewards.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth1.ok) return __auth1;

  const result = await GamificationService.adminUpdateReward(id, updates);
  if (result.success) {
    revalidatePath("/admin/rewards");
    revalidatePath("/admin/gamification");
    revalidatePath("/store");
    revalidatePath("/wallet");
  }
  return sanitizeActionResult("updateRewardAction", await (result));
}

/**
 * Server Action: Toggle active status of a reward
 */
export async function toggleRewardActiveAction(
  id: string,
  isActive: boolean
): Promise<{ success: boolean; error?: string }> {
  const __auth2 = await guardAdminAction({ permission: "rewards.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth2.ok) return __auth2;

  const result = await GamificationService.adminToggleRewardActive(id, isActive);
  if (result.success) {
    revalidatePath("/admin/rewards");
    revalidatePath("/admin/gamification");
    revalidatePath("/store");
    revalidatePath("/wallet");
  }
  return sanitizeActionResult("toggleRewardActiveAction", await (result));
}

/**
 * Server Action: Update fulfillment status of a redemption claim
 */
export async function updateRedemptionStatusAction(
  claimId: string,
  updates: {
    status: string;
    trackingCode?: string;
    adminNotes?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  const __auth3 = await guardAdminAction({ permission: "rewards.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth3.ok) return __auth3;

  const result = await GamificationService.adminUpdateRedemptionStatus(claimId, updates);
  if (result.success) {
    revalidatePath("/admin/rewards");
    revalidatePath("/store");
  }
  return sanitizeActionResult("updateRedemptionStatusAction", await (result));
}

/**
 * Server Action: Upload & Optimize Reward Product Image to Supabase Storage
 * CF-IMAGES-HEALTH Part 1 (owner, 2026-12-15): NO SVG. The bytes decide (PNG / JPEG / WebP / GIF), ≤ 1 MB and
 * ≤ 25 megapixels, re-encoded to WebP ≤ 1600 px wide with metadata removed, stored at rewards/<sha256>.webp with
 * upsert: false — the file name, the browser type and the reward id never reach the path, and no other file is ever
 * overwritten (lib/images/content-upload.ts). Admin only.
 */
export async function uploadRewardImageAction(
  formData: FormData
): Promise<{ success: boolean; url?: string; size?: number; format?: string; error?: string }> {
  const __auth4 = await guardAdminAction({ permission: "rewards.manage" }) /* SEC-1B Q1: admin only */;
  if (!__auth4.ok) return __auth4;

  const { storeContentImage } = await import("@/lib/images/content-upload"); // loaded on use (server-only pipeline)
  const stored = await storeContentImage(formData.get("file"), createAdminServerSupabaseClient(), "reward").catch(() => ({ ok: false as const, message: IMAGE_PROCESSING_UNAVAILABLE }));
  if (!stored.ok) return { success: false, error: stored.message };

  revalidatePath("/admin/rewards");
  revalidatePath("/store");

  return {
    success: true,
    url: stored.url,
    size: stored.bytes,
    format: "image/webp",
  };
}
