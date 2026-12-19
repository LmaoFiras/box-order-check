import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPoFromPdfPages, extractPoFromOcrText } from '../src/extractPo.mjs';
import { generateJob, splitJobCards, validateReviewedJob } from '../src/generateJob.mjs';

const row=(y,cols)=>cols.map(([x,str])=>({str,transform:[1,0,0,1,x,y],width:str.length*4}));
const source=(extractedPo)=>generateJob({id:'T',result:{text:'',extractedPo,lineItems:extractedPo.lineItems},suggestions:extractedPo});
test('sidebar is ignored and per-thousand rate is normalized without applying the order discount to lines',()=>{
  const po=extractPoFromPdfPages([[
    ...row(770,[[180,'PURCHASE ORDER']]),...row(750,[[180,'New Example Buyer LLC']]),
    ...row(735,[[20,'ORDER NUMBER'],[180,'SUPPLIER']]),...row(720,[[20,'XX-PO-101'],[180,'Example Vendor LLC']]),
    ...row(650,[[180,'Code'],[240,'Carton description'],[375,'Qty (pcs)'],[435,'Rate / 1,000'],[500,'Line AED']]),
    ...row(625,[[20,'PAYMENT'],[180,'XY-01'],[240,'350 × 200 × 180 mm'],[390,'2,000'],[455,'1,900.00'],[525,'3,800.00']]),
    ...row(610,[[20,'Net 45'],[240,'5-ply brown']]),
    ...row(595,[[180,'XY-02'],[240,'380 × 220 × 190 mm'],[390,'1,000'],[455,'2,250.00'],[525,'2,250.00']]),
    ...row(545,[[20,'DELIVERY ADDRESS'],[300,'Gross merchandise'],[525,'6,050.00']]),
    ...row(525,[[300,'Less order discount'],[525,'-250.00']]),
    ...row(505,[[300,'Amount payable'],[500,'AED 6,090.00']]),
  ]]);
  assert.equal(po.poNumber,'XX-PO-101');
  assert.equal(po.totalValue,'6,050.00');
  assert.equal(po.netTotal,'6,090.00');
  assert.deepEqual(po.lineItems.map(x=>[x.itemCode,x.quantity,x.size,x.rate]),[
    ['XY-01','2,000 pcs','350 × 200 × 180 mm','1.9'],['XY-02','1,000 pcs','380 × 220 × 190 mm','2.25'],
  ]);
  assert.ok(!source(po).issues.some(i=>/subtotal|line amount/.test(i)));
});
test('multi-page call-off keeps item order and release dates',()=>{
  const page=(n,date)=>[
    ...row(780,[[35,'Purchaser Example FZCO']]),
    ...row(760,[[35,'Purchase order TF/PO/001'],[505,'18 Dec 2026']]),
    ...row(705,[[35,'Release '+n+' / requested delivery '+date]]),
    ...row(670,[[40,'Material'],[105,'Box size'],[215,'Board / printing'],[385,'Pcs'],[440,'Unit AED'],[495,'Extended AED']]),
    ...row(640,[[40,'TF-0'+n],[105,'300 x 200 x 100 mm'],[215,'5 ply; Kraft'],[400,'120'],[460,'2.00'],[515,'240.00']]),
  ];
  const po=extractPoFromPdfPages([page(1,'28-Dec-2026'),page(2,'05-Jan-2027')]);
  assert.equal(po.customer,'Purchaser Example FZCO');
  assert.equal(po.poNumber,'TF/PO/001');
  assert.deepEqual(splitJobCards(source(po)).map(o=>[o.lineItems[0].po.itemCode,o.due,o.jobOrderDetails.deliveryDate]),[
    ['TF-01','28-Dec-2026','28-Dec-2026'],['TF-02','05-Jan-2027','05-Jan-2027'],
  ]);
});
test('OCR takes dimensions after quantities without treating header/footer as product rows',()=>{
  const po=extractPoFromOcrText(`Sample Buyer LLC
SUPPLIER LPO NO: SB/LPO/001
Example Supplier LLC Dated: 18-12-2026
Needed on site Required: 19-12-2026
No. Code Particulars um ary RATE VALUE AED
1 XT-01 CARTON 5 PLY NOS 850 3.00 2,550.00
600 x 400 x 390 MM
Kraft carton / 2 colour
2 XT-02 CARTON 3 PLY NOS 1200 2.50 3,000.00
270 x 170 x 200 MM
Plain carton
REMARKS Basic amount 5,550.00`);
  assert.equal(po.poNumber,'SB/LPO/001');
  assert.deepEqual(po.lineItems.map(x=>[x.itemCode,x.quantity,x.size]),[
    ['XT-01','850 NOS','600 × 400 × 390 mm'],['XT-02','1200 NOS','270 × 170 × 200 mm'],
  ]);
});
test('email-style purchase order breaks prose into independently charged items',()=>{
  const po=extractPoFromPdfPages([[
    ...row(650,[[20,'Subject'],[85,'Confirmed PO MAIL-EX-410 / packing']]),
    ...row(628,[[20,'Purchaser: New Example Buyer LLC']]),
    ...row(500,[[20,'XL-01 | MAILER']]),...row(480,[[20,'Box: 210 x 150 x 120 mm; 3 ply']]),
    ...row(460,[[20,'550 units @ AED 2.00 each = AED 1,100.00']]),
    ...row(435,[[20,'XL-02 | CARTON']]),...row(415,[[20,'Box: 350 x 250 x 200 mm; 5 ply']]),
    ...row(395,[[20,'1,230 units @ AED 3.00 each = AED 3,690.00']]),
  ]]);
  assert.equal(po.poNumber,'MAIL-EX-410');
  assert.deepEqual(po.lineItems.map(x=>[x.itemCode,x.quantity,x.size]),[
    ['XL-01','550 units','210 × 150 × 120 mm'],['XL-02','1,230 units','350 × 250 × 200 mm'],
  ]);
});
test('bundles convert to pieces and cm to mm, with internal dimensions left out of production',()=>{
  const po=extractPoFromPdfPages([[
    ...row(450,[[43,'Item ref'],[111,'L cm'],[146,'W cm'],[181,'H cm'],[216,'Board'],[273,'Print / finish'],[415,'Bundles'],[482,'Pcs/bundle'],[547,'Total pcs'],[611,'AED/bundle'],[706,'Line value']]),
    ...row(410,[[43,'NW-A1'],[111,'46'],[146,'31'],[181,'21'],[216,'5 ply'],[273,'Kraft'],[459,'35'],[524,'20'],[575,'700'],[670,'80.00'],[765,'2,800.00']]),
    ...row(270,[[36,'All sizes are internal measurements in cm.']]),
  ]]);
  const order=source(po), item=order.lineItems[0];
  assert.equal(item.po.quantity,'700 pcs');
  assert.equal(item.po.size,'460 × 310 × 210 mm');
  assert.equal(item.po.rate,'4');
  assert.equal(item.po.dimensionType,'internal');
  assert.equal(item.job.boxLength,'');
  assert.match(order.issues.find(x=>x.includes('internal')),/production dimensions separately/);
  order.jobOrderDetails={customerName:'Example',lpoNumber:'EX-01',deliveryDate:'2026-12-30'};
  order.sourceVerified=true;
  Object.assign(item.job,{boxLength:'470',boxWidth:'320',boxHeight:'220'});
  assert.ok(!validateReviewedJob(order).some(i=>i.includes('outside dimensions differ')));
});

test('scanned pages with repeated headers keep product rows after the first footer',()=>{
  const page=(code,quantity)=>`Some Buyer LLC
No. Code Particulars U/M QTY RATE VALUE AED
1 ${code} CARTON 5 PLY NOS ${quantity} 2.00 ${quantity*2}.00
620 x 420 x 290 MM
REMARKS
SAMPLE - information for review`;
  const po=extractPoFromOcrText(page('AA-01',100)+'\n'+page('AA-02',400));
  assert.deepEqual(po.lineItems.map(line=>line.itemCode),['AA-01','AA-02']);
});

test('standard positioned tables retain a quantity and unit in the same cell',()=>{
  const part = (str,x,y,width=35)=>({str,width,transform:[1,0,0,1,x,y]});
  const cells=[
    part('LPO No: MLH/LPO/578',40,760,120),
    part('Item code',55,580,44),part('Description',140,580,52),part('Quantity',355,580,43),part('Rate',432,580,24),part('Amount',508,580,42),
    part('ML-NEW',55,553,43),part('Carton 3 ply 320 x 210 x 150 mm',140,553,155),part('150 pcs',355,553,41),part('2.00',432,553,25),part('300.00',508,553,33)
  ];
  const [line]=extractPoFromPdfPages([cells]).lineItems;
  assert.equal(line.itemCode,'ML-NEW');
  assert.equal(line.quantity,'150 pcs');
  assert.equal(line.size,'320 × 210 × 150 mm');
});
