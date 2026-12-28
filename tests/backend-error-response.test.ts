import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { VideoSummaryAPI } from '../src/api/VideoSummaryAPI';
import { useFetchTransport } from './fetch-transport';

// The backend answers a link it cannot take with 400/422 and one JSON object (see
// tests/link-gate.test.mjs for how the workflow builds it). This checks the plugin turns each
// of those answers into a message a person can act on, not a crash or a bare status; the
// wording per reason code is covered in tests/backend-refusals.test.ts.
useFetchTransport();

class MemoryAdapter {
  private readonly files = new Map<string, string>();
  async exists(path: string): Promise<boolean> {
    return this.files.has(path);
  }
  async mkdir(): Promise<void> {}
  async read(path: string): Promise<string> {
    const value = this.files.get(path);
    if (value === undefined) throw new Error(`ENOENT: ${path}`);
    return value;
  }
  async write(path: string, value: string): Promise<void> {
    this.files.set(path, value);
  }
  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }
}

async function messageFor(status: number, body: string, url: string): Promise<string> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(body, { status, headers: { 'content-type': 'application/json' } });
  try {
    const api = new VideoSummaryAPI(
      'https://example.invalid/webhook',
      { configDir: '.obsidian', adapter: new MemoryAdapter() } as never,
      '.obsidian/plugins/video-summary/data',
      undefined,
    );
    await api.processVideoSimple({ url }, 'summary', 'en', false);
  } catch (error) {
    return (error as Error).message;
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.fail('the request should have failed');
}

void test('an unsupported link shows the backend reason and the host', async () => {
  const message = await messageFor(
    422,
    '{"ok":false,"code":"unsupported_link","error":"Video URL hostname is not allowed: www.example.com","host":"www.example.com"}',
    'https://www.example.com/watch?v=1',
  );
  assert.doesNotMatch(message, /HTTP 422/);
  assert.match(message, /www\.example\.com/);
});

void test('a single-post check on X keeps its friendly message', async () => {
  const message = await messageFor(
    422,
    '{"ok":false,"code":"unsupported_link","error":"X URL must point to one post (/status/<id>)","host":"x.com","platform":"x"}',
    'https://x.com/someone',
  );
  assert.match(message, /\/status\//);
  assert.doesNotMatch(message, /^HTTP/);
});

void test('needs_cookies for Douyin still turns into the sign-in hint', async () => {
  const message = await messageFor(
    422,
    '{"ok":false,"code":"needs_cookies","error":"ERROR: [Douyin] 7311234567890123456: Fresh cookies (not necessarily logged in) are needed","platform":"douyin"}',
    'https://www.douyin.com/video/7311234567890123456',
  );
  assert.match(message, /douyin\.com/i);
  assert.match(message, /Sync|同步/);
});

void test('missing input and a blank link show the backend reason', async () => {
  const missing = await messageFor(
    400,
    '{"ok":false,"code":"missing_input","error":"Send metadata.link, metadata.provided_transcript, metadata.local_file or metadata.output"}',
    'https://www.youtube.com/watch?v=abc123',
  );
  assert.doesNotMatch(missing, /HTTP 400/);
  assert.ok(missing.trim().length > 0);
  const blank = await messageFor(
    400,
    '{"ok":false,"code":"invalid_link","error":"metadata.link must be a non-empty string when it is sent"}',
    'https://www.youtube.com/watch?v=abc123',
  );
  assert.doesNotMatch(blank, /HTTP 400/);
  assert.match(blank, /https:\/\//);
});
