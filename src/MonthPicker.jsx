import React, { useEffect, useId, useRef, useState } from 'react';
import { deliveryIso } from './deliveryDates.mjs';

const monthNames = Array.from({ length: 12 }, (_, index) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, index, 1))));
export function monthLabel(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || '')) return 'Select month';
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(value + '-01T00:00:00Z'));
}
export function shiftMonth(value, delta) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || '')) return value;
  const [year, month] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + delta, 1)).toISOString().slice(0, 7);
}
export function periodLabel(month, range) {
  return range?.from && range?.to ? range.from + ' to ' + range.to : monthLabel(month);
}
export default function MonthPicker({ value, onChange, range=null, onRangeChange }) {
  const [open, setOpen] = useState(false);
  const [mode,setMode] = useState('month');
  const [cursor,setCursor] = useState(value);
  const [from,setFrom] = useState(''), [to,setTo] = useState('');
  const root=useRef(null), trigger=useRef(null), id=useId();
  useEffect(()=>{
    if (!open) return;
    const outside=event=>{if (!root.current?.contains(event.target)) setOpen(false);};
    const escape=event=>{if (event.key==='Escape') {setOpen(false);trigger.current?.focus();}};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[open]);
  function toggle() {
    if (!open) {
      setMode(range ? 'range' : 'month');
      setCursor(range?.from?.slice(0,7) || value);
      setFrom(range?.from || ''); setTo(range?.to || '');
    }
    setOpen(!open);
  }
  function close() {setOpen(false);trigger.current?.focus();}
  function chooseMonth(next) {
    if (!/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(next)) return;
    onRangeChange?.(null); onChange(next); close();
  }
  function chooseDay(day) {
    if (!from || to) {setFrom(day);setTo('');}
    else if (day<from) {setTo(from);setFrom(day);}
    else setTo(day);
  }
  const valid=!!from && !!to && deliveryIso(from)===from && deliveryIso(to)===to && from<=to;
  const [year,month]=(cursor || value).split('-').map(Number);
  const firstDay=new Date(Date.UTC(year,month-1,1)).getUTCDay();
  const days=new Date(Date.UTC(year,month,0)).getUTCDate();
  const move=delta=>{const next=shiftMonth(cursor,delta); if (Number(next.slice(0,4))>=2000 && Number(next.slice(0,4))<=2199) setCursor(next);};
  return <div className="month-picker" ref={root}>
    <span className="month-picker-label" id={id+'-label'}>Reporting period</span>
    <div className="month-picker-control">
      <button ref={trigger} type="button" className="month-picker-trigger" aria-labelledby={id+'-label '+id+'-value'}
        aria-expanded={open} aria-controls={id+'-options'} onClick={toggle}>
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg>
        <span id={id+'-value'}>{periodLabel(value,range)}</span><span aria-hidden="true">⌄</span>
      </button>
    </div>
    {open && <div id={id+'-options'} className="month-picker-popover" role="group" aria-label="Choose reporting period">
      {onRangeChange && <div className="period-mode">
        <button type="button" aria-pressed={mode==='month'} onClick={()=>setMode('month')}>Month</button>
        <button type="button" aria-pressed={mode==='range'} onClick={()=>setMode('range')}>Date range</button>
      </div>}
      {mode==='month' ? <>
        <div className="month-picker-year">
          <button type="button" aria-label="Previous year" disabled={year<=2000} onClick={()=>move(-12)}>‹</button>
          <b aria-live="polite">{year}</b>
          <button type="button" aria-label="Next year" disabled={year>=2199} onClick={()=>move(12)}>›</button>
        </div>
        <div className="month-picker-grid">{monthNames.map((name,index)=>{
          const candidate=year+'-'+String(index+1).padStart(2,'0');
          return <button key={name} type="button" aria-pressed={!range && candidate===value} onClick={()=>chooseMonth(candidate)}>{name}</button>;
        })}</div>
      </> : <>
        <div className="month-picker-year">
          <button type="button" aria-label="Previous month" onClick={()=>move(-1)}>‹</button>
          <b aria-live="polite">{monthLabel(cursor)}</b>
          <button type="button" aria-label="Next month" onClick={()=>move(1)}>›</button>
        </div>
        <div className="period-calendar">
          {['Su','Mo','Tu','We','Th','Fr','Sa'].map(day=><small key={day}>{day}</small>)}
          {Array.from({length:firstDay},(_,i)=><span key={'empty'+i}/>)}
          {Array.from({length:days},(_,i)=>{
            const day=cursor+'-'+String(i+1).padStart(2,'0');
            return <button key={day} type="button" aria-label={day} aria-pressed={day===from || day===to}
              className={from && to && day>=from && day<=to ? 'in-range' : ''} onClick={()=>chooseDay(day)}>{i+1}</button>;
          })}
        </div>
        <div className="period-inputs">
          <label>From<input type="date" value={from} min="2000-01-01" max="2199-12-31" onChange={e=>setFrom(e.target.value)}/></label>
          <label>To<input type="date" value={to} min={from || '2000-01-01'} max="2199-12-31" onChange={e=>setTo(e.target.value)}/></label>
        </div>
        <button className="primary-button period-apply" type="button" disabled={!valid} onClick={()=>{onRangeChange({from,to});close();}}>Apply range</button>
      </>}
    </div>}
  </div>;
}
