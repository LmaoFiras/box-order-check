import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { companyName } from './company.mjs';
import { dubaiDate } from './deliveryDates.mjs';
import MonthPicker, { periodLabel } from './MonthPicker.jsx';
import { currencyDigits, fullyPaidDate, moneyCents, monthlyFinanceRows, monthlySalesCsv, salesTotals, paymentState } from './financeReports.mjs';
import PaymentTermsEditor from './PaymentTermsEditor.jsx';
import { groupPaymentRows, groupPaymentSummary, paymentDeliveryDate, paymentTone } from './paymentGroups.mjs';
import { moneyDisplay, quantityNumberDisplay } from './reviewFields.mjs';
import { teamApi } from './teamClient.js';

const currencies = ['AED','USD','EUR','GBP','SAR','QAR','OMR','KWD','BHD','INR'];
const display = (units, currency) => units === null ? '—' : (units / 10 ** currencyDigits(currency)).toLocaleString('en-US',
  {minimumFractionDigits:currencyDigits(currency),maximumFractionDigits:currencyDigits(currency)});
const money = (units, currency) => units === null ? '—' : [currency === 'Unknown currency' ? '' : currency, display(units,currency)].filter(Boolean).join(' ');

function SalesTable({ report, basis }) {
  const totals = salesTotals(report);
  return report.length ? <table className="finance-table sales-detail-table">
    <thead><tr><th scope="col" aria-label="Product"></th><th scope="col">Quantity</th><th scope="col">Rate</th><th scope="col">{basis === 'invoice' ? 'PO line value' : 'Line value'}</th></tr></thead>
    {report.map(row => <tbody key={row.customer + row.currency}>
      <tr className="sales-client-heading"><th colSpan={4}>{row.customer}</th></tr>
      {row.lines.map((line,index) => <tr key={index}>
        <td><b>{line.description || 'Product not recorded'}</b>{line.poNumber && <small>PO {line.poNumber}</small>}
          {basis==='invoice' && line.paidDate && <small>Paid{line.paidPoValue ? ' · PO value' : ''}{line.paymentDateUsed ? ' · Payment date used' : ''}</small>}</td>
        <td>{quantityNumberDisplay(line.quantity)}</td>
        <td>{line.rate ? [line.currency,moneyDisplay(line.rate)].filter(Boolean).join(' ') : '—'}</td>
        <td>{money(line.amountCents ?? moneyCents(line.amount,line.currency),line.currency)}
          {line.calculated && <small>Calculated</small>}</td>
      </tr>)}
      <tr className="sales-client-total"><th colSpan={3}>{basis === 'invoice' ? 'Invoiced total' : 'Client total'}</th>
        <th>{money(row.cents,row.currency)}{row.incomplete ? ' (partial)' : ''}</th></tr>
    </tbody>)}
    <tbody className="sales-grand-totals">{totals.map(total => <tr key={total.currency}><th colSpan={4}>
      <span>Grand total</span><strong>{money(total.cents,total.currency)}{total.incomplete ? ' (partial)' : ''}</strong>
    </th></tr>)}</tbody>
  </table> : <p>No dated records for this month.</p>;
}

function downloadSales(report, month, basis) {
  const blob = new Blob([monthlySalesCsv(report,basis)],{type:'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pure-pack-boxes-sales-' + month + '-' + basis + '.csv';
  document.body.appendChild(link);
  link.click(); link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export default function FinanceReports({ page, focusId='' }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [month, setMonth] = useState(() => dubaiDate().slice(0,7));
  const [range, setRange] = useState(null);
  const [basis, setBasis] = useState('po');
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(null);
  const [draftId, setDraftId] = useState(null);
  const [changed, setChanged] = useState([]);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceId, setInvoiceId] = useState('');
  const [invoiceDraft, setInvoiceDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    teamApi.finance().then(result => { if (active) setRows(result.rows || []); })
      .catch(err => { if (active) { setError(err.message); setRows([]); } });
    return () => { active = false; };
  }, []);
  useEffect(()=>{
    if (rows && focusId) {
      const group=groupPaymentRows(rows).find(item=>item.members.some(row=>row.id===focusId));
      Array.from(document.querySelectorAll('[data-payment-id]')).find(node=>node.dataset.paymentId===group?.id)?.scrollIntoView({block:'center'});
    }
  },[rows,focusId]);
  function edit(row, shared=false) {
    setError(''); setEditing(shared ? 'group:'+row.key : 'po:'+row.id); setDraftId(row.id); setDraft({...row.record}); setChanged([]);
  }
  async function saveRecord(id, record) {
    setBusy(true); setError('');
    try {
      const result = await teamApi.updateFinance(id,record);
      setRows(current => current.map(row => row.id === id ? result.row : row));
      return true;
    } catch (err) { setError(err.message); return false; }
    finally { setBusy(false); }
  }
  async function saveGroup(event, group) {
    event.preventDefault();
    if (!draft.termsType || draft.termsType==='unspecified') { setError('Choose shared payment terms, or edit the POs individually.'); return; }
    const fields=['termsType','termsDays','depositPercent','balanceTiming','termsInvoiceDate','deliveredDate','paidDate','depositPaidDate','balancePaidDate'];
    const termFields=['termsType','termsDays','depositPercent','balanceTiming'];
    const changes=Object.fromEntries(fields.filter(key=>termFields.includes(key) || changed.includes(key)).map(key=>[key,draft[key] || '']));
    setBusy(true); setError('');
    try {
      const result=await teamApi.updateFinanceGroup({members:group.members.map(row=>({id:row.id,revision:row.record.revision})),changes});
      const updated=new Map(result.rows.map(row=>[row.id,row]));
      setRows(current=>current.map(row=>updated.get(row.id) || row)); setEditing(null);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const changeDraft = (key,value) => {
    setDraft(current=>({...current,[key]:value,...(key==='invoiceDate'?{termsInvoiceDate:''}:{})}));
    setChanged(current=>current.includes(key)?current:[...current,key]);
  };
  const individualForm = row => <div className="payment-editor is-open"><div className="payment-editor-inner"><form className="finance-form" onSubmit={async event=>{
    event.preventDefault(); if (await saveRecord(row.id,draft)) setEditing(null);
  }}><PaymentTermsEditor row={row} values={draftId===row.id?draft:row.record} formatMoney={money} onChange={changeDraft} />
    <div className="workspace-actions"><button className="primary-button" disabled={busy}>Save payment tracking</button>
      <button type="button" className="return-button" onClick={()=>{setEditing(null);setError('');}}>Cancel</button></div>
  </form></div></div>;
  function selectInvoice(id) {
    const row = rows.find(item => item.id === id);
    setInvoiceId(id);
    setInvoiceDraft(row ? {...row.record, currency:row.record.currency || (row.currency === 'Unknown currency' ? '' : row.currency)} : null);
  }
  async function saveInvoice(event) {
    event.preventDefault();
    if (invoiceId && await saveRecord(invoiceId,invoiceDraft)) setInvoiceOpen(false);
  }
  if (rows === null) return <section className="panel"><p>Loading private records…</p></section>;
  if (page === 'sales') {
    const report = monthlyFinanceRows(rows,month,basis,range);
    return <section className="panel finance-report">
      <div className="workspace-actions">{[['po','PO value'],['invoice','Invoiced sales']].map(([key,label]) =>
        <button type="button" key={key} className={basis === key ? 'primary-button' : 'return-button'} aria-pressed={basis === key} onClick={() => setBasis(key)}>{label}</button>)}</div>
      <MonthPicker value={month} onChange={setMonth} range={range} onRangeChange={setRange} />
      {error && <p role="alert" className="auth-error">{error}</p>}
      <SalesTable report={report} basis={basis} />
      <div className="sales-export-actions">
        {basis === 'invoice' && <button type="button" className="return-button" disabled={!rows.some(row=>row.salesEligible || fullyPaidDate(row.record))} onClick={()=>{setError('');setInvoiceId('');setInvoiceDraft(null);setInvoiceOpen(true);}}>Record invoice</button>}
        <button type="button" className="return-button" disabled={!report.length} onClick={()=>window.print()}>Print / Save PDF</button>
        <button type="button" className="return-button" disabled={!report.length} onClick={()=>downloadSales(report,range ? range.from+'_to_'+range.to : month,basis)}>Download CSV</button>
      </div>
      {invoiceOpen && <div className="modal-backdrop"><form className="order-modal decision-dialog invoice-dialog" role="dialog" aria-modal="true" aria-labelledby="invoice-title" onSubmit={saveInvoice}>
        <h2 id="invoice-title">Record invoice</h2>
        <label>Purchase order<select required value={invoiceId} onChange={e=>selectInvoice(e.target.value)}>
          <option value="">Select a purchase order</option>{rows.filter(row=>row.salesEligible || fullyPaidDate(row.record)).map(row=><option key={row.id} value={row.id}>{row.customer} · {row.poNumber || row.id}</option>)}
        </select></label>
        {invoiceDraft && <>
          <label>Invoice number<input value={invoiceDraft.invoiceNumber || ''} onChange={e=>setInvoiceDraft({...invoiceDraft,invoiceNumber:e.target.value})}/></label>
          <label>Invoice date<input type="date" required value={invoiceDraft.invoiceDate || ''} onChange={e=>setInvoiceDraft({...invoiceDraft,invoiceDate:e.target.value})}/></label>
          <label>Invoice total before tax<input required inputMode="decimal" value={invoiceDraft.invoiceAmount || ''} onChange={e=>setInvoiceDraft({...invoiceDraft,invoiceAmount:e.target.value})}/></label>
          <label>Currency<select required value={invoiceDraft.currency || ''} onChange={e=>setInvoiceDraft({...invoiceDraft,currency:e.target.value})}>
            <option value="">Select currency</option>{currencies.map(code=><option key={code}>{code}</option>)}
          </select></label>
        </>}
        {error && <p role="alert" className="auth-error">{error}</p>}
        <div className="modal-actions"><button type="button" className="return-button" disabled={busy} onClick={()=>{setInvoiceOpen(false);setError('');}}>Cancel</button>
          <button className="primary-button" disabled={busy || !invoiceDraft}>Save invoice</button></div>
      </form></div>}
      {createPortal(<section className="sales-print-report">
        <h1>{companyName}</h1><h2>Monthly sales</h2><p>{periodLabel(month,range)} · {basis === 'invoice' ? 'Invoiced sales' : 'PO value'}</p>
        <SalesTable report={report} basis={basis} />
      </section>,document.getElementById('print-root'))}
    </section>;
  }
  const sorted = groupPaymentRows(rows).sort((a,b) => (groupPaymentSummary(a).next?.due || '9999').localeCompare(groupPaymentSummary(b).next?.due || '9999') || a.customer.localeCompare(b.customer));
  return <section className="panel finance-report payments-report">
    {error && <p role="alert" className="auth-error">{error}</p>}
    <div className="payment-list">{sorted.map(group => {
      const shared=group.members.length>1, open=editing===(shared?'group:'+group.key:'po:'+group.id);
      const {state,next}=groupPaymentSummary(group);
      return <article key={group.key} data-payment-id={group.id} className={'payment-entry' + (open ? ' is-open' : '') + (group.members.some(row=>row.id===focusId)?' search-focused':'')}>
        <div className="payment-entry-heading"><span><b>{group.customer} · {shared ? group.members.length+' POs' : group.poNumber || 'PO not recorded'}</b>
          <small className={'payment-status payment-status-'+paymentTone(state)}>{state}{next && (next.estimated ? ' · Estimated due ' : ' · Next due ') + next.due}</small>
          {shared && <small>Delivery {paymentDeliveryDate(group)}</small>}</span>
          <button type="button" className="return-button" aria-expanded={open} onClick={()=>open ? setEditing(null) : edit(group,shared)}>{open ? 'Close editor' : 'Edit payment tracking'}</button>
        </div>
        {open && (shared ? <div className="payment-editor is-open"><div className="payment-editor-inner"><form className="finance-form" onSubmit={event=>saveGroup(event,group)}>
          <p className="shared-payment-note">Changes apply to all {group.members.length} POs in this delivery. Invoice details remain separate. Existing payment dates are kept unless you change them.</p>
          {group.mixed && <p className="shared-payment-note">These POs have different terms. Choose shared terms or edit each PO below.</p>}
          <PaymentTermsEditor row={group} values={draft} formatMoney={money} onChange={changeDraft} shared />
          <div className="workspace-actions"><button className="primary-button" disabled={busy}>Save payment tracking</button><button type="button" className="return-button" onClick={()=>{setEditing(null);setError('');}}>Cancel</button></div>
        </form></div></div> : individualForm(group))}
        {shared && <details className="payment-group-members" open={editing?.startsWith('po:') && group.members.some(row=>'po:'+row.id===editing) ? true : undefined}>
          <summary>Purchase orders in this delivery</summary>{group.members.map(row=><div key={row.id} className="payment-group-member">
            <div className="payment-entry-heading"><span><b>{row.poNumber || 'PO not recorded'}</b>
              <small>{row.lines.map(line=>line.description).filter(Boolean).join(' · ')}</small>
              <small className={'payment-status payment-status-'+paymentTone(paymentState(row.record,undefined,row))}>{paymentState(row.record,undefined,row)}</small></span>
              <button type="button" className="return-button" onClick={()=>editing==='po:'+row.id?setEditing(null):edit(row)}>{editing==='po:'+row.id?'Close editor':'Edit individual PO'}</button></div>
            {editing==='po:'+row.id && individualForm(row)}
          </div>)}
        </details>}
      </article>;
    })}</div>
    {!rows.length && <p>No purchase orders to track.</p>}
  </section>;
}
