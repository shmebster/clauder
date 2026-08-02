'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  fetchUsage,
  getUsage,
  readCachedUsage,
  readRateLimitState,
  writeRateLimitState,
} = require('../src/usage');

const noRateLimit = () => null;

let tmpDir;

function writeConfig(contents) {
  const filePath = path.join(tmpDir, 'claude.json');
  fs.writeFileSync(filePath, typeof contents === 'string' ? contents : JSON.stringify(contents));
  return filePath;
}

const SAMPLE_UTILIZATION = {
  five_hour: { utilization: 91, resets_at: '2026-08-01T11:09:59.164230+00:00' },
  seven_day: { utilization: 62, resets_at: '2026-08-03T13:59:59.164260+00:00' },
};

describe('usage', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clauder-usage-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('readCachedUsage', () => {
    it('returns null when the config file does not exist', () => {
      assert.equal(readCachedUsage(path.join(tmpDir, 'missing.json')), null);
    });

    it('returns null for malformed JSON', () => {
      assert.equal(readCachedUsage(writeConfig('{ not json')), null);
    });

    it('returns null when cachedUsageUtilization is absent', () => {
      assert.equal(readCachedUsage(writeConfig({ numStartups: 3 })), null);
    });

    it('reads the cached utilization and its timestamp', () => {
      const filePath = writeConfig({
        cachedUsageUtilization: {
          fetchedAtMs: 1785571841101,
          accountUuid: 'dcf9ef7b-7606-42fd-bd4d-0151f2b63062',
          utilization: SAMPLE_UTILIZATION,
        },
      });

      assert.deepEqual(readCachedUsage(filePath), {
        utilization: SAMPLE_UTILIZATION,
        fetchedAtMs: 1785571841101,
      });
    });

    it('tolerates a missing fetchedAtMs', () => {
      const filePath = writeConfig({
        cachedUsageUtilization: { utilization: SAMPLE_UTILIZATION },
      });
      assert.equal(readCachedUsage(filePath).fetchedAtMs, null);
    });
  });

  describe('fetchUsage', () => {
    let originalFetch;

    beforeEach(() => {
      originalFetch = global.fetch;
    });

    afterEach(() => {
      global.fetch = originalFetch;
    });

    it('includes retry-after in the error on a 429', async () => {
      global.fetch = async () =>
        new Response('{"type":"error","error":{"message":"rate limited"}}', {
          status: 429,
          headers: { 'retry-after': '634' },
        });

      await assert.rejects(fetchUsage('token'), /retry after 634s.*rate limited/s);
    });

    it('attaches retryAfterMs to the error so getUsage can persist it', async () => {
      global.fetch = async () =>
        new Response('', { status: 429, headers: { 'retry-after': '634' } });

      try {
        await fetchUsage('token');
        assert.fail('expected fetchUsage to throw');
      } catch (err) {
        assert.equal(err.retryAfterMs, 634_000);
      }
    });

    it('reports a bare status when there is no retry-after or body', async () => {
      global.fetch = async () => new Response('', { status: 401 });

      await assert.rejects(fetchUsage('token'), /^Error: usage request failed with HTTP 401$/);
    });
  });

  describe('getUsage', () => {
    it('prefers live data when a token is available', async () => {
      const result = await getUsage({
        getToken: () => 'token',
        fetchLive: async () => SAMPLE_UTILIZATION,
        readCache: () => assert.fail('cache should not be consulted'),
        getRateLimitUntil: noRateLimit,
      });

      assert.equal(result.source, 'api');
      assert.equal(result.error, null);
      assert.deepEqual(result.utilization, SAMPLE_UTILIZATION);
    });

    it('falls back to the cache when the live request fails', async () => {
      const result = await getUsage({
        getToken: () => 'expired',
        fetchLive: async () => {
          throw new Error('usage request failed with HTTP 401');
        },
        readCache: () => ({ utilization: SAMPLE_UTILIZATION, fetchedAtMs: 1785571841101 }),
        getRateLimitUntil: noRateLimit,
      });

      assert.equal(result.source, 'cache');
      assert.equal(result.fetchedAtMs, 1785571841101);
      assert.match(result.error, /401/);
    });

    it('falls back to the cache when no token can be found', async () => {
      const result = await getUsage({
        getToken: () => null,
        fetchLive: async () => assert.fail('should not fetch without a token'),
        readCache: () => ({ utilization: SAMPLE_UTILIZATION, fetchedAtMs: 1 }),
        getRateLimitUntil: noRateLimit,
      });

      assert.equal(result.source, 'cache');
      assert.match(result.error, /no OAuth credentials/);
    });

    it('reports the reason when neither source yields data', async () => {
      const result = await getUsage({
        getToken: () => null,
        fetchLive: async () => assert.fail('should not fetch without a token'),
        readCache: () => null,
        getRateLimitUntil: noRateLimit,
      });

      assert.equal(result.utilization, null);
      assert.equal(result.source, 'none');
      assert.match(result.error, /no OAuth credentials/);
    });

    it('keeps the live failure reason when the cache is empty', async () => {
      const result = await getUsage({
        getToken: () => 'token',
        fetchLive: async () => {
          throw new Error('usage request failed with HTTP 401: {"error":"revoked"}');
        },
        readCache: () => null,
        getRateLimitUntil: noRateLimit,
      });

      assert.equal(result.utilization, null);
      assert.match(result.error, /401.*revoked/);
    });

    it('surfaces the network cause fetch hides behind "fetch failed"', async () => {
      const result = await getUsage({
        getToken: () => 'token',
        fetchLive: async () => {
          throw Object.assign(new TypeError('fetch failed'), {
            cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
          });
        },
        readCache: () => null,
        getRateLimitUntil: noRateLimit,
      });

      assert.match(result.error, /fetch failed \(ENOTFOUND\)/);
    });

    it('skips the live request while a recorded rate limit is still active', async () => {
      const result = await getUsage({
        fetchLive: async () => assert.fail('should not fetch while rate-limited'),
        getToken: () => assert.fail('should not even resolve a token'),
        readCache: () => null,
        getRateLimitUntil: () => 1_000_000,
        now: 500_000,
      });

      assert.equal(result.utilization, null);
      assert.match(result.error, /rate-limited until/);
    });

    it('hits the live endpoint again once the recorded rate limit has passed', async () => {
      const result = await getUsage({
        getToken: () => 'token',
        fetchLive: async () => SAMPLE_UTILIZATION,
        readCache: () => assert.fail('cache should not be consulted'),
        getRateLimitUntil: () => 1_000_000,
        now: 1_500_000,
      });

      assert.equal(result.source, 'api');
    });

    it('persists the retry-after window when the live request comes back 429', async () => {
      let persisted = null;
      const result = await getUsage({
        getToken: () => 'token',
        fetchLive: async () => {
          throw Object.assign(new Error('usage request failed with HTTP 429: retry after 634s'), {
            retryAfterMs: 634_000,
          });
        },
        readCache: () => null,
        getRateLimitUntil: noRateLimit,
        setRateLimitUntil: (untilMs) => {
          persisted = untilMs;
        },
      });

      assert.match(result.error, /429/);
      assert.ok(persisted !== null && persisted >= Date.now() + 634_000 - 1000);
    });
  });

  describe('rate-limit state file', () => {
    function statePath() {
      return path.join(tmpDir, 'ratelimit.json');
    }

    it('returns null when no state file exists', () => {
      assert.equal(readRateLimitState(statePath()), null);
    });

    it('returns null for malformed JSON', () => {
      fs.writeFileSync(statePath(), '{ not json');
      assert.equal(readRateLimitState(statePath()), null);
    });

    it('round-trips a written cooldown', () => {
      writeRateLimitState(1_785_700_000_000, statePath());
      assert.equal(readRateLimitState(statePath()), 1_785_700_000_000);
    });
  });
});
