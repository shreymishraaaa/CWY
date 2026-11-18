// Crop and turn one question picture. It works on what the picture was cut
// from — the page of the uploaded paper, or the teacher's own photo — so a cut
// can be drawn wider again as well as tighter. Drag the frame or its handles,
// or drag across the picture to draw a new frame.
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Button } from '@/components/ds';
import { WHOLE, turnBox, turned, type Box, type Turn } from '@/lib/questionPictures';

/** The smallest frame, in thousandths of the picture: a little more than a tick box. */
const MIN = 20;

type Grip = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move' | 'new';

const HANDLES: { grip: Grip; style: CSSProperties; cursor: string }[] = [
  { grip: 'nw', style: { left: 0, top: 0 }, cursor: 'nwse-resize' },
  { grip: 'n', style: { left: '50%', top: 0 }, cursor: 'ns-resize' },
  { grip: 'ne', style: { left: '100%', top: 0 }, cursor: 'nesw-resize' },
  { grip: 'e', style: { left: '100%', top: '50%' }, cursor: 'ew-resize' },
  { grip: 'se', style: { left: '100%', top: '100%' }, cursor: 'nwse-resize' },
  { grip: 's', style: { left: '50%', top: '100%' }, cursor: 'ns-resize' },
  { grip: 'sw', style: { left: 0, top: '100%' }, cursor: 'nesw-resize' },
  { grip: 'w', style: { left: 0, top: '50%' }, cursor: 'ew-resize' },
];

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

/** The frame after a drag of (dy, dx) thousandths on `grip`, kept on the picture. */
function dragged(start: Box, grip: Grip, dy: number, dx: number, origin: [number, number]): Box {
  let [ymin, xmin, ymax, xmax] = start;
  if (grip === 'new') {
    const [oy, ox] = origin;
    const y = clamp(oy + dy, 0, 1000);
    const x = clamp(ox + dx, 0, 1000);
    return [Math.min(oy, y), Math.min(ox, x), Math.max(oy, y), Math.max(ox, x)];
  }
  if (grip === 'move') {
    const h = ymax - ymin;
    const w = xmax - xmin;
    ymin = clamp(ymin + dy, 0, 1000 - h);
    xmin = clamp(xmin + dx, 0, 1000 - w);
    return [ymin, xmin, ymin + h, xmin + w];
  }
  if (grip.includes('n')) ymin = clamp(ymin + dy, 0, ymax - MIN);
  if (grip.includes('s')) ymax = clamp(ymax + dy, ymin + MIN, 1000);
  if (grip.includes('w')) xmin = clamp(xmin + dx, 0, xmax - MIN);
  if (grip.includes('e')) xmax = clamp(xmax + dx, xmin + MIN, 1000);
  return [ymin, xmin, ymax, xmax];
}

export function PictureCropDialog({
  url,
  initialBox,
  initialTurn,
  saving,
  error,
  onCancel,
  onSave,
}: {
  /** What the picture is cut from. */
  url: string;
  initialBox: Box;
  initialTurn: Turn;
  saving: boolean;
  error?: string | null;
  onCancel: () => void;
  onSave: (box: Box, turn: Turn) => void;
}) {
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [box, setBox] = useState<Box>(initialBox);
  const [turn, setTurn] = useState<Turn>(initialTurn);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ grip: Grip; start: Box; x: number; y: number; origin: [number, number] }>(
    null,
  );

  // Reading the picture, not writing anything: a GET of a signed URL.
  useEffect(() => {
    let live = true;
    fetch(url, { cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.blob();
      })
      .then((blob) => createImageBitmap(blob))
      .then((loaded) => {
        if (live) setBitmap(loaded);
        else loaded.close();
      })
      .catch(() => live && setLoadError('This picture could not be loaded. Close and try again.'));
    return () => {
      live = false;
    };
  }, [url]);

  useEffect(() => () => bitmap?.close(), [bitmap]);

  // Draw the picture as turned, at its own resolution; CSS fits it to the screen.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bitmap) return;
    const view = turned(bitmap, turn);
    canvas.width = view.width;
    canvas.height = view.height;
    canvas.getContext('2d')!.drawImage(view, 0, 0);
  }, [bitmap, turn]);

  function begin(event: ReactPointerEvent<HTMLElement>, grip: Grip) {
    event.preventDefault();
    event.stopPropagation();
    const rect = frameRef.current!.getBoundingClientRect();
    const origin: [number, number] = [
      clamp(((event.clientY - rect.top) / rect.height) * 1000, 0, 1000),
      clamp(((event.clientX - rect.left) / rect.width) * 1000, 0, 1000),
    ];
    drag.current = { grip, start: box, x: event.clientX, y: event.clientY, origin };
    frameRef.current!.setPointerCapture(event.pointerId);
  }

  function move(event: ReactPointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current) return;
    const rect = frameRef.current!.getBoundingClientRect();
    const dy = ((event.clientY - current.y) / rect.height) * 1000;
    const dx = ((event.clientX - current.x) / rect.width) * 1000;
    setBox(dragged(current.start, current.grip, dy, dx, current.origin));
  }

  function end() {
    const current = drag.current;
    drag.current = null;
    // A click on the picture is not a frame; keep the one there was.
    if (current?.grip === 'new' && (box[2] - box[0] < MIN || box[3] - box[1] < MIN)) {
      setBox(current.start);
    }
  }

  function quarterTurn(clockwise: boolean) {
    setTurn((t) => ((t + (clockwise ? 90 : 270)) % 360) as Turn);
    setBox((b) => turnBox(b, clockwise));
  }

  const [ymin, xmin, ymax, xmax] = box;
  const ready = bitmap !== null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Crop picture"
    >
      <div className="flex max-h-full w-full max-w-3xl flex-col rounded-2xl bg-card p-4 shadow-xl">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-sm font-bold text-ink">Crop picture</h2>
          <Button
            size="sm"
            variant="secondary"
            disabled={!ready || saving}
            onClick={() => quarterTurn(false)}
          >
            ↺ Turn left
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!ready || saving}
            onClick={() => quarterTurn(true)}
          >
            ↻ Turn right
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!ready || saving}
            onClick={() => setBox(WHOLE)}
          >
            Whole picture
          </Button>
        </div>

        <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-paper-sunk p-2">
          {loadError ? (
            <p className="p-6 text-sm text-red-700">{loadError}</p>
          ) : !ready ? (
            <p className="p-6 text-sm text-slate-500">Loading the picture…</p>
          ) : (
            <div
              ref={frameRef}
              className="relative touch-none select-none"
              onPointerDown={(event) => begin(event, 'new')}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              style={{ cursor: 'crosshair' }}
            >
              <canvas
                ref={canvasRef}
                className="block h-auto max-h-[62vh] w-auto max-w-full"
                aria-hidden="true"
              />
              <div
                className="absolute border-2 border-forest"
                style={{
                  top: `${ymin / 10}%`,
                  left: `${xmin / 10}%`,
                  height: `${(ymax - ymin) / 10}%`,
                  width: `${(xmax - xmin) / 10}%`,
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.45)',
                  cursor: 'move',
                }}
                onPointerDown={(event) => begin(event, 'move')}
              >
                {HANDLES.map(({ grip, style, cursor }) => (
                  <span
                    key={grip}
                    className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2 border-forest bg-card"
                    style={{ ...style, cursor }}
                    onPointerDown={(event) => begin(event, grip)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <p className="mt-2 text-fs-11 text-slate-500">
          Drag the frame or its corners, or drag across the picture to draw a new one. Students see
          only what is inside the frame.
        </p>
        {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" size="sm" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" disabled={!ready || saving} onClick={() => onSave(box, turn)}>
            {saving ? 'Saving…' : 'Save crop'}
          </Button>
        </div>
      </div>
    </div>
  );
}
