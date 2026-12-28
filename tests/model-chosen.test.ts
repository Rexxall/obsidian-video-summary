import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { modelChosen } from '../src/core/ModelSettings';

void test('a CLI on this computer with no model is ready: the CLI picks its own', () => {
  // Review 2026-12-11 #4: Codex with “Use the CLI's default” kept every job waiting for a model.
  assert.equal(modelChosen({ provider: 'codex', model: '' }), true);
  assert.equal(modelChosen({ provider: 'claude-code', model: '' }), true);
  // A service reached over HTTP needs a model name.
  assert.equal(modelChosen({ provider: 'deepseek', model: '' }), false);
  assert.equal(modelChosen({ provider: 'deepseek', model: 'deepseek-chat' }), true);
});
