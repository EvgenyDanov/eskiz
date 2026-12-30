import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { createHttpTestServer } from './helpers/http-test-server.mjs'
import { readDemoEmail } from './helpers/demo-credentials.mjs'

test('ЭСКИЗ: видимый бренд, имена экспортов, собственный source offer и закрытый CORS по умолчанию', {timeout:180000}, async () => {
  const root=mkdtempSync(join(tmpdir(),'eskiz-brand-http-')), demo=join(root,'demo')
  const server=await createHttpTestServer()
  const upstream=/PrintShopCRM|pro\.printshopcrm\.com|github\.com\/ColeLundstrom/i
  try {
    const built=spawnSync(process.execPath,['bin/demo.mjs',demo,String(server.port)],{cwd:new URL('..',import.meta.url),encoding:'utf8',timeout:90000})
    assert.equal(built.status,0,built.stderr)
    const env=JSON.parse(readFileSync(join(demo,'demo-env.json'),'utf8'))
    delete env.PSC_BRAND_NAME
    delete env.PSC_SOURCE_URL
    delete env.PSC_CAPTURE_ORIGINS
    Object.assign(env,{PSC_TICK_MS:'3600000'})
    const start=()=>server.start({cwd:demo,env,args:['--no-warnings','--import','./bin/demo-network-guard.mjs','server.mjs']})
    await start()
    const get=path=>fetch(server.base+path)
    const defaultSource='https://github.com/EvgenyDanov/eskiz'
    const pages=['/login','/signup','/docs-api.html','/embed/chat.js','/unsub']
    for(const path of pages){
      const res=await get(path);assert.equal(res.status,200,path)
      const html=await res.text()
      assert.doesNotMatch(html,upstream,path)
      assert.ok(html.includes('class="source-link"'),path)
      assert.ok(html.includes(defaultSource),path)
      if(path==='/embed/chat.js')new Function(html)
      if(path==='/login'||path==='/signup')assert.match(html,/<title>[^<]*ЭСКИЗ<\/title>/)
    }
    const manifest=await (await get('/manifest.json')).json()
    assert.equal(manifest.short_name,'ЭСКИЗ');assert.equal(manifest.start_url,'/#/scan')
    assert.doesNotMatch(JSON.stringify(manifest),upstream)
    const schema=await (await get('/openapi.json')).json()
    assert.match(schema.info.title,/ЭСКИЗ/)
    assert.equal(schema.servers[0].url,'/api/v1')
    assert.equal(schema.paths['/me'].get['x-printshopcrm-scope'],'identity')
    const docs=await (await get('/docs-api.html')).text()
    assert.match(docs,/BASE_URL="http:\/\/127\.0\.0\.1:3333"/)
    const cors=async origin=>{
      const res=await fetch(server.base+'/api/capture',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}})
      assert.equal(res.status,204)
      return res.headers.get('access-control-allow-origin')
    }
    assert.equal(await cors('https://printshopcrm.com'),null)
    assert.equal(await cors('https://www.printshopcrm.com'),null)
    assert.equal(await cors('https://landing.example.test'),null)
    assert.equal(await cors('null'),null)
    const login=await fetch(server.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:readDemoEmail(demo),password:readFileSync(join(demo,'LOGIN.txt'),'utf8').match(/^Password: (.+)$/m)[1].trim()})})
    assert.equal(login.status,200)
    const Cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
    assert.match(Cookie,/psc_session=/)
    const authGet=path=>fetch(server.base+path,{headers:{Cookie}})
    const shell=await (await authGet('/')).text()
    assert.match(shell,/<title>ЭСКИЗ<\/title>/)
    assert.ok(shell.includes(defaultSource));assert.doesNotMatch(shell,upstream)
    for(const [path,name] of [['/api/export/contacts.csv','eskiz-contacts.csv'],['/api/export/all.json','eskiz-export.json'],['/api/export/quickbooks.iif','eskiz-quickbooks.iif']]){
      const res=await authGet(path);assert.equal(res.status,200,path)
      assert.equal(res.headers.get('content-disposition'),`attachment; filename="${name}"`)
      const body=await res.text();assert.ok(body.length>0,path)
      if(path.endsWith('.json'))assert.ok(JSON.parse(body).tables)
      if(path.endsWith('.iif'))assert.match(body,/\teskiz(?:\n|\r?\n)/)
    }
    // A configured same operator's deployment still has its own branding and
    // source URL. Only exact explicit origins receive CORS; no wildcard.
    await server.stop()
    Object.assign(env,{PSC_CAPTURE_ORIGINS:' https://landing.example.test, https://ignored.example.test/path, *, https://name:pass@bad.example.test, file:///tmp, https://query.example.test/?a=1 ',
      PSC_BRAND_NAME:'Тестовый бренд',PSC_SOURCE_URL:'https://git.example.test/eskiz'})
    await start()
    assert.equal(await cors('https://landing.example.test'),'https://landing.example.test')
    for(const origin of ['https://ignored.example.test','https://bad.example.test','https://query.example.test','https://printshopcrm.com','null','*'])assert.equal(await cors(origin),null,origin)
    const override=await (await get('/login')).text()
    assert.match(override,/<title>[^<]*Тестовый бренд<\/title>/)
    assert.ok(override.includes('https://git.example.test/eskiz'))
    const widget=await (await get('/embed/chat.js')).text()
    assert.ok(widget.includes('https://git.example.test/eskiz'))
    assert.doesNotMatch(widget,upstream)
  }finally{
    await server.close()
    rmSync(root,{recursive:true,force:true})
  }
})
