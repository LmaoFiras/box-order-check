import React, { useEffect, useRef, useState } from 'react';
import { printSheetHtml } from './printLayout.mjs';

export default function JobPrintPreview({ order, lines, onClose, onPrint }) {
  const dialog = useRef(null);
  const [page, setPage] = useState(0);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);
  const line = lines[page] || {};
  return <dialog ref={dialog} className="job-print-preview" aria-labelledby="print-preview-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="print-preview-heading"><div><h2 id="print-preview-title">Job card print preview</h2>
      <p>Review the sheet before printing.</p></div><button type="button" className="return-button" onClick={onClose}>Close preview</button></div>
    <div className="print-preview-paper" dangerouslySetInnerHTML={{ __html: printSheetHtml({ ...order, lineItems: [line] }) }} />
    <div className="print-preview-actions">
      {lines.length > 1 && <div className="print-preview-pages">
        <button type="button" className="return-button" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button>
        <span>Sheet {page+1} of {lines.length}</span>
        <button type="button" className="return-button" disabled={page===lines.length-1} onClick={()=>setPage(p=>p+1)}>Next</button>
      </div>}
      <button type="button" className="print-job-button" onClick={onPrint}>Print job card</button>
    </div>
  </dialog>;
}
