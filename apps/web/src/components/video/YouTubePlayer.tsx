/**
 * The one YouTube player in the product — every video a student watches plays
 * here, inside the page, and none of them ends on YouTube's wall of
 * recommendations.
 *
 * A plain embed cannot promise that: `rel=0` only narrows the end screen to
 * the same channel, and a student mid-paper who taps one of those is gone.
 * So the player is driven through YouTube's IFrame Player API, which reports
 * where playback is. A quarter-second before the end it is paused and hidden,
 * and our own "Watch again / Next video" takes its place, so the end screen is
 * never drawn. If a throttled background tab misses that moment, the ENDED
 * event hides it just the same.
 *
 * What stays YouTube's: the logo and title, which its terms require and which
 * open youtube.com in a NEW tab — never this one — only if tapped, and nothing
 * is drawn over a playing video. `youtube-nocookie.com` keeps the viewing out
 * of the student's YouTube history until they play.
 */
import { useEffect, useRef, useState } from 'react';
import type { VideoDTO } from '@cwy/config/contracts';

/** Just what this file calls of the IFrame Player API. */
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

/** How close to the end the player stops itself — inside YouTube's own end-screen trigger. */
const END_MARGIN_SECONDS = 0.6;
const POLL_MS = 250;

let api: Promise<YTNamespace> | null = null;

/** The IFrame API, loaded once per page. A failed load can be tried again. */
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

/** "8:32", "1:02:05" */
export function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || seconds <= 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

/** "1.2M views" — the short form YouTube itself prints beside a video. */
export function formatViews(views: number | null | undefined): string | null {
  if (views === null || views === undefined || views < 0) return null;
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  return `${compact.format(views)} ${views === 1 ? 'view' : 'views'}`;
}

/** "3 months ago", from when a video was published; null when that is unknown. */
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
  /** The video after this one in the list, offered when this one finishes. */
  next?: VideoDTO | null;
  onNext?: () => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [finished, setFinished] = useState(false);
  const [failed, setFailed] = useState(false);

  // Builds and tears down the player for one video. Local UI state only — no
  // write happens here. StrictMode's double run destroys the first player
  // before building the second.
  useEffect(() => {
    let cancelled = false;
    let poll: number | undefined;
    const stopPolling = () => {
      window.clearInterval(poll);
      poll = undefined;
    };
    // The API replaces the element it is handed with its iframe. Handing it a
    // child made here, rather than React's own node, keeps React's tree intact.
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
            // Related videos from this channel only, should the end screen
            // ever show despite the stop below.
            rel: 0,
            // Plays in the page on iPhones instead of taking over the screen.
            playsinline: 1,
            // No annotations or info cards drawn over the lesson.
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
            // Removed, made private or not embeddable since it was found.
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
