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
    throw new Error(`usage request failed with HTTP ${response.status}`);
  }

  const body = await response.json();
  if (!body || typeof body !== 'object') {
    throw new Error('usage request returned an unexpected body');
  }
  return body;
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
 * Resolves the usage snapshot, preferring live data and falling back to the
 * local cache.
 *
 * @param {object} [deps] - Injection seams for tests.
 * @param {() => string | null} [deps.getToken]
 * @param {(token: string) => Promise<object>} [deps.fetchLive]
 * @param {() => ({ utilization: object, fetchedAtMs: number } | null)} [deps.readCache]
 * @returns {Promise<{ utilization: object, source: 'api' | 'cache', fetchedAtMs: number | null, error: string | null } | null>}
 */
async function getUsage({
  getToken = readAccessToken,
  fetchLive = fetchUsage,
  readCache = readCachedUsage,
} = {}) {
  let error = null;

  const token = getToken();
  if (token) {
    try {
      const utilization = await fetchLive(token);
      return { utilization, source: 'api', fetchedAtMs: Date.now(), error: null };
    } catch (err) {
      error = err.message;
    }
  } else {
    error = 'no OAuth credentials found';
  }

  const cached = readCache();
  if (cached) {
    return { ...cached, source: 'cache', error };
  }

  return null;
}

module.exports = {
  OAUTH_BETA,
  REQUEST_TIMEOUT_MS,
  USAGE_URL,
  configFilePath,
  fetchUsage,
  getUsage,
  readCachedUsage,
};
