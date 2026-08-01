'use strict';

/**
 * Pure interpretation of a usage snapshot — no I/O, so it is fully testable.
 *
 * The important rule this module encodes: Claude.ai only reports a `five_hour`
 * limit while a 5-hour session window is actually open. The `/usage` panel
 * renders its "Current session" row conditionally on that field, and the
 * statusline schema documents it as "Optional: 5-hour session limit (may be
 * absent)". So an absent `five_hour` — or one whose `resets_at` has already
 * passed — means no window is running and the next message will start one.
 */

/**
 * Normalizes one limit entry from the usage payload.
 *
 * @param {object | null | undefined} limit
 * @returns {{ percent: number | null, resetsAtMs: number | null }}
 */
function readLimit(limit) {
  if (!limit || typeof limit !== 'object') {
    return { percent: null, resetsAtMs: null };
  }

  const percent = typeof limit.utilization === 'number' ? limit.utilization : null;
  const parsed = limit.resets_at ? Date.parse(limit.resets_at) : NaN;

  return { percent, resetsAtMs: Number.isNaN(parsed) ? null : parsed };
}

/**
 * Describes the state of the 5-hour session window.
 *
 * @param {object} utilization - The `utilization` payload from the usage API.
 * @param {number} [now] - Current time in epoch ms.
 * @returns {{ active: boolean, percent: number | null, resetsAtMs: number | null }}
 */
function describeSession(utilization, now = Date.now()) {
  const { percent, resetsAtMs } = readLimit(utilization?.five_hour);
  return { active: resetsAtMs !== null && resetsAtMs > now, percent, resetsAtMs };
}

/**
 * Describes the 7-day (weekly) limit, used to warn when a warm-up ping would
 * be rejected anyway.
 *
 * @param {object} utilization
 * @returns {{ percent: number | null, resetsAtMs: number | null }}
 */
function describeWeekly(utilization) {
  return readLimit(utilization?.seven_day);
}

/**
 * Whether the account has subscription limits at all. API-key users get no
 * `five_hour`/`seven_day` data, so there is nothing for clauder to gate on.
 *
 * @param {object} utilization
 * @returns {boolean}
 */
function hasSubscriptionLimits(utilization) {
  if (!utilization || typeof utilization !== 'object') return false;
  return 'five_hour' in utilization || 'seven_day' in utilization;
}

/**
 * Formats a duration as a compact `2h 41m` / `41m` / `18s` string.
 *
 * @param {number} ms
 * @returns {string}
 */
function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${totalSeconds}s`;
}

/**
 * @param {number} value
 * @returns {string}
 */
function pad(value) {
  return String(value).padStart(2, '0');
}

/**
 * Formats an epoch timestamp as a local wall-clock time (`20:40`).
 *
 * A fixed 24-hour format rather than a locale-dependent one, so it lines up
 * with the timestamps clauder prefixes its log lines with.
 *
 * @param {number} epochMs
 * @returns {string}
 */
function formatClockTime(epochMs) {
  const date = new Date(epochMs);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Formats an epoch timestamp as a sortable local `2026-08-01 20:40:03`, used
 * to prefix log lines so scheduled runs are readable in a log file.
 *
 * @param {number} [epochMs]
 * @returns {string}
 */
function formatTimestamp(epochMs = Date.now()) {
  const date = new Date(epochMs);
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${day} ${time}`;
}

module.exports = {
  describeSession,
  describeWeekly,
  formatClockTime,
  formatDuration,
  formatTimestamp,
  hasSubscriptionLimits,
  readLimit,
};
