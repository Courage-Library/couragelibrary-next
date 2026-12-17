import { Badge } from "@/components/ui/badge";

/**
 * IMPORTER-POLISH-B — "PYQ · SSC CGL 2026 · 22 Oct · Shift 2" (lib/questions/past-paper.ts writes the text). Practice, Memory
 * Lock, results and the Mistake Vault; NEVER in a mock or live test that is being taken (owner). No tag → nothing.
 */
export function PastPaperTag({ tag, className }: { tag: string | null | undefined; className?: string }) {
  if (!tag) return null;
  return (
    <Badge data-pyq-tag="" className={`w-fit max-w-full ${className ?? ""}`}>
      {tag}
    </Badge>
  );
}
