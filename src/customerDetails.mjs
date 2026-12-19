const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const heading = /^(?:invoice\s*to|bill\s*to|sold\s*to|buying\s*entity|buyer(?:\s*name)?|customer(?:\s*name)?|purchaser)(?:\s*[:#=-]\s*(.*))?\s*$/i;
const nextHeading = /^(?:supplier|vendor|ship\s*to|deliver\s*to|delivery\s*address|destination|terms\s+of\s+delivery)\b/i;
const contactPattern = /\b(contact(?:\s*(?:no\.?|number))?|tel(?:ephone)?\.?|phone|mobile(?:\s*(?:no\.?|number))?|cell(?:\s*(?:no\.?|number))?)\s*[:#=-]?\s*(\+?\d[\d ()-]{5,}\d)/gi;
export function buyerTrnFromText(value) {
  const text = String(value || '');
  const start = text.search(/\b(?:invoice\s*to|bill\s*to|sold\s*to|buyer|customer|purchaser)\b/i);
  if (start < 0) return '';
  const section = text.slice(start, start + 1800).split(/(?:^|\n)\s*(?:supplier|vendor|ship\s*to|deliver\s*to)\b/i)[0];
  return section.match(/\b(?:VAT\s*)?TRN(?:\s*(?:no\.?|number|#))?\s*[:#=-]?\s*(\d{10,15})\b/i)?.[1] || '';
}
// A branded PO may keep the buyer's contact information in a footer image.
// Only attribute it when its web/email domain matches the buyer's name.
export function brandedBuyerFooter(value, customer) {
  const text = String(value || '');
  const domains = [...text.matchAll(/(?:@|www\.)([a-z0-9-]+)\.[a-z]{2,}/gi)].map(m => m[1].toLowerCase());
  const nameWords = String(customer || '').toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  if (!domains.some(domain => nameWords.includes(domain))) return {};
  const phones = [
    ...[...text.matchAll(/\+\s*971(?:[\s()-]*\d){9}\b/g)].map(m => '+971' + m[0].replace(/\D/g, '').slice(3)),
    ...[...text.matchAll(/\(0\d\)(?:[\s-]*\d){7}\b/g)].map(m => {
      const digits = m[0].replace(/\D/g, '');
      return '(' + digits.slice(0, 2) + ') ' + digits.slice(2, 5) + ' ' + digits.slice(5);
    })
  ];
  const address = text.match(/\b(?:SHABRA[^\n]*?|P\.?\s*O\.?\s*BOX[^\n]*?|(?:JURF|INDUSTRIAL|WAREHOUSE|BUILDING|STREET)\b[^\n]*?)(?:U\.?\s*A\.?\s*E\.?|UNITED ARAB EMIRATES)/i)?.[0]
    ?.replace(/\bSHABRANO\b/i, 'SHABRA NO.') || '';
  return { companyContact: [...new Set(phones)].join(' / '), customerAddress: address };
}

// Header artwork may contain contact details absent from the PDF text layer.
// Require a matching buyer domain before attributing the details.
export function brandedBuyerHeader(value, customer) {
  const text = String(value || '');
  const names = String(customer || '').toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  const domains = [...text.matchAll(/(?:@|www\.)\s*([a-z0-9-]+)\.[a-z]{2,}/gi)].map(m => m[1].toLowerCase());
  if (!domains.some(domain => names.includes(domain))) return {};
  const contact = text.match(/\b(?:tel(?:ephone)?|phone)\s*[:.]?\s*(\+?[\d][\d ()-]{6,}\d)/i)?.[1]?.trim() || '';
  const address = text.match(/\bP\.?\s*O\.?\s*Box\s*[:.]?\s*\d+[^\n]*?\b(?:U\.?\s*A\.?\s*E\.?|United Arab Emirates)/i)?.[0] || '';
  const firstName = names.find(name => domains.includes(name));
  const legalName = text.split(/\n/).map(line => line.trim().match(/^([A-Z0-9 &.-]+?\b(?:L\.?L\.?C|LTD|LIMITED|INC)\.?)(?:\s|$)/)?.[1] || '')
    .find(name => firstName && name.toLowerCase().startsWith(firstName)) || '';
  return { companyContact: contact, customerAddress: address, ...(legalName ? { buyerName: legalName } : {}) };
}

// Limit the search to the buyer's section so supplier details cannot leak into it.
export function customerDetailsFromRows(rows) {
  let anchor;
  for (const row of rows) {
    const cell = row.cells.find(c => heading.test(clean(c.text)));
    if (cell) { anchor = { row, cell }; break; }
  }
  if (!anchor) return null;
  const { row: start, cell } = anchor;
  const adjacent = start.cells.filter(c => c.x > cell.x + 90).map(c => c.x);
  const right = Math.min(cell.x + 260, ...adjacent);
  const lines = [];
  const first = clean(cell.text).match(heading)?.[1];
  if (first) lines.push(first);
  for (const row of rows) {
    if (row.page !== start.page || row.y >= start.y || start.y - row.y > 140) continue;
    const parts = row.cells.filter(c => c.x >= cell.x - 5 && c.x < right - 3).map(c => clean(c.text)).filter(Boolean);
    const line = parts.join(' ').replace(/\s+:\s*/g, ': ').trim();
    if (!line) continue;
    if (nextHeading.test(line)) break;
    lines.push(line);
  }
  const combined = lines.join('\n');
  const trn = combined.match(/\b(?:VAT\s*)?TRN(?:\s*(?:no\.?|number|#))?\s*[:#=-]?\s*(\d{10,15})\b/i)?.[1] || '';
  const contacts = [...combined.matchAll(contactPattern)].map(m => m[2].replace(/\+\s*/g, '+').replace(/(\d)\s+(?=\d)/g, '$1').trim());
  const address = [];
  for (const line of lines) {
    if (/\b(?:TRN|contact|tel|telephone|phone|mobile|cell|e-?mail|fax)\b/i.test(line)) continue;
    const explicit = line.match(/^(?:customer\s+address|billing\s+address|address)\s*[:#=-]\s*(.+)/i)?.[1];
    if (explicit || /^(?:P\.?\s*O\.?\s*(?:BOX|B)\b|(?:industrial|commercial|residential)\s+area\b|emirate\s*:|country\s*:|(?:street|road|building|warehouse|floor|unit|zone)\b)/i.test(line) ||
      (address.length && /^(?:sharjah|dubai|ajman|abu dhabi|ras al khaimah|fujairah|umm al quwain|uae|united arab emirates)\s*$/i.test(line))) {
      address.push(explicit || line);
    }
  }
  return { companyTrn: trn, companyContact: [...new Set(contacts)].join(' / '), customerAddress: address.join(', ') };
}
