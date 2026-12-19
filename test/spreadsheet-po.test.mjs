import test from 'node:test';
import assert from 'node:assert/strict';
import { csvRows, excelDate, excelDateStyle, readSpreadsheetPo } from '../src/spreadsheet.mjs';

test('reads quoted CSV, embedded newlines, and semicolon delimiters', () => {
  assert.deepEqual(csvRows('Description;Qty;Rate\r\n"Box, ""large""\nwhite";100;2.50'),
    [['Description','Qty','Rate'],['Box, "large" white','100','2.50']]);
});
test('recognizes Excel date styles and both workbook date systems', () => {
  assert.equal(excelDateStyle(14), true);
  assert.equal(excelDateStyle(165, 'dd-mmm-yyyy'), true);
  assert.equal(excelDateStyle(166, '"days" 0.00'), false);
  assert.equal(excelDate(46000), '2025-12-09');
  assert.equal(excelDate(0, true), '1904-01-01');
});
test('reads a PO cover sheet and product sheet with blank columns', () => {
  const po = readSpreadsheetPo([
    [['Buyer','Example LLC'],['PO Number','PO-123'],['Order date','15/12/2026']],
    [['Description','','Quantity','Unit price','Amount'],['Carton 400 x 250 x 180 mm','','100 pcs','2.50','250.00']]
  ]);
  assert.equal(po.customer, 'Example LLC');
  assert.equal(po.poNumber, 'PO-123');
  assert.equal(po.lineItems.length, 1);
  assert.deepEqual([po.lineItems[0].quantity,po.lineItems[0].rate,po.lineItems[0].amount], ['100 pcs','2.50','250.00']);
});
