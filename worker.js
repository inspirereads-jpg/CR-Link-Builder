#!/usr/bin/env node
//
// Categorization worker. Runs on your machine, talks straight to MongoDB, and
// uses the Claude Code CLI — so nothing AI-related is deployed and there is no
// API key anywhere.
//
//   node worker.js            categorize everything pending, then exit
//   node worker.js --watch    same, but keep polling every 30s
//   node worker.js --refetch  re-scrape links with no stored page text, so
//                             search can reach into their content. Does not
//                             re-categorize and never overwrites your notes.
//   node worker.js --digest   write digests for links saved before digests
//                             existed. Re-runs categorization on those rows,
//                             but keeps any category you set by hand.
//
// Safe to run twice at once: each link is claimed atomically before work
// starts, so two workers split the queue rather than duplicating it.

// Resolved against this file, not the shell's cwd, so the worker can be run
// from anywhere (a scheduled task, another directory).
require('dotenv').config({ path: require('path').join(__dirname, '.env.local') });

const { getClient, getLinks, getSettingsCol, ensureIndexes } = require('./lib/mongodb');
const { loadWorkerConfig } = require('./lib/settings');
const { scrape } = require('./lib/scrape');
const { categorize } = require('./lib/categorize');

// Links per Claude call. CLI startup dominates so batching pays, but every
// item now carries up to 1.4k characters of page text — ten at a time is what
// blew the timeout during the digest backfill.
const BATCH_SIZE = 5;
// Digest backfill sends the stored page text along, so each link costs roughly
// ten times the tokens. Smaller batches keep a call inside the timeout and
// mean a failure loses less work.
const DIGEST_BATCH = 4;
const SCRAPE_CONCURRENCY = 5;
const MAX_ATTEMPTS = 3;
const RUN_LIMIT = 200; // links per run, so a huge backlog stays interruptible.
const WATCH_INTERVAL_MS = 30_000;

const log = (...args) => console.log(...args);

// Resolved from Settings (falling back to the environment) at the start of
// every run, so a key or model changed on the Settings screen takes effect on
// the next run — including each pass of --watch — with no restart.
let CONFIG = { driver: 'cli' };

async function refreshConfig() {
  CONFIG = await loadWorkerConfig(await getSettingsCol());

  if (CONFIG.driver === 'openrouter') {
    CONFIG.onAttempt = ({ model, ok, reason }) => {
      if (!ok) log(`  · ${model} didn't answer (${reason}) — trying the next free model`);
    };

    if (!CONFIG.openrouter.key) {
      throw new Error('The categorizer is set to OpenRouter but no key is saved. Add one in Settings.');
    }
    log(`Categorizer: OpenRouter, free models only — first choice ${CONFIG.openrouter.models[0]}`);
  } else {
    log(`Categorizer: ${CONFIG.driver === 'api' ? 'Anthropic API' : 'Claude CLI'}`);
  }
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;

  async function pump() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index]);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, pump));
  return results;
}

/**
 * Claim pending links by flipping them to `working` in one atomic update, so a
 * second worker (or a re-run after a crash mid-batch) can't pick up the same
 * rows. Anything left in `working` from a killed process is reclaimed after
 * five minutes.
 */
async function claimBatch(links) {
  const stale = new Date(Date.now() - 5 * 60 * 1000);

  await links.updateMany(
    { status: 'working', claimedAt: { $lt: stale } },
    { $set: { status: 'pending' } },
  );

  const candidates = await links
    .find({ status: 'pending', attempts: { $lt: MAX_ATTEMPTS } }, { projection: { _id: 1 } })
    .sort({ createdAt: 1 })
    .limit(RUN_LIMIT)
    .toArray();

  if (candidates.length === 0) return [];

  const ids = candidates.map((d) => d._id);
  await links.updateMany(
    { _id: { $in: ids }, status: 'pending' },
    { $set: { status: 'working', claimedAt: new Date() } },
  );

  return links.find({ _id: { $in: ids }, status: 'working' }).toArray();
}

async function scrapeAll(links, docs) {
  return mapLimit(docs, SCRAPE_CONCURRENCY, async (doc) => {
    // Already have a title from an earlier run? Don't re-fetch. An empty title
    // is treated as "not fetched yet", so blocked pages are retried for free.
    if (doc.title) return doc;

    const meta = await scrape(doc.url);

    // Persisted immediately so a categorization failure doesn't cost the fetch.
    await links.updateOne(
      { _id: doc._id },
      { $set: { title: meta.title, description: meta.description, excerpt: meta.excerpt } },
    );

    if (meta.blocked) log(`  · ${doc.domain} blocked the fetch — using URL only`);

    // Carry the excerpt we just fetched, not the empty one on the stale doc —
    // without it a freshly scraped link reaches the model with no page text
    // and can never get a digest on its first pass.
    return { ...doc, title: meta.title, description: meta.description, excerpt: meta.excerpt };
  });
}

async function applyResult(links, doc, result) {
  await links.updateOne(
    { _id: doc._id },
    {
      $set: {
        status: 'done',
        category: result.category,
        zodiac: result.zodiac,
        summary: result.summary,
        digest: result.digest,
        error: null,
        categorizedAt: new Date(),
      },
      $unset: { claimedAt: '' },
    },
  );
}

/**
 * Record a miss. Below MAX_ATTEMPTS the link returns to `pending` for the next
 * run; at the cap it becomes `failed` and waits for a manual retry. The URL is
 * never lost either way.
 */
async function recordFailure(links, doc, message) {
  const attempts = (doc.attempts || 0) + 1;

  await links.updateOne(
    { _id: doc._id },
    {
      $set: {
        status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
        error: String(message).slice(0, 300),
        attempts,
      },
      $unset: { claimedAt: '' },
    },
  );
}

/**
 * One Claude call for the whole batch. If the reply is unusable, retry each
 * link on its own so a single malformed entry can't sink nine good ones.
 */
async function processBatch(links, docs) {
  const items = docs.map((d) => ({
    id: String(d._id),
    url: d.url,
    title: d.title,
    description: d.description,
    // Already stored from the fetch, so grounding the summary in the page's
    // own words costs nothing but prompt tokens.
    excerpt: d.excerpt,
  }));

  // A CLI-level failure (not logged in, timed out) would hit every batch, so it
  // deliberately propagates and stops the run instead of burning an attempt on
  // every row in the queue.
  const results = await categorize(items, CONFIG);

  const missed = [];
  for (const doc of docs) {
    const result = results.get(String(doc._id));
    if (result) {
      await applyResult(links, doc, result);
      const signs = result.zodiac.length ? ` [${result.zodiac.join(', ')}]` : '';
      log(`  ✓ ${result.category}${signs}  ${doc.url}`);
    } else {
      missed.push(doc);
    }
  }

  if (missed.length === 0 || docs.length === 1) {
    for (const doc of missed) {
      await recordFailure(links, doc, 'Model returned no usable result for this link');
      log(`  ✗ ${doc.url}`);
    }
    return;
  }

  log(`  … ${missed.length} unparsed, retrying individually`);
  for (const doc of missed) {
    await processBatch(links, [doc]);
  }
}

async function runOnce() {
  await refreshConfig();
  const links = await getLinks();
  const docs = await claimBatch(links);

  if (docs.length === 0) {
    log('Nothing pending.');
    return 0;
  }

  // Every id claimed by this run. On failure the whole set has to go back —
  // releasing only the batch in flight strands the rest in `working`, where
  // nothing sees them until the five-minute stale sweep.
  const claimed = docs.map((d) => d._id);

  const release = () =>
    links.updateMany(
      { _id: { $in: claimed }, status: 'working' },
      { $set: { status: 'pending' }, $unset: { claimedAt: '' } },
    );

  try {
    log(`\n${docs.length} link(s) pending.`);
    log('Fetching page metadata…');
    const enriched = await scrapeAll(links, docs);

    log('Categorizing…');
    for (let i = 0; i < enriched.length; i += BATCH_SIZE) {
      await processBatch(links, enriched.slice(i, i + BATCH_SIZE));
    }
  } catch (err) {
    // Puts back everything still unprocessed, without spending an attempt —
    // an auth failure or a rate limit is not the links' fault.
    await release();
    throw err;
  }

  // Belt and braces: anything the loop somehow left claimed goes back too.
  await release();
  return docs.length;
}

/**
 * Backfill page text for links saved before excerpts existed. Purely additive:
 * touches title, description and excerpt only, so categories, manual overrides
 * and notes all survive untouched.
 */
async function refetchMissing() {
  const links = await getLinks();
  const docs = await links
    .find({ $or: [{ excerpt: { $exists: false } }, { excerpt: '' }] })
    .toArray();

  if (docs.length === 0) {
    log('Every link already has page text stored.');
    return;
  }

  log(`Re-fetching ${docs.length} link(s) for full-text search…`);
  let stored = 0;

  await mapLimit(docs, SCRAPE_CONCURRENCY, async (doc) => {
    const meta = await scrape(doc.url);

    await links.updateOne(
      { _id: doc._id },
      {
        $set: {
          excerpt: meta.excerpt,
          // Only fill these if they were missing; a good title already earned
          // by an earlier run shouldn't be replaced by an empty one.
          ...(doc.title ? {} : { title: meta.title }),
          ...(doc.description ? {} : { description: meta.description }),
        },
      },
    );

    const chars = meta.excerpt.length;
    if (chars) stored++;
    log(`  ${chars ? '✓' : '·'} ${String(chars).padStart(5)} chars  ${doc.domain}`);
  });

  log(`
Stored text for ${stored}/${docs.length}. The rest block scraping or render via JS.`);
}

/**
 * Backfill digests for links categorized before the field existed.
 *
 * Sends them back through the normal categorizer, then writes only summary and
 * digest — category and zodiac are left alone, so a manual override you made
 * months ago is never silently replaced by a fresh guess.
 */
async function backfillDigests() {
  await refreshConfig();

  const links = await getLinks();
  const docs = await links
    .find({
      status: 'done',
      // Without stored page text there is nothing to digest, and asking again
      // every run would burn quota re-deciding the same impossibility.
      excerpt: { $nin: ['', null] },
      $or: [{ digest: { $exists: false } }, { digest: '' }],
    })
    .toArray();

  if (docs.length === 0) {
    log('Every link with page text already has a digest.');
    return;
  }

  log(`Writing digests for ${docs.length} link(s), ${DIGEST_BATCH} at a time…`);
  let written = 0;
  let consecutiveFailures = 0;

  for (let i = 0; i < docs.length; i += DIGEST_BATCH) {
    const batch = docs.slice(i, i + DIGEST_BATCH);

    let results;
    try {
      results = await categorize(
        batch.map((d) => ({
          id: String(d._id),
          url: d.url,
          title: d.title,
          description: d.description,
          excerpt: d.excerpt,
        })),
        CONFIG,
      );
      consecutiveFailures = 0;
    } catch (err) {
      // One slow batch shouldn't end the run, but a rate limit or a dead CLI
      // will hit every batch — so give up rather than grinding through them.
      consecutiveFailures++;
      log(`  ! batch failed: ${err.message.split('\n')[0]}`);
      if (consecutiveFailures >= 2) {
        log('\nStopping — two batches in a row failed. Re-run later to resume.');
        break;
      }
      continue;
    }

    for (const doc of batch) {
      const result = results.get(String(doc._id));
      if (!result) {
        log(`  · no result  ${doc.domain}`);
        continue;
      }

      await links.updateOne(
        { _id: doc._id },
        { $set: { summary: result.summary, digest: result.digest } },
      );

      if (result.digest) written++;
      log(`  ${result.digest ? '✓' : '·'} ${doc.domain}`);
    }
  }

  // Re-running picks up wherever this left off — the query selects only links
  // still missing a digest.
  log(`
Digests written for ${written}/${docs.length}. Re-run to resume any left.`);
}

async function main() {
  const watch = process.argv.includes('--watch');
  const refetch = process.argv.includes('--refetch');
  const digest = process.argv.includes('--digest');

  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set. Copy .env.example to .env.local and fill it in.');
    process.exit(1);
  }

  await ensureIndexes();

  try {
    if (refetch) {
      await refetchMissing();
      return;
    }

    if (digest) {
      await backfillDigests();
      return;
    }

    if (!watch) {
      await runOnce();
      return;
    }

    log(`Watching for new links (every ${WATCH_INTERVAL_MS / 1000}s). Ctrl+C to stop.`);
    for (;;) {
      try {
        await runOnce();
      } catch (err) {
        console.error(`Run failed: ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, WATCH_INTERVAL_MS));
    }
  } finally {
    const client = await getClient();
    await client.close();
  }
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
