# Question videos (YouTube)

Every question on an uploaded paper carries **two to five YouTube videos**. They
are found while the paper is read, reviewed by the teacher with the rest of the
paper, and played to a student **inside CWY** as the help after the second try.
None of them ends on YouTube's screen of recommended videos.

This page covers what happens, how to get and set up the YouTube API key, what
the quota allows, and what to check when something goes wrong.

---

## 1. How it works

```text
Teacher uploads PDF
   │
   ▼
worker: customPaperExtract
   read + solve ─► tag sub-topics ─► similar questions ─► find videos ─► status 'review'
                                                          │
                                                          ▼
                                       findQuestionVideos (@cwy/utilities)
                                       search.list (100 units) + videos.list (1 unit)
                                       cached in Redis for 7 days, shared by all schools
   │
   ▼
Teacher reviews: watch / remove / "Find again" per question
   │
   ▼
Publish ─► Question.videos (the paper question AND its similar questions)
   │
   ▼
Student, after try 2 ─► support payload (CONTENT tier) carries `videos`
                    ─► "Watch videos for this question" ─► YouTubePlayer (in the page)
```

**Which videos.** Each question gets up to three searches, from the most
specific to the broadest. Every search starts with the board, class and subject,
for example `CBSE Class 10 Mathematics …`:

1. **Specific:** what the question itself is about, using the concept label the
   AI wrote while reading the paper (for example "HCF by prime factorisation").
2. **General:** the sub-topic the question was tagged with (for example
   "HCF and LCM").
3. **Broad:** the topic, used only when a question still has fewer than two
   videos.

The sub-topic searches run first because questions share them: a 30-question
paper usually covers only a handful of sub-topics. Whatever budget is left goes
on each question's specific search. A question's list is its specific results
first, then its sub-topic's, capped at five.

**Which videos are dropped.** The search asks for embeddable, syndicated videos
under SafeSearch strict, in English, for region `IN`. It asks for ten
candidates (the same 100 units as five). A second call (`videos.list`, 1 unit)
then drops any video that:

- is not public, or not embeddable;
- is blocked in India;
- is age-restricted (an embedded player cannot confirm age);
- is shorter than 60 seconds (Shorts).

Videos longer than 30 minutes (full lectures) are kept only when they are
needed to reach two.

**Nothing fails because of videos.** With no key, a spent quota or no results,
the paper still reaches review and still publishes. The editor shows which
questions are short. A question with no stored videos falls back to the earlier
behaviour: when the student taps it, a live search on its sub-topic runs in the
video library.

**Where it lives in code**

| Piece                                                                 | File                                                                                                                                          |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Search, details filter, cache, the paper-wide planner                 | `packages/utilities/src/youtube.ts`                                                                                                           |
| The three searches per question, the 2–5 limits, stored-video parsing | `packages/config/src/contracts/authoring.ts` (`questionVideoQueries`, `QUESTION_VIDEOS`), `api.ts` (`videoBody`, `storedVideos`)              |
| Finding videos during an upload                                       | `apps/worker/src/jobs/customPaperExtract.ts` (`withVideos`)                                                                                   |
| "Find videos" for one row                                             | `POST /teacher/custom-papers/:id/videos`, `POST /platform/papers/drafts/:id/videos` (`findRowVideos` in `apps/api/src/lib/paperAuthoring.ts`) |
| Stored on the question                                                | `Question.videos` (JSONB array), written at publish by `questionFieldsFromItem`                                                               |
| Revealed after try 2                                                  | `SUPPORT_FIELDS.CONTENT` in `packages/core/src/binAssignment.ts`; stripped from exam delivery by `ASSIST_FIELDS`                              |
| The player                                                            | `apps/web/src/components/video/YouTubePlayer.tsx`, used by `VideoLibrary.tsx`                                                                 |

---

## 2. Getting a YouTube API key

The YouTube Data API v3 is **free**. It is limited by a daily quota, not billed,
so the project needs no billing account.

### Step 1: Create (or pick) a Google Cloud project

1. Open <https://console.cloud.google.com/> and sign in with the **organisation**
   Google account that should own the key, not a personal one. Whoever owns the
   project can see and rotate the key.
2. In the project picker at the top, choose **New project**. Name it something
   like `cwy-youtube`, then choose **Create**.
3. Make sure the new project is selected in the picker before you continue.

### Step 2: Enable the YouTube Data API v3

1. Go to **APIs & Services → Library**, or open
   <https://console.cloud.google.com/apis/library/youtube.googleapis.com>.
2. Search for **YouTube Data API v3** and choose **Enable**.

### Step 3: Create the API key

1. Go to **APIs & Services → Credentials**.
2. Choose **+ Create credentials → API key**.
3. Copy the key. It starts with `AIza`.

You do **not** need an OAuth client or a consent screen. CWY only reads public
search results and never acts as a YouTube user.

### Step 4: Restrict the key (do not skip)

Open the key from the Credentials list (**Edit API key**):

- **API restrictions → Restrict key**, then tick only **YouTube Data API v3**.
  A leaked key then cannot be spent on any other Google API.
- **Application restrictions → IP addresses**, then add the public outbound IPs
  of the servers that run **`apps/api` and `apps/worker`**. CWY calls YouTube
  only from the server, and the key never reaches a browser, so an IP
  restriction is the right kind. Do not choose "Websites (HTTP referrers)": a
  server request carries no referrer, and every call would be refused.
- For local development, create a **separate** key with the API restriction
  only, or one restricted to your own IP. Do not loosen the production key.

Save. Restrictions can take up to five minutes to apply.

### Step 5: Configure CWY

Both the API (the editor's "Find videos" button and the student fallback search)
and the worker (uploads) read the same variable:

```bash
# .env (local), or the environment of BOTH the api and worker services in production
YOUTUBE_API_KEY=AIza...your-key...
```

Restart the API and the worker. The key is optional: without it, uploads
complete with no videos and the editor says that video search is not set up.

### Step 6: Check it works

From a machine the key allows:

```bash
curl "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=1&q=CBSE+Class+10+Real+Numbers&key=$YOUTUBE_API_KEY"
```

You should get JSON with an `items` array. Then, in CWY:

1. Upload a paper as a teacher.
2. The worker log shows
   `custom-paper-extract: videos found { rows, of, searches }`.
3. In the editor, each question shows a **Videos · help after the second try**
   list. **▶ Watch** plays them in the same player students use.

---

## 3. Quota

|                                                | Units           |
| ---------------------------------------------- | --------------- |
| Default daily quota per Google Cloud project   | **10,000**      |
| One CWY search (`search.list` + `videos.list`) | **101**         |
| One upload, at most (20 searches)              | about **2,020** |
| One "Find videos" click, at most (3 searches)  | about **303**   |

The quota resets at **midnight Pacific time**, which is 12:30 or 13:30 IST
depending on US daylight saving.

How CWY keeps within it:

- **Each search is cached for 7 days in Redis** (`yt-search:v2:<hash>`), with no
  school in the key: it holds YouTube's public answer to a query and nothing
  about a school or student. Every school uploading a paper on "HCF and LCM"
  reuses the first school's search. An empty result is not cached.
- **Uploads:** at most 20 searches per paper (`PAPER_VIDEO_SEARCHES`), sub-topics
  first, and nothing new starts after 60 seconds.
- **The editor:** 20 "Find videos" clicks per person per IST day, plus a
  per-minute rate limit.
- **Students:** a sitting spends **nothing**. Stored videos play without any
  search. The live fallback, used only for questions with no stored videos, is
  limited to 40 searches per student per day.

On the default quota that is about five uploads a day of entirely new material,
and many more once sub-topics repeat. To watch usage, open **APIs & Services →
YouTube Data API v3 → Quotas & system limits** in the Cloud console.

**Asking for more.** You cannot buy more quota. Google grants extensions through
the _YouTube API Services Audit and Quota Extension_ form
(<https://support.google.com/youtube/contact/yt_api_form>), after an audit
against the YouTube API Services Terms. Allow several weeks.

---

## 4. Playback: what "plays inside CWY" means, and its limits

`YouTubePlayer` drives YouTube's **IFrame Player API** on the privacy-enhanced
host `youtube-nocookie.com`:

- **The video plays in the page.** `playsinline` stops iPhones from switching to
  a full-screen player, and nothing in CWY navigates away from the paper.
- **No recommendations at the end.** The player watches playback, pauses the
  video 0.6 seconds before its end, and swaps it for CWY's own **Watch again /
  Next** panel. YouTube's end screen of suggested videos is never drawn. If a
  background tab misses that moment, the `ENDED` event hides the player in the
  same way.
- `rel=0` restricts any related videos YouTube does show to the same channel.
  `iv_load_policy=3` turns off annotations.
- A video removed or blocked from embedding after it was found shows **"This
  video can't play here"**, with a button for the next one.

What we **cannot** and **must not** change, under YouTube's API terms:

- The YouTube **logo and title** stay on the player and stay clickable. A tap
  opens youtube.com in a **new tab**. The CWY page itself never redirects.
- While a video is **paused mid-way**, YouTube's player may show its own strip
  of related videos. It is part of YouTube's player, and the terms forbid
  covering or blocking it, so CWY does not. `rel=0` limits it to the same
  channel.
- Nothing is drawn over a **playing** video. CWY's end panel appears only after
  the video has stopped.

Privacy: the server sends YouTube only the search text (board, class, subject,
topic). No student or school data is sent. A student's browser contacts
YouTube's player only when that student opens a video.

---

## 5. Troubleshooting

The API and worker log YouTube's own reason for a refusal. The key is never
logged.

| What you see                                            | Log                                                              | Cause and fix                                                                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Uploads finish with no videos                           | `YOUTUBE_API_KEY is not set; rows have no videos`                | The worker has no key. Set it on the **worker** and restart.                                                                                  |
| Editor: "Video search isn't set up on this server yet." | none                                                             | The API has no key. Set it on the **api** and restart.                                                                                        |
| No videos, from midday onwards                          | `YouTube search failed { status: 403, reason: 'quotaExceeded' }` | The daily quota is spent. It resets at midnight Pacific time; see [Quota](#3-quota).                                                          |
| Never any videos                                        | `status: 403, reason: 'accessNotConfigured'`                     | YouTube Data API v3 is not enabled in the key's project (Step 2).                                                                             |
| Never any videos                                        | `status: 400, reason: 'keyInvalid'`                              | The key was mistyped, deleted or rotated. Copy it again (Step 3).                                                                             |
| Works locally, not on the server                        | `status: 403, reason: 'ipRefererBlocked'`                        | The key's IP restriction does not include this server's outbound IP (Step 4).                                                                 |
| Editor: "No videos found for this question right now."  | none                                                             | Nothing passed the filters. Re-tag the question to a better sub-topic and choose **Find again**, or paste a video link in **Your own video**. |
| Student sees "This video can't play here"               | none                                                             | The owner removed the video or disabled embedding after it was found. Use **Find again** on the paper, or remove that video.                  |
| Stale results for a sub-topic                           | none                                                             | Results are cached for 7 days. To refresh sooner, delete the matching `yt-search:v2:*` keys from Redis.                                       |
