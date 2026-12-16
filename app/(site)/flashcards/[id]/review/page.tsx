import React from "react";
import { notFound, redirect } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/safe-redirect";
import { getServerSession } from "@/lib/auth/session";
import { SessionUnavailable } from "@/components/auth/session-unavailable";
import { FlashcardService } from "@/services/flashcard.service";
import { FlashcardReviewClient } from "./review-client";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function FlashcardReviewPage({ params }: Props) {
  const { id } = await params;
  // PAGE-AUTH-REDIRECTS: the page's own guard (the middleware's 307 is only the first layer)
  const auth = await getServerSession();
  if (auth.state === "error") return <SessionUnavailable />;
  if (auth.state === "none") redirect(loginRedirectPath(`/flashcards/${id}/review`));
  const session = await FlashcardService.getDeckCardsForReview(id);

  if (!session || session.cards.length === 0) {
    notFound();
  }

  return <FlashcardReviewClient session={session} />;
}