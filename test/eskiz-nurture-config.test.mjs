import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

test('nurture requires explicit opt-in, validated HTTPS public origin and sender address; HTML and unsubscribe token escaped',()=>{
  const temp=mkdtempSync(join(tmpdir(),'eskiz-nurture-config-'))
  const code=`
    import assert from 'node:assert/strict'
    const {nurtureConfig,renderNurtureEmail,DRIP,runNurtureDrip}=await import('./lib/nurture.mjs')
    const {enrollNurture,dueNurture}=await import('./lib/tenants.mjs')
    const config={PSC_NURTURE_ENABLED:'1',PSC_PUBLIC_URL:'https://eskiz.example.test',PSC_NURTURE_SENDER_ADDRESS:'Synthetic test address'}
    assert.equal(nurtureConfig({}),null)
    assert.equal(nurtureConfig({...config,PSC_NURTURE_ENABLED:'0'}),null)
    assert.equal(nurtureConfig({...config,PSC_NURTURE_SENDER_ADDRESS:''}),null)
    assert.equal(nurtureConfig({...config,PSC_NURTURE_SENDER_ADDRESS:'bad\\nheader'}),null)
    for(const url of ['http://eskiz.example.test','https://user:pass@eskiz.example.test','https://eskiz.example.test/path','https://eskiz.example.test/?x=1','https://eskiz.example.test/#x','file:///tmp/test'])
      assert.equal(nurtureConfig({...config,PSC_PUBLIC_URL:url}),null,url)
    assert.deepEqual(nurtureConfig(config),{origin:'https://eskiz.example.test',sender:'Synthetic test address'})
    const token='x&<>"?= /'
    const html=renderNurtureEmail({paras:['<script>alert(1)</script>']},{name:'<img onerror=alert(1)>',unsub_token:token},{origin:'https://eskiz.example.test',sender:'<svg onload=alert(1)>'})
    assert.ok(!html.includes('<script>')&&!html.includes('<img')&&!html.includes('<svg'))
    assert.match(html,/&lt;script&gt;/);assert.match(html,/&lt;img/);assert.match(html,/&lt;svg/)
    const unsub=html.match(/href="([^"]*\\/unsub\\?[^"]+)"/)[1].replaceAll('&amp;','&')
    assert.equal(new URL(unsub).searchParams.get('t'),token)
    assert.equal(new URL(unsub).origin,'https://eskiz.example.test')
    for(const entry of DRIP)assert.ok(!/printshopcrm\\.com|pro\\.printshopcrm/i.test(renderNurtureEmail(entry,{name:'Fixture',unsub_token:'test'},nurtureConfig(config))))
    // Все отправки здесь перехвачены локальной заглушкой, без обращения к поставщику.
    Object.assign(process.env,config,{GHL_PIT:'fixture',GHL_LOCATION_ID:'fixture',GHL_EMAIL_FROM:'fixture@eskiz.example.test'})
    const now=Date.now(), initial=now-3*86400000
    enrollNurture({email:'one@example.test',name:'One'},initial)
    enrollNurture({email:'two@example.test',name:'Two'},initial)
    let calls=0, allowed=false
    globalThis.fetch=async (url,opts)=>{
      calls++
      assert.equal(new URL(url).hostname,'services.leadconnectorhq.com')
      if(new URL(url).pathname==='/contacts/upsert')return Response.json({contact:{id:'mock-contact'}})
      assert.equal(new URL(url).pathname,'/conversations/messages')
      allowed=false // maintenance starts while the already initiated send finishes.
      return Response.json({emailMessageId:'stub'})
    }
    const before=await runNurtureDrip(now,{allowed:()=>allowed})
    assert.deepEqual(before,{sent:0,skipped:'maintenance'});assert.equal(calls,0)
    allowed=true
    const interrupted=await runNurtureDrip(now,{allowed:()=>allowed})
    assert.equal(interrupted.sent,1);assert.equal(calls,2)
    assert.equal(dueNurture(now,DRIP.map(x=>x.day)).length,1,'second lead remains pending until normal operation resumes')
  `
  const clean=Object.fromEntries(Object.entries(process.env).filter(([k])=>!(/^(PSC_|GHL_|SMTP_|TWILIO_|ESKIZ_|STRIPE_)/.test(k))))
  const result=spawnSync(process.execPath,['--import',new URL('./helpers/legacy-addons-test.mjs',import.meta.url).href,'--no-warnings','--input-type=module','-e',code],{cwd:new URL('..',import.meta.url),env:{...clean,PSC_DB:join(temp,'eskiz.db'),PSC_CONTROL_DB:join(temp,'control.db')},encoding:'utf8',timeout:30000})
  assert.equal(result.status,0,result.stderr||result.stdout)
})
