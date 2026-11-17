import { describe, expect, it } from 'vitest';
import { QUESTION_VIDEOS, type VideoDTO } from '@cwy/config/contracts';
import {
  decodeHtmlEntities,
  findQuestionVideos,
  keepPlayable,
  parseIsoDuration,
  parseYouTubeDetails,
  parseYouTubeSearch,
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

  it('drops channels, playlists, bad ids and duplicates, and stops at five', () => {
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

  const video = (id: string): VideoDTO => ({ id, title: id, channel: 'C', thumbnailUrl: null });
  const lengths = (entries: Array<[string, number | null, boolean?]>) =>
    new Map<string, VideoDetails>(
      entries.map(([id, seconds, playable = true]) => [id, { playable, durationSeconds: seconds }]),
    );

  it('keeps playable videos in search order, drops Shorts, and stops at five', () => {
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
    expect(kept.map((v) => v.id[0])).toEqual(['a', 'd', 'e', 'f', 'g']);
    expect(kept[0]?.durationSeconds).toBe(300);
  });

  it('drops a video the details call did not return — deleted or private since indexing', () => {
    expect(keepPlayable([video('gonegonegon')], new Map())).toEqual([]);
  });

  it('leaves out full lectures unless they are needed to make up two', () => {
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
        [lecture, short, video('another0001')],
        lengths([
          ['lecture0001', 5400],
          ['shortvideo1', 400],
          ['another0001', 500],
        ]),
      ).map((v) => v.id),
    ).toEqual(['shortvideo1', 'another0001']);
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
    // The question's own two first, then the sub-topic's, up to five.
    expect(videos[0]!.map((v) => v.title)).toEqual(['hcf 0', 'hcf 1', 'rn 0', 'rn 1', 'rn 2']);
    expect(videos[1]!.map((v) => v.title)).toEqual(vids('lcm', 5).map((v) => v.title));
  });

  it('falls back to the topic for a question still short of two', async () => {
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
    expect(videos[0]!.map((v) => v.title)).toEqual(['rare 0', 'topic 0', 'topic 1', 'topic 2']);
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
          return vids(q, 2);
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
