// Actual mobile owner source configuration: no catalog-related environment.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser} from './browser/isolation.mjs'
import {OFFICIAL_MODULE_CATALOG} from '../lib/module-catalog.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const dir=mkdtempSync(join(tmpdir(),'pk-catalog-ui-source-')),catalog=join(dir,'catalog.json'),{publicKey,privateKey}=generateKeyPairSync('ed25519'),key=publicKey.export({format:'der',type:'spki'}).toString('base64')
const j=x=>Buffer.from(JSON.stringify(x)),hash=x=>createHash('sha256').update(x).digest('hex'),url='https://catalog.example.test/project/catalog.json'
const a=j({schema:1,id:'paykeeper',version:'1.0.0',core_api:1,adapter:{protocol:'paykeeper-json-v1',freshness_ms:60000,max_invoice_minor:50000,service_name:'Оплата ЭСКИЗ'}})
const payload=j({schema:1,sequence:1,issued_at:new Date(Date.now()-10000).toISOString(),expires_at:new Date(Date.now()+86400000).toISOString(),targets:[{id:'paykeeper',version:'1.0.0',core_api:1,sha256:hash(a),size:a.length}],revoked:[]}),signed=j({payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')})
writeFileSync(catalog,JSON.stringify({'/project/catalog.json':signed.toString('base64'),'/project/modules/paykeeper/1.0.0.json':a.toString('base64')}))
let f,browser,iso
const evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},errors=[],nativeDialogs=[]
try{
 f=await makeStatsFixture({PSC_CATALOG_FIXTURE:catalog},null,[new URL('./helpers/module-catalog-mock.mjs',import.meta.url).href]);browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'ru-RU',serviceWorkers:'block',colorScheme:'dark'});iso=await isolateBrowser(context,f.server.base,evidence);const p=await context.newPage();p.on('pageerror',err=>errors.push(err.message));p.on('dialog',d=>{nativeDialogs.push(d.type());void d.dismiss()});await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}]);await context.addInitScript(()=>{localStorage.setItem('eskiz-interface-language','ru');localStorage.setItem('psc-theme','dark')})
 const shot=async name=>{if(process.env.PSC_PAYKEEPER_SCREEN_DIR){mkdirSync(process.env.PSC_PAYKEEPER_SCREEN_DIR,{recursive:true});await p.screenshot({path:join(process.env.PSC_PAYKEEPER_SCREEN_DIR,name+'.png'),fullPage:true,animations:'disabled'})}}
 const state=async()=>{const r=await f.req('/modules/catalog');assert.equal(r.status,200);return r.body}
 await p.goto(f.server.base+'/#/settings');{const moduleLink=p.locator('.settings-jumps a[href="#/modules"]');await moduleLink.waitFor({state:'attached'});if(!await moduleLink.isVisible())await p.locator('.settings-related summary').click();await moduleLink.click()};await p.getByRole('heading',{name:'Независимый каталог модулей',exact:true}).waitFor()
 const official=p.locator('[data-cat-source=official]');await official.waitFor();assert.equal((await state()).trust.source,'none')
 await official.click();const modal=p.locator('#modal-root');await modal.locator('#yes').waitFor();assert.match(await modal.innerText(),/Отпечаток SHA-256 ключа/)
 assert.ok((await modal.innerText()).includes(OFFICIAL_MODULE_CATALOG.url));await modal.locator('[data-close]').last().click();assert.equal((await state()).trust.source,'none')
 await official.click();await modal.locator('#yes').click();await p.locator('[data-cat=refresh]').waitFor();assert.equal((await state()).trust.source,'official');await shot('catalog-source-official-mobile')
 await p.locator('[data-cat-custom] summary').click();const form=p.locator('[data-cat-source-form]');await form.locator('[name=url]').fill(url);await form.locator('[name=public_key]').fill('YWJj')
 await form.locator('[type=submit]').click();await p.getByText('Адрес, открытый ключ или цифровая подпись не прошли проверку.',{exact:false}).waitFor()
 await form.locator('[name=public_key]').fill(key);await form.locator('[type=submit]').click();await modal.locator('#yes').waitFor()
 assert.ok((await modal.innerText()).includes(hash(publicKey.export({format:'der',type:'spki'}))));assert.ok((await modal.innerText()).includes(url))
 await shot('catalog-source-fingerprint-mobile');await modal.locator('#yes').click();await p.getByText(url,{exact:false}).waitFor();assert.equal((await state()).trust.source,'custom')
 await p.locator('[data-cat=refresh]').click();await p.locator('[data-cat=install][data-ver="1.0.0"]').waitFor();await p.waitForTimeout(400);await p.locator('[data-cat=install][data-ver="1.0.0"]').click();await modal.locator('#yes').click();await p.getByText('Проверенная версия активна',{exact:true}).waitFor();assert.equal((await state()).active_version,'1.0.0')
 await shot('catalog-source-installed-mobile');await p.locator('[data-cat-source=disable]').click();await modal.locator('#yes').click();await p.getByText('Каталог отключён',{exact:true}).waitFor();assert.equal((await state()).mode,'disabled');assert.equal((await state()).adapter_ready,false)
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await iso.waitForIdle();assert.deepEqual(errors,[]);assert.deepEqual(nativeDialogs,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
 console.log('PASS actual mobile RU source settings: official preconfigured, cancel/confirm fingerprint, custom invalid/valid key, signed install, disable without env or browser external calls')
}finally{await iso?.close();await browser?.close();await f?.close();rmSync(dir,{recursive:true,force:true})}
