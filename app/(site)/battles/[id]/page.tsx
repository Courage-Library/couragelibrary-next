import { requireFeatureOrNotFound } from "@/lib/features/gates";
import React from "react";
import { notFound, redirect } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { BattleService } from "@/services/battle.service";
import { BattleArenaClient } from "./arena-client";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function BattleArenaPage({ params }: Props) {
  requireFeatureOrNotFound("BATTLES");
  const { id } = await params;
  // PAGE-AUTH-REDIRECTS: the page's own guard (the middleware's 307 is only the first layer)
  const session = await getServerSession();
  if (session.state === "error") return <SessionUnavailable />;
  if (session.state === "none") redirect(loginRedirectPath(`/battles/${id}`));
  const room = await BattleService.getBattleRoomDetails(id);

  if (!room) {
    notFound();
  }

  return <BattleArenaClient initialRoom={room} />;
}
