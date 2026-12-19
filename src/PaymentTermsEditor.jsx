import React from 'react';
import { installmentAmounts, moneyCents, paymentSchedule } from './financeReports.mjs';

const types = [
  ['unspecified','Choose payment terms'],['invoice','Days after invoice'],['order','On order'],['delivery','On delivery'],
  ['after-delivery','Days after delivery'],['split','Deposit and balance']
];

function PercentInput({ value, onChange }) {
  const step = direction => {
    const number=Number(value) || 0;
    const next=direction>0 ? (Math.floor(number/5)+1)*5 : (Math.ceil(number/5)-1)*5;
    onChange(String(Math.min(95,Math.max(5,next))));
  };
  return <label>Deposit percentage<span className="percent-field">
    <input type="number" min="0.01" max="99.99" step="any" required value={value ?? ''}
      onChange={event=>onChange(event.target.value)} onKeyDown={event=>{if (['ArrowUp','ArrowDown'].includes(event.key)) {event.preventDefault();step(event.key==='ArrowUp'?1:-1);}}} />
    <small aria-hidden="true">%</small><span className="percent-steps">
      <button type="button" aria-label="Increase deposit by 5 percentage points" onClick={()=>step(1)}>+</button>
      <button type="button" aria-label="Decrease deposit by 5 percentage points" onClick={()=>step(-1)}>−</button>
    </span></span></label>;
}

export default function PaymentTermsEditor({ row, values, onChange, formatMoney, shared = false }) {
  const type = values.termsType || 'invoice';
  const split = type === 'split';
  const delivery = ['delivery','after-delivery','split'].includes(type);
  const days = type === 'invoice' || type === 'after-delivery' || split && values.balanceTiming === 'after-delivery';
  const input = (key,label,inputType='text',options={}) => <label key={key}>{label}<input type={inputType}
    {...options} value={values[key] ?? ''} onChange={event=>onChange(key,event.target.value)} /></label>;
  const schedule = paymentSchedule(values,{...row,receivedDate:values.receivedDate || row.receivedDate});
  const invoiceCents = moneyCents(values.invoiceAmount,values.currency);
  const total = invoiceCents ?? row.poCents;
  const currency = invoiceCents !== null ? values.currency : row.currency;
  const amounts = installmentAmounts(total,schedule);
  return <>
    {!shared && input('receivedDate','PO received date','date')}
    {!shared && input('invoiceNumber','Invoice number')}
    {!shared && input('invoiceDate','Invoice date','date')}
    <label>Payment terms<select value={type} onChange={event=>onChange('termsType',event.target.value)}>
      {types.map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></label>
    {split && <PercentInput value={values.depositPercent} onChange={value=>onChange('depositPercent',value)}/>}
    {shared && type==='invoice' && input('termsInvoiceDate','Invoice date for payment terms','date')}
    {split && <label>Balance due<select value={values.balanceTiming || 'delivery'} onChange={event=>onChange('balanceTiming',event.target.value)}>
      <option value="delivery">On delivery</option><option value="after-delivery">Days after delivery</option>
    </select></label>}
    {days && input('termsDays',type === 'invoice' ? 'Payment terms in days' : 'Days after delivery','number',
      {min:'0',max:'9999',step:'1',required:type!=='invoice'})}
    {delivery && input('deliveredDate','Actual delivery date','date')}
    {split ? <>{input('depositPaidDate','Deposit paid date','date')}{input('balancePaidDate','Balance paid date','date')}</> : input('paidDate','Paid date','date')}
    <div className="payment-schedule-preview">
      <b>Payment schedule</b>
      {row.termsText && <small>PO terms · {row.termsText}</small>}
      {delivery && row.deliveryDate && <small>Scheduled delivery · {row.deliveryDate}</small>}
      {schedule.length ? <ul>{schedule.map((item,index)=><li key={item.label}>
        <span>{item.label} · {item.percent}%{amounts.length && currency ? ' · '+formatMoney(amounts[index],currency) : ''}</span>
        <small>{item.paidDate ? 'Paid '+item.paidDate : item.due ? (item.estimated ? 'Estimated due ' : 'Due ')+item.due : 'Date needed'}</small>
      </li>)}</ul> : <small>{split ? 'Enter a valid deposit percentage to see the schedule.' : 'Choose the agreed payment terms to see the schedule.'}</small>}
      {amounts.length>0 && <small>Amounts use the invoice value before tax when available, otherwise the PO value.</small>}
    </div>
  </>;
}
