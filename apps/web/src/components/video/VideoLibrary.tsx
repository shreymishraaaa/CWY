import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { youTubeSearchQuery, youTubeVideoId } from '@cwy/config/contracts';
import type { VideoDTO, VideoSearchResultDTO } from '@cwy/config/contracts';
import { apiGet } from '@/lib/api';
import { YouTubePlayer, formatDuration } from './YouTubePlayer';

export interface VideoSource {
  videoRef?: string | null;
  query?: string | null;
  videos?: VideoDTO[] | null;
}

function resolve({ videoRef, query, videos }: VideoSource) {
  const pinnedId = youTubeVideoId(videoRef);
  const stored = (videos ?? []).filter((video) => /^[\w-]{11}$/.test(video.id));
  const search = stored.length > 0 ? null : query?.trim() || youTubeSearchQuery(videoRef);
  const external =
    !pinnedId && !search && stored.length === 0 && videoRef && /^https?:\/\//.test(videoRef)
      ? videoRef
      : null;
  return { pinnedId, stored, search: search || null, external };
}

export function hasVideo(source: VideoSource): boolean {
  const { pinnedId, stored, search, external } = resolve(source);
  return Boolean(pinnedId || stored.length || search || external);
}

export function WatchVideosButton({
  source,
  title,
  className,
  children,
  onOpenChange,
}: {
  source: VideoSource;
  title: string;
  className?: string;
  children: ReactNode;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const resolved = resolve(source);
  if (!hasVideo(source)) return null;

  if (resolved.external) {
    return (
      <a href={resolved.external} target="_blank" rel="noreferrer" className={className}>
        {children}
      </a>
    );
  }

  const setOpenAndTell = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  return (
    <>
      <button type="button" className={className} onClick={() => setOpenAndTell(true)}>
        {children}
      </button>
      {open && (
        <VideoLibraryDialog
          title={title}
          pinnedId={resolved.pinnedId}
          stored={resolved.stored}
          search={resolved.search}
          onClose={() => setOpenAndTell(false)}
        />
      )}
    </>
  );
}

function VideoLibraryDialog({
  title,
  pinnedId,
  stored,
  search,
  onClose,
}: {
  title: string;
  pinnedId: string | null;
  stored: VideoDTO[];
  search: string | null;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const results = useQuery({
    queryKey: ['videos', search],
    enabled: Boolean(search),
    staleTime: 60 * 60 * 1000,
    retry: false,
    queryFn: () =>
      apiGet<VideoSearchResultDTO>(`/videos/search?q=${encodeURIComponent(search ?? '')}`),
  });

  const videos = useMemo<VideoDTO[]>(() => {
    const found = results.data?.videos ?? [];
    const pinned: VideoDTO[] = pinnedId
      ? [{ id: pinnedId, title: 'Your teacher’s video', channel: '', thumbnailUrl: null }]
      : [];
    const list: VideoDTO[] = [];
    for (const video of [...pinned, ...stored, ...found]) {
      if (!list.some((v) => v.id === video.id)) list.push(video);
    }
    return list;
  }, [results.data, pinnedId, stored]);

  const [chosenId, setChosenId] = useState<string | null>(null);
  const playing = videos.find((video) => video.id === chosenId) ?? videos[0] ?? null;
  const next = playing ? (videos[videos.indexOf(playing) + 1] ?? null) : null;

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loading = Boolean(search) && results.isPending && videos.length === 0;
  const unavailable = !loading && videos.length === 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-card shadow-pop sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <p className="text-fs-11 font-bold uppercase tracking-[0.08em] text-ink-soft">Videos</p>
            <h3 className="truncate text-base font-bold text-forest">{title}</h3>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close videos"
            className="rounded-lg px-2.5 py-1 text-lg leading-none text-ink-soft transition-colors duration-150 hover:bg-paper-sunk hover:text-ink"
          >
            ×
          </button>
        </div>

        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
          {playing && (
            <YouTubePlayer
              key={playing.id}
              video={playing}
              next={next}
              onNext={next ? () => setChosenId(next.id) : undefined}
            />
          )}

          {loading && (
            <div className="flex flex-col items-center gap-2 py-10 text-sm text-ink-soft">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-forest" />
              Finding videos…
            </div>
          )}

          {unavailable && (
            <p className="py-8 text-center text-sm text-ink-soft">
              {results.data && !results.data.configured
                ? 'Videos aren’t available right now.'
                : 'No videos found for this yet.'}{' '}
              Try the theory note, or ask your teacher.
            </p>
          )}

          {videos.length > 1 && (
            <ul className="grid gap-2 sm:grid-cols-2">
              {videos.map((video) => {
                const active = video.id === playing?.id;
                return (
                  <li key={video.id}>
                    <button
                      type="button"
                      onClick={() => setChosenId(video.id)}
                      aria-current={active ? 'true' : undefined}
                      className={`flex w-full items-start gap-2.5 rounded-xl border p-2 text-left transition-colors duration-150 ${
                        active ? 'border-forest bg-forest/5' : 'border-line hover:bg-paper-sunk'
                      }`}
                    >
                      {video.thumbnailUrl ? (
                        <img
                          src={video.thumbnailUrl}
                          alt=""
                          loading="lazy"
                          className="h-[54px] w-24 flex-none rounded-md object-cover"
                        />
                      ) : (
                        <span className="flex h-[54px] w-24 flex-none items-center justify-center rounded-md bg-paper-sunk text-ink-soft">
                          ▶
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="line-clamp-2 text-sm font-semibold text-ink">
                          {video.title}
                        </span>
                        {(video.channel || formatDuration(video.durationSeconds)) && (
                          <span className="mt-0.5 block truncate text-xs text-ink-soft">
                            {[video.channel, formatDuration(video.durationSeconds)]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
