import test from 'node:test'
import assert from 'node:assert/strict'
import {validPaykeeperUrl,validatePaykeeperProjection,paykeeperWords} from '../public/custom-workspace/paykeeper-links.js'
import {readFileSync} from 'node:fs'

test('PayKeeper order panel validates links without exposing arbitrary provider redirects',()=>{
 const origin='https://test-123.server.paykeeper.ru',link=origin+'/bill/20140229133742255/'
 assert.equal(validPaykeeperUrl(origin,{origin:true}),true)
 assert.equal(validPaykeeperUrl(origin+'/',{origin:true}),true)
 assert.equal(validPaykeeperUrl(link),true)
 for(const x of ['http://test.server.paykeeper.ru/bill/1/','https://test.server.paykeeper.ru.evil.example/bill/1/','https://test.server.paykeeper.ru@evil.example/bill/1/','https://evil.example/bill/1/',origin+'/bill/1/?x=secret',origin+'/bill/1/#token',origin+'/bill/../bill/1/',origin+':443/bill/1/',origin+'/bill/zero/','javascript:alert(1)']){
  assert.equal(validPaykeeperUrl(x),false,x)
 }
 const ready={enabled:true,state:'ready',invoice_number:'СЧ-4',currency:'RUB',total_minor:12300,proof:'a'.repeat(64)}
 assert.equal(validatePaykeeperProjection(ready),true)
 assert.equal(validatePaykeeperProjection({...ready,currency:'USD'}),false)
 assert.equal(validatePaykeeperProjection({...ready,proof:'bad'}),false)
 assert.equal(validatePaykeeperProjection({...ready,total_minor:0}),false)
 assert.equal(validatePaykeeperProjection({enabled:false}),true)
 assert.equal(validatePaykeeperProjection({enabled:false,history:true,state:'paid',invoice_number:'СЧ-4',currency:'RUB',total_minor:12300}),true)
 const awaiting={enabled:true,history:true,state:'awaiting_payment',invoice_number:'СЧ-4',currency:'RUB',total_minor:12300,link,refresh_available:true}
 assert.equal(validatePaykeeperProjection(awaiting),true)
 assert.equal(validatePaykeeperProjection({...awaiting,link:'https://evil.example/bill/1/'}),false)
 assert.equal(validatePaykeeperProjection({...awaiting,enabled:false}),false)
 assert.equal(validatePaykeeperProjection({...awaiting,state:'paid'}),false)
 assert.equal(validatePaykeeperProjection({...awaiting,state:'not_a_state'}),false)
 assert.deepEqual(Object.keys(paykeeperWords.en).sort(),Object.keys(paykeeperWords.ru).sort())
})
test('PayKeeper display entry points and permission labels are deliberately optional',()=>{
 const src=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
 const legacy=src('public/js/views/order-workspace.js'),desk=src('public/custom-workspace/desk.js'),settings=src('public/js/views/misc.js')
 assert.match(legacy,/data-legacy-paykeeper hidden/)
 assert.match(legacy,/\['owner','manager'\]\.includes\(window\.__me\?\.role\)/)
 assert.match(desk,/me\.capabilities\.some\(g=>g\.id==='finance\.paykeeper\.links'\)/)
 assert.match(settings,/d\.role==='owner'&&me\.can_edit_profile===true\?/ )
 for(const lang of ['ru','en'])for(const key of ['paykeeperLinks','paykeeperLinksHelp','paykeeperPrerequisite','paykeeperNested'])assert.match(src('public/lang/'+lang+'.ini'),new RegExp('^company\\.access\\.'+key+'=','m'))
})
