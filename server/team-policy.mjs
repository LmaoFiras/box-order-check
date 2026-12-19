import { randomUUID } from 'node:crypto';
import { dubaiDate, orderDueDate } from '../src/deliveryDates.mjs';
import { hasOrderDimensionConflict, validateReviewedJob } from '../src/generateJob.mjs';

const roles = new Map([['manager','moderator'],['operator','sales'],['moderator','moderator'],['sales','sales'],['admin','admin']]);
export const normalizeRole = role => roles.get(role) || '';
export const statuses = new Set(['Needs review', 'Returned', 'Approved', 'In production', 'Completed', 'Generated', 'On hold', 'Deleted']);
const publicTop = ['id','clientId','customer','supplier','product','due','salesperson','status','risk','sourcePoId','sourceLineNumber','sourceMethod','sourceConfidence','sourceVerified','generatedFromPo','ownerId','revision','createdAt','updatedAt','decision'];
const adminTop = ['companyContact','companyTrn','customerAddress','supplierTrn','deliveryAddress','paymentDays','paymentTermsText','paymentStatus','paymentReference','paymentNotes','paymentAmount','paymentMethod','paymentDate','paymentDueDate','totalValue','tax','netTotal','poTotalValue','buyerCompany','currency'];
const paymentKeys = ['paymentStatus','paymentReference','paymentNotes','paymentAmount','paymentMethod','paymentDate','paymentDueDate'];
const publicHeader = ['customerName','jobNo','lpoNumber','lpoDate','jobDate','deliveryDate'];
const lineMeta = ['lineId','outsideConfirmed'];
const poKeys = ['itemCode','description','size','board','quantity','delivery','dimensionBasis','dimensionType','requestedDelivery','sourceQuantity'];
const productionKeys = ['boxLength','boxWidth','boxHeight','sheetWidth','sheetLength','score1','score2','score3','paperColor','flute','ply','paperCombination','joint','printing','colorCount','deliveryMode','finishedQuantity','startingTime','endingTime'];
const privilegedLine = ['rate','amount','currentPrice','unitPrice'];
const editable = ['customer','supplier','product','due','sourcePoId','sourceLineNumber','sourceMethod','sourceConfidence','sourceVerified','generatedFromPo'];
const allowedSource = new Set(['Scanned PDF (OCR)','Image scan (OCR)','Mixed PDF (text + OCR)','PDF text','Spreadsheet','OpenAI document reading','OpenAI','Manual']);
const confidential = /(?:\b(?:a\.?e\.?d\.?|dhs?|dirhams?|usd|eur|gbp|vat|tax registration|iban|swift|bank account|payment|sub\s*total|grand total|amount|unit price|price|rate|discount|balance due|wire transfer|trn|invoice total)\b|[€£$]|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d -]{8,}\d)/i;
const issuesSafe = (s) => typeof s === 'string' && !confidential.test(s) && !s.includes('|');
const str = (v, max = 400) => typeof v === 'string' || typeof v === 'number' && Number.isFinite(v) ? String(v).replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0,max) : '';
export const fail = (status,message) => { throw Object.assign(new Error(message),{status}); };
export const cleanId = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,180}$/.test(value) ? value : '';
const scalar = (k,v) => {
  if (['sourceVerified','generatedFromPo','outsideConfirmed'].includes(k)) return v === true;
  if (['sourceLineNumber','sourceConfidence','revision'].includes(k)) return typeof v === 'number' && Number.isFinite(v) ? v : null;
  if (k === 'sourceMethod') return allowedSource.has(v) ? v : '';
  return str(v, 500);
};
const textFields = (obj,keys) => Object.fromEntries(keys.filter(k=>Object.hasOwn(obj||{},k)).map(k=>[k,scalar(k,obj[k])]));
const cappedArray = (input,n) => Array.isArray(input) ? input.slice(0,n) : [];
const normal = str => String(str || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export const customerKey = str => /^unknown (?:customer|client)$/.test(normal(str)) ? '' : normal(str);
const cleanRef = ref => cleanId(ref?.id) ? {id:ref.id,name:str(ref.name,160),type:str(ref.type,120)} : null;
const cleanRefs = refs => Object.fromEntries(['po','job','artwork'].map(k=>[k,cleanRef(refs?.[k])]).filter(([,v])=>v));
const finitePositive = v => {const m=/^(\d[\d,]*(?:\.\d+)?)\s*(?:pcs?|pieces|nos?|units?|boxes?|cartons?)?$/i.exec(String(v??'').trim()); return m ? Number(m[1].replace(/,/g,'')) : 0;};
const headerFields = [...publicHeader,'location'];
const plainIssues = values => cappedArray(values,120).map(v=>str(v,450)).filter(Boolean);

function safeText(k,value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value !== 'string') return '';
  if (['id','ownerId','clientId','sourcePoId','lineId'].includes(k)) return cleanId(value);
  if (['due','deliveryDate','lpoDate','jobDate','requestedDelivery'].includes(k)) {
    return /^[A-Za-z0-9/., -]{1,40}$/.test(value) && !/payment|price|amount|balance|AED|invoice/i.test(value) ? value : '';
  }
  if (['quantity','finishedQuantity','boxLength','boxWidth','boxHeight','sheetWidth','sheetLength','score1','score2','score3','ply','colorCount'].includes(k)) {
    return /^\d[\d,.]*\s*(?:mm|cm|pcs?|pieces|nos?|units?|boxes?|cartons?)?$/i.test(value) ? value : '';
  }
  if (k==='size') return /^\d[\d,.]*(?:\s*[x×*]\s*\d[\d,.]*){1,2}\s*(?:cm|mm)?$/i.test(value) ? value : '';
  if (['description','board','product','paperCombination','joint','printing','deliveryMode','reason'].includes(k)) {
    // Layout fallbacks can inadvertently include an entire priced PO row. Unstructured columns are not safe to forward.
    value=value.split('|')[0].trim();
    // Bare numeric rates in column-like OCR text are not safe to display as a description.
    if (/(?:^|\s)\d[\d,.]*\.\d{2}(?=\s|$)/.test(value.replace(/\b\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?(?:\s*[x×*]\s*\d+(?:\.\d+)?)?\s*(?:mm|cm)?/gi,''))) return '';
    if (confidential.test(value)) return '';
  } else if (['lpoNumber','jobNo','itemCode'].includes(k)) {
    return /^[A-Za-z0-9._\/# -]{1,52}$/.test(value) && !/payment|price|amount|balance|AED/i.test(value) ? value : '';
  } else if (!['status','risk','sourceMethod','createdAt','updatedAt','at'].includes(k) && confidential.test(value)) {
    return '';
  }
  return value;
}
const publicValues = (obj,keys) => Object.fromEntries(Object.entries(textFields(obj,keys)).map(([k,v])=>[k,safeText(k,v)]));
const keepLine = (line, i, orderId) => ({
  lineId: cleanId(line?.lineId) || (orderId.slice(0,150) + '-line-' + (i+1)),
  outsideConfirmed: line?.outsideConfirmed===true,
  po: textFields(line?.po,[...poKeys,...privilegedLine]),
  job: textFields(line?.job,[...poKeys,...productionKeys,...privilegedLine]),
  ...(typeof line?.printDescription === 'string' ? {printDescription:str(line.printDescription,110)} : {}),
  ...(cleanRef(line?.artwork) ? {artwork:cleanRef(line.artwork)}:{}),
  ...(typeof line?.additionalDescription === 'string' ? {additionalDescription:str(line.additionalDescription,1200),
    additionalDescriptionBy:str(line.additionalDescriptionBy,40),additionalDescriptionEnabled:line.additionalDescriptionEnabled === true}:{}),
});

export function representOrder(order, role, ownerName) {
  const revision = order.revision ?? 1;
  if (role === 'admin') return { ...order, revision, ownerName };
  const data = publicValues(order,publicTop.filter(k=>k!=='decision'));
  const lines = cappedArray(order.lineItems,200);
  const oldIssues = plainIssues(order.issues);
  const issues = oldIssues.filter(issuesSafe);
  if (issues.length < oldIssues.length) issues.push('Finance or source details require administrator review.');
  const decision = order.decision && {
    action: ['approve','return'].includes(order.decision.action) ? order.decision.action : '',
    at: str(order.decision.at), role: str(order.decision.role), reason: safeText('reason',str(order.decision.reason))
  };
  return { ...data, revision, ownerName, ...(role==='moderator' ? textFields(order,paymentKeys) : {}), ...(decision?{decision}:{}), issues,
    ...(order.jobOrderDetails?{jobOrderDetails:publicValues(order.jobOrderDetails,publicHeader)}:{}),
    ...(Array.isArray(order.lineItems)?{lineItems:lines.map(l=>({
      ...publicValues(l,lineMeta),po:publicValues(l.po,poKeys),job:publicValues(l.job,[...poKeys,...productionKeys]),
      ...(typeof l.printDescription === 'string' ? {printDescription:safeText('description',l.printDescription)} : {})
    }))}:{}),
    ...(order.po?{po:publicValues(order.po,poKeys)}:{}),
    ...(order.job?{job:publicValues(order.job,[...poKeys,...productionKeys])}:{}),
  };
}

export function projectWrite({ incoming, existing, user, now }) {
  const admin = user.role === 'admin';
  const id = incoming.id;
  const previous = existing || {};
  const next = {
    ...previous, ...textFields(incoming,editable),
    id, createdAt: previous.createdAt || now, updatedAt: now, revision: (existing ? (previous.revision ?? 1) : 0)+1,
    ...(!existing ? {createdById:user.id} : {}),
    status: existing ? previous.status : 'Needs review',
    risk: ['high','medium','low'].includes(incoming.risk) ? incoming.risk : previous.risk || 'medium',
    ownerId: previous.ownerId || (!existing && user.role === 'sales' ? user.id : ''),
  };
  if (!admin && existing) for (const k of ['sourcePoId','sourceLineNumber','sourceMethod','sourceConfidence','generatedFromPo']) {
    if (Object.hasOwn(previous,k)) next[k]=previous[k];
    else delete next[k];
  }
  if (admin || !existing) Object.assign(next,textFields(incoming,admin ? adminTop : adminTop.filter(k=>!paymentKeys.includes(k))));
  if (admin && Object.hasOwn(incoming,'ownerId')) {
    if (incoming.ownerId && !cleanId(incoming.ownerId)) fail(400,'Choose a valid salesperson.');
    next.ownerId = cleanId(incoming.ownerId);
  }
  if (incoming.jobOrderDetails && typeof incoming.jobOrderDetails === 'object') {
    next.jobOrderDetails = { ...previous.jobOrderDetails, ...textFields(incoming.jobOrderDetails, admin || !existing ? headerFields : publicHeader) };
  }
  if (Array.isArray(incoming.lineItems)) {
    if (incoming.lineItems.length>200 || incoming.lineItems.some(l=>!l||typeof l!=='object'||Array.isArray(l))) fail(400,'Enter up to 200 valid product lines.');
    next.lineItems=incoming.lineItems.map((line,i)=>{
      const saved=keepLine(line,i,id);
      const old=previous.lineItems?.find(l=>l.lineId===saved.lineId);
      if (existing && !admin) {
        for (const side of ['po','job']) {
          for (const key of privilegedLine) {
            delete saved[side][key];
            if (old && Object.hasOwn(old[side]||{},key)) saved[side][key]=old[side][key];
          }
        }
        delete saved.artwork;
        if (old?.artwork) saved.artwork=old.artwork;
        for (const k of ['additionalDescription','additionalDescriptionBy','additionalDescriptionEnabled']) {
          delete saved[k];
          if (old && Object.hasOwn(old,k)) saved[k]=old[k];
        }
      }
      return saved;
    });
    if (new Set(next.lineItems.map(l=>l.lineId)).size!==next.lineItems.length) fail(400,'Each product line must have a distinct ID.');
  }
  for (const side of ['po','job']) if (incoming[side] && (!existing || admin)) next[side]=textFields(incoming[side], [...poKeys,...privilegedLine,...productionKeys]);
  if (incoming.attachments && (!existing || admin)) next.attachments=cleanRefs(incoming.attachments);
  if (Array.isArray(incoming.issues)) {
    next.issues=plainIssues(incoming.issues);
    if (!admin && existing) next.issues=[...new Set([...next.issues.filter(issuesSafe),...plainIssues(previous.issues).filter(x=>!issuesSafe(x))])];
  } else next.issues=plainIssues(previous.issues);
  return next;
}

export function guardClient(store, order, previous, user) {
  if (order.ownerId && !store.users.some(u=>u.id===order.ownerId&&(u.active||u.id===previous?.ownerId)&&normalizeRole(u.role)==='sales')) fail(400,'Choose an active salesperson.');
  const key = customerKey(order.customer || order.jobOrderDetails?.customerName);
  if (!key) {delete order.clientId;return;}
  store.clients ||= [];
  const previousOwner=previous?.ownerId || order.ownerId || '';
  let client = store.clients.find(c=>c.key===key && (c.ownerId || '')===previousOwner) || store.clients.find(c=>c.key===key);
  if (!client) {
    const legacyOrder = store.orders.find(o=>o.id!==order.id&&customerKey(o.customer||o.jobOrderDetails?.customerName)===key&&o.ownerId);
    client = { id: legacyOrder?.clientId || 'client-'+randomUUID(), key, ownerId: legacyOrder?.ownerId || order.ownerId || '',
      introducedById:legacyOrder ? legacyOrder.createdById || '' : order.ownerId || user.id };
    store.clients.push(client);
  }
  const previousKey=customerKey(previous?.customer || previous?.jobOrderDetails?.customerName);
  const sameClient=previousKey===key;
  if (['admin','moderator'].includes(user.role) && sameClient && (previous?.ownerId || '') !== (order.ownerId || '')) {
    client.ownerId=order.ownerId;
    if (!store.clients.includes(client)) store.clients.push(client);
    for (const other of store.orders) {
      if (other.id===order.id || customerKey(other.customer||other.jobOrderDetails?.customerName)!==key) continue;
      other.ownerId=order.ownerId;
      other.clientId=client.id;
      other.revision=(other.revision??1)+1;other.updatedAt=order.updatedAt;
    }
  } else if (client.ownerId && order.ownerId !== client.ownerId) {
    if (user.role === 'admin' && !order.ownerId) order.ownerId=client.ownerId;
    else fail(409,'This client cannot be assigned to that account. Ask the administrator.');
  } else if (order.ownerId && !client.ownerId) {
    client.ownerId=order.ownerId;
    if (!store.clients.includes(client)) store.clients.push(client);
  }
  client.name ||= String(order.customer || order.jobOrderDetails?.customerName || '').trim();
  let enriched=false;
  for (const [field,source] of [['trn','companyTrn'],['contact','companyContact'],['address','customerAddress']]) {
    if (!client[field] && order[source]) { client[field]=str(order[source],300); enriched=true; }
    if (client[field]) order[source]=client[field];
  }
  client.revision = (client.revision ?? 1) + (enriched ? 1 : 0);
  order.clientId=client.id;
}

export function verifyApproval(order) {
  if (hasOrderDimensionConflict(order)) fail(422,'Resolve the dimensions before approval.');
  if (!order.sourceVerified) fail(422,'Confirm the order against the purchase order before approval.');
  const lines=order.lineItems || [];
  if (!lines.length || !String(order.customer||'').trim() || /^(?:unknown customer|unidentified product)$/i.test(order.customer)) fail(422,'A client and at least one valid product line are required before approval.');
  for (const line of lines) {
    const quantity=finitePositive(line.job?.quantity);
    if (!quantity || !Number.isInteger(quantity)) fail(422,'A positive whole production quantity is required.');
    if (!['boxLength','boxWidth','boxHeight'].every(key=>finitePositive(line.job?.[key]))) {
      fail(422,'Box length, width and height are required.');
    }
  }
  if (order.generatedFromPo) {
    const safe = representOrder(order,'moderator','');
    const operational = { ...safe, totalValue:'', lineItems:safe.lineItems.map(l=>({...l,po:{...l.po,rate:'',amount:''}})) };
    const issues=validateReviewedJob(operational);
    if (issues.length) fail(422,issues[0]);
  } else for (const line of lines) {
    const p=finitePositive(line.po?.quantity), j=finitePositive(line.job?.quantity);
    if (!(p&&p===j) || !String(line.po?.description||line.po?.itemCode||'').trim()) fail(422,'Each product needs a description and matching positive PO and job quantities.');
    const explicit=['boxLength','boxWidth','boxHeight'].every(k=>finitePositive(line.job?.[k]));
    const triple=/^\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*mm$/i.test(line.job?.size||'');
    if (!explicit&&!triple) fail(422,'Confirm all three production dimensions before approval.');
  }
}

export function aggregateProgress(orders, now = new Date()) {
  orders = orders.filter(order=>order.status!=='Deleted');
  const counts={open:0,needsReview:0,approved:0,inProduction:0,returned:0,completed:0,onHold:0,total:orders.length};
  const key=new Map([['Needs review','needsReview'],['Generated','needsReview'],['Approved','approved'],['In production','inProduction'],['Returned','returned'],['Completed','completed'],['On hold','onHold']]);
  const today=dubaiDate(now);
  let overdue=0;
  for (const o of orders) {
    if (key.has(o.status)) counts[key.get(o.status)]++;
    if (o.status==='Completed' || o.status==='On hold') continue;
    counts.open++;
    const d=orderDueDate(o);
    if (d && d<today) overdue++;
  }
  return {statuses:counts,overdue};
}
