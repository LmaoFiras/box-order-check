import React, { useEffect, useRef, useState } from 'react';

export default function OrderSourceMenu({ onUpload, onManual, onHistory }) {
  const [open,setOpen] = useState(false);
  const root=useRef(null);
  const trigger=useRef(null);
  useEffect(()=>{
    if (!open) return;
    const outside=event=>{if (!root.current?.contains(event.target)) setOpen(false);};
    const escape=event=>{if (event.key==='Escape') {setOpen(false);trigger.current?.focus();}};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[open]);
  const choose=action=>{setOpen(false);action();};
  return <div className="order-source-menu" ref={root}>
    <button ref={trigger} type="button" className="primary-button" aria-expanded={open} aria-controls="order-source-options" onClick={()=>setOpen(!open)}>
      <svg className="add-order-icon" aria-hidden="true" viewBox="0 0 20 20"><path d="M10 4v12M4 10h12" /></svg> Add purchase order <span aria-hidden="true">▾</span>
    </button>
    {open && <div className="order-source-options" id="order-source-options" role="group" aria-label="Choose order source">
      <button type="button" aria-label="Upload customer PO" onClick={()=>choose(onUpload)}><b>Upload customer PO</b><small>PDF, image or spreadsheet</small></button>
      <button type="button" aria-label="Enter details manually" onClick={()=>choose(onManual)}><b>Enter details manually</b><small>Create a card from entered details</small></button>
      <button type="button" aria-label="Reorder from client history" onClick={()=>choose(onHistory)}><b>Reorder from client history</b><small>Open a client’s previous orders</small></button>
    </div>}
  </div>;
}
