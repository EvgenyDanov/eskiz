/** Synthetic local manager/staff browser smoke for the real data-import page. No external traffic. */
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
const tmp=mkdtempSync(join(tmpdir(),'eskiz-constructor-ui-')),dest=join(tmp,'instance'),server=await createHttpTestServer()
const partialPath=join(root,'test/fixtures/constructor-manifest-v1.synthetic.json'),knownPath=join(root,'test/fixtures/constructor-manifest-v1-known.synthetic.json')
let browser,db,control
const secrets=[]
try{
  const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
  assert.equal(prepared.status,0,prepared.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
  control=new DatabaseSync(join(dest,'data/control.db'));db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
  // Demo seeding enables timed automations; its first background tick is independent
  // of this preview. Disable only synthetic fixture rules before starting the server.
  db.exec('UPDATE automations SET enabled=0')
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const makeSession=(role,suffix)=>{
    const token='fixture-constructor-'+role+'-'+suffix;secrets.push(token)
    const uid=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,role,role+'-'+suffix+'-constructor@example.test',member.password_hash,role,'active').lastInsertRowid)
    control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(token,member.tenant_id,uid,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
    return token
  }
  const manager=makeSession('manager','ru'),mobileManager=makeSession('manager','en'),staff=makeSession('staff','ru')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const custom=process.env.PSC_CHROMIUM_PATH||process.env.PSC_CHROMIUM_EXECUTABLE
  browser=await chromium.launch(custom?{executablePath:custom,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true,chromiumSandbox:true})
  const state=()=>Object.fromEntries(['jobs','contacts','estimates','invoices','activities','inventory_items','inventory_variants','inventory_documents','inventory_movements','production_jobs','production_tasks','constructor_intake_requests','constructor_intake_events'].map(t=>[t,createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())).digest('hex')]))
  const before=state(),beforeFiles=readdirSync(join(dest,'public/uploads'),{recursive:true}).sort()
  async function flow(token,lang,mobile,isManager){
    const c=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
    const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(c,server.base,evidence)
    const p=await c.newPage(),errors=[],posts=[]
    p.on('pageerror',e=>errors.push(String(e.message||e)))
    p.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)})
    try{
      await c.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
      await c.addInitScript(lang=>localStorage.setItem('eskiz-interface-language',lang),lang)
      await p.goto(server.base+'/#/move-in')
      await p.locator('#mi-drop').waitFor()
      const panel=p.locator('#constructor-preview'),run=p.locator('#cmp-preview'),file=p.locator('#cmp-file'),source=p.locator('#cmp-source')
      if(!isManager){
        assert.equal(await panel.count(),0)
        const denial=await p.evaluate(async()=>{
          const data=new FormData();data.append('file',new Blob(['{}'],{type:'application/json'}),'manifest.json')
          return (await fetch('/api/integrations/constructor/labs-custom-merch-ru/manifest-preview',{method:'POST',body:data})).status
        })
        assert.equal(denial,403)
        assert.deepEqual(posts.filter(x=>x.startsWith('/api/integrations/')),['/api/integrations/constructor/labs-custom-merch-ru/manifest-preview'])
        return
      }
      const ru=lang==='ru'
      assert.match(await panel.locator('#cmp-heading').textContent(),ru?/Заявка из конструктора/:/Constructor request/)
      assert.equal(await run.isDisabled(),true)
      await file.setInputFiles({name:'manifest.json',mimeType:'application/json',buffer:readFileSync(partialPath)});assert.equal(await run.isDisabled(),true)
      assert.match(await panel.locator('#cmp-file-meta').innerText(),ru?/КиБ/:/KiB/)
      await source.fill('bad / source');assert.equal(await run.isDisabled(),true)
      await source.fill('labs-custom-merch-ru');assert.equal(await run.isEnabled(),true)
      assert.equal(posts.filter(x=>x.startsWith('/api/integrations/')).length,0,'No upload before explicit preview')
      if(!mobile){
        await file.setInputFiles({name:'manifest.json',mimeType:'application/json',buffer:Buffer.from('PRIVATE_SENTINEL')})
        await run.click()
        await p.waitForFunction(()=>document.querySelector('#cmp-message')?.classList.contains('bad'))
        assert.match(await p.locator('#cmp-message').innerText(),/Манифест содержит некорректные/)
        assert(!await p.locator('#cmp-result').isVisible())
        await file.setInputFiles({name:'manifest.json',mimeType:'application/json',buffer:readFileSync(partialPath)})
      }
      const response=p.waitForResponse(r=>r.url().includes('/manifest-preview')&&r.request().method()==='POST');await run.click();const res=await response;const status=res.status();assert.equal(status,200,status===200?'':await res.text());await p.waitForFunction(()=>document.querySelector('#cmp-result .cmp-item')||document.querySelector('#cmp-message')?.classList.contains('bad'),null,{timeout:10000});assert.equal(await panel.locator('#cmp-result').isVisible(),true,await p.locator('#cmp-message').innerText())
      assert.equal(await panel.locator('.cmp-item').count(),3)
      assert.match(await panel.locator('.cmp-summary').innerText(),ru?/Итог не рассчитан полностью/:/The total is incomplete/)
      assert.match(await panel.locator('.cmp-item').nth(1).innerText(),ru?/Рассчитано только нанесение/:/Only printing is priced/)
      assert.equal(await panel.locator('a').count(),0)
      assert.equal(await p.locator('#mi-go-row').isVisible(),false)
      assert(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Preview panel overflow')
      await source.fill('maker-repost32-ru');assert(!await p.locator('#cmp-result').isVisible())
      await file.setInputFiles({name:'manifest.json',mimeType:'application/json',buffer:readFileSync(knownPath)});await run.click()
      await panel.locator('#cmp-result .cmp-item').first().waitFor()
      assert.equal(await panel.locator('.cmp-item').count(),2)
      const second=await panel.locator('.cmp-item').nth(1).innerText()
      assert.match(second,/#ffffff/);assert.match(second,/#00aadd/)
      assert.match(await panel.locator('.cmp-item').first().innerText(),/TEST-ART-55/)
      assert.match(second,ru?/Нанесение включено/:/Printing is included/)
      assert.match(await panel.locator('.cmp-summary').innerText(),/maker-repost32-ru/)
      assert(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1),'Known preview panel overflow')
      assert.equal(await panel.locator('a').count(),0)
      await p.locator('#cmp-clear').click()
      assert.equal(await source.inputValue(),'');assert.equal(await run.isDisabled(),true)
      assert(!await p.locator('#cmp-result').isVisible())
      // The separate old CSV importer must not classify or post a dropped JSON manifest.
      await p.locator('#mi-in').setInputFiles(partialPath)
      await p.waitForTimeout(150)
      assert.equal(await p.locator('#mi-files .mi-file').count(),0)
      assert(!posts.some(x=>x.startsWith('/api/import/')||x==='/api/jobs'||x==='/api/contacts'||x==='/api/estimates'))
      assert.equal(posts.filter(x=>x.startsWith('/api/integrations/')).length,mobile?2:3)
    }finally{
      await isolation.waitForIdle()
      await isolation.close()
      assert.deepEqual(errors,[])
      assert.deepEqual(evidence.networkErrors,[])
      assert.deepEqual(evidence.blockedRequests,[])
    }
  }
  await flow(manager,'ru',false,true)
  await flow(mobileManager,'en',true,true)
  await flow(staff,'ru',true,false)
  assert.deepEqual(state(),before);assert.deepEqual(readdirSync(join(dest,'public/uploads'),{recursive:true}).sort(),beforeFiles)
  console.log('Manager RU desktop and EN mobile: actual manifest preview/partial pricing, alternate source code, colour/size/article, errors/clear, separated CSV import. Staff no control and direct HTTP forbidden; business DB/uploads unmodified, no JS or external requests.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(tmp,{recursive:true,force:true})}
