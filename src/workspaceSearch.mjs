import { paymentState, nextPaymentDue } from './financeReports.mjs';

const normalize = value => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const words = value => normalize(value).split(' ').filter(Boolean);

// Bounded edit distance keeps typo matching inexpensive for long search terms.
function distance(a,b,limit) {
  if (Math.abs(a.length-b.length)>limit) return limit+1;
  let previous=Array.from({length:b.length+1},(_,i)=>i);
  for (let i=1;i<=a.length;i++) {
    const current=[i];
    for (let j=1;j<=b.length;j++) current[j]=Math.min(current[j-1]+1,previous[j]+1,previous[j-1]+(a[i-1]===b[j-1]?0:1));
    if (Math.min(...current)>limit) return limit+1;
    previous=current;
  }
  return previous[b.length];
}
function matchTerm(term,word) {
  if (term===word) return 12;
  if (word.startsWith(term)) return 9;
  if (term.length>=3 && word.includes(term)) return 6;
  const limit=term.length>=5?2:term.length>=4?1:0;
  return limit && distance(term,word,limit)<=limit ? 4 : 0;
}
export function searchWorkspace(entries,query,limit=16) {
  const terms=words(query);
  if (!terms.length) return [...entries.filter(entry=>entry.kind==='page' && entry.suggested),
    ...entries.filter(entry=>entry.kind==='order' && entry.suggested).slice(0,5)].slice(0,limit);
  const phrase=normalize(query);
  return entries.map((entry,index)=>{
    const title=normalize(entry.title), titleWords=words(entry.title);
    const all=[...titleWords,...words(entry.keywords)];
    let score=title.includes(phrase)?18:0;
    for (const term of terms) {
      const best=Math.max(0,...all.map(word=>matchTerm(term,word)));
      if (!best) return null;
      score+=best+Math.max(0,...titleWords.map(word=>matchTerm(term,word)))*0.35;
    }
    return {entry,score,index};
  }).filter(Boolean).sort((a,b)=>b.score-a.score || a.index-b.index).slice(0,limit).map(result=>result.entry);
}

export function workspaceEntries({orders=[],clients=[],finance=[],staff=[],role,mobile=false}) {
  const admin=role==='admin', canEdit=admin || role==='sales';
  const pages=[
    ['orders','Order desk','purchase orders job cards orders'],
    ['work','My work','tasks next actions overdue deadlines'],
    ['settings','Settings','preferences tutorial password dark mode'],
    ...(!mobile && canEdit ? [['clients','Clients','customers companies purchase order history']] : []),
    ...(!mobile && admin ? [['progress','Staff performance','employee team statistics'],['sales','Monthly sales','reports revenue invoice PO value'],
      ['payments','Payments','invoices payment due dates'],['employees','Employee accounts','staff users roles moderator salesperson']] : [])
  ].map(([id,title,keywords])=>({kind:'page',id,title,subtitle:'Workspace page',keywords,suggested:true}));
  const orderEntries=orders.filter(order=>admin || order.status!=='Deleted').map(order=>({
    kind:'order',id:order.id,title:order.customer || 'Unnamed customer',
    subtitle:[order.jobOrderDetails?.jobNo || 'PO draft',order.jobOrderDetails?.lpoNumber,order.status].filter(Boolean).join(' · '),
    keywords:[order.id,order.jobOrderDetails?.jobNo,order.jobOrderDetails?.lpoNumber,order.customer,order.product,order.status,
      order.due,order.ownerName,...(order.lineItems||[]).flatMap(line=>[line.po?.itemCode,line.po?.description,line.po?.size,line.job?.description,
        line.job?.boxLength,line.job?.boxWidth,line.job?.boxHeight])].filter(Boolean).join(' '),suggested:true
  }));
  const clientEntries=!mobile && canEdit ? clients.map(client=>({kind:'client',id:client.id,title:client.name,subtitle:'Client history',
    keywords:[client.name,client.trn,client.contact,client.address,...(client.orders||[]).map(order=>order.poNumber)].filter(Boolean).join(' ')})) : [];
  const financeEntries=!mobile && admin ? finance.map(row=>({kind:'payment',id:row.id,title:row.record?.invoiceNumber || row.poNumber || row.customer,
    subtitle:[row.customer,'Payment tracking'].filter(Boolean).join(' · '),
    keywords:[row.customer,row.poNumber,row.poDate,row.record?.invoiceNumber,row.record?.invoiceDate,row.record?.paidDate,
      paymentState(row.record||{},undefined,row),nextPaymentDue(row.record||{},row)].filter(Boolean).join(' ')})) : [];
  const staffEntries=!mobile && admin ? staff.map(person=>({kind:'staff',id:person.id,title:person.name,subtitle:'Staff performance',
    keywords:[person.name,person.username,person.email,person.role,person.active?'active':'disabled'].join(' ')})) : [];
  return [...orderEntries,...clientEntries,...financeEntries,...staffEntries,...pages];
}
