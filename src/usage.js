'use strict';

/**
 * Retrieves the Claude.ai subscription usage snapshot — the same data the
 * `/usage` panel inside Claude Code shows.
 *
 * The live source is `GET /api/oauth/usage`, which is what Claude Code itself
 * calls. Reading it costs nothing: no tokens are consumed and, crucially, it
 * does not open a 5-hour session window.
 *
 * When that request cannot be made (no token, expired token, no network), we
 * fall back to the snapshot Claude Code caches in `~/.claude.json` under
 * `cachedUsageUtilization`. That copy is only as fresh as the last time a
 * Claude Code session refreshed it, so callers get a `source` and a
 * `fetchedAtMs` and can tell the user how old the numbers are.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { readAccessToken } = require('./credentials');

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const OAUTH_BETA = 'oauth-2025-04-20';
const REQUEST_TIMEOUT_MS = 5000;

/**
 * Path to the Claude Code config file that holds the cached usage snapshot.
 *
 * @returns {string}
 */
function configFilePath() {
  return path.join(os.homedir(), '.claude.json');
}

/**
 * Fetches the current usage snapshot from the Claude.ai API.
 *
 * @param {string} token - OAuth access token.
 * @returns {Promise<object>} The `utilization` payload.
 * @throws {Error} On a non-2xx response, a network failure, or a timeout.
 */
async function fetchUsage(token) {
  const response = await fetch(USAGE_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'anthropic-beta': OAUTH_BETA,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    // The body carries the actual reason — an expired token, a revoked one and
    // a wrong beta header all come back as a bare 401 otherwise. On a 429,
    // retry-after tells the caller exactly when it's safe to try again; it's
    // attached to the thrown error so getUsage can persist it and skip live
    // requests until then, instead of a cron job hammering an endpoint that
    // is already refusing it (which only seems to prolong the lockout).
    const detail = (await response.text().catch(() => '')).trim().slice(0, 200);
    const retryAfterHeader = response.headers.get('retry-after');
    const retryAfterMs = retryAfterHeader && /^\d+$/.test(retryAfterHeader)
      ? Number(retryAfterHeader) * 1000
      : null;
    const parts = [
      retryAfterHeader ? `retry after ${retryAfterHeader}s` : null,
      detail || null,
    ].filter(Boolean);
    const err = new Error(
      `usage request failed with HTTP ${response.status}${parts.length ? `: ${parts.join(', ')}` : ''}`,
    );
    if (retryAfterMs !== null) err.retryAfterMs = retryAfterMs;
    throw err;
  }

  const body = await response.json();
  if (!body || typeof body !== 'object') {
    throw new Error('usage request returned an unexpected body');
  }
  return body;
}

/**
 * Path to clauder's own small state file, used only to remember a rate-limit
 * cooldown across cron invocations. Kept separate from Claude Code's
 * `~/.claude.json` — clauder never writes to that file.
 *
 * @returns {string}
 */
function rateLimitStatePath() {
  return path.join(os.homedir(), '.clauder-ratelimit.json');
}

/**
 * Reads a previously recorded rate-limit cooldown, if any.
 *
 * @param {string} [filePath] - Overridable for tests.
 * @returns {number | null} Epoch ms before which live requests should be skipped.
 */
function readRateLimitState(filePath = rateLimitStatePath()) {
  try {
    const until = JSON.parse(fs.readFileSync(filePath, 'utf8'))?.retryAfterMs;
    return typeof until === 'number' ? until : null;
  } catch {
    return null;
  }
}

/**
 * Persists a rate-limit cooldown so the next invocation — likely a fresh cron
 * process with no memory of this one — knows to wait it out instead of
 * immediately re-triggering the same 429.
 *
 * @param {number} untilMs - Epoch ms before which live requests should be skipped.
 * @param {string} [filePath] - Overridable for tests.
 */
function writeRateLimitState(untilMs, filePath = rateLimitStatePath()) {
  try {
    fs.writeFileSync(filePath, JSON.stringify({ retryAfterMs: untilMs }));
  } catch {
    // Best effort — worst case the next run just hits the live endpoint again.
  }
}

/**
 * Reads the usage snapshot Claude Code cached in its config file.
 *
 * @param {string} [filePath] - Overridable for tests.
 * @returns {{ utilization: object, fetchedAtMs: number } | null}
 */
function readCachedUsage(filePath = configFilePath()) {
  try {
    const cached = JSON.parse(fs.readFileSync(filePath, 'utf8'))?.cachedUsageUtilization;
    if (!cached || typeof cached.utilization !== 'object' || cached.utilization === null) {
      return null;
    }
    return {
      utilization: cached.utilization,
      fetchedAtMs: typeof cached.fetchedAtMs === 'number' ? cached.fetchedAtMs : null,
    };
  } catch {
    return null;
  }
}

/**
 * Renders why a live request failed. `fetch` reports every network-level
 * problem as a bare "fetch failed" and hides DNS/connect/TLS detail in
 * `cause`, which is exactly the detail needed to tell a bad token apart from a
 * host that cannot reach the API at all.
 *
 * @param {Error} err
 * @returns {string}
 */
function describeFetchError(err) {
  const code = err?.cause?.code;
  return code ? `${err.message} (${code})` : err.message;
}

/**
 * Resolves the usage snapshot, preferring live data and falling back to the
 * local cache.
 *
 * When neither source yields anything, the result still carries `error` with
 * the reason the live request failed — returning a bare null would throw away
 * the only information that makes the failure diagnosable.
 *
 * A recorded rate-limit cooldown (from a previous 429) is checked before ever
 * touching the network: a cron job that ran into a 429 has no memory of it by
 * the next invocation, and re-hitting an endpoint that is already refusing
 * requests every 15 minutes only seems to prolong the lockout rather than
 * clear it.
 *
 * @param {object} [deps] - Injection seams for tests.
 * @param {() => string | null} [deps.getToken]
 * @param {(token: string) => Promise<object>} [deps.fetchLive]
 * @param {() => ({ utilization: object, fetchedAtMs: number } | null)} [deps.readCache]
 * @param {() => number | null} [deps.getRateLimitUntil]
 * @param {(untilMs: number) => void} [deps.setRateLimitUntil]
 * @param {number} [deps.now]
 * @returns {Promise<{ utilization: object | null, source: 'api' | 'cache' | 'none', fetchedAtMs: number | null, error: string | null }>}
 */
async function getUsage({
  getToken = readAccessToken,
  fetchLive = fetchUsage,
  readCache = readCachedUsage,
  getRateLimitUntil = readRateLimitState,
  setRateLimitUntil = writeRateLimitState,
  now = Date.now(),
} = {}) {
  let error = null;

  const rateLimitedUntil = getRateLimitUntil();
  if (rateLimitedUntil && now < rateLimitedUntil) {
    error = `rate-limited until ${new Date(rateLimitedUntil).toISOString()} — skipping the live check to avoid extending the lockout`;
  } else {
    const token = getToken();
    if (token) {
      try {
        const utilization = await fetchLive(token);
        return { utilization, source: 'api', fetchedAtMs: Date.now(), error: null };
      } catch (err) {
        error = describeFetchError(err);
        if (typeof err.retryAfterMs === 'number') {
          setRateLimitUntil(Date.now() + err.retryAfterMs);
        }
      }
    } else {
      error = 'no OAuth credentials found';
    }
  }

  const cached = readCache();
  if (cached) {
    return { ...cached, source: 'cache', error };
  }

  return { utilization: null, source: 'none', fetchedAtMs: null, error };
}

module.exports = {
  OAUTH_BETA,
  REQUEST_TIMEOUT_MS,
  USAGE_URL,
  configFilePath,
  describeFetchError,
  fetchUsage,
  getUsage,
  rateLimitStatePath,
  readCachedUsage,
  readRateLimitState,
  writeRateLimitState,
};
