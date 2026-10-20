import { describe, expect, it } from 'vitest';
import { MAX_VIDEOS, decodeHtmlEntities, parseYouTubeSearch } from './youtube';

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
    expect(videos.map((video) => video.id)).toEqual(ids.slice(0, MAX_VIDEOS));
  });

  it('answers nothing for a response it does not recognise', () => {
    expect(parseYouTubeSearch(null)).toEqual([]);
    expect(parseYouTubeSearch({ items: 'nope' })).toEqual([]);
    expect(parseYouTubeSearch({})).toEqual([]);
  });
});
