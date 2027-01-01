/** Real local Chromium intake workflow; actual HTTP, synthetic source fixture, no external traffic. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-intake-ui-')),dest=join(tmp,'instance'),server=await createHttpTestServer()
const original=readFileSync(join(root,'test/fixtures/constructor-manifest-v1.synthetic.json')),changed=Buffer.concat([original,Buffer.from('\n')])
const sha=x=>createHash('sha256').update(x).digest('hex')
const mainLabel='labs-custom-merch-ru',secondLabel='maker-repost32-ru'
let browser,db,control
const secrets=[]
try{
  const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
  assert.equal(prepared.status,0,prepared.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
  control=new DatabaseSync(join(dest,'data/control.db'));db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
  db.exec('UPDATE automations SET enabled=0')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const token=(role,suffix)=>{
    const key='fixture-intake-ui-'+suffix;secrets.push(key)
    const uid=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,role,role+'-'+suffix+'-intake@example.test',member.password_hash,role,'active').lastInsertRowid)
    control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(key,member.tenant_id,uid,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19));return key
  }
  const manager=token('manager','manager'),mobileManager=token('manager','mobile-manager'),staff=token('staff','staff')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const custom=process.env.PSC_CHROMIUM_PATH||process.env.PSC_CHROMIUM_EXECUTABLE
  browser=await chromium.launch(custom?{executablePath:custom,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true,chromiumSandbox:true})
  const state=()=>Object.fromEntries(['jobs','contacts','estimates','invoices','payments','activities','inventory_items','inventory_variants','inventory_documents','inventory_movements','production_jobs','production_tasks','spec_revisions','spec_revision_events'].map(t=>[t,sha(JSON.stringify(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()))]))
  const before=state(),beforeFiles=readdirSync(join(dest,'public/uploads'),{recursive:true}).sort()
  const total=()=>db.prepare('SELECT COUNT(*) n FROM constructor_intake_requests').get().n
  const getRequest=label=>db.prepare('SELECT uid,source_sha256,source_bytes FROM constructor_intake_requests WHERE source_label=?').get(label)
  async function session(key,lang,mobile,flow){
    const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
    const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(c,server.base,evidence)
    const p=await c.newPage(),errors=[],posts=[]
    p.on('pageerror',e=>errors.push(String(e.message||e)))
    p.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)})
    try{
      await c.addCookies([{name:'psc_session',value:key,url:server.base,httpOnly:true,sameSite:'Lax'}])
      await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
      await p.goto(server.base+'/#/move-in');await p.locator('#mi-drop').waitFor()
      await flow(p,posts)
      await iso.waitForIdle()
      assert(!posts.some(x=>/^\/api\/(jobs|contacts|estimates|invoices|production-demands|import)\b/.test(x)),'No actual business operation')
      assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
    }finally{await iso.close()}
  }
  await session(manager,'ru',false,async(p,posts)=>{
    const queue=p.locator('#constructor-intake'),panel=p.locator('#constructor-preview'),source=panel.locator('#cmp-source'),file=panel.locator('#cmp-file'),run=panel.locator('#cmp-preview')
    await queue.locator('#cqi-list-message').getByText('Нет заявок по выбранному фильтру.').waitFor()
    const preview=async(label,bytes)=>{
      await source.fill(label);await file.setInputFiles({name:'manifest.json',mimeType:'application/json',buffer:bytes})
      await run.click();await panel.locator('#cmp-queue-save').waitFor()
      assert.equal(await panel.locator('#cmp-queue-save').isEnabled(),true)
    }
    await preview(mainLabel,original);assert.equal(total(),0,'Preview alone never queues')
    await panel.locator('#cmp-queue-save').click()
    await p.getByText('Сохранено во входящие заявки. Заказ не создан.',{exact:true}).waitFor()
    const first=getRequest(mainLabel);assert(first);assert.equal(first.source_sha256,sha(original));assert(Buffer.from(first.source_bytes).equals(original))
    await queue.locator('#cqi-detail > header h3').waitFor()
    assert.equal(total(),1)
    await preview(mainLabel,original);await panel.locator('#cmp-queue-save').click()
    await p.getByText('Этот файл уже сохранён. Дубликат и заказ не созданы.',{exact:true}).waitFor()
    assert.equal(total(),1);assert.equal(getRequest(mainLabel).uid,first.uid)
    await preview(mainLabel,changed);await panel.locator('#cmp-queue-save').click()
    await p.getByText('Для этого источника и номера сохранён другой файл. Оригинал не изменён; изучите его перед продолжением.',{exact:true}).waitFor()
    assert.equal(getRequest(mainLabel).source_sha256,sha(original));assert.equal(total(),1)
    await queue.locator('#cqi-review').waitFor()
    await queue.locator('#cqi-note').fill('Внутренняя проверка, без согласования')
    await queue.locator('#cqi-review').click()
    await queue.locator('#cqi-detail .cmp-pill').getByText('Проверено сотрудником',{exact:true}).waitFor()
    assert.equal(db.prepare('SELECT COUNT(*) n FROM constructor_intake_events').get().n,2)
    assert.match(await queue.locator('.cqi-history').innerText(),/Внутренняя проверка, без согласования/)
    await queue.locator('#cqi-archive').click()
    await queue.locator('#cqi-action-message').getByText('Укажите причину архивации.',{exact:true}).waitFor()
    await queue.locator('#cqi-note').fill('Тестовая причина архивации')
    await queue.locator('#cqi-archive').click()
    await queue.locator('#cqi-detail .cmp-pill').getByText('В архиве',{exact:true}).waitFor()
    assert.equal(db.prepare('SELECT COUNT(*) n FROM constructor_intake_events').get().n,3)
    assert.equal(total(),1);assert(Buffer.from(getRequest(mainLabel).source_bytes).equals(original))
    await preview(secondLabel,original);await panel.locator('#cmp-queue-save').click()
    await p.getByText('Сохранено во входящие заявки. Заказ не создан.',{exact:true}).waitFor()
    assert.equal(total(),2);assert.notEqual(first.uid,getRequest(secondLabel).uid)
    await queue.locator('#cqi-filter').selectOption('discarded')
    await queue.locator('.cqi-row').first().waitFor()
    assert.equal(await queue.locator('.cqi-row').count(),1)
    await queue.locator('.cqi-row').first().click();await queue.locator('.cqi-snapshot > summary').click()
    assert.match(await queue.locator('.cqi-snapshot').innerText(),/Итог не рассчитан полностью/)
    assert.equal(await queue.locator('a').count(),0)
    assert.equal(posts.filter(x=>x.endsWith('/intake')).length,4)
    assert.equal(posts.filter(x=>x.endsWith('/events')).length,2)
  })
  await session(mobileManager,'en',true,async p=>{
    const queue=p.locator('#constructor-intake')
    await queue.locator('.cqi-row').first().waitFor()
    assert.match(await queue.locator('#cqi-heading').innerText(),/Incoming design requests/)
    await queue.locator('#cqi-filter').selectOption('all')
    await p.waitForFunction(()=>document.querySelectorAll('#cqi-list .cqi-row').length===2)
    const archived=queue.locator('.cqi-row').filter({hasText:'Archived'})
    await archived.click();await queue.locator('.cqi-snapshot > summary').click()
    assert.match(await queue.locator('.cqi-snapshot').innerText(),/The total is incomplete/)
    assert.equal(await queue.locator('#cqi-review').count(),0)
    assert.equal(await queue.locator('#cqi-archive').count(),0)
    assert(await queue.evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Queue horizontal overflow')
    assert.equal(await queue.locator('a').count(),0)
  })
  await session(staff,'ru',true,async p=>{
    assert.equal(await p.locator('#constructor-intake').count(),0)
    assert.equal(await p.locator('#constructor-preview').count(),0)
    const denial=await p.evaluate(async()=>{
      const f=new FormData();f.append('file',new Blob(['{}'],{type:'application/json'}),'manifest.json');f.append('confirm','true');f.append('expected_sha256','0'.repeat(64))
      const [a,b]=await Promise.all([fetch('/api/integrations/constructor/intake'),fetch('/api/integrations/constructor/labs-custom-merch-ru/intake',{method:'POST',body:f})])
      return [a.status,b.status]
    })
    assert.deepEqual(denial,[403,403])
  })
  assert.deepEqual(state(),before);assert.deepEqual(readdirSync(join(dest,'public/uploads'),{recursive:true}).sort(),beforeFiles)
  await session(manager,'ru',false,async p=>{
    const queue=p.locator('#constructor-intake');await queue.locator('.cqi-row').first().waitFor();await queue.locator('.cqi-row').first().click();await queue.locator('#cqi-review').click()
    await queue.locator('#cqi-customer option').nth(1).waitFor({state:'attached'});await queue.locator('#cqi-customer-search').fill('no person can match this');assert.equal(await queue.locator('#cqi-customer option').count(),1);assert.equal(await queue.locator('#cqi-customer').inputValue(),'');await queue.locator('#cqi-customer-search').fill('');await queue.locator('#cqi-customer').selectOption({index:1});const selected=await queue.locator('#cqi-customer').inputValue();await queue.locator('#cqi-customer-search').fill('no person can match this');assert.equal(await queue.locator('#cqi-customer').inputValue(),selected);await queue.locator('#cqi-customer-search').fill('');await queue.locator('#cqi-title').fill('Синтетический заказ из конструктора')
    const maps=queue.locator('[data-size]');for(let i=0;i<await maps.count();i++)await maps.nth(i).fill(String(i+1)+'S')
    await queue.locator('#cqi-order-preview').click();await queue.locator('#cqi-order-confirm').waitFor({timeout:5000}).catch(async e=>{console.error(await queue.locator('#cqi-order-create').innerText());throw e});assert.deepEqual(state(),before,'Order preview does not write')
    await queue.locator('#cqi-order-confirm').click();await queue.locator('#cqi-detail header .cmp-pill').getByText('Заказ создан',{exact:true}).waitFor()
    const job=db.prepare('SELECT * FROM jobs WHERE title=?').get('Синтетический заказ из конструктора');assert(job);assert.equal(job.stage,'new');assert.equal(job.invoice_id,null)
    await queue.getByRole('link',{name:/Открыть заказ/}).click();await p.getByText('Источник: конструктор',{exact:true}).waitFor();await p.getByRole('link',{name:'Открыть исходную заявку'}).click();await p.locator('#cqi-detail').getByRole('link',{name:/Открыть заказ/}).waitFor()
    assert.equal(db.prepare('SELECT COUNT(*) n FROM constructor_intake_order_links').get().n,1)
  })
  const after=state();for(const t of Object.keys(before).filter(t=>!['jobs','activities'].includes(t)))assert.equal(after[t],before[t],t)

  console.log('Manager: real preview without writes, explicit save, duplicate replay, changed file conflict, review/archive, two source codes, queue reload and RU desktop/EN mobile. Staff denied. Explicit reviewed creation adds one initial order; source link navigates both ways. No financial, inventory, production or uploaded file changes; no JS/external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(tmp,{recursive:true,force:true})}
