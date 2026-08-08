# LinkDump

Paste links, get them sorted. The web app runs on Vercel and only ever *stores*
links; a worker on your machine categorizes them using the Claude Code CLI — so
there is no AI API to deploy, no API key, and no per-link billing.

```
Browser ──> Next.js on Vercel ──> MongoDB Atlas
                                      ^
                    node worker.js ───┘   (your PC, on demand)
                          │
                          └──> claude -p
```

## What it does

- Paste one link or fifty (one per line). They save instantly as `pending`.
- Run the worker. It fetches each page's title/description and asks Claude for
  a category, a one-line summary, and any zodiac signs the link is about.
- Browse by category or by sign in the sidebar. Filters stack, so
  `Video` + `Scorpio` gives Scorpio videos.
- Search matches partial words across titles, summaries and URLs.
- Override a category by hand; the worker never overwrites a manual choice.

Categories: `Dev` `AI` `Design` `Business` `Video` `Reading` `Tools` `Finance`
`Personal` `Astrology` `Other` — edit them in `lib/categories.js`.

Zodiac is a **second, independent dimension**, not a category. Vedic sign names
and nakshatras are mapped to English signs, so *Mesha* and *Ashwini* both file
under Aries.

## Setup

**1. MongoDB Atlas** — create a free M0 cluster at
[mongodb.com/atlas](https://www.mongodb.com/atlas), add a database user, and
under Network Access allow `0.0.0.0/0` (Vercel's IPs are dynamic, so an
allowlist isn't workable). Copy the connection string.

**2. Environment** — copy `.env.example` to `.env.local` and fill it in:

```bash
cp .env.example .env.local
```

Generate the session secret with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**3. Sign in to the Claude CLI** — the worker needs it. Run `claude` once in a
terminal and complete the sign-in. (If the worker later reports
`OAuth access token has expired`, run `claude` again to refresh it.)

**4. Run it:**

```bash
npm install
npm run dev
```

Open http://localhost:3000 and log in with your `APP_PASSWORD`.

## Daily use

Dump links in the browser whenever. When you want them sorted:

```bash
npm run worker
```

Or leave it polling every 30 seconds:

```bash
node worker.js --watch
```

The page polls while anything is pending, so rows fill in live as the worker
resolves them. If nothing is running, it tells you to start the worker instead
of spinning forever.

## Deploying to Vercel

Push to GitHub, import the repo at [vercel.com/new](https://vercel.com/new), and
set `MONGODB_URI`, `MONGODB_DB`, `APP_PASSWORD` and `SESSION_SECRET` in Project
Settings → Environment Variables. The worker stays on your machine — it is not
deployed and Vercel never needs the Claude CLI.

## Tests

```bash
npm test
```

Covers the logic that is easy to get subtly wrong: URL normalization and
dedupe, bulk-paste extraction, HTML metadata parsing, the search/filter query
builder, and the AI-response parser with all its coercion rules. Mongo and the
CLI are not mocked into fake end-to-end tests — those paths are verified by
running the app.

## Notes

**Links wait for the worker.** If you dump links on your phone and your PC is
off, they stay `pending` until you run it. That is the trade for not deploying
an API.

**Switching to instant categorization later** costs one env var. Set
`CATEGORIZE_DRIVER=api` and `ANTHROPIC_API_KEY`, `npm i @anthropic-ai/sdk`, and
`lib/categorize.js` uses the API instead — about $1 per 1,000 links on Haiku.
Nothing else changes.

**Blocked pages are normal.** X, LinkedIn and Reddit return 403 to non-browser
clients. The worker falls back to categorizing from the URL alone rather than
failing the link.

**Retries.** A link that fails is retried on the next two runs, then marked
`failed` and left alone until you hit Retry. Nothing is ever deleted on failure.
