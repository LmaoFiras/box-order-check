import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyFrom, moneyCents, extendedLineCents, monthlyFinanceRows, monthlySalesCsv, salesTotals, paymentDue, paymentState,
  parsePaymentTerms, paymentSchedule, nextPaymentDue, installmentAmounts, fullyPaidDate } from '../src/financeReports.mjs';
import { financeRows, saveFinanceRecord } from '../server/finance-records.mjs';

test('split cards are counted once per PO and invoices are tracked separately', () => {
  const order=(id,source,amount,currency='AED')=>({id,sourcePoId:source,clientId:'client-1',customer:'Alpha',currency,status:'Completed',
    jobOrderDetails:{lpoNumber:'PO-'+source,lpoDate:'15/12/2026'},paymentDays:'30',lineItems:[{po:{description:'Carton',quantity:'100',rate:amount ? '2.50' : '',amount}}]});
  const store={orders:[order('1','A','1,200.50'),order('2','A','299.50'),order('3','B','10','USD'),order('4','C','')],finance:[]};
  const rows=financeRows(store);
  assert.equal(rows.length,3);
  const a=rows.find(row=>row.poNumber==='PO-A');
  assert.deepEqual(a.orderIds,['1','2']);
  assert.equal(a.poCents,150000); assert.equal(a.record.termsDays,'30');
  const report=monthlyFinanceRows(rows,'2026-12','po');
  assert.equal(report.find(row=>row.currency==='AED').cents,150000);
  assert.equal(report.find(row=>row.currency==='AED').incomplete,true);
  assert.equal(report.find(row=>row.currency==='USD').cents,1000);
  assert.equal(report.find(row=>row.currency==='AED').lines.length,3);
  assert.deepEqual(a.lines[0],{description:'Carton',quantity:'100',rate:'2.50',amount:'1,200.50',currency:'AED',amountCents:120050,calculated:false});
  const saved=saveFinanceRecord(store,a.id,{revision:0,invoiceNumber:'INV-1',invoiceDate:'2026-12-20',
    invoiceAmount:'1,500.00',currency:'AED',termsDays:'30',paidDate:''});
  assert.equal(paymentDue(saved.record.invoiceDate,saved.record.termsDays),'2027-01-19');
  assert.equal(paymentState(saved.record,'2027-01-15'),'Due soon');
  assert.equal(paymentState(saved.record,'2027-01-20'),'Overdue');
  assert.equal(paymentState({...saved.record,paidDate:'2027-01-20'},'2027-01-21'),'Paid');
  assert.equal(monthlyFinanceRows(financeRows(store),'2026-12','invoice')[0].cents,150000);
  assert.throws(()=>saveFinanceRecord(store,a.id,{revision:0}),/changed/);
});

test('invalid amounts, dates and ambiguous currencies are not guessed', () => {
  assert.equal(moneyCents('1,000.09'),100009);
  assert.equal(moneyCents('KWD 1.234','KWD'),1234);
  assert.equal(moneyCents('1.234','AED'),null);
  for (const value of ['', '12,34', '-1', '1.999', 'not a price']) assert.equal(moneyCents(value),null);
  assert.equal(currencyFrom('AED and USD'),''); assert.equal(currencyFrom('AED 100'),'AED');
  assert.equal(paymentDue('31/02/2026','30'),''); assert.equal(paymentDue('2026-12-31','0'),'2026-12-31');
});

test('sales require approval and respect inclusive reporting dates', () => {
  const orders=['Needs review','Approved','In production','Completed','On hold'].map((status,i)=>({
    id:String(i),customer:'Client '+i,status,currency:'AED',
    jobOrderDetails:{lpoDate:'2026-12-'+String(15+i),lpoNumber:'PO-'+i},
    lineItems:[{po:{description:'Carton',quantity:'10',rate:'2'}}]
  }));
  const rows=financeRows({orders});
  assert.deepEqual(monthlyFinanceRows(rows,'2026-12','po').map(row=>row.customer),['Client 1','Client 2','Client 3']);
  assert.deepEqual(monthlyFinanceRows(rows,'2026-12','po',{from:'2026-12-16',to:'2026-12-17'}).map(row=>row.customer),['Client 1','Client 2']);
  const split=financeRows({orders:[{...orders[1],customer:'Same client',sourcePoId:'shared'},{...orders[0],customer:'Same client',sourcePoId:'shared'}]});
  assert.equal(split[0].salesEligible,false);
  assert.deepEqual(monthlyFinanceRows(split,'2026-12','po'),[]);
});

test('fully paid POs enter sales once, using invoice details when recorded',()=>{
  const store={orders:[{id:'paid',customer:'Acme',status:'Needs review',currency:'AED',
    jobOrderDetails:{lpoNumber:'PO-1',lpoDate:'2026-11-20'},
    lineItems:[{po:{description:'Carton',quantity:'10',rate:'12'}}]}]};
  const id=financeRows(store)[0].id;
  saveFinanceRecord(store,id,{revision:0,termsType:'split',depositPercent:'40',balanceTiming:'delivery',
    depositPaidDate:'2026-11-21',balancePaidDate:''});
  assert.deepEqual(monthlyFinanceRows(financeRows(store),'2026-11','po'),[]);
  assert.deepEqual(monthlyFinanceRows(financeRows(store),'2026-12','invoice'),[]);
  saveFinanceRecord(store,id,{...financeRows(store)[0].record,revision:1,balancePaidDate:'2026-12-05'});
  let rows=financeRows(store);
  assert.equal(fullyPaidDate(rows[0].record),'2026-12-05');
  assert.equal(paymentState(rows[0].record),'Paid');
  let report=monthlyFinanceRows(rows,'2026-12','invoice');
  assert.equal(report[0].cents,12000); assert.equal(report[0].lines[0].paidPoValue,true);
  assert.equal(report[0].lines[0].paymentDateUsed,true);
  assert.equal(monthlyFinanceRows(rows,'2026-11','po')[0].cents,12000);
  saveFinanceRecord(store,id,{...rows[0].record,revision:2,invoiceDate:'2026-11-30',invoiceAmount:'125',currency:'AED'});
  store.orders[0].status='Returned';
  rows=financeRows(store);
  assert.equal(rows.length,1);
  report=monthlyFinanceRows(rows,'2026-11','invoice');
  assert.equal(report[0].cents,12500); assert.equal(report[0].lines[0].paidPoValue,false);
  assert.deepEqual(monthlyFinanceRows(rows,'2026-12','invoice'),[]);
  assert.equal(paymentState({termsType:'unspecified',paidDate:'2026-12-01'}),'Paid');
});

test('payment milestones follow order, actual delivery and agreed days', () => {
  const context={poDate:'2026-12-15',deliveryDate:'2026-12-30'};
  assert.deepEqual(parsePaymentTerms('50% on order, 50% 30 days after delivery'),
    {termsType:'split',depositPercent:'50',balanceTiming:'after-delivery',termsDays:'30'});
  assert.deepEqual(parsePaymentTerms('30 days after delivery'),{termsType:'after-delivery',termsDays:'30'});
  assert.deepEqual(parsePaymentTerms('25% advance, balance on delivery'),
    {termsType:'split',depositPercent:'25',balanceTiming:'delivery',termsDays:''});
  assert.equal(parsePaymentTerms('50% advance, 40% on delivery'),null);
  const record={termsType:'split',depositPercent:'25',balanceTiming:'after-delivery',termsDays:'30',
    deliveredDate:'2027-01-02',depositPaidDate:'2026-12-15'};
  const schedule=paymentSchedule(record,context);
  assert.equal(schedule[1].due,'2027-02-01'); assert.equal(schedule[1].estimated,false);
  assert.deepEqual(installmentAmounts(10001,schedule),[2500,7501]);
  assert.equal(nextPaymentDue(record,context),'2027-02-01');
  assert.equal(paymentState(record,'2027-02-02',context),'Part-paid · Overdue');
  assert.equal(paymentState({...record,balancePaidDate:'2027-02-01'},'2027-02-02',context),'Paid');
  assert.equal(paymentState({termsType:'delivery'},'2027-01-01',context),'Awaiting delivery confirmation');
  assert.equal(paymentSchedule({termsType:'order'},context)[0].due,'2026-12-15');
});

test('finance records validate and persist split payment terms', () => {
  const store={orders:[{id:'A',customer:'Alpha',currency:'AED',paymentTermsText:'50% advance, 50% on delivery',
    jobOrderDetails:{lpoDate:'2026-12-01',deliveryDate:'2026-12-20'},lineItems:[{po:{quantity:'10',rate:'10'}}]}]};
  const row=financeRows(store)[0];
  assert.equal(row.record.termsType,'split'); assert.equal(row.record.depositPercent,'50');
  assert.equal(row.deliveryDate,'2026-12-20');
  assert.throws(()=>saveFinanceRecord(store,row.id,{revision:0,termsType:'split',depositPercent:'100'}),/percentage/);
  assert.throws(()=>saveFinanceRecord(store,row.id,{revision:0,termsType:'after-delivery',termsDays:''}),/number of days/);
  const saved=saveFinanceRecord(store,row.id,{revision:0,...row.record,termsType:'split',depositPercent:'40',
    balanceTiming:'after-delivery',termsDays:'15',deliveredDate:'2026-12-22',depositPaidDate:'2026-12-02'});
  assert.equal(saved.record.depositPercent,'40');
  assert.equal(paymentSchedule(saved.record,saved)[1].due,'2027-01-06');
});

test('missing line values use precise quantity and rate only when unambiguous', () => {
  assert.equal(extendedLineCents('1,200 pcs','3.2050','AED'),384600);
  assert.equal(extendedLineCents('3','0.335','AED'),101);
  assert.equal(extendedLineCents('3','0.335','KWD'),1005);
  assert.equal(extendedLineCents('1 box of 20','3.20','AED'),null);
  assert.equal(extendedLineCents('12','3–4','AED'),null);
  const row=financeRows({orders:[{id:'x',customer:'A',currency:'AED',lineItems:[{po:{quantity:'1,200 pcs',rate:'3.2050'}}]}]})[0];
  assert.equal(row.poCents,384600);
  assert.equal(row.lines[0].calculated,true);
});

test('monthly sales exports separate currencies, totals and safe spreadsheet cells', () => {
  const report=[
    {customer:'=HYPERLINK("x")',orders:2,currency:'AED',cents:12345,incomplete:false},
    {customer:'Normal, Ltd',orders:1,currency:'KWD',cents:1234,incomplete:true},
    {customer:'Other',orders:1,currency:'AED',cents:55,incomplete:false}
  ];
  assert.deepEqual(salesTotals(report),[{currency:'AED',cents:12400,incomplete:false},{currency:'KWD',cents:1234,incomplete:true}]);
  const csv=monthlySalesCsv(report,'invoice');
  assert.ok(csv.startsWith('\uFEFF"Client","PO","Product","Quantity","Rate"'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
  assert.ok(csv.includes('"Grand total","","","","","","","AED","124.00","Complete"'));
  assert.ok(csv.includes('"Grand total","","","","","","","KWD","1.234","Partial"'));
});
