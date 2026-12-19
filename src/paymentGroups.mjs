import { deliveryIso } from './deliveryDates.mjs';
import { currencyDigits, fullyPaidDate, moneyCents, paymentSchedule, paymentState } from './financeReports.mjs';

const normalize = value => String(value || '').normalize('NFKC').toLowerCase()
  .replace(/\b(?:[a-z]\.){2,}[a-z]?/g, abbreviation=>abbreviation.replaceAll('.',''))
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const common = values => values.every(value=>value===values[0]) ? values[0] || '' : '';
const sharedFields = ['termsType','termsDays','depositPercent','balanceTiming','termsInvoiceDate','deliveredDate','paidDate','depositPaidDate','balancePaidDate'];
export const paymentGroupFields = sharedFields;

export const paymentDeliveryDate = row => deliveryIso(row.record?.deliveredDate) || deliveryIso(row.deliveryDate);

// Products and POs for the same company and delivery day share one payment entry.
export function paymentGroupKey(row) {
  const name=normalize(row.customer);
  const client = name && name!=='unresolved customer' ? name : '';
  const delivery=paymentDeliveryDate(row);
  return client && delivery ? JSON.stringify([client,delivery]) : 'po:' + row.id;
}

function settings(record) {
  const type = record.termsType || 'invoice';
  return {termsType:type,termsDays:['invoice','after-delivery'].includes(type) || type==='split' && record.balanceTiming==='after-delivery' ? record.termsDays || '' : '',
    depositPercent:type==='split' ? record.depositPercent || '' : '',balanceTiming:type==='split' ? record.balanceTiming || 'delivery' : '',
    termsInvoiceDate:type==='invoice' ? record.termsInvoiceDate || record.invoiceDate || '' : ''};
}

export function groupPaymentRows(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const key = paymentGroupKey(row);
    if (!grouped.has(key)) grouped.set(key,[]);
    grouped.get(key).push(row);
  }
  return [...grouped.entries()].map(([key, members])=>{
    const first=members[0];
    if (members.length===1) return {...first,key,members};
    const terms=members.map(row=>settings(row.record));
    const mixed=terms.some(item=>JSON.stringify(item)!==JSON.stringify(terms[0]));
    const record=Object.fromEntries(sharedFields.map(field=>[field,common(members.map((row,index)=>
      field in terms[0] ? terms[index][field] : row.record[field] || ''))]));
    if (mixed) record.termsType='unspecified';
    const poCurrency=common(members.map(row=>row.currency));
    const total=poCurrency && members.every(row=>Number.isSafeInteger(row.poCents)) ? members.reduce((sum,row)=>sum+row.poCents,0) : null;
    const invoiceCurrency=common(members.map(row=>row.record.currency));
    const invoiceAmounts=members.map(row=>moneyCents(row.record.invoiceAmount,row.record.currency));
    const invoiceTotal=invoiceCurrency && invoiceAmounts.every(Number.isSafeInteger) ? invoiceAmounts.reduce((a,b)=>a+b,0) : null;
    record.invoiceAmount=invoiceTotal===null ? '' : (invoiceTotal / 10**currencyDigits(invoiceCurrency)).toFixed(currencyDigits(invoiceCurrency));
    record.currency=invoiceCurrency;
    return {...first,key,members,record,mixed,currency:poCurrency,poCents:Number.isSafeInteger(total)?total:null,
      termsText:common(members.map(row=>row.termsText)),location:first.location};
  });
}

export function groupPaymentSummary(group, today) {
  const members=group.members || [group];
  if (members.every(row=>fullyPaidDate(row.record))) return {state:'Paid',next:null};
  if (group.mixed) return {state:'Different payment terms · Review',next:null};
  const schedules=members.map(row=>paymentSchedule(row.record,row));
  const next=schedules.flat().filter(item=>!item.paidDate && item.due).sort((a,b)=>a.due.localeCompare(b.due))[0] || null;
  const allPaid=schedules.every(schedule=>schedule.length && schedule.every(item=>item.paidDate));
  const somePaid=schedules.some(schedule=>schedule.some(item=>item.paidDate));
  const nextRow=members.find(row=>paymentSchedule(row.record,row).some(item=>!item.paidDate && item.due===next?.due));
  let state=allPaid ? 'Paid' : nextRow ? paymentState(nextRow.record,today,nextRow) : paymentState(group.record,today,group);
  if (somePaid && !allPaid && !state.startsWith('Part-paid')) state='Part-paid · '+state.replace(/^Part-paid · /,'');
  return {state,next};
}

export function paymentTone(state) {
  if (/needed|review|overdue/i.test(state)) return 'attention';
  return 'good';
}

export function paymentWorkDetails(rows) {
  const details={};
  for (const row of rows || []) {
    const summary=groupPaymentSummary({...row,members:[row]});
    for (const id of row.orderIds || []) details[id]=summary;
  }
  return details;
}
