import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {readDemoEmail} from './helpers/demo-credentials.mjs'

async function smtpFixture(){
 const messages=[],sockets=new Set(),server=net.createServer(sock=>{
  sockets.add(sock);sock.on('close',()=>sockets.delete(sock));sock.on('error',()=>{});sock.setEncoding('utf8');sock.write('220 fixture ESMTP\r\n')
  let input='',data=null,recipient='',challenge=false
  sock.on('data',chunk=>{input+=chunk;let n;while((n=input.indexOf('\r\n'))>=0){const line=input.slice(0,n);input=input.slice(n+2)
   if(data!==null){if(line==='.') {messages.push({recipient,body:data.join('\r\n')});data=null;sock.write('250 Message accepted\r\n')}else data.push(line.startsWith('..')?line.slice(1):line);continue}
   if(challenge){challenge=false;sock.write('235 Authentication successful\r\n');continue}
   if(/^EHLO /i.test(line))sock.write('250-fixture\r\n250 AUTH PLAIN\r\n')
   else if(/^HELO /i.test(line))sock.write('250 fixture\r\n')
   else if(/^AUTH PLAIN /i.test(line))sock.write('235 Authentication successful\r\n')
   else if(/^AUTH PLAIN$/i.test(line)){challenge=true;sock.write('334 \r\n')}
   else if(/^MAIL FROM:/i.test(line))sock.write('250 Sender OK\r\n')
   else if(/^RCPT TO:/i.test(line)){recipient=line.match(/<([^>]+)>/)?.[1]||line;sock.write('250 Recipient OK\r\n')}
   else if(/^DATA$/i.test(line)){data=[];sock.write('354 End with <CRLF>.<CRLF>\r\n')}
   else if(/^QUIT$/i.test(line)){sock.write('221 Bye\r\n');sock.end()}
   else sock.write('250 OK\r\n')
  }})
 })
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
 return {port:server.address().port,messages,close:()=>new Promise(resolve=>{for(const socket of sockets)socket.destroy();server.close(resolve)})}
}
const decode=s=>s.replace(/=\r?\n/g,'').replace(/=([A-F0-9]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
const waitFor=async(predicate)=>{for(let i=0;i<80;i++){const value=predicate();if(value)return value;await new Promise(r=>setTimeout(r,100))}throw Error('Expected SMTP message not received')}

test('core SMTP sends a staff invite and a trusted, single-use password reset link', {timeout:180000}, async()=>{
 const smtp=await smtpFixture(),server=await createHttpTestServer(),root=mkdtempSync(join(tmpdir(),'eskiz-core-smtp-')),dest=join(root,'demo')
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));Object.assign(env,{PSC_TICK_MS:'3600000',ESKIZ_TEST_SMTP_PORT:String(smtp.port),SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.port),SMTP_USER:'synthetic',SMTP_PASS:'synthetic',SMTP_SECURE:'false',SMTP_FROM:'server@example.test'})
  await server.start({cwd:dest,env,args:['--no-warnings','--import',fileURLToPath(new URL('./fixtures/smtp-only-guard.mjs',import.meta.url)),'server.mjs']})
  const request=(path,body,cookie,headers={})=>fetch(server.base+'/api'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})
  const password=readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1],owner=await request('/auth/login',{email:readDemoEmail(dest),password});assert.equal(owner.status,200)
  const cookie=owner.headers.getSetCookie().map(c=>c.split(';')[0]).join('; '),email='synthetic-invite@example.test',temp='Synthetic-temp-9!',renewed='Synthetic-new-8!'
  const member=await request('/members',{name:'Synthetic member',email,password:temp,role:'staff'},cookie);assert.equal(member.status,200)
  const invite=await waitFor(()=>smtp.messages.find(m=>m.recipient===email));assert.match(decode(invite.body),new RegExp(temp.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));assert.ok(decode(invite.body).includes(server.base),'invite must name trusted install')
  const oldLogin=await request('/auth/login',{email,password:temp});assert.equal(oldLogin.status,200)
  const oldCookie=oldLogin.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const count=smtp.messages.length,forgot=await request('/auth/forgot',{email},null,{Host:'synthetic-attacker.invalid'});assert.equal(forgot.status,200)
  const reset=await waitFor(()=>smtp.messages.slice(count).find(m=>m.recipient===email));const text=decode(reset.body),link=text.match(/https?:\/\/[^\s<>]+\/reset\?token=[A-Za-z0-9_%.-]+/)?.[0]
  assert.ok(link,'reset token must be delivered');assert.equal(new URL(link).origin,server.base);assert.ok(!text.includes('synthetic-attacker.invalid'))
  const token=new URL(link).searchParams.get('token'),check=await request('/auth/reset?token='+encodeURIComponent(token));assert.equal((await check.json()).valid,true)
  const set=await request('/auth/reset',{token,password:renewed});assert.equal(set.status,200)
  const replay=await request('/auth/reset',{token,password:temp});assert.equal(replay.status,410)
  assert.equal((await request('/auth/me',undefined,oldCookie)).status,200);assert.equal((await (await request('/auth/me',undefined,oldCookie)).json()).authed,false)
  const fresh=await request('/auth/login',{email,password:renewed});assert.equal(fresh.status,200)
  assert.equal((await request('/auth/login',{email,password:temp})).status,401)
 }finally{await server.close();await smtp.close();rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})
