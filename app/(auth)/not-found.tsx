import { NotFoundContent } from "@/components/errors/not-found-content";

/** AUTH-FRAME-1: a notFound() in this group renders inside its own frame. */
export default function GroupNotFound() {
  return <NotFoundContent />;
}
