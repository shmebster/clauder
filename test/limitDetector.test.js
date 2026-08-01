'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { detectLimit, LIMIT_PATTERNS } = require('../src/limitDetector');

describe('detectLimit', () => {
  it('returns matched=false for normal output', () => {
    const result = detectLimit('Running unit tests…');
    assert.equal(result.matched, false);
  });

  it('detects "Claude AI usage limit reached" (case-insensitive)', () => {
    const result = detectLimit('Claude AI usage limit reached');
    assert.equal(result.matched, true);
    assert.equal(result.type, 'usage');
    assert.ok(result.waitMs > 0);
  });

  it('detects "usage limit reached" phrase', () => {
    const result = detectLimit('Error: usage limit reached for this account');
    assert.equal(result.matched, true);
    assert.equal(result.type, 'usage');
  });

  it('detects rate limit messages', () => {
    const cases = [
      'rate limit exceeded',
      'Rate limited',
      'rate limit reached',
      'Too many requests',
    ];
    for (const line of cases) {
      const result = detectLimit(line);
      assert.equal(result.matched, true, `Expected match for: "${line}"`);
      assert.equal(result.type, 'rate');
    }
  });

  it('detects overloaded messages', () => {
    const result = detectLimit('The server is overloaded, please try again later.');
    assert.equal(result.matched, true);
    assert.equal(result.type, 'overload');
  });

  it('detects context window / context limit messages', () => {
    const cases = [
      'context window limit exceeded',
      'context limit reached',
      'context full',
    ];
    for (const line of cases) {
      const result = detectLimit(line);
      assert.equal(result.matched, true, `Expected match for: "${line}"`);
      assert.equal(result.type, 'context');
    }
  });

  it('LIMIT_PATTERNS is a non-empty array', () => {
    assert.ok(Array.isArray(LIMIT_PATTERNS));
    assert.ok(LIMIT_PATTERNS.length > 0);
  });

  it('each pattern entry has required fields', () => {
    for (const entry of LIMIT_PATTERNS) {
      assert.ok(entry.pattern instanceof RegExp, 'pattern must be a RegExp');
      assert.ok(typeof entry.type === 'string', 'type must be a string');
      assert.ok(typeof entry.waitMs === 'number', 'waitMs must be a number');
      assert.ok(entry.waitMs > 0, 'waitMs must be positive');
    }
  });
});
