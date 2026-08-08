// The categorization boundary.
//
// Two drivers behind one function. `cli` shells out to the Claude Code CLI on
// your machine (no API key, no billing, nothing deployed) and is the default.
// `api` calls the Anthropic API and can run inside a Vercel route — set
// CATEGORIZE_DRIVER=api and ANTHROPIC_API_KEY to switch, no other changes.

const { spawn } = require('child_process');
const { CATEGORIES, ZODIAC, SANSKRIT_SIGNS, NAKSHATRA_SIGNS } = require('./categories');
const { parseCategorization } = require('./parse-ai');

const CLI_TIMEOUT_MS = 180_000;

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
function buildPrompt(items) {
  const lines = items.map((item) => {
    const parts = [`id: ${item.id}`, `url: ${item.url}`];
    if (item.title) parts.push(`title: ${item.title}`);
    if (item.description) parts.push(`description: ${item.description}`);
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
If the title and description are missing, infer what you can from the URL and
keep the summary short and factual. Never invent specifics you cannot see.

Return a JSON array with one object per link, echoing the id exactly:
[{"id":"<id>","category":"<category>","zodiac":[],"summary":"<one sentence>"}]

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
 * Categorize a batch of links.
 *
 * @param {Array<{id, url, title, description}>} items
 * @returns {Promise<Map<string, {category, zodiac, summary}>>} keyed by id;
 *   ids the model failed to return are simply absent.
 */
async function categorize(items) {
  if (items.length === 0) return new Map();

  const driver = process.env.CATEGORIZE_DRIVER || 'cli';
  const prompt = buildPrompt(items);
  const raw = driver === 'api' ? await runAnthropicApi(prompt) : await runClaudeCli(prompt);

  return parseCategorization(raw, items.map((i) => i.id));
}

module.exports = { categorize, buildPrompt };
