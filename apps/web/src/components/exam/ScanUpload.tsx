// (c) Scan answer path: the pages of a written answer, each from the camera or
// a file, in order — then one upload of all of them and one submit.
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import Webcam from 'react-webcam';
import axios from 'axios';
import { MAX_SCAN_PAGES, UPLOAD_CONTENT_TYPES } from '@cwy/config/contracts';
import { api, uploadToS3 } from '@/lib/api';

interface ScanUploadProps {
  questionId: string;
  studentPaperId: string;
  disabled?: boolean;
  /** Called with every page's stored S3 key, in order, once all are uploaded. */
  onUploaded: (s3Keys: string[]) => void;
}

interface PresignResponse {
  uploadUrl: string;
  s3Key: string;
}

interface Page {
  id: string;
  blob: Blob;
  preview: string;
}

// Narrowed from `image/*`, which let the picker offer files the presign
// allowlist rejects — a GIF or a BMP came back as a 400 the student could not
// interpret. Derived from the contract so the two cannot drift.
const ACCEPTED_TYPES = Object.keys(UPLOAD_CONTENT_TYPES).join(',');

/** The longest side a page is uploaded at: handwriting stays sharp, a page stays small. */
const PAGE_MAX_SIDE = 2400;
/** A photo this small is sent as it is. */
const SHRINK_ABOVE_BYTES = 1_200_000;

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

/**
 * A phone photo is often 5–10 MB; five of them are slow on a school's
 * connection and a heavy call to grade. Redrawn at PAGE_MAX_SIDE as a JPEG.
 * A format the browser cannot draw (HEIC, mostly) goes up as it is.
 */
async function shrinkPage(blob: Blob): Promise<Blob> {
  if (blob.size <= SHRINK_ABOVE_BYTES || !/^image\/(jpeg|png|webp)$/.test(blob.type)) return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, PAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const shrunk = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    );
    return shrunk && shrunk.size < blob.size ? shrunk : blob;
  } catch {
    return blob;
  }
}

/**
 * Turn an upload failure into something the student can act on.
 *
 * The API's own message is already student-safe — every response uses the
 * `{ success, error }` envelope and never leaks internals — so prefer it over a
 * guess. Only a genuinely response-less failure is a connection problem, and
 * conflating the two is what made this unreportable: a 409 on an
 * already-submitted paper and a blocked CORS preflight read identically.
 */
function uploadErrorMessage(err: unknown, stage: 'presign' | 'put'): string {
  if (axios.isAxiosError(err)) {
    const status = err.response?.status;
    const serverMessage = (err.response?.data as { error?: string } | undefined)?.error;

    if (stage === 'presign') {
      if (serverMessage) return serverMessage;
      if (status === 429) return 'Too many uploads just now. Wait a moment and try again.';
      if (status) return `Could not start the upload (${status}). Please try again.`;
    } else if (status) {
      // The PUT reached S3 and was refused — a bucket or credential problem, not
      // anything the student can fix by retrying.
      return `The file was rejected by storage (${status}). Please report this.`;
    }

    if (err.code === 'ECONNABORTED') {
      return 'The upload timed out. Try again, or use a smaller photo.';
    }
  }
  return 'Upload failed. Please check your connection and try again.';
}

let pageSeq = 0;
const newPage = (blob: Blob): Page => ({
  id: `page-${++pageSeq}`,
  blob,
  preview: URL.createObjectURL(blob),
});

export function ScanUpload({ questionId, studentPaperId, disabled, onUploaded }: ScanUploadProps) {
  const webcamRef = useRef<Webcam>(null);
  const [mode, setMode] = useState<'camera' | 'file'>('camera');
  const [pages, setPages] = useState<Page[]>([]);
  // Taking another page: the camera or the picker shows again under the pages so far.
  const [adding, setAdding] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uploading = progress !== null && progress < 100;
  const full = pages.length >= MAX_SCAN_PAGES;

  // Each preview is an object URL; let them go when the panel does.
  const previews = useRef<string[]>([]);
  previews.current = pages.map((page) => page.preview);
  useEffect(() => () => previews.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const addPages = useCallback(
    (blobs: Blob[]) => {
      const room = Math.max(0, MAX_SCAN_PAGES - pages.length);
      setError(blobs.length > room ? `An answer can have up to ${MAX_SCAN_PAGES} pages.` : null);
      // Made here, not in the updater: StrictMode runs an updater twice, and
      // each run would open an object URL.
      const added = blobs.slice(0, room).map(newPage);
      setPages((current) => [...current, ...added]);
      setAdding(false);
    },
    [pages.length],
  );

  const capture = useCallback(async () => {
    const shot = webcamRef.current?.getScreenshot();
    if (!shot) return;
    addPages([await dataUrlToBlob(shot)]);
  }, [addPages]);

  const onFiles = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = '';
      if (files.length) addPages(files);
    },
    [addPages],
  );

  const removePage = (id: string) => {
    const gone = pages.find((page) => page.id === id);
    if (gone) URL.revokeObjectURL(gone.preview);
    const rest = pages.filter((page) => page.id !== id);
    setPages(rest);
    if (rest.length === 0) setAdding(true);
    setError(null);
  };

  const movePage = (from: number, to: number) =>
    setPages((current) => {
      if (to < 0 || to >= current.length) return current;
      const next = [...current];
      const [page] = next.splice(from, 1);
      next.splice(to, 0, page!);
      return next;
    });

  const upload = useCallback(async () => {
    if (pages.length === 0) return;
    setError(null);
    setProgress(0);
    // Which leg failed. A bare `catch` reported every cause as a connection
    // problem, including the ones the server had already explained.
    let stage: 'presign' | 'put' = 'presign';
    try {
      const keys: string[] = [];
      for (const [i, page] of pages.entries()) {
        const blob = await shrinkPage(page.blob);
        const contentType = blob.type || 'image/jpeg';
        // 1) Ask the Core API for a presigned PUT URL + the S3 key, per page.
        stage = 'presign';
        const { data } = await api.post<{ data: PresignResponse }>('/uploads/presign', {
          studentPaperId,
          questionId,
          contentType,
          // Its place in the answer, which names the stored file: page-01, page-02…
          page: i + 1,
        });
        const { uploadUrl, s3Key } = data.data;

        // 2) PUT the page straight to S3.
        //
        // This MUST go through `uploadToS3`, not the shared `api` instance. `api`
        // sets `withCredentials: true` for the session cookie, which turns the PUT
        // into a credentialed CORS request — and S3 never returns
        // `Access-Control-Allow-Credentials`, so the browser blocks the response no
        // matter how the bucket's CORS rule is written. It surfaced as an opaque
        // network error, i.e. "check your connection". Clearing `baseURL` alone was
        // not enough: interceptors and defaults live on the instance.
        stage = 'put';
        await uploadToS3(uploadUrl, blob, contentType, (percent) =>
          setProgress(Math.round(((i + percent / 100) / pages.length) * 100)),
        );
        keys.push(s3Key);
      }

      setProgress(100);
      onUploaded(keys);
    } catch (err) {
      setError(uploadErrorMessage(err, stage));
      setProgress(null);
    }
  }, [pages, questionId, studentPaperId, onUploaded]);

  return (
    <div>
      {pages.length > 0 && (
        <div className="mb-3">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
            <span className="font-semibold text-slate-700">
              {pages.length} page{pages.length === 1 ? '' : 's'} · in this order
            </span>
            <span>Up to {MAX_SCAN_PAGES}</span>
          </div>
          <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {pages.map((page, i) => (
              <li
                key={page.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-card"
              >
                <img
                  src={page.preview}
                  alt={`Page ${i + 1} of your answer`}
                  className="h-36 w-full bg-slate-50 object-contain"
                />
                <div className="flex items-center justify-between gap-1 border-t border-slate-200 px-2 py-1 text-xs">
                  <span className="font-semibold text-slate-700">Page {i + 1}</span>
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => movePage(i, i - 1)}
                      disabled={i === 0 || uploading}
                      aria-label={`Move page ${i + 1} earlier`}
                      className="rounded px-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      onClick={() => movePage(i, i + 1)}
                      disabled={i === pages.length - 1 || uploading}
                      aria-label={`Move page ${i + 1} later`}
                      className="rounded px-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                    >
                      →
                    </button>
                    <button
                      type="button"
                      onClick={() => removePage(page.id)}
                      disabled={uploading}
                      aria-label={`Remove page ${i + 1}`}
                      className="rounded px-1.5 text-slate-500 hover:bg-slate-100 hover:text-red-600 disabled:opacity-30"
                    >
                      ✕
                    </button>
                  </span>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {adding && !full && (
        <>
          <div className="mb-2 flex gap-2 text-sm">
            <button
              type="button"
              onClick={() => setMode('camera')}
              className={`rounded-full px-3 py-1 ${mode === 'camera' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              Camera
            </button>
            <button
              type="button"
              onClick={() => setMode('file')}
              className={`rounded-full px-3 py-1 ${mode === 'file' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              Upload files
            </button>
          </div>

          {mode === 'camera' ? (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-black">
              <Webcam
                ref={webcamRef}
                screenshotFormat="image/jpeg"
                screenshotQuality={0.92}
                forceScreenshotSourceSize
                videoConstraints={{
                  facingMode: 'environment',
                  width: { ideal: 1920 },
                  height: { ideal: 1080 },
                }}
                className="w-full"
              />
            </div>
          ) : (
            <label className="flex h-40 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 px-4 text-center text-sm text-slate-500">
              {pages.length === 0
                ? 'Tap to choose the photos of your answer'
                : `Tap to choose page ${pages.length + 1}`}
              <span className="text-xs text-slate-400">
                You can pick several pages at once — up to {MAX_SCAN_PAGES - pages.length} more.
              </span>
              <input
                type="file"
                accept={ACCEPTED_TYPES}
                multiple
                className="hidden"
                onChange={onFiles}
                disabled={disabled}
              />
            </label>
          )}

          <div className="mt-3 flex gap-2">
            {pages.length > 0 && (
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="flex-1 rounded-xl border border-slate-300 px-4 py-3 font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Cancel
              </button>
            )}
            {mode === 'camera' && (
              <button
                type="button"
                onClick={capture}
                disabled={disabled}
                className="flex-1 rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
              >
                {pages.length === 0 ? 'Capture page 1' : `Capture page ${pages.length + 1}`}
              </button>
            )}
          </div>
        </>
      )}

      {pages.length > 0 && !adding && (
        <div>
          {progress !== null && (
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{ width: `${progress}%`, backgroundColor: 'var(--bin-blue)' }}
              />
            </div>
          )}
          {error && (
            <p className="mt-2 text-sm" style={{ color: 'var(--danger)' }}>
              {error}
            </p>
          )}

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setAdding(true)}
              disabled={full || uploading}
              title={full ? `An answer can have up to ${MAX_SCAN_PAGES} pages` : undefined}
              className="flex-1 rounded-xl border border-slate-300 px-4 py-3 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
            >
              + Add page
            </button>
            <button
              type="button"
              onClick={upload}
              disabled={disabled || uploading}
              className="flex-1 rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
            >
              {progress === null
                ? `Submit ${pages.length} page${pages.length === 1 ? '' : 's'}`
                : progress < 100
                  ? 'Uploading…'
                  : 'Uploaded'}
            </button>
          </div>
        </div>
      )}

      {pages.length > 0 && adding && error && (
        <p className="mt-2 text-sm" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
