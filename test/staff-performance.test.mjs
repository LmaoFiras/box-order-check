import test from 'node:test';
import assert from 'node:assert/strict';
import { reportPeriod, inReportPeriod, staffPerformance } from '../server/staff-performance.mjs';

test('report periods validate dates and include both endpoints in Dubai time',()=>{
  assert.deepEqual(reportPeriod('2026-12'),{month:'2026-12'});
  assert.deepEqual(reportPeriod('','2026-12-15','2026-12-20'),{from:'2026-12-15',to:'2026-12-20'});
  for (const args of [['','2026-02-30','2026-03-01'],['','2026-12-20','2026-12-15'],['','15/12/2026','20/12/2026'],['2026-13']])
    assert.equal(reportPeriod(...args),null);
  const period=reportPeriod('','2026-12-16','2026-12-16');
  assert.equal(inReportPeriod('2026-12-15T21:00:00Z',period),true);
  assert.equal(inReportPeriod('2026-12-16T19:59:59Z',period),true);
  assert.equal(inReportPeriod('2026-12-16T20:00:00Z',period),false);
});

test('staff summaries filter order creation and decisions independently',()=>{
  const store={users:[{id:'admin',role:'admin'},{id:'seller',name:'Seller',role:'sales',active:true},
    {id:'mod',name:'Moderator',role:'moderator',active:true}],clients:[],orders:[
    {id:'a',customer:'Acme',ownerId:'seller',createdById:'seller',createdAt:'2026-11-15T12:00:00Z',status:'Completed',
      decision:{actorId:'mod',action:'approve',at:'2026-12-16T12:00:00Z'}},
    {id:'b',customer:'Acme',ownerId:'seller',createdById:'seller',createdAt:'2026-12-17T12:00:00Z',status:'In production'},
    {id:'c',customer:'New',ownerId:'seller',createdById:'seller',createdAt:'2026-12-18T12:00:00Z',status:'Needs review'}]};
  const [seller,mod]=staffPerformance(store,{from:'2026-12-16',to:'2026-12-18'});
  assert.equal(seller.orders,2); assert.equal(seller.clients,1); assert.equal(seller.inProduction,1);
  assert.equal(mod.approved,1); assert.equal(mod.orders,0);
});
