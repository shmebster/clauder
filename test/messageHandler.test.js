'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Writable } = require('stream');

const { sendContinuation, DEFAULT_CONTINUATION_MESSAGE, sleep } = require('../src/messageHandler');

describe('sleep', () => {
  it('resolves after roughly the given milliseconds', async () => {
    const start = Date.now();
    await sleep(50);
    const elapsed = Date.now() - start;
    assert.ok(elapsed >= 45, `Expected >=45ms, got ${elapsed}ms`);
  });
});

describe('DEFAULT_CONTINUATION_MESSAGE', () => {
  it('is a non-empty string', () => {
    assert.ok(typeof DEFAULT_CONTINUATION_MESSAGE === 'string');
    assert.ok(DEFAULT_CONTINUATION_MESSAGE.length > 0);
  });
});

describe('sendContinuation', () => {
  it('writes the continuation message followed by a newline', async () => {
    const written = [];

    // Minimal writable stub that records what was written.
    const fakeStdin = new Writable({
      write(chunk, _enc, cb) {
        written.push(chunk.toString());
        cb();
      },
    });
    // Mark it as writable.
    Object.defineProperty(fakeStdin, 'writable', { value: true, writable: true });

    await sendContinuation({
      stdin: fakeStdin,
      limitType: 'usage',
      waitMs: 10,
      message: 'continue',
    });

    assert.equal(written.length, 1);
    assert.equal(written[0], 'continue\n');
  });

  it('does nothing when stdin is not writable', async () => {
    const written = [];

    const fakeStdin = new Writable({
      write(chunk, _enc, cb) {
        written.push(chunk.toString());
        cb();
      },
    });
    Object.defineProperty(fakeStdin, 'writable', { value: false, writable: true });

    await sendContinuation({
      stdin: fakeStdin,
      limitType: 'rate',
      waitMs: 10,
    });

    assert.equal(written.length, 0);
  });

  it('uses DEFAULT_CONTINUATION_MESSAGE when no message is provided', async () => {
    const written = [];
    const fakeStdin = new Writable({
      write(chunk, _enc, cb) {
        written.push(chunk.toString());
        cb();
      },
    });
    Object.defineProperty(fakeStdin, 'writable', { value: true, writable: true });

    await sendContinuation({ stdin: fakeStdin, limitType: 'overload', waitMs: 10 });

    assert.equal(written[0], DEFAULT_CONTINUATION_MESSAGE + '\n');
  });
});
