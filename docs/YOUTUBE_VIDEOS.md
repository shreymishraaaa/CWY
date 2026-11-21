# Question videos (YouTube)

Every question on an uploaded paper carries **three YouTube videos**: the most
watched, the newest still widely watched, and the best of both. They are found while the paper is read, reviewed by the teacher with the rest of the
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
3. **Broad:** the topic, used only when a question still has fewer than three
   videos.

The sub-topic searches run first because questions share them: a 30-question
paper usually covers only a handful of sub-topics. Whatever budget is left goes
on each question's specific search. A question's list is its specific results
first, then its sub-topic's, capped at three.

**Which videos are dropped.** The search asks for embeddable, syndicated videos
under SafeSearch strict, in English, for region `IN`. It asks for twenty-five
candidates, in order of relevance (the same 100 units as five). A second call
(`videos.list`, 1 unit, whatever it returns) reads each one's length, status and
view count, and drops any video that:

- is not public, or not embeddable;
- is blocked in India;
- is age-restricted (an embedded player cannot confirm age);
- is shorter than 60 seconds (Shorts).

Videos longer than 30 minutes (full lectures) are kept only when they are
needed to reach three.

**Which three are kept** (`pickVideos`). Only the 15 most relevant playable
candidates are judged, so a popular video about something else never displaces
one about the question. Of those:

1. **Most popular:** the most viewed.
2. **Most recent:** the newest of those viewed at least as often as the middle
   one, so it is current without being a video nobody has watched yet.
3. **Best of both:** the lowest combined place by views and by date.

Ties keep relevance order. If the details call fails, the three most relevant
are kept. The editor shows each video's views and age beside it, so the teacher
sees why it was chosen.

**Nothing fails because of videos.** With no key, a spent quota or no results,
the paper still reaches review and still publishes. The editor shows which
questions are short. A question with no stored videos falls back to the earlier
behaviour: when the student taps it, a live search on its sub-topic runs in the
video library.

**Where it lives in code**

| Piece                                                                 | File                                                                                                                                          |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Search, details filter, cache, the paper-wide planner                 | `packages/utilities/src/youtube.ts`                                                                                                           |
| The three searches per question, the limit of 3, stored-video parsing | `packages/config/src/contracts/authoring.ts` (`questionVideoQueries`, `QUESTION_VIDEOS`), `api.ts` (`videoBody`, `storedVideos`)              |
| Finding videos during an upload                                       | `apps/worker/src/jobs/customPaperExtract.ts` (`withVideos`)                                                                                   |
| "Find videos" for one row                                             | `POST /teacher/custom-papers/:id/videos`, `POST /platform/papers/drafts/:id/videos` (`findRowVideos` in `apps/api/src/lib/paperAuthoring.ts`) |
| Stored on the question                                                | `Question.videos` (JSONB array), written at publish by `questionFieldsFromItem`                                                               |
| Revealed after try 2                                                  | `SUPPORT_FIELDS.CONTENT` in `packages/core/src/binAssignment.ts`; stripped from exam delivery by `ASSIST_FIELDS`                              |
| The player                                                            | `apps/web/src/components/video/YouTubePlayer.tsx`, used by `VideoLibrary.tsx`                                                                 |

---

## 2. Getting a YouTube API key

The YouTube Data API v3 is **free**. It is limited by a daily quota, not billed,
so the project needs no billing account.

### What you will create, what to call it, and where it goes

Make **two** Google Cloud projects, one for production and one for everyone
else. The daily quota belongs to a project, so a developer testing uploads can
never spend the quota real schools depend on.

| What                 | Name it                    | Where it is created                                | Where it is used                                                                            |
| -------------------- | -------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Production project   | `cwy-youtube-prod`         | Google Cloud console, project picker               | Holds the production key and production's 10,000 units a day                                |
| Development project  | `cwy-youtube-dev`          | Google Cloud console, project picker               | Holds the key developers and testers use                                                    |
| Production API key   | `cwy-server-prod`          | `cwy-youtube-prod` → APIs & Services → Credentials | Its value becomes `YOUTUBE_API_KEY` on the production **api** and **worker**                |
| Development API key  | `cwy-local-dev`            | `cwy-youtube-dev` → APIs & Services → Credentials  | Its value becomes `YOUTUBE_API_KEY` in your local `.env`                                    |
| Environment variable | `YOUTUBE_API_KEY`, exactly | not created: CWY already reads it                  | Read by `packages/config/src/env.ts` in **apps/api** and **apps/worker**; never in apps/web |

Google builds each project's **ID** from its name. If `cwy-youtube-prod` is
taken, it adds digits (`cwy-youtube-prod-451203`). That is fine: CWY never uses
the project ID, only the key.

### Step 1: Create the two Google Cloud projects

1. Open <https://console.cloud.google.com/> and sign in with your
   organisation's shared engineering Google account, not a personal one. Whoever
   owns the project can see and rotate the key, and a personal account leaves
   with its owner.
2. Click the project picker at the top of the page (left of the search bar),
   then **New project**.
3. Fill in the form:
   - **Project name:** `cwy-youtube-prod`
   - **Organisation / Location:** your organisation, or **No organisation** if
     the account has none.
4. Choose **Create**.
5. Repeat for `cwy-youtube-dev`.

Do Steps 2 to 4 in **`cwy-youtube-prod`** first. Check that its name shows in
the project picker before each step: everything below happens in whichever
project is selected. Then repeat Steps 2 to 4 in **`cwy-youtube-dev`**, using
the development names.

### Step 2: Enable the YouTube Data API v3

1. Open **☰ menu → APIs & Services → Library**, or go straight to
   <https://console.cloud.google.com/apis/library/youtube.googleapis.com>.
2. Search for **YouTube Data API v3** (not "YouTube Analytics API" or
   "YouTube Reporting API"), open it, and choose **Enable**.

### Step 3: Fill in the "Create API key" form

Open **☰ menu → APIs & Services → Credentials**, then choose
**+ Create credentials → API key**. Google opens a **Create API key** form that
asks for the name and the restrictions **before** it makes the key. Fill it in
field by field:

| Field in the form                    | In `cwy-youtube-prod`                                           | In `cwy-youtube-dev` |
| ------------------------------------ | --------------------------------------------------------------- | -------------------- |
| **Name**                             | `cwy-server-prod`                                               | `cwy-local-dev`      |
| Blue box: "Service account required" | Ignore it                                                       | Ignore it            |
| **Select API restrictions**          | Open the list, tick only **YouTube Data API v3**, choose **OK** | The same             |
| **Application restrictions**         | **IP addresses**, then add the server IPs (below)               | **None**             |

Then choose **Create**.

What each field is for, and what to watch for:

- **Name.** The form fills in "API key 1" or "API key 2". Replace it: the name is
  the only way anyone can later tell which key is used where. If it suggests
  "API key 2", the project already has a key. Look at it in the Credentials
  list afterwards, and delete it if nobody uses it: an unrestricted key can be
  spent by anyone who has it.
- **The "Service account required" box** is about the Agent Platform and Gemini
  APIs only. YouTube needs no service account and no OAuth client or consent
  screen. CWY only reads public search results and never acts as a YouTube
  user. Bind nothing.
- **Select API restrictions** is required. It lists only the APIs **enabled in
  this project**. If **YouTube Data API v3** is missing, Step 2 was done in
  another project, or not at all: check the project picker, enable it, and open
  the form again. Ticking only this API means a leaked key cannot be spent on any
  other Google API.
- **Application restrictions:**
  - Production: choose **IP addresses**, and in the box that appears add the
    public outbound IP of every server that runs **apps/api** or
    **apps/worker**, one entry per IP. To find a server's outbound IP, run this
    on that server:

    ```bash
    curl -s https://api.ipify.org
    ```

  - Development: leave **None**. Developers' home IPs change, and this project's
    quota is not production's.
  - Never **Websites**: a request from a server carries no referrer, so every
    call would be refused. Never **Android apps** or **iOS apps** either: those
    are for an app that calls Google directly. A CWY mobile app talks to CWY's
    API, never to YouTube.

### Step 4: Copy the key

1. After **Create**, Google shows the key. Copy it. It starts with `AIza` and is
   39 characters long.
2. Lost it? Go to **Credentials → API Keys**, find `cwy-server-prod` or
   `cwy-local-dev`, and choose **Show key**.
3. To change a restriction later, click the key's name in that list. The same
   fields appear; choose **Save**.

A new key or a changed restriction can take **up to five minutes** to work. A
check in the first few minutes can fail even when everything is right.

### Step 5: Put the key where CWY reads it

The variable is **`YOUTUBE_API_KEY`**: upper case, exactly that name. CWY reads
nothing else for YouTube.

| Service                           | Gets the key? | Why                                                                                      |
| --------------------------------- | ------------- | ---------------------------------------------------------------------------------------- |
| **apps/worker**                   | **Yes**       | Finds the videos while an upload is read                                                 |
| **apps/api**                      | **Yes**       | The editor's **Find videos** / **Find again**, and the student fallback search           |
| **apps/web** (the browser bundle) | **Never**     | Anything in the web build, including any `VITE_*` variable, is readable by every visitor |

**On your machine:** add it to the `.env` file at the **repository root**
(`cwy/.env`, the same file that holds `DATABASE_URL` and `OPENROUTER_API_KEY`;
copy it from `.env.example` if you have none). Use the **`cwy-local-dev`** key:

```bash
YOUTUBE_API_KEY=AIzaSy...the-cwy-local-dev-key...
```

Write no quotes and no spaces around `=`. Then stop and start `pnpm dev`. The
watcher reloads code, not `.env`, so the running API and worker keep the old
value until restarted.

**In production:** set `YOUTUBE_API_KEY` to the **`cwy-server-prod`** key in
your deployment's secret store, for **both** the api and the worker service.
That is the same place `DATABASE_URL` and `OPENROUTER_API_KEY` are set. Do not
put it in a `.env` file baked into an image. Then redeploy or restart both
services. A value in the real environment always wins over a `.env` file.

The key is optional. Without it, uploads still complete with no videos, and the
editor says that video search is not set up.

### Step 6: Check it works

First, ask YouTube directly. Run this from a machine the key allows: any machine
for `cwy-local-dev`, or a production server for `cwy-server-prod`.

```bash
# macOS / Linux / Git Bash
export YOUTUBE_API_KEY=AIzaSy...
curl "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=1&q=CBSE+Class+10+Real+Numbers&key=$YOUTUBE_API_KEY"
```

```powershell
# Windows PowerShell: curl.exe, because plain "curl" is a different command there
$env:YOUTUBE_API_KEY = "AIzaSy..."
curl.exe "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=1&q=CBSE+Class+10+Real+Numbers&key=$env:YOUTUBE_API_KEY"
```

You should get JSON with an `items` array. An `error` object instead names the
problem; see [Troubleshooting](#5-troubleshooting). Then, in CWY:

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

| What you see                                            | Log                                                              | Cause and fix                                                                                                                                                  |
| ------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Uploads finish with no videos                           | `YOUTUBE_API_KEY is not set; rows have no videos`                | The worker has no key. Set `YOUTUBE_API_KEY` on the **worker** service (production secret store), or in `cwy/.env` locally, then restart it (Step 5).          |
| Editor: "Video search isn't set up on this server yet." | none                                                             | The API has no key. Set `YOUTUBE_API_KEY` on the **api** service (production secret store), or in `cwy/.env` locally, then restart it (Step 5).                |
| No videos, from midday onwards                          | `YouTube search failed { status: 403, reason: 'quotaExceeded' }` | The daily quota is spent. It resets at midnight Pacific time; see [Quota](#3-quota).                                                                           |
| Never any videos                                        | `status: 403, reason: 'accessNotConfigured'`                     | YouTube Data API v3 is not enabled in the key's project (Step 2).                                                                                              |
| Never any videos                                        | `status: 400, reason: 'keyInvalid'`                              | The key was mistyped, deleted or rotated. Copy it again with **Show key** (Step 4).                                                                            |
| Works locally, not on the server                        | `status: 403, reason: 'ipRefererBlocked'`                        | The `cwy-server-prod` key's IP list does not include this server's outbound IP. Run `curl -s https://api.ipify.org` on the server and add the result (Step 3). |
| Editor: "No videos found for this question right now."  | none                                                             | Nothing passed the filters. Re-tag the question to a better sub-topic and choose **Find again**, or paste a video link in **Your own video**.                  |
| Student sees "This video can't play here"               | none                                                             | The owner removed the video or disabled embedding after it was found. Use **Find again** on the paper, or remove that video.                                   |
| Stale results for a sub-topic                           | none                                                             | Results are cached for 7 days. To refresh sooner, delete the matching `yt-search:v2:*` keys from Redis.                                                        |
