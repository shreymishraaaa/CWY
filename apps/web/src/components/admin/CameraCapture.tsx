/**
 * A live camera view that takes still photos — how the handwriting reader reads
 * a page held up to the camera, again and again, without saving a file first.
 *
 * The browser asks for the camera only when the operator presses Start, never on
 * page load: a permission prompt nobody asked for gets refused by reflex, and a
 * refusal sticks. The stream is stopped on Stop, and when the view goes away
 * (switching to upload, leaving the page) — a camera light left on is the one
 * thing here a person would notice.
 *
 * `getUserMedia` exists only on a secure page (HTTPS, or localhost), so a plain
 * HTTP host is told so rather than shown a button that cannot work.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ds';

/** A photo's longest side. A 1080p frame already reads well; this only caps a 4K camera. */
const MAX_SIDE = 2560;
const JPEG_QUALITY = 0.92;

type Facing = 'environment' | 'user';

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

/** Why the camera did not start, in words the operator can act on. */
function cameraProblem(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access was refused. Allow the camera for this site in the browser’s settings, then press Start camera again — or upload a photo instead.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The camera is in use by another app. Close it, then try again.';
  }
  return 'The camera could not be started. Try again, or upload a photo instead.';
}

export function CameraCapture({
  captureLabel,
  disabled,
  onCapture,
}: {
  /** The shutter button's words — e.g. "Take photo and read". */
  captureLabel: string;
  /** True while a photo is being read; the view stays live, the shutter waits. */
  disabled: boolean;
  onCapture: (photo: File) => void;
}) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [facing, setFacing] = useState<Facing>('environment');
  const [cameras, setCameras] = useState(0);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // A stream that arrives after the view has gone must be stopped, not shown.
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopTracks(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  // The <video> is rendered only once there is a stream, so it is attached here.
  const attach = useCallback(
    (video: HTMLVideoElement | null) => {
      videoRef.current = video;
      if (video && video.srcObject !== stream) video.srcObject = stream;
    },
    [stream],
  );

  async function start(mode: Facing) {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        window.isSecureContext
          ? 'This browser cannot use a camera. Upload a photo instead.'
          : 'The camera works only on a secure page (https://). Open the console over HTTPS, or upload a photo instead.',
      );
      return;
    }
    setStarting(true);
    setError(null);
    // One camera at a time: many phones cannot open the second while the first is on.
    stopTracks(streamRef.current);
    streamRef.current = null;
    setStream(null);
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      if (!aliveRef.current) {
        stopTracks(next);
        return;
      }
      streamRef.current = next;
      setStream(next);
      setFacing(mode);
      // Labels and counts are only given once permission has been granted.
      const devices = await navigator.mediaDevices.enumerateDevices();
      setCameras(devices.filter((device) => device.kind === 'videoinput').length);
    } catch (err) {
      setError(cameraProblem(err));
    } finally {
      setStarting(false);
    }
  }

  function stop() {
    stopTracks(streamRef.current);
    streamRef.current = null;
    setStream(null);
  }

  function capture() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setError('The camera is not ready yet. Try again in a moment.');
      return;
    }
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) {
      setError('The photo could not be taken. Try again.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 150);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setError('The photo could not be taken. Try again.');
          return;
        }
        setError(null);
        const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
        onCapture(new File([blob], `camera-${stamp}.jpg`, { type: 'image/jpeg' }));
      },
      'image/jpeg',
      JPEG_QUALITY,
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {stream ? (
        <div className="relative overflow-hidden rounded-card border border-line bg-black">
          <video
            ref={attach}
            autoPlay
            playsInline
            muted
            className="max-h-[28rem] w-full object-contain"
            aria-label="Live camera view"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-white"
            style={{ opacity: flash ? 0.7 : 0, transition: 'opacity 150ms ease-out' }}
          />
        </div>
      ) : (
        <div className="flex min-h-56 flex-col items-center justify-center gap-2 rounded-card border border-dashed border-line p-4 text-center">
          <span className="text-sm font-semibold text-forest">
            Read a page held up to the camera
          </span>
          <span className="max-w-sm text-xs text-ink-faint">
            The browser will ask to use your camera. Each photo is read as soon as it is taken, and
            the camera stays on so you can take another.
          </span>
          <Button size="sm" disabled={starting} onClick={() => void start(facing)}>
            {starting ? 'Starting the camera…' : 'Start camera'}
          </Button>
        </div>
      )}

      {stream && (
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={disabled} onClick={capture}>
            {captureLabel}
          </Button>
          {cameras > 1 && (
            <Button
              size="sm"
              variant="secondary"
              disabled={starting}
              onClick={() => void start(facing === 'environment' ? 'user' : 'environment')}
            >
              Switch camera
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={stop}>
            Stop camera
          </Button>
        </div>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
