import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractPoFromPdfPages } from '../src/extractPo.mjs';
import { readSemanticText, readingScore } from '../src/semanticPo.mjs';
import { generateJob, splitJobCards } from '../src/generateJob.mjs';
import { reconcilePoReads } from '../src/poReconcile.mjs';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/five-layouts.json', import.meta.url)));
const expected = [
  ['Crescent Bay Appliances LLC','CBA-LPO-1842','16/12/2026','23/12/2026','10327.50','10843.88',
    [['CB-320','608 × 455 × 555 mm','1200','4.20','5040.00'],['CB-510','415 × 415 × 700 mm','600','5.55','3330.00'],['CB-530','330 × 330 × 720 mm','450','4.35','1957.50']]],
  ['Atlas Meridian Logistics LLC','4500031827','2026-12-15','2026-12-28','20445.00','21467.25',
    [['MAT-004812','600 × 400 × 350 mm','2500','3.85','9625.00'],['MAT-004935','400 × 300 × 250 mm','1800','2.15','3870.00'],['MAT-006120','720 × 480 × 460 mm','800','6.25','5000.00'],['MAT-006221','250 × 180 × 120 mm','1500','1.30','1950.00']]],
  ['Fern & Finch Retail LLC','FF/PO/26/0719','17 Dec 2026','27 Dec 2026','8845.00','9287.25',
    [['PKG-S','220 × 160 × 100 mm','1000','1.85','1850.00'],['PKG-M','310 × 240 × 180 mm','1500','2.75','4125.00'],['PKG-L','450 × 350 × 280 mm','700','4.10','2870.00']]],
  ['DUNECREST Industrial Equipment FZE','DI-2026-0084','15-Dec-2026','05-Jan-2027','14385.00','15104.25',
    [['DI-CR-01','800 × 600 × 500 mm','300','12.50','3750.00'],['DI-CR-02','650 × 450 × 420 mm','900','6.75','6075.00'],['DI-CR-03','420 × 300 × 300 mm','1200','3.80','4560.00']]],
  ['Silver Palm Food Trading LLC','SPFT-PO-02658','18 December 2026','24 December 2026','5450.00','5722.50',
    [['SP-12','380 × 260 × 220 mm','750','2.40','1800.00'],['SP-24','480 × 320 × 260 mm','1000','3.65','3650.00']]]
];
for (const [i, fixture] of fixtures.entries()) {
  test('extracts the complete product set from layout ' + (i + 1), () => {
    const po = extractPoFromPdfPages(fixture.pages);
    const [customer, number, date, due, subtotal, total, items] = expected[i];
    assert.deepEqual([po.customer,po.poNumber,po.poDate,po.deliveryDate,po.totalValue,po.netTotal],
      [customer,number,date,due,subtotal,total]);
    assert.equal(po.lineItems.length, items.length);
    for (const [j, line] of po.lineItems.entries()) {
      assert.deepEqual([line.itemCode,line.size,line.quantity.split(' ')[0],line.rate,line.amount], items[j]);
      assert.ok(line.description && line.board);
    }
    const job = generateJob({ id:'TEST', result:{ text:'', extractedPo:po, lineItems:po.lineItems }, suggestions:po });
    assert.equal(splitJobCards(job).length, items.length);
    assert.equal(job.lineItems[0].job.boxLength, items[0][1].split(' ')[0]);
    assert.equal(job.sourceVerified, false);
  });
}

test('reads reordered columns and separate dimension fields', () => {
  const po = readSemanticText([
    'Buyer: North Meadow Trading LLC', 'PO Number: NM-392', 'Order date: 12/12/2026',
    'Due date: 22/12/2026', 'Width (cm) | Quantity (pcs) | Item description | Height (cm) | Length (cm) | Unit price | Line total',
    '25 | 1200 | Brown carton | 18 | 40 | 2.50 | 3000.00'
  ].join('\n'));
  assert.equal(po.customer, 'North Meadow Trading LLC');
  assert.equal(po.lineItems.length, 1);
  assert.equal(po.lineItems[0].size, '400 × 250 × 180 mm');
  assert.equal(po.lineItems[0].quantity, '1200');
});

test('reads labeled paragraphs without a table or numbered rows', () => {
  const po = readSemanticText([
    'Buyer: Green Field LLC', 'PO number: GF-90',
    'Description: Brown corrugated carton', 'Item code: AX-19', 'Size: 400 x 250 x 180 mm',
    'Board: 3 ply', 'Quantity: 200 pcs', 'Rate: 2.50', 'Amount: 500.00',
    'Description: White corrugated carton', 'Item code: AX-20', 'Size: 500 x 300 x 220 mm',
    'Board: 5 ply', 'Quantity: 100 pcs', 'Rate: 4.00', 'Amount: 400.00'
  ].join('\n'));
  assert.equal(po.lineItems.length, 2);
  assert.deepEqual(po.lineItems.map(l => l.itemCode), ['AX-19','AX-20']);
  assert.deepEqual(po.lineItems.map(l => l.size), ['400 × 250 × 180 mm','500 × 300 × 220 mm']);
});

test('does not attribute supplier tax details to the buyer', () => {
  const po = readSemanticText([
    'Buyer | Supplier', 'Oak Field LLC | Box Maker LLC', 'TRN: 100000000000001 | TRN: 100000000000002',
    'Description | Qty | Rate | Amount', 'Carton 400 x 250 x 180 mm | 100 | 2 | 200'
  ].join('\n'));
  assert.equal(po.companyTrn, '100000000000001');
  assert.equal(po.supplierTrn, '100000000000002');
});

test('unstructured partial readings survive and do not invent missing fields', () => {
  const po = readSemanticText('Buyer: Orchard Supply LLC\nPO number: OR-72\nDelivery date: 24/12/2026');
  assert.equal(po.customer, 'Orchard Supply LLC');
  assert.equal(po.poNumber, 'OR-72');
  assert.equal(po.lineItems.length, 0);
  assert.equal(po.companyTrn, '');
  const local = { text:'', extractedPo:{ customer:'Orchard Supply LLC' }, lineItems:[{ description:'Carton', quantity:'100' }] };
  const ai = { extractedPo:{ poNumber:'OR-72', lineItems:[], warnings:[] }, lineItems:[] };
  const merged = reconcilePoReads(local, ai);
  assert.equal(merged.extractedPo.customer, 'Orchard Supply LLC');
  assert.equal(merged.extractedPo.poNumber, 'OR-72');
  assert.equal(merged.lineItems.length, 1);
  assert.ok(readingScore(local.extractedPo, local.lineItems) > 0);
});

test('handles new column orders and heading variations without customer templates', () => {
  const fields = [
    ['description','Product name','Short text','Description of goods','Item description'],
    ['qty','Order quantity','Quantity (pcs)','Ordered qty','Qty'],
    ['size','Dimensions (mm)','Size (mm)','External size (mm)','Box size (mm)'],
    ['rate','Unit cost','Net price','Unit price','Rate'],
    ['amount','Line total','Net value','Amount','Extended'],
    ['code','SKU','Product code','Material code','Item code']
  ];
  const values = { description:'Kraft carton', qty:'250', size:'400 x 250 x 180',
    rate:'2.40', amount:'600.00', code:'ZX-19' };
  for (let variant = 0; variant < 24; variant++) {
    const order = fields.map((f,i) => ({ key:f[0], heading:f[1 + variant % 4], sort:(i * 5 + variant * 7) % 6 }));
    order.sort((a,b) => a.sort - b.sort);
    const text = ['Buyer: Example Trading LLC','PO number: TEST-17',
      order.map(f => f.heading).join(' | '), order.map(f => values[f.key]).join(' | ')].join('\n');
    const po = readSemanticText(text);
    assert.equal(po.lineItems.length, 1, 'variant ' + variant);
    const line = po.lineItems[0];
    assert.deepEqual([line.itemCode,line.description,line.size,line.quantity,line.rate,line.amount],
      ['ZX-19','Kraft carton','400 × 250 × 180 mm','250','2.40','600.00']);
  }
});

test('reads split headings and continued tables across pages', () => {
  const cell = (x,y,str) => ({ str, width:str.length * 4, transform:[1,0,0,1,x,y] });
  const pages = [[
    cell(20,800,'Buyer: Example LLC'), cell(20,780,'PO Number: AB-12'),
    cell(20,700,'Description'), cell(220,700,'Order'), cell(320,700,'Unit'), cell(420,700,'Line'),
    cell(20,688,'of goods'), cell(220,688,'Qty'), cell(320,688,'Price'), cell(420,688,'Total'),
    cell(20,660,'Carton A 400 x 250 x 180 mm'), cell(220,660,'100'), cell(320,660,'2.00'), cell(420,660,'200.00')
  ],[
    cell(20,700,'Carton B 500 x 300 x 200 mm'), cell(220,700,'200'), cell(320,700,'3.00'), cell(420,700,'600.00'),
    cell(20,660,'Grand total'), cell(420,660,'800.00')
  ]];
  const po = extractPoFromPdfPages(pages);
  assert.equal(po.lineItems.length, 2);
  assert.deepEqual(po.lineItems.map(l => l.amount), ['200.00','600.00']);
});

test('copies explicitly labeled production columns into the matching card only', () => {
  const po = readSemanticText([
    'Buyer: Example LLC', 'PO number: TEST-5',
    'Description | Dimensions (mm) | Qty | Rate | Amount | Ply | Flute | Joint | Paper colour | Sheet width (cm) | Sheet length (mm) | Number of colours',
    'Carton | 400 x 250 x 180 | 100 | 2.50 | 250 | 5 | BC | Glue | Both | 80 | 1200 | 2'
  ].join('\n'));
  const job = generateJob({ id:'TEST', result:{ text:'', extractedPo:po, lineItems:po.lineItems }, suggestions:po });
  const spec = job.lineItems[0].job;
  assert.deepEqual([spec.ply,spec.flute,spec.joint,spec.paperColor,spec.sheetWidth,spec.sheetLength,spec.colorCount],
    ['5','BC','Glue','Both','800','1200','2']);
});
