#!/usr/bin/env node
'use strict';

/**
 * clauder — A wrapper for the Claude Code CLI that automatically handles
 * usage and rate limits by sending a continuation message when a limit is
 * detected in the output.
 *
 * Usage:
 *   clauder [claude options and arguments]
 *
 * All arguments are forwarded directly to the `claude` binary.
 *
 * Environment variables:
 *   CLAUDE_BIN              Path to the claude binary (default: auto-detected,
 *                           falling back to 'claude').
 *   CLAUDER_CONTINUATION    The message to send after a limit is detected
 *                           (default: 'continue').
 *   CLAUDER_EXTRA_WAIT_MS   Additional milliseconds to wait on top of the
 *                           per-limit default (default: 0).
 */

const { spawn } = require('child_process');
const readline = require('readline');
const { detectLimit } = require('./limitDetector');
const { sendContinuation } = require('./messageHandler');
const { detectClaude } = require('./claudeDetector');

const CONTINUATION_MSG = process.env.CLAUDER_CONTINUATION || 'continue';
const EXTRA_WAIT_MS = parseInt(process.env.CLAUDER_EXTRA_WAIT_MS || '0', 10);

// Automatically locate the installed claude CLI so we can show usage info
// and spawn the correct binary. Falls back to the raw CLAUDE_BIN/'claude'
// command if detection fails, so PATH resolution by the OS still gets a
// chance to work.
const claudeInfo = detectClaude();
const CLAUDE_BIN = claudeInfo.found ? claudeInfo.path : process.env.CLAUDE_BIN || 'claude';

/**
 * Prints a short startup banner with the detected claude binary/version and
 * the current clauder configuration, so the user has visibility into what
 * will run before the session starts.
 */
function printStartupBanner() {
  const lines = ['[clauder] Claude Code usage-limit wrapper'];

  if (claudeInfo.found) {
    lines.push(`[clauder] Detected claude binary: ${claudeInfo.path}`);
    lines.push(`[clauder] Claude version: ${claudeInfo.version || 'unknown'}`);
  } else {
    lines.push('[clauder] Could not automatically detect an installed "claude" CLI.');
    lines.push('[clauder] Set CLAUDE_BIN to its full path, or install claude and add it to PATH.');
  }

  lines.push(`[clauder] Continuation message: "${CONTINUATION_MSG}"`);
  lines.push(`[clauder] Extra wait: ${EXTRA_WAIT_MS}ms`);

  process.stderr.write(lines.join('\n') + '\n');
}

printStartupBanner();

// Forward all CLI args to claude.
const args = process.argv.slice(2);

const child = spawn(CLAUDE_BIN, args, {
  // Inherit stdin so the user can still type interactively.
  // stdout and stderr are piped so we can inspect them for limit messages.
  stdio: ['pipe', 'pipe', 'pipe'],
  env: process.env,
});

// Track whether we are already waiting to send a continuation so we don't
// schedule multiple overlapping continuations for the same limit event.
let continuationPending = false;

/**
 * Processes a single line of output, forwards it to the appropriate process
 * stream, and schedules a continuation if a limit is detected.
 *
 * @param {string} line
 * @param {NodeJS.WriteStream} dest - process.stdout or process.stderr
 */
function handleLine(line, dest) {
  dest.write(line + '\n');

  if (continuationPending) return;

  const result = detectLimit(line);
  if (result.matched) {
    continuationPending = true;
    const totalWait = result.waitMs + EXTRA_WAIT_MS;

    sendContinuation({
      stdin: child.stdin,
      limitType: result.type,
      waitMs: totalWait,
      message: CONTINUATION_MSG,
    }).then(() => {
      continuationPending = false;
    });
  }
}

// Pipe user's stdin to the child process.
process.stdin.pipe(child.stdin);

// Read child stdout line-by-line so we can inspect each line.
const stdoutRl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
stdoutRl.on('line', (line) => handleLine(line, process.stdout));

// Read child stderr line-by-line as well (some limit messages arrive on stderr).
const stderrRl = readline.createInterface({ input: child.stderr, crlfDelay: Infinity });
stderrRl.on('line', (line) => handleLine(line, process.stderr));

// Forward the child's exit code.
child.on('close', (code) => {
  process.exitCode = code ?? 0;
});

child.on('error', (err) => {
  process.stderr.write(`[clauder] Failed to start claude: ${err.message}\n`);
  process.exitCode = 1;
});
