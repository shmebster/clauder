'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_MODEL,
  DEFAULT_PROMPT,
  isRateLimited,
  looksLikeExpiredToken,
  parseArgs,
} = require('../src/clauder');

describe('parseArgs', () => {
  const env = {};

  it('defaults to a "hi" ping on the default model', () => {
    const options = parseArgs([], env);
    assert.equal(options.prompt, DEFAULT_PROMPT);
    assert.equal(options.model, DEFAULT_MODEL);
    assert.equal(options.check, false);
    assert.equal(options.force, false);
    assert.equal(options.error, null);
  });

  it('joins bare arguments into the prompt', () => {
    assert.equal(parseArgs(['say', 'hello', 'there'], env).prompt, 'say hello there');
  });

  it('keeps a quoted single-argument prompt intact', () => {
    assert.equal(parseArgs(['скажи привет'], env).prompt, 'скажи привет');
  });

  it('recognizes --check and --status', () => {
    assert.equal(parseArgs(['--check'], env).check, true);
    assert.equal(parseArgs(['--status'], env).check, true);
  });

  it('recognizes --force and --help', () => {
    assert.equal(parseArgs(['--force'], env).force, true);
    assert.equal(parseArgs(['--help'], env).help, true);
    assert.equal(parseArgs(['-h'], env).help, true);
  });

  it('reads --model and does not treat its value as prompt text', () => {
    const options = parseArgs(['--model', 'sonnet', 'ping'], env);
    assert.equal(options.model, 'sonnet');
    assert.equal(options.prompt, 'ping');
  });

  it('errors when --model has no value', () => {
    assert.match(parseArgs(['--model'], env).error, /--model requires a value/);
    assert.match(parseArgs(['--model', '--check'], env).error, /--model requires a value/);
  });

  it('takes the default model from CLAUDER_MODEL', () => {
    assert.equal(parseArgs([], { CLAUDER_MODEL: 'fable' }).model, 'fable');
  });

  it('lets --model override CLAUDER_MODEL', () => {
    assert.equal(parseArgs(['--model', 'opus'], { CLAUDER_MODEL: 'fable' }).model, 'opus');
  });
});

describe('looksLikeExpiredToken', () => {
  it('is true for a bare 401', () => {
    assert.equal(looksLikeExpiredToken('usage request failed with HTTP 401'), true);
  });

  it('is true for a 401 with body detail', () => {
    assert.equal(
      looksLikeExpiredToken('usage request failed with HTTP 401: {"error":"invalid_token"}'),
      true,
    );
  });

  it('is false for a 429 — retrying would just hit the same rate limit again', () => {
    assert.equal(
      looksLikeExpiredToken('usage request failed with HTTP 429: retry after 634s'),
      false,
    );
  });

  it('is false for a network error and for no credentials at all', () => {
    assert.equal(looksLikeExpiredToken('fetch failed (ENOTFOUND)'), false);
    assert.equal(looksLikeExpiredToken('no OAuth credentials found'), false);
    assert.equal(looksLikeExpiredToken(null), false);
  });
});

describe('isRateLimited', () => {
  it('is true for a 429', () => {
    assert.equal(isRateLimited('usage request failed with HTTP 429: retry after 634s'), true);
  });

  it('is true for the persisted rate-limit-skip message', () => {
    assert.equal(
      isRateLimited('rate-limited until 2026-08-02T19:45:02.000Z — skipping the live check'),
      true,
    );
  });

  it('is false for a 401 or a network error', () => {
    assert.equal(isRateLimited('usage request failed with HTTP 401'), false);
    assert.equal(isRateLimited('fetch failed (ENOTFOUND)'), false);
    assert.equal(isRateLimited(null), false);
  });
});
