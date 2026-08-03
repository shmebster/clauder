#!/usr/bin/env node
'use strict';

/**
 * clauder — starts your Claude.ai 5-hour session window on demand.
 *
 * Claude subscriptions meter usage in 5-hour windows that open with your first
 * message and then run on a fixed clock. clauder lets you decide when that
 * clock starts: it checks whether a window is currently open and, if not,
 * sends one short message (default: `hi` to Haiku) to open one. If a window is
 * already running it just reports the state and exits without spending
 * anything.
 *
 * Usage:
 *   clauder [options] [prompt...]
 *
 * Options:
 *   --check, --status   Report the window state and exit; never send anything.
 *   --model <alias>     Model to send the message to (default: haiku).
 *   --force             Send even when a window is already open.
 *   -h, --help          Show usage.
 *
 * Exit codes:
 *   0   Message sent (or --check found no open window).
 *   10  A 5-hour window is already open; nothing was sent.
 *   1   Error — `claude` not found, or usage state could not be determined.
 */

const { spawn } = require('child_process');
const { detectClaude } = require('./claudeDetector');
const { configFilePath, getUsage } = require('./usage');
const {
  describeSession,
  describeWeekly,
  formatClockTime,
  formatDuration,
  formatTimestamp,
  hasSubscriptionLimits,
} = require('./session');

const DEFAULT_PROMPT = 'hi';
const DEFAULT_MODEL = 'haiku';

const EXIT_OK = 0;
const EXIT_ERROR = 1;
const EXIT_WINDOW_ACTIVE = 10;

const HELP = `clauder — start your Claude.ai 5-hour session window on demand.

Usage:
  clauder [options] [prompt...]

Options:
  --check, --status   Report the 5-hour window state and exit; send nothing.
  --model <alias>     Model to send the message to (default: ${DEFAULT_MODEL}).
  --force             Send even when a window is already open.
  -h, --help          Show this help.

Anything that is not an option is joined into the prompt. With no prompt,
clauder sends "${DEFAULT_PROMPT}".

Environment:
  CLAUDE_BIN                Path to the claude binary (default: auto-detected).
  CLAUDER_MODEL             Default model, overridden by --model.
  CLAUDE_CODE_OAUTH_TOKEN   OAuth token to use instead of reading the keychain.

Exit codes:
  0   Message sent, or --check found no open window.
  10  A 5-hour window is already open; nothing was sent.
  1   Error.`;

/**
 * Parses clauder's own arguments. Everything that is not a recognized option
 * becomes part of the prompt.
 *
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ check: boolean, force: boolean, help: boolean, model: string, prompt: string, error: string | null }}
 */
function parseArgs(argv, env = process.env) {
  const result = {
    check: false,
    force: false,
    help: false,
    model: env.CLAUDER_MODEL || DEFAULT_MODEL,
    prompt: '',
    error: null,
  };
  const promptParts = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    switch (arg) {
      case '--check':
      case '--status':
        result.check = true;
        break;
      case '--force':
        result.force = true;
        break;
      case '-h':
      case '--help':
        result.help = true;
        break;
      case '--model': {
        const value = argv[i + 1];
        if (!value || value.startsWith('-')) {
          result.error = '--model requires a value';
          return result;
        }
        result.model = value;
        i += 1;
        break;
      }
      default:
        promptParts.push(arg);
    }
  }

  result.prompt = promptParts.join(' ').trim() || DEFAULT_PROMPT;
  return result;
}

/**
 * Writes a timestamped status line to stderr, keeping stdout clean for
 * claude's reply. The timestamp matters because clauder is typically run from
 * cron with its output appended to a log file.
 *
 * @param {string} message
 */
function log(message) {
  process.stderr.write(`[${formatTimestamp()}] [clauder] ${message}\n`);
}

/**
 * Renders how the usage numbers were obtained, so a stale answer is never
 * mistaken for a live one.
 *
 * @param {{ source: 'api' | 'cache', fetchedAtMs: number | null, error: string | null }} usage
 * @param {number} now
 * @returns {string}
 */
function describeSource(usage, now) {
  if (usage.source === 'api') return 'live from the usage API';

  const age =
    usage.fetchedAtMs === null ? 'unknown age' : `${formatDuration(now - usage.fetchedAtMs)} old`;
  return `from Claude Code's local cache, ${age}${usage.error ? ` (${usage.error})` : ''}`;
}

/**
 * Whether a live-usage failure looks like an expired access token, as
 * opposed to rate-limiting or a network outage — used only to pick the right
 * hint text, since none of these are things clauder can fix by itself.
 *
 * @param {string | null} error
 * @returns {boolean}
 */
function looksLikeExpiredToken(error) {
  return typeof error === 'string' && /HTTP 401/.test(error);
}

/**
 * Whether the failure is clauder's own recorded rate-limit cooldown (see
 * usage.js) rather than a fresh request — there is nothing to "fix" here
 * except waiting, so it gets its own hint instead of the generic one.
 *
 * @param {string | null} error
 * @returns {boolean}
 */
function isRateLimited(error) {
  return typeof error === 'string' && /rate-limited until|HTTP 429/.test(error);
}

/**
 * Sends the prompt through the claude CLI, which opens the 5-hour window.
 *
 * @param {string} binary
 * @param {string} prompt
 * @param {string} model
 * @returns {Promise<number>} The child's exit code.
 */
function sendPrompt(binary, prompt, model) {
  return new Promise((resolve) => {
    const child = spawn(binary, ['-p', prompt, '--model', model, '--no-session-persistence'], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: process.env,
    });

    child.on('error', (err) => {
      log(`failed to run claude: ${err.message}`);
      resolve(EXIT_ERROR);
    });
    child.on('close', (code) => resolve(code ?? EXIT_OK));
  });
}

/**
 * @param {string[]} argv
 * @returns {Promise<number>} Process exit code.
 */
async function main(argv) {
  const options = parseArgs(argv);

  if (options.error) {
    log(options.error);
    process.stderr.write(`${HELP}\n`);
    return EXIT_ERROR;
  }

  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return EXIT_OK;
  }

  const claude = detectClaude();
  if (!claude.found && !options.check) {
    log('could not find the "claude" CLI. Set CLAUDE_BIN or add it to PATH.');
    return EXIT_ERROR;
  }

  const usingTokenOverride = Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN);
  const usage = await getUsage();

  if (!usage.utilization) {
    log(`could not determine usage state: ${usage.error}`);
    log(`no local cache to fall back on either (${configFilePath()}).`);

    // An expired access token is the one failure a real claude invocation
    // fixes as a side effect (verified: claude auth status does NOT refresh
    // it, but a genuine API call does, via the stored refresh token). Since
    // we can't tell whether a window is open either way, send anyway — same
    // harmless-worst-case reasoning the README already applies when the
    // cache is stale. --check must never send, and there's nothing to send
    // with if claude wasn't found.
    if (looksLikeExpiredToken(usage.error) && !options.check && claude.found && !usingTokenOverride) {
      log('cannot tell whether a window is open — sending anyway, since only a real request refreshes the token.');
      const binary = claude.path;
      log(`sending "${options.prompt}" to ${options.model} via ${binary}`);
      return sendPrompt(binary, options.prompt, options.model);
    }

    if (isRateLimited(usage.error)) {
      log('Nothing to fix here — just wait it out; hammering the endpoint again only prolongs it.');
    } else if (usingTokenOverride) {
      log(
        'CLAUDE_CODE_OAUTH_TOKEN is set but was rejected — if it came from `claude setup-token`, ' +
          'it often lacks the `user:profile` scope this check needs and may never work here. ' +
          'Unset it to fall back to the file-based session, or mint one with full scopes.',
      );
    } else if (looksLikeExpiredToken(usage.error)) {
      log('Fix: run `claude` once (any real command) to refresh the stored token.');
    } else {
      log(
        'Fix: run `claude` once to refresh the stored token, or set ' +
          'CLAUDE_CODE_OAUTH_TOKEN=$(claude setup-token).',
      );
    }
    return EXIT_ERROR;
  }

  const now = Date.now();

  if (!hasSubscriptionLimits(usage.utilization)) {
    log('no Claude.ai subscription limits reported for this account — nothing to warm up.');
    return EXIT_ERROR;
  }

  log(`usage data ${describeSource(usage, now)}`);

  const session = describeSession(usage.utilization, now);

  if (session.active) {
    const used = session.percent === null ? 'unknown usage' : `${Math.round(session.percent)}% used`;
    log(
      `5-hour window is already running: ${used}, resets at ${formatClockTime(session.resetsAtMs)} ` +
        `(in ${formatDuration(session.resetsAtMs - now)}).`,
    );
  } else {
    log('no 5-hour window is running.');
  }

  if (options.check) return session.active ? EXIT_WINDOW_ACTIVE : EXIT_OK;

  if (session.active) {
    if (!options.force) return EXIT_WINDOW_ACTIVE;
    log('--force given — sending anyway.');
  }

  const weekly = describeWeekly(usage.utilization);
  if (weekly.percent !== null && weekly.percent >= 100) {
    log('warning: the weekly limit is exhausted, so this message will likely be rejected.');
  }

  const binary = claude.found ? claude.path : process.env.CLAUDE_BIN || 'claude';
  log(`sending "${options.prompt}" to ${options.model} via ${binary}`);

  return sendPrompt(binary, options.prompt, options.model);
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      log(`unexpected error: ${err.message}`);
      process.exitCode = EXIT_ERROR;
    },
  );
}

module.exports = {
  DEFAULT_MODEL,
  DEFAULT_PROMPT,
  EXIT_ERROR,
  EXIT_OK,
  EXIT_WINDOW_ACTIVE,
  isRateLimited,
  looksLikeExpiredToken,
  main,
  parseArgs,
};
