import { describe, expect, it } from 'vitest';
import { QUESTION_VIDEOS, type VideoDTO } from '@cwy/config/contracts';
import {
  decodeHtmlEntities,
  findQuestionVideos,
  keepPlayable,
  parseIsoDuration,
  parseYouTubeDetails,
  parseYouTubeSearch,
  pickVideos,
  type VideoDetails,
} from './youtube';

const item = (videoId: string | undefined, title = 'Title', channel = 'Channel') => ({
  id: { kind: 'youtube#video', videoId },
  snippet: {
    title,
    channelTitle: channel,
    thumbnails: { medium: { url: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` } },
  },
});

describe('YouTube search parsing', () => {
  it('decodes the HTML entities the API puts in titles', () => {
    expect(decodeHtmlEntities('Euclid&#39;s Lemma &amp; HCF &quot;easy&quot;')).toBe(
      'Euclid\'s Lemma & HCF "easy"',
    );
    expect(decodeHtmlEntities('&#x2713; done &unknown;')).toBe('✓ done &unknown;');
  });

  it('keeps well-formed videos, in order, with title, channel and thumbnail', () => {
    const videos = parseYouTubeSearch({
      items: [item('dQw4w9WgXcQ', 'HCF &amp; LCM', 'Maths Guru'), item('abcdefghijk')],
    });
    expect(videos).toEqual([
      {
        id: 'dQw4w9WgXcQ',
        title: 'HCF & LCM',
        channel: 'Maths Guru',
        thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
      },
      expect.objectContaining({ id: 'abcdefghijk' }),
    ]);
  });

  it('drops channels, playlists, bad ids and duplicates, and stops at the limit', () => {
    const ids = [
      'aaaaaaaaaa1',
      'aaaaaaaaaa2',
      'aaaaaaaaaa3',
      'aaaaaaaaaa4',
      'aaaaaaaaaa5',
      'aaaaaaaaaa6',
    ];
    const videos = parseYouTubeSearch({
      items: [
        item(undefined),
        item('not-an-id'),
        item('aaaaaaaaaa1'),
        ...ids.map((id) => item(id)),
      ],
    });
    expect(videos.map((video) => video.id)).toEqual(ids.slice(0, QUESTION_VIDEOS.max));
  });

  it('answers nothing for a response it does not recognise', () => {
    expect(parseYouTubeSearch(null)).toEqual([]);
    expect(parseYouTubeSearch({ items: 'nope' })).toEqual([]);
    expect(parseYouTubeSearch({})).toEqual([]);
  });
});

describe('YouTube video details', () => {
  it('reads ISO 8601 durations, and nothing that is not one', () => {
    expect(parseIsoDuration('PT8M32S')).toBe(512);
    expect(parseIsoDuration('PT1H2M3S')).toBe(3723);
    expect(parseIsoDuration('P1DT5M')).toBe(86_700);
    expect(parseIsoDuration('PT45.5S')).toBe(45);
    expect(parseIsoDuration('P0D')).toBe(0);
    expect(parseIsoDuration('PT')).toBeNull();
    expect(parseIsoDuration('eight minutes')).toBeNull();
    expect(parseIsoDuration(undefined)).toBeNull();
  });

  const detail = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    contentDetails: { duration: 'PT6M', ...((over.contentDetails as object) ?? {}) },
    status: {
      embeddable: true,
      privacyStatus: 'public',
      uploadStatus: 'processed',
      ...((over.status as object) ?? {}),
    },
  });

  it('plays only public, embeddable videos a student in India can watch without signing in', () => {
    const details = parseYouTubeDetails({
      items: [
        detail('okokokokok1'),
        detail('notembedded', { status: { embeddable: false } }),
        detail('unlisted001', { status: { privacyStatus: 'unlisted' } }),
        detail('blockedinIN', { contentDetails: { regionRestriction: { blocked: ['IN', 'PK'] } } }),
        detail('onlyinUSxxx', { contentDetails: { regionRestriction: { allowed: ['US'] } } }),
        detail('allowedinIN', { contentDetails: { regionRestriction: { allowed: ['IN'] } } }),
        detail('agerestrict', {
          contentDetails: { contentRating: { ytRating: 'ytAgeRestricted' } },
        }),
      ],
    });
    const playable = [...details].filter(([, d]) => d.playable).map(([id]) => id);
    expect(playable).toEqual(['okokokokok1', 'allowedinIN']);
    expect(details.get('okokokokok1')?.durationSeconds).toBe(360);
    expect(parseYouTubeDetails('nope').size).toBe(0);
  });

  it('reads how many have watched a video, and nothing when the count is hidden', () => {
    const details = parseYouTubeDetails({
      items: [
        { ...detail('watched0001'), statistics: { viewCount: '1234567' } },
        { ...detail('hiddencount'), statistics: {} },
        { ...detail('notanumber0'), statistics: { viewCount: 'lots' } },
      ],
    });
    expect(details.get('watched0001')?.views).toBe(1_234_567);
    expect(details.get('hiddencount')?.views).toBeNull();
    expect(details.get('notanumber0')?.views).toBeNull();
  });

  it('carries the publish date a search gives', () => {
    const [video] = parseYouTubeSearch({
      items: [
        {
          ...item('dQw4w9WgXcQ'),
          snippet: { ...item('dQw4w9WgXcQ').snippet, publishedAt: '2025-06-01T10:00:00Z' },
        },
      ],
    });
    expect(video?.publishedAt).toBe('2025-06-01T10:00:00Z');
  });

  const video = (id: string): VideoDTO => ({ id, title: id, channel: 'C', thumbnailUrl: null });
  const lengths = (entries: Array<[string, number | null, boolean?]>) =>
    new Map<string, VideoDetails>(
      entries.map(([id, seconds, playable = true]) => [id, { playable, durationSeconds: seconds }]),
    );

  it('keeps every playable video in search order, and drops Shorts', () => {
    const candidates = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((x) => video(x.repeat(11)));
    const kept = keepPlayable(
      candidates,
      lengths([
        ['a'.repeat(11), 300],
        ['b'.repeat(11), 30],
        ['c'.repeat(11), 600, false],
        ['d'.repeat(11), 420],
        ['e'.repeat(11), null],
        ['f'.repeat(11), 900],
        ['g'.repeat(11), 200],
        ['h'.repeat(11), 240],
      ]),
    );
    expect(kept.map((v) => v.id[0])).toEqual(['a', 'd', 'e', 'f', 'g', 'h']);
    expect(kept[0]?.durationSeconds).toBe(300);
  });

  it('drops a video the details call did not return — deleted or private since indexing', () => {
    expect(keepPlayable([video('gonegonegon')], new Map())).toEqual([]);
  });

  it('leaves out full lectures unless they are needed to make up three', () => {
    const short = video('shortvideo1');
    const lecture = video('lecture0001');
    const two = video('lecture0002');
    expect(
      keepPlayable(
        [lecture, short, two],
        lengths([
          ['lecture0001', 5400],
          ['shortvideo1', 400],
          ['lecture0002', 3600],
        ]),
      ).map((v) => v.id),
    ).toEqual(['shortvideo1', 'lecture0001', 'lecture0002']);
    expect(
      keepPlayable(
        [lecture, short, video('another0001'), video('another0002')],
        lengths([
          ['lecture0001', 5400],
          ['shortvideo1', 400],
          ['another0001', 500],
          ['another0002', 700],
        ]),
      ).map((v) => v.id),
    ).toEqual(['shortvideo1', 'another0001', 'another0002']);
  });

  it('carries each kept video’s views', () => {
    const [kept] = keepPlayable(
      [video('watched0001')],
      new Map([['watched0001', { playable: true, durationSeconds: 300, views: 42 }]]),
    );
    expect(kept).toMatchObject({ durationSeconds: 300, views: 42 });
  });
});

describe('choosing three videos', () => {
  const v = (id: string, views: number | null, publishedAt: string | null): VideoDTO => ({
    id: id.padEnd(11, 'x'),
    title: id,
    channel: '',
    thumbnailUrl: null,
    ...(views === null ? {} : { views }),
    ...(publishedAt === null ? {} : { publishedAt }),
  });
  const titles = (videos: VideoDTO[]) => videos.map((video) => video.title);

  it('picks the most watched, then the newest still widely watched, then the best of both', () => {
    const pool = [
      v('relevant', 5_000, '2019-01-01T00:00:00Z'),
      v('classic', 900_000, '2016-01-01T00:00:00Z'),
      v('brandnew', 12, '2026-11-01T00:00:00Z'),
      v('recent', 40_000, '2026-06-01T00:00:00Z'),
      v('solid', 200_000, '2024-01-01T00:00:00Z'),
    ];
    // brandnew is newest but barely watched; recent is the newest at or above the median (40k).
    expect(titles(pickVideos(pool))).toEqual(['classic', 'recent', 'solid']);
  });

  it('judges only the most relevant fifteen, never the tail of the search', () => {
    const relevant = Array.from({ length: 15 }, (_, i) =>
      v(`r${i}`, 1_000 + i, '2024-01-01T00:00:00Z'),
    );
    const tail = v('offtopic', 9_000_000, '2026-11-01T00:00:00Z');
    expect(titles(pickVideos([...relevant, tail]))).not.toContain('offtopic');
  });

  it('keeps the search’s order with neither views nor dates, and returns a short pool whole', () => {
    expect(
      titles(
        pickVideos([
          v('a', null, null),
          v('b', null, null),
          v('c', null, null),
          v('d', null, null),
        ]),
      ),
    ).toEqual(['a', 'b', 'c']);
    expect(titles(pickVideos([v('only', 3, null)]))).toEqual(['only']);
  });

  // As a live search answered: three in relevance order, the least watched
  // first. The newest is under the median (692), so it is not the "recent" pick.
  it('ranks a search that found no more than three, most watched first', () => {
    const three = [
      v('niche', 380, '2026-09-09T00:00:00Z'),
      v('popular', 555_552, '2025-02-04T00:00:00Z'),
      v('old', 692, '2020-04-16T00:00:00Z'),
    ];
    expect(titles(pickVideos(three))).toEqual(['popular', 'old', 'niche']);
  });

  it('never picks one video twice, and breaks ties by relevance', () => {
    const same = [1, 2, 3, 4].map((n) => v(`same${n}`, 100, '2025-01-01T00:00:00Z'));
    const picked = pickVideos(same);
    expect(titles(picked)).toEqual(['same1', 'same2', 'same3']);
    expect(new Set(picked.map((video) => video.id)).size).toBe(3);
  });
});

describe('finding a paper’s videos', () => {
  const vids = (prefix: string, n: number): VideoDTO[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `${prefix}${i}`.padEnd(11, 'x'),
      title: `${prefix} ${i}`,
      channel: '',
      thumbnailUrl: null,
    }));

  it('searches each sub-topic once, then each question, most specific first', async () => {
    const answers: Record<string, VideoDTO[]> = {
      'real numbers': vids('rn', 5),
      'hcf of two numbers': vids('hcf', 2),
      'lcm word problem': vids('lcm', 5),
    };
    const asked: string[] = [];
    const search = async (q: string) => {
      asked.push(q);
      return answers[q] ?? [];
    };
    const { videos, searches } = await findQuestionVideos(
      [
        { specific: 'hcf of two numbers', general: 'real numbers', broad: 'number systems' },
        { specific: 'lcm word problem', general: 'real numbers', broad: 'number systems' },
      ],
      { maxSearches: 10, search },
    );
    expect(asked).toEqual(['real numbers', 'hcf of two numbers', 'lcm word problem']);
    expect(searches).toBe(3);
    // The question's own two first, then the sub-topic's, up to three.
    expect(videos[0]!.map((v) => v.title)).toEqual(['hcf 0', 'hcf 1', 'rn 0']);
    expect(videos[1]!.map((v) => v.title)).toEqual(['lcm 0', 'lcm 1', 'lcm 2']);
  });

  it('falls back to the topic for a question still short of three', async () => {
    const asked: string[] = [];
    const { videos } = await findQuestionVideos(
      [{ specific: null, general: 'rare sub-topic', broad: 'its topic' }],
      {
        maxSearches: 10,
        search: async (q) => {
          asked.push(q);
          return q === 'its topic' ? vids('topic', 3) : vids('rare', 1);
        },
      },
    );
    expect(asked).toEqual(['rare sub-topic', 'its topic']);
    expect(videos[0]!.map((v) => v.title)).toEqual(['rare 0', 'topic 0', 'topic 1']);
  });

  it('spends no more searches than it is given, sub-topics first', async () => {
    const asked: string[] = [];
    const { videos, searches } = await findQuestionVideos(
      [
        { specific: 'q1', general: 's1', broad: null },
        { specific: 'q2', general: 's2', broad: null },
        { specific: 'q3', general: 's1', broad: null },
      ],
      {
        maxSearches: 3,
        search: async (q) => {
          asked.push(q);
          return vids(q, QUESTION_VIDEOS.min);
        },
      },
    );
    expect(searches).toBe(3);
    expect(asked.slice(0, 2).sort()).toEqual(['s1', 's2']);
    expect(asked).toHaveLength(3);
    // Every question still has its sub-topic's videos.
    expect(videos.every((list) => list.length >= QUESTION_VIDEOS.min)).toBe(true);
  });

  it('treats a search that throws as one that found nothing', async () => {
    const { videos } = await findQuestionVideos(
      [{ specific: null, general: 'anything', broad: null }],
      {
        maxSearches: 5,
        search: async () => {
          throw new Error('network');
        },
      },
    );
    expect(videos).toEqual([[]]);
  });
});
