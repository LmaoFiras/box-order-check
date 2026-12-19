import test from 'node:test';
import assert from 'node:assert/strict';
import { searchWorkspace, workspaceEntries } from '../src/workspaceSearch.mjs';
import { hasRequiredProductionFields } from '../src/generateJob.mjs';

const orders=[
  {id:'job-1',customer:'Harbour Homeware LLC',product:'Shipping carton',status:'Needs review',
    jobOrderDetails:{jobNo:'JC-000001',lpoNumber:'PO-781'},lineItems:[{po:{itemCode:'BOX-A',description:'Shipping carton',size:'600 × 400 × 180 mm'},job:{boxLength:'600',boxWidth:'400',boxHeight:'180'}}]},
  {id:'job-2',customer:'Desert Bloom',product:'Mailer',status:'Deleted',jobOrderDetails:{jobNo:'JC-000002'}}
];
test('workspace search ranks identifiers, partial names and minor typos',()=>{
  const entries=workspaceEntries({orders,role:'admin'});
  assert.equal(searchWorkspace(entries,'JC-000001')[0].id,'job-1');
  assert.equal(searchWorkspace(entries,'harbr homeware')[0].id,'job-1');
  assert.equal(searchWorkspace(entries,'PO-781')[0].id,'job-1');
  assert.equal(searchWorkspace(entries,'600 shipping')[0].id,'job-1');
  assert.equal(searchWorkspace(entries,'no such record').length,0);
  assert.ok(searchWorkspace(entries,'').some(result=>result.id==='settings'));
});
test('search excludes private sections and deleted orders for other roles',()=>{
  const extra={clients:[{id:'c',name:'Harbour',trn:'12345',orders:[]}],
    finance:[{id:'f',customer:'Harbour',record:{invoiceNumber:'INV-55'}}],staff:[{id:'s',name:'Worker'}]};
  const sales=workspaceEntries({orders,...extra,role:'sales'});
  assert.ok(sales.some(result=>result.kind==='client'));
  assert.ok(!sales.some(result=>['payment','staff'].includes(result.kind) || result.id==='job-2' || result.id==='payments'));
  const moderator=workspaceEntries({orders,...extra,role:'moderator'});
  assert.ok(!moderator.some(result=>['client','payment','staff'].includes(result.kind)));
  assert.ok(workspaceEntries({orders,...extra,role:'admin'}).some(result=>result.kind==='payment'));
  assert.ok(!workspaceEntries({orders,...extra,role:'admin',mobile:true}).some(result=>['client','payment','staff'].includes(result.kind)));
});
test('production fields require a whole quantity and all three positive dimensions',()=>{
  const job={quantity:'1,200 pcs',boxLength:'600',boxWidth:'400',boxHeight:'180'};
  assert.equal(hasRequiredProductionFields({lineItems:[{job}]}),true);
  for (const key of ['quantity','boxLength','boxWidth','boxHeight']) {
    assert.equal(hasRequiredProductionFields({lineItems:[{job:{...job,[key]:''}}]}),false);
  }
  assert.equal(hasRequiredProductionFields({lineItems:[{job:{...job,quantity:'1.5'}}]}),false);
});
