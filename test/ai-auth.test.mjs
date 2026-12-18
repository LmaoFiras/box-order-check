import test from 'node:test';
import assert from 'node:assert/strict';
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

test('AI endpoints require login and only admins can configure the server key', async () => {
  const unauthorized = createAiHandler({ authorize: async () => null });
  const denied = await request(unauthorized, 'GET', 'status', null);
  assert.equal(denied.status, 401);

  const operatorHandler = createAiHandler({ authorize: async () => ({ id: 'op-1', role: 'operator' }) });
  const operatorDenied = await request(operatorHandler, 'POST', 'config', { role: 'operator' }, { apiKey: 'sk-test' });
  assert.equal(operatorDenied.status, 403);

  const adminHandler = createAiHandler({ authorize: async () => ({ id: 'admin-1', role: 'admin' }) });
  const configured = await request(adminHandler, 'POST', 'config', { role: 'admin' }, { apiKey: 'sk-test' });
  assert.equal(configured.status, 200);
  const status = await request(adminHandler, 'GET', 'status', { role: 'admin' });
  assert.equal(status.status, 200);
  assert.equal(status.body.configured, true);
});
