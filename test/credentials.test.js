'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { parseCredentials, readAccessToken, readTokenFromFile } = require('../src/credentials');

let tmpDir;
let originalToken;

describe('credentials', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clauder-creds-test-'));
    originalToken = process.env.CLAUDE_CODE_OAUTH_TOKEN;
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  });

  afterEach(() => {
    if (originalToken === undefined) {
      delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    } else {
      process.env.CLAUDE_CODE_OAUTH_TOKEN = originalToken;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('parseCredentials', () => {
    it('extracts claudeAiOauth.accessToken', () => {
      const raw = JSON.stringify({
        claudeAiOauth: {
          accessToken: 'sk-ant-oat01-example',
          refreshToken: 'sk-ant-ort01-example',
          expiresAt: 1785600000000,
          scopes: ['user:inference'],
        },
      });
      assert.equal(parseCredentials(raw), 'sk-ant-oat01-example');
    });

    it('returns null for malformed JSON', () => {
      assert.equal(parseCredentials('{ nope'), null);
    });

    it('returns null when the token is missing or empty', () => {
      assert.equal(parseCredentials(JSON.stringify({ claudeAiOauth: {} })), null);
      assert.equal(parseCredentials(JSON.stringify({ claudeAiOauth: { accessToken: '' } })), null);
      assert.equal(parseCredentials(JSON.stringify({})), null);
    });
  });

  describe('readTokenFromFile', () => {
    it('returns null when the file does not exist', () => {
      assert.equal(readTokenFromFile(path.join(tmpDir, 'missing.json')), null);
    });

    it('reads the token from a credentials file', () => {
      const filePath = path.join(tmpDir, '.credentials.json');
      fs.writeFileSync(filePath, JSON.stringify({ claudeAiOauth: { accessToken: 'from-file' } }));
      assert.equal(readTokenFromFile(filePath), 'from-file');
    });
  });

  // The keychain reader is always injected here: a real lookup would pop a
  // macOS authorization dialog in the middle of the test run.
  describe('readAccessToken', () => {
    const never = () => assert.fail('should not be consulted');

    it('prefers CLAUDE_CODE_OAUTH_TOKEN over every other source', () => {
      process.env.CLAUDE_CODE_OAUTH_TOKEN = 'from-env';
      assert.equal(readAccessToken({ fromFile: never, fromKeychain: never }), 'from-env');
    });

    it('ignores an empty CLAUDE_CODE_OAUTH_TOKEN and reads the file next', () => {
      process.env.CLAUDE_CODE_OAUTH_TOKEN = '';
      const token = readAccessToken({ fromFile: () => 'from-file', fromKeychain: never });
      assert.equal(token, 'from-file');
    });

    it('falls back to the keychain when there is no file', () => {
      const token = readAccessToken({ fromFile: () => null, fromKeychain: () => 'from-keychain' });
      assert.equal(token, 'from-keychain');
    });

    it('returns null when no source has a token', () => {
      assert.equal(readAccessToken({ fromFile: () => null, fromKeychain: () => null }), null);
    });
  });
});
