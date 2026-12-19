// Browser smoke test. Set BOXLINE_BROWSER to a Chromium or Edge executable if needed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const candidates = [process.env.BOXLINE_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean);
const browserPath = candidates.find(existsSync);
if (!browserPath) throw new Error('Set BOXLINE_BROWSER to a Chromium or Edge executable.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, label, timeout = 30000) {
  const until = Date.now() + timeout;
  let last;
  while (Date.now() < until) {
    try { const value = await check(); if (value) return value; } catch (error) { last = error; }
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${label}${last ? ': ' + last.message : ''}`);
}
async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
function stop(child) {
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise(resolve => { child.once('exit', resolve); child.kill(); setTimeout(resolve, 2500).unref(); });
}

const temp = await mkdtemp(path.join(os.tmpdir(), 'boxline-tutorial-test-'));
let server, browser, socket;
let serverLog = '';
try {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, HOST:'127.0.0.1', PORT:String(port),
    BOXLINE_DATA_DIR:path.join(temp, 'data'), BOXLINE_SETUP_TOKEN:'tutorial-test-token', BOXLINE_COOKIE_SECURE:'0', OPENAI_API_KEY:'' },
    stdio:['ignore','pipe','pipe'], windowsHide:true });
  server.stderr.on('data', data => { serverLog += data; });
  await waitFor(async () => (await fetch(url + '/api/team/health')).ok, 'workspace server');
  const profile = path.join(temp, 'browser');
  browser = spawn(browserPath, ['--headless=new','--window-size=1440,900','--disable-gpu','--disable-background-networking','--disable-sync',
    '--disable-extensions','--no-first-run','--no-default-browser-check','--no-proxy-server',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],
  { stdio:'ignore', windowsHide:true });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const debugPort = await waitFor(async () => (await readFile(portFile, 'utf8')).split(/\r?\n/)[0], 'browser debugging port');
  const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`, {method:'PUT'})).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  let fileChooserOpened=0;
  const pending = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method==='Page.fileChooserOpened') fileChooserOpened++;
    if (!pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id); pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, {resolve,reject}); socket.send(JSON.stringify({id,method,params})); });
  }
  async function evaluate(expression, userGesture=false) {
    const result = await send('Runtime.evaluate', {expression,returnByValue:true,awaitPromise:true,userGesture});
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  }
  const exists = selector => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  const title = () => evaluate(`document.querySelector('dialog[open] h2')?.textContent || ''`);
  const click = async label => {
    const finder = `[...document.querySelectorAll('button')].find(b=>{const copy=b.cloneNode(true); copy.querySelectorAll('[aria-hidden=true]').forEach(n=>n.remove()); return (b.getAttribute('aria-label') || copy.textContent.trim())===${JSON.stringify(label)} && !b.disabled;})`;
    await waitFor(() => evaluate(`!!(${finder})`), label);
    assert.equal(await evaluate(`(()=>{const b=${finder}; b.click(); return true;})()`,true), true);
  };
  const fill = async values => {
    for (const [name, value] of Object.entries(values)) {
      assert.equal(await evaluate(`(()=>{const e=document.querySelector('input[name=${name}]'); if(!e)return false; e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('input',{bubbles:true})); return true;})()`), true);
    }
  };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await waitFor(() => exists('input[name=setupToken]'), 'first setup form');
  await fill({name:'Test Administrator',setupToken:'tutorial-test-token',password:'test-password-12345'});
  await click('Create administrator');
  await waitFor(async () => (await title()) === 'Welcome to Pure Pack Boxes', 'first-login tutorial');
  await click('Skip tutorial');
  await waitFor(async () => !(await exists('dialog[open]')), 'tutorial dismissal');
  await waitFor(() => evaluate(`fetch('/api/team/me').then(r=>r.json()).then(d=>d.user?.tutorialVersion >= 1)`), 'server acknowledgement');
  await click('Settings');
  await waitFor(async () => (await title()) === 'Settings', 'Settings dialog');
  await click('Start tutorial');
  await waitFor(async () => (await title()) === 'Welcome to Pure Pack Boxes', 'tutorial replay');
  await click('Next');
  await waitFor(async () => (await title()) === 'Set up employee accounts', 'next step');
  await click('Back');
  await waitFor(async () => (await title()) === 'Welcome to Pure Pack Boxes', 'previous step');
  await click('Skip tutorial');
  await send('Page.reload');
  await waitFor(() => evaluate(`document.body.innerText.includes('Order desk')`), 'returning workspace');
  assert.equal(await exists('dialog[open]'), false, 'dismissed tour must not reopen on refresh');
  await click('Settings'); await click('Start tutorial');
  await waitFor(async () => (await title()) === 'Welcome to Pure Pack Boxes', 'replay after reload');
  await click('Skip tutorial');
  await click('Search workspace');
  await waitFor(() => exists('dialog[open] input[role=combobox]'), 'workspace search');
  await evaluate(`(()=>{const e=document.querySelector('.global-search-dialog input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'settngs'); e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await waitFor(() => evaluate(`document.querySelector('.global-search-result')?.textContent.includes('Settings')`), 'fuzzy settings result');
  await evaluate(`document.querySelector('.global-search-result').click()`);
  await waitFor(async () => (await title())==='Settings', 'open search result');
  await click('Close settings');
  await send('Page.setInterceptFileChooserDialog',{enabled:true});
  await click('Add purchase order'); await click('Upload customer PO');
  await waitFor(() => fileChooserOpened>0, 'native file chooser');
  assert.equal(await exists('.intake-page'),false,'File picker opens without an intermediate screen');
  assert.equal(await evaluate(`!!document.querySelector('.modal-backdrop')`), false);
  await click('Add purchase order'); await click('Enter details manually');
  await waitFor(() => evaluate(`document.querySelector('.guided-review h2')?.textContent==='Enter or update job card'`), 'manual source');
  assert.equal(await evaluate(`!!document.querySelector('.guided-review [data-review-target$="-po-dimensionType"]')`), false);
  assert.deepEqual(await evaluate(`[...document.querySelector('[data-review-target="line-1-job-ply"]').options].map(o=>o.value)`),
    ['',...Array.from({length:11},(_,i)=>String(i+1))]);
  assert.equal(await evaluate(`document.querySelector('[data-review-target="line-1-job-quantity"]').closest('label').querySelector('.field-label').textContent`), '*Production quantity');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('.workspace-header')).position`), 'static');
  assert.equal(await evaluate(`[...document.querySelectorAll('.order-filter-rail button')].some(b=>b.textContent.trim()==='Deleted')`), false);
  await click('Cancel');
  if (process.argv.includes('--intake')) {
    const samples = [
      ['06_Wholesale_Bulk_Rate_PO.pdf','AQ-PO-30981',[
        ['AQ-01','350 × 250 × 200 mm',3000,1.85,5550],['AQ-02','500 × 350 × 350 mm',2000,3.65,7300],['AQ-03','620 × 420 × 480 mm',1000,5.2,5200]]],
      ['07_Multi_Page_Calloff_PO.pdf','JT/PO/2622',[
        ['JT-01','300 × 220 × 180 mm',1500,1.55,2325],['JT-02','400 × 300 × 250 mm',2000,2.25,4500],
        ['JT-03','450 × 350 × 350 mm',1200,3.95,4740],['JT-04','600 × 400 × 400 mm',1000,4.8,4800],
        ['JT-05','700 × 500 × 480 mm',800,6.75,5400],['JT-06','220 × 180 × 90 mm',2400,1.35,3240],
        ['JT-07','800 × 600 × 600 mm',400,13.25,5300],['JT-08','320 × 320 × 300 mm',750,3.2,2400]]],
      ['08_Scanned_LPO_OCR.pdf','MLH/LPO/578',[
        ['ML-68','600 × 450 × 380 mm',650,5.1,3315],['ML-28','280 × 180 × 200 mm',1800,1.5,2700],['ML-41','410 × 310 × 260 mm',950,2.4,2280]]],
      ['09_Email_Purchase_Order.pdf','CL-ORD-2026-119',[
        ['CL-XS','180 × 130 × 80 mm',1600,1.3,2080],['CL-S','250 × 180 × 100 mm',1200,1.85,2220],['CL-M','350 × 260 × 180 mm',1000,2.45,2450]]],
      ['10_Pack_Quantity_Conversion_PO.pdf','BM-PUR-0651',[
        ['BM-A1','480 × 320 × 260 mm',1000,3.5,3500],['BM-B2','600 × 400 × 320 mm',750,4.9,3675],['BM-C3','750 × 500 × 500 mm',350,10.4,3640]]]
    ];
    const numeric = value => Number(String(value || '').replaceAll(',','').match(/^\d+(?:\.\d+)?/)?.[0] ?? NaN);
    for (const [name,poNumber,expected] of samples) {
      await click('Add purchase order');
      await click('Upload customer PO');
      await waitFor(() => exists('#generate-po'), 'purchase order input');
      const {root} = await send('DOM.getDocument');
      const {nodeId} = await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#generate-po'});
      await send('DOM.setFileInputFiles',{nodeId,files:[path.resolve('test/fixtures/pilot-pdfs',name)]});
      const readRows = `fetch('/api/team/orders').then(r=>r.json()).then(d=>d.orders.filter(o=>o.attachments?.po?.name===${JSON.stringify(name)}))`;
      const orders = await waitFor(async () => {
        const result = await evaluate(readRows);
        if (result.length) return result;
        const error = await evaluate(`document.querySelector('.intake-feedback-error')?.innerText || ''`);
        if (error) return {error};
      },name,120000);
      if (orders.error) throw new Error(`${name}: ${orders.error}`);
      assert.equal(orders.length,expected.length,`${name} product count`);
      assert.ok(orders.every(order=>order.customer && order.jobOrderDetails?.lpoNumber===poNumber && order.lineItems?.[0]?.po?.description),`${name} headers`);
      const actual = orders.sort((a,b)=>a.sourceLineNumber-b.sourceLineNumber).map(order=>{
        const line=order.lineItems[0].po;
        return [line.itemCode,line.size,numeric(line.quantity),numeric(line.rate),numeric(line.amount)];
      });
      assert.deepEqual(actual,expected,`${name} product details`);
      if (name.startsWith('10_')) assert.ok(orders.every(order=>order.lineItems[0].po.dimensionType==='internal' && !order.lineItems[0].job.boxLength));
      console.log(`PASS: local import ${name} (${expected.length} cards)`);
      if (process.argv.includes('--verbose')) console.log(JSON.stringify(orders.map(order=>({customer:order.customer,
        po:order.jobOrderDetails?.lpoNumber,delivery:order.due,source:order.sourceMethod,line:order.lineItems[0].po,
        dimensions:[order.lineItems[0].job.boxLength,order.lineItems[0].job.boxWidth,order.lineItems[0].job.boxHeight]}))));
      await waitFor(async () => !(await exists('.intake-page')), 'intake completion');
      await waitFor(() => exists('.guided-review'), 'automatically opened generated job card');
      await evaluate(`document.querySelector('.guided-review .modal-close').click()`);
    }
  }
  const create = await evaluate(`fetch('/api/team/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({order:{id:'BROWSER-1',customer:'Browser Client',product:'Carton',currency:'AED',companyTrn:'100000000000001',companyContact:'0501234567',customerAddress:'Industrial Area',status:'Needs review',sourceVerified:true,sourceMethod:'Manual',jobOrderDetails:{customerName:'Browser Client',lpoNumber:'PO-123',lpoDate:'15/12/2026'},lineItems:[{lineId:'BROWSER-L1',po:{description:'Carton',size:'600 × 400 × 180 mm',quantity:'100',amount:'1000.50'},job:{description:'Carton',boxLength:'600',boxWidth:'400',boxHeight:'180',quantity:'100'}}]}})}).then(r=>r.status)`);
  assert.equal(create, 201);
  const initialTheme=await evaluate(`document.documentElement.dataset.theme`);
  if (initialTheme!=='dark') await click('Dark mode');
  await waitFor(() => evaluate(`document.documentElement.dataset.theme==='dark'`), 'dark mode');
  assert.equal(await evaluate(`(()=>{const badge=document.createElement('span'); badge.className='risk-pill order-tone-completed'; document.body.appendChild(badge); const color=getComputedStyle(badge,'::before').backgroundColor; badge.remove(); return color;})()`),'rgb(74, 222, 128)');
  if (initialTheme!=='dark') await click('Dark mode');
  await click('Show Needs review orders');
  await waitFor(() => evaluate(`[...document.querySelectorAll('.order-filter-rail button')].some(b=>b.textContent.trim()==='Awaiting production') && ![...document.querySelectorAll('.order-filter-rail button')].some(b=>b.textContent.trim()==='Open orders')`), 'awaiting production filter');
  assert.equal(await exists('.admin-finance'),false,'private payments box is removed');
  await waitFor(() => evaluate(`[...document.querySelectorAll('.order-row')].some(row=>row.textContent.includes('Browser Client'))`), 'status card filters order list');
  await evaluate(`[...document.querySelectorAll('.order-row')].find(row=>row.textContent.includes('Browser Client')).click()`);
  await click('Preview print layout');
  await waitFor(() => exists('dialog.job-print-preview[open] .excel-job-sheet'), 'job card print preview');
  assert.equal(await evaluate(`document.querySelector('.job-print-preview .excel-job-sheet').viewBox.baseVal.height`),1430);
  await click('Close preview');
  await waitFor(async()=>!(await exists('dialog.job-print-preview[open]')), 'close print preview',5000)
    .catch(async error=>{console.error('Print preview state:',await evaluate(`document.querySelector('.job-print-preview')?.outerHTML.slice(0,1200) || 'removed'`));throw error;});
  await click('Payments');
  await waitFor(() => evaluate(`(()=>{const row=[...document.querySelectorAll('.payment-entry')].find(e=>e.textContent.includes('Browser Client')); const button=row?.querySelector('button'); if(!button)return false; button.click(); return true;})()`), 'browser client payment');
  const setField = async (label,value) => {
    assert.equal(await evaluate(`(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()===${JSON.stringify(label)} || x.textContent.trim().startsWith(${JSON.stringify(label)}+'%')); const e=l?.querySelector('input'); if(!e)return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)}); e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`),true);
  };
  assert.equal(await evaluate(`document.body.innerText.includes('Invoice value before tax') || document.body.innerText.includes('PO currency')`),false);
  await setField('Invoice date','2026-12-20');
  await setField('Payment terms in days','30'); await click('Save payment tracking');
  await waitFor(() => evaluate(`document.body.innerText.includes('Next due 2027-01-19')`), 'saved payment due date');
  await waitFor(() => evaluate(`(()=>{const row=[...document.querySelectorAll('.payment-entry')].find(e=>e.textContent.includes('Browser Client')); const button=row?.querySelector('button'); if(!button)return false; button.click(); return true;})()`), 'reopen payment tracking');
  const setSelect = async (label,value) => {
    await waitFor(() => evaluate(`(()=>{const l=[...document.querySelectorAll('.payment-editor.is-open label')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(label)})); const e=l?.querySelector('select'); if(!e)return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,${JSON.stringify(value)}); e.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`), label);
  };
  await setSelect('Payment terms','split');
  await waitFor(() => exists('.payment-editor.is-open input[type=number]'), 'deposit fields');
  await setField('Deposit percentage','40');
  await setSelect('Balance due','after-delivery');
  await waitFor(() => evaluate(`document.body.innerText.includes('Days after delivery')`), 'delivery terms fields');
  await setField('Days after delivery','15'); await setField('Actual delivery date','2026-12-22');
  await setField('Deposit paid date','2026-12-15'); await click('Save payment tracking');
  await waitFor(() => evaluate(`document.body.innerText.includes('Part-paid') && document.body.innerText.includes('Next due 2027-01-06')`), 'split payment schedule');
  await waitFor(() => evaluate(`(()=>{const row=[...document.querySelectorAll('.payment-entry')].find(e=>e.textContent.includes('Browser Client')); const button=row?.querySelector('button'); if(!button)return false; button.click(); return true;})()`), 'reopen split payment');
  await setField('Invoice date',''); await setField('Balance paid date','2026-12-22'); await click('Save payment tracking');
  await waitFor(() => evaluate(`[...document.querySelectorAll('.payment-entry')].some(e=>e.textContent.includes('Browser Client') && e.querySelector('.payment-status')?.textContent==='Paid')`), 'fully paid status');
  await click('Monthly sales'); await click('Invoiced sales');
  await waitFor(() => evaluate(`document.querySelector('.sales-detail-table')?.textContent.includes('Paid · PO value · Payment date used')`), 'paid PO in invoiced sales');
  const approval=await evaluate(`fetch('/api/team/orders').then(r=>r.json()).then(d=>d.orders.find(o=>o.id==='BROWSER-1')).then(o=>fetch('/api/team/orders/'+o.id+'/decision',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:o.revision,decision:'approve'})})).then(r=>r.status)`);
  assert.equal(approval,200,'paid orders can still be approved');
  await click('Record invoice');
  await waitFor(() => evaluate(`(()=>{const e=document.querySelector('.invoice-dialog select'); const option=[...e.options].find(o=>o.textContent.includes('Browser Client')); if(!option)return false; e.value=option.value; e.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`), 'invoice order selection');
  await setField('Invoice date','2026-12-20');
  await setField('Invoice total before tax','1000.50');
  await click('Save invoice');
  await waitFor(() => evaluate(`document.body.innerText.includes('1,000.50')`), 'monthly invoice total');
  await evaluate(`document.querySelector('.month-picker-trigger').click()`);
  await waitFor(() => exists('.month-picker-grid button'), 'month picker');
  await click('Date range');
  await setField('From','2026-12-15'); await setField('To','2026-12-20'); await click('Apply range');
  await waitFor(() => evaluate(`document.querySelector('.month-picker-trigger').textContent.includes('2026-12-15 to 2026-12-20')`), 'applied sales range');
  await evaluate(`document.querySelector('.month-picker-trigger').click()`);
  await waitFor(() => exists('.period-calendar'), 'range calendar');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await waitFor(async () => !(await exists('.month-picker-popover')), 'month picker dismissal');
  assert.equal(await evaluate(`document.body.innerText.includes('View purchase orders')`),false);
  await click('Staff performance');
  await evaluate(`document.querySelector('.month-picker-trigger').click()`);
  await click('Date range'); await setField('From','2026-12-01'); await setField('To','2026-12-31'); await click('Apply range');
  await waitFor(() => evaluate(`document.querySelector('.month-picker-trigger').textContent.includes('2026-12-01 to 2026-12-31')`), 'applied staff range');
  await click('Clients');
  await waitFor(() => exists('.client-grid button'), 'client list');
  await waitFor(() => evaluate(`(()=>{const button=[...document.querySelectorAll('.client-grid button')].find(e=>e.textContent.includes('Browser Client')); if(!button)return false; button.click(); return true;})()`), 'browser client');
  await waitFor(() => evaluate(`document.body.innerText.includes('Purchase order history') && document.body.innerText.includes('PO-123')`), 'client history');
  await click('Reorder');
  await waitFor(() => evaluate(`document.body.innerText.includes('Enter or update job card')`), 'reorder draft', 5000)
    .catch(async error => { console.error('Reorder page:', await evaluate('document.body.innerText')); throw error; });
  await click('Cancel');
  await evaluate(`[...document.querySelectorAll('.sidebar .nav-item')].find(b=>b.textContent.includes('Order desk')).click()`);
  await waitFor(() => evaluate(`(()=>{const b=[...document.querySelectorAll('.order-row')].find(e=>e.textContent.includes('Browser Client')); if(!b)return false; b.click(); return true;})()`), 'select test order');
  await evaluate(`document.querySelector('.other-order-actions').open=true`);
  await click('Put on hold');
  await waitFor(() => exists('[role=alertdialog]'), 'hold confirmation');
  await click('Cancel');
  await waitFor(async()=>!(await exists('[role=alertdialog]')), 'cancel hold');
  await click('Put on hold');
  await waitFor(() => exists('[role=alertdialog] .approve-button'), 'hold confirmation button');
  await evaluate(`document.querySelector('[role=alertdialog] .approve-button').click()`);
  await waitFor(() => evaluate(`fetch('/api/team/orders').then(r=>r.json()).then(d=>d.orders.find(o=>o.id==='BROWSER-1')?.status==='On hold')`), 'held order');
  await click('On hold');
  await waitFor(() => evaluate(`(()=>{const b=[...document.querySelectorAll('.order-row')].find(e=>e.textContent.includes('Browser Client')); if(!b)return false; b.click(); return true;})()`), 'select held order');
  await evaluate(`document.querySelector('.other-order-actions').open=true`);
  await evaluate(`document.querySelector('.other-order-actions .hold-confirm').focus()`);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});
  await waitFor(() => exists('.hold-confirm.is-holding'), 'delete hold animation');
  await waitFor(() => exists('[role=alertdialog]'), 'permanent deletion confirmation',12000);
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
  assert.equal(await evaluate(`fetch('/api/team/orders').then(r=>r.json()).then(d=>d.orders.some(o=>o.id==='BROWSER-1'))`),true);
  await evaluate(`document.querySelector('[role=alertdialog] .delete-order-button').click()`);
  await waitFor(async()=>!(await evaluate(`fetch('/api/team/orders').then(r=>r.json()).then(d=>d.orders.some(o=>o.id==='BROWSER-1'))`)), 'permanent order deletion');
  for (const suffix of ['A','B']) {
    const status=await evaluate(`fetch('/api/team/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({order:{id:'GROUP-${suffix}',customer:'Grouped Client',currency:'AED',deliveryAddress:'Sharjah Warehouse',status:'Needs review',sourceMethod:'Manual',jobOrderDetails:{customerName:'Grouped Client',lpoNumber:'GROUP-PO-${suffix}',lpoDate:'2026-12-15',deliveryDate:'2026-12-22',location:'Sharjah Warehouse'},lineItems:[{lineId:'GROUP-L-${suffix}',po:{description:'Carton',quantity:'100',rate:'2',amount:'200'},job:{description:'Carton',boxLength:'600',boxWidth:'400',boxHeight:'180',quantity:'100'}}]}})}).then(r=>r.status)`);
    assert.equal(status,201);
  }
  await click('Payments');
  await waitFor(() => evaluate(`document.body.innerText.includes('Grouped Client · 2 POs')`), 'grouped delivery',10000)
    .catch(async error=>{console.error('Payment grouping:',await evaluate(`fetch('/api/team/finance').then(r=>r.json()).then(d=>d.rows.filter(x=>x.customer==='Grouped Client').map(x=>({id:x.id,client:x.clientId,received:x.receivedDate,delivery:x.deliveryDate,location:x.location,currency:x.currency})))`),await evaluate('document.body.innerText'));throw error;});
  await evaluate(`document.querySelector('.payment-entry:has(.payment-entry-heading)') && [...document.querySelectorAll('.payment-entry')].find(e=>e.textContent.includes('Grouped Client')).querySelector('button').click()`);
  await setSelect('Payment terms','split');
  await waitFor(() => exists('.percent-field'), 'deposit control');
  await evaluate(`document.querySelector('[aria-label="Increase deposit by 5 percentage points"]').click()`);
  assert.equal(await evaluate(`document.querySelector('.percent-field input').value`),'5');
  await setField('Deposit percentage','40'); await setSelect('Balance due','after-delivery');
  await setField('Days after delivery','15'); await setField('Actual delivery date','2026-12-22');
  await setField('Deposit paid date','2026-12-15'); await click('Save payment tracking');
  await waitFor(() => evaluate(`document.body.innerText.includes('Next due 2027-01-06')`), 'shared payment update');
  assert.equal(await evaluate(`fetch('/api/team/finance').then(r=>r.json()).then(d=>d.rows.filter(r=>r.customer==='Grouped Client' && r.record.depositPercent==='40').length)`),2);
  await click('My work');
  await waitFor(() => evaluate(`document.body.innerText.includes('Payment due 6 Jan 2027')`), 'work queue payment deadline');
  const employee = await evaluate(`fetch('/api/team/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Test Sales',password:'test-password-12345',role:'sales'})}).then(r=>r.status)`);
  assert.equal(employee, 201);
  await click('Sign out');
  await waitFor(() => exists('input[name=username]'), 'sign-in form');
  await fill({username:'Test Sales',password:'test-password-12345'}); await click('Sign in');
  await waitFor(async () => (await title()) === 'Welcome to Pure Pack Boxes', 'sales first-login tutorial');
  await click('Next');
  await waitFor(async () => (await title()) === 'Add a purchase order', 'sales tutorial steps');
  await click('Skip tutorial');
  await waitFor(() => evaluate(`fetch('/api/team/me').then(r=>r.json()).then(d=>d.user?.tutorialVersion >= 1)`), 'sales acknowledgement');
  await click('Sign out');
  await waitFor(() => exists('input[name=username]'), 'second sign-in form');
  await fill({username:'Test Sales',password:'test-password-12345'}); await click('Sign in');
  await waitFor(() => evaluate(`document.body.innerText.includes('Order desk')`), 'sales returning workspace');
  assert.equal(await exists('dialog[open]'), false);
  await click('Settings'); await click('Start tutorial');
  await waitFor(async () => (await title()) === 'Welcome to Pure Pack Boxes', 'sales replay');
  await click('Skip tutorial');
  await click('Sign out');
  await waitFor(() => exists('input[name=username]'), 'administrator sign-in');
  await fill({username:'Test Administrator',password:'test-password-12345'}); await click('Sign in');
  await click('Employee accounts');
  await click('Disable Test Sales (hold to confirm)');
  const salesActive=()=>evaluate(`fetch('/api/team/users').then(r=>r.json()).then(d=>d.users.find(u=>u.username==='Test Sales')?.active)`);
  assert.equal(await salesActive(),true,'A click must not disable an account');
  await evaluate(`document.querySelector('button[aria-label="Disable Test Sales (hold to confirm)"]').focus()`);
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});
  await waitFor(() => exists('.hold-confirm.is-holding'), 'employee hold animation');
  await waitFor(async()=>!(await salesActive()), 'held employee disable', 12000);
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
  await click('Enable');
  await waitFor(salesActive, 'one-click employee enable');
  console.log('PASS: tutorials, search, order sources, client history, finance and hold-to-disable');
} catch (error) {
  console.error(error.stack || error.message, serverLog); process.exitCode = 1;
} finally {
  socket?.close(); await stop(browser); await stop(server);
  if (path.dirname(temp) === os.tmpdir() && path.basename(temp).startsWith('boxline-tutorial-test-')) {
    await rm(temp, {recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(() => {});
  }
}
