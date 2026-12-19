import test from 'node:test';
import assert from 'node:assert/strict';
import {tutorialSteps} from '../src/tutorial.mjs';

test('desktop and phone tutorials list only relevant actions', () => {
  const titles = (role,mobile) => tutorialSteps(role,mobile).map(([title]) => title);
  for (const role of ['admin','moderator','sales']) {
    const desktop = titles(role,false);
    assert.equal(desktop[0],'Welcome to Pure Pack Boxes');
    assert.ok(desktop.includes('Track work'));
    assert.equal(desktop.includes('Approve a job'),role !== 'sales');
    assert.equal(desktop.includes('Add a purchase order'),role !== 'moderator');
    assert.equal(desktop.includes('Set up employee accounts'),role === 'admin');
    assert.deepEqual(titles(role,true),['Welcome to Pure Pack Boxes','See team progress','Open My work','Look up an order']);
  }
});
