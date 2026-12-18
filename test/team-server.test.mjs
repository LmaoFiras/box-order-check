import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTeamHandler } from '../server/team.mjs';

async function request(handler, method, route, { body = {}, cookie = '' } = {}) {
  const headers = { host: 'localhost', origin: 'http://localhost', cookie };
  const req = {
    method, url: '/api/team' + route, headers, socket: { encrypted: false },
    async *[Symbol.asyncIterator]() {
      if (method !== 'GET' && method !== 'HEAD') yield Buffer.from(JSON.stringify(body));
    }
  };
  const res = {
    headers: {}, status: 0, output: '',
    writeHead(status, headers = {}) { this.status = status; Object.assign(this.headers, headers); },
    setHeader(name, value) { this.headers[name] = value; },
    end(value = '') { this.output = value; }
  };
  await handler(req, res);
  return { status: res.status, headers: res.headers, body: res.output ? JSON.parse(res.output) : {} };
}

test('self-hosted team API bootstraps an admin and enforces operator status permissions', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'boxline-team-'));
  const oldToken = process.env.BOXLINE_SETUP_TOKEN;
  process.env.BOXLINE_SETUP_TOKEN = 'test-setup-token-123';
  t.after(async () => {
    if (oldToken === undefined) delete process.env.BOXLINE_SETUP_TOKEN;
    else process.env.BOXLINE_SETUP_TOKEN = oldToken;
    await rm(dataDir, { recursive: true, force: true });
  });

  const handler = createTeamHandler({ dataDir });
  const health = await request(handler, 'GET', '/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.initialized, false);

  const bootstrap = await request(handler, 'POST', '/bootstrap', {
    body: { setupToken: 'test-setup-token-123', name: 'Boxline Admin', email: 'admin@example.com', password: 'a-very-long-test-password' }
  });
  assert.equal(bootstrap.status, 201);
  assert.equal(bootstrap.body.user.role, 'admin');
  assert.equal('passwordHash' in bootstrap.body.user, false);

  const login = await request(handler, 'POST', '/login', {
    body: { email: 'admin@example.com', password: 'a-very-long-test-password' }
  });
  assert.equal(login.status, 200);
  const adminCookie = login.headers['Set-Cookie'].split(';')[0];

  const employee = await request(handler, 'POST', '/users', {
    cookie: adminCookie,
    body: { name: 'Production Operator', email: 'operator@example.com', password: 'another-long-test-password', role: 'operator' }
  });
  assert.equal(employee.status, 201);

  const operatorLogin = await request(handler, 'POST', '/login', {
    body: { email: 'operator@example.com', password: 'another-long-test-password' }
  });
  assert.equal(operatorLogin.status, 200);
  const operatorCookie = operatorLogin.headers['Set-Cookie'].split(';')[0];

  const created = await request(handler, 'POST', '/orders', {
    cookie: operatorCookie, body: { order: { id: 'JOB-100', status: 'Needs review', customer: 'Example Customer' } }
  });
  assert.equal(created.status, 201);

  const denied = await request(handler, 'PUT', '/orders/JOB-100', {
    cookie: operatorCookie, body: { order: { id: 'JOB-100', status: 'Approved', customer: 'Example Customer' } }
  });
  assert.equal(denied.status, 403);

  const allowed = await request(handler, 'PUT', '/orders/JOB-100', {
    cookie: adminCookie, body: { order: { id: 'JOB-100', status: 'Approved', customer: 'Example Customer' } }
  });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.order.status, 'Approved');

  const orders = await request(handler, 'GET', '/orders', { cookie: adminCookie });
  assert.equal(orders.status, 200);
  assert.equal(orders.body.orders.length, 1);
});
