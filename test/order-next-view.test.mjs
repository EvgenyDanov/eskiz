import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initLanguage} from '../public/js/i18n.js'
import {setShopFormat} from '../public/js/core.js'
import {chooseOrderNext,collectOrderEvidence,shouldReviewExact} from '../public/js/views/order-next.js'
const fetcher=async path=>{try {const body=readFileSync(new URL('../public'+path,import.meta.url),'utf8');return{ok:true,text:async()=>body}}catch{return{ok:false,text:async()=>''}}}
const uid='12345678-4321-4123-8123-123456789abc',pickUid='98765432-4321-4123-8123-123456789abc',h='a'.repeat(64)
const order=()=>({kind:'job',id:7,job:{id:7,status:'active',stage:'new'},capabilities:{sales:true,purchasing:true,finance:true},items:[{source:'job_lines',catalog_variant_id:2,qty:5}],tasks:{enrolled:false,total:0},finance:{invoices:[{status:'partial',amount_due:100,amount_paid:20}]}})
const demand=()=>({uid,sku:'TEST',status:'open',spec_material_source_open:true,source:'from_stock',quantity_minor:5000,effective_quantity_minor:5000,precision:3,unit:'kg'})
const evidence=r=>({spec:{latest_id:9,revisions:[{id:9,number:1,hash:h,status:'recorded'}]},candidates:{job_id:7,revision_id:9,spec_sha256:h,positions:[{position_index:0,eligible:false,reason_code:'spec_demand_already_linked',existing_demand_uid:uid}]},demands:{rows:[r],total:1},detail:{[uid]:{execution:{error:404,code:'execution_missing'},picking:{rows:[],total:0}}}})
test('manager next action uses exact source states and never mistakes payment or manual stage for readiness',async()=>{
 await initLanguage({language:'ru',fetcher});setShopFormat({currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow'})
 const d=order(),r=demand(),e=evidence(r)
 assert.match(chooseOrderNext(d,e).hint,/не записано задач сборки/)
 assert.match(chooseOrderNext(d,e).facts.join(' '),/Счетов с записанным остатком: 1/)
 e.detail[uid].picking={rows:[{uid:pickUid,demand_uid:uid,status:'open',source_open:true,picked_minor:0,reserved_minor:5000}],total:1}
 assert.equal(chooseOrderNext(d,e).href,'#/warehouse-picks/'+pickUid)
 e.detail[uid].picking.rows[0]={...e.detail[uid].picking.rows[0],status:'closed',picked_minor:1000,reserved_minor:0}
 assert.match(chooseOrderNext(d,e).hint,/1 кг из потребности 5 кг/)
 e.detail[uid].picking.rows[0].picked_minor=5000
 assert.match(chooseOrderNext(d,e).hint,/маршрут не найден/)
 e.detail[uid].execution={demand:{uid},held_reason:'spec_changed',tasks:[{readiness:{remaining_minor:0}}]}
 assert.match(chooseOrderNext(d,e).hint,/приостановлен/)
 e.detail[uid].execution={demand:{uid},held_reason:null,tasks:[{readiness:{remaining_minor:2}}]}
 d.job.stage='shipping';assert.match(chooseOrderNext(d,e).hint,/остаётся работа/)
 e.detail[uid].execution.tasks[0].readiness.remaining_minor=0
 assert.match(chooseOrderNext(d,e).href,/tab=finance/)
 d.finance.invoices[0].amount_paid=100;assert.match(chooseOrderNext(d,e,{state:'absent',can_create:true}).href,/focus=tracking/)
 assert.match(chooseOrderNext(d,e,{state:'active',can_create:true}).href,/shipping=1/)
 e.demands.rows[0].spec_material_source_open=false
 assert.match(chooseOrderNext(d,e).hint,/основание изменилось/)
 e.candidates={error:409,code:'spec_demand_stale'}
 assert.match(chooseOrderNext(d,e).hint,/не соответствует текущему заказу/)
})
test('purchase, partial evidence, multiple records and staff permission edges do not invent fulfillment',async()=>{
 await initLanguage({language:'en',fetcher})
 const d=order(),r={...demand(),source:'purchased'},e=evidence(r)
 e.detail[uid].procurement={demand:{uid,quantity_minor:5000,received_minor:3000,demand_status:'open'}}
 assert.equal(chooseOrderNext(d,e).href,'#/procurement/demand/'+uid)
 e.detail[uid].procurement.demand.received_minor=5000
 assert.match(chooseOrderNext(d,e).hint,/no released execution route/)
 e.detail[uid].execution={error:404,code:'other'}
 assert.match(chooseOrderNext(d,e).hint,/could not be verified/)
 e.demands.total=50;assert.match(chooseOrderNext(d,e).hint,/not every record/)
 e.demands={error:500};assert.match(chooseOrderNext(d,e).hint,/could not be fully verified/)
 d.capabilities={sales:false,purchasing:false,finance:false};let requested=0
 assert.equal(shouldReviewExact(d),false);assert.equal(chooseOrderNext(d,e),null)
 assert.equal(await collectOrderEvidence(d,()=>{requested++;return{}}),null);assert.equal(requested,0)
})
test('evidence collector is bounded and ignores stale route results',async()=>{
 const d=order(),e=evidence(demand()),calls=[]
 const read=async p=>{calls.push(p);if(p.endsWith('spec-revisions'))return e.spec;if(p.includes('?page_size=25'))return e.demands;if(p.endsWith('material-demands'))return e.candidates;throw Error('unexpected')}
 e.demands.total=40;const result=await collectOrderEvidence(d,read)
 assert.equal(calls.length,3);assert.equal(result.demands.total,40)
 assert.equal(await collectOrderEvidence(d,read,()=>false),null)
})
