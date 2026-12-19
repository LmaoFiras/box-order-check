import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTeamHandler } from '../server/team.mjs';

async function request(handler, method, route, body = {}, cookie = '') {
  const req = {
    method, url:'/api/team'+route, headers:{host:'localhost',origin:'http://localhost',cookie},
    socket:{encrypted:false},
    async *[Symbol.asyncIterator]() { if (method!=='GET') yield Buffer.from(JSON.stringify(body)); }
  };
  const res = {
    headers:{}, status:0, output:'',
    writeHead(status,headers={}) { this.status=status; Object.assign(this.headers,headers); },
    setHeader(name,value) { this.headers[name]=value; },
    end(value='') { this.output=value; }
  };
  await handler(req,res);
  return {status:res.status, headers:res.headers, body:res.output ? JSON.parse(String(res.output)) : {}};
}

test('workflow undo is durable, role-scoped, revision-safe and preserves order data', async t => {
  const dataDir=await mkdtemp(path.join(os.tmpdir(),'boxline-undo-'));
  const oldToken=process.env.BOXLINE_SETUP_TOKEN;
  process.env.BOXLINE_SETUP_TOKEN='undo-test-setup-token';
  t.after(async()=>{
    if (oldToken===undefined) delete process.env.BOXLINE_SETUP_TOKEN;
    else process.env.BOXLINE_SETUP_TOKEN=oldToken;
    await rm(dataDir,{recursive:true,force:true});
  });
  let handler=createTeamHandler({dataDir});
  const req=(method,route,body,cookie)=>request(handler,method,route,body,cookie);
  const password='long-test-password-2026';
  const login=async email=>{
    const result=await req('POST','/login',{email,password});
    assert.equal(result.status,200);
    return result.headers['Set-Cookie'].split(';')[0];
  };
  assert.equal((await req('POST','/bootstrap',{name:'Admin',email:'admin@example.test',password,setupToken:'undo-test-setup-token'})).status,201);
  const admin=await login('admin@example.test');
  for (const name of ['reviewer','other']) {
    assert.equal((await req('POST','/users',{name,email:name+'@example.test',password,role:'moderator'},admin)).status,201);
  }
  assert.equal((await req('POST','/users',{name:'Sales',email:'sales@example.test',password,role:'sales'},admin)).status,201);
  let reviewer=await login('reviewer@example.test');
  let other=await login('other@example.test');
  let sales=await login('sales@example.test');
  const input={
    id:'UNDO-1',customer:'Test Client',product:'Carton',sourceVerified:true,status:'Needs review',
    paymentReference:'private-reference',
    jobOrderDetails:{customerName:'Test Client',lpoNumber:'PO-1'},
    lineItems:[{lineId:'line-1',outsideConfirmed:true,
      po:{description:'Carton',quantity:'100',rate:'2.50',amount:'250.00'},
      job:{description:'Carton',quantity:'100',boxLength:'600',boxWidth:'400',boxHeight:'180'}}]
  };
  let result=await req('POST','/orders',{order:input},admin);
  assert.equal(result.status,201);
  let order=result.body.order;
  const take=async (method,route,body,cookie=admin)=>{
    const response=await req(method,route,body,cookie);
    assert.equal(response.status,200,JSON.stringify(response.body));
    return response.body.order;
  };
  const undo=(current,cookie=admin)=>take('POST','/orders/UNDO-1/undo',{revision:current.revision},cookie);
  order=await take('POST','/orders/UNDO-1/decision',{decision:'approve',revision:order.revision},reviewer);
  assert.equal(order.status,'Approved');
  assert.equal(order.undoWorkflow.label,'approval');
  assert.equal(order.workflowUndo,undefined);
  assert.equal(order.paymentReference,'private-reference');
  assert.equal(order.lineItems[0].po.rate,undefined);
  assert.equal((await req('POST','/orders/UNDO-1/undo',{revision:order.revision},other)).status,403);
  assert.equal((await req('POST','/orders/UNDO-1/undo',{revision:order.revision},sales)).status,403);
  assert.equal((await req('POST','/orders/UNDO-1/undo',{revision:1},reviewer)).status,409);
  order=await undo(order,reviewer);
  assert.equal(order.status,'Needs review');
  assert.equal(order.undoWorkflow,undefined);
  order=await take('POST','/orders/UNDO-1/decision',{decision:'approve',revision:order.revision},admin);
  order=await take('PUT','/orders/UNDO-1',{order:{...order,status:'In production'}});
  assert.equal(order.undoWorkflow.label,'production start');
  assert.equal(order.paymentReference,'private-reference');
  // The latest action remains available after a server restart.
  handler=createTeamHandler({dataDir});
  const freshAdmin=await login('admin@example.test');
  reviewer=await login('reviewer@example.test'); other=await login('other@example.test'); sales=await login('sales@example.test');
  const reloaded=(await req('GET','/orders',{},freshAdmin)).body.orders[0];
  assert.equal(reloaded.undoWorkflow.label,'production start');
  order=await undo(reloaded,freshAdmin);
  assert.equal(order.status,'Approved');
  assert.equal(order.paymentReference,'private-reference');
  assert.equal(order.lineItems[0].job.boxLength,'600');
  order=await take('PUT','/orders/UNDO-1',{order:{...order,status:'In production'}},freshAdmin);
  order=await take('PUT','/orders/UNDO-1',{order:{...order,status:'Completed'}},freshAdmin);
  assert.equal((await req('POST','/orders/UNDO-1/hold',{revision:order.revision,hold:true},freshAdmin)).status,409);
  assert.equal((await req('DELETE','/orders/UNDO-1?revision='+order.revision,{},freshAdmin)).status,409);
  assert.equal((await req('PUT','/orders/UNDO-1',{order:{...order,status:'Needs review'}},freshAdmin)).status,409);
  order=await undo(order,freshAdmin);
  assert.equal(order.status,'In production');
  order=await take('POST','/orders/UNDO-1/hold',{revision:order.revision,hold:true},freshAdmin);
  assert.equal(order.status,'On hold');
  order=await undo(order,freshAdmin);
  assert.equal(order.status,'In production');
  order=await take('POST','/orders/UNDO-1/hold',{revision:order.revision,hold:true},freshAdmin);
  order=await take('POST','/orders/UNDO-1/hold',{revision:order.revision,hold:false},freshAdmin);
  order=await undo(order,freshAdmin);
  assert.equal(order.status,'On hold');
  order=await take('POST','/orders/UNDO-1/hold',{revision:order.revision,hold:false},freshAdmin);
  const oldRevision=order.revision;
  order=await take('PUT','/orders/UNDO-1',{order:{...order,paymentNotes:'new private note'}},freshAdmin);
  assert.equal(order.undoWorkflow,undefined);
  assert.equal((await req('POST','/orders/UNDO-1/undo',{revision:oldRevision},freshAdmin)).status,409);
  assert.equal((await req('POST','/orders/UNDO-1/undo',{revision:order.revision},freshAdmin)).status,403);
  assert.equal((await req('DELETE','/orders/UNDO-1?revision='+order.revision,{},freshAdmin)).status,200);
  assert.equal((await req('POST','/orders/UNDO-1/undo',{revision:order.revision},freshAdmin)).status,404);
  assert.equal((await req('POST','/orders/UNDO-1/restore',{revision:order.revision},freshAdmin)).status,404);
  assert.equal((await req('GET','/events',{},freshAdmin)).status,404);
});
