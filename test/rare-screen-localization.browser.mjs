/* Exercise actual previously English-only subsections and dialogs in synthetic organizations.
   Do not replace stored names, technical option values, persisted label strings or prices. */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {makeStatsFixture} from './helpers/production-stats-fixture.mjs'
import {isolateBrowser,redact} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeStatsFixture();let browser
try{
 f.db.prepare("INSERT INTO settings(key,value) VALUES('currency','RUB') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 f.db.prepare("INSERT INTO settings(key,value) VALUES('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const wh=(await f.expect(201,'/inventory/warehouses',{code:'LOC-AUDIT',name:'Locale fixture warehouse'})).warehouse
 const bin=(await f.expect(201,'/storage/locations',{kind:'bin',code:'LOC-1',name:'Locale fixture bin',parent_uid:null,warehouse_id:wh.id})).location
 const demand=(await f.expect(201,'/production-demands/stock',{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:7,source:'purchased',purpose:'Locale fixture purchase'})).demand
 const fixtureName='Custom English matrix <&>'
 const created=(await f.expect(200,'/matrices',{template:'blank',name:fixtureName,description:'User-owned English note',rowLabel:'Quantity',colLabel:'User column'})).matrix
 const rawBefore=await f.expect(200,'/matrices/'+created.id)
 const estimate=f.db.prepare('SELECT id FROM estimates ORDER BY id LIMIT 1').get().id
 browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH,headless:true,chromiumSandbox:false})
 const measurements=[]
 for(const [language,theme,width] of [['ru','dark',1440],['en','light',1440],['ru','light',390]]){
  const context=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500,colorScheme:theme,locale:language==='ru'?'ru-RU':'en-GB',serviceWorkers:'block'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),p=await context.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(redact(e.message,f.secrets)))
  await context.addCookies([{name:'psc_session',value:f.owner.match(/psc_session=([^;]+)/)[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
  await context.addInitScript(({language,theme})=>{localStorage.setItem('eskiz-interface-language',language);localStorage.setItem('psc-theme',theme)},{language,theme})
  const ru=language==='ru',contains=async (locator,rus,eng)=>assert.match(await locator.innerText(),ru?rus:eng)
  const route=async(path,wait)=>{await p.goto(f.server.base+'/#'+path);await p.locator(wait).first().waitFor();await iso.waitForIdle({quietMs:300,timeoutMs:10000});assert.equal(await p.locator('html').getAttribute('lang'),language)}
  const close=async()=>{await p.keyboard.press('Escape');await p.locator('.modal').waitFor({state:'detached'})}
  // Real matrix templates and editor: localized static labels, untouched user-owned data.
  try{
   await route('/matrices','.mx-tpl-card')
   await contains(p.locator('[data-tpl=screen-print] .mx-tpl-name'),/Шелкография/,/Screen Printing/)
   await contains(p.locator('[data-tpl=screen-print] .mx-tpl-meta'),/Количество.*Цвета краски.*от/,/Quantity.*Ink colours.*from/)
   assert.equal(await p.locator('#mx-list').innerText().then(x=>x.includes(fixtureName)),true)
   await route('/matrices/'+created.id,'#mx-count')
   assert.equal(await p.locator('#mx-name').inputValue(),fixtureName)
   assert.equal(await p.locator('#mx-cl').inputValue(),'User column')
   await contains(p.locator('#mx-count'),/Заполнено цен: 0 из/,/Prices entered: 0 of/)
   await p.locator('#mx-paste').click();await p.locator('.modal').waitFor();await contains(p.locator('.modal-b'),/Сохранённая таблица матрицы/,/immediately replaces the saved grid/);await close()
   await p.locator('#mx-del').click();await p.locator('.modal').waitFor();await contains(p.locator('.modal-b'),/не изменятся/,/keep their prices/);await close()
   // Pricing preview cards, full pricebook, real localized table headers and canonical option values.
   const screenInitial=p.waitForRequest(r=>{const u=new URL(r.url());return u.pathname==='/api/pricing/matrix'&&u.searchParams.get('deco')==='Screen Print'&&!u.searchParams.has('chart')})
   await route('/pricing','#pm-result');await screenInitial
   assert.equal(await p.locator('#pm-deco').count(),0,'screen-print preview must not offer other decorations')
   await contains(p.locator('#pm-result .card-h h3'),/Шелкография/,/Screen Print/)
   const screenRecalc=p.waitForRequest(r=>{const u=new URL(r.url());return u.pathname==='/api/pricing/matrix'&&u.searchParams.get('garment')==='17'&&u.searchParams.get('deco')==='Screen Print'})
   await p.locator('#pm-garment').fill('17');await p.locator('#pm-markup').focus();await screenRecalc;await iso.waitForIdle({quietMs:350,timeoutMs:10000})
   await contains(p.locator('#pm-result .card-h h3'),/Шелкография/,/Screen Print/)
   await p.locator('#pm-tabs [data-c=embroidery]').click();await p.locator('#pm-result .pm-price').first().waitFor();await iso.waitForIdle({quietMs:350,timeoutMs:10000})
   await contains(p.locator('#pm-result'),/Подготовка программы вышивки/,/digitizing once per new design/)
   assert.match(await p.locator('#pm-result .pm-table thead th').nth(1).innerText(),/4[\s\u00a0]000/)
   await contains(p.locator('#pm-result .pm-margin').first(),/Вышивка:/,/stitching/)
   if(ru){assert.doesNotMatch(await p.locator('#pm-result').innerText(),/stitch|digitizing|price includes|Change any number/i);if(process.env.PSC_LOCALE_SCREENSHOT&&width===1440)await p.screenshot({path:process.env.PSC_LOCALE_SCREENSHOT,fullPage:true,animations:'disabled'})}
   await p.locator('#pm-tabs [data-c=dtf]').click();await iso.waitForIdle({quietMs:350,timeoutMs:10000});await contains(p.locator('#pm-result'),/за перенос на изделие/,/pressing per piece/)
   const dtfPrice=await p.locator('#pm-result .pm-price').first().innerText()
   await p.locator('#pm-tabs [data-c=book]').click();await p.locator('.pm-in').first().waitFor();await iso.waitForIdle({quietMs:350,timeoutMs:10000})
   const opt=p.locator('#mx-svc option[value="Screen Print"]');assert.equal(await opt.getAttribute('value'),'Screen Print');await contains(opt,/Шелкография/,/Screen Print/)
   assert.match(await p.locator('.pm-in').first().getAttribute('aria-label'),ru?/От 1 шт\., Цветов: 1/:/1\+ pieces, Colors: 1/)
   await contains(p.locator('.pb-svc[data-svc="Screen Print"] h3'),/Шелкография/,/Screen Print/)
   await contains(p.locator('#pb-new-axis option[value=area]'),/Площадь нанесения \(см²\)/,/Printed area \(cm²\)/)
   // Actual quote dialog from estimate editor, not a synthetic standalone component.
   await route('/estimates/'+estimate+'/edit','#quote-calc');await p.locator('#quote-calc').click();await p.locator('#q-deco').waitFor()
   assert.equal(await p.locator('#q-deco').inputValue(),'Screen Print')
   await contains(p.locator('#q-deco option[value="Screen Print"]'),/Шелкография/,/Screen Print/)
   await contains(p.locator('#q-locs option[value=Front]'),/Перед/,/Front/)
   await contains(p.locator('#q-rush option[value="1:0"]'),/Стандартный срок/,/Standard/)
   assert.match(await p.locator('.qv-label').innerText(),ru?/[А-Яа-яЁё]/:/[A-Za-z]/)
   await p.locator('#q-deco').selectOption('DTF Transfer');assert.equal(await p.locator('#q-deco').inputValue(),'DTF Transfer')
   assert.equal(await p.locator('#q-w').inputValue(),'25.4');assert.equal(await p.locator('#q-h').inputValue(),'30.48')
   await contains(p.locator('#q-svc-size'),ru?/\(см\)/:/./, /\(cm\)/)
   await contains(p.locator('.qv-vph'),/25,4 × 30,48 см/,/25,4 × 30,48 cm/)
   const initialQuote=await p.locator('#q-pp').innerText();await p.locator('#q-w').fill('50.8');const widerQuote=await p.locator('#q-pp').innerText();assert.notEqual(initialQuote,widerQuote)
   assert.equal(await p.locator('#q-w').inputValue(),'50.8');await p.locator('#q-deco').selectOption('Patch');await contains(p.locator('#q-svc-patch option[value="3"]'),/7,62/,/7,62/);assert.equal(await p.locator('#q-patch').inputValue(),'3')
   await close()
   // Footer HTML must be translated at open time, after boot's asynchronous locale load.
   await route('/storage/'+bin.uid,'[data-storage-action=rename]');await p.locator('[data-storage-action=rename]').click();await p.locator('.modal').waitFor();await contains(p.locator('.modal-f [data-close]'),/Отмена/,/Cancel/);await contains(p.locator('.modal-f button[type=submit]'),/Сохранить/,/Save/);await close()
   await route('/procurement/demand/'+demand.uid,'[data-procurement-action=create]');await p.locator('[data-procurement-action=create]').click();await p.locator('.modal').waitFor();await contains(p.locator('.modal-f [data-close]'),/Закрыть/,/Close/);await contains(p.locator('.modal-f button[type=submit]'),/Сохранить/,/Save/);await close()
   measurements.push({language,width,dtfPrice,initialQuote,widerQuote});assert.deepEqual(errors,[]);assert.deepEqual(evidence.networkErrors,[]);assert.deepEqual(evidence.blockedRequests,[])
  }finally{await iso.close();await context.close()}
 }
 assert.equal(new Set(measurements.map(x=>x.dtfPrice)).size,1)
 assert.equal(new Set(measurements.map(x=>x.initialQuote)).size,1)
 assert.equal(new Set(measurements.map(x=>x.widerQuote)).size,1)
 assert.deepEqual(await f.expect(200,'/matrices/'+created.id),rawBefore)
 console.log('Rare screen localization: 3 real RU/EN theme/width contexts, prices and canonical select values unchanged',measurements)
}finally{await browser?.close();await f.close()}
