'use strict';

/**
 * Read-only access to the OAuth credentials Claude Code stores for the
 * logged-in Claude.ai account.
 *
 * clauder only ever *reads* the access token — it never refreshes it and never
 * writes back to the keychain or the credentials file. Refreshing would race
 * with the Claude Code process that owns those credentials, so when a token is
 * expired we simply let the request fail and fall back to the local cache.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

/** Keychain service name used by Claude Code on macOS. */
const KEYCHAIN_SERVICE = 'Claude Code-credentials';

/**
 * Path to the credentials file Claude Code uses when no OS keychain is
 * available (Linux, and macOS installs with keychain access disabled).
 *
 * @returns {string}
 */
function credentialsFilePath() {
  return path.join(os.homedir(), '.claude', '.credentials.json');
}

/**
 * Extracts the access token from the JSON blob Claude Code stores, which has
 * the shape `{ "claudeAiOauth": { "accessToken": "...", ... } }`.
 *
 * @param {string} raw
 * @returns {string | null}
 */
function parseCredentials(raw) {
  try {
    const token = JSON.parse(raw)?.claudeAiOauth?.accessToken;
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

/**
 * Reads the credentials file, if it exists.
 *
 * @param {string} [filePath]
 * @returns {string | null}
 */
function readTokenFromFile(filePath = credentialsFilePath()) {
  try {
    return parseCredentials(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Reads the credentials from the macOS keychain.
 *
 * The first time this runs, macOS shows a "security wants to access your
 * keychain" prompt — the user has to allow it once. Set
 * CLAUDE_CODE_OAUTH_TOKEN to bypass the keychain entirely.
 *
 * @returns {string | null}
 */
function readTokenFromKeychain() {
  if (process.platform !== 'darwin') return null;

  try {
    const raw = execFileSync(
      'security',
      ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', os.userInfo().username, '-w'],
      { timeout: 10_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return parseCredentials(raw);
  } catch {
    return null;
  }
}

/**
 * Resolves the OAuth access token to use for the usage lookup.
 *
 * Resolution order:
 *   1. `CLAUDE_CODE_OAUTH_TOKEN` (same variable Claude Code itself honors).
 *   2. `~/.claude/.credentials.json`.
 *   3. The macOS keychain.
 *
 * @param {object} [deps] - Injection seams so tests never touch the keychain.
 * @param {NodeJS.ProcessEnv} [deps.env]
 * @param {() => string | null} [deps.fromFile]
 * @param {() => string | null} [deps.fromKeychain]
 * @returns {string | null}
 */
function readAccessToken({
  env = process.env,
  fromFile = readTokenFromFile,
  fromKeychain = readTokenFromKeychain,
} = {}) {
  const fromEnv = env.CLAUDE_CODE_OAUTH_TOKEN;
  if (fromEnv && fromEnv.length > 0) return fromEnv;

  return fromFile() ?? fromKeychain();
}

module.exports = {
  KEYCHAIN_SERVICE,
  credentialsFilePath,
  parseCredentials,
  readAccessToken,
  readTokenFromFile,
  readTokenFromKeychain,
};
