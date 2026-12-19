import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewJobChecks, validateReviewedJob } from '../src/generateJob.mjs';

const good = () => ({po:{description:'Kraft mailer',size:'320 × 210 × 150 mm',quantity:'24 pcs',rate:'2',amount:'48'},
  job:{boxLength:'320',boxWidth:'210',boxHeight:'150',quantity:'24'}});
test('review checks identify exact fields across multiple product lines',()=>{
  const first = good();
  first.job.boxHeight = '';
  const second = good();
  second.job.quantity = '12';
  second.po.dimensionType = 'internal';
  const draft = {jobOrderDetails:{customerName:'Example', lpoNumber:'EX-1'},lineItems:[first,second]};
  const checks = reviewJobChecks(draft,{includeEditorChecks:true});
  for (const target of ['header-deliveryDate','source-confirm','line-1-job-boxHeight','line-2-job-quantity']) {
    assert.ok(checks.some(issue=>issue.target===target),target);
  }
  assert.ok(!checks.some(issue=>issue.code==='2-outside-confirm'));
  assert.deepEqual(validateReviewedJob(draft),reviewJobChecks(draft).map(x=>x.message));
  assert.ok(!validateReviewedJob(draft).some(s=>s.includes('separately entered')));
});
test('checks are recomputed from the draft and do not treat a corrected draft as approved',()=>{
  const a = good();
  a.po.dimensionType = 'internal';
  a.job.boxWidth = '250';
  a.outsideConfirmed = true;
  const draft = {status:'Needs review',sourceVerified:true,jobOrderDetails:{customerName:'Example',lpoNumber:'EX-1',deliveryDate:'2027-01-02'},lineItems:[a]};
  assert.deepEqual(reviewJobChecks(draft,{includeEditorChecks:true}),[]);
  assert.equal(draft.status,'Needs review');
  assert.ok(reviewJobChecks({...draft,totalValue:'50'}).some(issue=>issue.target==='po-subtotal'));
});
