import React, { useState } from 'react';
import { matchesWorkFilter, workFilters } from './workQueue.mjs';

const dueFmt = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const emptyText = {
  action: 'Nothing needs your action right now. Check All open to see orders with someone else.',
  overdue: 'No open orders with a confirmed past due date.',
  missing: 'Every open order has a recognized due date.',
  all: 'No open orders for this account.'
};

export default function WorkQueue({ items, onOpen, mobile = false, view, onViewChange, paymentDetails }) {
  const [localView, setLocalView] = useState({filter:'action',query:''});
  const {filter,query} = view || localView;
  const updateView = onViewChange || setLocalView;
  const setFilter = filter => updateView(previous => ({...previous,filter}));
  const setQuery = query => updateView(previous => ({...previous,query}));
  const normalized = query.trim().toLowerCase();
  const visible = items.filter(item => matchesWorkFilter(item,filter) &&
    (!normalized || [item.customer,item.po,item.id].some(v=>v.toLowerCase().includes(normalized))));
  return <section className="panel work-queue" aria-labelledby="work-list-heading">
    <header className="panel-heading">
      <h2 id="work-list-heading">{mobile ? 'Work queue · view only' : 'Next actions'}</h2>
      <p>Overdue orders come first. Deadlines use Dubai time; dates we can’t read are never assumed.</p>
    </header>
    <div className="work-tools">
      <div className="work-filters" role="group" aria-label="Task filters">
        {workFilters.map(([key,label])=><button className={'work-filter'+(filter===key?' is-current':'')}
            type="button" key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>
          {label} <span>{items.filter(item=>matchesWorkFilter(item,key)).length}</span>
        </button>)}
      </div>
      <label className="work-search">Search work queue
        <input value={query} onChange={event=>setQuery(event.target.value)} type="search" placeholder="Client, PO or job number" />
      </label>
    </div>
    <p className="work-count" aria-live="polite">{visible.length} {visible.length===1 ? 'order' : 'orders'} shown</p>
    {visible.length ? <ul className="work-list">
      {visible.map(item=><li className="work-row" key={item.id}>
        <div className="work-client">
          <b>{item.customer}</b>
          <small>{item.po ? 'PO '+item.po+' · ' : ''}{item.id}</small>
        </div>
        <div className="work-next">
          <b>{item.action}</b>
          {item.returnReason && <p><b>Return reason:</b> {item.returnReason}</p>}
          {item.status==='Returned' && !item.returnReason && <p>See the job card for details, or ask your moderator.</p>}
        </div>
        <div className="work-deadline">
          <span className={'work-due'+(item.overdue?' is-overdue':item.dueToday?' is-today':'')}>
            {item.overdue ? 'Delivery overdue' : item.dueToday ? 'Delivery today' : item.due ? 'Delivery scheduled' : 'No delivery date'}
          </span>
          {item.due && <time dateTime={item.due}>{dueFmt.format(new Date(item.due+'T00:00:00Z'))}</time>}
          {paymentDetails?.[item.id]?.next && <small>Payment {paymentDetails[item.id].next.estimated ? 'estimated ' : ''}due {dueFmt.format(new Date(paymentDetails[item.id].next.due+'T00:00:00Z'))}</small>}
          {paymentDetails?.[item.id]?.state==='Paid' && <small>Payment paid</small>}
        </div>
        <button type="button" className="return-button work-open" onClick={()=>onOpen(item.id)}
          aria-label={'Open order '+item.id+' for '+item.customer}>Open order</button>
      </li>)}
    </ul> : <p className="work-empty">{normalized ? 'No orders match that search.' : emptyText[filter]}</p>}
  </section>;
}
