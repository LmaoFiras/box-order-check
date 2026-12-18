import React, { useState } from 'react';
import { validateReviewedJob, dimensionConflict, hasOrderDimensionConflict } from './generateJob.mjs';

const poFields = [['itemCode','Item code'],['description','Description'],['size','PO dimensions'],['board','Board'],['quantity','Quantity'],['rate','Rate'],['amount','Amount']];
const specFields = [['description','Production description'],['boxLength','Box length (mm)'],['boxWidth','Box width (mm)'],['boxHeight','Box height (mm)'],['flute','Flute'],['ply','Ply'],['paperCombination','Paper combination'],['joint','Joint'],['printing','Printing'],['colorCount','Number of colours'],['sheetWidth','Sheet width'],['sheetLength','Sheet length'],['score1','Scoring size 1'],['score2','Scoring size 2'],['score3','Scoring size 3'],['paperColor','Paper colour'],['deliveryMode','Delivery mode'],['startingTime','Starting time'],['endingTime','Ending time'],['currentPrice','Current price']];
const headerFields = [['customerName','Customer'],['jobNo','Job number'],['jobDate','Job date'],['lpoNumber','PO number'],['lpoDate','PO date'],['deliveryDate','Delivery date'],['location','Location']];

export default function GeneratedJobReview({ order, onSave, onClose }) {
  const [draft, setDraft] = useState(() => structuredClone(order));
  const changeHeader = (key, value) => setDraft(current => ({ ...current, jobOrderDetails: { ...current.jobOrderDetails, [key]: value },
    ...(key === 'customerName' ? { customer: value } : {}), ...(key === 'deliveryDate' ? { due: value } : {}), sourceVerified: false }));
  const changeLine = (index, side, key, value) => setDraft(current => ({ ...current, sourceVerified: false,
    lineItems: current.lineItems.map((line, i) => {
      if (i !== index) return line;
      const shared = side === 'po' && ['description','board','quantity'].includes(key) ? { [key]: value } : {};
      return { ...line, ...((side === 'po' && ['size','description'].includes(key)) || (side === 'job' && ['boxLength','boxWidth','boxHeight'].includes(key)) ? { outsideConfirmed: false } : {}), po: side === 'po' ? { ...line.po, [key]: value } : line.po,
        job: { ...line.job, ...shared, ...(side === 'job' ? { [key]: value } : {}) } };
    }) }));
  const save = event => {
    event.preventDefault();
    if (hasOrderDimensionConflict(draft)) return;
    const issues = validateReviewedJob(draft);
    if (issues.length) return;
    onSave({ ...draft, issues: [], status: 'Generated', risk: 'low',
      product: draft.lineItems.length === 1 ? draft.lineItems[0].po.description : `${draft.lineItems.length} product lines` });
  };
  const issues = validateReviewedJob(draft);
  const blocked = hasOrderDimensionConflict(draft);
  const fieldState = invalid => invalid ? { className: 'dimension-invalid', 'aria-invalid': true } : {};
  return <div className="modal-backdrop">
    <form className="order-modal" onSubmit={save} role="dialog" aria-modal="true" aria-labelledby="review-title">
      <div className="modal-heading"><div><h2 id="review-title">Review generated job card</h2><p>Check the original PO and enter any missing production specifications.</p></div><button type="button" className="modal-close" onClick={onClose} aria-label="Close">×</button></div>
      {order.status === 'Needs review' && Boolean(order.issues?.length) && <div className="review-reasons" role="status"><b>Held for review</b><ul>{order.issues.map((issue,i) => <li key={i}>{issue}</li>)}</ul></div>}
      <div className="job-header-fields">{headerFields.map(([key,label]) => <label key={key}>{label}<input value={draft.jobOrderDetails?.[key] || ''} onChange={event => changeHeader(key,event.target.value)} /></label>)}</div>
      {draft.lineItems.map((line,index) => <section className="line-item-editor" key={line.lineId || index}>
        <h3>Product line {index + 1}</h3>
        <div className="line-item-sides">
          <div className="line-item-side"><h4>Extracted PO</h4><div className="line-item-fields">{poFields.map(([key,label]) => <label key={key}>{label}<input {...fieldState(key === 'size' && dimensionConflict(line).po)} value={line.po[key] || ''} onChange={event => changeLine(index,'po',key,event.target.value)} /></label>)}</div></div>
          <div className="line-item-side"><h4>Production specifications</h4><div className="line-item-fields">
            {specFields.map(([key,label]) => <label key={key}>{label}<input {...fieldState(['boxLength','boxWidth'].includes(key) && Object.values(dimensionConflict(line)).some(Boolean))} value={line.job[key] || ''} onChange={event => changeLine(index,'job',key,event.target.value)} /></label>)}
          </div></div>
        </div>
        {(dimensionConflict(line).production || dimensionConflict(line).po) && <p className="dimension-error" role="alert">Length must be greater than or equal to width. Correct the highlighted dimensions to continue.</p>}
        <p><label><input type="checkbox" checked={Boolean(line.outsideConfirmed)} onChange={event => setDraft(current => ({ ...current, lineItems: current.lineItems.map((item,i) => i === index ? { ...item, outsideConfirmed: event.target.checked } : item) }))} /> Outside dimensions confirmed, if applicable.</label></p>
        {draft.lineItems.length > 1 && <button type="button" onClick={() => setDraft(current => ({ ...current, sourceVerified: false, lineItems: current.lineItems.filter((_,i) => i !== index) }))}>Remove line</button>}
      </section>)}
      <button type="button" className="add-line-button" onClick={() => setDraft(current => ({ ...current, sourceVerified: false,
        lineItems: [...current.lineItems, { lineId: crypto.randomUUID(), po: {}, job: {}, artwork: null }] }))}>Add missing PO line</button>
      <p><label><input type="checkbox" checked={Boolean(draft.sourceVerified)} onChange={event => setDraft(current => ({ ...current, sourceVerified: event.target.checked }))} /> I checked the extracted details against the original PO and confirmed the production specifications.</label></p>
      {issues.length > 0 && <div className="modal-note" role="status"><b>Current checks</b><ul>{issues.map((issue,i) => <li key={i}>{issue}</li>)}</ul></div>}
      <div className="modal-actions"><button type="button" className="return-button" onClick={onClose}>Cancel</button><button type="submit" className="approve-button" disabled={blocked}>Save reviewed card</button></div>
    </form>
  </div>;
}
