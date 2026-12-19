import test from 'node:test';
import assert from 'node:assert/strict';
import { generateJob, splitJobCards, validateReviewedJob, enforceDimensionRule, rebuildImportedCard, dimensionConflict, hasOrderDimensionConflict } from '../src/generateJob.mjs';
import { printSheetHtml } from '../src/printLayout.mjs';

const po = { customer: 'Example', poNumber: 'PO-1', deliveryDate: 'Today', lineItems: [
  { itemCode: 'A', description: 'Carton OD', size: '100 x 80 x 60 mm', board: '3 ply', quantity: '2' }
] };
const card = () => splitJobCards(generateJob({ id: 'J1', result: { text: '', extractedPo: po, lineItems: po.lineItems }, suggestions: po }))[0];
test('width greater than length blocks approval, including old orders', () => {
  const order = card();
  order.sourceVerified = true;
  Object.assign(order.lineItems[0].job, { boxLength: '80', boxWidth: '100' });
  assert.ok(validateReviewedJob(order).some(issue => issue.includes('width exceeds length')));
  assert.equal(enforceDimensionRule({ ...order, status: 'Approved' }).status, 'Needs review');
  Object.assign(order.lineItems[0].job, { boxLength: '80', boxWidth: '80' });
  assert.ok(!validateReviewedJob(order).some(issue => issue.includes('width exceeds length')));
});
test('live dimension checks distinguish PO and production and clear when corrected', () => {
  const order = card();
  const line = order.lineItems[0];
  line.job.boxLength = '70';
  assert.deepEqual(dimensionConflict(line), { production: true, po: false });
  assert.equal(hasOrderDimensionConflict(order), true);
  line.job.boxLength = '100';
  assert.equal(hasOrderDimensionConflict(order), false);
  line.po.size = '70 x 80 x 60 mm';
  assert.deepEqual(dimensionConflict(line), { production: false, po: true });
  line.po.size = '80 x 80 x 60 mm';
  assert.equal(hasOrderDimensionConflict(order), false);
});
test('old imported specifications are removed from the active draft', () => {
  const order = card();
  Object.assign(order.lineItems[0], { productionReference: { jobId: 'Old' }, referenceConflict: 'Different artwork' });
  Object.assign(order.lineItems[0].job, { boxLength: '105', joint: 'Pin', sheetWidth: '900' });
  const updated = rebuildImportedCard(order);
  assert.equal(updated.lineItems[0].job.boxLength, '100');
  assert.equal(updated.lineItems[0].job.joint, '');
  assert.equal(updated.lineItems[0].job.sheetWidth, '');
  assert.equal(updated.status, 'Needs review');
  assert.equal(rebuildImportedCard(updated), updated);
});
test('print uses a fixed grid and escapes values', () => {
  const order = card();
  order.lineItems[0].job.description = '<unsafe>';
  const html = printSheetHtml(order);
  assert.ok(html.includes('viewBox="0 0 1600 1430"'));
  assert.ok(html.includes('&lt;unsafe&gt;'));
  assert.ok(html.includes('SCORING SIZE'));
  assert.ok(html.includes('Paper Comb'));
});

test('print keeps the sheet options and writing lines separate from text', () => {
  const order = card();
  Object.assign(order.lineItems[0].job, { joint:'Both', paperColor:'Both', printing:'Printed Cartons', score1:'230' });
  const html = printSheetHtml(order);
  assert.match(html, /PURE PACK BOXES IND LLC/);
  assert.match(html, /Sharjah, UAE/);
  assert.equal((html.match(/>✓<\/text>/g) || []).length, 4);
  assert.match(html, /y1="1165" x2="665" y2="1165"/);
  assert.doesNotMatch(html, /Starting Time|Ending Time|Current Price/i);
});
