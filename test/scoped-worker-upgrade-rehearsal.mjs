/** Opt-in isolated rehearsal: node test/scoped-worker-upgrade-rehearsal.mjs /path/to/old/eskiz
 * Tests a real older executable against a migrated synthetic database, never live data.
 */
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {createHttpTestServer} from './helpers/http-test-server.mjs';
import {readDemoEmail} from './helpers/demo-credentials.mjs';
import {WebSocket} from 'ws';
const old=process.argv[2]&&resolve(process.argv[2]);
const base=resolve(fileURLToPath(new URL('..',import.meta.url))); 
assert(old&&old!==base,'Supply a different local baseline source checkout.');
const root=mkdtempSync(join(tmpdir(),'eskiz-worker-independent-')); const demo=join(root,'new'), oldDemo=join(root,'old');
const server=await createHttpTestServer(); let control;let n=0;
try {
 for(const [cwd,dest] of [[base,demo],[old,oldDemo]]){
  const r=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd,encoding:'utf8',timeout:120000});assert.equal(r.status,0,r.stderr)
 }
 const env=JSON.parse(readFileSync(join(demo,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';
 const controlPath=join(demo,'data/control.db'); control=new DatabaseSync(controlPath);control.exec('PRAGMA busy_timeout=5000');
 const start=(dir,override={})=>server.start({cwd:dir,env:{...env,...override},args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']});
 const req=async(method,path,body,cookie,headers={})=>{
  const r=await fetch(server.base+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},redirect:'manual',...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(10000)}); let txt=await r.text(),data;try{data=JSON.parse(txt)}catch{data=txt}return {status:r.status,headers:r.headers,data}
 };
 const check=async(status,...args)=>{const r=await req(...args);assert.ok((Array.isArray(status)?status:[status]).includes(r.status),`${args[0]} ${args[1]} expected ${status}, got ${r.status}: ${typeof r.data==='string'?r.data.slice(0,100):JSON.stringify(r.data)?.slice(0,150)}`);n++;return r};
 const signin=async(email,password)=>{const r=await check(200,'POST','/api/auth/login',{email,password});return r.headers.getSetCookie().find(c=>c.startsWith('psc_session=')).split(';')[0]};
 const ownerEmail=readDemoEmail(demo),ownerPassword=readFileSync(join(demo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim();
 const pw='Independent-Worker-Pass-53';
 await start(demo);const owner=await signin(ownerEmail,ownerPassword);
 const worker=(await check(200,'POST','/api/members',{role:'worker',name:'Independent',email:'aud-worker@example.test',password:pw},owner)).data;
 const mgr=(await check(200,'POST','/api/members',{role:'manager',name:'Manager',email:'aud-manager@example.test',password:pw},owner)).data;
 const w=await signin(worker.email,pw),m=await signin(mgr.email,pw);
 assert.equal(control.prepare('SELECT status FROM members WHERE id=?').get(worker.id).status,'worker_active');
 // The owner can create a scoped account, but the normal staff/manager credentials do not
 // inherit the ability to administer it, and its own session cannot enter the broad UI.
 await check(403,'POST','/api/members',{role:'worker',name:'No manager',email:'aud-no@example.test',password:pw},m);
 await check(403,'GET','/api/contacts',undefined,w);
 await check(403,'GET','/api/members',undefined,w);
 const wsCode=async(cookie)=>new Promise((resolve,reject)=>{let ws=new WebSocket(server.base.replace('http','ws')+'/ws',{headers:{Cookie:cookie,Origin:server.base}});ws.on('message',()=>{ws.terminate();reject(Error('worker received realtime data'))});ws.on('close',code=>resolve(code));ws.on('error',reject);setTimeout(()=>{ws.terminate();reject(Error('realtime remained open'))},2500).unref()});
 assert.equal(await wsCode(w),4001);
 await check(200,'GET','/api/worker/tasks',undefined,w);
 // Old executable against migrated data, same control + tenant DBs. No ability to authenticate role or widen it.
 await server.stop();await start(oldDemo);
 await check(403,'POST','/api/auth/login',{email:worker.email,password:pw});
 await check(401,'GET','/api/contacts',undefined,w);
 assert.equal((await check(200,'GET','/api/auth/me',undefined,w)).data.authed,false);
 assert.equal(await wsCode(w),4001);
 await check([400,409],'PATCH','/api/members/'+worker.id,{role:'staff',status:'active'},owner);
 await check([400,409],'PATCH','/api/members/'+worker.id,{status:'active'},owner);
 assert.deepEqual({...control.prepare('SELECT role,status FROM members WHERE id=?').get(worker.id)},{role:'worker',status:'worker_active'});
 await check(200,'GET','/api/contacts',undefined,owner);
 await server.stop();await start(demo);
 await check(200,'GET','/api/worker/tasks',undefined,w);
 await check(403,'GET','/api/contacts',undefined,w);
 // Independent revocation evidence: previously minted reset capability cannot revive, and no new session can be minted while blocked.
 {
  const reset='independent-reset-fixture-key-92'; const hash=createHash('sha256').update(reset).digest('hex');
  control.prepare('INSERT INTO password_resets(member_id,token_hash,expires_at) VALUES(?,?,?)').run(worker.id,hash,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));
  assert.equal((await check(200,'GET','/api/auth/reset?token='+reset,undefined,undefined)).data.valid,true);
  await check(200,'PATCH','/api/members/'+worker.id,{status:'disabled'},owner);
  assert.equal(control.prepare('SELECT count(*) n FROM password_resets WHERE member_id=? AND used_at IS NULL').get(worker.id).n,0);
  assert.throws(()=>control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run('independent-inflight-session-fixture',worker.tenant_id,worker.id,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19)));
  await check(200,'PATCH','/api/members/'+worker.id,{status:'active'},owner);
  assert.equal((await check(200,'GET','/api/auth/reset?token='+reset,undefined,undefined)).data.valid,false);
  await check(410,'POST','/api/auth/reset',{token:reset,password:'Synthetic-Unused-Password-1'});
  await check(401,'GET','/api/worker/tasks',undefined,w);
 }
 // Auth-off uses trusted local dev UI, not an owner-backed restricted account. Dedicated worker API refuses.
 await server.stop();const oldenv=JSON.parse(readFileSync(join(oldDemo,'demo-env.json'),'utf8'));await start(demo,{PSC_AUTH:'0',PSC_DB:oldenv.PSC_DB});
 await check(403,'GET','/api/worker/tasks',undefined,w);
 await check(403,'POST','/api/worker/tasks/11111111-1111-4111-8111-111111111111/1',{action:'start',revision:0,request_id:'fixture-invalid'},undefined);
 console.log('PASS independent HTTP '+n+' checks, websocket rejection, actual older executable login/session/role-widening block, candidate restart, trusted auth-off dedicated API denies');
} finally { await server.close();try{control?.close()}catch{}rmSync(root,{recursive:true,force:true}) }
