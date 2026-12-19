import React, { useEffect, useMemo, useRef, useState } from 'react';
import { teamApi } from './teamClient.js';
import { searchWorkspace, workspaceEntries } from './workspaceSearch.mjs';
import './global-search.css';

export default function GlobalSearch({ orders, role, mobile=false, onNavigate }) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const [active,setActive]=useState(0);
  const [extra,setExtra]=useState({clients:[],finance:[],staff:[]});
  const [partial,setPartial]=useState(false);
  const trigger=useRef(null), dialog=useRef(null), input=useRef(null), list=useRef(null);
  const entries=useMemo(()=>workspaceEntries({orders,...extra,role,mobile}),[orders,extra,role,mobile]);
  const results=useMemo(()=>searchWorkspace(entries,query),[entries,query]);
  const show=()=>{setQuery('');setActive(0);setPartial(false);setExtra({clients:[],finance:[],staff:[]});setOpen(true);};
  function dismiss() {setOpen(false);requestAnimationFrame(()=>trigger.current?.focus());}
  function choose(result) {if (!result) return;setOpen(false);onNavigate(result);}
  useEffect(()=>{
    const shortcut=event=>{
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k' && !event.altKey) {
        if (!open && document.querySelector('dialog[open], .modal-backdrop')) return;
        event.preventDefault();
        if (open) dismiss(); else show();
      }
    };
    document.addEventListener('keydown',shortcut);
    return ()=>document.removeEventListener('keydown',shortcut);
  },[open]);
  useEffect(()=>{
    if (!open) return;
    dialog.current?.showModal();input.current?.focus();
    let current=true;
    const requests=[];
    if (!mobile && ['admin','sales'].includes(role)) requests.push(['clients',teamApi.clients(),'clients']);
    if (!mobile && role==='admin') {
      requests.push(['finance',teamApi.finance(),'rows'],['staff',teamApi.users(),'users']);
    }
    Promise.allSettled(requests.map(([,promise])=>promise)).then(settled=>{
      if (!current) return;
      const loaded={clients:[],finance:[],staff:[]};
      settled.forEach((result,index)=>{
        if (result.status==='fulfilled') {
          const key=requests[index][0], values=result.value[requests[index][2]] || [];
          loaded[key]=key==='staff' ? values.filter(person=>person.role!=='admin') : values;
        }
      });
      setExtra(loaded);setPartial(settled.some(result=>result.status==='rejected'));
    });
    return ()=>{current=false;};
  },[open,role,mobile]);
  useEffect(()=>{
    if (open) list.current?.querySelector('[data-active=true]')?.scrollIntoView({block:'nearest'});
  },[active,open,results]);
  function keyDown(event) {
    if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault();
      if (results.length) setActive(index=>(index+(event.key==='ArrowDown'?1:-1)+results.length)%results.length);
    } else if (event.key==='Enter') {event.preventDefault();choose(results[active]);}
  }
  return <>
    <button ref={trigger} type="button" className="workspace-search-trigger" aria-label="Search workspace" title="Search workspace (Ctrl+K)" aria-haspopup="dialog" aria-expanded={open} onClick={show}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>
    </button>
    {open && <dialog ref={dialog} className="global-search-dialog" aria-labelledby="global-search-title" onCancel={event=>{event.preventDefault();dismiss();}}
      onMouseDown={event=>{if(event.target===event.currentTarget) dismiss();}}>
      <div className="global-search-content">
        <header><div><h2 id="global-search-title">Search workspace</h2><p>Find orders, clients and workspace pages.</p></div>
          <button type="button" className="modal-close" aria-label="Close search" onClick={dismiss}>×</button></header>
        <input ref={input} type="search" role="combobox" aria-label="Search workspace" aria-autocomplete="list" aria-expanded="true"
          aria-controls="global-search-results" aria-activedescendant={results[active] ? 'search-result-'+active : undefined}
          placeholder="Try a client, PO number or job description…" maxLength={120} value={query}
          onChange={event=>{setQuery(event.target.value);setActive(0);}} onKeyDown={keyDown} />
        <p className="search-results-label" aria-live="polite">{query.trim() ? results.length+' matching results' : 'Suggested places and recent orders'}</p>
        <div ref={list} id="global-search-results" className="global-search-results" role="listbox" aria-label="Search results">
          {results.map((result,index)=><div key={result.kind+'-'+result.id} id={'search-result-'+index} role="option" aria-selected={active===index}
            data-active={active===index} className="global-search-result" onMouseDown={event=>event.preventDefault()}
            onMouseEnter={()=>setActive(index)} onClick={()=>choose(result)}>
            <span className="search-result-kind">{({order:'Order',client:'Client',payment:'Payment',staff:'Staff',page:'Page'})[result.kind]}</span>
            <span><b>{result.title}</b><small>{result.subtitle}</small></span><span aria-hidden="true">↗</span>
          </div>)}
        </div>
        {!results.length && <p className="search-empty">No matches. Try a shorter name, PO number or job number.</p>}
        {partial && <p className="search-empty" role="status">Some records could not be loaded. Try reopening search.</p>}
      </div>
    </dialog>}
  </>;
}
