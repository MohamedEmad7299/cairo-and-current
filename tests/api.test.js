import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createApi,TEST_ADMIN,TEST_VIEWER} from './helpers.js';
import {DEFAULT_COPY} from '../src/shared.js';
let mf,db,admin,viewer,record;
async function request(path,{token,method='GET',body,origin}={}){
 const res=await mf.dispatchFetch('http://localhost'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(origin?{Origin:origin}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const text=await res.text();let data;try{data=JSON.parse(text);}catch{data=text;}return {status:res.status,data,headers:res.headers};
}
before(async()=>{({mf,db}=await createApi());admin=(await request('/api/login',{method:'POST',body:{code:TEST_ADMIN}})).data.token;viewer=(await request('/api/login',{method:'POST',body:{code:TEST_VIEWER}})).data.token;});
after(async()=>{await mf?.dispose();});
test('unauthenticated users cannot read or create records',async()=>{assert.equal((await request('/api/records')).status,401);assert.equal((await request('/api/records',{method:'POST',body:{name:'A'}})).status,401);});
test('viewer cannot create, export, or edit copy but can read stats',async()=>{for(const [path,method] of [['/api/records','POST'],['/api/export','GET'],['/api/copy','PUT']])assert.equal((await request(path,{token:viewer,method,body:method==='GET'?undefined:{name:'A'}})).status,403);assert.equal((await request('/api/stats',{token:viewer})).status,200);});
test('admin creates a record without leaking PII in its token',async()=>{const res=await request('/api/records',{token:admin,method:'POST',body:{name:'Amir Test',mobile:'+201001234567'}});assert.equal(res.status,201);record=res.data;assert.match(record.token,/^[0-9a-f]{48}$/);});
test('viewer payload contains visit data without mobile or token',async()=>{const res=await request('/api/records',{token:viewer});assert.equal(res.status,200);assert.equal(res.data.items[0].name,'Amir Test');assert.equal(res.data.items[0].mobile,undefined);assert.equal(res.data.items[0].token,undefined);assert.equal(res.data.items[0].scan_count,0);assert.ok(!JSON.stringify(res.data).includes('201001234567'));});
test('scan is recorded once per event and repeat openings create new events',async()=>{const eventId=crypto.randomUUID();const before=Date.now();for(let i=0;i<2;i++){const res=await request('/api/scan',{method:'POST',body:{token:record.token,eventId}});assert.deepEqual(res.data,{ok:true});}await request('/api/scan',{method:'POST',body:{token:record.token,eventId:crypto.randomUUID()}});const rows=await db.prepare('SELECT * FROM scans').all();assert.equal(rows.results.length,2);assert.ok(Date.parse(rows.results[0].scanned_at)>=before);});
test('viewer cannot read history or mutate an existing record',async()=>{for(const [path,method] of [[`/api/records/${record.id}/scans`,'GET'],[`/api/records/${record.id}`,'PUT'],[`/api/records/${record.id}`,'DELETE']])assert.equal((await request(path,{token:viewer,method,body:method==='PUT'?{name:'hack',active:false}:undefined})).status,403);});
test('admin stats and scan history reflect recorded events',async()=>{assert.equal((await request('/api/stats',{token:admin})).data.scans,2);assert.equal((await request(`/api/records/${record.id}/scans`,{token:admin})).data.items.length,2);});
test('date filter requires a scan inside the requested interval',async()=>{await db.prepare('DELETE FROM scans').run();await db.prepare('INSERT INTO scans VALUES(?,?,?)').bind(crypto.randomUUID(),record.id,'2025-01-01T00:00:00.000Z').run();await db.prepare('INSERT INTO scans VALUES(?,?,?)').bind(crypto.randomUUID(),record.id,'2025-12-01T00:00:00.000Z').run();assert.equal((await request('/api/records?from=2025-06-01&to=2025-06-30',{token:admin})).data.items.length,0);});
test('admin can update and disable QR; disabled scans are rejected',async()=>{assert.equal((await request(`/api/records/${record.id}`,{token:admin,method:'PUT',body:{name:'Updated',mobile:'',active:false}})).status,200);assert.equal((await request('/api/scan',{method:'POST',body:{token:record.token,eventId:crypto.randomUUID()}})).status,404);});
test('description updates preserve saved copy and support the original editor', async () => {
 const save = body => request('/api/copy', {token: admin, method: 'PUT', body});
 const original = {khan: 'An original Cairo market description.', kayak: 'A kayaking experience on the Nile soon.'};
 const added = {museum: 'An edited museum description.'};
 assert.equal((await save(added)).status, 200);
 assert.equal((await save(original)).status, 200);
 assert.equal((await save({grill: 'Too short', museum: 'Should never be saved.'})).status, 400);
 assert.deepEqual((await request('/api/copy')).data, {...DEFAULT_COPY, ...original, ...added});
 assert.equal((await request('/api/book/kayak', {method:'POST'})).status, 404);
});
test('malformed input and unapproved CORS origin are rejected',async()=>{assert.equal((await request('/api/records',{token:admin,method:'POST',body:{name:'  '}})).status,400);assert.equal((await request('/api/scan',{method:'POST',body:{token:'invalid',eventId:'x'}})).status,400);assert.equal((await request('/api/records',{token:admin,origin:'https://evil.example'})).status,403);});
test('deletion removes record and all its scans',async()=>{assert.equal((await request(`/api/records/${record.id}`,{token:admin,method:'DELETE'})).status,200);assert.equal((await db.prepare('SELECT count(*) n FROM scans').first()).n,0);assert.equal((await request('/api/scan',{method:'POST',body:{token:record.token,eventId:crypto.randomUUID()}})).status,404);});
test('pagination does not lose records and search is treated as data',async()=>{
 for(let i=0;i<22;i++)await request('/api/records',{token:admin,method:'POST',body:{name:`Pagination ${String(i).padStart(2,'0')}`,mobile:''}});
 const first=(await request('/api/records?q=Pagination',{token:viewer})).data;
 const second=(await request('/api/records?q=Pagination&page=2',{token:viewer})).data;
 assert.equal(first.items.length,20);assert.equal(first.hasMore,true);assert.equal(second.items.length,2);assert.equal(second.hasMore,false);
 assert.equal((await request('/api/records?q='+encodeURIComponent("' OR 1=1 --"),{token:admin})).data.items.length,0);
});
test('export endpoint includes private records only for admin and returns a cursor',async()=>{const result=await request('/api/export',{token:admin});assert.equal(result.status,200);assert.equal(result.data.items.length,22);assert.equal(result.data.next,null);assert.ok('mobile' in result.data.items[0]);});
test('concurrent identical scan submissions remain idempotent',async()=>{const rec=(await request('/api/records',{token:admin})).data.items[0];const eventId=crypto.randomUUID();const results=await Promise.all(Array.from({length:5},()=>request('/api/scan',{method:'POST',body:{token:rec.token,eventId}})));assert.ok(results.every(r=>r.status===200));assert.equal((await db.prepare('SELECT count(*) n FROM scans WHERE id=?').bind(eventId).first()).n,1);});
test('logout invalidates session server-side',async()=>{assert.equal((await request('/api/logout',{token:viewer,method:'POST'})).status,200);assert.equal((await request('/api/records',{token:viewer})).status,401);});
test('expired session cannot be reused',async()=>{await db.prepare('UPDATE sessions SET expires_at=0').run();assert.equal((await request('/api/records',{token:admin})).status,401);});
test('repeated incorrect access codes are rate limited',async()=>{let result;for(let i=0;i<11;i++)result=await request('/api/login',{method:'POST',body:{code:'wrong-code'}});assert.equal(result.status,429);});
test('password change security: permissions, old password verification, and role updates',async()=>{
 await db.prepare('DELETE FROM rate_limits').run();
 const adminToken=(await request('/api/login',{method:'POST',body:{code:TEST_ADMIN}})).data.token;
 const viewerToken=(await request('/api/login',{method:'POST',body:{code:TEST_VIEWER}})).data.token;
 assert.equal((await request('/api/password',{method:'POST',body:{target:'viewer',currentCode:TEST_ADMIN,newCode:'newViewerPass123'}})).status,401);
 assert.equal((await request('/api/password',{token:viewerToken,method:'POST',body:{target:'viewer',currentCode:TEST_ADMIN,newCode:'newViewerPass123'}})).status,403);
 const badCurrent=await request('/api/password',{token:adminToken,method:'POST',body:{target:'viewer',currentCode:'wrongAdminPass',newCode:'newViewerPass123'}});
 assert.equal(badCurrent.status,401);
 const shortCode=await request('/api/password',{token:adminToken,method:'POST',body:{target:'viewer',currentCode:TEST_ADMIN,newCode:'short'}});
 assert.equal(shortCode.status,400);
 const updateViewer=await request('/api/password',{token:adminToken,method:'POST',body:{target:'viewer',currentCode:TEST_ADMIN,newCode:'newViewerPass123'}});
 assert.equal(updateViewer.status,200);
 assert.equal((await request('/api/login',{method:'POST',body:{code:TEST_VIEWER}})).status,401);
 const newViewerRes=await request('/api/login',{method:'POST',body:{code:'newViewerPass123'}});
 assert.equal(newViewerRes.status,200);
 assert.equal(newViewerRes.data.role,'viewer');
 const updateAdmin=await request('/api/password',{token:adminToken,method:'POST',body:{target:'admin',currentCode:TEST_ADMIN,newCode:'newAdminPass123'}});
 assert.equal(updateAdmin.status,200);
 assert.equal((await request('/api/login',{method:'POST',body:{code:TEST_ADMIN}})).status,401);
 const newAdminRes=await request('/api/login',{method:'POST',body:{code:'newAdminPass123'}});
 assert.equal(newAdminRes.status,200);
 assert.equal(newAdminRes.data.role,'admin');
});
test('guest pass generation, scoped login, and strict guest data isolation',async()=>{
 await db.prepare('DELETE FROM rate_limits').run();
 const currentAdminToken=(await request('/api/login',{method:'POST',body:{code:'newAdminPass123'}})).data.token;
 // 1. Create two separate guest records with admin
 const g1Res=await request('/api/records',{token:currentAdminToken,method:'POST',body:{name:'Laila Nile',mobile:'+201011112222'}});
 const g2Res=await request('/api/records',{token:currentAdminToken,method:'POST',body:{name:'Tarek Oasis',mobile:'+201033334444'}});
 assert.equal(g1Res.status,201);
 assert.equal(g2Res.status,201);
 const guest1=g1Res.data;
 const guest2=g2Res.data;
 assert.match(guest1.view_code,/^guest_[2-9a-km-z]{8}$/);
 assert.match(guest2.view_code,/^guest_[2-9a-km-z]{8}$/);
 assert.notEqual(guest1.view_code,guest2.view_code);
 assert.equal(guest1.view_code_hash,undefined);

 // Record a scan for guest 1
 await request('/api/scan',{method:'POST',body:{token:guest1.token,eventId:crypto.randomUUID()}});

 // 2. Guest 1 logs in with their pass
 const login1=await request('/api/login',{method:'POST',body:{code:guest1.view_code}});
 assert.equal(login1.status,200);
 assert.equal(login1.data.role,'viewer');
 assert.equal(login1.data.record_id,guest1.id);
 assert.equal(login1.data.guestName,'Laila Nile');
 const token1=login1.data.token;

 // 3. Guest 1 checks session
 const session1=await request('/api/session',{token:token1});
 assert.equal(session1.status,200);
 assert.equal(session1.data.role,'viewer');
 assert.equal(session1.data.record_id,guest1.id);
 assert.equal(session1.data.guestName,'Laila Nile');

 // 4. Guest 1 fetches records: MUST ONLY RETURN GUEST 1's record!
 const records1=await request('/api/records',{token:token1});
 assert.equal(records1.status,200);
 assert.equal(records1.data.items.length,1);
 assert.equal(records1.data.items[0].id,guest1.id);
 assert.equal(records1.data.items[0].name,'Laila Nile');
 assert.equal(records1.data.items[0].mobile,undefined); // No PII leakage
 assert.equal(records1.data.items[0].token,undefined);
 assert.equal(records1.data.items[0].scan_count,1);

 // 5. Guest 1 fetches stats: MUST ONLY REFLECT GUEST 1's stats!
 const stats1=await request('/api/stats',{token:token1});
 assert.equal(stats1.status,200);
 assert.equal(stats1.data.records,1);
 assert.equal(stats1.data.scans,1);
 assert.equal(stats1.data.visited,1);

 // 6. Guest 1 can view their own scan history
 const scans1=await request(`/api/records/${guest1.id}/scans`,{token:token1});
 assert.equal(scans1.status,200);
 assert.equal(scans1.data.items.length,1);

 // 7. Strict cross-tenant isolation: Guest 1 CANNOT view Guest 2's scan history!
 const scans2Blocked=await request(`/api/records/${guest2.id}/scans`,{token:token1});
 assert.equal(scans2Blocked.status,403);

 // 8. Guest 1 cannot perform administrator actions
 assert.equal((await request('/api/records',{token:token1,method:'POST',body:{name:'Hacker'}})).status,403);
 assert.equal((await request(`/api/records/${guest1.id}`,{token:token1,method:'PUT',body:{name:'Hacked',active:true}})).status,403);
 assert.equal((await request(`/api/records/${guest1.id}`,{token:token1,method:'DELETE'})).status,403);
 assert.equal((await request('/api/export',{token:token1})).status,403);
 assert.equal((await request('/api/copy',{token:token1,method:'PUT',body:{khan:'test',kayak:'test'}})).status,403);
 assert.equal((await request('/api/password',{token:token1,method:'POST',body:{target:'viewer',currentCode:guest1.view_code,newCode:'pass12345'}})).status,403);

 // 9. When admin deactivates guest 1, login is blocked and session is invalidated
 await request(`/api/records/${guest1.id}`,{token:currentAdminToken,method:'PUT',body:{name:guest1.name,mobile:guest1.mobile,active:false}});
 assert.equal((await request('/api/session',{token:token1})).status,401);
 const disabledLogin=await request('/api/login',{method:'POST',body:{code:guest1.view_code}});
 assert.equal(disabledLogin.status,403);
});
