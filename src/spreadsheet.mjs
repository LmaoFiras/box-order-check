import { readSemanticPo, readingScore } from './semanticPo.mjs';

// Parse quoted fields, including embedded line breaks and escaped quotes.
export function csvRows(text) {
  const input = String(text || '').replace(/^\uFEFF/, '');
  const first = input.split(/\r?\n/).slice(0, 10).join('\n');
  const count = char => {
    let quoted = false, n = 0;
    for (let i = 0; i < first.length; i++) {
      if (first[i] === '"') quoted = !quoted;
      else if (!quoted && first[i] === char) n++;
    }
    return n;
  };
  const delimiter = [',',';','\t'].sort((a,b) => count(b) - count(a))[0];
  const rows = [], row = [];
  let value = '', quoted = false;
  const field = () => { row.push(value.replace(/\s+/g, ' ').trim()); value = ''; };
  const line = () => { field(); if (row.some(Boolean)) rows.push([...row]); row.length = 0; };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '"') {
      if (quoted && input[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && c === delimiter) field();
    else if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && input[i + 1] === '\n') i++;
      line();
    } else value += c;
  }
  if (value || row.length) line();
  return rows;
}

export function excelDateStyle(id, format = '') {
  if ([14,15,16,17,22,27,28,29,30,31,32,33,34,35,36,50,51,52,53,54,55,56,57,58].includes(Number(id))) return true;
  const cleaned = String(format).replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
  return /y{2,4}/i.test(cleaned) || /d{1,4}.*m{1,4}|m{1,4}.*d{1,4}/i.test(cleaned);
}

export function excelDate(value, date1904 = false) {
  const n = Number(value);
  if (!String(value).trim() || !Number.isFinite(n) || n < 0 || n > 2958465) return String(value || '');
  const epoch = date1904 ? Date.UTC(1904,0,1) : Date.UTC(1899,11,30);
  const d = new Date(epoch + Math.floor(n) * 86400000);
  return d.toISOString().slice(0,10);
}

export function readSpreadsheetPo(sheets) {
  const readings = sheets.map(sheet => {
    const rows = sheet.map((row,i) => ({ page:0, y:100000 - i * 12,
      cells:row.map((v,j) => ({ x:j * 100, width:Math.min(95, String(v || '').length * 4), text:String(v ?? '').trim() }))
        .filter(c => c.text) })).filter(row => row.cells.length);
    return readSemanticPo(rows);
  }).sort((a,b) => readingScore(b) - readingScore(a));
  const best = { ...(readings[0] || {}), lineItems:[...(readings[0]?.lineItems || [])],
    warnings:[...(readings[0]?.warnings || [])] };
  const lineKey = line => [line.itemCode || line.description, line.size, line.quantity, line.rate, line.amount]
    .map(v => String(v || '').toLowerCase().replace(/[\s,]/g, '')).join('|');
  const seen = new Set(best.lineItems.map(lineKey));
  for (const other of readings.slice(1)) {
    if (best.poNumber && other.poNumber && best.poNumber.toUpperCase() !== other.poNumber.toUpperCase()) {
      best.warnings.push('This workbook contains different PO numbers. Verify which sheet belongs to this order.');
      continue;
    }
    for (const [field, value] of Object.entries(other)) {
      if (!['lineItems','warnings'].includes(field) && !best[field] && value) best[field] = value;
    }
    if (best.poNumber && other.poNumber && best.poNumber.toUpperCase() === other.poNumber.toUpperCase()) {
      for (const line of other.lineItems) if (!seen.has(lineKey(line))) { best.lineItems.push(line); seen.add(lineKey(line)); }
    } else if (other.lineItems.length && !best.lineItems.length) {
      best.lineItems = [...other.lineItems];
    } else if (other.lineItems.some(line => !seen.has(lineKey(line)))) {
      best.warnings.push('Additional product rows were found on another worksheet. Verify the workbook sheets.');
    }
  }
  best.warnings = [...new Set(best.warnings)];
  return best;
}
