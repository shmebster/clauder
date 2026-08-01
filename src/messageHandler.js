'use strict';

/**
 * The message sent to Claude Code after a usage/rate limit is detected.
 * This prompts Claude Code to continue the current task once the limit clears.
 */
const DEFAULT_CONTINUATION_MESSAGE = 'continue';

/**
 * Waits for the given number of milliseconds.
 *
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sends a continuation message to the Claude Code process stdin after waiting
 * for the specified delay. Logs the action to stderr so the user is informed.
 *
 * @param {object} options
 * @param {import('stream').Writable} options.stdin  - The writable stdin of the child process.
 * @param {string}  options.limitType               - The kind of limit that was detected.
 * @param {number}  options.waitMs                  - Milliseconds to wait before sending.
 * @param {string}  [options.message]               - Custom continuation message (default: 'continue').
 * @returns {Promise<void>}
 */
async function sendContinuation({ stdin, limitType, waitMs, message = DEFAULT_CONTINUATION_MESSAGE }) {
  const seconds = Math.round(waitMs / 1000);
  process.stderr.write(
    `\n[clauder] ${limitType} limit detected. Waiting ${seconds}s then sending continuation message…\n`,
  );

  await sleep(waitMs);

  if (stdin.writable) {
    stdin.write(message + '\n');
    process.stderr.write(`[clauder] Sent continuation message: "${message}"\n`);
  } else {
    process.stderr.write('[clauder] stdin is no longer writable — cannot send continuation.\n');
  }
}

module.exports = { sendContinuation, DEFAULT_CONTINUATION_MESSAGE, sleep };
