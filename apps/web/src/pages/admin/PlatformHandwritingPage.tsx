/**
 * The handwriting reader (/admin/handwriting) — the super admin's alone.
 *
 * Upload a picture of handwriting, or take one with the device's camera, and AI
 * reads out what is written, line for line, leaving printed text out. The
 * operator chooses the reader: the model that reads students' answer scans in
 * an exam (the default), or a lighter one. With the camera the view stays live,
 * so a page can be read, moved, and read again; every reading of the visit is
 * listed for comparing, in this tab's memory only.
 *
 * Nothing is kept on the server: the API deletes the picture once it has been
 * read, so reading it again uploads it again.
 *
 * The confidence band is the scan grader's own threshold, so what reads as
 * "hard to read" here is exactly what would send a student's scan to review.
 */
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  MAX_IMAGE_BYTES,
  MIN_SCAN_CONFIDENCE,
  UPLOAD_CONTENT_TYPES,
  type HandwritingReader as Reader,
  type HandwritingReaderDTO,
  type HandwritingReadingDTO,
} from '@cwy/config/contracts';
import { apiErrorMessage, apiGet, apiPost, uploadToS3 } from '@/lib/api';
import { useClaims } from '@/hooks/useSession';
import { Button, Card, StudentPage, StudentPageHeader } from '@/components/ds';
import { CameraCapture } from '@/components/admin/CameraCapture';
import { NotFoundPage } from '@/pages/NotFoundPage';

const ACCEPT = Object.keys(UPLOAD_CONTENT_TYPES).join(',');
const MAX_MB = Math.floor(MAX_IMAGE_BYTES / 1024 / 1024);

type Stage = 'idle' | 'uploading' | 'reading';
type Source = 'upload' | 'camera';

/** How each reader is offered. The model's name comes from the API, as it is now. */
const READER_COPY: Record<Reader, { label: string; hint: string }> = {
  scan: {
    label: 'Student answer model',
    hint: "The model that reads students' scanned answers in an exam — its reading is what a student's scan would get.",
  },
  handwriting: {
    label: 'Quick reader',
    hint: 'A lighter, cheaper model, for a fast look at what a page says.',
  },
};

const SOURCE_LABEL: Record<Source, string> = {
  upload: 'Upload a picture',
  camera: 'Use the camera',
};

/** Readings kept on the page for comparing; past this the oldest is dropped. */
const MAX_ATTEMPTS = 20;

/** One reading this visit: what was read, by which reader, and what came back. */
interface Attempt {
  id: number;
  at: Date;
  source: Source;
  file: File;
  /** An object URL of the picture, or null for a HEIC a browser cannot draw. */
  thumb: string | null;
  reader: Reader;
  reading?: HandwritingReadingDTO;
  error?: string;
}

function sizeLabel(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function clock(at: Date): string {
  return at.toTimeString().slice(0, 8);
}

/** Why a file cannot be read, or null when it can. */
function fileProblem(file: File): string | null {
  if (!(file.type in UPLOAD_CONTENT_TYPES)) return 'Use a JPEG, PNG, WEBP or HEIC picture.';
  if (file.size > MAX_IMAGE_BYTES) return `That picture is over ${MAX_MB} MB.`;
  return null;
}

export function PlatformHandwritingPage() {
  const superAdmin = useClaims()?.platformRole === 'PLATFORM_SUPER_ADMIN';
  // A console that is not yours answers "not found", like every other.
  if (!superAdmin) return <NotFoundPage />;
  return <HandwritingReader />;
}

function HandwritingReader() {
  const [source, setSource] = useState<Source>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [stage, setStage] = useState<Stage>('idle');
  const [progress, setProgress] = useState(0);
  const [reader, setReader] = useState<Reader>('scan');
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);

  const readers = useQuery({
    queryKey: ['platform', 'handwriting', 'readers'],
    queryFn: () => apiGet<HandwritingReaderDTO[]>('/platform/handwriting/readers'),
    staleTime: Infinity,
  });
  const modelOf = (r: Reader) => readers.data?.find((entry) => entry.reader === r)?.model;

  // Every object URL this page made — the upload preview and each reading's
  // thumbnail — revoked when the page goes.
  const previewRef = useRef<string | null>(null);
  const thumbsRef = useRef(new Set<string>());
  useEffect(() => {
    const thumbs = thumbsRef.current;
    return () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
      thumbs.forEach((url) => URL.revokeObjectURL(url));
      thumbs.clear();
    };
  }, []);

  const settle = (id: number, patch: Partial<Attempt>) =>
    setAttempts((list) => list.map((a) => (a.id === id ? { ...a, ...patch } : a)));

  const read = useMutation({
    mutationFn: async ({ attempt }: { attempt: Attempt }) => {
      setStage('uploading');
      setProgress(0);
      const { file: picked, reader: by } = attempt;
      const { uploadUrl, s3Key } = await apiPost<{ uploadUrl: string; s3Key: string }>(
        '/platform/handwriting/presign',
        { contentType: picked.type, sizeBytes: picked.size },
      );
      await uploadToS3(uploadUrl, picked, picked.type, setProgress);
      setStage('reading');
      return apiPost<HandwritingReadingDTO>('/platform/handwriting/read', { s3Key, reader: by });
    },
    onSuccess: (reading, { attempt }) => settle(attempt.id, { reading }),
    onError: (err, { attempt }) => settle(attempt.id, { error: apiErrorMessage(err) }),
    onSettled: () => setStage('idle'),
  });

  /** Read one picture — an upload, or a photo just taken — as a new reading of this visit. */
  function readPicture(picked: File, from: Source) {
    if (read.isPending) return;
    const attempt: Attempt = {
      id: nextId.current++,
      at: new Date(),
      source: from,
      file: picked,
      // A browser outside Safari cannot draw HEIC; it is still read.
      thumb: picked.type === 'image/heic' ? null : URL.createObjectURL(picked),
      reader,
    };
    if (attempt.thumb) thumbsRef.current.add(attempt.thumb);
    const next = [attempt, ...attempts];
    for (const dropped of next.slice(MAX_ATTEMPTS)) {
      if (dropped.thumb) {
        URL.revokeObjectURL(dropped.thumb);
        thumbsRef.current.delete(dropped.thumb);
      }
    }
    setAttempts(next.slice(0, MAX_ATTEMPTS));
    setSelectedId(attempt.id);
    read.mutate({ attempt });
  }

  function choose(picked: File | undefined) {
    if (!picked || read.isPending) return;
    const problem = fileProblem(picked);
    setPickError(problem);
    if (problem) return;
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = picked.type === 'image/heic' ? null : URL.createObjectURL(picked);
    setPreview(previewRef.current);
    setFile(picked);
    read.reset();
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files?.[0]);
  }

  const busy = read.isPending;
  const selected = attempts.find((a) => a.id === selectedId) ?? attempts[0];
  const working =
    stage === 'uploading'
      ? `Uploading… ${progress}%`
      : stage === 'reading'
        ? 'Reading the handwriting…'
        : null;

  return (
    <StudentPage>
      <StudentPageHeader
        title="Handwriting reader"
        subtitle="Upload a picture of handwriting, or take one with the camera, and AI reads out what is written, line for line. Printed text is left out."
      />

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card
          title="Picture"
          hint={
            source === 'upload'
              ? `JPEG, PNG, WEBP or HEIC, up to ${MAX_MB} MB`
              : 'Live from this device’s camera'
          }
        >
          <div className="flex flex-col gap-4">
            <div
              className="flex flex-wrap gap-2"
              role="radiogroup"
              aria-label="Where the picture comes from"
            >
              {(Object.keys(SOURCE_LABEL) as Source[]).map((option) => (
                <Button
                  key={option}
                  size="sm"
                  variant={source === option ? 'primary' : 'secondary'}
                  aria-pressed={source === option}
                  disabled={busy}
                  onClick={() => setSource(option)}
                >
                  {SOURCE_LABEL[option]}
                </Button>
              ))}
            </div>

            {source === 'upload' ? (
              <>
                <label
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                  className="flex min-h-56 cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-card border border-dashed p-3 text-center"
                  style={{
                    borderColor: dragging ? 'var(--text-accent)' : 'var(--border-default)',
                    background: dragging ? 'var(--surface-sunk)' : 'transparent',
                    transition: 'border-color var(--dur-fast) var(--ease-standard)',
                  }}
                >
                  {preview ? (
                    <img
                      src={preview}
                      alt="The picture to read"
                      className="max-h-[28rem] w-full rounded-md object-contain"
                    />
                  ) : file ? (
                    <span className="text-sm text-ink-soft">
                      No preview for a HEIC picture — it will still be read.
                    </span>
                  ) : (
                    <>
                      <span className="text-sm font-semibold text-forest">
                        Choose a picture, or drop one here
                      </span>
                      <span className="text-xs text-ink-faint">
                        A photo or scan of handwritten work
                      </span>
                    </>
                  )}
                  <input
                    ref={inputRef}
                    type="file"
                    accept={ACCEPT}
                    className="hidden"
                    disabled={busy}
                    onChange={(event) => {
                      choose(event.target.files?.[0]);
                      // Picking the same file again still fires a change.
                      event.target.value = '';
                    }}
                  />
                </label>

                {file && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate text-ink" title={file.name}>
                      {file.name} <span className="text-ink-faint">· {sizeLabel(file.size)}</span>
                    </span>
                    <button
                      type="button"
                      className="text-xs text-ink-soft underline disabled:opacity-50"
                      disabled={busy}
                      onClick={() => inputRef.current?.click()}
                    >
                      Choose another
                    </button>
                  </div>
                )}

                {pickError && <p className="text-sm text-danger">{pickError}</p>}
              </>
            ) : (
              <CameraCapture
                captureLabel={working ?? 'Take photo and read'}
                disabled={busy}
                onCapture={(photo) => readPicture(photo, 'camera')}
              />
            )}

            <div className="flex flex-col gap-2">
              <div
                className="flex flex-wrap gap-2"
                role="radiogroup"
                aria-label="Which model reads it"
              >
                {(Object.keys(READER_COPY) as Reader[]).map((option) => (
                  <Button
                    key={option}
                    size="sm"
                    variant={reader === option ? 'primary' : 'secondary'}
                    aria-pressed={reader === option}
                    disabled={busy}
                    onClick={() => setReader(option)}
                  >
                    {READER_COPY[option].label}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-ink-soft">
                {READER_COPY[reader].hint}
                {modelOf(reader) && <span className="text-ink-faint"> · {modelOf(reader)}</span>}
              </p>
            </div>

            {source === 'upload' && (
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  disabled={!file || busy}
                  onClick={() => file && readPicture(file, 'upload')}
                >
                  {working ??
                    (attempts.some((a) => a.file === file) ? 'Read it again' : 'Read handwriting')}
                </Button>
                {stage === 'reading' && (
                  <span className="text-xs text-ink-faint">This usually takes a few seconds.</span>
                )}
              </div>
            )}

            {read.isError && <p className="text-sm text-danger">{apiErrorMessage(read.error)}</p>}
          </div>
        </Card>

        <ReadingCard attempt={selected} />
      </div>

      {attempts.length > 1 && (
        <VisitReadings
          attempts={attempts}
          selectedId={selected?.id ?? null}
          onSelect={setSelectedId}
        />
      )}
    </StudentPage>
  );
}

function ReadingCard({ attempt }: { attempt: Attempt | undefined }) {
  const [copied, setCopied] = useState(false);
  const reading = attempt?.reading;

  if (!attempt || (!reading && !attempt.error)) {
    return (
      <Card title="What it says">
        <p className="text-sm text-ink-faint">
          {attempt ? 'Reading…' : 'The handwriting will appear here once a picture has been read.'}
        </p>
      </Card>
    );
  }

  if (!reading) {
    return (
      <Card title="What it says" hint={`${clock(attempt.at)} · not read`}>
        <p className="text-sm text-danger">{attempt.error}</p>
      </Card>
    );
  }

  // The model, not the reader's label: the title beside it has room for one line.
  const meta = `${reading.model} · ${(reading.durationMs / 1000).toFixed(1)}s`;

  if (reading.withheld) {
    return (
      <Card title="What it says" hint={meta}>
        <p className="text-sm text-danger">
          This reading was withheld: it looked like secrets or instructions to the model rather than
          handwriting.
        </p>
      </Card>
    );
  }

  if (!reading.text) {
    return (
      <Card title="What it says" hint={meta}>
        <p className="text-sm text-ink-soft">No handwriting was found in this picture.</p>
      </Card>
    );
  }

  const illegible = (reading.text.match(/\[illegible\]/g) ?? []).length;

  async function copy() {
    try {
      await navigator.clipboard.writeText(reading!.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Clipboard refused (an insecure origin or a denied permission): the
      // text is still selectable on screen.
    }
  }

  return (
    <Card title="What it says" hint={meta}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <ConfidencePill confidence={reading.confidence} />
          {illegible > 0 && (
            <span className="text-xs text-ink-soft">
              {illegible} {illegible === 1 ? 'word' : 'words'} could not be read
            </span>
          )}
          <Button size="sm" variant="secondary" className="ml-auto" onClick={copy}>
            {copied ? 'Copied' : 'Copy text'}
          </Button>
        </div>
        <div
          className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-md border border-line p-3 text-ink"
          style={{ lineHeight: 1.6 }}
        >
          <Transcript text={reading.text} />
        </div>
        <p className="text-xs text-ink-faint">
          Crossed-out writing is shown struck through. [illegible] marks a word the model could not
          read; [?] follows a best guess.
        </p>
      </div>
    </Card>
  );
}

/** Every reading of this visit, newest first, to compare one photo or model with another. */
function VisitReadings({
  attempts,
  selectedId,
  onSelect,
}: {
  attempts: Attempt[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  return (
    <div className="mt-5">
      <Card
        title="This visit’s readings"
        hint="Choose one to see it again. Nothing here is saved; it clears when you leave the page."
      >
        <ul className="flex flex-col gap-2">
          {attempts.map((attempt) => {
            const chosen = attempt.id === selectedId;
            const firstLine = attempt.reading?.text.split('\n').find((line) => line.trim()) ?? '';
            return (
              <li key={attempt.id}>
                <button
                  type="button"
                  onClick={() => onSelect(attempt.id)}
                  aria-current={chosen ? 'true' : undefined}
                  className="flex w-full items-center gap-3 rounded-md border p-2 text-left"
                  style={{
                    borderColor: chosen ? 'var(--text-accent)' : 'var(--border-default)',
                    background: chosen ? 'var(--surface-sunk)' : 'transparent',
                    transition: 'border-color var(--dur-fast) var(--ease-standard)',
                  }}
                >
                  {attempt.thumb ? (
                    <img
                      src={attempt.thumb}
                      alt=""
                      className="h-12 w-16 shrink-0 rounded object-cover"
                    />
                  ) : (
                    <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded bg-paper-sunk text-[10px] text-ink-faint">
                      HEIC
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                      <span className="font-semibold text-ink">{clock(attempt.at)}</span>
                      <span>{attempt.source === 'camera' ? 'Camera' : 'Upload'}</span>
                      <span>· {READER_COPY[attempt.reader].label}</span>
                      {attempt.reading ? (
                        attempt.reading.withheld ? (
                          <span className="text-danger">Withheld</span>
                        ) : (
                          <ConfidencePill confidence={attempt.reading.confidence} />
                        )
                      ) : attempt.error ? (
                        <span className="text-danger">Not read</span>
                      ) : (
                        <span>Reading…</span>
                      )}
                    </span>
                    {firstLine && <span className="truncate text-sm text-ink">{firstLine}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

/** The reading, with the writer's crossings-out (`~~…~~` from the model) drawn struck through. */
function Transcript({ text }: { text: string }) {
  // Splitting on a capturing group puts each struck passage at an odd index.
  const parts = text.split(/~~([\s\S]+?)~~/);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <s key={index} className="text-ink-faint">
            {part}
          </s>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function ConfidencePill({ confidence }: { confidence: number | null }) {
  if (confidence === null) {
    return (
      <span className="rounded-full bg-paper-sunk px-2.5 py-0.5 text-xs font-semibold text-ink">
        No confidence given
      </span>
    );
  }
  const percent = Math.round(confidence * 100);
  const readable = confidence >= MIN_SCAN_CONFIDENCE;
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
        readable ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
      }`}
      title={
        readable
          ? undefined
          : 'An answer scan read this unsurely is sent to the teacher for review.'
      }
    >
      {readable ? 'Readable' : 'Hard to read'} · {percent}% sure
    </span>
  );
}
