import React, { useEffect, useRef, useState } from 'react';

export default function HoldToConfirm({ disabled, onConfirm, name, label = 'Disable', className = 'disable-member-button' }) {
  const timer=useRef(null);
  const [holding,setHolding]=useState(false);
  const cancel=()=>{
    if (timer.current!==null) clearTimeout(timer.current);
    timer.current=null;
    setHolding(false);
  };
  useEffect(()=>()=>{if(timer.current!==null) clearTimeout(timer.current);},[]);
  function start(button) {
    if (disabled || timer.current!==null) return;
    setHolding(true);
    timer.current=setTimeout(()=>{
      timer.current=null; setHolding(false); onConfirm();
    },3000);
  }
  return <button type="button" disabled={disabled} className={className+' hold-confirm'+(holding?' is-holding':'')}
    aria-label={label + (name ? ' ' + name : '') + ' (hold to confirm)'} title={'Hold to ' + label.toLowerCase()}
    onPointerDown={event=>{if(event.button!==0) return; event.currentTarget.setPointerCapture(event.pointerId);start(event.currentTarget);}}
    onPointerMove={event=>{if(timer.current===null) return; const r=event.currentTarget.getBoundingClientRect();
      if(event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) cancel();}}
    onPointerUp={cancel} onPointerCancel={cancel} onLostPointerCapture={cancel} onBlur={cancel}
    onKeyDown={event=>{if(event.key===' ' || event.key==='Enter') {event.preventDefault();if(!event.repeat) start(event.currentTarget);}}}
    onKeyUp={event=>{if(event.key===' ' || event.key==='Enter') {event.preventDefault();cancel();}}}
    onClick={event=>event.preventDefault()}>
    <svg aria-hidden="true" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6m4-6v6"/></svg>
    {label}</button>;
}
