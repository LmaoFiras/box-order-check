import { dimensionTriple } from './dimensions.mjs';

// Layout-independent field vocabulary. The same rules apply to every issuer.
const clean = v => String(v ?? '').replace(/[٠-٩۰-۹]/g, c =>
  String(c.charCodeAt(0) - (c >= '۰' ? 1776 : 1632))).replace(/\s+/g, ' ').trim();
const key = v => clean(v).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const currency = /\b(AED|USD|EUR|GBP|SAR|QAR|OMR|KWD|BHD|INR)\b/i;
const unit = /^(?:pcs?\.?|pieces?|nos?\.?|units?|ea|each|boxes?|cartons?|ctns?\.?|sets?|sheets?|kg|m[²2])$/i;
const datePattern = /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/. -]\d{1,2}[/. -]\d{2,4}|\d{1,2}[- ](?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[- ,]+\d{4})\b/i;
const date = v => clean(v).match(datePattern)?.[0] || '';
const legal = /\b(?:L\.?L\.?C\.?|LTD\.?|LIMITED|INC\.?|FZE|FZCO|FZ-LLC|PLC|CORP(?:ORATION)?\.?|GMBH|PVT\.?\s+LTD\.?)\b/i;
const labels = {
  customer: /^(?:buyer(?:name)?|buyingentity|customer(?:name)?|purchaser|billto|billedto|invoiceto|soldto|buyercompany|المشتري|العميل)$/,
  supplier: /^(?:supplier(?:name)?|vendor(?:name)?|seller|soldby|remitto|to|المورد)$/,
  poNumber: /^(?:ponumber|pono|lponumber|lpono|purchaseordernumber|purchaseorderno|documentnumber|documentno|ordernumber|orderno|رقمالطلب)$/,
  poDate: /^(?:podate|lpodate|purchaseorderdate|documentdate|orderdate|issued|issuedon|date|تاريخالطلب)$/,
  deliveryDate: /^(?:deliverydate|deliverby|deliveryby|requireddate|required|requesteddate|duedate|due|dueon|shipdate|تاريختسليم)$/,
  deliveryAddress: /^(?:deliveryaddress|deliverylocation|shipto|shiptoplant|deliverto|destination)$/,
  customerAddress: /^(?:customeraddress|buyeraddress|billingaddress|registeredaddress|billtoaddress)$/,
  companyTrn: /^(?:trn|buyertrn|customertrn|taxregistrationnumber|vatnumber|vatno)$/,
  supplierTrn: /^(?:suppliertrn|vendortrn|sellertrn)$/,
  companyContact: /^(?:contact|contactnumber|contactno|telephone|tel|telno|phone|mobile|buyercontact|customercontact)$/,
  paymentDays: /^(?:payment|paymentterms|paymentterm|termsofpayment|terms)$/,
  currency: /^(?:currency|currencycode)$/,
};
const headings = {
  code: /^(?:itemcode|productcode|stockcode|material|materialcode|sku|drawingref|drawingreference|partno|partnumber|رقمالصنف)$/,
  description: /^(?:description.*|product(?:name|description)?|shorttext|itemdescription|itemname|goods(?:description)?|details|construction(?:and)?marking|الصنف|الوصف)$/,
  size: /^(?:(?:internal|external|outer|outside|box|po)?(?:size|dimensions?)(?:mm|cm)?|المقاسات)$/,
  length: /^(?:(?:box|outer|outside|internal)?length|l)(?:mm|cm)?$/,
  width: /^(?:(?:box|outer|outside|internal)?width|w)(?:mm|cm)?$/,
  height: /^(?:(?:box|outer|outside|internal)?height|h)(?:mm|cm)?$/,
  board: /^(?:board(?:specification)?|wall(?:and)?flute|materialspecification)$/,
  flute: /^flute$/,
  ply: /^(?:ply|plycount)$/,
  joint: /^(?:joint|join|joining|jointtype)$/,
  printing: /^(?:printing|printspecification|printdetails)$/,
  paperColor: /^(?:papercolou?r|boardcolou?r)$/,
  paperCombination: /^(?:papercombination|papercomb)$/,
  colorCount: /^(?:numberofcolou?rs|colou?rcount|noofcolou?rs)$/,
  sheetWidth: /^sheetwidth(?:mm|cm)?$/,
  sheetLength: /^sheetlength(?:mm|cm)?$/,
  score1: /^(?:scoringsize1|score1)(?:mm|cm)?$/,
  score2: /^(?:scoringsize2|score2)(?:mm|cm)?$/,
  score3: /^(?:scoringsize3|score3)(?:mm|cm)?$/,
  deliveryMode: /^(?:deliverymode|transportmode)$/,
  qty: /^(?:qty|quantity|orderqty|orderedqty|orderquantity|requestedqty|quantities)(?:pcs|nos|units)?$|^الكمية$/,
  unit: /^(?:uom|unit|units|unitofmeasure|وحدةالقياس)$/,
  rate: /^(?:rate|unitrate|unitprice|price|priceperunit|netprice|unitcost|costperunit|(?:aed|usd|eur|sar|qar)per(?:pc|pcs|unit|each)|(?:aed|usd|eur|sar|qar)pc)(?:aed|usd|eur|sar|qar)?$|^السعر$/,
  amount: /^(?:amount|lineamount|linetotal|total|netvalue|extended|extendedprice|linevalue|linetotalvalue)(?:aed|usd|eur|sar|qar)?$|^المبلغ$/,
  date: /^(?:deliverydate|duedate|requireddate|requesteddate|datereq|dueon)$/,
  serial: /^(?:|no|sno|srno|slno|item|line|lineno|number)$/,
};
function role(text) {
  const k = key(text);
  for (const [name, pattern] of Object.entries(headings)) if (pattern.test(k)) return name;
  return '';
}
function labelRole(text) {
  const k = key(text);
  for (const [name, pattern] of Object.entries(labels)) if (pattern.test(k)) return name;
  return '';
}
function numeric(text, quantity = false) {
  let s = clean(text).replace(new RegExp('^(?:' + currency.source + ')\\s*|\\s*(?:' + currency.source + ')$', 'i'), '').trim();
  if (quantity) s = s.replace(/\s*(?:pcs?\.?|pieces?|nos?\.?|units?|ea|each|boxes?|cartons?|ctns?\.?|sets?|sheets?|kg)$/i, '').trim();
  if (!/^\d[\d,.\s]*$/.test(s) || date(s)) return '';
  s = s.replace(/\s/g, '');
  if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(s)) return '';
  return s;
}
function columnsFor(row) {
  const cols = row.cells.map(c => ({ ...c, role: role(c.text) }));
  if (!cols.some(c => ['description','size','code','length'].includes(c.role))) {
    const item = cols.find(c => key(c.text) === 'item');
    if (item) item.role = 'description';
  }
  if (!cols.some(c => c.role === 'qty')) {
    const units = cols.find(c => key(c.text) === 'units');
    if (units && cols.some(c => ['rate', 'amount'].includes(c.role))) units.role = 'qty';
  }
  const roles = new Set(cols.map(c => c.role).filter(Boolean));
  if (!roles.has('qty') || !['description','size','code','length'].some(r => roles.has(r)) ||
      (!roles.has('rate') && !roles.has('amount') && !(roles.has('description') && (roles.has('size') || roles.has('length'))))) return null;
  return cols;
}
function tableHeaders(rows) {
  const headers = new Map();
  for (const [i, row] of rows.entries()) {
    let cols = columnsFor(row);
    const prev = rows[i - 1];
    if (!cols && prev && prev.page === row.page && prev.y - row.y > 0 && prev.y - row.y < 20) {
      const merged = prev.cells.map(c => ({ ...c }));
      for (const c of row.cells) {
        const at = merged.find(p => Math.abs(p.x - c.x) < 15);
        if (at) at.text = at.text + ' ' + c.text;
        else merged.push({ ...c });
      }
      cols = columnsFor({ cells:merged.sort((a,b) => a.x - b.x) });
    }
    if (cols) headers.set(i, cols);
  }
  return headers;
}
function cellsByRole(row, columns) {
  const found = {};
  for (const cell of row.cells) {
    // Column starts are more reliable than centers for right-aligned numbers.
    let column = null;
    for (const c of columns) if (cell.x >= c.x - 7) column = c;
    // Right-aligned numbers may start to the left of their heading.
    if (/^(?:[A-Z]{3}\s*)?[\d,.]+(?:\s*(?:pcs?|nos?|ea|units?))?$/i.test(cell.text)) {
      const aligned = columns.filter(c => ['qty','rate','amount','length','width','height'].includes(c.role) &&
        cell.x < c.x - 7 && Math.abs(cell.x + cell.width - (c.x + c.width)) < 14)
        .sort((a,b) => Math.abs(cell.x + cell.width - a.x - a.width) - Math.abs(cell.x + cell.width - b.x - b.width))[0];
      if (aligned) column = aligned;
    }
    if (column?.role) found[column.role] = [found[column.role], cell.text].filter(Boolean).join(' ');
  }
  return found;
}
function sizeFrom(value, heading = '', allowUnknown = false) {
  const parsed = dimensionTriple(value);
  if (parsed && (parsed.unit || /\b(?:mm|cm)\b/i.test(heading) || allowUnknown)) {
    if (!parsed.unit && /\bcm\b/i.test(heading)) return parsed.values.map(n => n * 10).join(' × ') + ' mm';
    return parsed.size;
  }
  return '';
}
function normalizeLabelValue(name, value) {
  const s = clean(value).replace(/^[\s:#=|]+/, '');
  if (!s) return '';
  if (name === 'poDate' || name === 'deliveryDate') return date(s);
  if (name === 'companyTrn' || name === 'supplierTrn') return s.match(/\b\d{10,15}\b/)?.[0] || '';
  if (name === 'companyContact') return s.match(/\+?\d[\d ()-]{5,}\d/)?.[0] || '';
  if (name === 'paymentDays') return s.match(/\b(?:net\s*)?(\d{1,3})\s*days?\b/i)?.[1] || s.match(/\bnet\s*(\d{1,3})\b/i)?.[1] || '';
  if (name === 'currency') return s.match(currency)?.[1]?.toUpperCase() || '';
  if (name === 'poNumber') return idToken(s);
  return s;
}
function idToken(value) {
  const s = clean(value);
  if (date(s) === s) return '';
  return (s.match(/[A-Z0-9][A-Z0-9/_-]*\d[A-Z0-9/_-]*/gi) || [])
    .find(t => !date(t) && !/^\d+[.,]\d+$/.test(t)) || '';
}
function readMetadata(rows, tableStart) {
  const out = { customer:'', supplier:'', poNumber:'', poDate:'', deliveryDate:'', deliveryAddress:'',
    customerAddress:'', companyContact:'', companyTrn:'', supplierTrn:'', paymentDays:'', currency:'',
    totalValue:'', tax:'', netTotal:'', warnings:[] };
  const headerRows = rows.filter(r => !tableStart || r.page < tableStart.page ||
    (r.page === tableStart.page && r.y > tableStart.y));
  const labelCell = cell => {
    const inline = clean(cell.text).match(/^(.{2,45}?)\s*[:#=]\s*(.*)$/);
    if (inline && labelRole(inline[1])) return { name:labelRole(inline[1]), value:inline[2] };
    const name = labelRole(cell.text);
    if (name) return { name, value:'' };
    // Vendor numbers commonly appear beside the vendor heading.
    if (/^vendor\s+[\d-]+$/i.test(cell.text)) return { name:'supplier', value:'' };
    return null;
  };
  const sectionFor = (row, cell) => {
    const anchors = headerRows.filter(r => r.page === row.page && r.y >= row.y && r.y - row.y < 150)
      .flatMap(r => r.cells.map(c => ({ ...c, y:r.y, name:labelCell(c)?.name })))
      .filter(c => ['customer','supplier'].includes(c.name) && Math.abs(c.x - cell.x) < 24)
      .sort((a,b) => a.y - b.y);
    return anchors[0]?.name || '';
  };
  for (const row of headerRows) {
    for (const [index, cell] of row.cells.entries()) {
      const label = labelCell(cell);
      if (!label || out[label.name]) continue;
      const section = sectionFor(row, cell);
      if (['companyTrn','companyContact'].includes(label.name) &&
          !/^(?:buyer|customer)/i.test(key(cell.text)) && section !== 'customer') continue;
      let value = normalizeLabelValue(label.name, label.value);
      if (!value && !label.value) {
        const next = row.cells[index + 1];
        if (next && !labelCell(next) && next.x - cell.x < 180) value = normalizeLabelValue(label.name, next.text);
        if (!value) {
          const below = headerRows.filter(r => r.page === row.page && r.y < row.y && row.y - r.y <= 26);
          const aligned = below.flatMap(r => r.cells).find(c => Math.abs(c.x - cell.x) < 18 && !labelCell(c));
          if (aligned) value = normalizeLabelValue(label.name, aligned.text);
        }
      }
      if (value) out[label.name] = value;
    }
  }
  // A tax number in the supplier panel must never populate the buyer record.
  for (const row of headerRows) {
    for (const cell of row.cells) {
      const inline = cell.text.match(/^(?:VAT\s*)?TRN\s*[:#=-]?\s*(\d{10,15})\b/i);
      if (!inline) continue;
      const section = sectionFor(row, cell);
      if (section === 'customer') out.companyTrn ||= inline[1];
      if (section === 'supplier') out.supplierTrn ||= inline[1];
    }
  }
  const title = /\b(?:local\s+)?(?:purchase\s+order|lpo|p\.?o\.?)\b/i;
  for (const row of headerRows) {
    for (const [index, cell] of row.cells.entries()) {
      if (!title.test(cell.text)) continue;
      const match = clean(cell.text).match(title);
      const after = clean(cell.text).slice((match.index || 0) + match[0].length).replace(/^\s*(?:no\.?|number|#|:)?\s*/i, '');
      out.poNumber ||= idToken(after);
      if (!out.poNumber) {
        const next = row.cells[index + 1];
        if (next && !labelCell(next)) out.poNumber = idToken(next.text);
      }
      if (!out.poNumber) {
        const nextRows = headerRows.filter(r => r.page === row.page && r.y < row.y && row.y - r.y < 36);
        for (const next of nextRows.flatMap(r => r.cells)) {
          const token = idToken(next.text);
          if (token && (next.x > cell.x + 50 || Math.abs(next.x - cell.x) < 20)) {
            out.poNumber = token;
            out.poDate ||= date(next.text);
            break;
          }
        }
      }
    }
  }
  if (!out.customer) {
    const candidates = headerRows.filter(r => r.page === 0).flatMap(r => r.cells.map(c => ({ ...c, row:r })))
      .filter(c => legal.test(c.text) && !/^(?:to|for|supplier|vendor)\s*[:#]/i.test(c.text) &&
        !/\b(?:supplier|vendor)\b/i.test(c.text) && key(c.text) !== key(out.supplier));
    const first = candidates[0];
    if (first) {
      const previous = headerRows.find(r => r.page === first.row.page && r.y > first.row.y &&
        r.y - first.row.y < 30 && r.cells.length === 1 && Math.abs(r.cells[0].x - first.x) < 8 &&
        /^[A-Z][A-Z &.-]{2,}$/.test(r.cells[0].text) && !title.test(r.cells[0].text));
      out.customer = [previous?.cells[0].text, first.text.split(/\s*\|\s*/)[0]].filter(Boolean).join(' ');
    }
  }
  if (key(out.customer) === key(out.supplier)) out.customer = '';
  for (const row of rows) {
    const text = row.cells.map(c => c.text).join(' ');
    out.currency ||= text.match(currency)?.[1]?.toUpperCase() || '';
    for (const [index, cell] of row.cells.entries()) {
      const label = key(cell.text);
      const amount = row.cells.slice(index + 1).map(c => numeric(c.text)).find(Boolean);
      if (!amount) continue;
      if (/^(?:subtotal.*|totalvalue|netordervalue|merchandisetotal|materialvalue|ordervalueexcludingvat|ordervalue)$/.test(label)) out.totalValue ||= amount;
      if (/^(?:vat.*|tax.*|inputtax.*)$/.test(label)) out.tax ||= amount;
      if (/^(?:grandtotal|nettotal|ordertotal|totalorderamount|grossvalue|pocommitment|total)$/.test(label)) out.netTotal ||= amount;
    }
    const delivery = text.match(/^(?:delivery|deliver)\s*:\s*(.+)$/i);
    if (delivery) {
      out.deliveryDate ||= date(delivery[1]);
      if (out.deliveryDate) out.deliveryAddress ||= delivery[1].replace(datePattern, '').replace(/^\s*(?:at|to)\s*|\.\s*$/gi, '').trim();
    }
    const pay = text.match(/^(?:payment|terms)\s*:\s*(.+)$/i);
    if (pay) out.paymentDays ||= normalizeLabelValue('paymentDays', pay[1]);
  }
  return out;
}

function readTables(rows, headers) {
  const items = [], dates = [], assumedUnits = [];
  let columns = null, header = null;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], candidate = headers.get(i);
    if (candidate) { columns = candidate; header = row; continue; }
    if (!columns || row.page < header.page || (row.page === header.page && row.y >= header.y)) continue;
    if (row.cells.some(c => /^(?:subtotal|grand total|net total|net order value|order total|gross value|total value|material value)\b/i.test(c.text))) {
      columns = null; continue;
    }
    const values = cellsByRole(row, columns);
    const q = numeric(values.qty, true);
    if (!q || !(values.description || values.size || values.code || values.length)) continue;
    if (/^(?:total|subtotal|vat|tax|netvalue|grossvalue)/i.test(values.description || '')) continue;
    const parts = [values.description || ''];
    // Append only nearby continuation lines in the description column.
    let lastY = row.y;
    for (let j = i + 1; j < rows.length; j++) {
      const next = rows[j];
      if (next.page !== row.page || lastY - next.y > 18 || headers.has(j)) break;
      const extra = cellsByRole(next, columns);
      if (!extra.description || extra.qty || extra.code || extra.amount || extra.rate ||
          /^(?:total|subtotal|vat|tax|notes|terms|delivery)/i.test(extra.description)) break;
      parts.push(extra.description);
      lastY = next.y;
    }
    const description = parts.filter(Boolean).join(' ') || values.code || '';
    const sizeCol = columns.find(c => c.role === 'size');
    let size = sizeFrom(values.size || '', sizeCol?.text) || sizeFrom(description);
    let assumed = false;
    if (!size && values.size) {
      size = sizeFrom(values.size, '', true);
      assumed = Boolean(size);
    }
    const dimensionRoles = ['length','width','height'];
    if (!size && dimensionRoles.every(r => numeric(values[r]))) {
      const dimensionColumns = dimensionRoles.map(r => columns.find(c => c.role === r));
      assumed = dimensionColumns.some(c => !/\b(?:mm|cm)\b/i.test(c?.text || ''));
      size = dimensionRoles.map((r,i) => Number(numeric(values[r])) * (/\bcm\b/i.test(dimensionColumns[i]?.text || '') ? 10 : 1)).join(' × ') + ' mm';
    }
    if (assumed) assumedUnits.push(items.length);
    const board = values.board || description.match(/\b\d+\s*[- ]?ply\b/i)?.[0] ||
      (/^\d{1,2}$/.test(values.ply || '') ? values.ply + ' ply' : '');
    const suffix = clean(values.qty).match(/(?:^|[\d,.]\s*)(pcs?\.?|pieces?|nos?\.?|units?|ea|each|boxes?|cartons?|ctns?\.?|sets?|sheets?|kg)$/i)?.[1] || '';
    const u = unit.test(values.unit || '') ? values.unit : suffix;
    if (date(values.date)) dates.push(date(values.date));
    const evidenceLabels = { flute:'Flute', ply:'Ply', joint:'Joint', printing:'Printing', paperColor:'Paper colour',
      paperCombination:'Paper combination', colorCount:'Number of colours', sheetWidth:'Sheet width',
      sheetLength:'Sheet length', score1:'Scoring size 1', score2:'Scoring size 2', score3:'Scoring size 3',
      deliveryMode:'Delivery mode' };
    const evidence = Object.entries(evidenceLabels).filter(([field]) => values[field]).map(([field,label]) => {
      let value = values[field];
      const heading = columns.find(c => c.role === field)?.text || '';
      if (/^(?:sheetWidth|sheetLength|score[123])$/.test(field) && /^\d+(?:\.\d+)?$/.test(value)) {
        const units = heading.match(/\b(mm|cm)\b/i)?.[1];
        if (units) value += ' ' + units;
      }
      return label + ': ' + value;
    }).join(' | ');
    items.push({ itemCode:values.code || '', description, size, board,
      quantity:[q, u].filter(Boolean).join(' '), rate:numeric(values.rate), amount:numeric(values.amount),
      ...(evidence ? { sourceEvidence:evidence } : {}) });
  }
  return { items, dates, assumedUnits };
}

// Read labeled product paragraphs when a PO has no table.
function readBlocks(rows) {
  const items = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], text = row.cells.map(c => c.text).join(' ');
    const start = text.match(/^\d{1,3}[.)]\s+(.+)$/) ||
      text.match(/^(?:item|product|line)\s+\d+\s*[:.)-]\s*(.+)$/i) ||
      text.match(/^(?:product(?:\s+description)?|description(?:\s+of\s+goods)?|item\s+description)\s*[:=]\s*(.+)$/i);
    if (!start) continue;
    const block = [start[1]];
    let j = i + 1;
    for (; j < rows.length && j < i + 12 && rows[j].page === row.page && row.y - rows[j].y < 180; j++) {
      const t = rows[j].cells.map(c => c.text).join(' ');
      if (/^\d{1,3}[.)]\s|^(?:item|product|line)\s+\d+\s*[:.)-]|^(?:product(?:\s+description)?|description(?:\s+of\s+goods)?|item\s+description)\s*[:=]/i.test(t)) break;
      block.push(t);
      if (/\b(?:quantity|qty)\s*[:=]/i.test(t)) break;
    }
    const body = block.join(' ');
    const quantity = body.match(/\b(?:quantity|qty)\s*[:=]\s*([\d,]+(?:\.\d+)?)\s*(pcs?\.?|pieces?|nos?\.?|units?|ea|each|boxes?|cartons?|sets?|sheets?|kg)?/i);
    if (!quantity) continue;
    const code = start[1].match(/^([A-Z0-9][A-Z0-9/_-]*\d[A-Z0-9/_-]*)\s*[-–:]\s*(.+)$/i);
    const separateCode = body.match(/\b(?:item\s+code|sku|part\s+(?:no|number))\s*[:=]\s*([A-Z0-9/_-]+)/i)?.[1] || '';
    const description = code ? code[2] : start[1];
    const rate = body.match(/(?:@|\b(?:unit\s+(?:price|cost)|rate|price)\s*[:=])\s*(?:[A-Z]{3}\s*)?([\d,]+(?:\.\d+)?)/i)?.[1] || '';
    const amounts = [...body.matchAll(/\b(?:AED|USD|EUR|SAR|QAR|OMR|KWD|BHD)\s+([\d,]+\.\d{2})\b/gi)].map(m => m[1]);
    const amount = amounts.length > 1 ? amounts.at(-1) : body.match(/\b(?:amount|line\s+total)\s*[:=]\s*([\d,]+(?:\.\d+)?)/i)?.[1] || '';
    items.push({ itemCode:code?.[1] || separateCode, description, size:sizeFrom(body),
      board:body.match(/\b\d+\s*[- ]?ply\b/i)?.[0] || '',
      quantity:[numeric(quantity[1], true), quantity[2]].filter(Boolean).join(' '),
      rate:numeric(rate), amount:numeric(amount), sourceEvidence:block.slice(1).join(' | ') });
  }
  return items;
}

// Plain text, CSV and OCR output sometimes lose PDF coordinates. Delimited
// columns and labeled paragraphs still carry useful field relationships.
export function readSemanticText(text) {
  const rows = String(text || '').split(/\r?\n/).filter(line => line.trim()).map((line, i) => {
    const cells = line.trim().split(/\s*\|\s*|\t+| {2,}/)
      .map((value, col) => ({ x:col * 100, width:Math.min(95, value.length * 4), text:clean(value) }))
      .filter(c => c.text);
    return { page:0, y:100000 - i * 12, cells };
  });
  const result = readSemanticPo(rows);
  if (result.lineItems.length) return result;
  // For unseparated table rows, require a recognizable header and matching
  // quantity, rate and amount arithmetic before accepting a row.
  const lines = String(text || '').split(/\r?\n/);
  const header = lines.findIndex(s => /\b(?:description|product|goods|item)\b/i.test(s) &&
    /\b(?:qty|quantity|units)\b/i.test(s) && /\b(?:amount|total|value|extended)\b/i.test(s) &&
    /\b(?:rate|price|cost)\b/i.test(s));
  if (header < 0) return result;
  for (const line of lines.slice(header + 1)) {
    const match = clean(line).match(/^(.+?)\s+([\d,]+(?:\.\d+)?)\s*(pcs?\.?|pieces?|nos?\.?|units?|ea|each|boxes?|cartons?|sets?|sheets?|kg)?\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)$/i);
    if (!match) continue;
    const [q, rate, amount] = [match[2], match[4], match[5]].map(s => Number(s.replace(/,/g, '')));
    if (!q || !rate || Math.abs(q * rate - amount) > Math.max(0.05, amount * 0.001)) continue;
    const description = match[1].replace(/^\d{1,3}[.)]?\s+/, '');
    result.lineItems.push({ itemCode:'', description, size:sizeFrom(description),
      board:description.match(/\b\d+\s*[- ]?ply\b/i)?.[0] || '',
      quantity:[numeric(match[2], true), match[3]].filter(Boolean).join(' '),
      rate:numeric(match[4]), amount:numeric(match[5]) });
  }
  return result;
}

export function readSemanticPo(rows) {
  const headers = tableHeaders(rows);
  const tableStart = rows[headers.keys().next().value];
  const table = readTables(rows, headers);
  const lineItems = table.items.length ? table.items : readBlocks(rows);
  const result = readMetadata(rows, tableStart);
  if (!result.deliveryDate && new Set(table.dates).size === 1) result.deliveryDate = table.dates[0];
  for (const index of table.assumedUnits) result.warnings.push('Line ' + (index + 1) + ': confirm the dimension units shown on the PO.');
  for (const [index, item] of lineItems.entries()) {
    if (!item.size) {
      const assumed = sizeFrom(item.description, '', true);
      if (assumed) {
        item.size = assumed;
        result.warnings.push('Line ' + (index + 1) + ': confirm the dimension units shown on the PO.');
      }
    }
  }
  result.lineItems = lineItems;
  return result;
}

// This ranks competing local readings. It is a completeness and consistency
// score, and does not estimate OCR accuracy.
export function readingScore(po = {}, lines = po.lineItems || []) {
  const number = value => {
    const m = clean(value).match(/^([\d,]+(?:\.\d+)?)/);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  };
  let score = ['customer','poNumber','poDate','deliveryDate','currency'].filter(k => po[k]).length * 2;
  let sum = 0, priced = 0;
  for (const line of lines) {
    if (!line.description && !line.itemCode) continue;
    score += ['description','itemCode','size','board','quantity','rate','amount'].filter(k => line[k]).length;
    const q = number(line.quantity), r = number(line.rate), a = number(line.amount);
    if (q > 0 && r !== null && a !== null) {
      const match = Math.abs(q * r - a) <= Math.max(0.05, a * 0.001);
      score += match ? 4 : -5;
      sum += a; priced++;
    }
  }
  const total = number(po.totalValue);
  if (total !== null && priced === lines.length && priced > 0) {
    score += Math.abs(sum - total) <= Math.max(0.05, total * 0.001) ? 12 : -8;
  }
  return score;
}
