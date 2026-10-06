// The categorization boundary.
//
// Two drivers behind one function. `cli` shells out to the Claude Code CLI on
// your machine (no API key, no billing, nothing deployed) and is the default.
// `api` calls the Anthropic API and can run inside a Vercel route — set
// CATEGORIZE_DRIVER=api and ANTHROPIC_API_KEY to switch, no other changes.

const { spawn } = require('child_process');
const { CATEGORIES, ZODIAC, SANSKRIT_SIGNS, NAKSHATRA_SIGNS } = require('./categories');
const { parseCategorization } = require('./parse-ai');
const { chatWithFallback } = require('./openrouter');

// Generous, because a batch carrying page text asks for far more work than a
// title-only batch did: ~14k characters in, ten multi-sentence digests out.
const CLI_TIMEOUT_MS = 300_000;

const sanskritLine = Object.entries(SANSKRIT_SIGNS)
  .map(([k, v]) => `${k}=${v}`)
  .join(', ');

const nakshatraLine = Object.entries(NAKSHATRA_SIGNS)
  .map(([k, v]) => `${k}=${v}`)
  .join(', ');

/**
 * Build the categorization prompt for a batch. Pure — exported for testing.
 * `items` are {id, url, title, description}.
 */
// How much stored page text to show the model per link. The excerpt runs to
// 3000 chars; the opening ~1400 carries the thesis of almost any page, and
// keeping it short is what lets a batch of ten stay one modest prompt.
const PROMPT_EXCERPT = 1400;

function buildPrompt(items) {
  const lines = items.map((item) => {
    const parts = [`id: ${item.id}`, `url: ${item.url}`];
    if (item.title) parts.push(`title: ${item.title}`);
    if (item.description) parts.push(`description: ${item.description}`);
    if (item.excerpt) parts.push(`page text: ${item.excerpt.slice(0, PROMPT_EXCERPT)}`);
    return parts.join('\n');
  });

  return `You are categorizing saved bookmarks. Respond with JSON only — no preamble, no explanation, no tool use.

CATEGORY — pick exactly one per link:
${CATEGORIES.join(', ')}

ZODIAC — which specific signs the link is about. Almost always an empty array.
Valid signs: ${ZODIAC.join(', ')}

Sanskrit sign names map to English: ${sanskritLine}
Nakshatras map to their ruling sign: ${nakshatraLine}

Zodiac rules:
- Only fill this in when the link is genuinely about one or a few specific signs.
- Astrology content with no specific sign (general Vedic theory, a planet, a
  house, a transit with no sign named) gets an empty array.
- Use the English sign name even when the source says Mesha or Ashwini.
- Zodiac is independent of category: a Scorpio YouTube video is category Video
  with zodiac ["Scorpio"].

SUMMARY — one sentence, at most 15 words, describing what the link actually is.

DIGEST — 2 to 3 sentences on what the page actually says: its argument, what
it offers, the specifics worth remembering months from now. Write it from the
page text when there is page text. This is the field that has to earn its keep
when you come back to a link having forgotten why you saved it, so prefer
concrete detail over restating the title.

Both fields are grounded in what you were given. When there is no page text and
no description, infer only what the URL and title support, keep it short, and
return an empty digest rather than padding it. Never invent specifics you
cannot see — a thin honest summary beats a confident wrong one.

Return a JSON array with one object per link, echoing the id exactly:
[{"id":"<id>","category":"<category>","zodiac":[],"summary":"<one sentence>","digest":"<2-3 sentences, or empty>"}]

LINKS:

${lines.join('\n\n')}`;
}

/**
 * Turn the CLI's JSON envelope into either the reply text or a useful error.
 *
 * The envelope carries the real diagnosis (expired token, rate limit) while the
 * exit code and stderr are frequently empty — so this is checked first, before
 * anything is concluded from the exit code.
 */
function readEnvelope(stdout) {
  let envelope;
  try {
    envelope = JSON.parse(stdout);
  } catch {
    return { text: stdout || null, error: null };
  }

  if (envelope && envelope.is_error) {
    const message = String(envelope.result || 'unknown error');
    const needsLogin = envelope.api_error_status === 401 || /authenticat|expired|log ?in/i.test(message);

    return {
      text: null,
      error: needsLogin
        ? `Claude CLI is not authenticated: ${message}\n  Fix: run \`claude\` in a terminal and sign in, then re-run the worker.`
        : `Claude CLI error: ${message}`,
    };
  }

  return { text: typeof envelope?.result === 'string' ? envelope.result : stdout, error: null };
}

function spawnClaude(args, useShell) {
  return spawn('claude', args, {
    // Preferred path is no shell — it avoids both the argument-escaping
    // pitfalls Node warns about and an extra cmd.exe process. Windows
    // CreateProcess resolves `claude` to claude.exe on its own; the shell
    // retry below covers installs where it's a .cmd shim instead.
    shell: useShell,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function runClaudeCli(prompt, useShell = false) {
  return new Promise((resolve, reject) => {
    const extra = (process.env.CLAUDE_EXTRA_ARGS || '').split(' ').filter(Boolean);
    const args = ['-p', '--output-format', 'json', ...extra];

    const child = spawnClaude(args, useShell);

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(reject, new Error(`Claude CLI timed out after ${CLI_TIMEOUT_MS / 1000}s`));
    }, CLI_TIMEOUT_MS);

    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));

    child.on('error', (err) => {
      if (err.code === 'ENOENT' && !useShell) {
        // Probably a .cmd/.ps1 shim rather than a real executable — retry
        // through the shell, which knows how to launch those.
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        runClaudeCli(prompt, true).then(resolve, reject);
        return;
      }

      finish(
        reject,
        err.code === 'ENOENT'
          ? new Error('Claude CLI not found on PATH. Install it, then run `claude` once to sign in.')
          : err,
      );
    });

    child.on('close', (code) => {
      const { text, error } = readEnvelope(stdout.trim());

      if (error) {
        finish(reject, new Error(error));
      } else if (code !== 0 && !text) {
        finish(reject, new Error(`Claude CLI exited ${code}: ${stderr.trim().slice(0, 300) || 'no output'}`));
      } else {
        finish(resolve, text || '');
      }
    });

    // The child can die before reading stdin (auth failure); a broken pipe here
    // is not the real error, so let the close handler report the useful one.
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

async function runAnthropicApi(prompt) {
  // Lazy — the SDK is optional and unused by the default CLI driver.
  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  const message = await client.messages.create({
    model: process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001',
    max_tokens: 2000,
    messages: [{ role: 'user', content: prompt }],
  });

  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

/**
 * Categorize through OpenRouter's free models. The reply is checked as it
 * arrives: a model that answers with prose, or with JSON that names none of
 * the links asked about, counts as having failed and the next model is tried.
 */
async function runOpenRouter(prompt, ids, config) {
  const { key, models } = config.openrouter || {};

  const { text } = await chatWithFallback({
    key,
    models,
    prompt,
    accept: (reply) => parseCategorization(reply, ids).size > 0,
    onAttempt: config.onAttempt,
  });

  return text;
}

/**
 * Categorize a batch of links.
 *
 * @param {Array<{id, url, title, description}>} items
 * @param {{driver?: string, openrouter?: {key, models}, onAttempt?: Function}} [config]
 *   resolved settings; without it the driver comes from CATEGORIZE_DRIVER
 * @returns {Promise<Map<string, {category, zodiac, summary}>>} keyed by id;
 *   ids the model failed to return are simply absent.
 */
async function categorize(items, config = {}) {
  if (items.length === 0) return new Map();

  const driver = config.driver || process.env.CATEGORIZE_DRIVER || 'cli';
  const prompt = buildPrompt(items);
  const ids = items.map((i) => i.id);

  let raw;
  if (driver === 'openrouter') raw = await runOpenRouter(prompt, ids, config);
  else if (driver === 'api') raw = await runAnthropicApi(prompt);
  else raw = await runClaudeCli(prompt);

  return parseCategorization(raw, ids);
}

module.exports = { categorize, buildPrompt };
