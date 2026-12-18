import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPoFromPdfPages } from '../src/extractPo.mjs';
import { generateJob } from '../src/generateJob.mjs';
const cell = (str,x,y,width=30) => ({str,transform:[1,0,0,1,x,y],width});

test('extracts positioned PDF columns and preserves the PO quantity', () => {
  const page = [
    cell('PO number',380,750),cell('PO-123',500,750),cell('Date',380,730),cell('14-Dec-2026',490,730),
    cell('Delivery date',380,710),cell('16-Dec-2026',490,710),
    cell('VENDOR',50,650),cell('DELIVER TO',310,650),
    cell('Box Supplier LLC',50,635),cell('Sample Buyer LLC · Store',310,635),
    cell('Sample Industrial Area',310,620),cell('TRN 123456789012345',310,605),
    cell('#',50,560),cell('ITEM & DESCRIPTION',65,560),cell('QTY',250,560),cell('UNIT',280,560),cell('RATE',320,560),cell('AMOUNT',500,560),
    cell('1',50,540),cell('300*200*100 5 PLY BROWN',65,540),cell('20000.000',215,540),cell('pcs',280,540),cell('1.7000',310,540),cell('34000.00',500,540),
    cell('PRINTED CTN',65,527),cell('AB-1234',65,516),
    cell('Sub total (excl. VAT)',325,480),cell('AED 34000.00',475,480)
  ];
  const po = extractPoFromPdfPages([page]);
  assert.equal(po.poNumber,'PO-123');
  assert.equal(po.customer,'Sample Buyer LLC');
  assert.equal(po.lineItems[0].quantity,'20000.000 pcs');
  assert.equal(po.lineItems[0].itemCode,'AB-1234');
  assert.equal(po.lineItems[0].production.paperColor,'BROWN');
  const job = generateJob({id:'JOB-1',result:{text:'',extractedPo:po,lineItems:po.lineItems},suggestions:po});
  assert.equal(job.lineItems[0].job.quantity,'20000.000 pcs');
  assert.equal(job.lineItems[0].job.boxHeight,'100');
  assert.equal(job.lineItems[0].job.flute,'');
  assert.equal(job.status,'Needs review');
});
