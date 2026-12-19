import test from 'node:test';
import assert from 'node:assert/strict';
import { financeRows, saveFinanceRecord, saveFinanceGroup } from '../server/finance-records.mjs';
import { groupPaymentRows, groupPaymentSummary, paymentWorkDetails, paymentTone } from '../src/paymentGroups.mjs';

const order=(id,extra={})=>({id,sourcePoId:id,clientId:'client-1',customer:'Acme',currency:'AED',deliveryAddress:'Sharjah Warehouse',
  jobOrderDetails:{lpoNumber:'PO-'+id,lpoDate:'15/12/2026',deliveryDate:'2026-12-22'},paymentTermsText:'30 days after delivery',
  lineItems:[{po:{description:'Carton',quantity:'10',rate:'10'}}],...extra});

test('payments group the same company and delivery day across products, POs and locations',()=>{
  const store={orders:[order('A'),order('B'),order('C',{deliveryAddress:'Dubai'}),order('D',{clientId:'other'}),
    order('E',{currency:'USD'}),order('F',{jobOrderDetails:{lpoNumber:'PO-F',lpoDate:'16/12/2026',deliveryDate:'2026-12-22'}}),
    order('G',{deliveryAddress:''})]};
  const groups=groupPaymentRows(financeRows(store));
  assert.equal(groups.length,1);
  const shared=groups[0];
  assert.equal(shared.members.length,7);
  assert.equal(shared.poCents,null); // Mixed currencies cannot be added.
  assert.equal(groupPaymentSummary(shared,'2026-12-19').next.due,'2027-01-21');
  assert.equal(paymentWorkDetails(financeRows(store)).A.next.due,'2027-01-21');
});

test('receipt dates use Dubai time and can be corrected independently of the PO date',()=>{
  const store={orders:[order('A',{createdAt:'2026-12-15T21:00:00Z'}),
    order('B',{createdAt:'2026-12-16T03:00:00Z',jobOrderDetails:{lpoNumber:'PO-B',lpoDate:'14/12/2026',deliveryDate:'2026-12-22'}}),
    order('C',{createdAt:'2026-12-16T21:00:00Z'})]};
  let rows=financeRows(store);
  assert.deepEqual(rows.map(row=>row.receivedDate),['2026-12-16','2026-12-16','2026-12-17']);
  assert.equal(groupPaymentRows(rows).length,1);
  saveFinanceRecord(store,rows[2].id,{...rows[2].record,receivedDate:'2026-12-16'});
  rows=financeRows(store);
  assert.equal(groupPaymentRows(rows).length,1);
  assert.equal(rows[2].record.receivedDate,'2026-12-16');
});

test('legal abbreviations group consistently and payment states use the requested colors',()=>{
  const rows=financeRows({orders:[order('A',{customer:'Acme L.L.C.'}),order('B',{customer:'Acme LLC'})]});
  assert.equal(groupPaymentRows(rows).length,1);
  assert.equal(paymentTone('Invoice date or terms needed'),'attention');
  assert.equal(paymentTone('Part-paid · Upcoming'),'good');
  assert.equal(paymentTone('Awaiting delivery confirmation'),'good');
});

test('shared updates preserve invoice records and refresh payment due dates atomically',()=>{
  const store={orders:[order('A'),order('B')]};
  let rows=financeRows(store);
  for (const [index,row] of rows.entries()) saveFinanceRecord(store,row.id,{...row.record,revision:0,
    invoiceNumber:'INV-'+index,invoiceDate:'2026-12-20',invoiceAmount:'100',currency:'AED',depositPaidDate:'2026-12-15'});
  rows=financeRows(store);
  const members=rows.map(row=>({id:row.id,revision:row.record.revision}));
  const saved=saveFinanceGroup(store,{members,changes:{termsType:'split',depositPercent:'40',balanceTiming:'after-delivery',termsDays:'15'}});
  assert.deepEqual(saved.map(row=>row.record.invoiceNumber),['INV-0','INV-1']);
  assert.ok(saved.every(row=>row.record.depositPaidDate==='2026-12-15'));
  assert.equal(groupPaymentSummary(groupPaymentRows(saved)[0],'2026-12-19').next.due,'2027-01-06');
  assert.equal(paymentWorkDetails(saved).A.next.due,'2027-01-06');
  assert.throws(()=>saveFinanceGroup(store,{members,changes:{termsDays:'30'}}),/changed/);
  const current=financeRows(store), before=structuredClone(store.finance);
  assert.throws(()=>saveFinanceGroup(store,{members:current.map(row=>({id:row.id,revision:row.record.revision})),
    changes:{depositPercent:'100'}}),/percentage/);
  assert.deepEqual(store.finance,before);
});

test('conflicting terms remain visible for review and missing delivery dates never merge',()=>{
  const store={orders:[order('A'),order('B'),order('C',{jobOrderDetails:{lpoNumber:'PO-C'}}),order('D',{jobOrderDetails:{lpoNumber:'PO-D'}})]};
  const rows=financeRows(store);
  saveFinanceRecord(store,rows[0].id,{...rows[0].record,termsType:'delivery'});
  const groups=groupPaymentRows(financeRows(store));
  assert.equal(groups.length,3);
  assert.equal(groupPaymentSummary(groups.find(group=>group.members.length===2)).state,'Different payment terms · Review');
  assert.throws(()=>saveFinanceGroup(store,{members:[{id:rows[0].id,revision:1},{id:rows[2].id,revision:0}],changes:{termsType:'delivery'}}),/changed/);
});
