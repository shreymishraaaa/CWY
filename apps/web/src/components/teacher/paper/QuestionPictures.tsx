// A question's pictures in the editor: the figure(s) that are part of the
// question, and — for a question whose choices are pictures — one per option.
// Each can be added, cropped and turned, or removed. A crop is cut in the
// browser from what the picture came from and uploaded as a new picture, so
// what a student loads is exactly the frame the teacher drew.
import { useRef, useState, type ReactNode } from 'react';
import {
  MAX_QUESTION_IMAGES,
  type CustomPaperItem,
  type QuestionImageItem,
} from '@cwy/config/contracts';
import { apiErrorMessage } from '@/lib/api';
import {
  PICTURE_ACCEPT,
  WHOLE,
  cutPicture,
  pictureKeys,
  preparePicture,
  uploadPicture,
  usePictureUrls,
  type Box,
  type PictureEndpoints,
  type PreparedPicture,
  type Turn,
} from '@/lib/questionPictures';
import { PictureCropDialog } from './PictureCropDialog';
import type { PatchItem } from './PaperItemEditor';

const LETTER = (option: number) => String.fromCharCode(65 + option);

export interface QuestionPicturesApi {
  item: CustomPaperItem;
  locked: boolean;
  busy: boolean;
  error: string | null;
  urlOf: (key: string) => string | undefined;
  pick: (option: number | null) => void;
  crop: (image: QuestionImageItem) => void;
  remove: (image: QuestionImageItem) => void;
  /** The file input and the crop dialog; render once. */
  chrome: ReactNode;
}

/** One row's picture editing, shared by its question and its options. */
export function useQuestionPictures({
  item,
  endpoints,
  locked,
  onPatch,
}: {
  item: CustomPaperItem;
  /** Absent where pictures are not edited here: the section is not shown. */
  endpoints: PictureEndpoints | undefined;
  locked: boolean;
  onPatch: PatchItem;
}): QuestionPicturesApi {
  const images = item.images ?? [];
  const urls = usePictureUrls(endpoints, pictureKeys(images));
  // Pictures uploaded in this tab, shown from memory until their URL arrives.
  const [local, setLocal] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cropping, setCropping] = useState<QuestionImageItem | null>(null);
  const [cropError, setCropError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pickFor = useRef<number | null>(null);

  const urlOf = (key: string) => local[key] ?? urls.data?.[key];

  async function upload(picture: PreparedPicture): Promise<string> {
    if (!endpoints) throw new Error('Pictures cannot be added here.');
    const key = await uploadPicture(endpoints, picture);
    setLocal((was) => ({ ...was, [key]: URL.createObjectURL(picture.blob) }));
    return key;
  }

  async function add(file: File, option: number | null) {
    setBusy(true);
    setError(null);
    try {
      const picture = await preparePicture(file);
      const key = await upload(picture);
      // One picture per option: a new one replaces the old.
      const kept = option === null ? images : images.filter((image) => image.option !== option);
      // The figure the paper's reader pointed at is now here: one note fewer.
      const figures = [...(item.figures ?? [])];
      const noted = figures.findIndex((figure) => (figure.option ?? null) === option);
      if (noted >= 0) figures.splice(noted, 1);
      onPatch(item.index, {
        images: [
          ...kept,
          {
            key,
            width: picture.width,
            height: picture.height,
            ...(option === null ? {} : { option }),
          },
        ],
        figures,
      });
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveCrop(box: Box, turn: Turn) {
    const image = cropping;
    if (!image) return;
    const source = image.source ?? { key: image.key, box: WHOLE, rotate: 0 as Turn };
    const sourceUrl = urlOf(source.key);
    if (!sourceUrl) return;
    setBusy(true);
    setCropError(null);
    try {
      const cut = await cutPicture(sourceUrl, box, turn);
      const key = await upload(cut);
      onPatch(item.index, {
        images: images.map((entry) =>
          entry.key === image.key
            ? {
                ...entry,
                key,
                width: cut.width,
                height: cut.height,
                source: { key: source.key, box, rotate: turn },
              }
            : entry,
        ),
      });
      setCropping(null);
    } catch (err) {
      setCropError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const cropSource = cropping
    ? (cropping.source ?? { key: cropping.key, box: WHOLE, rotate: 0 })
    : null;
  const cropUrl = cropSource ? urlOf(cropSource.key) : undefined;

  const chrome = (
    <>
      <input
        ref={fileInput}
        type="file"
        accept={PICTURE_ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void add(file, pickFor.current);
        }}
      />
      {cropping && cropSource && cropUrl && (
        <PictureCropDialog
          url={cropUrl}
          initialBox={cropSource.box}
          initialTurn={(cropSource.rotate ?? 0) as Turn}
          saving={busy}
          error={cropError}
          onCancel={() => {
            setCropping(null);
            setCropError(null);
          }}
          onSave={(box, turn) => void saveCrop(box, turn)}
        />
      )}
    </>
  );

  return {
    item,
    locked,
    busy,
    error,
    urlOf,
    pick: (option) => {
      pickFor.current = option;
      fileInput.current?.click();
    },
    crop: (image) => {
      setCropError(null);
      setCropping(image);
    },
    remove: (image) =>
      onPatch(item.index, { images: images.filter((entry) => entry.key !== image.key) }),
    chrome,
  };
}

function Thumb({
  pictures,
  image,
  label,
  small = false,
}: {
  pictures: QuestionPicturesApi;
  image: QuestionImageItem;
  label: string;
  small?: boolean;
}) {
  const url = pictures.urlOf(image.key);
  const source = image.source?.key ?? image.key;
  return (
    <figure className="inline-flex flex-col gap-1">
      <div
        className={`flex items-center justify-center overflow-hidden rounded-lg border border-line bg-card ${small ? 'h-20 w-28' : 'h-36 w-52'}`}
      >
        {url ? (
          <img
            src={url}
            alt={image.alt ?? label}
            crossOrigin="anonymous"
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <span className="text-fs-11 text-slate-400">Loading…</span>
        )}
      </div>
      {!pictures.locked && (
        <figcaption className="flex gap-3 text-fs-11 font-semibold">
          <button
            type="button"
            disabled={pictures.busy || !pictures.urlOf(source)}
            onClick={() => pictures.crop(image)}
            className="text-forest hover:underline disabled:opacity-50"
          >
            Crop / turn
          </button>
          <button
            type="button"
            disabled={pictures.busy}
            onClick={() => pictures.remove(image)}
            className="text-red-600 hover:text-red-800 disabled:opacity-50"
          >
            Remove
          </button>
        </figcaption>
      )}
    </figure>
  );
}

/** The question's own pictures, and the figures the reader saw but could not cut out. */
export function QuestionPictureList({ pictures }: { pictures: QuestionPicturesApi }) {
  const { item } = pictures;
  const own = (item.images ?? []).filter((image) => image.option == null);
  const pending = item.figures ?? [];
  if (pictures.locked && own.length === 0) return null;
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-fs-11 font-semibold uppercase tracking-wide text-slate-500">
          Pictures
        </span>
        {!pictures.locked && own.length < MAX_QUESTION_IMAGES && (
          <button
            type="button"
            disabled={pictures.busy}
            onClick={() => pictures.pick(null)}
            className="text-xs font-semibold text-forest hover:underline disabled:opacity-50"
          >
            {pictures.busy ? 'Working…' : '+ Add picture'}
          </button>
        )}
        {own.length === 0 && !pictures.locked && (
          <span className="text-fs-11 text-slate-400">
            A diagram, graph or figure the question needs — PNG, JPEG or WEBP.
          </span>
        )}
      </div>
      {pending.length > 0 && (
        <p className="mt-1.5 rounded-lg bg-bin-orange-bg px-3 py-2 text-fs-11 text-bin-orange-text">
          The uploaded paper has {pending.length === 1 ? 'a figure' : `${pending.length} figures`}{' '}
          for this question —{' '}
          {pending
            .map((figure) =>
              figure.option != null
                ? `option ${LETTER(figure.option)} on page ${figure.page}`
                : `page ${figure.page}`,
            )
            .join(', ')}
          , not yet cut out. Use <strong>Find pictures in the paper</strong> at the top to cut{' '}
          {pending.length === 1 ? 'it' : 'them'} out, or add a screenshot of that part of the page
          here and crop it.
        </p>
      )}
      {own.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-3">
          {own.map((image, i) => (
            <Thumb key={image.key} pictures={pictures} image={image} label={`Figure ${i + 1}`} />
          ))}
        </div>
      )}
      {pictures.error && <p className="mt-1 text-xs text-red-700">{pictures.error}</p>}
    </div>
  );
}

/** An option's picture, or the link to add one. */
export function OptionPicture({
  pictures,
  option,
}: {
  pictures: QuestionPicturesApi;
  option: number;
}) {
  const image = (pictures.item.images ?? []).find((entry) => entry.option === option);
  if (image) {
    return <Thumb pictures={pictures} image={image} label={`Option ${LETTER(option)}`} small />;
  }
  if (pictures.locked) return null;
  return (
    <button
      type="button"
      disabled={pictures.busy}
      onClick={() => pictures.pick(option)}
      className="text-fs-11 font-semibold text-forest hover:underline disabled:opacity-50"
    >
      + Picture
    </button>
  );
}
