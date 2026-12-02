// The pictures that are part of a question, as a student sees them: under its
// text, each one tappable to view at full size — a labelled diagram on a phone
// is often too small to read in place.
//
// The full-size view is portalled to the page body: a question also shows on a
// task card, which flips in 3D, and a fixed overlay inside a transformed
// parent is held to that parent's box instead of the screen. A surface that
// closes on a click outside itself skips clicks inside `[data-figure-viewer]`.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { QuestionImageDTO } from '@/types';

/** One picture, at most `maxHeight` tall in place, full size on tap. */
export function QuestionFigure({
  image,
  label,
  className = 'max-h-80',
}: {
  image: QuestionImageDTO;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block max-w-full rounded-xl border border-line bg-white p-1.5"
        aria-label={`${label} — view full size`}
      >
        <img
          src={image.url}
          alt={image.alt || label}
          width={image.width ?? undefined}
          height={image.height ?? undefined}
          draggable={false}
          className={`h-auto w-auto max-w-full object-contain ${className}`}
        />
      </button>
      {open &&
        createPortal(
          <div
            data-figure-viewer=""
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onClick={() => setOpen(false)}
          >
            <img
              src={image.url}
              alt={image.alt || label}
              className="max-h-full max-w-full rounded-lg bg-white object-contain"
            />
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="absolute right-4 top-4 rounded-full bg-card px-3 py-1 text-sm font-semibold text-ink"
            >
              Close
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}

/**
 * The question's own pictures — not its options' — under its text. A compact
 * surface (a task card) passes a smaller `imageClassName` and its own layout.
 */
export function QuestionFigures({
  images,
  className = 'mt-3',
  imageClassName,
}: {
  images?: QuestionImageDTO[] | null;
  className?: string;
  imageClassName?: string;
}) {
  const own = (images ?? []).filter((image) => image.option == null);
  if (own.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-3 ${className}`}>
      {own.map((image, i) => (
        <QuestionFigure
          key={image.url}
          image={image}
          label={own.length > 1 ? `Figure ${i + 1}` : 'Figure'}
          className={imageClassName}
        />
      ))}
    </div>
  );
}
