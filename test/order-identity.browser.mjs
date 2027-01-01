import assert from 'node:assert/strict'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {makeIdentityFixture} from './helpers/order-identity-fixture.mjs'
import QRCode from 'qrcode'
import {isolateBrowser} from './browser/isolation.mjs'
const {chromium}=await import(pathToFileURL(process.env.PSC_PLAYWRIGHT_MODULE).href)
const f=await makeIdentityFixture('https://eskiz.example.com'),browser=await chromium.launch({executablePath:process.env.PSC_CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const screenshots=process.env.PSC_ORDER_IDENTITY_SCREENSHOTS;if(screenshots)mkdirSync(screenshots,{recursive:true})
function decode(path,expected,compressedWidth,occlude=false){
 if(!process.env.PSC_ORDER_QR_ZBAR)return
 const r=spawnSync(process.env.PSC_ORDER_QR_ZBAR,[fileURLToPath(new URL('./helpers/decode-order-qr.py',import.meta.url)),path,...(compressedWidth?[String(compressedWidth)]:[]),...(occlude?['occlude']:[])],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout),expected)
}
try{
 for(const [lang,theme,mobile,publicExpected,origin] of [['ru','light',false,true],['en','dark',true,true],['ru','dark',true,true,'https://xn--e1afmkfd.xn--p1ai:8443'],['ru','dark',true,false]]){
  if(origin||!publicExpected)await f.restart(origin||'')
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',acceptDownloads:true,colorScheme:theme,locale:lang==='ru'?'ru-RU':'en-US'}),evidence={networkErrors:[],blockedRequests:[],mockedWebSockets:[]},iso=await isolateBrowser(context,f.server.base,evidence),page=await context.newPage(),errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  try{
   await context.addCookies([{name:'psc_session',value:f.manager.split('=')[1],url:f.server.base,httpOnly:true,sameSite:'Lax'}])
   await page.addInitScript(({lang,theme})=>{localStorage.setItem('eskiz-interface-language',lang);localStorage.setItem('psc-theme',theme)},{lang,theme})
   await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:f.server.base})
   await page.goto(f.server.base+'/#/do/job');await page.locator('#order-create').waitFor().catch(async err=>{console.error('Order screen did not load:',new URL(page.url()).pathname,await page.locator('#page-title').textContent().catch(()=>''),errors,evidence.blockedRequests,evidence.networkErrors);throw err})
   await page.locator('#job-customer-search').fill('identity-client@example.test')
   await page.locator('#job-customer').selectOption(String(f.contact))
   const title='Synthetic QR '+lang+' '+theme+' '+String(publicExpected)
   await page.locator('[name=title]').fill(title)
   // Both the structured manager create and the no-position full-page legacy draft.
   if(publicExpected){const line=page.locator('[data-oc-line]').first();await line.locator('[data-oc-field=description]').fill('Synthetic shirt');await line.locator('[data-size-name]').fill('M');await line.locator('[data-size-count]').fill('4')}
   await page.locator('#save').click()
   const block=page.locator('[data-order-identity]'),img=block.locator('[data-order-qr-image]');await img.waitFor({state:'visible'})
   const job=f.db.prepare('SELECT * FROM jobs WHERE title=?').get(title);assert(job)
   assert.equal(await page.locator('html').getAttribute('lang'),lang);assert.equal(await page.locator('html').getAttribute('data-theme'),theme)
   assert.equal(await block.locator('[data-qr-scope]').getAttribute('data-qr-scope'),publicExpected?'public':'internal')
   assert.equal(await block.locator('[data-order-qr-image]').count(),1)
   if(publicExpected)assert.equal(await block.locator('[data-qr-scope=internal]').count(),0)
   else assert.match(await block.innerText(),lang==='ru'?/Не отправлять клиенту/:/Do not send it to the customer/)

   const identity=await f.expect(200,'/api/jobs/'+job.id+'/order-identity'),expected=identity.public_url||identity.number,encoded=publicExpected?new URL(expected).origin.toUpperCase()+new URL(expected).pathname:expected
   if(publicExpected){assert.equal(new URL(encoded).href,new URL(expected).href);if(origin)assert.equal(new URL(encoded).origin,origin);else assert.equal(QRCode.create(encoded,{errorCorrectionLevel:'M'}).modules.size,29)}
   assert.equal((await block.locator('.ow-code-number').innerText()).replace(/ /g,''),identity.number)
   assert.equal(await img.getAttribute('src'),identity.qr);await page.waitForFunction(()=>document.querySelector('[data-order-qr-image]')?.naturalWidth>0)
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'page horizontal overflow')
   assert(await block.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'identity card overflow')
   const labelSvg=Buffer.from(identity.qr.split(',')[1],'base64').toString();assert(labelSvg.includes('aria-label="QR · '+identity.number+'"'))
   assert.match(labelSvg,/data-qr-style="rounded"/)
   const geometry=/translate\(([\d.]+) ([\d.]+)\) scale\((\d+)\)/.exec(labelSvg).slice(1).map(Number)
   const medium=QRCode.create(encoded,{errorCorrectionLevel:'M'}).modules,extra=publicExpected?medium:QRCode.create(encoded,{errorCorrectionLevel:'Q'}).modules
   const matrix=extra.size===medium.size?extra:medium
   const points=[]
   for(let r=-4;r<matrix.size+4;r++)for(let col=-4;col<matrix.size+4;col++){
    const inside=r>=0&&col>=0&&r<matrix.size&&col<matrix.size
    points.push({r,col,black:inside&&!!matrix.get(r,col),reserved:inside&&!!matrix.isReserved(r,col)})
   }
   const mismatch=await img.evaluate((el,{geometry:[x,y,m],points})=>{
    const canvas=document.createElement('canvas');canvas.width=el.naturalWidth;canvas.height=el.naturalHeight
    const ctx=canvas.getContext('2d');ctx.drawImage(el,0,0);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data
    const sample=(row,col,dy,dx)=>pixels[(Math.floor(y+(row+4+dy)*m)*canvas.width+Math.floor(x+(col+4+dx)*m))*4]
    return points.filter(p=>{
     const v=sample(p.r,p.col,.5,.5);if(p.black?v>10:v<245)return true
     // Reserved function patterns are still filled square near all four corners.
     if(p.black&&p.reserved)return [[.08,.08],[.08,.92],[.92,.08],[.92,.92]].some(([dy,dx])=>sample(p.r,p.col,dy,dx)>15)
     return false
    }).length
   },{geometry,points})
   assert.equal(mismatch,0,'all matrix centers, full quiet zone and reserved square corners remain exact')

   const stem='qr-'+lang+'-'+theme+(mobile?'-mobile':'-desktop')+(origin?'-punycode-port':'')
   if(screenshots&&publicExpected===true){await page.screenshot({path:join(screenshots,stem+'.png'),animations:'disabled'})}
   if(screenshots&&!publicExpected)await page.screenshot({path:join(screenshots,stem+'-internal.png'),animations:'disabled'})
   await block.locator('[data-copy-order-number]').click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),identity.number)
   // Existing callers without options retain the shared manual-link fallback.
   await page.evaluate(()=>{window.__copyExec=document.execCommand;document.execCommand=()=>false;Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:()=>Promise.reject(Error('Denied synthetic clipboard'))})})
   await block.locator('[data-copy-order-number]').click()
   await page.locator('#copy-fallback').waitFor()
   assert.equal(await page.locator('#copy-fallback').inputValue(),identity.number)
   assert.equal(await page.locator('#copy-fallback').evaluate(e=>e.selectionStart===0&&e.selectionEnd===e.value.length),true)
   await page.keyboard.press('Escape')
   await page.evaluate(()=>{delete navigator.clipboard.writeText;document.execCommand=window.__copyExec;delete window.__copyExec})
   if(publicExpected){await block.locator('[data-copy-order-link]').click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),expected)}else assert.equal(await block.locator('[data-copy-order-link]').count(),0)
   await block.locator('[data-copy-order-qr]').click()
   await page.getByText(publicExpected?(lang==='ru'?'QR с номером скопирован. Вставьте в мессенджер.':'QR image copied. Paste it into your messenger.'):(lang==='ru'?'Служебный QR скопирован. Используйте только внутри ЭСКИЗ.':'Service QR copied. Use it inside Eskiz only.'),{exact:true}).first().waitFor()
   const bytes=await page.evaluate(async()=>{const items=await navigator.clipboard.read(),item=items.find(i=>i.types.includes('image/png'));return Array.from(new Uint8Array(await (await item.getType('image/png')).arrayBuffer()))})
   const copied=Buffer.from(bytes);assert.equal(copied.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert(copied.length>10000)
   const clipboardFile=join(f.dir,stem+'-copied.png');writeFileSync(clipboardFile,copied);decode(clipboardFile,encoded);decode(clipboardFile,encoded,240);decode(clipboardFile,encoded,240,true)
   const pngDownload=page.waitForEvent('download');await block.locator('[data-download-order-png]').click();const dl=await pngDownload,downloadFile=join(f.dir,stem+'-download.png');await dl.saveAs(downloadFile);decode(downloadFile,encoded)
   const svgDownload=page.waitForEvent('download');await block.locator('[data-download-order-svg]').click();const sdl=await svgDownload,svgFile=join(f.dir,stem+'.svg');await sdl.saveAs(svgFile);assert(readFileSync(svgFile,'utf8').includes('aria-label="QR · '+identity.number+'"'))
   // Full graphic copied/downloaded also contains readable order number visually below the QR.
   if(screenshots){writeFileSync(join(screenshots,stem+'-label.png'),copied);writeFileSync(join(screenshots,stem+'-label.svg'),labelSvg)}
   const visual=join(f.dir,stem+'-display.png');await img.screenshot({path:visual});decode(visual,encoded)
   // Navigate another tab: identity is still on the same visible workspace, not a fold.
   await page.locator('#ow-tab-production').click();assert(await block.isVisible());assert.equal((await block.locator('.ow-code-number').innerText()).replace(/ /g,''),identity.number)
   // Explicit clipboard failure produces honest fallback, no success toast.
   await page.evaluate(()=>Object.defineProperty(navigator.clipboard,'write',{configurable:true,value:()=>Promise.reject(Error('Denied synthetic clipboard'))}))
   await block.locator('[data-copy-order-qr]').click();assert.match(await block.locator('.ow-code-message').innerText(),lang==='ru'?/Копирование картинки здесь недоступно/:/Image copying is unavailable/)
   assert.deepEqual(errors,[]);await iso.waitForIdle();assert.deepEqual(evidence.blockedRequests,[]);assert.deepEqual(evidence.networkErrors,[])
   console.log('PASS',stem,publicExpected?'public':'internal','saved order, tabs, clipboard image/text, SVG+PNG download, decoder')
  }finally{await iso.close();await context.close()}
 }
}finally{await browser.close();await f.close()}
