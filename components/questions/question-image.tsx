"use client";

import { useCallback, useState } from "react";
import { ZoomIn } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { questionImageSrc } from "@/lib/images/question-image";
import { cn } from "@/lib/utils";

/**
 * BULK-IMPORT-IMAGES (owner, 2026-12-16): the ONE way a question figure or an option image is shown, on every screen.
 *   - only our own stored images, loaded from our own address (lib/images/question-image.ts); anything else is never
 *     requested: a short note is shown instead
 *   - a box of fixed shape, so the page does not jump when the image arrives; the image is never drawn larger than it is
 *     (object-scale-down) and never wider than 1600 px
 *   - white behind it in every theme: a transparent diagram stays readable in dark mode
 *   - tap to enlarge; tap again for the actual size (a wide diagram can be moved around on a phone)
 * Inside another control (a radio button, a label) use zoom={false} and put <EnlargeImageButton> next to that control.
 */
export interface QuestionImageProps {
  /** the stored address or our own one; null = the question has no image (nothing is drawn) */
  src: string | null | undefined;
  /** "Figure for question 12" / "Option A image" */
  alt: string;
  kind?: "figure" | "option";
  /** the question on screen now (exam, practice): load at once; lists and reviews stay lazy */
  eager?: boolean;
  zoom?: boolean;
  className?: string;
}

const BOX = {
  figure: "aspect-[16/9] max-h-80 w-full",
  option: "aspect-[2/1] max-h-36 w-full max-w-sm",
} as const;

export function QuestionImage({ src, alt, kind = "figure", eager = false, zoom = true, className }: QuestionImageProps) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  // an image in the server's HTML can fail before React listens: onError is never called for it, so look once on mount
  const checkLoaded = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth === 0) setFailed(true);
  }, []);
  if (!src) return null;
  const url = questionImageSrc(src);
  const box = cn("relative flex items-center justify-center overflow-hidden rounded-control border border-line bg-white", BOX[kind], className);

  if (!url) return <span className={cn(box, "p-3 text-center text-body-sm text-ink-700")} data-question-image="refused">This image is not available.</span>;
  if (failed && zoom) {
    return (
      <button type="button" onClick={() => setFailed(false)} className={cn(box, "focus-ring p-3 text-center text-body-sm text-ink-700")} data-question-image="failed">
        {alt} did not load. Tap to try again.
      </button>
    );
  }
  if (failed) return <span className={cn(box, "p-3 text-center text-body-sm text-ink-700")} data-question-image="failed">{alt} did not load.</span>;

  const image = (
    // eslint-disable-next-line @next/next/no-img-element -- stored at its final size (at most 1600 px, WebP), cached for a year
    <img ref={checkLoaded} src={url} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} onError={() => setFailed(true)} className="size-full max-w-[1600px] object-scale-down p-1.5" />
  );
  if (!zoom) return <span className={box} data-question-image={kind}>{image}</span>;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`${alt}. Enlarge`} className={cn(box, "focus-ring cursor-zoom-in")} data-question-image={kind}>
        {image}
        <span aria-hidden="true" className="absolute bottom-1.5 right-1.5 flex size-8 items-center justify-center rounded-badge border border-line bg-white text-ink-700">
          <ZoomIn className="size-4" />
        </span>
      </button>
      <EnlargedImage url={url} alt={alt} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** the enlarge button for an image that sits inside another control (a button cannot contain a button) */
export function EnlargeImageButton({ src, alt, className }: { src: string | null | undefined; alt: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const url = questionImageSrc(src);
  if (!url) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Enlarge: ${alt}`}
        className={cn("focus-ring flex size-12 items-center justify-center rounded-control bg-surface/90 text-fg shadow-xs hover:bg-ink-50", className)}
      >
        <ZoomIn aria-hidden="true" className="size-5" />
      </button>
      <EnlargedImage url={url} alt={alt} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function EnlargedImage({ url, alt, open, onClose }: { url: string; alt: string; open: boolean; onClose: () => void }) {
  const [actual, setActual] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) return;
        setActual(false);
        onClose();
      }}
      title={alt}
      variant="fullscreen"
    >
      {open && (
        <div className="overflow-auto rounded-control border border-line bg-white">
          <button type="button" onClick={() => setActual((a) => !a)} aria-label={actual ? "Fit to the screen" : "Show the actual size"} className={cn("focus-ring block", actual ? "w-max cursor-zoom-out" : "w-full cursor-zoom-in")}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the same stored file, already loaded */}
            <img src={url} alt={alt} draggable={false} className={cn("mx-auto block max-w-[1600px] p-2", actual ? "h-auto w-auto" : "max-h-[calc(100dvh-9rem)] w-full object-scale-down")} />
          </button>
        </div>
      )}
    </Dialog>
  );
}
