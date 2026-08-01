'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  detectClaude,
  findClaudeBinary,
  getClaudeVersion,
  isExecutableFile,
} = require('../src/claudeDetector');

let tmpDir;
let originalPath;
let originalClaudeBin;

function writeFakeBinary(dir, name, contents) {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, contents, { mode: 0o755 });
  return filePath;
}

describe('claudeDetector', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clauder-test-'));
    originalPath = process.env.PATH;
    originalClaudeBin = process.env.CLAUDE_BIN;
    // Isolate PATH so real system installations of `claude` don't leak into tests.
    process.env.PATH = tmpDir;
    delete process.env.CLAUDE_BIN;
  });

  afterEach(() => {
    process.env.PATH = originalPath;
    if (originalClaudeBin === undefined) {
      delete process.env.CLAUDE_BIN;
    } else {
      process.env.CLAUDE_BIN = originalClaudeBin;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('isExecutableFile', () => {
    it('returns false for a path that does not exist', () => {
      assert.equal(isExecutableFile(path.join(tmpDir, 'nope')), false);
    });

    it('returns false for a directory', () => {
      assert.equal(isExecutableFile(tmpDir), false);
    });

    it('returns true for an executable file (posix)', { skip: process.platform === 'win32' }, () => {
      const filePath = writeFakeBinary(tmpDir, 'exec-me', '#!/bin/sh\necho hi\n');
      assert.equal(isExecutableFile(filePath), true);
    });

    it('returns false for a non-executable file (posix)', { skip: process.platform === 'win32' }, () => {
      const filePath = path.join(tmpDir, 'not-exec');
      fs.writeFileSync(filePath, 'not executable', { mode: 0o644 });
      assert.equal(isExecutableFile(filePath), false);
    });
  });

  describe('findClaudeBinary', () => {
    it('returns null when claude is not present in any searched directory', () => {
      // `dirs` is pinned to the temp dir: PATH isolation alone is not enough,
      // because the well-known install locations are searched too.
      assert.equal(findClaudeBinary({ dirs: [tmpDir] }), null);
    });

    it('finds claude on PATH when present and executable', { skip: process.platform === 'win32' }, () => {
      const filePath = writeFakeBinary(tmpDir, 'claude', '#!/bin/sh\necho "1.2.3"\n');
      assert.equal(findClaudeBinary(), filePath);
    });

    it('honors CLAUDE_BIN when it points to an existing executable path', { skip: process.platform === 'win32' }, () => {
      const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clauder-test-other-'));
      try {
        const filePath = writeFakeBinary(otherDir, 'my-claude', '#!/bin/sh\necho "9.9.9"\n');
        process.env.CLAUDE_BIN = filePath;
        assert.equal(findClaudeBinary(), filePath);
      } finally {
        fs.rmSync(otherDir, { recursive: true, force: true });
      }
    });

    it('returns null when CLAUDE_BIN is a path that does not exist', () => {
      process.env.CLAUDE_BIN = path.join(tmpDir, 'does-not-exist-binary');
      assert.equal(findClaudeBinary(), null);
    });
  });

  describe('getClaudeVersion', () => {
    it('returns null for a nonexistent binary', () => {
      assert.equal(getClaudeVersion(path.join(tmpDir, 'nope')), null);
    });

    it('returns the trimmed stdout of `<binary> --version`', { skip: process.platform === 'win32' }, () => {
      const filePath = writeFakeBinary(tmpDir, 'claude', '#!/bin/sh\necho "1.0.0 (test)"\n');
      assert.equal(getClaudeVersion(filePath), '1.0.0 (test)');
    });
  });

  describe('detectClaude', () => {
    it('reports found=false when claude cannot be located', () => {
      const result = detectClaude({ dirs: [tmpDir] });
      assert.deepEqual(result, { found: false, path: null, version: null });
    });

    it('reports found=true with path and version when claude is located', { skip: process.platform === 'win32' }, () => {
      const filePath = writeFakeBinary(tmpDir, 'claude', '#!/bin/sh\necho "2.0.0"\n');
      const result = detectClaude();
      assert.equal(result.found, true);
      assert.equal(result.path, filePath);
      assert.equal(result.version, '2.0.0');
    });
  });
});
