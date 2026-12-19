import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizePrintDescription } from '../src/printDescription.mjs';
import { printSheetHtml } from '../src/printLayout.mjs';

const long = '600/340/330MM 810 GSM Egg tray 1X 30 EGG PULP TRAY LID DARK BROWN PRINTING PET -EGG PULP TRAY LID 1X 30 ( 400 PCS/CTN ) ITEM CODE;TDPTRELS40APET B CODE 5054912411664';

test('summarizes long descriptions without repeating codes or losing the source', () => {
  const summary = summarizePrintDescription(long);
  assert.ok(summary.length <= 110);
  assert.match(summary, /600 × 340 × 330 mm/);
  assert.match(summary, /810 GSM/);
  assert.doesNotMatch(summary, /TDPTRELS40APET|5054912411664/);
  assert.equal((summary.match(/EGG PULP TRAY LID/gi) || []).length, 1);
  assert.equal(summarizePrintDescription('Small box'), 'Small box');
  const order = { lineItems: [{ po: { description: long, itemCode:'ABC' }, job: { description: long } }] };
  const html = printSheetHtml(order);
  assert.ok(html.includes('Item Code :- ABC'));
  assert.ok(!html.includes('5054912411664'));
  assert.equal(order.lineItems[0].po.description, long);
});

test('print uses a user-edited summary and escapes it', () => {
  const html = printSheetHtml({ lineItems: [{ printDescription:'Tray <blue>', po:{}, job:{ description:long } }] });
  assert.ok(html.includes('Tray &lt;blue&gt;'));
  assert.ok(!html.includes('810 GSM'));
});

test('very long unbroken and repeated descriptions have bounded output', () => {
  assert.ok(summarizePrintDescription('A'.repeat(100000)).length <= 110);
  assert.ok(summarizePrintDescription('Carton printed '.repeat(10000)).length <= 110);
});
