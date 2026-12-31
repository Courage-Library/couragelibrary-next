import { NotFoundContent } from "@/components/errors/not-found-content";

/** UI-0: a notFound() in the focus group renders inside its own frame (as app/(exam)/not-found.tsx). */
export default function GroupNotFound() {
  return <NotFoundContent />;
}
