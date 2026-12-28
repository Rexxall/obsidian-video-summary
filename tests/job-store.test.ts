import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { JobStore, transcriptRetryInput } from '../src/core/JobStore';
import { liteDecision } from '../src/core/LiteRunner';
import { routeJob } from '../src/core/NoBackendPaths';
import type { VideoInput } from '../src/types';

void test('retry preserves the preview gate and returns a successful rerun for review', async () => {
  const jobs = new JobStore();
  let attempts = 0;
  let writerCalls = 0;

  jobs.setRunner(async (job) => {
    attempts += 1;
    if (attempts === 1) throw new Error('temporary backend failure');

    // JobService writes only when this gate is false. Model that boundary here
    // so a retry regression cannot silently turn preview mode into auto-write.
    if (!job.awaitingWrite) writerCalls += 1;
    return { summary: 'review this before writing' };
  });

  const job = jobs.enqueue({
    title: 'Preview retry',
    input: { transcript: 'persisted transcript' },
    mode: 'summary',
    language: 'zh',
    useCache: true,
    awaitingWrite: true,
  });

  const failed = await jobs.waitFor(job.id);
  assert.equal(failed?.state, 'error');
  assert.equal(failed?.awaitingWrite, true);

  jobs.retry(job.id);
  const retried = await jobs.waitFor(job.id);

  assert.equal(attempts, 2);
  assert.equal(retried?.state, 'review');
  assert.equal(retried?.awaitingWrite, true);
  assert.equal(writerCalls, 0);
});

void test('a job waiting for a summary model stays queued and runs on the light tier once one is ready', async () => {
  const jobs = new JobStore();
  const ran: Array<{ id: string; lite: boolean | undefined }> = [];
  jobs.setRunner(async (job) => {
    ran.push({ id: job.id, lite: job.lite });
    return { summary: 'done' };
  });

  const job = jobs.enqueue({
    title: 'Pasted transcript',
    input: { transcript: 'hello' },
    mode: 'summary',
    language: 'en',
    useCache: true,
    waitsForModel: true,
  });
  await Promise.resolve();
  assert.equal(jobs.get(job.id)?.state, 'queued');
  assert.equal(ran.length, 0);
  assert.equal(jobs.waitingForModel().length, 1);

  // Still no model: nothing changes.
  assert.equal(
    jobs.releaseModelWaits(() => false),
    0,
  );
  assert.equal(jobs.get(job.id)?.state, 'queued');

  assert.equal(
    jobs.releaseModelWaits(() => true),
    1,
  );
  const done = await jobs.waitFor(job.id);
  assert.equal(done?.state, 'success');
  assert.deepEqual(ran, [{ id: job.id, lite: true }]);
  assert.equal(done?.waitsForModel, false);
  assert.equal(jobs.waitingForModel().length, 0);
});

void test('a job waiting for a model goes to the backend once one is set up', async () => {
  const jobs = new JobStore();
  const ran: Array<boolean | undefined> = [];
  jobs.setRunner(async (job) => {
    ran.push(job.lite);
    return { summary: 'done' };
  });
  const job = jobs.enqueue({
    title: 'Pasted transcript',
    input: { transcript: 'hello' },
    mode: 'summary',
    language: 'en',
    useCache: true,
    waitsForModel: true,
  });
  assert.equal(
    jobs.releaseModelWaits(() => false, true),
    1,
  );
  const done = await jobs.waitFor(job.id);
  assert.equal(done?.state, 'success');
  assert.deepEqual(ran, [false]);
});

void test('a cancelled job waiting for a model is not released later', () => {
  const jobs = new JobStore();
  jobs.setRunner(async () => ({ summary: 'x' }));
  const job = jobs.enqueue({
    title: 'Pasted transcript',
    input: { transcript: 'hello' },
    mode: 'summary',
    language: 'en',
    useCache: true,
    waitsForModel: true,
  });
  jobs.cancel(job.id);
  assert.equal(
    jobs.releaseModelWaits(() => true),
    0,
  );
  assert.equal(jobs.get(job.id)?.state, 'cancelled');
});

void test('the no-backend card is kept on the store until it is cleared', () => {
  const jobs = new JobStore();
  let emits = 0;
  jobs.subscribe(() => (emits += 1));
  assert.equal(jobs.turnedAway(), null);
  const away = {
    count: 1,
    local: false,
    capture: true,
    youtube: true,
    urls: ['https://youtu.be/x'],
    files: [],
  };
  jobs.setTurnedAway(away);
  assert.equal(jobs.turnedAway(), away);
  jobs.setTurnedAway(null);
  assert.equal(jobs.turnedAway(), null);
  assert.equal(emits, 2);
});

void test('a pasted transcript retries on the route given for it, else as before', async () => {
  const seen: Array<boolean | undefined> = [];
  const jobs = new JobStore();
  jobs.setRunner(async (job) => {
    seen.push(job.lite);
    if (!job.input.transcript) throw new Error('No subtitles found for this video');
    return { summary: 'done' };
  });
  const spec = {
    title: 'A video',
    input: { url: 'https://www.youtube.com/watch?v=abc' },
    mode: 'summary' as const,
    language: 'en' as const,
    useCache: true,
  };

  // No route (a backend is set up): the job keeps going where it went.
  const kept = jobs.enqueue(spec);
  await jobs.waitFor(kept.id);
  jobs.retryWithTranscript(kept.id, 'the words');
  assert.equal((await jobs.waitFor(kept.id))?.state, 'success');
  assert.deepEqual(seen, [false, false]);

  // The light tier takes the transcript.
  seen.length = 0;
  const lite = jobs.enqueue(spec);
  await jobs.waitFor(lite.id);
  jobs.retryWithTranscript(lite.id, 'the words', () => ({ lite: true }));
  assert.equal((await jobs.waitFor(lite.id))?.state, 'success');
  assert.deepEqual(seen, [false, true]);

  // Only a model is missing: the job waits for one instead of going to a backend.
  seen.length = 0;
  const waiting = jobs.enqueue(spec);
  await jobs.waitFor(waiting.id);
  jobs.retryWithTranscript(waiting.id, 'the words', () => ({ lite: false, waitsForModel: true }));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(jobs.get(waiting.id)?.state, 'queued');
  assert.deepEqual(
    jobs.waitingForModel().map((job) => job.id),
    [waiting.id],
  );
  assert.deepEqual(seen, [false]);
});

void test('a pasted transcript that still needs a backend nobody set up is turned away', () => {
  const link = { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' };
  const retried = transcriptRetryInput(link, '  the words  ');
  assert.deepEqual(retried, {
    url: undefined,
    localFile: undefined,
    localFiles: undefined,
    sourceUrl: link.url,
    transcript: 'the words',
  });
  const route = (input: VideoInput, mode: 'summary' | 'info-only') =>
    routeJob(liteDecision(true, true, input, mode), true);
  assert.equal(route(retried, 'summary'), 'lite');
  // Info-only always needs the backend; so does a stored reprocess that skips the source.
  assert.equal(route(retried, 'info-only'), 'away');
  assert.equal(route({ ...retried, skipSourceFetch: true }, 'summary'), 'away');
});
