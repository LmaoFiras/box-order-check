import { deliveryIso, dubaiDate } from './deliveryDates.mjs';

export const currencyCodes = /\b(AED|USD|EUR|GBP|SAR|QAR|OMR|KWD|BHD|INR)\b/gi;
export function currencyFrom(value) {
  const codes = [...new Set(String(value || '').match(currencyCodes)?.map(code => code.toUpperCase()) || [])];
  return codes.length === 1 ? codes[0] : '';
}
export const currencyDigits = code => ['KWD','OMR','BHD'].includes(code) ? 3 : 2;
// Amounts are stored as integer minor units, including three-decimal currencies.
export function moneyCents(value, currency = '') {
  const text = String(value ?? '').replace(currencyCodes, '').trim();
  const digits = currencyDigits(currency || currencyFrom(value));
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,3})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.replaceAll(',', '').split('.');
  if (fraction.length > digits) return null;
  const cents = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits,'0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
// Calculate a missing line amount from an unambiguous quantity and unit rate.
export function extendedLineCents(quantity, rate, currency = '') {
  const number = '(?:\\d+|\\d{1,3}(?:,\\d{3})+)(?:\\.\\d{1,6})?';
  const quantityMatch = String(quantity ?? '').trim().match(new RegExp('^(' + number + ')(?:\\s*(?:pcs|pieces?|units?|nos?\\.?))?$', 'i'));
  const rateText = String(rate ?? '').replace(currencyCodes,'').trim();
  const rateMatch = rateText.match(new RegExp('^(' + number + ')$'));
  if (!quantityMatch || !rateMatch) return null;
  const parts = value => {
    const [whole, fraction = ''] = value.replaceAll(',','').split('.');
    return [BigInt(whole + fraction), 10n ** BigInt(fraction.length)];
  };
  const [q, qs] = parts(quantityMatch[1]), [r, rs] = parts(rateMatch[1]);
  const scale = 10n ** BigInt(currencyDigits(currency || currencyFrom(rate)));
  const divisor = qs * rs;
  const cents = (q * r * scale + divisor / 2n) / divisor;
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}
export function paymentDue(date, days) {
  const iso = deliveryIso(date);
  if (!iso || !/^\d{1,4}$/.test(String(days ?? ''))) return '';
  const result = new Date(iso + 'T00:00:00Z');
  result.setUTCDate(result.getUTCDate() + Number(days));
  return result.toISOString().slice(0,10);
}

// Recognize only explicit milestones in a PO's payment terms.
export function parsePaymentTerms(value) {
  const text = String(value || '').replace(/\s+/g,' ').trim();
  if (!text) return null;
  const after = text.match(/\b(\d{1,4})\s*(?:calendar\s+)?days?\s+(?:after|from|of|following)\s+(?:the\s+)?delivery\b/i);
  const invoice = text.match(/\b(\d{1,4})\s*(?:calendar\s+)?days?\s+(?:after|from|of|following)\s+(?:the\s+)?invoice\b/i);
  const delivery = /\b(?:on|upon|at|on\s+receipt\s+of)\s+(?:the\s+)?delivery\b/i.test(text);
  const advance = /\b(?:advance|deposit|down payment|(?:on|upon|with|on\s+placement\s+of)\s+(?:the\s+)?order)\b/i.test(text);
  const percentages = [...text.matchAll(/(\d{1,3}(?:\.\d{1,2})?)\s*%/g)].map(m=>Number(m[1]));
  if (advance && percentages.length && percentages[0]>0 && percentages[0]<100 && (after || delivery)) {
    if (percentages.length>2 || percentages.length===2 && Math.abs(percentages[0]+percentages[1]-100)>.001) return null;
    return {termsType:'split',depositPercent:String(percentages[0]),balanceTiming:after?'after-delivery':'delivery',termsDays:after?.[1] || ''};
  }
  if (percentages.some(p=>p!==100)) return null;
  if (invoice) return {termsType:'invoice',termsDays:invoice[1]};
  if (after) return {termsType:'after-delivery',termsDays:after[1]};
  if (delivery) return {termsType:'delivery',termsDays:''};
  if (advance) return {termsType:'order',termsDays:''};
  return null;
}

export const paymentTermsTypes = ['unspecified','invoice','order','delivery','after-delivery','split'];
export function paymentSchedule(record = {}, context = {}) {
  const type = record.termsType || 'invoice';
  if (type === 'unspecified') return [];
  const delivered = deliveryIso(record.deliveredDate);
  const planned = deliveryIso(context.deliveryDate);
  const delivery = delivered || planned;
  const installment = (label,percent,date,paidDate,estimated=false) => ({label,percent,due:date || '',paidDate:deliveryIso(paidDate),estimated:!!date && estimated});
  const deliveryDue = days => paymentDue(delivery,days);
  if (type === 'split') {
    const percent = Number(record.depositPercent);
    if (!(percent>0 && percent<100)) return [];
    const after = record.balanceTiming === 'after-delivery';
    return [installment('Deposit',percent,deliveryIso(context.receivedDate) || deliveryIso(context.poDate),record.depositPaidDate),
      installment('Balance',Math.round((100-percent)*100)/100,deliveryDue(after ? record.termsDays : '0'),record.balancePaidDate,!delivered)];
  }
  if (type === 'order') return [installment('Order payment',100,deliveryIso(context.receivedDate) || deliveryIso(context.poDate),record.paidDate)];
  if (type === 'delivery' || type === 'after-delivery') return [installment('Payment',100,
    deliveryDue(type === 'delivery' ? '0' : record.termsDays),record.paidDate,!delivered)];
  return [installment('Payment',100,paymentDue(record.termsInvoiceDate || record.invoiceDate,record.termsDays),record.paidDate)];
}

export function nextPaymentDue(record, context = {}) {
  return paymentSchedule(record,context).filter(item=>!item.paidDate && item.due).map(item=>item.due).sort()[0] || '';
}

export function installmentAmounts(total, schedule) {
  if (!Number.isSafeInteger(total) || total<0 || !schedule.length) return [];
  if (schedule.length===1) return [total];
  const basisPoints = BigInt(Math.round(schedule[0].percent*100));
  const deposit = (BigInt(total)*basisPoints+5000n)/10000n;
  return [Number(deposit),total-Number(deposit)];
}
// A paid date records settlement. Split terms require both installments.
export function fullyPaidDate(record = {}) {
  if (record.termsType === 'split') {
    const deposit=deliveryIso(record.depositPaidDate), balance=deliveryIso(record.balancePaidDate);
    return deposit && balance ? (deposit>balance ? deposit : balance) : '';
  }
  return deliveryIso(record.paidDate);
}

export function paymentState(record, today = dubaiDate(), context = {}) {
  if (fullyPaidDate(record)) return 'Paid';
  const schedule = paymentSchedule(record,context);
  if (!schedule.length) return 'Payment terms needed';
  if (schedule.length && schedule.every(item=>item.paidDate)) return 'Paid';
  const partPaid = schedule.some(item=>item.paidDate);
  const due = nextPaymentDue(record,context);
  if (!due) return partPaid ? 'Part-paid · Terms needed' : 'Invoice date or terms needed';
  if (schedule.some(item=>item.due===due && item.estimated)) {
    if (due < today) return (partPaid ? 'Part-paid · ' : '') + 'Awaiting delivery confirmation';
  }
  const days = (Date.parse(due + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000;
  const state = days < 0 ? 'Overdue' : days <= 7 ? 'Due soon' : 'Upcoming';
  return (partPaid ? 'Part-paid · ' : '') + state;
}
export function monthlyFinanceRows(rows, month, basis, range=null) {
  const groups = new Map();
  for (const row of rows) {
    const paidDate=fullyPaidDate(row.record);
    if (!row.salesEligible && !paidDate) continue;
    const invoiceCents=moneyCents(row.record.invoiceAmount,row.record.currency);
    const paidPoValue=basis==='invoice' && !!paidDate && invoiceCents===null;
    const date = basis === 'invoice' ? deliveryIso(row.record.invoiceDate) || paidDate : row.poDate;
    const iso=deliveryIso(date);
    if (!iso || (range?.from && range?.to ? iso<range.from || iso>range.to : iso.slice(0,7)!==month)) continue;
    const cents = basis === 'invoice' && !paidPoValue ? invoiceCents : row.poCents;
    const currency = basis === 'invoice' && !paidPoValue ? row.record.currency || 'Unknown currency' : row.currency || 'Unknown currency';
    const key = row.customer + '\0' + currency;
    const group = groups.get(key) || {customer:row.customer,currency,cents:0,orders:0,incomplete:false,lines:[]};
    if (cents === null || !Number.isSafeInteger(group.cents + cents)) group.incomplete = true;
    else group.cents += cents;
    group.lines.push(...(row.lines || []).map(line => ({...line,poNumber:row.poNumber,recordId:row.id,
      ...(paidDate ? {paidDate,paidPoValue,paymentDateUsed:basis==='invoice' && !deliveryIso(row.record.invoiceDate)} : {})})));
    group.orders++; groups.set(key,group);
  }
  return [...groups.values()].sort((a,b) => a.customer.localeCompare(b.customer) || a.currency.localeCompare(b.currency));
}

export function salesTotals(report) {
  const totals = new Map();
  for (const row of report) {
    const total = totals.get(row.currency) || {cents:0,incomplete:false};
    if (!Number.isSafeInteger(total.cents + row.cents)) total.incomplete = true;
    else total.cents += row.cents;
    total.incomplete ||= row.incomplete;
    totals.set(row.currency,total);
  }
  return [...totals].map(([currency,total]) => ({currency,...total}));
}

export function monthlySalesCsv(report, basis) {
  // Prevent spreadsheet applications from interpreting client names as formulas.
  const cell = value => {
    let text = String(value ?? '');
    if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"','""') + '"';
  };
  const amount = (cents,currency) => (cents / 10 ** currencyDigits(currency)).toFixed(currencyDigits(currency));
  const rows = [
    ['Client','PO','Product','Quantity','Rate','Line currency','PO line value','Total currency',basis === 'invoice' ? 'Invoice total' : 'PO total','Status','Value source'],
    ...report.flatMap(row => [
      ...(row.lines || []).map(line => [row.customer,line.poNumber,line.description,line.quantity,line.rate,line.currency,
        (line.amountCents ?? moneyCents(line.amount,line.currency)) === null ? '' : amount(line.amountCents ?? moneyCents(line.amount,line.currency),line.currency),'','','',
        line.paidPoValue ? 'Paid PO value' : basis==='invoice' ? 'PO line value' : 'PO value']),
      [row.customer,'','Client total','','','', '',row.currency,amount(row.cents,row.currency),row.incomplete ? 'Partial' : 'Complete']
    ]),
    ...salesTotals(report).map(row => ['Grand total','','','','','','',row.currency,amount(row.cents,row.currency),row.incomplete ? 'Partial' : 'Complete'])
  ];
  return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
