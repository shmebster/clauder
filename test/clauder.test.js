'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_MODEL, DEFAULT_PROMPT, parseArgs } = require('../src/clauder');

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
