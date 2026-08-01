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
 *   CLAUDE_BIN              Path to the claude binary (default: 'claude').
 *   CLAUDER_CONTINUATION    The message to send after a limit is detected
 *                           (default: 'continue').
 *   CLAUDER_EXTRA_WAIT_MS   Additional milliseconds to wait on top of the
 *                           per-limit default (default: 0).
 */

const { spawn } = require('child_process');
const readline = require('readline');
const { detectLimit } = require('./limitDetector');
const { sendContinuation } = require('./messageHandler');

const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const CONTINUATION_MSG = process.env.CLAUDER_CONTINUATION || 'continue';
const EXTRA_WAIT_MS = parseInt(process.env.CLAUDER_EXTRA_WAIT_MS || '0', 10);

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
