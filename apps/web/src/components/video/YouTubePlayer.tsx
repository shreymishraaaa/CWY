import { useEffect, useRef, useState } from 'react';
import type { VideoDTO } from '@cwy/config/contracts';

interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  destroy(): void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      host?: string;
      videoId: string;
      width?: string;
      height?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onStateChange?: (event: { data: number; target: YTPlayer }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayer;
  PlayerState: { ENDED: number; PLAYING: number };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const END_MARGIN_SECONDS = 0.6;
const POLL_MS = 250;

let api: Promise<YTNamespace> | null = null;

function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  api ??= new Promise<YTNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      api = null;
      script.remove();
      reject(new Error('The YouTube player could not load.'));
    };
    document.head.appendChild(script);
  });
  return api;
}

export function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || seconds <= 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

export function formatViews(views: number | null | undefined): string | null {
  if (views === null || views === undefined || views < 0) return null;
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  return `${compact.format(views)} ${views === 1 ? 'view' : 'views'}`;
}

export function formatAge(publishedAt: string | null | undefined, now = Date.now()): string | null {
  const ms = publishedAt ? Date.parse(publishedAt) : NaN;
  if (!Number.isFinite(ms)) return null;
  const days = Math.max(0, Math.floor((now - ms) / 86_400_000));
  const rtf = new Intl.RelativeTimeFormat('en-IN', { numeric: 'auto' });
  if (days < 30) return rtf.format(-days, 'day');
  if (days < 365) return rtf.format(-Math.floor(days / 30), 'month');
  return rtf.format(-Math.floor(days / 365), 'year');
}

export function YouTubePlayer({
  video,
  next,
  onNext,
}: {
  video: VideoDTO;
  next?: VideoDTO | null;
  onNext?: () => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [finished, setFinished] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let poll: number | undefined;
    const stopPolling = () => {
      window.clearInterval(poll);
      poll = undefined;
    };
    const target = document.createElement('div');
    frameRef.current?.appendChild(target);
    setFinished(false);
    setFailed(false);

    loadYouTubeApi()
      .then((YT) => {
        if (cancelled) return;
        playerRef.current = new YT.Player(target, {
          host: 'https://www.youtube-nocookie.com',
          videoId: video.id,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            rel: 0,
            playsinline: 1,
            iv_load_policy: 3,
            fs: 1,
            origin: window.location.origin,
          },
          events: {
            onStateChange: ({ data, target: player }) => {
              stopPolling();
              if (data === YT.PlayerState.ENDED) {
                setFinished(true);
                return;
              }
              if (data !== YT.PlayerState.PLAYING) return;
              setFinished(false);
              poll = window.setInterval(() => {
                const duration = player.getDuration();
                if (duration > 0 && duration - player.getCurrentTime() <= END_MARGIN_SECONDS) {
                  stopPolling();
                  player.pauseVideo();
                  setFinished(true);
                }
              }, POLL_MS);
            },
            onError: () => setFailed(true),
          },
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      stopPolling();
      playerRef.current?.destroy();
      playerRef.current = null;
      target.remove();
    };
  }, [video.id]);

  const replay = () => {
    setFinished(false);
    playerRef.current?.seekTo(0, true);
    playerRef.current?.playVideo();
  };

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
      <div
        ref={frameRef}
        className={`absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full ${
          finished || failed ? 'invisible' : ''
        }`}
      />
      {(finished || failed) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900 px-4 text-center">
          <p className="text-fs-11 font-bold uppercase tracking-[0.08em] text-lime">
            {failed ? 'This video can’t play here' : 'Finished'}
          </p>
          <p className="line-clamp-2 max-w-md text-sm font-semibold text-white">{video.title}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {!failed && (
              <button
                type="button"
                onClick={replay}
                className="rounded-xl border border-white/40 px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-white/10"
              >
                ↺ Watch again
              </button>
            )}
            {next && onNext && (
              <button
                type="button"
                onClick={onNext}
                className="max-w-[18rem] truncate rounded-xl bg-lime px-4 py-2 text-sm font-semibold text-forest transition-colors duration-150 hover:bg-mint"
              >
                Next: {next.title}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
