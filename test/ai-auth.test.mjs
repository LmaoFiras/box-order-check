import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAiHandler } from '../server/ai.mjs';

async function request(handler, method, route, user, body = {}) {
  const req = {
    method, url: '/api/ai/' + route, headers: { host: 'localhost', origin: 'http://localhost' },
    async *[Symbol.asyncIterator]() {
      if (method !== 'GET') yield Buffer.from(JSON.stringify(body));
    }
  };
  const res = {
    headers: {}, status: 0, output: '',
    writeHead(status, headers = {}) { this.status = status; Object.assign(this.headers, headers); },
    end(value = '') { this.output = value; }
  };
  await handler(req, res);
  return { status: res.status, body: res.output ? JSON.parse(String(res.output)) : {} };
}

test('AI endpoints require login and only admins can configure the shared workspace key', async t => {
  const dataDir=await mkdtemp(path.join(os.tmpdir(),'boxline-ai-test-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const unauthorized = createAiHandler({ authorize: async () => null });
  const denied = await request(unauthorized, 'GET', 'status', null);
  assert.equal(denied.status, 401);

  const operatorHandler = createAiHandler({ authorize: async () => ({ id: 'op-1', role: 'operator' }) });
  const operatorDenied = await request(operatorHandler, 'POST', 'config', { role: 'operator' }, { apiKey: 'sk-test' });
  assert.equal(operatorDenied.status, 403);
  assert.equal((await request(operatorHandler, 'POST', 'extract', { role: 'sales' }, {})).status, 403);

  let principal = { id: 'admin-1', role: 'admin' };
  const adminHandler = createAiHandler({ dataDir, authorize: async () => principal });
  const configured = await request(adminHandler, 'POST', 'config', { role: 'admin' }, { apiKey: 'sk-test' });
  assert.equal(configured.status, 200);
  const status = await request(adminHandler, 'GET', 'status', { role: 'admin' });
  assert.equal(status.status, 200);
  assert.equal(status.body.configured, true);
  assert.equal((await request(adminHandler,'POST','config',{role:'admin'},{enabled:true})).body.enabled,true);
  const restarted = createAiHandler({ dataDir, authorize: async () => principal });
  assert.deepEqual((await request(restarted,'GET','status',{role:'admin'})).body,{configured:true,enabled:true});
  principal = { id:'sales-1', role:'sales' };
  const salesStatus=await request(adminHandler,'GET','status',{role:'sales'});
  assert.deepEqual(salesStatus.body,{enabled:true});
  assert.equal((await request(adminHandler,'POST','extract',{role:'sales'},{})).status,400);
  assert.equal((await request(adminHandler,'POST','config',{role:'sales'},{enabled:false})).status,403);
  principal = { id:'moderator-1', role:'moderator' };
  assert.equal((await request(adminHandler,'POST','extract',{role:'moderator'},{})).status,403);
  principal = { id:'admin-1', role:'admin' };
  assert.equal((await request(adminHandler,'POST','config',{role:'admin'},{enabled:false})).body.enabled,false);
  principal = { id:'sales-1', role:'sales' };
  assert.equal((await request(adminHandler,'POST','extract',{role:'sales'},{})).status,403);
});
