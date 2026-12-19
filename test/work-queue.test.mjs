import test from 'node:test';
import assert from 'node:assert/strict';
import { workItems, matchesWorkFilter } from '../src/workQueue.mjs';
import { deliveryIso, dubaiDate } from '../src/deliveryDates.mjs';
import { aggregateProgress } from '../server/team-policy.mjs';

const now=new Date('2026-12-18T20:30:00Z'); // 19 Dec, 00:30 Dubai
const salesperson={id:'sales-1',role:'sales'};
const moderator={id:'mod-1',role:'moderator'};
const admin={id:'admin-1',role:'admin'};
const orders=[
  {id:'late',ownerId:'sales-1',customer:'Client A',status:'Returned',due:'18-Dec-2026',
   decision:{action:'return',reason:'Verify outside dimensions.'},paymentAmount:'500',paymentNotes:'private',attachments:{po:'private'}},
  {id:'check',ownerId:'sales-1',customer:'Client A',status:'Needs review',due:'19/12/26'},
  {id:'ready',ownerId:'sales-1',customer:'Client A',status:'Needs review',sourceVerified:true,due:'2026-12-21'},
  {id:'fresh',ownerId:'sales-2',customer:'Client B',status:'Approved',due:'2026-12-21'},
  {id:'done',ownerId:'sales-1',status:'Completed',due:'2026-01-01'},
  {id:'no-date',ownerId:'sales-1',status:'In production',due:'31/02/2026'}
];

test('role queue keeps sales clients private and projects no payment or original data',()=>{
  const result=workItems(orders,salesperson,now);
  assert.deepEqual(result.map(x=>x.id),['late','check','ready','no-date']);
  assert.deepEqual(result.filter(x=>matchesWorkFilter(x,'action')).map(x=>x.id),['late','check']);
  assert.equal(result[0].returnReason,'Verify outside dimensions.');
  assert.equal(result[0].overdue,true);
  assert.equal(result[1].dueToday,true);
  for (const row of result) {
    assert.equal(Object.hasOwn(row,'paymentAmount'),false);
    assert.equal(Object.hasOwn(row,'paymentNotes'),false);
    assert.equal(Object.hasOwn(row,'attachments'),false);
  }
  assert.deepEqual(workItems(orders,{role:'sales'},now),[]);
  assert.deepEqual(workItems(orders,{id:'sales-1',role:'unknown'},now),[]);
});

test('moderators see only ready orders in actions; owner sees production handoffs',()=>{
  const review=workItems(orders,moderator,now);
  assert.deepEqual(review.filter(x=>x.actionable).map(x=>x.id),['ready']);
  assert.equal(review.find(x=>x.id==='check').action,'Waiting for PO verification');
  const management=workItems(orders,admin,now);
  assert.equal(management.find(x=>x.id==='fresh').action,'Start production');
  assert.equal(management.find(x=>x.id==='no-date').action,'Check and close production');
  assert.deepEqual(management.filter(x=>matchesWorkFilter(x,'overdue')).map(x=>x.id),['late']);
  assert.deepEqual(management.filter(x=>matchesWorkFilter(x,'missing')).map(x=>x.id),['no-date']);
  assert.equal(aggregateProgress(orders,now).overdue,1);
});

test('office date parsing rejects impossible dates and falls back to a valid due date',()=>{
  assert.equal(dubaiDate(now),'2026-12-19');
  assert.equal(deliveryIso('17.12.26'),'2026-12-17');
  assert.equal(deliveryIso('29-Feb-2024'),'2024-02-29');
  assert.equal(deliveryIso('29-Feb-2026'),'');
  assert.equal(deliveryIso('later'),'');
  const [result]=workItems([{id:'x',ownerId:'sales-1',status:'Returned',due:'2026-12-18',
    jobOrderDetails:{deliveryDate:'date pending'}}],salesperson,now);
  assert.equal(result.overdue,true);
});
