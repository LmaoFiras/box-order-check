import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
  const isJson = String(res.headers['Content-Type'] || '').includes('application/json');
  return { status: res.status, headers: res.headers, body: res.output ? (isJson ? JSON.parse(String(res.output)) : Buffer.from(res.output)) : {} };
}

test('isolates clients and finance, persists originals privately and shares only progress counts', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'boxline-team-'));
  const oldToken = process.env.BOXLINE_SETUP_TOKEN;
  const oldCookie = process.env.BOXLINE_COOKIE_SECURE;
  process.env.BOXLINE_SETUP_TOKEN = 'test-setup-token-123';
  process.env.BOXLINE_COOKIE_SECURE = '1';
  t.after(async () => {
    if (oldToken === undefined) delete process.env.BOXLINE_SETUP_TOKEN;
    else process.env.BOXLINE_SETUP_TOKEN = oldToken;
    if (oldCookie === undefined) delete process.env.BOXLINE_COOKIE_SECURE;
    else process.env.BOXLINE_COOKIE_SECURE = oldCookie;
    await rm(dataDir,{recursive:true,force:true});
  });
  const handler=createTeamHandler({dataDir});
  const req=(method,route,body,cookie)=>request(handler,method,route,{body,cookie});
  const password='a-very-long-test-password';
  const login=async email=>{
    const session=await req('POST','/login',{email,password});
    assert.equal(session.status,200);
    assert.match(session.headers['Set-Cookie'],/HttpOnly; SameSite=Strict.*Secure/);
    return session.headers['Set-Cookie'].split(';')[0];
  };
  assert.equal((await req('GET','/health')).body.initialized,false);
  assert.equal((await req('POST','/bootstrap',{setupToken:'wrong',name:'Admin',email:'friend@example.test',password})).status,403);
  const bootstrap={setupToken:'test-setup-token-123',name:'Admin',email:'friend@example.test',password};
  const initialized=await req('POST','/bootstrap',bootstrap);
  assert.equal(initialized.status,201);
  assert.equal(initialized.body.user.role,'admin');
  assert.equal('passwordHash' in initialized.body.user,false);
  assert.equal((await req('POST','/bootstrap',bootstrap)).status,409);
  assert.equal((await req('GET','/orders')).status,401);
  const admin=await login(bootstrap.email);
  const makeUser=async (name,role,want)=>{
    const email=name+'@example.test';
    const r=await req('POST','/users',{name,email,role,password},admin);
    assert.equal(r.status,201);
    assert.equal(r.body.user.role,want);
    return {id:r.body.user.id,cookie:await login(email)};
  };
  const a=await makeUser('seller-a','operator','sales');
  const b=await makeUser('seller-b','sales','sales');
  const m=await makeUser('moderator-one','manager','moderator');
  const n=await makeUser('moderator-two','moderator','moderator');
  assert.equal((await req('POST','/users',{name:'Bad',email:'bad@example.test',role:'constructor',password},admin)).status,400);
  assert.equal((await req('GET','/users',undefined,m.cookie)).status,403);
  assert.equal((await req('GET','/events',undefined,a.cookie)).status,404);
  assert.equal((await req('GET','/me',undefined,a.cookie)).body.user.role,'sales');
  assert.equal((await req('POST','/orders',[],a.cookie)).status,400);

  const inputFile={id:'JOB-100::po',name:'private-AED-2555.pdf',type:'application/pdf',dataBase64:Buffer.from('%PDF-invoice-100').toString('base64')};
  const upload=await req('POST','/files',inputFile,a.cookie);
  assert.equal(upload.status,201);
  assert.equal((await req('POST','/files',inputFile,b.cookie)).status,409);
  assert.equal((await req('GET','/files/JOB-100::po',undefined,a.cookie)).status,403);
  assert.equal((await req('HEAD','/files/JOB-100::po',undefined,m.cookie)).status,403);
  assert.equal((await req('GET','/files/JOB-100::po',undefined,b.cookie)).status,403);
  const source=await req('GET','/files/JOB-100::po',undefined,admin);
  assert.equal(source.status,200);
  assert.equal(source.body.toString(),'%PDF-invoice-100');
  assert.match(source.headers['Content-Disposition'],/^attachment/);
  assert.equal((await req('POST','/files',{...inputFile,id:'wrong-data',dataBase64:'AA=A'},a.cookie)).status,400);

  const mkOrder=(id,customer,extra={})=>({
    id, customer, product:'Carton', status:'Needs review', supplier:'Box Company', companyTrn:'PRIVATE-TAX',
    paymentDays:'PRIVATE-30', totalValue:'2333', due:'2026-12-25',
    jobOrderDetails:{customerName:customer,jobNo:'JOB-TEST',lpoNumber:'1234567890',deliveryDate:'2026-12-25',location:'PRIVATE-ADDRESS'},
    lineItems:[{lineId:'one',outsideConfirmed:true,po:{itemCode:'BX-001',description:'Carton | 1,700.00',dimensionType:'internal',size:'200 x 100 x 80 mm',quantity:'20',rate:'333.11',amount:'6662.20',sourceEvidence:'PRIVATE-RAW'},job:{itemCode:'BX-001',description:'Carton',boxLength:'210',boxWidth:'110',boxHeight:'90',quantity:'20',currentPrice:'PRIVATE-CURRENT'},additionalDescription:'PRIVATE-DESC'}],
    issues:['PO reader says check board.','Payment evidence shows PRIVATE-SOURCE'],
    generatedFromPo:true,sourceVerified:true,...extra
  });
  assert.equal((await req('POST','/orders',{order:mkOrder('JOB-099','Client Alpha LLC',{status:'Approved'})},a.cookie)).status,403);
  assert.equal((await req('POST','/orders',{order:mkOrder('JOB-MOD','Client no')},m.cookie)).status,403);
  const created=await req('POST','/orders',{order:mkOrder('JOB-100','Client Alpha LLC',{
    ownerId:b.id,attachments:{po:{id:inputFile.id,name:'fake.pdf'}},paymentStatus:'forged',paymentAmount:'forged'
  })},a.cookie);
  assert.equal(created.status,201,JSON.stringify(created.body));
  const order=created.body.order;
  assert.equal(order.ownerId,a.id);
  assert.equal(order.status,'Needs review');
  assert.equal(order.revision,1);
  assert.equal(order.lineItems[0].po.description,'Carton');
  assert.equal(order.lineItems[0].po.dimensionType,'internal');
  assert.equal(order.lineItems[0].outsideConfirmed,true);
  assert.equal(order.jobOrderDetails.deliveryDate,'2026-12-25');
  assert.equal(order.jobOrderDetails.lpoNumber,'1234567890');
  assert.doesNotMatch(JSON.stringify(order),/PRIVATE|6662|1,700|2333|private-AED|paymentStatus|paymentAmount|attachments/);
  assert.equal((await req('POST','/orders',{order:mkOrder('JOB-BORROW','Client Beta LLC',{attachments:{po:{id:inputFile.id}}})},b.cookie)).status,400);
  assert.equal((await req('POST','/orders',{order:mkOrder('JOB-DUP','client alpha llc')},b.cookie)).status,409);
  const other=await req('POST','/orders',{order:mkOrder('JOB-200','Client Beta LLC')},b.cookie);
  assert.equal(other.status,201);
  const clientList=(await req('GET','/clients',undefined,admin)).body.clients;
  assert.equal(clientList.find(c=>c.name==='Client Alpha LLC').introducedByName,'seller-a');
  assert.equal((await req('GET','/staff-performance',undefined,a.cookie)).status,403);
  const performance=(await req('GET','/staff-performance',undefined,admin)).body.staff;
  assert.equal(performance.find(person=>person.id===a.id).clients,1);
  assert.equal(performance.find(person=>person.id===a.id).orders,1);
  assert.equal((await req('GET','/orders',undefined,a.cookie)).body.orders.length,1);
  assert.equal((await req('GET','/orders',undefined,b.cookie)).body.orders[0].id,'JOB-200');
  assert.equal((await req('PUT','/orders/JOB-100',{order:{...order}},b.cookie)).status,404);
  assert.equal((await req('POST','/orders/JOB-100/decision',{decision:'approve',revision:1},a.cookie)).status,403);
  assert.equal((await req('PUT','/orders/JOB-100',{order:{...order,status:'Approved'}},a.cookie)).status,403);
  const allForModerator=(await req('GET','/orders',undefined,m.cookie)).body.orders;
  assert.equal(allForModerator.length,2);
  assert.doesNotMatch(JSON.stringify(allForModerator),/PRIVATE|6662|1,700|2333|private-AED|paymentStatus|paymentAmount|attachments/);
  const progress=(await req('GET','/progress',undefined,a.cookie)).body;
  assert.deepEqual(Object.keys(progress).sort(),['overdue','statuses']);
  assert.equal(progress.statuses.needsReview,2);
  assert.doesNotMatch(JSON.stringify(progress),/Alpha|Beta|JOB/);

  assert.equal((await req('POST','/orders/JOB-100/decision',{decision:'return',revision:1},m.cookie)).status,400);
  const returned=await req('POST','/orders/JOB-100/decision',{decision:'return',revision:1,reason:'Check outside dimensions'},m.cookie);
  assert.equal(returned.body.order.status,'Returned');
  assert.equal(returned.body.order.decision.reason,'Check outside dimensions');
  assert.equal((await req('POST','/orders/JOB-100/decision',{decision:'approve',revision:1},n.cookie)).status,409);
  const resubmitted=await req('PUT','/orders/JOB-100',{order:{...returned.body.order,paymentReference:'ROGUE'}},a.cookie);
  assert.equal(resubmitted.body.order.status,'Needs review');
  assert.equal(resubmitted.body.order.revision,3);
  assert.equal((await req('PUT','/orders/JOB-100',{order:{id:'JOB-100'}},a.cookie)).status,428);
  let adminView=(await req('GET','/orders',undefined,admin)).body.orders.find(o=>o.id==='JOB-100');
  assert.equal(adminView.lineItems[0].po.rate,'333.11');
  assert.equal(adminView.paymentReference,undefined);
  assert.equal(adminView.attachments.po.name,inputFile.name);
  assert.equal(adminView.jobOrderDetails.location,'PRIVATE-ADDRESS');
  assert.equal(adminView.paymentStatus,undefined);

  const race=await Promise.all([m.cookie,n.cookie].map(cookie=>req('POST','/orders/JOB-100/decision',{decision:'approve',revision:3},cookie)));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409],JSON.stringify(race));
  assert.equal((await req('PUT','/orders/JOB-100',{order:{...resubmitted.body.order,revision:4}},a.cookie)).status,403);
  adminView=(await req('GET','/orders',undefined,admin)).body.orders.find(o=>o.id==='JOB-100');
  const paid=await req('PUT','/orders/JOB-100',{order:{...adminView,paymentStatus:'Paid',paymentReference:'secret-wire-ref',paymentAmount:'6662.20'}},admin);
  assert.equal(paid.status,200,JSON.stringify(paid.body));
  assert.equal(paid.body.order.paymentStatus,'Paid');
  assert.doesNotMatch(JSON.stringify((await req('GET','/orders',undefined,a.cookie)).body),/secret-wire-ref|6662/);
  const changed=await req('PUT','/orders/JOB-100',{order:{...paid.body.order,customer:'Some Other Client'}},admin);
  assert.equal(changed.status,409);
  const transfer=await req('PUT','/orders/JOB-100',{order:{...paid.body.order,ownerId:b.id}},admin);
  assert.equal(transfer.status,200,JSON.stringify(transfer.body));
  assert.equal((await req('GET','/orders',undefined,a.cookie)).body.orders.length,0);
  assert.equal((await req('GET','/orders',undefined,b.cookie)).body.orders.length,2);
  assert.equal((await req('DELETE','/orders/JOB-200?revision=99',undefined,admin)).status,409);
  assert.equal((await req('GET','/events',undefined,admin)).status,404);

  assert.equal((await req('PATCH','/users/'+a.id,{role:'moderator'},admin)).status,400);
  assert.equal((await req('PATCH','/users/'+a.id,{active:false,role:'moderator',currentPassword:'wrong-password-long'},admin)).status,403);
  assert.equal((await req('PATCH','/users/'+a.id,{active:false},admin)).status,200);
  assert.equal((await req('GET','/orders',undefined,a.cookie)).status,401);
  assert.equal((await req('PATCH','/users/'+a.id,{active:true},admin)).status,200);
  const bOtherBrowser=await login('seller-b@example.test');
  const newPassword='safe-replacement-password-2026';
  assert.equal((await req('POST','/password',{currentPassword:'bad-current-password',newPassword},b.cookie)).status,403);
  assert.equal((await req('POST','/password',{currentPassword:password,newPassword:password},b.cookie)).status,400);
  const pwdChange=await req('POST','/password',{currentPassword:password,newPassword},b.cookie);
  assert.equal(pwdChange.status,200);
  assert.match(pwdChange.headers['Set-Cookie'],/Max-Age=0; Secure/);
  assert.equal((await req('GET','/orders',undefined,b.cookie)).status,401);
  assert.equal((await req('GET','/orders',undefined,bOtherBrowser)).status,401);
  assert.equal((await req('POST','/login',{email:'seller-b@example.test',password})).status,401);
  assert.equal((await req('POST','/login',{email:'seller-b@example.test',password:newPassword})).status,200);
  const bSession=await req('POST','/login',{email:'seller-b@example.test',password:newPassword});
  const bCookie=bSession.headers['Set-Cookie'].split(';')[0];
  assert.equal((await req('PATCH','/users/'+b.id,{role:'moderator',currentPassword:password},admin)).status,200);
  assert.equal((await req('GET','/me',undefined,bCookie)).status,401);
  const promoted=await req('POST','/login',{email:'seller-b@example.test',password:newPassword});
  assert.equal(promoted.body.user.role,'moderator');
  assert.equal((await req('PATCH','/users/'+b.id,{role:'sales',currentPassword:password},admin)).status,200);
  const disk=JSON.parse(await readFile(path.join(dataDir,'team.json'),'utf8'));
  assert.equal(disk.users.length,5);
  assert.equal(disk.orders.find(o=>o.id==='JOB-100').paymentReference,'secret-wire-ref');
  const restarted=createTeamHandler({dataDir});
  const newSession=await request(restarted,'POST','/login',{body:{email:bootstrap.email,password}});
  const newCookie=newSession.headers['Set-Cookie'].split(';')[0];
  const restored=await request(restarted,'GET','/orders',{cookie:newCookie});
  assert.equal(restored.body.orders.length,2);
  const batchOrder=(id,lineNum,more={})=>mkOrder(id,'Batch Client LLC',{ ownerId:b.id, sourcePoId:'SRC-PO-777',sourceLineNumber:lineNum,
    jobOrderDetails:{ customerName:'Batch Client LLC', lpoNumber:'PO-777', deliveryDate:'2026-12-25' },...more });
  const rolledBack=await req('POST','/orders/batch',{orders:[
    batchOrder('BATCH-1',1),batchOrder('BATCH-2',2,{attachments:{po:{id:'missing-original'}}})
  ]},admin);
  assert.equal(rolledBack.status,400);
  const afterRollback=JSON.parse(await readFile(path.join(dataDir,'team.json'),'utf8'));
  assert.equal(afterRollback.orders.length,2);
  assert.equal(afterRollback.clients.some(c=>c.key==='batch client llc'),false);
  assert.equal('events' in afterRollback,false);
  const submitted=await req('POST','/orders/batch',{orders:[batchOrder('BATCH-1',1),batchOrder('BATCH-2',2)]},admin);
  assert.equal(submitted.status,201,JSON.stringify(submitted.body));
  assert.deepEqual(submitted.body.orders.map(o=>o.id),['BATCH-1','BATCH-2']);
  const duplicate=await req('POST','/orders/batch',{orders:[batchOrder('BATCH-3',3)]},admin);
  assert.equal(duplicate.status,409);
  const scopeB=await req('POST','/login',{email:'seller-b@example.test',password:newPassword});
  const scopeCookie=scopeB.headers['Set-Cookie'].split(';')[0];
  const saleBatch=await req('POST','/orders/batch',{orders:[
    mkOrder('SALES-BATCH-1','New client'),mkOrder('SALES-BATCH-2','Client Beta LLC',{status:'Approved'})
  ]},scopeCookie);
  assert.equal(saleBatch.status,403);
  assert.equal((await req('GET','/orders',undefined,scopeCookie)).body.orders.length,4);
  const batchRevision=submitted.body.orders[0].revision;
  assert.equal((await req('DELETE','/orders/BATCH-1?revision='+batchRevision,undefined,scopeCookie)).status,403);
  assert.equal((await req('DELETE','/orders/BATCH-1?revision='+batchRevision,undefined,admin)).status,200);
  const afterPurge=(await req('GET','/orders',undefined,admin)).body.orders;
  assert.equal(afterPurge.some(order=>order.id==='BATCH-1'),false);
  assert.equal(afterPurge.some(order=>order.id==='BATCH-2'),true);
  assert.equal((await req('POST','/orders/BATCH-1/restore',{revision:batchRevision},admin)).status,404);
  const alpha=afterPurge.find(order=>order.id==='JOB-100');
  const owners=await req('GET','/order-owners',undefined,m.cookie);
  assert.equal(owners.status,200);
  assert.ok(owners.body.owners.every(person=>Object.keys(person).sort().join(',')==='id,name,role'));
  assert.equal((await req('GET','/order-owners',undefined,scopeCookie)).status,403);
  const moderatorOrder=(await req('GET','/orders',undefined,m.cookie)).body.orders.find(o=>o.id==='JOB-100');
  assert.equal(moderatorOrder.paymentReference,'secret-wire-ref');
  assert.equal(moderatorOrder.lineItems[0].po.rate,undefined);
  assert.equal((await req('PUT','/orders/JOB-100/private',{revision:alpha.revision,paymentNotes:'Checked'},scopeCookie)).status,403);
  assert.equal((await req('PUT','/orders/JOB-100/private',{revision:alpha.revision,status:'Completed'},m.cookie)).status,400);
  const privateSave=await req('PUT','/orders/JOB-100/private',{revision:alpha.revision,paymentNotes:'Checked'},m.cookie);
  assert.equal(privateSave.status,200,JSON.stringify(privateSave.body));
  assert.equal(privateSave.body.order.paymentNotes,'Checked');
  assert.equal((await req('PUT','/orders/JOB-100/private',{revision:alpha.revision,paymentNotes:'Stale'},m.cookie)).status,409);
  assert.doesNotMatch(JSON.stringify((await req('GET','/orders',undefined,scopeCookie)).body),/secret-wire-ref|Checked/);
  assert.equal((await req('DELETE','/orders/JOB-100?revision='+privateSave.body.order.revision,undefined,admin)).status,200);
  assert.equal((await req('GET','/files/JOB-100::po',undefined,admin)).status,404);

});

test('incomplete PO imports remain unnumbered drafts until production fields are resolved', async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'boxline-required-'));
  const old=process.env.BOXLINE_SETUP_TOKEN;
  process.env.BOXLINE_SETUP_TOKEN='required-test-token';
  t.after(async()=>{if(old===undefined) delete process.env.BOXLINE_SETUP_TOKEN; else process.env.BOXLINE_SETUP_TOKEN=old;await rm(dir,{recursive:true,force:true});});
  const handler=createTeamHandler({dataDir:dir});
  const req=(method,route,body,cookie)=>request(handler,method,route,{body,cookie});
  const password='long-test-password-2026';
  assert.equal((await req('POST','/bootstrap',{setupToken:'required-test-token',name:'Admin',email:'admin@example.test',password})).status,201);
  const login=await req('POST','/login',{email:'admin@example.test',password});
  const cookie=login.headers['Set-Cookie'].split(';')[0];
  const draft={id:'PO-DRAFT',customer:'Example',generatedFromPo:true,sourceVerified:false,
    jobOrderDetails:{customerName:'Example',lpoNumber:'PO-1',jobNo:'FORGED'},
    lineItems:[{po:{description:'Carton',quantity:'100'},job:{quantity:'100',boxLength:'',boxWidth:'400',boxHeight:'180'}}]};
  assert.equal((await req('POST','/orders',{order:{...draft,id:'MANUAL',generatedFromPo:false}},cookie)).status,422);
  const saved=await req('POST','/orders',{order:draft},cookie);
  assert.equal(saved.status,201);
  assert.equal(saved.body.order.jobOrderDetails.jobNo,'');
  assert.equal((await req('POST','/orders/PO-DRAFT/decision',{decision:'approve',revision:1},cookie)).status,422);
  const order=saved.body.order;
  const line=order.lineItems[0];
  const conflict={...order,sourceVerified:true,lineItems:[{...line,job:{...line.job,boxLength:'300'}}]};
  assert.equal((await req('PUT','/orders/PO-DRAFT',{order:conflict},cookie)).status,422);
  const fixed={...order,sourceVerified:true,lineItems:[{...line,job:{...line.job,boxLength:'600'}}]};
  const completed=await req('PUT','/orders/PO-DRAFT',{order:fixed},cookie);
  assert.equal(completed.status,200,JSON.stringify(completed.body));
  assert.equal(completed.body.order.jobOrderDetails.jobNo,'JC-000001');
});

test('team progress uses Dubai day and validates common UAE due-date formats', async () => {
  const {aggregateProgress}=await import('../server/team-policy.mjs');
  const orders=['22-12-2026','22/12/26','22-Dec-2026','22 December 2026','2026-12-22','31/02/2026','2026-12-23']
    .map(due=>({status:'Needs review',due}));
  orders.push({status:'Completed',due:'2026-12-21'});
  const progress=aggregateProgress(orders,new Date('2026-12-22T20:01:00Z'));
  assert.equal(progress.overdue,5);
  assert.equal(progress.statuses.completed,1);
});

test('first-use tutorial acknowledgement is account-specific and survives server restart', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'boxline-welcome-'));
  const oldToken = process.env.BOXLINE_SETUP_TOKEN;
  process.env.BOXLINE_SETUP_TOKEN = 'tutorial-test-token';
  t.after(async () => {
    if (oldToken === undefined) delete process.env.BOXLINE_SETUP_TOKEN;
    else process.env.BOXLINE_SETUP_TOKEN = oldToken;
    await rm(dataDir, {recursive:true, force:true});
  });
  let handler = createTeamHandler({dataDir});
  const req = (method, route, body, cookie) => request(handler, method, route, {body, cookie});
  const password = 'unique-fake-tutorial-password';
  async function login(name) {
    const result = await req('POST', '/login', {email:name+'@example.test', password});
    assert.equal(result.status, 200);
    return {user:result.body.user, cookie:result.headers['Set-Cookie'].split(';')[0]};
  }
  const adminData = { name:'Admin', email:'admin@example.test', password, setupToken:'tutorial-test-token' };
  assert.equal((await req('POST', '/bootstrap', adminData)).body.user.tutorialVersion, 0);
  const admin = await login('admin');
  const create = name => req('POST', '/users', {name,email:name+'@example.test',password,role:'sales'}, admin.cookie);
  assert.equal((await create('seller')).status, 201);
  assert.equal((await create('other')).status, 201);
  const seller = await login('seller');
  const other = await login('other');
  assert.equal(seller.user.tutorialVersion, 0);
  assert.equal((await req('PUT','/me/tutorial')).status, 401);
  assert.equal((await req('PUT','/me/tutorial',{userId:other.user.id,tutorialVersion:999},seller.cookie)).status, 200);
  assert.equal((await req('PUT','/me/tutorial',undefined,seller.cookie)).status, 200);
  assert.equal((await req('GET','/me',undefined,seller.cookie)).body.user.tutorialVersion, 1);
  assert.equal((await req('GET','/me',undefined,other.cookie)).body.user.tutorialVersion, 0);
  assert.ok((await req('GET','/users',undefined,admin.cookie)).body.users.every(user=>!('tutorialVersion' in user)));
  assert.deepEqual((await req('GET','/orders',undefined,seller.cookie)).body.orders, []);
  handler = createTeamHandler({dataDir});
  assert.equal((await login('seller')).user.tutorialVersion, 1);
  assert.equal((await login('admin')).user.tutorialVersion, 0);
});
