'use strict';

/**
 * Utilities for automatically locating the installed `claude` CLI binary and
 * reading basic information about it (path + version) so clauder can show a
 * helpful startup banner instead of silently trying to spawn a binary that
 * may not exist.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

/**
 * Well-known locations where the `claude` CLI is commonly installed, checked
 * in addition to the directories listed in PATH.
 *
 * @returns {string[]}
 */
function candidateDirectories() {
  const home = os.homedir();
  return [
    path.join(home, '.claude', 'local'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    '/usr/local/bin',
    '/opt/homebrew/bin',
    '/usr/bin',
  ];
}

/**
 * Candidate binary names to look for, depending on platform.
 *
 * @returns {string[]}
 */
function binaryNames() {
  return process.platform === 'win32' ? ['claude.cmd', 'claude.exe', 'claude'] : ['claude'];
}

/**
 * Checks whether the given path points to an existing, executable file.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
function isExecutableFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform === 'win32') return true;
    // eslint-disable-next-line no-bitwise
    return (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

/**
 * Attempts to locate the `claude` executable on disk.
 *
 * Resolution order:
 *   1. `CLAUDE_BIN` environment variable, if it points to an existing file.
 *   2. Directories listed in the `PATH` environment variable.
 *   3. A set of well-known install locations (Anthropic installer, Homebrew,
 *      npm global, etc.).
 *
 * @param {object} [options]
 * @param {string[]} [options.dirs] - Directories to search, overriding both
 *   PATH and the well-known locations. Tests use this to stay off the real
 *   filesystem's claude installs.
 * @returns {string | null} Absolute path to the claude binary, or null if not found.
 */
function findClaudeBinary({ dirs } = {}) {
  const envBin = process.env.CLAUDE_BIN;
  const looksLikePath = envBin && (envBin.includes('/') || envBin.includes(path.sep));

  if (looksLikePath) {
    return isExecutableFile(envBin) ? envBin : null;
  }

  const names = envBin ? [envBin, ...binaryNames()] : binaryNames();
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const searchDirs = dirs ?? [...pathDirs, ...candidateDirectories()];

  for (const dir of searchDirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isExecutableFile(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * Runs `<binaryPath> --version` to retrieve the installed claude CLI version.
 *
 * @param {string} binaryPath
 * @returns {string | null} The version string, or null if it could not be determined.
 */
function getClaudeVersion(binaryPath) {
  try {
    const output = execFileSync(binaryPath, ['--version'], {
      timeout: 5000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const version = output.trim();
    return version.length > 0 ? version : null;
  } catch {
    return null;
  }
}

/**
 * Detects the installed claude CLI and gathers basic info about it.
 *
 * @param {object} [options] - Forwarded to {@link findClaudeBinary}.
 * @returns {{ found: boolean, path: string | null, version: string | null }}
 */
function detectClaude(options) {
  const binaryPath = findClaudeBinary(options);
  if (!binaryPath) {
    return { found: false, path: null, version: null };
  }
  return { found: true, path: binaryPath, version: getClaudeVersion(binaryPath) };
}

module.exports = {
  detectClaude,
  findClaudeBinary,
  getClaudeVersion,
  isExecutableFile,
};
