import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { GamificationService } from "@/services/gamification.service";
import { revalidatePath } from "next/cache";
import { COINS_PAUSED_REASON, isCoinsEnabled } from "@/lib/coins/flag";
import { isRedeemKey } from "@/lib/coins/redeem";

/**
 * RESIL-ACCESS R15 (owner 31 Dec 2026): order is sign-in (401) → coins switch (409 {code:"paused"} while coins are off,
 * before any coin data is read) → body (the client's idempotency key is required) → the one locked transaction in
 * GamificationService.redeemStoreReward. A retry with the same key returns the first claim and never charges twice.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient();
    const { data: { user }, error: authErr } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ success: false, error: "Unauthorized. Please sign in." }, { status: 401 });
    }

    if (!isCoinsEnabled()) {
      return NextResponse.json({ success: false, code: "paused", error: COINS_PAUSED_REASON }, { status: 409 });
    }

    let body: { rewardId?: unknown; shippingDetails?: unknown; idempotencyKey?: unknown } | null;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
    }
    const { rewardId, shippingDetails, idempotencyKey } = body ?? {};

    if (!rewardId || typeof rewardId !== "string") {
      return NextResponse.json({ success: false, error: "Invalid reward selection." }, { status: 400 });
    }
    if (!isRedeemKey(idempotencyKey)) {
      return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
    }

    const result = await GamificationService.redeemStoreReward({
      userId: user.id,
      rewardId,
      idempotencyKey,
      shippingDetails: shippingFrom(shippingDetails),
    });

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error || "Redemption failed." }, { status: 400 });
    }

    // Invalidate relevant cache paths
    try {
      revalidatePath("/store");
      revalidatePath("/wallet");
      revalidatePath("/dashboard");
    } catch (e) {
      console.warn("[/api/store/redeem] Revalidation notice:", e);
    }

    return NextResponse.json({
      success: true,
      remainingBalance: result.remainingBalance,
      claimId: result.claimId,
      rewardTitle: result.rewardTitle,
      replayed: result.replayed === true,
    });
  } catch (err: unknown) {
    console.error("[/api/store/redeem] Unhandled error:", err);
    return NextResponse.json({ success: false, error: "An unexpected server error occurred." }, { status: 500 });
  }
}

/** Only the six string fields of the delivery form; anything else is dropped. */
function shippingFrom(raw: unknown): { fullName?: string; phone?: string; address?: string; city?: string; state?: string; pincode?: string } | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : undefined);
  return { fullName: s("fullName"), phone: s("phone"), address: s("address"), city: s("city"), state: s("state"), pincode: s("pincode") };
}
