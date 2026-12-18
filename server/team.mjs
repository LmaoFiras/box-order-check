import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const scrypt = promisify(scryptCallback);
const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_BODY = 32 * 1024 * 1024;
const MAX_FILE = 20 * 1024 * 1024;
const ROLES = new Set(['admin', 'manager', 'operator']);

const json = (res, status, value, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(value));
};
const safeEqual = (left, right) => {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
};
const cleanUser = ({ passwordHash, passwordSalt, ...user }) => user;
const cookieValue = (header, name) => {
  const entry = String(header || '').split(';').map(part => part.trim()).find(part => part.startsWith(name + '='));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : '';
};
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
const safeName = value => String(value || 'upload').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'upload';

export function createTeamHandler({ dataDir = process.env.BOXLINE_DATA_DIR || path.resolve('.boxline-data') } = {}) {
  const sessions = new Map();
  let writeQueue = Promise.resolve();
  const storePath = path.join(dataDir, 'team.json');
  const filesDir = path.join(dataDir, 'files');

  async function readStore() {
    try {
      const store = JSON.parse(await readFile(storePath, 'utf8'));
      store.users ||= [];
      store.orders ||= [];
      store.events ||= [];
      store.files ||= [];
      return store;
    } catch (error) {
      if (error.code === 'ENOENT') return { users: [], orders: [], events: [], files: [] };
      throw error;
    }
  }

  async function mutateStore(mutator) {
    const operation = writeQueue.then(async () => {
      const store = await readStore();
      const result = await mutator(store);
      await mkdir(dataDir, { recursive: true });
      const temp = storePath + '.tmp';
      await writeFile(temp, JSON.stringify(store, null, 2), { mode: 0o600 });
      await rename(temp, storePath);
      return result;
    });
    writeQueue = operation.catch(() => {});
    return operation;
  }

  async function body(req) {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (Buffer.byteLength(raw) > MAX_BODY) throw Object.assign(new Error('Request is too large.'), { status: 413 });
    }
    try { return raw ? JSON.parse(raw) : {}; }
    catch { throw Object.assign(new Error('Invalid JSON request.'), { status: 400 }); }
  }

  function setSessionCookie(res, token, secure) {
    res.setHeader('Set-Cookie', `boxline_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure ? '; Secure' : ''}`);
  }

  function clearSessionCookie(res, secure) {
    res.setHeader('Set-Cookie', `boxline_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? '; Secure' : ''}`);
  }

  async function currentUser(req) {
    const token = cookieValue(req.headers.cookie, 'boxline_session');
    const session = sessions.get(token);
    if (!session || session.expiresAt < Date.now()) {
      sessions.delete(token);
      return null;
    }
    const store = await readStore();
    return store.users.find(user => user.id === session.userId && user.active) || null;
  }

  function originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === req.headers.host; }
    catch { return false; }
  }

  async function handle(req, res, next = () => json(res, 404, { error: 'Not found.' })) {
    const url = new URL(req.url || '/', 'http://boxline.local');
    if (!url.pathname.startsWith('/api/team/')) return next();
    const secure = Boolean(req.socket?.encrypted);
    const route = url.pathname.slice('/api/team'.length);
    const method = req.method || 'GET';

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !originAllowed(req)) return json(res, 403, { error: 'Cross-origin request blocked.' });
    if (method === 'OPTIONS') return json(res, 204, {});

    try {
      if (route === '/health' && method === 'GET') {
        const store = await readStore();
        return json(res, 200, { ok: true, initialized: store.users.length > 0 });
      }

      if (route === '/bootstrap' && method === 'POST') {
        const data = await body(req);
        const setupToken = process.env.BOXLINE_SETUP_TOKEN || '';
        if (!setupToken || !safeEqual(data.setupToken || '', setupToken)) return json(res, 403, { error: 'A valid server setup token is required.' });
        if (!validEmail(data.email) || String(data.password || '').length < 12 || !String(data.name || '').trim()) {
          return json(res, 400, { error: 'Enter a name, valid email and password of at least 12 characters.' });
        }
        const salt = randomBytes(16).toString('hex');
        const passwordHash = (await scrypt(data.password, salt, 64)).toString('hex');
        const user = await mutateStore(store => {
          if (store.users.length) throw Object.assign(new Error('Boxline has already been initialized.'), { status: 409 });
          const created = { id: randomBytes(16).toString('hex'), name: String(data.name).trim().slice(0, 100), email: String(data.email).trim().toLowerCase(), role: 'admin', active: true, createdAt: new Date().toISOString(), passwordSalt: salt, passwordHash };
          store.users.push(created);
          return cleanUser(created);
        });
        return json(res, 201, { user });
      }

      if (route === '/login' && method === 'POST') {
        const data = await body(req);
        const store = await readStore();
        const user = store.users.find(entry => entry.email === String(data.email || '').trim().toLowerCase() && entry.active);
        if (!user) return json(res, 401, { error: 'Email or password is incorrect.' });
        const candidate = (await scrypt(String(data.password || ''), user.passwordSalt, 64)).toString('hex');
        if (!safeEqual(candidate, user.passwordHash)) return json(res, 401, { error: 'Email or password is incorrect.' });
        const token = randomBytes(32).toString('base64url');
        sessions.set(token, { userId: user.id, expiresAt: Date.now() + SESSION_MS });
        setSessionCookie(res, token, secure);
        return json(res, 200, { user: cleanUser(user) });
      }

      if (route === '/logout' && method === 'POST') {
        sessions.delete(cookieValue(req.headers.cookie, 'boxline_session'));
        clearSessionCookie(res, secure);
        return json(res, 200, { ok: true });
      }

      const user = await currentUser(req);
      if (!user) return json(res, 401, { error: 'Please sign in to Boxline.' });

      if (route === '/me' && method === 'GET') return json(res, 200, { user: cleanUser(user) });

      if (route === '/users' && method === 'GET') {
        if (!['admin', 'manager'].includes(user.role)) return json(res, 403, { error: 'You do not have permission to view employees.' });
        const store = await readStore();
        return json(res, 200, { users: store.users.map(cleanUser) });
      }

      if (route === '/users' && method === 'POST') {
        if (user.role !== 'admin') return json(res, 403, { error: 'Only an administrator can create employee accounts.' });
        const data = await body(req);
        if (!validEmail(data.email) || String(data.password || '').length < 12 || !String(data.name || '').trim() || !ROLES.has(data.role) || data.role === 'admin') {
          return json(res, 400, { error: 'Enter a name, valid email, password of at least 12 characters and a manager or operator role.' });
        }
        const salt = randomBytes(16).toString('hex');
        const passwordHash = (await scrypt(data.password, salt, 64)).toString('hex');
        const created = await mutateStore(store => {
          if (store.users.some(entry => entry.email === String(data.email).trim().toLowerCase())) throw Object.assign(new Error('An account with this email already exists.'), { status: 409 });
          const entry = { id: randomBytes(16).toString('hex'), name: String(data.name).trim().slice(0, 100), email: String(data.email).trim().toLowerCase(), role: data.role, active: true, createdAt: new Date().toISOString(), passwordSalt: salt, passwordHash };
          store.users.push(entry);
          return cleanUser(entry);
        });
        return json(res, 201, { user: created });
      }

      if (route === '/files' && method === 'POST') {
        const data = await body(req);
        const id = String(data.id || '');
        const fileName = safeName(data.name || 'upload');
        const type = String(data.type || 'application/octet-stream').toLowerCase();
        const allowed = new Set([
          'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'text/csv', 'application/vnd.ms-excel', 'application/vnd.ms-excel.sheet.macroenabled.12', 'application/octet-stream', 'image/tiff', 'image/bmp'
        ]);
        if (!/^[a-zA-Z0-9._:-]{1,180}$/.test(id) || !allowed.has(type) || typeof data.dataBase64 !== 'string' ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data.dataBase64)) {
          return json(res, 400, { error: 'The uploaded file details are invalid.' });
        }
        const buffer = Buffer.from(data.dataBase64, 'base64');
        if (!buffer.length || buffer.length > MAX_FILE) return json(res, 413, { error: 'Files must be smaller than 20 MB.' });
        const saved = await mutateStore(async store => {
          await mkdir(filesDir, { recursive: true });
          const existing = store.files.find(file => file.id === id);
          const diskName = existing?.diskName || randomBytes(20).toString('hex');
          await writeFile(path.join(filesDir, diskName), buffer, { mode: 0o600 });
          const record = { id, diskName, name: fileName, type, size: buffer.length, uploadedBy: user.id, uploadedAt: new Date().toISOString() };
          if (existing) Object.assign(existing, record);
          else store.files.push(record);
          return record;
        });
        return json(res, 201, { file: { id: saved.id, name: saved.name, type: saved.type, size: saved.size } });
      }

      const fileMatch = route.startsWith('/files/') ? [route, route.slice('/files/'.length)] : null;
      if (fileMatch && method === 'GET') {
        const id = decodeURIComponent(fileMatch[1]);
        const store = await readStore();
        const file = store.files.find(entry => entry.id === id);
        if (!file) return json(res, 404, { error: 'File not found.' });
        const content = await readFile(path.join(filesDir, file.diskName));
        res.writeHead(200, {
          'Content-Type': file.type,
          'Content-Length': content.length,
          'Content-Disposition': `inline; filename="${safeName(file.name)}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(content);
      }

      if (route === '/orders' && method === 'GET') {
        const store = await readStore();
        return json(res, 200, { orders: store.orders });
      }

      if (route === '/orders' && method === 'POST') {
        const data = await body(req);
        if (!data.order || typeof data.order !== 'object' || !data.order.id) return json(res, 400, { error: 'A valid order is required.' });
        if (user.role === 'operator' && data.order.status !== 'Needs review') return json(res, 403, { error: 'Operators cannot create approved or production-status orders.' });
        const saved = await mutateStore(store => {
          if (store.orders.some(order => order.id === data.order.id)) throw Object.assign(new Error('This order already exists.'), { status: 409 });
          store.orders.unshift(data.order);
          store.events.push({ id: randomBytes(12).toString('hex'), orderId: data.order.id, action: 'created', actorId: user.id, actorName: user.name, at: new Date().toISOString() });
          return data.order;
        });
        return json(res, 201, { order: saved });
      }

      const orderMatch = route.match(/^\/orders\/([^/]+)$/);
      if (orderMatch && method === 'PUT') {
        const id = decodeURIComponent(orderMatch[1]);
        const data = await body(req);
        if (!data.order || data.order.id !== id) return json(res, 400, { error: 'Order ID mismatch.' });
        const saved = await mutateStore(store => {
          const index = store.orders.findIndex(order => order.id === id);
          if (index < 0) throw Object.assign(new Error('Order not found.'), { status: 404 });
          const existing = store.orders[index];
          if (user.role === 'operator' && data.order.status !== existing.status) throw Object.assign(new Error('Only managers and administrators can change order status.'), { status: 403 });
          store.orders[index] = data.order;
          store.events.push({ id: randomBytes(12).toString('hex'), orderId: id, action: 'updated', actorId: user.id, actorName: user.name, at: new Date().toISOString() });
          return data.order;
        });
        return json(res, 200, { order: saved });
      }

      if (orderMatch && method === 'DELETE') {
        if (user.role !== 'admin') return json(res, 403, { error: 'Only an administrator can delete orders.' });
        const id = decodeURIComponent(orderMatch[1]);
        await mutateStore(store => {
          const index = store.orders.findIndex(order => order.id === id);
          if (index < 0) throw Object.assign(new Error('Order not found.'), { status: 404 });
          store.orders.splice(index, 1);
          store.events.push({ id: randomBytes(12).toString('hex'), orderId: id, action: 'deleted', actorId: user.id, actorName: user.name, at: new Date().toISOString() });
        });
        return json(res, 200, { ok: true });
      }

      if (route === '/events' && method === 'GET') {
        if (!['admin', 'manager'].includes(user.role)) return json(res, 403, { error: 'Only managers and administrators can view activity history.' });
        const store = await readStore();
        return json(res, 200, { events: store.events });
      }

      return json(res, 404, { error: 'Not found.' });
    } catch (error) {
      return json(res, error.status || 500, { error: error.message || 'The Boxline server could not complete the request.' });
    }
  }

  handle.currentUser = currentUser;
  return handle;
}
