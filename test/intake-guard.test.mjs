import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hasReadableProducts,checkIntakeFile} from '../src/intakeGuard.mjs';
test('does not create a placeholder for an empty document or money-only footer',()=>{
  for(const lines of [null,[],[{}],[{description:'Subtotal: 1403',quantity:'1,403'}],[{quantity:'15'}],[{description:'Box',quantity:'0'}]]) assert.equal(hasReadableProducts(lines),false);
});
test('retains clearly identified partial products for manual review',()=>{
  for(const line of [{description:'White mailer',quantity:'1,200 units'},{itemCode:'AA-1',size:'150 × 200 × 300 mm'},{size:'45 x 35 x 21 cm',quantity:5}]) assert.equal(hasReadableProducts([line]),true);
});
test('rejects empty or oversized files before reading',()=>{
  assert.throws(()=>checkIntakeFile({size:0}),{code:'unreadable'});
  assert.throws(()=>checkIntakeFile({size:15*1024*1024},true),{code:'file-size'});
  assert.doesNotThrow(()=>checkIntakeFile({size:20*1024*1024}));
  assert.throws(()=>checkIntakeFile({size:20*1024*1024+1}),{code:'file-size'});
});
