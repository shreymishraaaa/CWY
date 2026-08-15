---
name: add-web-feature
description: Add or change a page, component, hook or style in apps/web. Use when building UI, wiring a new API call, styling with Tailwind, handling uploads, or working with live exam progress. Covers the design system, Tailwind 4, auth on the client and the no-writes-from-effects rule.
---

# Work on the web app

React 19, Vite 8, Tailwind 4, react-router 6, TanStack Query, Zustand for the exam
session only.

**There are no UI tests.** `tsc` plus a manual walkthrough is the entire safety
net, so run the app and look at the screen before calling anything done.

## Imports

- **`@cwy/config/contracts`, never `@cwy/config`.** The root entry reads `env` and
  would pull secrets and Node built-ins into the browser bundle.
- `@/types` re-exports those contracts, so importing from either is fine — but do
  not add a local type that mirrors a server shape. That duplication is exactly
  what let the client and server drift before.
- `@/…` is the alias for `src/`.

## Data

```ts
import { apiGet, apiPost, apiPatch, apiPut } from '@/lib/api';
```

These unwrap the `{ success, data, error }` envelope and throw on failure. The
axios instance sends `withCredentials` — the session is an HTTP-only cookie, and
there is no token to attach. A 401 means the session is genuinely gone.

Reads go through TanStack Query. Mutations go through `useMutation` fired from a
user event.

## The rule the linter enforces

**No writes from `useEffect`.** React StrictMode double-invokes effects, so a
write issued from one fires twice. Two `no-restricted-syntax` rules in
`eslint.config.mjs` catch `apiPost`/`apiPut`/`apiPatch`/`apiDelete` and
`.mutate()`/`.mutateAsync()` inside a `useEffect`.

The selectors are **descendant** selectors — "a write anywhere inside a useEffect".
If you ever touch them, do not convert to a `:has()` form: that inverts the
meaning and the rule silently enforces nothing.

Two files carry a documented `eslint-disable` for a genuine exception (a 30s
heartbeat that overwrites the same counters, last-write-wins). Adding a third
needs a comparably good reason.

## Auth on the client

- `useSession()` — Better Auth's cookie-backed session. Signed in or not.
- `useAccount()` — `GET /me`: role, board, grade, school, teacher subject. Read
  from the database, not a token claim.
- `decodeClaims()` from `@/lib/auth` — a **synchronous** read of a module-level
  cache that `AuthGate` publishes. It no longer decodes anything; the name is kept
  because ~20 components call it during render.
- `signIn` / `signUp` / `signOut` / `requestPasswordReset` from `@/lib/session`.

`AuthGate` owns the three-rung ladder: no session → `/login`, unverified →
`/verify-email`, questionnaire open → `/onboarding`. Route protection belongs
there, not in a page.

## Live exam progress

```ts
const { connected, degraded } = useExamEvents(spId);
const job = useGradingPoller(jobId);
```

SSE is primary; the poller is the bounded fallback and reads the same
authoritative `Job` row, so the two cannot disagree. `degraded` goes true after
repeated stream failures — lean on the poller then.

## Uploads

Always presigned, never through the API:

```ts
const { uploadUrl, s3Key } = await apiPost('/uploads/presign', { … });
await uploadToS3(uploadUrl, blob, contentType, onProgress);
await apiPost('/…', { s3Key });   // send only the key
```

## Styling

Tailwind 4 with a **CSS-first theme**. There is no `tailwind.config.js` and no
`postcss.config.js` — the palette lives in an `@theme` block in
`src/styles/globals.css`. Add a colour by adding a `--color-*` variable there.

The neutral ramp is re-skinned onto the brand: `slate-900` **is** forest green.
That is why `bg-slate-900` on a button is correct and on-brand — roughly 95% of
screens use `slate-*`, so the re-skin propagates the palette without touching
components.

Design system rules that are easy to break:

- **The five-bin mastery ramp is the core visual language.** Green (mastered
  fast), Purple (mastered slow), Blue (2nd attempt), Orange (3rd attempt), Pink
  (unsolved). Each has `-bg` / `-border` / `-text` / `-deep` stops. Components and
  charts read the CSS variables (`var(--bin-green)`) directly. Bins are
  capitalised proper nouns in copy.
- **Flat only.** No gradients, photos or textures. Shadows on floating elements
  only; resting cards stay flat with a hairline `1px` border at radius 14px.
- **`html { font-size: 112.5% }`** in `globals.css` scales every rem-based
  Tailwind spacing value, not just text. Removing it silently shrinks every gap in
  the product.
- Motion is 120–180ms. The one exception is the 600ms 3D task-card flip. No
  bounce, no parallax.
- Deliberately icon-light — the bin dots are the iconography.
- Sentence case, Indian-English exam vocabulary.

## Check

```bash
pnpm --filter @cwy/web typecheck
pnpm --filter @cwy/web build
pnpm dev            # then actually look at the screen
```
