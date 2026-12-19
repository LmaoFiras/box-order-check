import React, { useRef, useState } from 'react';
import { reviewJobChecks, reviewLineTarget, dimensionConflict, hasOrderDimensionConflict, visibleExtractionIssues } from './generateJob.mjs';
import { jointOption, paperColourOption, quantityDisplay, wholeDisplay, dimensionFields, plyOption, plyOptions, numericFieldValue, numericEdit, formatQuantityNumber } from './reviewFields.mjs';
import { summarizePrintDescription } from './printDescription.mjs';

const poFields = [['itemCode','Item code'],['description','Description'],['size','PO dimensions'],['board','Board'],['quantity','Quantity'],['rate','Rate'],['amount','Amount']];
const specFields = [['description','Production description'],['quantity','Production quantity'],['boxLength','Box length (mm)'],['boxWidth','Box width (mm)'],['boxHeight','Box height (mm)'],['flute','Flute'],['ply','Ply'],['paperCombination','Paper combination'],['joint','Joint'],['printing','Printing'],['colorCount','Number of colours'],['sheetWidth','Sheet width'],['sheetLength','Sheet length'],['score1','Scoring size 1'],['score2','Scoring size 2'],['score3','Scoring size 3'],['paperColor','Paper colour'],['deliveryMode','Delivery mode']];

function prepareDraft(order) {
  const draft = structuredClone(order);
  draft.sourceVerified=false;
  for (const line of draft.lineItems || []) for (const side of ['po','job']) {
    if (line[side]?.quantity) line[side].quantity = quantityDisplay(line[side].quantity);
    if (side === 'job') for (const key of dimensionFields) if (line.job?.[key]) line.job[key] = wholeDisplay(line.job[key]);
    if (side === 'job' && line.job?.ply) line.job.ply = plyOption(line.job.ply) || line.job.ply;
    if (side === 'job') for (const key of ['quantity',...dimensionFields]) if (line.job?.[key]) line.job[key]=numericFieldValue(line.job[key],key==='quantity');
  }
  return draft;
}
const headerFields = [['customerName','Customer'],['jobNo','Job number'],['jobDate','Job date'],['lpoNumber','PO number'],['lpoDate','PO date'],['deliveryDate','Delivery date'],['location','Location']];

export default function GeneratedJobReview({ order, onSave, onClose, allowFinance = false }) {
  const editorRef = useRef(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [highlightTargets, setHighlightTargets] = useState(()=>new Set());
  const [draft, setDraft] = useState(() => prepareDraft(order));
  const changeHeader = (key, value) => setDraft(current => ({ ...current, jobOrderDetails: { ...current.jobOrderDetails, [key]: value },
    ...(key === 'customerName' ? { customer: value } : {}), ...(key === 'deliveryDate' ? { due: value } : {}), sourceVerified: false }));
  const changeLine = (index, side, key, value) => setDraft(current => ({ ...current, sourceVerified: false,
    lineItems: current.lineItems.map((line, i) => {
      if (i !== index) return line;
      const shared = side === 'po' && ['description','board','quantity'].includes(key) ? { [key]: value } : {};
      const job = { ...line.job, ...shared, ...(side === 'job' ? { [key]: value } : {}) };
      if (side==='po' && key==='quantity') job.quantity=numericFieldValue(value,true);
      const changesDimensions = ['size','description','dimensionType','boxLength','boxWidth','boxHeight'].includes(key);
      if (side === 'job' && ['boxLength','boxWidth','boxHeight'].includes(key)) {
        const dimensions = [job.boxLength, job.boxWidth, job.boxHeight];
        job.size = dimensions.every(Boolean) ? dimensions.join(' × ') + ' mm' : '';
      }
      return { ...line, ...(changesDimensions ? { outsideConfirmed: false } : {}), po: side === 'po' ? { ...line.po, [key]: value } : line.po, job };
    }) }));
  const checks = reviewJobChecks(draft, {includeEditorChecks:true});
  const orderedChecks = [...checks.filter(issue=>issue.code!=='source-verified'),...checks.filter(issue=>issue.code==='source-verified')];
  const seek = (target, highlight=true) => {
    const field = Array.from(editorRef.current?.querySelectorAll('[data-review-target]') || [])
      .find(node => node.dataset.reviewTarget === target);
    if (field && !field.disabled) {
      if (highlight) setHighlightTargets(current=>new Set([...current,target]));
      field.focus({preventScroll:true});
      field.scrollIntoView({block:'center',behavior:'instant'});
    }
  };
  const fieldProps = (target, invalid=false) => ({
    'data-review-target':target,
    ...(invalid || attempted && checks.some(issue=>issue.target===target) ? {'aria-invalid':true} : {}),
    className: [invalid || attempted && checks.some(issue=>issue.target===target) ? 'review-field-invalid' : '',
      highlightTargets.has(target) ? 'review-target-highlight' : ''].filter(Boolean).join(' ')
  });
  const interactWithField = event => {
    const target = event.target.closest('[data-review-target]')?.dataset.reviewTarget;
    if (target) setHighlightTargets(current=>{
      if (!current.has(target)) return current;
      const next=new Set(current); next.delete(target); return next;
    });
  };
  const save = async event => {
    event.preventDefault();
    setAttempted(true);
    if (checks.length || hasOrderDimensionConflict(draft)) {
      if (orderedChecks[0]) seek(orderedChecks[0].target,false);
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({ ...draft, issues: [], status: 'Needs review', risk: 'low',
        product: draft.lineItems.length === 1 ? draft.lineItems[0].po.description : `${draft.lineItems.length} product lines` });
    } catch (err) {
      setError(err.status === 409 ? 'Another employee changed this order. Close this editor and reopen it to load the updated version.' : err.message || 'The job card was not saved.');
    } finally {
      setSaving(false);
    }
  };
  return <div className="modal-backdrop">
    <form className="order-modal guided-review" ref={editorRef} onSubmit={save} onPointerDownCapture={interactWithField} onKeyDownCapture={event=>{if (event.key!=='Tab' && event.key!=='Shift') interactWithField(event);}} role="dialog" aria-modal="true" aria-labelledby="review-title" noValidate>
      <div className="modal-heading"><div><h2 id="review-title">{order.generatedFromPo ? 'Review generated job card' : 'Enter or update job card'}</h2><p>Check your copy of the original PO and complete the production specifications before sending the card for approval.</p></div><button type="button" className="modal-close" onClick={onClose} disabled={saving} aria-label="Close">×</button></div>
      <section className="review-checklist" aria-labelledby="review-checklist-title">
        <div className="review-checklist-heading"><h3 id="review-checklist-title">Ready for review?</h3><span role="status">{checks.length ? `${checks.length} ${checks.length===1?'check':'checks'} left` : 'All required checks passed'}</span></div>
        {checks.length > 0 ? <><p>Choose a check to jump to the field that needs attention.</p><ul>
          {orderedChecks.map(issue => <li key={issue.code}><button type="button" onClick={()=>seek(issue.target)}>{issue.message}<span aria-hidden="true">↘</span></button></li>)}
        </ul></> : <p>Save to send this job card for approval. It will not be approved automatically.</p>}
      </section>
      <div className="job-header-fields">{headerFields.filter(([key])=>allowFinance || key!=='location').map(([key,label]) => <label key={key}>{label}{key==='jobNo'
        ? <input value={draft.jobOrderDetails?.jobNo || ''} placeholder="Assigned when saved" readOnly />
        : <input {...fieldProps('header-'+key)} value={draft.jobOrderDetails?.[key] || ''} onChange={event => changeHeader(key,event.target.value)} />}</label>)}
      {allowFinance && <label>Job card subtotal before tax<input {...fieldProps('po-subtotal')} inputMode="decimal"
        value={draft.totalValue || ''} onChange={event=>setDraft(current=>({...current,totalValue:event.target.value,sourceVerified:false}))} /></label>}</div>
      {draft.lineItems.map((line,index) => <section className="line-item-editor" key={line.lineId || index}>
        <div className="line-item-heading"><h3>Product line {index + 1}</h3>
          {draft.lineItems.length > 1 && <button type="button" className="remove-line-button" onClick={() => setDraft(current => ({ ...current, sourceVerified: false, lineItems: current.lineItems.filter((_,i) => i !== index) }))}>Remove line</button>}
        </div>
        <div className="line-item-sides">
          <div className="line-item-side"><h4>Extracted PO</h4><div className="line-item-fields">{poFields.filter(([key]) => allowFinance || !['rate','amount'].includes(key)).map(([key,label]) => <label key={key}>{label}<input {...fieldProps(reviewLineTarget(index,'po',key),key === 'size' && dimensionConflict(line).po)} value={line.po[key] || ''} onChange={event => changeLine(index,'po',key,event.target.value)} /></label>)}</div></div>
          <div className="line-item-side"><h4>Production specifications</h4><div className="line-item-fields">
            {specFields.map(([key,label]) => {
              const props = fieldProps(reviewLineTarget(index,'job',key), ['boxLength','boxWidth'].includes(key) && dimensionConflict(line).production);
              const change = event => changeLine(index,'job',key,event.target.value);
              if (key === 'ply') {
                const value = String(line.job.ply || '');
                return <label key={key}>{label}<select {...props} value={value} onChange={change}>
                  <option value="">Select ply</option>
                  {value && !plyOptions.includes(value) && <option value={value} disabled>Current value: {value}</option>}
                  {plyOptions.map(option => <option key={option} value={option}>{option}</option>)}
                </select></label>;
              }
              if (key === 'joint' || key === 'paperColor') {
                const options = key === 'joint' ? ['Glue','Pin','Both'] : ['Brown','White','Both'];
                const value = (key === 'joint' ? jointOption : paperColourOption)(line.job[key]);
                return <label key={key}>{label}<select {...props} value={value} onChange={change}><option value="">Select</option>{options.map(option => <option key={option}>{option}</option>)}</select></label>;
              }
              const numeric=key==='quantity' || dimensionFields.has(key);
              const input = numeric ? <input {...props} inputMode={key==='quantity'?'numeric':'decimal'}
                value={key==='quantity' ? formatQuantityNumber(line.job[key] || '') : line.job[key] || ''}
                onChange={event=>{const value=numericEdit(event.target.value,key==='quantity'); if (value!==null) changeLine(index,'job',key,value);}} /> :
                <input {...props} value={line.job[key] || ''} onChange={change} />;
              const required = ['quantity','boxLength','boxWidth','boxHeight'].includes(key);
              const requiredInput = required ? React.cloneElement(input, {'aria-required':true}) : input;
              return <label key={key}><span className="field-label">{required && <span className="required-mark" aria-hidden="true">*</span>}{label}</span>{dimensionFields.has(key) ? <span className="unit-field">{requiredInput}<small>mm</small></span> : requiredInput}</label>;
            })}
          </div></div>
        </div>
        <p><label>Print description (automatic)<input maxLength={110} value={line.printDescription ?? summarizePrintDescription(line.job.description || line.po.description)} onChange={event => {
          const value = event.target.value;
          setDraft(current => ({ ...current, sourceVerified: false, lineItems: current.lineItems.map((item,i) => i === index ? { ...item, printDescription: value } : item) }));
        }} /></label></p>
        {(dimensionConflict(line).production || dimensionConflict(line).po) && <p className="dimension-error" role="alert">Length must be greater than or equal to width. Correct the highlighted dimensions to continue.</p>}
        {line.po.dimensionType === 'internal' && <p className="modal-note">This PO explicitly specifies internal dimensions. Enter the production dimensions separately.</p>}
      </section>)}
      <button type="button" data-review-target="add-line" className="add-line-button" onClick={() => setDraft(current => ({ ...current, sourceVerified: false,
        lineItems: [...current.lineItems, { lineId: globalThis.crypto?.randomUUID?.() || `line-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, po: {}, job: {}, artwork: null }] }))}>Add missing PO line</button>
      {order.status === 'Needs review' && Boolean(visibleExtractionIssues(order.issues).length) &&
        <details className="review-reasons"><summary>Original extraction notes</summary><ul>{visibleExtractionIssues(order.issues).map((issue,i) => <li key={i}>{issue}</li>)}</ul></details>}
      <p><label><input type="checkbox" {...fieldProps('source-confirm')} checked={Boolean(draft.sourceVerified)} onChange={event => {
        const checked=event.target.checked;
        setDraft(current => ({ ...current, sourceVerified: checked, lineItems: current.lineItems.map(line=>({...line,outsideConfirmed:checked && line.po?.dimensionType==='internal' && ['boxLength','boxWidth','boxHeight'].every(key=>Boolean(line.job?.[key]))})) }));
      }} /> I checked the extracted details against the original PO and confirmed the production specifications.</label></p>
      <>{error && <p className="auth-error" role="alert">{error}</p>}<div className="modal-actions"><button type="button" className="return-button" disabled={saving} onClick={onClose}>Cancel</button>{!hasOrderDimensionConflict(draft) && <button type="submit" className="approve-button" disabled={saving || !draft.sourceVerified || checks.length>0}>{saving ? 'Saving…' : 'Save & send for approval'}</button>}</div></>
    </form>
  </div>;
}
