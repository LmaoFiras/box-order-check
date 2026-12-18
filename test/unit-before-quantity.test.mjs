import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPoFromPdfPages } from '../src/extractPo.mjs';
const c=(str,x,y,width=30)=>({str,transform:[1,0,0,1,x,y],width});

test('reads separate item codes and Unit before Qty with abbreviated PO labels',()=>{
  const page=[
    c('Example Buyer LLC',30,790,120),c('Purchase Order',250,710,90),
    c('Supplier Name',30,660,70),c(':',110,660,3),c('Example Supplier LLC',115,660,130),
    c('Pur. Ord No.',355,677,65),c(':',431,677,3),c('PO-200',437,677,40),
    c('PO Ord Date',355,663,60),c(':',431,663,3),c('14/12/2026',437,663,50),
    c('Delivery',355,635,40),c(':',431,635,3),c('Example site',437,635,80),
    c('Delivery Date',355,621,65),c(':',431,621,3),c('20/12/2026',437,621,50),
    c('Sl No.',33,545,28),c('Item Code',69,545,48),c('Item Description',193,545,78),
    c('Unit',351,545,19),c('Qty',425,545,17),c('Rate',475,545,22),c('Amount',527,545,38)
  ];
  for(const [i,code,description,qty,rate,amount] of [
    [1,'AB01-2000','CARTON 3-PLY 301x202x103mm','800','2.50','2,000.00'],
    [2,'AB01-0200','CARTON 5-PLY 410x220x180mm','300','6.00','1,800.00'],
    [3,'AB01-1300','CARTON 5-PLY 320x210x140mm','600','3.50','2,100.00']
  ]){
    const y=528-(i-1)*38;
    page.push(c(String(i),45,y,6),c(code,69,y,64),c(description,196,y+1,152),c('NOS',351,y,22),
      c(qty,420,y,22),c(rate,476,y,19),c(amount,526,y,39),c('BROWN PRINTED',196,y-12,85),c("'BRAND'",196,y-24,50));
  }
  const po=extractPoFromPdfPages([page]);
  assert.equal(po.customer,'Example Buyer LLC');
  assert.equal(po.poNumber,'PO-200');
  assert.equal(po.poDate,'14/12/2026');
  assert.equal(po.deliveryAddress,'Example site');
  assert.deepEqual(po.lineItems.map(l=>l.itemCode),['AB01-2000','AB01-0200','AB01-1300']);
  assert.deepEqual(po.lineItems.map(l=>l.quantity),['800 NOS','300 NOS','600 NOS']);
  assert.deepEqual(po.lineItems.map(l=>l.size),['301 × 202 × 103 mm','410 × 220 × 180 mm','320 × 210 × 140 mm']);
  assert.ok(po.lineItems.every(l=>l.production.printing==='BRAND'));
});
