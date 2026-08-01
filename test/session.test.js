'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  describeSession,
  describeWeekly,
  formatClockTime,
  formatDuration,
  formatTimestamp,
  hasSubscriptionLimits,
  readLimit,
} = require('../src/session');

const NOW = Date.parse('2026-08-01T16:00:00Z');
const IN_THE_FUTURE = new Date(NOW + 2.5 * 3600 * 1000).toISOString();
const IN_THE_PAST = new Date(NOW - 30 * 60 * 1000).toISOString();

describe('session', () => {
  describe('readLimit', () => {
    it('returns nulls for a missing limit', () => {
      assert.deepEqual(readLimit(null), { percent: null, resetsAtMs: null });
      assert.deepEqual(readLimit(undefined), { percent: null, resetsAtMs: null });
    });

    it('parses utilization and the reset timestamp', () => {
      const limit = readLimit({ utilization: 91, resets_at: '2026-08-01T11:09:59.164230+00:00' });
      assert.equal(limit.percent, 91);
      assert.equal(limit.resetsAtMs, Date.parse('2026-08-01T11:09:59.164230+00:00'));
    });

    it('tolerates an unparseable reset timestamp', () => {
      assert.deepEqual(readLimit({ utilization: 5, resets_at: 'not a date' }), {
        percent: 5,
        resetsAtMs: null,
      });
    });
  });

  describe('describeSession', () => {
    it('reports no window when five_hour is null', () => {
      const state = describeSession({ five_hour: null, seven_day: { utilization: 62 } }, NOW);
      assert.equal(state.active, false);
      assert.equal(state.percent, null);
      assert.equal(state.resetsAtMs, null);
    });

    it('reports no window when five_hour is absent entirely', () => {
      assert.equal(describeSession({}, NOW).active, false);
    });

    it('reports an active window when resets_at is in the future', () => {
      const state = describeSession(
        { five_hour: { utilization: 91, resets_at: IN_THE_FUTURE } },
        NOW,
      );
      assert.equal(state.active, true);
      assert.equal(state.percent, 91);
      assert.equal(state.resetsAtMs, Date.parse(IN_THE_FUTURE));
    });

    it('reports no window when resets_at has already passed', () => {
      const state = describeSession({ five_hour: { utilization: 91, resets_at: IN_THE_PAST } }, NOW);
      assert.equal(state.active, false);
      // The stale numbers are still surfaced so callers can report them.
      assert.equal(state.percent, 91);
    });

    it('handles a null payload', () => {
      assert.equal(describeSession(null, NOW).active, false);
    });
  });

  describe('describeWeekly', () => {
    it('reads the seven_day limit', () => {
      const weekly = describeWeekly({ seven_day: { utilization: 62, resets_at: IN_THE_FUTURE } });
      assert.equal(weekly.percent, 62);
      assert.equal(weekly.resetsAtMs, Date.parse(IN_THE_FUTURE));
    });

    it('returns nulls when seven_day is missing', () => {
      assert.deepEqual(describeWeekly({ five_hour: null }), { percent: null, resetsAtMs: null });
    });
  });

  describe('hasSubscriptionLimits', () => {
    it('is true when the payload carries subscription limit fields', () => {
      assert.equal(hasSubscriptionLimits({ five_hour: null, seven_day: null }), true);
    });

    it('is false for an API-key account with no limit fields', () => {
      assert.equal(hasSubscriptionLimits({ spend: { percent: 0 } }), false);
      assert.equal(hasSubscriptionLimits(null), false);
    });
  });

  describe('formatDuration', () => {
    it('formats hours and minutes', () => {
      assert.equal(formatDuration(2 * 3600 * 1000 + 41 * 60 * 1000), '2h 41m');
    });

    it('formats minutes only when under an hour', () => {
      assert.equal(formatDuration(41 * 60 * 1000), '41m');
    });

    it('formats seconds only when under a minute', () => {
      assert.equal(formatDuration(18_000), '18s');
    });

    it('clamps negative durations to zero', () => {
      assert.equal(formatDuration(-5000), '0s');
    });
  });

  // These build their input from local date components, so the expectations
  // hold in any timezone.
  describe('formatClockTime', () => {
    it('formats a zero-padded 24-hour time', () => {
      assert.equal(formatClockTime(new Date(2026, 7, 1, 20, 40, 3).getTime()), '20:40');
      assert.equal(formatClockTime(new Date(2026, 7, 1, 9, 5, 0).getTime()), '09:05');
      assert.equal(formatClockTime(new Date(2026, 7, 1, 0, 0, 0).getTime()), '00:00');
    });
  });

  describe('formatTimestamp', () => {
    it('formats a sortable local date and time', () => {
      assert.equal(formatTimestamp(new Date(2026, 7, 1, 20, 40, 3).getTime()), '2026-08-01 20:40:03');
      assert.equal(formatTimestamp(new Date(2026, 11, 9, 9, 5, 7).getTime()), '2026-12-09 09:05:07');
    });

    it('defaults to now', () => {
      assert.match(formatTimestamp(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    });
  });
});
