import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import type { App, TFile } from 'obsidian';
import { NoteFactory } from '../core/NoteFactory';

function fakeApp(files: Record<string, string>, seeded: Record<string, unknown> = {}) {
  const fms: Record<string, Record<string, unknown>> = {};
  const fileOf = (path: string) =>
    ({
      path,
      basename: path.split('/').pop()!.replace(/\.md$/, ''),
      parent: { path: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '/' },
    }) as unknown as TFile;
  const app = {
    vault: {
      adapter: { exists: async (path: string) => path in files },
      read: async (file: TFile) => files[file.path],
      create: async (path: string, data: string) => {
        files[path] = data;
        return fileOf(path);
      },
    },
    fileManager: {
      processFrontMatter: async (file: TFile, fn: (fm: Record<string, unknown>) => void) => {
        const fm = (fms[file.path] = {
          video_summary_status: 'success',
          status: 'success',
          ...seeded,
        });
        fn(fm);
      },
    },
  } as unknown as App;
  return { app, fms, fileOf };
}

test('running a finished note again copies it beside the original', async () => {
  const files: Record<string, string> = {
    'Inbox/Talk.md': '---\nvideo_summary_status: success\n---\nold summary',
    'Inbox/Talk (1).md': 'someone else',
  };
  const { app, fms, fileOf } = fakeApp(files);
  const copy = await new NoteFactory(app).copyForRerun(fileOf('Inbox/Talk.md'));
  assert.equal(copy.path, 'Inbox/Talk (2).md');
  assert.equal(files['Inbox/Talk.md'], '---\nvideo_summary_status: success\n---\nold summary');
  assert.equal(files['Inbox/Talk (2).md'], files['Inbox/Talk.md']);
  assert.equal(files['Inbox/Talk (1).md'], 'someone else');
  assert.deepEqual(fms['Inbox/Talk (2).md'], {
    video_summary_status: 'pending',
    status: 'pending',
  });
});

test('a note at the vault root is copied at the root', async () => {
  const { app, fileOf } = fakeApp({ 'Talk.md': 'x' });
  const copy = await new NoteFactory(app).copyForRerun(fileOf('Talk.md'));
  assert.equal(copy.path, 'Talk (1).md');
});

test('the copy drops the original’s record id and course, so it gets its own record', async () => {
  const { app, fms, fileOf } = fakeApp(
    { 'Talk.md': 'x' },
    {
      video_artifact_id: 'vka-base',
      video_course_id: 'course-a',
      video_course_ids: ['course-a'],
      tags: ['t'],
    },
  );
  const copy = await new NoteFactory(app).copyForRerun(fileOf('Talk.md'));
  assert.deepEqual(fms[copy.path], {
    video_summary_status: 'pending',
    status: 'pending',
    tags: ['t'],
  });
});
