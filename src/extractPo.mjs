const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const key = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, '');

export function pdfRows(items) {
  const rows = [];
  for (const item of items) {
    if (!clean(item.str) || !item.transform) continue;
    const [,,,, x, y] = item.transform;
    let row = rows.find(r => Math.abs(r.y - y) < 3);
    if (!row) { row = { y, cells: [] }; rows.push(row); }
    row.cells.push({ x, width: item.width || 0, text: clean(item.str) });
  }
  return rows.sort((a,b) => b.y - a.y).map(row => ({ ...row, cells: row.cells.sort((a,b) => a.x - b.x) }));
}

export function extractPoFromPdfPages(pages) {
  const rows = pages.flatMap(page => pdfRows(page).map(row => ({ ...row, page: pages.indexOf(page) })));
  const result = { customer: '', supplier: '', poNumber: '', poDate: '', deliveryDate: '', deliveryAddress: '', paymentDays: '', companyTrn: '', supplierTrn: '', totalValue: '', tax: '', netTotal: '', lineItems: [], warnings: [] };
  const cellTexts = row => row.cells.map(c => c.text);
  const label = labels => {
    for (const row of rows) {
      const cells = row.cells;
      const index = cells.findIndex(c => labels.includes(key(c.text)));
      if (index >= 0 && cells[index + 1] && !/^(?:date|reference|status|payment terms|delivery date|po number)$/i.test(cells[index + 1].text)) return clean(cells[index + 1].text);
      for (const cell of cells) {
        const inline = cell.text.match(/^(.{2,35}?)\s*[:#]\s*(.+)$/);
        if (inline && labels.includes(key(inline[1]))) return clean(inline[2]);
      }
    }
    return '';
  };
  result.poNumber = label(['ponumber','pono','lponumber','lpono','purchaseordernumber','purchaseorderno']);
  result.poDate = label(['podate','lpodate','purchaseorderdate','date']);
  result.deliveryDate = label(['deliverydate','duedate','requiredby','shipdate']);
  result.paymentDays = label(['paymentterms','paymentterm']).match(/\b(\d{1,3})\s*days?\b/i)?.[1] || '';
  const section = rows.find(row => row.cells.some(c => key(c.text) === 'vendor') && row.cells.some(c => key(c.text) === 'deliverto'));
  if (section) {
    const vendorX = section.cells.find(c => key(c.text) === 'vendor').x;
    const deliveryX = section.cells.find(c => key(c.text) === 'deliverto').x;
    const next = rows.filter(r => r.page === section.page && r.y < section.y && r.y > section.y - 48);
    const left = next.map(r => r.cells.filter(c => c.x >= vendorX - 4 && c.x < deliveryX - 10).map(c => c.text).join(' ')).filter(Boolean);
    const right = next.map(r => r.cells.filter(c => c.x >= deliveryX - 4).map(c => c.text).join(' ')).filter(Boolean);
    result.supplier = left[0] || '';
    result.customer = (right[0] || '').split(/\s*[·|]\s*/)[0];
    result.deliveryAddress = right.find(s => /\b(?:street|industrial|road|area|ajman|sharjah|dubai|uae|emirates)\b/i.test(s) && !/^TRN\b/i.test(s)) || '';
    result.supplierTrn = left.join(' ').match(/\bTRN\s*:?\s*(\d{10,15})/i)?.[1] || '';
    result.companyTrn = right.join(' ').match(/\bTRN\s*:?\s*(\d{10,15})/i)?.[1] || '';
  }
  if (!result.customer) {
    result.customer = label(['buyer','customer','buyername','customername']);
  }
  for (const row of rows) {
    const cells = cellTexts(row);
    const first = key(cells[0]);
    const amount = cells.at(-1)?.match(/(?:[A-Z]{3}\s*)?([\d,]+\.\d{2})$/)?.[1];
    if (!amount) continue;
    if (first === 'subtotalexclvat' || first === 'subtotal' || first === 'totalvalue') result.totalValue = amount;
    if (first === 'vat' || first === 'tax') result.tax = amount;
    if (first === 'total' || first === 'nettotal' || first === 'nettotalvalue') result.netTotal = amount;
  }
  let table = null;
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const normalized = row.cells.map(c => key(c.text));
    const descIndex = normalized.findIndex(k => k.includes('description') || ['product','productname','itemname','goods'].includes(k));
    const qtyIndex = normalized.findIndex(k => ['qty','quantity','orderqty','orderedqty','orderquantity'].includes(k));
    const hasAmount = normalized.some(k => ['amount','lineamount','linetotal','total'].includes(k));
    if (descIndex >= 0 && qtyIndex >= 0 && hasAmount) {
      table = { page: row.page, y: row.y, descX: row.cells[descIndex].x, qtyX: row.cells[qtyIndex].x };
      continue;
    }
    if (!table || row.page !== table.page || row.y >= table.y) continue;
    const serial = row.cells.find(c => /^\d{1,3}$/.test(c.text) && c.x < table.descX);
    if (!serial && !row.cells.some(c => /^(?:pcs?|pieces|nos?|units?|boxes?|cartons?)$/i.test(c.text))) continue;
    const unitIndex = row.cells.findIndex(c => /^(?:pcs?|pieces|nos?|units?|boxes?|cartons?)$/i.test(c.text));
    let quantityCell, rate, unit = '';
    if (unitIndex > 0) {
      quantityCell = row.cells[unitIndex - 1];
      rate = row.cells[unitIndex + 1]?.text || '';
      unit = row.cells[unitIndex].text;
    } else {
      result.warnings.push('A product row has no unit column. Confirm quantity and price against the PO.');
      const numeric = row.cells.filter(c => c.x > table.descX + 30 && /^[\d,]+(?:\.\d+)?$/.test(c.text));
      if (numeric.length < 3) continue;
      quantityCell = numeric[0]; rate = numeric[1].text;
    }
    const quantity = quantityCell.text;
    const amount = row.cells.at(-1)?.text || '';
    if (!/^[\d,]+(?:\.\d+)?$/.test(quantity) || !/^[\d,]+(?:\.\d+)?$/.test(rate) || !/^[\d,]+\.\d+$/.test(amount)) continue;
    const parts = row.cells.filter(c => c.x >= table.descX - 3 && c.x < quantityCell.x - 3).map(c => c.text);
    for (let j = index + 1; j < rows.length; j++) {
      const next = rows[j];
      if (next.page !== row.page || row.y - next.y > 55 || next.cells.some(c => c.x < table.descX && /^\d{1,3}$/.test(c.text))) break;
      const extra = next.cells.filter(c => c.x >= table.descX - 3 && c.x < quantityCell.x - 3).map(c => c.text);
      if (extra.length) parts.push(...extra);
    }
    const itemCode = parts.find(p => /^[A-Z]{1,8}-\d{2,}$/i.test(p)) || '';
    const description = parts.filter(p => p !== itemCode).join(' ');
    const size = description.match(/\b\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*(?:mm)?\b/i)?.[0] || '';
    const board = [description.match(/\b\d+\s*[- ]?ply\b/i)?.[0], description.match(/\b(?:brown|white)\b/i)?.[0],
      description.match(/\b(?:[A-Z]{1,2}\s*[- ]?flute|[ABC]\s*\+\s*[ABC])\b/i)?.[0]].filter(Boolean).join(', ');
    result.lineItems.push({ itemCode, description, size: size ? size.replace(/\s*([x×*])\s*/gi, ' × ').replace(/\s*mm$/i, '').trim() + ' mm' : '',
      board, quantity: [quantity, unit].filter(Boolean).join(' '), rate, amount,
      production: { paperColor: description.match(/\b(brown|white)\b/i)?.[1] || '',
        printing: description.match(/\b(?:[A-Z0-9-]+\s+)?printed(?:\s+(?:carton|ctn))?\b/i)?.[0] || '' } });
  }
  return result.lineItems.length || result.poNumber || result.customer ? result : null;
}
