import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChangeSignal } from '../src/core/ChangeSignal';

void test('the light-tier signal repaints only when readiness changes', () => {
  const signal = new ChangeSignal();
  let paints = 0;
  const off = signal.subscribe(() => (paints += 1));
  signal.update(false);
  assert.equal(paints, 1);
  // Saving other settings leaves it as it was: no repaint.
  signal.update(false);
  signal.update(false);
  assert.equal(paints, 1);
  // A model chosen, then taken away.
  signal.update(true);
  signal.update(true);
  signal.update(false);
  assert.equal(paints, 3);
  off();
  signal.update(true);
  assert.equal(paints, 3);
});
