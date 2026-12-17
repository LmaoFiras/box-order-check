import React, { useEffect, useMemo, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker } from 'tesseract.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const startingOrders = [
  {
    id: 'PO-4821', customer: 'Northstar Foods', product: 'Frozen meal carton',
    due: '18 Dec 2026', factory: 'Factory 1', status: 'Needs review', risk: 'high',
    po: { size: '240 × 180 × 55 mm', board: 'E-flute, 3-ply', print: '4 colour + varnish', quantity: '12,000 pcs', delivery: '18 Dec 2026' },
    job: { size: '240 × 180 × 55 mm', board: 'E-flute, 5-ply', print: '4 colour + varnish', quantity: '12,000 pcs', delivery: '18 Dec 2026' },
    issues: ['Board specification differs: PO says 3-ply; job card says 5-ply.']
  },
  {
    id: 'PO-4819', customer: 'Al Noor Pharmacy', product: 'Medicine shipper box',
    due: '19 Dec 2026', factory: 'Factory 2', status: 'Needs review', risk: 'medium',
    po: { size: '320 × 220 × 160 mm', board: 'B-flute, 5-ply', print: '1 colour flexo', quantity: '4,000 pcs', delivery: '19 Dec 2026' },
    job: { size: '320 × 220 × 160 mm', board: 'B-flute, 5-ply', print: '1 colour flexo', quantity: '4,000 pcs', delivery: '19 Dec 2026' },
    issues: ['Delivery date on the scanned PO is low confidence. Confirm against the original.']
  },
  {
    id: 'PO-4817', customer: 'Cedar Home', product: 'Retail shipping carton',
    due: '21 Dec 2026', factory: 'Factory 1', status: 'Approved', risk: 'low',
    po: { size: '400 × 300 × 250 mm', board: 'BC-flute, 5-ply', print: '2 colour flexo', quantity: '2,500 pcs', delivery: '21 Dec 2026' },
    job: { size: '400 × 300 × 250 mm', board: 'BC-flute, 5-ply', print: '2 colour flexo', quantity: '2,500 pcs', delivery: '21 Dec 2026' },
    issues: []
  },
  {
    id: 'PO-4812', customer: 'Gulf Garden', product: 'Produce tray',
    due: '23 Dec 2026', factory: 'Factory 2', status: 'In production', risk: 'low',
    po: { size: '360 × 260 × 120 mm', board: 'B-flute, 3-ply', print: 'No print', quantity: '8,000 pcs', delivery: '23 Dec 2026' },
    job: { size: '360 × 260 × 120 mm', board: 'B-flute, 3-ply', print: 'No print', quantity: '8,000 pcs', delivery: '23 Dec 2026' },
    issues: []
  }
];

const fields = [
  ['size', 'Box dimensions'],
  ['board', 'Board / material'],
  ['print', 'Printing'],
  ['quantity', 'Quantity'],
  ['delivery', 'Delivery date']
];
const normalizeValue = value => value.toLowerCase().replace(/\s+/g, ' ').trim();
const OCR_LANGUAGE_PATH = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0';

function openDocumentStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('boxline-document-store', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveDocument(id, file) {
  const db = await openDocumentStore();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('documents', 'readwrite');
    transaction.objectStore('documents').put({ id, name: file.name, type: file.type, blob: file });
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

async function loadDocument(id) {
  const db = await openDocumentStore();
  return new Promise((resolve, reject) => {
    const request = db.transaction('documents', 'readonly').objectStore('documents').get(id);
    request.onsuccess = () => { db.close(); resolve(request.result || null); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

function suggestFieldsFromText(text) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const dimensions = flat.match(/\b\d+(?:[.,]\d+)?\s*(?:mm|cm)?\s*[x×*]\s*\d+(?:[.,]\d+)?\s*(?:mm|cm)?\s*[x×*]\s*\d+(?:[.,]\d+)?\s*(?:mm|cm)?\b/i)?.[0] || '';
  const board = flat.match(/\b(?:[A-Z]{1,3}[- ]?flute(?:\s*[,;/]?\s*\d+\s*[- ]?ply)?|\d+\s*[- ]?ply\b)[^.;]{0,24}/i)?.[0]?.trim() || flat.match(/\b(?:board|material|paper)\s*[:=-]\s*([^.;]{3,40})/i)?.[1]?.trim() || '';
  const print = flat.match(/\b(?:print(?:ing)?\s*[:=-]\s*)?\d+\s*colou?r(?:s)?(?:\s*(?:\+|and)\s*(?:varnish|lamination|coating))?(?:\s+(?:flexo|offset))?/i)?.[0]?.trim() || flat.match(/\b(?:flexo|offset|no print|varnish|lamination)\b[^.;]{0,20}/i)?.[0]?.trim() || '';
  const quantity = flat.match(/\b(?:qty|quantity|order quantity)\s*[:#=-]?\s*([\d,]+(?:\.\d+)?)\s*(?:pcs?|pieces|units|cartons|boxes)?/i)?.[1] || flat.match(/\b([\d,]+(?:\.\d+)?)\s*(pcs?|pieces|units|cartons|boxes)\b/i)?.[0] || '';
  const datePattern = '(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}|\\d{1,2}\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+\\d{2,4})';
  const delivery = flat.match(new RegExp(`(?:delivery|due|ship|required by)[^\\d]{0,24}(${datePattern})`, 'i'))?.[1] || flat.match(new RegExp(datePattern, 'i'))?.[0] || '';
  const orderId = flat.match(/\b(?:purchase\s*order|po\s*(?:no\.?|number|#)?)\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{2,18})/i)?.[1] || '';
  const customer = flat.match(/\b(?:customer|buyer)\s*[:=-]\s*([A-Z][A-Z0-9 &.,'-]{2,36})/i)?.[1]?.trim() || '';
  const product = flat.match(/\b(?:product|description|item)\s*[:=-]\s*([A-Z0-9][A-Z0-9 &.,'/-]{2,48})/i)?.[1]?.trim() || '';
  return { fields: { size: dimensions, board, print, quantity, delivery }, orderId, customer, product };
}

async function readDocument(file, onProgress) {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf && !file.type.startsWith('image/')) throw new Error('Choose a PDF or image file.');
  let pages = [];
  let pdf;
  if (isPdf) {
    pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push({ page, text: content.items.map(item => 'str' in item ? item.str : '').join(' ') });
    }
    const searchableText = pages.map(item => item.text).join('\n').trim();
    if (searchableText.length >= 40) return { text: searchableText, method: 'PDF text', confidence: null };
  }
  const worker = await createWorker('eng', 1, {
    langPath: OCR_LANGUAGE_PATH,
    logger: message => onProgress?.(message.status, message.progress)
  });
  try {
    const results = [];
    if (isPdf) {
      for (const { page } of pages) {
        const viewport = page.getViewport({ scale: 1.45 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
        const recognition = await worker.recognize(canvas);
        results.push({ text: recognition.data.text, confidence: recognition.data.confidence });
      }
    } else {
      const recognition = await worker.recognize(file);
      results.push({ text: recognition.data.text, confidence: recognition.data.confidence });
    }
    return {
      text: results.map(result => result.text).join('\n'),
      method: isPdf ? 'Scanned PDF (OCR)' : 'Image scan (OCR)',
      confidence: results.length ? Math.round(results.reduce((sum, result) => sum + result.confidence, 0) / results.length) : 0
    };
  } finally {
    await worker.terminate();
  }
}

function Icon({ children }) { return <span className="icon" aria-hidden="true">{children}</span>; }

export default function App() {
  const [orders, setOrders] = useState(() => {
    if (typeof window === 'undefined') return startingOrders;
    try { return JSON.parse(window.localStorage.getItem('boxline.orders')) || startingOrders; }
    catch { return startingOrders; }
  });
  const [selectedId, setSelectedId] = useState('PO-4821');
  const [filter, setFilter] = useState('All orders');
  const [query, setQuery] = useState('');
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [sourceFiles, setSourceFiles] = useState({ po: null, job: null });
  const [readStatus, setReadStatus] = useState({});
  const [recognizedText, setRecognizedText] = useState({});
  const [documentQuality, setDocumentQuality] = useState({});
  const [storedDocumentUrls, setStoredDocumentUrls] = useState({});
  useEffect(() => { window.localStorage.setItem('boxline.orders', JSON.stringify(orders)); }, [orders]);
  const selected = orders.find(order => order.id === selectedId) || orders[0];
  const visibleOrders = useMemo(() => orders.filter(order => {
    const matchesFilter = filter === 'All orders' || (filter === 'Needs review' ? order.status === 'Needs review' : order.status === filter);
    const text = (order.id + order.customer + order.product + order.factory).toLowerCase();
    return matchesFilter && text.includes(query.toLowerCase());
  }), [orders, filter, query]);

  useEffect(() => {
    let active = true;
    const urls = {};
    setStoredDocumentUrls({});
    async function loadUrls() {
      for (const prefix of ['po', 'job']) {
        const attachment = selected.attachments?.[prefix];
        if (!attachment) continue;
        const stored = await loadDocument(attachment.id);
        if (stored) urls[prefix] = URL.createObjectURL(stored.blob);
      }
      if (active) setStoredDocumentUrls({ ...urls });
      else Object.values(urls).forEach(URL.revokeObjectURL);
    }
    loadUrls().catch(() => {});
    return () => { active = false; Object.values(urls).forEach(URL.revokeObjectURL); };
  }, [selected.id, selected.attachments]);

  async function handleDocumentUpload(prefix, event) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setSourceFiles(current => ({ ...current, [prefix]: file }));
    setReadStatus(current => ({ ...current, [prefix]: `${file.name} · reading document…` }));
    try {
      const result = await readDocument(file, (status, progress) => {
        if (status === 'recognizing text') {
          setReadStatus(current => ({ ...current, [prefix]: `${file.name} · reading text ${Math.round(progress * 100)}%` }));
        }
      });
      const suggestions = suggestFieldsFromText(result.text);
      setDocumentQuality(current => ({ ...current, [prefix]: { method: result.method, confidence: result.confidence } }));
      let count = 0;
      for (const [key, value] of Object.entries(suggestions.fields)) {
        if (!value) continue;
        const input = document.querySelector(`[name="${prefix}_${key}"]`);
        if (input) { input.value = value; count++; }
      }
      if (prefix === 'po') {
        for (const [name, value] of [['orderId', suggestions.orderId], ['customer', suggestions.customer], ['product', suggestions.product], ['due', suggestions.fields.delivery]]) {
          const input = document.querySelector(`[name="${name}"]`);
          if (input && value && !input.value) input.value = value;
        }
      }
      setRecognizedText(current => ({ ...current, [prefix]: result.text }));
      const confidenceText = result.confidence == null ? '' : ` · OCR confidence ${result.confidence}%`;
      setReadStatus(current => ({ ...current, [prefix]: `${file.name} · ${result.method}${confidenceText} · ${count} of 5 fields suggested. Review before saving.` }));
    } catch (error) {
      setReadStatus(current => ({ ...current, [prefix]: `${file.name} · Could not read this file. Enter its details manually.` }));
    }
  }

  function updateStatus(status) {
    setOrders(current => current.map(order => order.id === selected.id ? { ...order, status, ...(status === 'Approved' ? { risk: 'low', issues: [] } : {}) } : order));
  }

  async function createOrder(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    const po = Object.fromEntries(fields.map(([key]) => [key, values[`po_${key}`].trim()]));
    const job = Object.fromEntries(fields.map(([key]) => [key, values[`job_${key}`].trim()]));
    const differences = fields.filter(([key]) => normalizeValue(po[key]) !== normalizeValue(job[key]))
      .map(([key, label]) => `${label} differs: PO says ${po[key]}; job order says ${job[key]}.`);
    const qualityWarnings = Object.entries(documentQuality)
      .filter(([,quality]) => quality?.confidence != null && quality.confidence < 80)
      .map(([prefix,quality]) => `${prefix === 'po' ? 'Purchase order' : 'Job order'} OCR confidence is low (${quality.confidence}%). Check the source file.`);
    const issues = [...differences, ...qualityWarnings];
    const id = values.orderId.trim();
    if (orders.some(order => normalizeValue(order.id) === normalizeValue(id))) {
      window.alert('That PO number is already in the order desk.');
      return;
    }
    const attachments = Object.fromEntries(['po','job'].map(prefix => [prefix, sourceFiles[prefix] ? { id: `${id}::${prefix}`, name: sourceFiles[prefix].name, type: sourceFiles[prefix].type } : null]));
    try {
      for (const prefix of ['po','job']) if (sourceFiles[prefix]) await saveDocument(attachments[prefix].id, sourceFiles[prefix]);
    } catch {
      window.alert('The files could not be saved in this browser. Please try again or continue with manual entry.');
      return;
    }
    const newOrder = {
      id, customer: values.customer.trim(), product: values.product.trim(),
      due: values.due.trim(), factory: values.factory, sourceType: values.sourceType,
      status: issues.length ? 'Needs review' : 'Approved', risk: differences.length ? 'high' : issues.length ? 'medium' : 'low', attachments,
      po, job, issues
    };
    setOrders(current => [newOrder, ...current]);
    setSelectedId(newOrder.id);
    setFilter('All orders');
    setQuery('');
    setIsAddOpen(false);
    setSourceFiles({ po: null, job: null });
    setReadStatus({});
    setRecognizedText({});
    setDocumentQuality({});
    form.reset();
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">B</div><div><strong>boxline</strong><small>ORDER CONTROL</small></div></div>
        <div className="workspace-label">WORKSPACE</div>
        <button className="nav-item active"><Icon>▦</Icon> Order desk <span className="nav-count">{orders.filter(o => o.status === 'Needs review').length}</span></button>
        <button className="nav-item"><Icon>◫</Icon> Production board</button>
        <button className="nav-item"><Icon>▤</Icon> Customers</button>
        <div className="sidebar-bottom">
          <div className="factory-card"><span className="online-dot" /> <div><b>Factory 1</b><small>Sharjah · Active</small></div><span className="chevron">⌄</span></div>
          <div className="user-card"><div className="avatar">AM</div><div><b>Alex Morgan</b><small>Order checker</small></div><span className="more">···</span></div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs">Operations <span>/</span> <b>Order desk</b></div>
          <div className="top-actions"><span className="sync"><i /> All changes saved</span><button className="icon-button" aria-label="Notifications">♧<b className="notification-dot" /></button><div className="avatar top-avatar">AM</div></div>
        </header>

        <section className="page">
          <div className="page-heading">
            <div><div className="eyebrow">TUESDAY, 17 DECEMBER 2026</div><h1>Order desk</h1><p>Check every order before it reaches the production floor.</p></div>
            <button className="primary-button" onClick={() => setIsAddOpen(true)}><span>＋</span> Add purchase order</button>
          </div>

          <div className="stats">
            <div className="stat-card"><div className="stat-label">OPEN ORDERS <span className="stat-icon">▤</span></div><strong>{orders.length.toString().padStart(2, '0')}</strong><small><b className="neutral">Across both factories</b></small></div>
            <div className="stat-card alert-stat"><div className="stat-label">NEEDS REVIEW <span className="stat-icon alert-icon">⚑</span></div><strong>{orders.filter(o => o.status === 'Needs review').length.toString().padStart(2, '0')}</strong><small><b className="red-text">Held from production</b></small></div>
            <div className="stat-card"><div className="stat-label">APPROVED <span className="stat-icon green-icon">✓</span></div><strong>{orders.filter(o => o.status === 'Approved').length.toString().padStart(2, '0')}</strong><small><b className="green-text">Ready for production</b></small></div>
            <div className="stat-card"><div className="stat-label">IN PRODUCTION <span className="stat-icon blue-icon">◷</span></div><strong>{orders.filter(o => o.status === 'In production').length.toString().padStart(2, '0')}</strong><small><b className="blue-text">Across both factories</b></small></div>
          </div>

          <div className="workspace-grid">
            <section className="panel queue-panel">
              <div className="panel-heading queue-heading"><div><h2>Purchase orders</h2><p>Incoming work across both factories</p></div><button className="filter-button">Latest first⌄</button></div>
              <div className="queue-toolbar">
                <div className="tabs">{['All orders', 'Needs review', 'Approved', 'In production'].map(item => <button key={item} className={filter === item ? 'tab selected' : 'tab'} onClick={() => setFilter(item)}>{item}{item === 'Needs review' && <span className="tab-badge">{orders.filter(o => o.status === item).length}</span>}</button>)}</div>
                <label className="search"><span>⌕</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search orders..." /></label>
              </div>
              <div className="order-list">
                {visibleOrders.map(order => <button key={order.id} className={selectedId === order.id ? 'order-row chosen' : 'order-row'} onClick={() => setSelectedId(order.id)}>
                  <div className="row-top"><span className="order-id">{order.id}</span><span className={order.risk === 'high' ? 'risk-pill high' : order.risk === 'medium' ? 'risk-pill medium' : 'risk-pill low'}>{order.status === 'Needs review' ? order.risk === 'high' ? 'High risk' : 'Review' : order.status}</span></div>
                  <strong>{order.customer}</strong><span className="product">{order.product}</span>
                  <div className="row-bottom"><span>◷ Due {order.due.slice(0, 6)}</span><span>{order.factory}</span></div>
                </button>)}
                {visibleOrders.length === 0 && <div className="empty">No orders match this view.</div>}
              </div>
              <div className="queue-footer">Showing {visibleOrders.length} of {orders.length} orders <button>View all orders →</button></div>
            </section>

            <section className="panel detail-panel">
              <div className="detail-head"><div><div className="order-id">{selected.id}</div><h2>{selected.customer}</h2><p>{selected.product} <span>·</span> {selected.factory}</p></div><button className="more-button">···</button></div>
              {selected.issues.length > 0 && <div className={selected.risk === 'high' ? 'issue-banner high-banner' : 'issue-banner medium-banner'}><span className="issue-symbol">!</span><div><b>{selected.risk === 'high' ? 'Order held — mismatch found' : 'Check required'}</b><p>{selected.issues[0]}</p></div></div>}
              {selected.issues.length === 0 && <div className="pass-banner"><span>✓</span><div><b>Checks passed</b><p>Purchase order and job order details match.</p></div></div>}
              <div className="comparison-title"><div><h3>Order comparison</h3><p>Purchase order vs. job order</p></div><span className="auto-tag"><span>✳</span> AUTO-CHECKED</span></div>
              <div className="compare-table">
                <div className="compare-header"><span>DETAIL</span><span>PURCHASE ORDER</span><span>JOB ORDER</span></div>
                {fields.map(([key, label]) => {
                  const mismatch = normalizeValue(selected.po[key]) !== normalizeValue(selected.job[key]);
                  return <div className={mismatch ? 'compare-row mismatch' : 'compare-row'} key={key}><b>{label}</b><span>{selected.po[key]}</span><span>{selected.job[key]}{mismatch && <em>Mismatch</em>}</span></div>;
                })}
              </div>
              <div className="source-note"><span>▧</span><div><b>Order source</b><small>{selected.attachments?.po || selected.attachments?.job ? `PO: ${selected.attachments?.po?.name || 'not attached'} · Job card: ${selected.attachments?.job?.name || 'not attached'}` : selected.sourceType ? `${selected.sourceType} · no file attached` : 'Example order · sample documents only'}</small></div>
                <div className="source-file-links">{selected.attachments?.po && storedDocumentUrls.po && <a href={storedDocumentUrls.po} target="_blank" rel="noreferrer">Open PO</a>}{selected.attachments?.job && storedDocumentUrls.job && <a href={storedDocumentUrls.job} target="_blank" rel="noreferrer">Open job card</a>}</div>
              </div>
              <div className="detail-bottom"><div className="reviewer"><div className="avatar reviewer-avatar">AM</div><span><b>Reviewed by Alex</b><small>Automated checks completed · just now</small></span></div>
                {selected.status === 'Needs review' ? <div className="review-actions"><button className="return-button" onClick={() => updateStatus('Returned')}>Return</button><button className="approve-button" onClick={() => updateStatus('Approved')}>Approve order <span>→</span></button></div> : <div className="approved-label">✓ {selected.status}</div>}
              </div>
            </section>
          </div>
          <footer className="page-footer"><span>BOXLINE <b>·</b> ORDER CONTROL</span><span><i /> DEMO DATA — saved in this browser only</span></footer>
        </section>
        {isAddOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setIsAddOpen(false); }}>
          <form className="order-modal" onSubmit={createOrder}>
            <div className="modal-heading"><div><span className="eyebrow">NEW INTAKE</span><h2>Add purchase order</h2><p>Enter the customer order and job order details to compare them.</p></div><button className="modal-close" type="button" onClick={() => setIsAddOpen(false)} aria-label="Close">×</button></div>
            <div className="modal-meta-grid">
              <label>PO number<input name="orderId" placeholder="e.g. PO-4822" required /></label>
              <label>Customer<input name="customer" placeholder="Customer name" required /></label>
              <label>Product / box type<input name="product" placeholder="e.g. Shipping carton" required /></label>
              <label>Due date<input name="due" placeholder="e.g. 24 Dec 2026" required /></label>
              <label>Factory<select name="factory"><option>Factory 1</option><option>Factory 2</option></select></label>
              <label>Order received as<select name="sourceType"><option>Online document</option><option>Paper order</option></select></label>
            </div>
            <div className="upload-pair">
              {[['po','Customer purchase order'],['job','Job order / card']].map(([prefix,title]) => <section className="upload-card" key={prefix}>
                <div className="upload-card-heading"><div><b>{title}</b><small>PDF or photo</small></div><label className="upload-button" htmlFor={`upload-${prefix}`}>Choose file</label><input id={`upload-${prefix}`} type="file" accept="application/pdf,image/*" onChange={event => handleDocumentUpload(prefix,event)} /></div>
                <div className="upload-status">{readStatus[prefix] || sourceFiles[prefix]?.name || 'No file selected'}</div>
                {recognizedText[prefix] && <details className="read-preview"><summary>Review text read from this file</summary><pre>{recognizedText[prefix].slice(0,1800)}</pre></details>}
              </section>)}
            </div>
            <div className="modal-columns">
              {[['po','Purchase order'],['job','Job order']].map(([prefix,title]) => <section className="modal-specs" key={prefix}><h3>{title}</h3>
                {fields.map(([key,label]) => <label key={key}>{label}<input name={`${prefix}_${key}`} placeholder={label} required /></label>)}
              </section>)}
            </div>
            <div className="modal-note">Files are read in this browser and saved here. Extracted values are suggestions; review them against each source before saving. Any difference holds the order for review.</div>
            <div className="modal-actions"><button type="button" className="return-button" onClick={() => setIsAddOpen(false)}>Cancel</button><button type="submit" className="approve-button">Run checks and save <span>→</span></button></div>
          </form>
        </div>}
      </main>
    </div>
  );
}


