/** Synthetic local smoke for the existing board New order entry point, no external traffic. */
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {createHttpTestServer} from './helpers/http-test-server.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const root=resolve(fileURLToPath(new URL('..',import.meta.url)))
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE||join(tmpdir(),'eskiz-browser-tools/node_modules/playwright/index.mjs')).href)
const tmp=mkdtempSync(join(tmpdir(),'eskiz-order-create-ui-')),dest=join(tmp,'instance'),server=await createHttpTestServer()
let browser,db,control
const secrets=[]
try{
  const prepared=spawnSync(process.execPath,['bin/demo.mjs',dest,String(server.port)],{cwd:root,encoding:'utf8',timeout:120000})
  assert.equal(prepared.status,0,prepared.stderr)
  const env=JSON.parse(readFileSync(join(dest,'demo-env.json'),'utf8'));env.PSC_TICK_MS='3600000';secrets.push(env.PSC_SECRET)
  control=new DatabaseSync(join(dest,'data/control.db'))
  db=new DatabaseSync(join(dest,'data/tenants',readdirSync(join(dest,'data/tenants'))[0],'eskiz.db'))
  const member=control.prepare('SELECT * FROM members LIMIT 1').get()
  const makeSession=role=>{
    const token='fixture-order-create-'+role;secrets.push(token)
    const uid=Number(control.prepare('INSERT INTO members(tenant_id,name,email,password_hash,role,status) VALUES(?,?,?,?,?,?)').run(member.tenant_id,role,role+'-order-create@example.test',member.password_hash,role,'active').lastInsertRowid)
    control.prepare('INSERT INTO sessions(token,tenant_id,member_id,expires_at) VALUES(?,?,?,?)').run(token,member.tenant_id,uid,new Date(Date.now()+3600000).toISOString().replace('T',' ').slice(0,19))
    return token
  }
  const manager=makeSession('manager'),staff=makeSession('staff')
  await server.start({cwd:dest,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
  const custom=process.env.PSC_CHROMIUM_PATH||process.env.PSC_CHROMIUM_EXECUTABLE
  browser=await chromium.launch(custom?{executablePath:custom,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true,chromiumSandbox:true})
  const flow=async(role,token,mobile)=>{
    const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
    const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},isolation=await isolateBrowser(context,server.base,evidence)
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e.message||e)))
    const title='Order UX '+role,customer='Customer UX '+role
    try{
      await context.addCookies([{name:'psc_session',value:token,url:server.base,httpOnly:true,sameSite:'Lax'}])
      await context.addInitScript(()=>localStorage.setItem('eskiz-interface-language','ru'))
      await page.goto(server.base+'/#/board'+(mobile?'?new=1':''))
      if(!mobile)await page.locator('#new-job').click()
      const shell=page.getByRole('dialog'),select=shell.locator('#job-customer')
      await select.waitFor()
      assert((await select.locator('option').count())>1,'Existing customer book must not be empty')
      if(role==='manager'){
        const before=db.prepare('SELECT count(*) n FROM jobs').get().n
        await shell.locator('[name=title]').fill('Discarded synthetic new order')
        await shell.locator('.modal-f [data-close]').click();await shell.waitFor({state:'detached'})
        assert.equal(db.prepare('SELECT count(*) n FROM jobs').get().n,before)
        await page.locator('#new-job').click();await select.waitFor()
        const fold=shell.locator('#job-legacy-fields')
        assert.equal(await fold.evaluate(n=>n.open),false)
        assert.equal(await shell.locator('[name=quantities]').isVisible(),false)
        assert.match(await fold.locator('summary').innerText(),/Шелкография/)
        await fold.locator('summary').focus();await fold.locator('summary').press('Enter')
        assert.equal(await fold.evaluate(n=>n.open),true)
      }else{
        assert.equal(await shell.locator('#job-legacy-fields').count(),0)
        assert.equal(await shell.locator('[name=quantities]').isVisible(),true)
      }
      const values={title,quantities:'4 S / 6 M',garment:'Blank 123',due_date:'2027-01-21',assigned_to:'Fixture worker',shipping_address:'Manual delivery destination',notes:'Preserve design note'}
      for(const [name,value] of Object.entries(values))await shell.locator('[name="'+name+'"]').fill(value)
      await shell.locator('[name=decoration]').selectOption('Embroidery')
      await shell.locator('[name=rush]').check()
      if(role==='manager'){
        const fold=shell.locator('#job-legacy-fields')
        assert.match(await fold.locator('summary').innerText(),/Вышивка.*4 S \/ 6 M.*Blank 123/s)
        await fold.locator('summary').focus();await fold.locator('summary').press('Enter')
        assert.equal(await fold.evaluate(n=>n.open),false)
        assert.equal(await shell.locator('[name=garment]').isVisible(),false)
        assert.equal(await shell.locator('#save').getAttribute('class'),'btn ghost')
        assert.match(await shell.locator('#save-and-fill').getAttribute('class'),/primary/)
      }
      const verifyDraft=async()=>{
        for(const [name,value] of Object.entries(values))assert.equal(await shell.locator('[name="'+name+'"]').inputValue(),value,name)
        assert.equal(await shell.locator('[name=decoration]').inputValue(),'Embroidery')
        assert.equal(await shell.locator('[name=rush]').isChecked(),true)
      }
      const details=shell.locator('#job-new-customer')
      await details.locator('summary').click()
      await shell.locator('#job-customer-name').fill(customer)
      await shell.locator('#cancel-new-customer').click()
      assert.equal(await details.evaluate(d=>d.open),false)
      await verifyDraft()
      assert.equal(db.prepare('SELECT COUNT(*) n FROM contacts WHERE name=?').get(customer).n,0)
      await details.locator('summary').click()
      await shell.locator('#job-customer-email').fill('bad@@email')
      await shell.locator('#add-contact').click()
      await shell.locator('#job-customer-message').waitFor()
      // Wait until server rejects the invalid address and the button is available for retry.
      await page.waitForFunction(()=>document.querySelector('#job-customer-message')?.textContent.length>0)
      await verifyDraft()
      assert.equal(db.prepare('SELECT COUNT(*) n FROM contacts WHERE name=?').get(customer).n,0)
      await shell.locator('#job-customer-email').fill(role+'@example.test')
      await shell.locator('#job-customer-company').fill('Fixture company')
      // A realtime board repaint invokes runRouter without closing this dialog.
      await page.evaluate(async()=>{const {runRouter}=await import('/js/core.js');await runRouter()})
      await verifyDraft()
      await shell.locator('#add-contact').click()
      await page.waitForFunction(()=>!document.querySelector('#job-new-customer')?.open)
      const c=db.prepare('SELECT id,name,email,company FROM contacts WHERE name=?').get(customer)
      assert(c);assert.equal(c.company,'Fixture company');assert.equal(await select.inputValue(),String(c.id))
      await verifyDraft()
      assert.equal(await shell.evaluate(n=>n.scrollWidth<=n.clientWidth+1),true,'Dialog overflow')
      await shell.locator('#save').click()
      await page.locator('.ow-identity h2').waitFor()
      assert.match(await page.locator('.ow-identity h2').innerText(),new RegExp(title))
      const job=db.prepare('SELECT * FROM jobs WHERE title=?').get(title)
      assert(job);assert.equal(job.contact_id,c.id);assert.equal(job.stage,'new')
      assert.equal(job.invoice_id,null);assert.equal(job.estimate_id,null)
      for(const [name,value] of Object.entries(values))assert.equal(job[name],value,name)
      assert.equal(job.rush,1);assert.equal(job.decoration,'Embroidery')
      assert.equal(db.prepare('SELECT COUNT(*) n FROM jobs WHERE title=?').get(title).n,1)
      assert.equal(await page.locator('.ow-next a').count(),1)
      if(role==='manager'){
        assert.equal(await page.locator('.ow a[href="#/jobs/'+job.id+'"]').count(),1)
        await page.locator('.ow-next a').click()
        await page.locator('.ow-sr-capture').waitFor()
        await page.locator('.ow-sr-capture [name=note]').fill('Initial order draft')
        await page.locator('.ow-sr-capture button').click()
        await page.locator('[data-spec-version]').waitFor()
        assert.match(await page.locator('[data-spec-version]').first().innerText(),/Черновик/)
        assert.equal(db.prepare('SELECT stage FROM jobs WHERE id=?').get(job.id).stage,'new')
        // Existing legacy edit form still works without overwriting other job properties.
        await page.locator('.ow-hero-actions a[href="#/jobs/'+job.id+'"]').click()
        await page.locator('#edit').click();await page.getByRole('dialog').locator('[name=notes]').fill('Revised legacy note')
        assert.equal(await page.locator('#job-legacy-fields').count(),0);assert.equal(await page.getByRole('dialog').locator('[name=quantities]').isVisible(),true)
        assert(!await page.locator('#job-new-customer').count())
        await page.getByRole('dialog').locator('#save').click()
        await page.getByRole('dialog').waitFor({state:'detached'})
        assert.equal(db.prepare('SELECT notes FROM jobs WHERE id=?').get(job.id).notes,'Revised legacy note')
        assert.equal(db.prepare('SELECT quantities FROM jobs WHERE id=?').get(job.id).quantities,values.quantities)
      }else{
        assert.equal(await page.locator('#ow-tab-finance').count(),0)
        assert.equal(await page.locator('.ow-hero-actions a[href^="#/contacts/"]').count(),0)
        assert.equal(await page.locator('.ow a[href="#/jobs/'+job.id+'"]').count(),0)
        await page.locator('#ow-tab-revisions').click()
        await page.locator('.ow-sr-header').waitFor()
        assert.equal(await page.locator('.ow-sr-capture').count(),0)
        await page.locator('#ow-tab-overview').click()
        assert.equal(await page.locator('.ow-next a').getAttribute('href'),'#/production/jobs/'+job.id)
        await page.locator('.ow-next a').click()
        await page.locator('.prod-job-heading h2').waitFor()
        assert.equal(await page.locator('.prod-job-heading h2').innerText(),title)
        assert.equal(await page.locator('#prod-apply').count(),0)
      }
      await isolation.waitForIdle()
      assert.deepEqual(errors,[])
      assert.deepEqual(evidence.networkErrors,[])
      assert.deepEqual(evidence.blockedRequests,[])
    }finally{await isolation.close();await context.close()}
  }
  await flow('manager',manager,false)
  await flow('staff',staff,true)
  console.log('Manager desktop and staff mobile: new customer cancel/retry/selection, preserved order draft, created order workspace, allowed next step, manager draft revision, legacy edit, no JS/external traffic.')
}catch(e){console.error(redact(e.stack||e,secrets));process.exitCode=1}
finally{await browser?.close();await server.close();db?.close();control?.close();rmSync(tmp,{recursive:true,force:true})}
