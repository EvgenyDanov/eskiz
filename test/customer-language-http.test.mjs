import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'

test('customer pages use their independent RU/EN language without changing document values, links or payment safety', {timeout:180000}, async()=>{
 const temp=mkdtempSync(join(tmpdir(),'eskiz-customer-language-')), dest=join(temp,'demo'), server=await createHttpTestServer();let db
 try{
  const built=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:120000});assert.equal(built.status,0,built.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';env.PSC_CUSTOMER_LANGUAGE='ru'
  const start=()=>server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  await start();const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(dest),password:readFileSync(join(dest,'LOGIN.txt'),'utf8').match(/Password: (.+)/)[1]})});assert.equal(login.status,200)
  const cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  const req=(url,body,method=body?'POST':'GET')=>fetch(new URL(url,server.base),{method,headers:{'Content-Type':'application/json',Cookie:cookie},redirect:'manual',...(body?{body:JSON.stringify(body)}:{})})
  const json=async(...args)=>{const r=await req(...args);assert([200,201].includes(r.status),await r.clone().text());return r.json()}
  const anon=async(url,fields)=>{const r=await fetch(new URL(url,server.base),{redirect:'manual',...(fields?{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)}:{})});return {status:r.status,html:await r.text()}}
  const slug=readdirSync(join(dest,'data','tenants'))[0];db=new DatabaseSync(join(dest,'data','tenants',slug,'eskiz.db'));db.exec('PRAGMA busy_timeout=5000')
  await json('/api/settings',{currency:'USD',locale:'en-US'},'PUT')
  const person=await json('/api/contacts',{name:'Fixture & <Customer>',email:'customer-language@example.test'})
  const quote=await json('/api/estimates',{contact_id:person.id,items:[{description:'User-owned description',qty:5,unit_price:12.5,taxable:false}],tax_rate:0,notes:'Fixture notes & <text>'})
  await json('/api/estimates/'+quote.id+'/send',{})
  const ruMail=db.prepare('SELECT subject,body FROM email_log WHERE estimate_id=? ORDER BY id DESC LIMIT 1').get(quote.id)
  assert.match(ruMail.subject,/Предложение/);assert.match(ruMail.body,/После согласования поставим заказ/);assert.match(ruMail.body,/\$62\.50/);assert.match(ruMail.body,/\/p\/estimate\//)
  const beforeCustom=await json('/api/settings');const originalTemplate=beforeCustom.settings.email_template_estimate
  const customTemplate='Custom English text {{estimate_number}} for {{total}}: {{link}}'
  await json('/api/settings',{email_template_estimate:customTemplate},'PUT')
  const customQuote=await json('/api/estimates',{contact_id:person.id,items:[{description:'Custom text quote',qty:1,unit_price:9,taxable:false}],tax_rate:0});await json('/api/estimates/'+customQuote.id+'/send',{})
  const customMail=db.prepare('SELECT subject,body FROM email_log WHERE estimate_id=? ORDER BY id DESC LIMIT 1').get(customQuote.id)
  assert.match(customMail.body,/^Custom English text /);assert.match(customMail.body,/\$9\.00/);assert.doesNotMatch(customMail.body,/Здравствуйте/);assert.equal((await json('/api/settings')).settings.email_template_estimate,customTemplate)
  await json('/api/settings',{email_template_estimate:originalTemplate},'PUT')

  const job=await json('/api/jobs',{contact_id:person.id,title:'Fixture job'});const upload=new FormData();upload.append('file',new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'],{type:'image/svg+xml'}),'fixture.svg');const uploaded=await fetch(server.base+'/api/jobs/'+job.id+'/art',{method:'POST',headers:{Cookie:cookie},body:upload});assert.equal(uploaded.status,200);const proof=await uploaded.json();await json('/api/art/'+proof.id+'/send',{})
  const invoiceDraft=await json('/api/estimates',{contact_id:person.id,items:[{description:'Invoice fixture',qty:5,unit_price:12.5,taxable:false}],tax_rate:0});const invoiceId=(await json('/api/estimates/'+invoiceDraft.id+'/convert',{payment_due_date:'2099-12-31'})).invoice_id
  const portal=(await json('/api/contacts/'+person.id+'/portal-link')).url,ticket=(await json('/api/jobs/'+job.id)).ticket_url
  const store=await json('/api/stores',{name:'Fixture store',contact_id:person.id,close_date:'2099-12-31',products:[{name:'Shirt & <Size>',price:15,sizes:['S','M']}]})
  const first=await anon(portal);assert.equal(first.status,200);const links=[...first.html.matchAll(/href="(\/p\/(?:estimate|art|pay)\/\d+\?k=[0-9a-f]{16}(?:&amp;s=[^"]+)?)"/g)].map(m=>m[1].replaceAll('&amp;','&'))
  const get=(kind)=>links.find(l=>kind==='estimate'?l.startsWith('/p/estimate/'+quote.id+'?'):l.startsWith('/p/'+kind+'/'));assert(get('estimate')&&get('art')&&get('pay'))
  const readAll=async()=>Promise.all([anon(portal),anon(get('estimate')),anon(get('art')),anon(get('pay')),anon(ticket),anon(store.share_url),anon('/p/checkout/expired'+`?s=${slug}`)])
  const ru=await readAll();assert.deepEqual(ru.map(x=>x.status),[200,200,200,200,200,200,410]);for(const x of ru)assert.match(x.html,/<html lang="ru"/)
  for(const [index,phrase] of [[0,'ВАШИ ЗАКАЗЫ'],[1,'Подтвердить предложение'],[2,'Согласовать макет'],[3,'К оплате'],[4,'Распределение по размерам'],[5,'Выберите размеры'],[6,'Срок действия оплаты истёк']])assert(ru[index].html.includes(phrase),phrase)
  assert.match(ru[1].html,/User-owned description/);assert.match(ru[1].html,/\$62\.50/);assert.match(ru[1].html,/Fixture notes &amp; &lt;text&gt;/);assert.match(ru[0].html,/Fixture &amp; &lt;Customer&gt;/)
  const originalReview=db.prepare('SELECT payment_review FROM invoices WHERE id=?').get(invoiceId).payment_review;db.prepare('UPDATE invoices SET payment_review=1 WHERE id=?').run(invoiceId);let review=await anon(get('pay'));assert.equal(review.status,409);assert.match(review.html,/Не платите повторно/);assert.doesNotMatch(review.html,/name="kind"/)
  db.prepare('UPDATE invoices SET payment_review=? WHERE id=?').run(originalReview,invoiceId)
  const invalid=await anon(store.share_url.replace('?', '/order?'),{name:'',email:''});assert.equal(invalid.status,400);assert.match(invalid.html,/Укажите имя/)
  await server.stop();env.PSC_CUSTOMER_LANGUAGE='en';await start()
  const enQuote=await json('/api/estimates',{contact_id:person.id,items:[{description:'English test',qty:1,unit_price:11,taxable:false}],tax_rate:0});await json('/api/estimates/'+enQuote.id+'/send',{})
  const enMail=db.prepare('SELECT subject,body FROM email_log WHERE estimate_id=? ORDER BY id DESC LIMIT 1').get(enQuote.id);assert.match(enMail.subject,/^Estimate /);assert.match(enMail.body,/Thanks for the opportunity to quote/);assert.deepEqual(db.prepare('SELECT subject,body FROM email_log WHERE estimate_id=? ORDER BY id DESC LIMIT 1').get(quote.id),ruMail)
    const en=await readAll();assert.deepEqual(en.map(x=>x.status),[200,200,200,200,200,200,410]);for(const x of en)assert.match(x.html,/<html lang="en"/)
  for(const [i,phrase] of [[0,'YOUR ORDERS'],[1,'Approve this estimate'],[2,'Approve proof'],[3,'Balance due'],[4,'Size Breakdown'],[5,'Pick your sizes'],[6,'Checkout expired']])assert(en[i].html.includes(phrase),phrase)
  assert.match(en[1].html,/User-owned description/);assert.match(en[1].html,/\$62\.50/);assert.match(en[1].html,/Fixture notes &amp; &lt;text&gt;/);assert.match(en[0].html,/Fixture &amp; &lt;Customer&gt;/)
  assert.deepEqual([...en[0].html.matchAll(/href="(\/p\/(?:estimate|art|pay)\/\d+\?k=[0-9a-f]{16}(?:&amp;s=[^"]+)?)"/g)].map(m=>m[1].replaceAll('&amp;','&')).filter(l=>!l.startsWith('/p/estimate/'+enQuote.id+'?')),links)
  assert.equal(db.prepare('SELECT amount_due,amount_paid FROM invoices WHERE id=?').get(invoiceId).amount_due,62.5)
  assert.equal(db.prepare('SELECT amount_paid FROM invoices WHERE id=?').get(invoiceId).amount_paid,0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payments WHERE invoice_id=?').get(invoiceId).n,0)
 }finally{db?.close();await server.close();rmSync(temp,{recursive:true,force:true})}
})
