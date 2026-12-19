import test from 'node:test';
import assert from 'node:assert/strict';
import { statusTone } from '../src/statusTone.mjs';

test('order statuses have distinct colors and unknown statuses use a neutral tone', () => {
  const tones = ['Generated','Completed','Needs review','In production'].map(statusTone);
  assert.equal(new Set(tones).size, 4);
  assert.equal(statusTone('Unknown'), 'neutral');
});
