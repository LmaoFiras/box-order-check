import React, { useEffect, useState } from 'react';
import { teamApi } from './teamClient.js';
import { roleLabel } from './WorkspaceControls.jsx';
import MonthPicker from './MonthPicker.jsx';
import { dubaiDate } from './deliveryDates.mjs';

export default function StaffPerformance({ focusId='' }) {
  const [staff,setStaff] = useState(null);
  const [error,setError] = useState('');
  const [month,setMonth] = useState(()=>dubaiDate().slice(0,7));
  const [range,setRange] = useState(null);
  useEffect(()=>{
    let active=true;
    setStaff(null); setError('');
    teamApi.staffPerformance(month,range).then(result=>{if(active) setStaff(result.staff || []);})
      .catch(err=>{if(active) {setError(err.message);setStaff([]);}});
    return ()=>{active=false;};
  },[month,range]);
  useEffect(()=>{
    if (staff && focusId) Array.from(document.querySelectorAll('[data-staff-id]')).find(node=>node.dataset.staffId===focusId)?.scrollIntoView({block:'center'});
  },[staff,focusId]);
  return <section className="panel staff-performance" aria-label="Staff performance">
    <MonthPicker value={month} onChange={setMonth} range={range} onRangeChange={setRange}/>
    {error && <p role="alert" className="auth-error">{error}</p>}
    {staff===null ? <p>Loading staff summaries…</p> : staff.length===0 ? <p>No employees to show.</p> :
      <div className="staff-performance-list">{staff.map(person=><article key={person.id} data-staff-id={person.id} className={'staff-performance-row'+(focusId===person.id?' search-focused':'')}>
        <div><h3>{person.name}</h3><small>{roleLabel(person.role)}{!person.active && ' · Disabled'}</small></div>
        <dl>
          {[['Clients added',person.clients],['Orders owned',person.orders],['Needs review',person.needsReview],
            ['In production',person.inProduction],['Completed',person.completed],['Approved',person.approved],['Returned',person.returned]]
            .map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </article>)}</div>}
  </section>;
}
