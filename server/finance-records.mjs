import { createHash } from 'node:crypto';
import { deliveryIso, dubaiDate } from '../src/deliveryDates.mjs';
import { currencyFrom, fullyPaidDate, moneyCents, extendedLineCents, parsePaymentTerms, paymentTermsTypes } from '../src/financeReports.mjs';
import { fail } from './team-policy.mjs';
import { groupPaymentRows, paymentGroupFields } from '../src/paymentGroups.mjs';

const text = (value, limit = 100) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,limit) : '';
const recordedDate = value => {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? dubaiDate(date) : '';
};
export const financeRecordId = order => createHash('sha256').update([order.clientId || order.customer || '',order.sourcePoId || order.id].join('\0')).digest('hex').slice(0,32);
const salesStatuses = new Set(['Approved','In production','Completed']);

// One record per source PO, even when its products were split into job cards.
export function financeRows(store) {
  const records = new Map((store.finance || []).map(record => [record.id,record]));
  const groups = new Map();
  for (const order of store.orders || []) {
    if (order.status==='Deleted') continue;
    const id = financeRecordId(order);
    if (order.status==='Returned' && !fullyPaidDate(records.get(id))) continue;
    const group = groups.get(id) || {id,clientId:order.clientId || '',customer:order.customer || 'Unresolved customer',poNumber:order.jobOrderDetails?.lpoNumber || '',
      location:order.deliveryAddress || order.jobOrderDetails?.location || '',
      poDate:order.jobOrderDetails?.lpoDate || '',receivedDate:'',deliveryDate:'',currency:'',poCents:0,complete:true,salesEligible:true,codes:new Set(),orderIds:[],lines:[],
      termsDays:order.paymentDays || '',termsText:order.paymentTermsText || ''};
    group.orderIds.push(order.id);
    group.salesEligible &&= salesStatuses.has(order.status);
    const received = recordedDate(order.createdAt);
    if (received && (!group.receivedDate || received < group.receivedDate)) group.receivedDate=received;
    const delivery = deliveryIso(order.jobOrderDetails?.deliveryDate) || deliveryIso(order.due);
    if (delivery && delivery > group.deliveryDate) group.deliveryDate=delivery;
    const override = records.get(id)?.poCurrency || '';
    const code = override || currencyFrom(order.currency) || currencyFrom(order.totalValue);
    if (code) group.codes.add(code);
    const lines = order.lineItems?.length ? order.lineItems : [{po:{amount:order.totalValue}}];
    for (const line of lines) {
      const lineCode = currencyFrom(line.po?.amount) || currencyFrom(line.po?.rate);
      if (lineCode && !override) group.codes.add(lineCode);
      const lineCurrency = override || lineCode || code || currencyFrom(line.po?.rate);
      const recorded = String(line.po?.amount ?? '').trim();
      const amount = recorded ? moneyCents(recorded,lineCurrency) : extendedLineCents(line.po?.quantity,line.po?.rate,lineCurrency);
      group.lines.push({description:line.po?.description || order.product || '',quantity:line.po?.quantity || '',
        rate:line.po?.rate || '',amount:recorded,currency:lineCurrency,amountCents:amount,calculated:!recorded && amount!==null});
      if (amount === null || !Number.isSafeInteger(group.poCents + amount)) group.complete = false;
      else group.poCents += amount;
    }
    groups.set(id,group);
  }
  return [...groups.values()].map(({codes,complete,...group}) => {
    const record = records.get(group.id) || {};
    const inferred = parsePaymentTerms(group.termsText);
    const receivedDate=record.receivedDate || group.receivedDate || deliveryIso(group.poDate);
    return {...group,receivedDate,poCents:complete && codes.size <= 1 ? group.poCents : null,currency:codes.size === 1 ? [...codes][0] : '',
      record:{revision:record.revision || 0,invoiceNumber:record.invoiceNumber || '',invoiceDate:record.invoiceDate || '',
        invoiceAmount:record.invoiceAmount || '',currency:record.currency || '',poCurrency:record.poCurrency || '',
        termsType:record.termsType || inferred?.termsType || (group.termsText ? 'unspecified' : 'invoice'), termsDays:record.termsType ? record.termsDays || '' : inferred?.termsDays ?? record.termsDays ?? group.termsDays,
        depositPercent:record.depositPercent || inferred?.depositPercent || '', balanceTiming:record.balanceTiming || inferred?.balanceTiming || 'delivery',
        receivedDate,termsInvoiceDate:record.termsInvoiceDate || '',deliveredDate:record.deliveredDate || '',depositPaidDate:record.depositPaidDate || '',balancePaidDate:record.balancePaidDate || '',paidDate:record.paidDate || ''}};
  }).sort((a,b) => a.customer.localeCompare(b.customer) || a.poNumber.localeCompare(b.poNumber));
}

export function saveFinanceRecord(store, id, input) {
  const row = financeRows(store).find(item => item.id === id);
  if (!row) fail(404,'Purchase order not found.');
  if (input.revision !== row.record.revision) fail(409,'Payment tracking changed. Reload before saving.');
  const invoiceDate = text(input.invoiceDate), paidDate = text(input.paidDate), termsDays = text(input.termsDays);
  const invoiceAmount = text(input.invoiceAmount), currency = text(input.currency).toUpperCase(), poCurrency = text(input.poCurrency).toUpperCase();
  const termsType = text(input.termsType) || 'invoice', depositPercent = text(input.depositPercent), balanceTiming = text(input.balanceTiming) || 'delivery';
  const receivedDate = text(input.receivedDate), deliveredDate = text(input.deliveredDate), depositPaidDate = text(input.depositPaidDate), balancePaidDate = text(input.balancePaidDate), termsInvoiceDate = text(input.termsInvoiceDate);
  if (invoiceDate && !deliveryIso(invoiceDate) || paidDate && !deliveryIso(paidDate)) fail(400,'Enter valid invoice and paid dates.');
  if ([receivedDate,deliveredDate,depositPaidDate,balancePaidDate,termsInvoiceDate].some(date=>date && !deliveryIso(date))) fail(400,'Enter valid receipt, delivery and payment dates.');
  if (!paymentTermsTypes.includes(termsType)) fail(400,'Choose a valid payment schedule.');
  if (termsType === 'split' && (!/^\d{1,2}(?:\.\d{1,2})?$/.test(depositPercent) || Number(depositPercent)<=0 || Number(depositPercent)>=100)) fail(400,'Enter a deposit percentage between 0 and 100.');
  if (termsType === 'split' && !['delivery','after-delivery'].includes(balanceTiming)) fail(400,'Choose when the balance is due.');
  if (termsDays && !/^\d{1,4}$/.test(termsDays)) fail(400,'Enter payment terms as whole days.');
  if ((termsType === 'after-delivery' || termsType === 'split' && balanceTiming === 'after-delivery') && !termsDays) fail(400,'Enter the number of days after delivery.');
  if (invoiceAmount && moneyCents(invoiceAmount,currency) === null) fail(400,'Enter a valid invoice amount for the selected currency.');
  if ([currency,poCurrency].some(code=>code && !/^(?:AED|USD|EUR|GBP|SAR|QAR|OMR|KWD|BHD|INR)$/.test(code))) fail(400,'Choose a supported currency.');
  if (invoiceAmount && !currency) fail(400,'Choose the invoice currency.');
  const record = {id,revision:row.record.revision+1,invoiceNumber:text(input.invoiceNumber),
    invoiceDate:deliveryIso(invoiceDate),invoiceAmount,currency,poCurrency,termsType,termsDays,depositPercent,balanceTiming,
    receivedDate:deliveryIso(receivedDate),termsInvoiceDate:deliveryIso(termsInvoiceDate),deliveredDate:deliveryIso(deliveredDate),depositPaidDate:deliveryIso(depositPaidDate),balancePaidDate:deliveryIso(balancePaidDate),paidDate:deliveryIso(paidDate)};
  store.finance ||= [];
  const index = store.finance.findIndex(item => item.id === id);
  if (index < 0) store.finance.push(record); else store.finance[index] = record;
  return financeRows(store).find(item => item.id === id);
}

// Apply a shared delivery's terms atomically, retaining each PO's invoice details.
export function saveFinanceGroup(store, input) {
  const members=input?.members, changes=input?.changes;
  if (!Array.isArray(members) || members.length<2 || members.length>500 || !changes ||
      typeof changes!=='object' || Object.keys(changes).some(key=>!paymentGroupFields.includes(key))) fail(400,'Invalid payment group.');
  const ids=members.map(member=>member?.id);
  if (new Set(ids).size!==ids.length) fail(400,'Duplicate purchase orders.');
  const rows=financeRows(store), group=groupPaymentRows(rows).find(item=>item.members.some(row=>row.id===ids[0]));
  if (!group || group.members.length!==ids.length || group.members.some(row=>!ids.includes(row.id))) fail(409,'The delivery group changed. Reload before saving.');
  if (group.members.some(row=>members.find(member=>member.id===row.id)?.revision!==row.record.revision)) fail(409,'Payment tracking changed. Reload before saving.');
  const staged={...store,finance:structuredClone(store.finance || [])};
  for (const row of group.members) saveFinanceRecord(staged,row.id,{...row.record,...changes});
  store.finance=staged.finance;
  return financeRows(store).filter(row=>ids.includes(row.id));
}
