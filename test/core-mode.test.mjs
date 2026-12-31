import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {coreOnly,optionalRoute} from '../lib/optional-modules.mjs'
import {platformEmailDeliverable,smsConfigured} from '../lib/notify.mjs'

test('core defaults: external credentials do not activate modules, generic server SMTP remains available',()=>{
 assert.equal(coreOnly,true)
 const saved=Object.fromEntries(['SMTP_HOST','SMTP_USER','SMTP_PASS','GHL_EMAIL_FROM','GHL_TOKEN','GHL_LOCATION_ID'].map(k=>[k,process.env[k]]))
 try{
  for(const k of Object.keys(saved))delete process.env[k]
  process.env.GHL_EMAIL_FROM='fixture@example.test';process.env.GHL_TOKEN='synthetic';process.env.GHL_LOCATION_ID='fixture'
  assert.equal(platformEmailDeliverable(),false)
  process.env.SMTP_HOST='mail.example.test';process.env.SMTP_USER='fixture';process.env.SMTP_PASS='fixture'
  assert.equal(platformEmailDeliverable(),true)
  assert.equal(smsConfigured({twilio_sid:'ACfixture',twilio_token:'fixture',twilio_from:'+10000000000'}),false)
 }finally{for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v}}
 assert.equal(optionalRoute('/api/v1/constructor/intake'),false);assert.equal(optionalRoute('/api/integrations/constructor/intake'),false);assert.equal(optionalRoute('/api/invoices/1/payments'),false)
})

test('installed old addon credentials and queued records remain inert while core invoice and constructor work', {timeout:180000}, async()=>{
 const f=await makeStatsFixture();try{
 const {db,server,expect,manager,worker}=f
 const old={stripe_secret:'sk_live_fixture',stripe_webhook_secret:'whsec_fixture',payment_provider:'stripe',twilio_sid:'ACfixture',twilio_token:'fixture',twilio_from:'+10000000000',ai_provider:'openai',ai_api_key:'sk-fixture',slack_bot_token:'xoxb-fixture',slack_signing_secret:'fixture',qbo_realm_id:'fixture',qbo_refresh_token:'fixture',qbo_client_id:'fixture',qbo_client_secret:'fixture',gdrive_refresh_token:'fixture',gdrive_client_id:'fixture',gdrive_client_secret:'fixture',ss_account:'fixture',ss_api_key:'fixture',easypost_api_key:'fixture'}
 const put=db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
 for(const [k,v] of Object.entries(old))put.run(k,v)
 const sub=Number(db.prepare("INSERT INTO webhook_subscriptions(url,events,secret) VALUES('https://fixture.invalid','*','fixture')").run().lastInsertRowid)
 db.prepare("INSERT INTO webhook_deliveries(subscription_id,event,payload,status,attempts) VALUES(?,'invoice.paid','{}','pending',0)").run(sub)
 const historical=db.prepare('SELECT id FROM invoices LIMIT 1').get().id
 db.prepare("INSERT INTO qbo_sync(entity,entity_id,status,attempts) VALUES('invoice',?,'pending',0)").run(historical)
 const queues=()=>JSON.stringify([db.prepare('SELECT * FROM qbo_sync ORDER BY id').all(),db.prepare('SELECT * FROM webhook_deliveries ORDER BY id').all(),db.prepare('SELECT * FROM webhook_subscriptions ORDER BY id').all()])
 const snapshot=queues(),emailBefore=db.prepare('SELECT count(*) n FROM email_log').get().n
 const paths=['/api/stripe/connect/status','/api/payments/setup','/api/payments/collections','/api/slack-setup','/api/sms-setup','/api/ai/providers','/api/agent/config','/api/qbo/status','/api/xero/invoices.csv','/api/gdrive/status','/api/stores','/api/embed/config','/api/automations','/api/billing','/api/shipping/labels/setup','/api/suppliers/lookup?style=fixture','/api/suppliers/promo','/api/stock?garment=fixture','/api/developers','/api/v1/jobs','/store/fixture','/p/checkout/fixture']
 for(const path of paths){const r=await fetch(server.base+path,{headers:{Cookie:manager.cookie}});assert.equal(r.status,410,path);assert.equal((await r.json()).code,'optional_module_disabled')}
 for(const path of ['/webhooks/stripe','/webhooks/payments/fixture/stripe','/api/slack/fixture/events','/api/sms/fixture/incoming','/api/capture'])assert.equal((await fetch(server.base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,410,path)
 for(const member of [manager,worker]){
 const me=await expect(200,'/auth/me',undefined,member.cookie);assert.equal(me.embed_key,undefined)
 }
 const onboarding=await expect(200,'/onboarding',undefined,manager.cookie);assert.equal(onboarding.embed_key,undefined);assert.deepEqual(onboarding.checklist,[])
 const order={garment:'Gildan 5000',sizes:{M:10},decoration:'Screen Print',locations:[{name:'Front',colors:1}]}
 const basePrice=await expect(200,'/quick-price',{order},manager.cookie)
 const cached=JSON.stringify({source:'fixture-provider',rows:[{sku:'fixture-external',cost:9999,color:'Black',size:'M',stock:987654,image:'https://fixture.example.test/logo.png'}]})
 db.prepare("INSERT INTO blank_cache(key,payload,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at").run('gildan 5000',cached)
 const afterPrice=await expect(200,'/quick-price',{order},manager.cookie)
 assert.deepEqual(afterPrice,basePrice)
 assert.equal(db.prepare("SELECT payload FROM blank_cache WHERE key='gildan 5000'").get().payload,cached)
 const replyId=db.prepare("INSERT INTO messages(direction,channel,body,read) VALUES('in','sms','synthetic old inbound',0)").run().lastInsertRowid
 const today=await expect(200,'/today',undefined,manager.cookie)
 assert(!today.actions.some(a=>a.kind==='reply'||a.href==='#/conversations'))
 const dashboard=await expect(200,'/dashboard',undefined,manager.cookie)
 assert.equal(dashboard.inbox,undefined);assert.equal(dashboard.automations_week,undefined)
 assert.equal(db.prepare("SELECT read FROM messages WHERE id=?").get(replyId).read,0)
 const settings=await expect(200,'/settings',undefined,manager.cookie);assert.equal(settings.settings.payment_callback_key_set,undefined);assert.equal(settings.settings.stripe_secret,undefined);assert.equal(settings.settings.twilio_token_set,undefined)
 const save=await fetch(server.base+'/api/settings',{method:'PUT',headers:{Cookie:manager.cookie,'Content-Type':'application/json'},body:JSON.stringify({stripe_secret:'sk_live_changed'})});assert.equal(save.status,410)
 await expect(410,'/settings/disconnect/stripe',{},manager.cookie)
 const notify=await expect(200,'/notify/status',undefined,manager.cookie);assert.equal(notify.sms,false)
 const cfg=settings.settings,buyer=Number(db.prepare("INSERT INTO contacts(name,email) VALUES('Synthetic core buyer','core@example.test')").run().lastInsertRowid)
 const invoice=await expect(201,'/invoices',{request_id:randomUUID(),contact_id:buyer,currency:cfg.currency,tax_mode:'none',tax_rate:0,basis:'Synthetic',due_date:f.today,verified:true,items:[{description:'Synthetic core service',qty:1,unit:'service',unit_price:100}]},manager.cookie)
 const detail=await expect(200,`/invoices/${invoice.id}`,undefined,manager.cookie);assert.equal(detail.stripe_ready,false);assert.equal(detail.amount_due,100)
 const page=await fetch(server.base+detail.pay_link);assert.equal(page.status,200);assert.doesNotMatch(await page.text(),/name=["']choice["']/)
 const supplier=await expect(200,'/document-forms/sellers',{expected_version:0,value:{type:'company',tax_label:'vat',name:'Synthetic Seller',address:'Synthetic address',inn:'1111111111',kpp:'111111111',bank:'Synthetic bank',bik:'111111111',bank_account:'11111111111111111111',bank_corr:'22222222222222222222'}},manager.cookie)
 const form=await expect(200,`/invoices/${invoice.id}/print-forms`,{seller_id:supplier.id,seller_version:supplier.version,template_id:'ru-invoice',template_version:1},manager.cookie)
 assert.equal((await fetch(server.base+`/api/invoices/${invoice.id}/print-forms/${form.id}/print`,{headers:{Cookie:manager.cookie}})).status,200)
 await expect(200,`/invoices/${invoice.id}/payments`,{amount:25,method:'cash'},manager.cookie)
 const paid=await expect(200,`/invoices/${invoice.id}`,undefined,manager.cookie);assert.equal(paid.amount_paid,25)
 assert.equal(queues(),snapshot);assert.equal(db.prepare('SELECT count(*) n FROM email_log').get().n,emailBefore)
 const key=await expect(201,'/developers/agents',{name:'synthetic-constructor',expires_days:7,scopes:['constructor:intake']},manager.cookie)
 const identity=await fetch(server.base+'/api/v1/me',{headers:{Authorization:'Bearer '+key.token}});assert.equal(identity.status,200);assert.deepEqual((await identity.json()).agent.scopes,['constructor:intake'])
 const bytes=readFileSync(new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url)),manifest={manifest_base64:bytes.toString('base64'),sha256:createHash('sha256').update(bytes).digest('hex')},jobsBefore=db.prepare('SELECT count(*) n FROM jobs').get().n
 const submit=()=>fetch(server.base+'/api/v1/constructor/intake',{method:'POST',headers:{Authorization:'Bearer '+key.token,'Content-Type':'application/json'},body:JSON.stringify(manifest)})
 const imported=await submit();assert.equal(imported.status,201,await imported.clone().text());assert.equal((await submit()).status,200);assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,jobsBefore)
 assert.equal((await fetch(server.base+'/api/v1/jobs',{headers:{Authorization:'Bearer '+key.token}})).status,410)
 await expect(410,'/developers/agents',{name:'fixture-agent',expires_days:7,scopes:['jobs:read']},manager.cookie)
 await f.restart();await new Promise(r=>setTimeout(r,4700)) // runTickGuarded on boot
 assert.equal(queues(),snapshot);for(const [k,v] of Object.entries(old))assert.equal(db.prepare('SELECT value FROM settings WHERE key=?').get(k).value,v,k)
 assert.equal(db.prepare('SELECT amount_paid FROM invoices WHERE id=?').get(invoice.id).amount_paid,25)
 await expect(200,`/invoices/${invoice.id}/payments`,{amount:75,method:'cash'},manager.cookie);assert.equal((await expect(200,`/invoices/${invoice.id}`,undefined,manager.cookie)).status,'paid');assert.equal(queues(),snapshot);assert.equal(db.prepare('SELECT count(*) n FROM email_log').get().n,emailBefore)
 assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
 }finally{await f.close()}
})
