/**
 * Drives the real JobService.submit with a fake plugin, vault and job store, so a test can see
 * which placeholder notes get a `video_question:` property. Bundled by tests/question-submit.test.mjs
 * with 'obsidian' pointed at tests/harness/obsidian-stub.ts.
 */
import type { App } from 'obsidian';
import { JobService, type SubmitOptions } from '../../src/core/JobService';
import type { JobStore } from '../../src/core/JobStore';
import type { JobDraft } from '../../src/core/InputParser';
import type { ProcessingMode } from '../../src/types';
import type VideoSummaryPlugin from '../../src/main';

export interface Scenario {
  drafts: JobDraft[];
  mode: ProcessingMode;
  /** A backend is configured (otherwise links are turned away). */
  backend: boolean;
}

export interface Outcome {
  queued: number;
  /** Placeholder notes by path, as written. */
  notes: Record<string, string>;
  /** What the job store was asked to queue. */
  enqueued: { lite?: boolean; question?: string }[];
  unasked: number | undefined;
}

export async function runSubmit(scenario: Scenario): Promise<Outcome> {
  const notes: Record<string, string> = {};
  const enqueued: Outcome['enqueued'] = [];
  let away: unknown = null;
  const app = {
    vault: {
      configDir: '.obsidian',
      adapter: { exists: async (path: string) => path in notes },
      getAbstractFileByPath: () => ({}),
      createFolder: async () => undefined,
      create: async (path: string, data: string) => {
        notes[path] = data;
        return { path, basename: path, stat: { ctime: 1 } };
      },
    },
    workspace: { getActiveFile: () => null },
  } as unknown as App;
  const store = {
    setRunner: () => undefined,
    setConcurrency: () => undefined,
    subscribe: () => () => undefined,
    turnedAway: () => away,
    setTurnedAway: (value: unknown) => {
      away = value;
    },
    waitingForModel: () => [],
    isHeld: () => false,
    setHeld: () => undefined,
    enqueue: (job: { lite?: boolean; input: { question?: string } }) => {
      enqueued.push({ lite: job.lite, question: job.input.question });
      return job;
    },
  } as unknown as JobStore;
  const plugin = {
    app,
    manifest: { id: 'video-summary', dir: '.obsidian/plugins/video-summary' },
    settings: {
      liteTierEnabled: true,
      ai: { model: 'lab-local' },
      batchConcurrency: 2,
      outputFolder: 'out',
      webhookProfiles: [],
    },
    register: () => undefined,
    onLiteReadyChange: () => () => {},
    liteReady: () => true,
    hasBackend: () => scenario.backend,
    createNoteProcessor: () => ({}),
    backend: { readyOrHold: async () => undefined },
    jobs: { setHeld: () => undefined },
  } as unknown as VideoSummaryPlugin;
  const service = new JobService(plugin, store);
  const options: SubmitOptions = {
    mode: scenario.mode,
    language: 'en',
    useCache: false,
    previewBeforeWrite: false,
    processingDepth: 'quick',
    contentType: 'auto',
    autoRoute: false,
    attentionAssessment: false,
    generateLearning: false,
  };
  const queued = await service.submit(scenario.drafts, options);
  const reader = service as unknown as { unaskedQuestions?: () => number };
  return { queued, notes, enqueued, unasked: reader.unaskedQuestions?.() };
}
