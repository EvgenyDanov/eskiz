import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initLanguage} from '../public/js/i18n.js'
import {setShopFormat} from '../public/js/core.js'
import {renderReadiness} from '../public/js/views/setup-readiness.js'
const fetcher=async path=>{try{const body=readFileSync(new URL('../public'+path,import.meta.url),'utf8');return{ok:true,text:async()=>body}}catch{return{ok:false,text:async()=>''}}}
test('saved evidence is escaped and is never represented as a production readiness certificate',async()=>{
 await initLanguage({language:'ru',fetcher});setShopFormat({currency:'RUB',locale:'ru-RU'})
 const html=renderReadiness({settings:{settings:{shop_name:'<img src=x>',currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow'},members:[{status:'active'},{status:'disabled'}]},catalog:{total:122},warehouses:{rows:[{archived:false}]},positions:{total:7},rules:{current:{revision:1}}})
 assert.match(html,/&lt;img src=x&gt;/);assert.doesNotMatch(html,/<img src=x/)
 assert.match(html,/Активные учётные записи: 1/);assert.match(html,/Активных карточек номенклатуры: 122/)
 assert.match(html,/Учётных позиций остатков: 7/);assert.match(html,/Сохранена редакция правил № 1/)
 assert.match(html,/Адреса хранения и начальные остатки не проверены/)
 assert.match(html,/Цеха, календари и корректность маршрутов не проверены/)
 assert.match(html,/Автоматически не проверяется/)
 assert.doesNotMatch(html,/<progress|100%|Все готово/)
})
test('unavailable, loading, zero counts and archived-only warehouse are distinct',async()=>{
 await initLanguage({language:'en',fetcher})
 const unknown=renderReadiness()
 assert.match(unknown,/Could not check/);assert.doesNotMatch(unknown,/Active catalog cards: 0|No active warehouse found|No saved route rules/)
 const empty=renderReadiness({catalog:{total:0},warehouses:{rows:[{archived:true}]},positions:{total:0},rules:{current:null}})
 assert.match(empty,/Active catalog cards: 0/);assert.match(empty,/No active warehouse found/);assert.match(empty,/No saved route rules/)
 const loading=renderReadiness({loading:true})
 assert.match(loading,/Checking saved records/);assert.match(loading,/aria-busy="true"/);assert.match(loading,/id="sr-refresh" disabled/)
})
