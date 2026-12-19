import test from 'node:test';
import assert from 'node:assert/strict';
import { generateJob, validateReviewedJob } from '../src/generateJob.mjs';

const complete = {
  text: 'PO Number: PO-123\nPO Date: 17 Dec 2026\nDelivery Date: 24 Dec 2026\nPrinting: 2 colours\nJoint: Glue\nPaper combination: 150/120/150\nSheet size: 486 x 1276 mm\nScoring size: 127 x 233 x 127 mm',
  confidence: null,
  lineItems: [{ description: 'Carton OD 240 x 180 x 55 mm', size: '240 x 180 x 55 mm', board: 'E flute 3 ply', quantity: '100 pcs', rate: '2', amount: '200' }]
};
const make = (result = complete) => generateJob({ result, suggestions: { customer: 'Acme', totalValue: '200' }, id: 'JOB-1', now: new Date('2026-12-18T12:00:00Z') });

test('generates a card from the PO without a job order upload', () => {
  const job = make();
  assert.equal(job.status, 'Generated');
  assert.equal(job.jobOrderDetails.lpoNumber, 'PO-123');
  assert.equal(job.jobOrderDetails.deliveryDate, '24 Dec 2026');
  assert.equal(job.lineItems[0].job.boxHeight, '55');
  assert.equal(job.lineItems[0].job.printing, '2 colours');
  assert.equal(job.lineItems[0].job.ply, '3');
  assert.deepEqual(job.issues, []);
});
test('holds uncertain OCR without asking for unspecified outside dimensions', () => {
  const job = make({ ...complete, confidence: 72, lineItems: [{ ...complete.lineItems[0], description: 'Carton' }] });
  assert.equal(job.status, 'Needs review');
  assert.ok(job.issues.some(issue => issue.includes('OCR')));
  assert.ok(!job.issues.some(issue => issue.includes('outside dimensions')));
});
test('never treats a sheet size as a box size', () => {
  const job = make({ ...complete, lineItems: [{ ...complete.lineItems[0], description: 'Sheet size 1200 x 900 mm', size: '1200 x 900 mm' }] });
  assert.equal(job.lineItems[0].job.boxLength, '');
  assert.equal(job.status, 'Needs review');
});
test('holds missing lines and arithmetic discrepancies', () => {
  assert.equal(make({ ...complete, lineItems: [] }).status, 'Needs review');
  const job = make({ ...complete, lineItems: [{ ...complete.lineItems[0], amount: '250' }] });
  assert.ok(job.issues.some(issue => issue.includes('quantity × rate')));
});
test('checks each product independently and does not apply global specs to multiple lines', () => {
  const job = make({ ...complete, lineItems: [complete.lineItems[0], { ...complete.lineItems[0], quantity: '50 pcs', amount: '100' }] });
  assert.equal(job.lineItems.length, 2);
  assert.equal(job.lineItems[1].job.quantity, '50 pcs');
  assert.equal(job.lineItems[1].job.printing, '');
  assert.equal(job.status, 'Needs review');
});
test('review requires source confirmation and matching dimensions and quantities', () => {
  const job = make();
  assert.ok(validateReviewedJob(job).some(issue => issue.includes('original PO')));
  job.sourceVerified = true;
  assert.deepEqual(validateReviewedJob(job), []);
  job.lineItems[0].job.boxHeight = '60';
  job.lineItems[0].job.quantity = '90';
  assert.ok(validateReviewedJob(job).some(issue => issue.includes('dimensions differ')));
  assert.ok(validateReviewedJob(job).some(issue => issue.includes('quantity differs')));
});
