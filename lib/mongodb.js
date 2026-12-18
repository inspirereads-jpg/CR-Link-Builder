// Shared Mongo handle. Used by both the Next.js API routes and worker.js.
//
// Serverless invocations reuse the same process, so the client promise is
// cached on globalThis to avoid opening a new connection pool per request —
// without this, Atlas hits its connection cap under any real traffic.

const { MongoClient } = require('mongodb');

const DB_NAME = process.env.MONGODB_DB || 'linkdump';

let cached = globalThis.__linkdumpMongo;
if (!cached) {
  cached = globalThis.__linkdumpMongo = { promise: null };
}

function getClient() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');

  if (!cached.promise) {
    // Drop the cache on failure. Caching a rejected promise would pin the
    // process to that one failure forever — a blocked IP or a brief network
    // blip would keep returning the stale error long after it resolved, and
    // on Vercel the only cure would be a redeploy.
    cached.promise = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 10000,
    })
      .connect()
      .catch((err) => {
        cached.promise = null;
        throw err;
      });
  }
  return cached.promise;
}

async function getDb() {
  const client = await getClient();
  return client.db(DB_NAME);
}

async function getLinks() {
  const db = await getDb();
  return db.collection('links');
}

// Scanned receipts, invoices and bills. A separate collection from links: a
// different shape, different queries, and photos that must never ride along
// with the link list.
async function getDocs() {
  const db = await getDb();
  return db.collection('docs');
}

// One small document of app settings (categorizer, OpenRouter key and model).
async function getSettingsCol() {
  const db = await getDb();
  return db.collection('settings');
}

/**
 * Idempotent — safe to call on every worker run. Index creation is a no-op
 * once they exist.
 */
async function ensureIndexes() {
  const links = await getLinks();
  await Promise.all([
    links.createIndex({ url: 1 }, { unique: true }),
    links.createIndex({ status: 1 }),
    links.createIndex({ category: 1, createdAt: -1 }),
    links.createIndex({ zodiac: 1, createdAt: -1 }),
    links.createIndex({ createdAt: -1 }),
  ]);

  const docs = await getDocs();
  await Promise.all([
    docs.createIndex({ docDate: -1 }),
    docs.createIndex({ dueDate: 1 }),
    // Looked up on every Shortcut upload to spot a re-sent scan.
    docs.createIndex({ textHash: 1 }, { sparse: true }),
  ]);
}

module.exports = { getClient, getDb, getLinks, getDocs, getSettingsCol, ensureIndexes, DB_NAME };
