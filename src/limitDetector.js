'use strict';

/**
 * Patterns found in Claude Code output that indicate a usage or rate limit has been reached.
 * Each entry has:
 *   - pattern: RegExp to match against a line of output
 *   - type:    'usage' | 'rate' | 'overload' — category of the limit
 *   - waitMs:  default milliseconds to wait before sending the continuation message
 */
const LIMIT_PATTERNS = [
  {
    pattern: /claude ai usage limit reached/i,
    type: 'usage',
    waitMs: 5000,
  },
  {
    pattern: /usage limit reached/i,
    type: 'usage',
    waitMs: 5000,
  },
  {
    pattern: /rate limit(?:ed| exceeded| reached)?/i,
    type: 'rate',
    waitMs: 60_000,
  },
  {
    pattern: /too many requests/i,
    type: 'rate',
    waitMs: 60_000,
  },
  {
    pattern: /overloaded/i,
    type: 'overload',
    waitMs: 30_000,
  },
  {
    pattern: /context(?:\s+window)?\s+(?:limit|full|exceeded)/i,
    type: 'context',
    waitMs: 2000,
  },
];

/**
 * Checks a single line of text against all known limit patterns.
 *
 * @param {string} line - A single line of output from the Claude Code process.
 * @returns {{ matched: true, type: string, waitMs: number } | { matched: false }}
 */
function detectLimit(line) {
  for (const { pattern, type, waitMs } of LIMIT_PATTERNS) {
    if (pattern.test(line)) {
      return { matched: true, type, waitMs };
    }
  }
  return { matched: false };
}

module.exports = { detectLimit, LIMIT_PATTERNS };
