import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { tutorialVersion } from '../src/tutorial.mjs';
import { promisify } from 'node:util';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { aggregateProgress, cleanId, fail, guardClient, normalizeRole, projectWrite, representOrder, statuses, verifyApproval } from './team-policy.mjs';
import { clientInput, clientRows } from './client-records.mjs';
import { assignJobNumber } from './job-numbers.mjs';
import { financeRows, saveFinanceRecord, saveFinanceGroup } from './finance-records.mjs';
import { reportPeriod, staffPerformance } from './staff-performance.mjs';
import { purgeOrder } from './order-purge.mjs';
import { workflowSnapshot, rememberWorkflow, workflowUndoInfo, undoWorkflow } from './workflow-undo.mjs';
import { hasRequiredProductionFields, hasOrderDimensionConflict } from '../src/generateJob.mjs';
import { assignLegacyUsernames, displayIdentity, findAccount, identityKey, validAccountName } from './account-identity.mjs';

const scrypt = promisify(scryptCallback);
const SESSION_MS = 8 * 60 * 60 * 1000;
const MAX_BODY = 32 * 1024 * 1024;
const MAX_FILE = 20 * 1024 * 1024;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const json = (res, status, value, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(value));
};
const safeEqual = (left, right) => {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
};
const cleanUser = ({ id, name, username, email, role, active, createdAt }) => ({ id, name, username, email, role: normalizeRole(role), active, createdAt });
const ownUser = user => ({ ...cleanUser(user), tutorialVersion: user.tutorialVersion ?? 0 });
const cookieValue = (header, name) => {
  const entry = String(header || '').split(';').map(part => part.trim()).find(part => part.startsWith(name + '='));
  try { return entry ? decodeURIComponent(entry.slice(name.length + 1)) : ''; } catch { return ''; }
};
const validEmail = value => typeof value==='string' && value.length<=320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const validPassword = value => typeof value==='string' && value.length >= 12 && value.length <= 1024;
const safeName = value => String(value || 'upload').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'upload';

export function createTeamHandler({ dataDir = process.env.BOXLINE_DATA_DIR || path.resolve('.boxline-data') } = {}) {
  const sessions = new Map();
  const loginAttempts = new Map();
  let writeQueue = Promise.resolve();
  const storePath = path.join(dataDir, 'team.json');
  const filesDir = path.join(dataDir, 'files');

  async function readStore() {
    try {
      const store = JSON.parse(await readFile(storePath, 'utf8'));
      store.users ||= [];
      assignLegacyUsernames(store.users);
      store.orders ||= [];
      store.files ||= [];
      store.clients ||= [];
      return store;
    } catch (error) {
      if (error.code === 'ENOENT') return { users: [], orders: [], files: [], clients: [] };
      throw error;
    }
  }

  async function mutateStore(mutator) {
    const operation = writeQueue.then(async () => {
      const store = await readStore();
      const result = await mutator(store);
      await mkdir(dataDir, { recursive: true, mode: 0o700 });
      const temp = storePath + '.tmp';
      const staged = await open(temp, 'w', 0o600);
      try { await staged.writeFile(JSON.stringify(store, null, 2)); await staged.sync(); }
      finally { await staged.close(); }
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
    try {
      const parsed=raw?JSON.parse(raw):{};
      if (!parsed || typeof parsed!=='object' || Array.isArray(parsed)) throw new Error('Expected object.');
      return parsed;
    } catch { throw Object.assign(new Error('Invalid JSON request.'), { status: 400 }); }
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
    const entry = store.users.find(user => user.id === session.userId && user.active);
    if (!entry || !normalizeRole(entry.role) || (entry.credentialVersion ?? 0) !== session.credentialVersion) {
      sessions.delete(token);
      return null;
    }
    return ownUser(entry);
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
    const secure = Boolean(req.socket?.encrypted || process.env.BOXLINE_COOKIE_SECURE === '1');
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
        const username=typeof data.username==='string' && data.username.trim() ? data.username : data.name;
        if (!validAccountName(data.name) || !validAccountName(username) || !validPassword(data.password) || data.email && !validEmail(data.email)) {
          return json(res, 400, { error: 'Enter a full name, valid username and password of at least 12 characters.' });
        }
        const salt = randomBytes(16).toString('hex');
        const passwordHash = (await scrypt(data.password, salt, 64)).toString('hex');
        const user = await mutateStore(store => {
          if (store.users.length) throw Object.assign(new Error('Boxline has already been initialized.'), { status: 409 });
          const created = { id: randomBytes(16).toString('hex'), name: displayIdentity(data.name), username:displayIdentity(username), email: String(data.email || '').trim().toLowerCase(), role: 'admin', active: true, createdAt: new Date().toISOString(), passwordSalt: salt, passwordHash };
          store.users.push(created);
          return ownUser(created);
        });
        return json(res, 201, { user });
      }

      if (route === '/login' && method === 'POST') {
        const data = await body(req);
        const identifier = identityKey(data.username || data.email).slice(0,320);
        const password = typeof data.password === 'string' && data.password.length <= 1024 ? data.password : '';
        const source = req.socket?.remoteAddress || 'local';
        const now = Date.now();
        for (const [key,value] of loginAttempts) if (value.until <= now) loginAttempts.delete(key);
        for (const [key,value] of sessions) if (value.expiresAt <= now) sessions.delete(key);
        const limits = [[source,80],[source+':'+identifier,10]];
        if (limits.some(([key,limit]) => (loginAttempts.get(key)?.count || 0) >= limit)) return json(res, 429, { error: 'Too many sign-in attempts. Try again in 15 minutes.' });
        for (const [key] of limits) {
          const entry=loginAttempts.get(key) || {count:0,until:now+LOGIN_WINDOW_MS};
          entry.count++; loginAttempts.set(key,entry);
        }
        const store = await readStore();
        const account=findAccount(store.users,identifier);
        const user = account?.active && normalizeRole(account.role) ? account : null;
        const candidate = (await scrypt(password, user?.passwordSalt || 'not-a-valid-account', 64)).toString('hex');
        if (!user || !password || !safeEqual(candidate, user.passwordHash)) return json(res, 401, { error: 'Username or password is incorrect.' });
        loginAttempts.delete(source+':'+identifier);
        const token = randomBytes(32).toString('base64url');
        sessions.set(token, { userId: user.id, credentialVersion:user.credentialVersion??0, expiresAt: Date.now() + SESSION_MS });
        setSessionCookie(res, token, secure);
        return json(res, 200, { user: ownUser(user) });
      }

      if (route === '/logout' && method === 'POST') {
        sessions.delete(cookieValue(req.headers.cookie, 'boxline_session'));
        clearSessionCookie(res, secure);
        return json(res, 200, { ok: true });
      }

      const user = await currentUser(req);
      if (!user) return json(res, 401, { error: 'Please sign in to Boxline.' });

      if (route === '/me' && method === 'GET') return json(res, 200, { user: ownUser(user) });
      if (route === '/me/tutorial' && method === 'PUT') {
        if (user.tutorialVersion < tutorialVersion) {
          await mutateStore(store => {
            const entry = store.users.find(person => person.id === user.id && person.active);
            if (!entry) fail(401, 'Please sign in to Boxline.');
            entry.tutorialVersion = Math.max(entry.tutorialVersion ?? 0, tutorialVersion);
          });
        }
        return json(res, 200, { ok: true });
      }
      if (route === '/password' && method === 'POST') {
        const data=await body(req);
        if (!validPassword(data.currentPassword) || !validPassword(data.newPassword)) fail(400,'Enter your current password and a new password of at least 12 characters.');
        if (data.currentPassword===data.newPassword) fail(400,'Choose a different password.');
        const key='password:'+user.id;
        const now=Date.now();
        const prior=loginAttempts.get(key);
        const attempt=prior && prior.until>now ? prior : {count:0,until:now+LOGIN_WINDOW_MS};
        if (attempt.count>=10) fail(429,'Too many password attempts. Try again in 15 minutes.');
        attempt.count++;
        loginAttempts.set(key,attempt);
        await mutateStore(async store=>{
          const entry=store.users.find(u=>u.id===user.id&&u.active);
          if (!entry) fail(401,'Please sign in to Boxline.');
          const candidate=(await scrypt(data.currentPassword,entry.passwordSalt,64)).toString('hex');
          if (!safeEqual(candidate,entry.passwordHash)) fail(403,'Current password is incorrect.');
          entry.passwordSalt=randomBytes(16).toString('hex');
          entry.passwordHash=(await scrypt(data.newPassword,entry.passwordSalt,64)).toString('hex');
          entry.credentialVersion=(entry.credentialVersion??0)+1;
        });
        for (const [token,session] of sessions) if (session.userId===user.id) sessions.delete(token);
        loginAttempts.delete(key);
        clearSessionCookie(res,secure);
        return json(res,200,{ok:true});
      }


      if (route === '/users' && method === 'GET') {
        if (user.role !== 'admin') return json(res, 403, { error: 'Only the administrator can view employee accounts.' });
        const store = await readStore();
        return json(res, 200, { users: store.users.map(cleanUser) });
      }

      if (route === '/order-owners' && method === 'GET') {
        if (!['admin','moderator'].includes(user.role)) fail(403,'Only administrators and moderators can view order owners.');
        const store=await readStore();
        return json(res,200,{owners:store.users.filter(person=>person.active && normalizeRole(person.role)==='sales')
          .map(({id,name})=>({id,name,role:'sales'}))});
      }

      if (route === '/users' && method === 'POST') {
        if (user.role !== 'admin') return json(res, 403, { error: 'Only an administrator can create employee accounts.' });
        const data = await body(req);
        const role = normalizeRole(data.role);
        const username=typeof data.username==='string' && data.username.trim() ? data.username : data.name;
        if (!validAccountName(data.name) || !validAccountName(username) || !validPassword(data.password) || data.email && !validEmail(data.email) || !['moderator','sales'].includes(role)) {
          return json(res, 400, { error: 'Enter a full name, valid username, password of at least 12 characters and a moderator or sales role.' });
        }
        const salt = randomBytes(16).toString('hex');
        const passwordHash = (await scrypt(data.password, salt, 64)).toString('hex');
        const created = await mutateStore(store => {
          if (store.users.some(entry => identityKey(entry.username)===identityKey(username))) fail(409,'This username is already in use. Choose a different username.');
          if (data.email && store.users.some(entry => identityKey(entry.email)===identityKey(data.email))) fail(409,'An account with this email already exists.');
          const entry = { id: randomBytes(16).toString('hex'), name: displayIdentity(data.name), username:displayIdentity(username), email: String(data.email || '').trim().toLowerCase(), role, active: true, createdAt: new Date().toISOString(), passwordSalt: salt, passwordHash };
          store.users.push(entry);
          return cleanUser(entry);
        });
        return json(res, 201, { user: created });
      }

      const staffMatch = route.match(/^\/users\/([^/]+)$/);
      if (staffMatch && method === 'PATCH') {
        if (user.role !== 'admin') fail(403,'Only the administrator can manage employee accounts.');
        const id = decodeURIComponent(staffMatch[1]);
        const data = await body(req);
        if (data.active !== undefined && typeof data.active !== 'boolean') fail(400,'Enter a valid active state.');
        if (data.password !== undefined && !validPassword(data.password)) fail(400,'Enter a password of at least 12 characters.');
        if (data.role !== undefined && !['sales','moderator'].includes(data.role)) fail(400,'Choose Salesperson or Moderator.');
        const needsPassword = data.password !== undefined || data.role !== undefined;
        if (needsPassword && !validPassword(data.currentPassword)) fail(400,'Enter your administrator password to confirm this change.');
        if (data.active === undefined && data.password === undefined && data.role === undefined) fail(400,'Choose an account change.');
        const updated = await mutateStore(async store=>{
          const admin=store.users.find(u=>u.id===user.id && u.active && normalizeRole(u.role)==='admin');
          if (!admin) fail(403,'Administrator access is required.');
          if (needsPassword) {
            const key='staff-password:'+user.id, now=Date.now(), prior=loginAttempts.get(key);
            const attempt=prior && prior.until>now ? prior : {count:0,until:now+LOGIN_WINDOW_MS};
            if (attempt.count>=10) fail(429,'Too many password attempts. Try again in 15 minutes.');
            attempt.count++; loginAttempts.set(key,attempt);
            const candidate=(await scrypt(data.currentPassword,admin.passwordSalt,64)).toString('hex');
            if (!safeEqual(candidate,admin.passwordHash)) fail(403,'Administrator password is incorrect.');
            loginAttempts.delete(key);
          }
          const entry=store.users.find(u=>u.id===id);
          if (!entry || normalizeRole(entry.role)==='admin') fail(404,'Employee account not found.');
          if (typeof data.active==='boolean') entry.active=data.active;
          if (data.role) entry.role=data.role;
          if (data.password) {
            entry.passwordSalt=randomBytes(16).toString('hex');
            entry.passwordHash=(await scrypt(data.password,entry.passwordSalt,64)).toString('hex');
          }
          entry.credentialVersion=(entry.credentialVersion??0)+1;
          return cleanUser(entry);
        });
        for (const [token,session] of sessions) if (session.userId===id) sessions.delete(token);
        return json(res,200,{user:updated});
      }

      if (route === '/progress' && method === 'GET') {
        const store=await readStore();
        return json(res,200,aggregateProgress(store.orders));
      }
      if (route === '/staff-performance' && method === 'GET') {
        if (user.role!=='admin') fail(403,'Staff performance is private to administrators.');
        const store=await readStore();
        const period=reportPeriod(url.searchParams.get('month') || '',url.searchParams.get('from') || '',url.searchParams.get('to') || '');
        if (!period) fail(400,'Choose a valid reporting period.');
        return json(res,200,{staff:staffPerformance(store,period)});
      }

      if (route === '/files' && method === 'POST') {
        if (user.role === 'moderator') fail(403,'Moderators cannot submit source files.');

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
            data.dataBase64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data.dataBase64) || /=/.test(data.dataBase64.replace(/={1,2}$/,''))) {
          return json(res, 400, { error: 'The uploaded file details are invalid.' });
        }
        const buffer = Buffer.from(data.dataBase64, 'base64');
        if (!buffer.length || buffer.length > MAX_FILE) return json(res, 413, { error: 'Files must be smaller than 20 MB.' });
        const saved = await mutateStore(async store => {
          await mkdir(filesDir, { recursive: true, mode: 0o700 });
          if (store.files.some(file => file.id === id)) fail(409,'That file reference already exists.');
          const diskName = randomBytes(20).toString('hex');
          // File contents are immutable, so a snapshot taken before this write remains restorable.
          const file = await open(path.join(filesDir,diskName),'wx',0o600);
          try { await file.writeFile(buffer); await file.sync(); } finally { await file.close(); }
          const record = { id, diskName, name: fileName, type, size: buffer.length, uploadedBy: user.id, uploadedAt: new Date().toISOString() };
          store.files.push(record);
          return record;
        });
        return json(res, 201, { file: { id: saved.id, name: saved.name, type: saved.type, size: saved.size } });
      }

      const fileMatch = route.startsWith('/files/') ? [route, route.slice('/files/'.length)] : null;
      if (fileMatch && ['GET','HEAD'].includes(method)) {
        if (user.role !== 'admin') fail(403,'Only the administrator can access original purchase order files.');
        const id = decodeURIComponent(fileMatch[1]);
        const store = await readStore();
        const file = store.files.find(entry => entry.id === id);
        if (!file || !/^[0-9a-f]{40}$/.test(file.diskName)) return json(res, 404, { error: 'File not found.' });
        const content = await readFile(path.join(filesDir, file.diskName));
        res.writeHead(200, {
          'Content-Type': file.type,
          'Content-Length': content.length,
          'Content-Disposition': `attachment; filename="${safeName(file.name)}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(method==='HEAD' ? undefined : content);
      }

      const view = (order,store) => {
        const {workflowUndo: privateUndo, ...visible} = representOrder(order,user.role,store.users.find(u=>u.id===order.ownerId)?.name || '');
        const undo = workflowUndoInfo(order,user);
        return {...visible,...(undo?{undoWorkflow:undo}:{})};
      };
      const owns = o => o.ownerId === user.id;
      const version = (order, revision) => {
        if (!Number.isInteger(revision)) fail(428,'Reload the order before saving.');
        if ((order.revision ?? 1)!==revision) fail(409,'Another user updated this order. Reload it and try again.');
      };
      const validateFiles = (order, store, previous) => {
        const idsFrom = o=>[...Object.values(o?.attachments||{}),...(o?.lineItems||[]).map(l=>l.artwork)].filter(Boolean);
        const refs=idsFrom(order);
        const retained=new Set(idsFrom(previous).map(f=>f.id));
        for (const ref of refs) {
          const file=store.files.find(f=>f.id===ref.id);
          if (!file || (user.role!=='admin' && !retained.has(ref.id) && file.uploadedBy!==user.id)) fail(400,'The order references an unavailable source file.');
          ref.name=file.name;ref.type=file.type;
        }
      };

      const visibleClient = client => user.role==='admin' || user.role==='sales' && client.ownerId===user.id;
      const clientView = ({key, introducedById, ...client},store) => ({...client,
        ...(user.role==='admin' ? {introducedById,introducedByName:store.users.find(person=>person.id===introducedById)?.name || ''} : {})});
      if (route === '/finance' && method === 'GET') {
        if (user.role !== 'admin') fail(403,'Sales and payment records are private to administrators.');
        return json(res,200,{rows:financeRows(await readStore())});
      }
      if (route === '/finance-group' && method === 'PUT') {
        if (user.role !== 'admin') fail(403,'Sales and payment records are private to administrators.');
        const data=await body(req);
        const rows=await mutateStore(store=>saveFinanceGroup(store,data));
        return json(res,200,{rows});
      }
      const financeMatch=route.match(/^\/finance\/([a-f0-9]{32})$/);
      if (financeMatch && method === 'PUT') {
        if (user.role !== 'admin') fail(403,'Sales and payment records are private to administrators.');
        const data=await body(req);
        const row=await mutateStore(store=>{
          const saved=saveFinanceRecord(store,financeMatch[1],data);
          return saved;
        });
        return json(res,200,{row});
      }
      if (route === '/clients' && method==='GET') {
        if (!['admin','sales'].includes(user.role)) fail(403,'Client records are private to administrators and the owning salesperson.');
        const store=await readStore();
        return json(res,200,{clients:clientRows(store).filter(visibleClient).map(client=>clientView(client,store))});
      }
      const introducerMatch=route.match(/^\/clients\/([^/]+)\/introducer$/);
      if (introducerMatch && method==='PATCH') {
        if (user.role!=='admin') fail(403,'Only administrators can change who added a client.');
        const id=decodeURIComponent(introducerMatch[1]), data=await body(req);
        const saved=await mutateStore(store=>{
          const row=clientRows(store).find(client=>client.id===id);
          if (!row) fail(404,'Client not found.');
          if (!Number.isInteger(data.revision) || data.revision!==row.revision) fail(409,'This client changed. Reload before saving.');
          if (typeof data.introducedById!=='string' || data.introducedById && !store.users.some(person=>person.id===data.introducedById))
            fail(400,'Choose an existing employee.');
          const record={id:row.id,key:row.key,ownerId:row.ownerId,introducedById:data.introducedById,name:row.name,
            trn:row.trn,contact:row.contact,address:row.address,revision:row.revision+1};
          const index=store.clients.findIndex(client=>client.id===id);
          if (index<0) store.clients.push(record); else store.clients[index]=record;
          return clientView(clientRows(store).find(client=>client.id===id),store);
        });
        return json(res,200,{client:saved});
      }
      const clientMatch=route.match(/^\/clients\/([^/]+)$/);
      if (clientMatch && method==='PATCH') {
        if (!['admin','sales'].includes(user.role)) fail(403,'Client records are private to administrators and the owning salesperson.');
        const id=decodeURIComponent(clientMatch[1]), data=await body(req);
        const saved=await mutateStore(store=>{
          const row=clientRows(store).find(c=>c.id===id && visibleClient(c));
          if (!row) fail(404,'Client not found.');
          if (!Number.isInteger(data.revision) || data.revision!==row.revision) fail(409,'This client changed. Reload before saving.');
          const values=clientInput(data);
          const record={id:row.id,key:row.key,ownerId:row.ownerId,introducedById:row.introducedById || '',name:row.name,trn:row.trn,contact:row.contact,address:row.address,
            ...values,revision:row.revision+1};
          const index=store.clients.findIndex(c=>c.id===id);
          if (index<0) store.clients.push(record); else store.clients[index]=record;
          const ids=new Set(row.orders.map(o=>o.id));
          for (const order of store.orders) if (ids.has(order.id)) {
            order.companyTrn=record.trn; order.companyContact=record.contact; order.customerAddress=record.address;
            order.revision=(order.revision??1)+1; order.updatedAt=new Date().toISOString();
          }
          return clientView(clientRows(store).find(c=>c.id===id),store);
        });
        return json(res,200,{client:saved});
      }

      if (route === '/orders' && method === 'GET') {
        const store = await readStore();
        const orders=store.orders.filter(o=>(user.role==='admin'||o.status!=='Deleted')&&(user.role!=='sales'||owns(o))).map(o=>view(o,store));
        return json(res, 200, { orders });
      }

      if (['/orders','/orders/batch'].includes(route) && method === 'POST') {
        if (user.role==='moderator') fail(403,'Moderators review orders but cannot submit them.');
        const data=await body(req);
        const batch=route==='/orders/batch';
        const incoming=batch?data.orders:[data.order];
        if (!Array.isArray(incoming) || incoming.length<1 || incoming.length>200 ||
            incoming.some(order=>!order || typeof order!=='object' || Array.isArray(order) || !cleanId(order.id))) {
          fail(400,batch?'Submit 1 to 200 valid orders.':'A valid order is required.');
        }
        if (user.role==='sales' && incoming.some(order=>order.status&&!['Needs review','Generated'].includes(order.status))) {
          fail(403,'Sales orders must go through moderator review.');
        }
        const ids=new Set(incoming.map(o=>o.id));
        if (ids.size!==incoming.length) fail(409,'Each job card in the submission must have a distinct ID.');
        const orders=await mutateStore(store=>{
          if (store.orders.some(order=>ids.has(order.id))) fail(409,'This order already exists.');
          const existing=[...store.orders];
          const poKey=order=>{
            const po=order.jobOrderDetails?.lpoNumber;
            if (typeof po!=='string' || !/^[A-Za-z0-9._#/-]{3,80}$/.test(po.trim()) || !/\d/.test(po) || !cleanId(order.sourcePoId) || !order.clientId || !order.ownerId) return '';
            return [order.ownerId,order.clientId,po.trim().toUpperCase(),order.sourcePoId].join(' ');
          };
          const bookedPoKeys=new Set(batch?existing.map(poKey).filter(Boolean):[]);
          const stagedLineNumbers=new Set();
          const saved=incoming.map(value=>{
            const order=projectWrite({incoming:value,user,now:new Date().toISOString()});
            const ready=hasRequiredProductionFields(order) && !hasOrderDimensionConflict(order);
            if (!ready && (!order.generatedFromPo || order.sourceVerified)) fail(422,'Enter a production quantity and valid box length, width and height first.');
            if (ready) assignJobNumber(store,order);
            else order.jobOrderDetails={...order.jobOrderDetails,jobNo:''};
            guardClient(store,order,null,user);
            validateFiles(order,store);
            const key=batch?poKey(order):'';
            if (key && bookedPoKeys.has(key)) fail(409,'This purchase order batch already exists.');
            if (key && Number.isInteger(order.sourceLineNumber)) {
              const lineKey=key+' '+order.sourceLineNumber;
              if (stagedLineNumbers.has(lineKey)) fail(409,'A purchase order line appears twice in the submission.');
              stagedLineNumbers.add(lineKey);
            }
            return order;
          });
          store.orders.unshift(...saved);
          return saved.map(order=>view(order,store));
        });
        return json(res,201,batch ? {orders} : {order:orders[0]});
      }

      const holdMatch=route.match(/^\/orders\/([^/]+)\/hold$/);
      if (holdMatch && method==='POST') {
        if (user.role!=='admin') fail(403,'Only an administrator can hold or resume orders.');
        const id=decodeURIComponent(holdMatch[1]), data=await body(req);
        if (typeof data.hold!=='boolean') fail(400,'Choose hold or resume.');
        const saved=await mutateStore(store=>{
          const order=store.orders.find(o=>o.id===id);
          if (!order) fail(404,'Order not found.');
          version(order,data.revision);
          if (order.status==='Deleted') fail(409,'Restore this order before changing it.');
          const before=workflowSnapshot(order);
          if (data.hold) {
            if (order.status==='Completed') fail(409,'Completed orders cannot be put on hold.');
            if (order.status==='On hold') fail(409,'Order is already on hold.');
            order.heldStatus=order.status; order.status='On hold';
          } else {
            if (order.status!=='On hold') fail(409,'Order is not on hold.');
            const prior=statuses.has(order.heldStatus) && !['On hold','Deleted'].includes(order.heldStatus) ? order.heldStatus : 'Needs review';
            if (['Approved','In production','Completed'].includes(prior)) verifyApproval(order);
            order.status=prior; delete order.heldStatus;
          }
          order.revision=(order.revision??1)+1; order.updatedAt=new Date().toISOString();
          rememberWorkflow(order,before,data.hold?'hold':'resume',user);
          return view(order,store);
        });
        return json(res,200,{order:saved});
      }

      const restoreMatch=route.match(/^\/orders\/([^/]+)\/restore$/);
      if (restoreMatch && method==='POST') {
        if (user.role!=='admin') fail(403,'Only an administrator can restore orders.');
        const id=decodeURIComponent(restoreMatch[1]), data=await body(req);
        const saved=await mutateStore(store=>{
          const order=store.orders.find(o=>o.id===id);
          if (!order) fail(404,'Order not found.');
          version(order,data.revision);
          if (order.status!=='Deleted') fail(409,'Order is not deleted.');
          const before=workflowSnapshot(order);
          const prior=statuses.has(order.deletedStatus) && order.deletedStatus!=='Deleted' ? order.deletedStatus : 'Needs review';
          if (['Approved','In production','Completed'].includes(prior)) verifyApproval(order);
          order.status=prior; delete order.deletedStatus; delete order.deletedAt;
          order.revision=(order.revision??1)+1; order.updatedAt=new Date().toISOString();
          rememberWorkflow(order,before,'restore',user);
          return view(order,store);
        });
        return json(res,200,{order:saved});
      }

      const undoMatch=route.match(/^\/orders\/([^/]+)\/undo$/);
      if (undoMatch && method==='POST') {
        if (!['admin','moderator'].includes(user.role)) fail(403,'Only an administrator or the original reviewer can undo a workflow action.');
        const id=decodeURIComponent(undoMatch[1]), data=await body(req);
        const saved=await mutateStore(store=>{
          const index=store.orders.findIndex(o=>o.id===id);
          if (index<0) fail(404,'Order not found.');
          const current=store.orders[index];
          version(current,data.revision);
          if (!workflowUndoInfo(current,user)) fail(403,'This account cannot undo that action.');
          const result=undoWorkflow(current,user);
          store.orders[index]=result.order;
          return view(result.order,store);
        });
        return json(res,200,{order:saved});
      }

      const decisionMatch=route.match(/^\/orders\/([^/]+)\/decision$/);
      if (decisionMatch && method==='POST') {
        if (!['admin','moderator'].includes(user.role)) fail(403,'Only a moderator or administrator can review orders.');
        const id=decodeURIComponent(decisionMatch[1]);
        const data=await body(req);
        const reason=typeof data.reason==='string'?data.reason.trim().slice(0,500):'';
        if (!['approve','return'].includes(data.decision)) fail(400,'Choose approve or return.');
        if (data.decision==='return'&&!reason) fail(400,'Enter a reason before returning an order.');
        const saved=await mutateStore(store=>{
          const order=store.orders.find(o=>o.id===id);
          if (!order) fail(404,'Order not found.');
          version(order,data.revision);
          if (!['Needs review','Generated'].includes(order.status)) fail(409,'Only orders awaiting review can be approved or returned.');
          const before=workflowSnapshot(order);
          const approve=data.decision==='approve';
          if (approve) verifyApproval(order);
          order.status=approve?'Approved':'Returned';
          order.risk=approve?'low':'medium';
          order.revision=(order.revision??1)+1;
          order.updatedAt=new Date().toISOString();
          order.decision={action:data.decision,reason,actorId:user.id,role:user.role,at:order.updatedAt};
          rememberWorkflow(order,before,data.decision,user);
          return view(order,store);
        });
        return json(res,200,{order:saved});
      }

      const privateMatch=route.match(/^\/orders\/([^/]+)\/private$/);
      if (privateMatch && method==='PUT') {
        if (!['admin','moderator'].includes(user.role)) fail(403,'Private order details are limited to administrators and moderators.');
        const id=decodeURIComponent(privateMatch[1]), data=await body(req);
        const fields=['paymentStatus','paymentAmount','paymentReference','paymentNotes'];
        if (Object.keys(data).some(key=>!['revision','ownerId',...fields].includes(key))) fail(400,'Only private payment and owner fields can be changed here.');
        for (const key of fields) if (data[key]!==undefined && (typeof data[key]!=='string' || data[key].length>(key==='paymentNotes'?500:150))) fail(400,'Enter valid private payment details.');
        const saved=await mutateStore(store=>{
          const index=store.orders.findIndex(order=>order.id===id);
          if (index<0) fail(404,'Order not found.');
          const previous=store.orders[index];
          version(previous,data.revision);
          if (previous.status==='Deleted') fail(409,'Restore this order before changing it.');
          if (data.ownerId!==undefined && data.ownerId!==(previous.ownerId || '') &&
            !store.users.some(person=>person.id===data.ownerId && person.active && normalizeRole(person.role)==='sales')) fail(400,'Choose an active salesperson.');
          const updated={...previous,revision:(previous.revision??1)+1,updatedAt:new Date().toISOString()};
          for (const key of fields) if (data[key]!==undefined) updated[key]=data[key].replace(/[\u0000-\u001f\u007f]/g,' ').trim();
          if (data.ownerId!==undefined) updated.ownerId=data.ownerId;
          delete updated.workflowUndo;
          guardClient(store,updated,previous,user);
          store.orders[index]=updated;
          return view(updated,store);
        });
        return json(res,200,{order:saved});
      }

      const orderMatch = route.match(/^\/orders\/([^/]+)$/);
      if (orderMatch && method === 'PUT') {
        if (user.role === 'moderator') fail(403,'Moderators can only approve or return orders.');
        const id = decodeURIComponent(orderMatch[1]);
        const data = await body(req);
        if (!data.order || data.order.id !== id) fail(400,'Order ID mismatch.');
        const saved = await mutateStore(store => {
          const index = store.orders.findIndex(order => order.id === id);
          const existing=store.orders[index];
          if (!existing || user.role==='sales'&&!owns(existing)) fail(404,'Order not found.');
          if (existing.status==='Deleted') fail(409,'Restore this order before changing it.');
          const sales = user.role==='sales';
          const requested=data.order.status;
          if (existing.status==='Completed' && requested && requested!=='Completed') fail(409,'Completed orders cannot be reopened.');
          if (sales) {
            if (!['Needs review','Returned','Generated'].includes(existing.status)) fail(403,'Only orders awaiting review or returned for correction can be edited.');
            if (requested && ![existing.status,'Needs review'].includes(requested)) fail(403,'Only moderators and the administrator can decide or advance an order.');
          }
          version(existing,data.order.revision);
          const order=projectWrite({incoming:data.order,existing,user,now:new Date().toISOString()});
          delete order.workflowUndo;
          const ready=hasRequiredProductionFields(order) && !hasOrderDimensionConflict(order);
          if (order.sourceVerified && !ready) fail(422,'Enter a production quantity and valid box length, width and height first.');
          if (existing.jobOrderDetails?.jobNo || ready && ['Needs review','Returned','Generated'].includes(existing.status)) assignJobNumber(store,order,existing);
          else order.jobOrderDetails={...order.jobOrderDetails,jobNo:''};
          if (existing.status==='On hold') {
            const operational=o=>{const v=representOrder(o,'moderator','');return JSON.stringify([v.customer,v.supplier,v.jobOrderDetails,v.lineItems]);};
            if (requested && requested!=='On hold' || operational(order)!==operational(existing)) fail(409,'Resume the order before changing its job details.');
          }
          if (sales && existing.status==='Returned') {order.status='Needs review';delete order.decision;}
          if (!sales && requested && requested!==existing.status) {
            if (!statuses.has(requested) || ['Generated','Returned','On hold','Deleted'].includes(requested)) fail(400,'Use a valid production status or the review action.');
            if (requested==='Approved') verifyApproval(order);
            if (requested==='In production' && existing.status!=='Approved' || requested==='Completed' && existing.status!=='In production') fail(409,'Approve orders before production, then complete them after production.');
            order.status=requested;
            if (requested==='Needs review') { order.sourceVerified=false;delete order.decision; }
          }
          // Finance-only changes after approval are allowed. A changed job must be reviewed again.
          if (!sales && ['Approved','In production','Completed'].includes(existing.status) && ['Approved','In production','Completed'].includes(order.status)) {
            const comparable=o=>{const v=representOrder(o,'moderator','');return JSON.stringify([v.customer,v.supplier,v.jobOrderDetails,v.lineItems]);};
            if (comparable(order)!==comparable(existing) && requested !== 'Needs review') fail(409,'Move the order back to Needs review before changing approved job details.');
          }
          guardClient(store,order,existing,user);
          validateFiles(order,store,existing);
          if (user.role==='admin' && order.status!==existing.status && ['In production','Completed'].includes(order.status)) {
            rememberWorkflow(order,workflowSnapshot(existing),order.status==='In production'?'production':'completed',user);
          }
          store.orders[index] = order;
          return view(order,store);
        });
        return json(res, 200, { order:saved });
      }

      if (orderMatch && method === 'DELETE') {
        if (user.role !== 'admin') fail(403,'Only an administrator can delete orders.');
        const id = decodeURIComponent(orderMatch[1]);
        const removedFiles=await mutateStore(store => {
          const index = store.orders.findIndex(order => order.id === id);
          if (index < 0) fail(404,'Order not found.');
          version(store.orders[index],Number(url.searchParams.get('revision')||NaN));
          const order=store.orders[index];
          if (order.status==='Completed') fail(409,'Completed orders cannot be deleted.');
          return purgeOrder(store,id);
        });
        // Shared source files remain available to other cards from the same PO.
        await Promise.all(removedFiles.filter(file=>/^[0-9a-f]{40}$/.test(file.diskName)).map(async file=>{
          try { await unlink(path.join(filesDir,file.diskName)); }
          catch (error) { if (error.code!=='ENOENT') console.error('Could not remove unreferenced source file',error); }
        }));
        return json(res, 200, { ok: true });
      }

      return json(res, 404, { error: 'Not found.' });
    } catch (error) {
      const code=error.status || (error instanceof URIError ? 400 : 500);
      if (code===500) console.error('Boxline request failed:',error.code||error.name);
      return json(res,code,{error:code>=500?'The Boxline server could not complete the request.':error.message});
    }
  }

  handle.currentUser = currentUser;
  return handle;
}
