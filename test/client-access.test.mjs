import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTeamHandler } from '../server/team.mjs';

test('client records, job numbers and order holds respect account boundaries', async t => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'boxline-client-test-'));
  const oldToken=process.env.BOXLINE_SETUP_TOKEN, oldSecure=process.env.BOXLINE_COOKIE_SECURE;
  process.env.BOXLINE_SETUP_TOKEN='test-setup-token'; process.env.BOXLINE_COOKIE_SECURE='0';
  t.after(async()=>{
    if (oldToken===undefined) delete process.env.BOXLINE_SETUP_TOKEN; else process.env.BOXLINE_SETUP_TOKEN=oldToken;
    if (oldSecure===undefined) delete process.env.BOXLINE_COOKIE_SECURE; else process.env.BOXLINE_COOKIE_SECURE=oldSecure;
    await rm(dir,{recursive:true,force:true});
  });
  const handler=createTeamHandler({dataDir:dir});
  async function request(method,route,body={},cookie='') {
    const req={method,url:'/api/team'+route,headers:{host:'localhost',origin:'http://localhost',cookie},socket:{encrypted:false},
      async *[Symbol.asyncIterator](){if(!['GET','HEAD'].includes(method)) yield Buffer.from(JSON.stringify(body));}};
    const res={status:0,headers:{},output:'',writeHead(status,headers={}){this.status=status;Object.assign(this.headers,headers);},
      setHeader(k,v){this.headers[k]=v;},end(value=''){this.output=value;}};
    await handler(req,res);
    return {status:res.status,headers:res.headers,body:res.output?JSON.parse(String(res.output)):{}};
  }
  const password='long-test-password-123';
  await request('POST','/bootstrap',{setupToken:'test-setup-token',name:'Admin',email:'admin@example.test',password});
  async function login(email) { const r=await request('POST','/login',{email,password}); assert.equal(r.status,200); return r.headers['Set-Cookie'].split(';')[0]; }
  const admin=await login('admin@example.test');
  async function user(name,role) {
    const email=name+'@example.test';
    const r=await request('POST','/users',{name,email,role,password},admin); assert.equal(r.status,201);
    return {id:r.body.user.id,cookie:await login(email)};
  }
  const a=await user('seller-a','sales'), b=await user('seller-b','sales'), mod=await user('reviewer','moderator');
  const draft=(id,customer,extra={})=>({id,customer,product:'Carton',status:'Needs review',sourceMethod:'Manual',
    companyTrn:'100000000000001',companyContact:'+971 50 123 4567',customerAddress:'Industrial Area',paymentNotes:'private finance',
    jobOrderDetails:{customerName:customer,jobNo:'FORGED',lpoNumber:'PO-1',lpoDate:'15/12/2026'},
    lineItems:[{lineId:id+'-line',po:{description:'Carton',size:'600 × 400 × 180 mm',quantity:'100'},
      job:{description:'Carton',boxLength:'600',boxWidth:'400',boxHeight:'180',quantity:'100'}}],...extra});
  const first=await request('POST','/orders',{order:draft('A-1','Alpha LLC')},a.cookie);
  const second=await request('POST','/orders',{order:draft('B-1','Beta LLC')},b.cookie);
  assert.equal(first.status,201); assert.equal(second.status,201);
  assert.equal(first.body.order.jobOrderDetails.jobNo,'JC-000001');
  assert.equal(second.body.order.jobOrderDetails.jobNo,'JC-000002');
  const aClients=(await request('GET','/clients',{},a.cookie)).body.clients;
  const bClients=(await request('GET','/clients',{},b.cookie)).body.clients;
  assert.equal(aClients.length,1); assert.equal(aClients[0].name,'Alpha LLC');
  assert.equal(bClients.length,1); assert.equal(bClients[0].name,'Beta LLC');
  assert.doesNotMatch(JSON.stringify(aClients),/Beta|private finance/);
  assert.equal((await request('GET','/clients',{},mod.cookie)).status,403);
  const client=aClients[0];
  assert.equal((await request('PATCH','/clients/'+client.id+'/introducer',{revision:client.revision,introducedById:b.id},a.cookie)).status,403);
  assert.equal((await request('PATCH','/clients/'+client.id+'/introducer',{revision:client.revision,introducedById:'missing'},admin)).status,400);
  const attribution=await request('PATCH','/clients/'+client.id+'/introducer',{revision:client.revision,introducedById:b.id},admin);
  assert.equal(attribution.status,200); assert.equal(attribution.body.client.introducedById,b.id);
  assert.equal(attribution.body.client.ownerId,a.id);
  assert.equal((await request('PATCH','/clients/'+client.id+'/introducer',{revision:client.revision,introducedById:a.id},admin)).status,409);
  client.revision=attribution.body.client.revision;
  assert.equal((await request('PATCH','/clients/'+client.id,{revision:client.revision,contact:'forged'},b.cookie)).status,404);
  const changed=await request('PATCH','/clients/'+client.id,{revision:client.revision,contact:'New contact'},a.cookie);
  assert.equal(changed.status,200); assert.equal(changed.body.client.contact,'New contact');
  assert.equal((await request('PATCH','/clients/'+client.id,{revision:client.revision,contact:'old'},a.cookie)).status,409);
  const again=await request('POST','/orders',{order:draft('A-2','Alpha LLC',{companyContact:'stale contact'})},a.cookie);
  assert.equal(again.status,201); assert.equal(again.body.order.jobOrderDetails.jobNo,'JC-000003');
  const adminOrders=(await request('GET','/orders',{},admin)).body.orders;
  assert.equal(adminOrders.find(o=>o.id==='A-2').companyContact,'New contact');
  assert.equal((await request('GET','/finance',{},a.cookie)).status,403);
  assert.equal((await request('GET','/finance',{},mod.cookie)).status,403);
  const finances=(await request('GET','/finance',{},admin)).body.rows;
  const finance=finances.find(row=>row.customer==='Alpha LLC');
  assert.ok(finance);
  const payment={revision:finance.record.revision,invoiceNumber:'INV-1',invoiceDate:'2026-12-15',
    invoiceAmount:'1000.50',currency:'AED',termsDays:'30',paidDate:''};
  assert.equal((await request('PUT','/finance/'+finance.id,payment,a.cookie)).status,403);
  assert.equal((await request('PUT','/finance/'+finance.id,{...payment,invoiceDate:'2026-02-31'},admin)).status,400);
  const tracked=await request('PUT','/finance/'+finance.id,payment,admin);
  assert.equal(tracked.status,200); assert.equal(tracked.body.row.record.invoiceAmount,'1000.50');
  assert.equal((await request('PUT','/finance/'+finance.id,payment,admin)).status,409);
  const current=adminOrders.find(o=>o.id==='A-1');
  assert.equal((await request('POST','/orders/A-1/hold',{revision:current.revision,hold:true},a.cookie)).status,403);
  const held=await request('POST','/orders/A-1/hold',{revision:current.revision,hold:true},admin);
  assert.equal(held.status,200); assert.equal(held.body.order.status,'On hold');
  assert.equal((await request('POST','/orders/A-1/decision',{revision:held.body.order.revision,decision:'approve'},mod.cookie)).status,409);
  const edited={...held.body.order,customer:'Changed'};
  assert.equal((await request('PUT','/orders/A-1',{order:edited},admin)).status,409);
  const resumed=await request('POST','/orders/A-1/hold',{revision:held.body.order.revision,hold:false},admin);
  assert.equal(resumed.status,200); assert.equal(resumed.body.order.status,'Needs review');
  const deleted=await request('DELETE','/orders/A-1?revision='+resumed.body.order.revision,{},admin);
  assert.equal(deleted.status,200); assert.equal(deleted.body.ok,true);
  assert.ok(!(await request('GET','/orders',{},a.cookie)).body.orders.some(o=>o.id==='A-1'));
  assert.equal((await request('POST','/orders/A-1/restore',{revision:resumed.body.order.revision},a.cookie)).status,403);
  const restored=await request('POST','/orders/A-1/restore',{revision:resumed.body.order.revision},admin);
  assert.equal(restored.status,404);
  const fourth=await request('POST','/orders',{order:draft('A-3','Alpha LLC')},a.cookie);
  assert.equal(fourth.body.order.jobOrderDetails.jobNo,'JC-000004');
});
