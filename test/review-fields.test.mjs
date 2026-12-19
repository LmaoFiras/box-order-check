import test from 'node:test';
import assert from 'node:assert/strict';
import { plyOption, plyOptions } from '../src/reviewFields.mjs';

test('ply choices run from 1 through 11 and normalize existing values', () => {
  assert.deepEqual(plyOptions, Array.from({length:11}, (_, i) => String(i + 1)));
  for (const value of ['5', '5 ply', '5-ply', 5]) assert.equal(plyOption(value), '5');
  for (const value of ['', '0', '12', '5.5', 'unknown']) assert.equal(plyOption(value), '');
});
