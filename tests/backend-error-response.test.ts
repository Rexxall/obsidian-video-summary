import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { VideoSummaryAPI } from '../api/VideoSummaryAPI';
import { useFetchTransport } from './fetch-transport';

// The backend answers a link it cannot take with 400/422 and one JSON object (see
// tests/link-gate.test.mjs for how the workflow builds it). The plugin as it ships today, and
// so every older one, reads any non-2xx answer through formatHttpError; this checks the
// message it shows is the backend's reason, not a crash or a bare status.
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
  assert.match(message, /HTTP 422/);
  assert.match(message, /unsupported_link/);
  assert.match(message, /Video URL hostname is not allowed: www\.example\.com/);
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
  assert.match(missing, /HTTP 400/);
  assert.match(missing, /missing_input/);
  const blank = await messageFor(
    400,
    '{"ok":false,"code":"invalid_link","error":"metadata.link must be a non-empty string when it is sent"}',
    'https://www.youtube.com/watch?v=abc123',
  );
  assert.match(blank, /invalid_link/);
});
