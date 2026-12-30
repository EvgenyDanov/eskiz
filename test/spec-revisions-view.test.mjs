import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initLanguage} from '../public/js/i18n.js'
import {renderSpecPanel} from '../public/js/views/spec-revisions.js'
import {renderOrderWorkspace} from '../public/js/views/order-workspace.js'
const fetcher=async path=>{try{const body=readFileSync(new URL('../public'+path,import.meta.url),'utf8');return{ok:true,text:async()=>body}}catch{return{ok:false,text:async()=>''}}}
const list={scope:{kind:'job',id:1},capabilities:{write:true,financial:true},latest_id:2,source_hash:'fixture',revisions:[{id:2,number:2,parent_id:1,status:'recorded',created_at:'2027-01-03T08:10:00Z',created_by:'<script>manager</script>',note:'<img src=x onerror=alert(1)>'},{id:1,number:1,parent_id:null,status:'submitted'}]}
const detail={revision:{...list.revisions[0],snapshot:{fields:{title:'Тестовый заказ',notes:'private note'},positions:[{description:'Футболка',qty:5,unit_price:777}],attachments:[{original_name:'print.png',size:10,sha256:'abcdef'}],commercial:{total:7777,currency:'RUB'}}},diff:{whole_order:true,changes:[{path:'/fields/title',before:'Old <test>',after:'New <img>'},{path:'/positions',before:[{description:'Blue',qty:3}],after:[{description:'Red',qty:5,unit_price:999}]},{path:'/fields/notes',before:'private note',after:'new note'},{path:'/commercial',before:{total:8888},after:{total:9999}}]},events:[{action:'approve',actor:'Operator',at:'2027-01-03T08:11:00Z',source:'email',client_name:'Client <test>',client_at:'2027-01-03T08:00:00Z',evidence:'Secret evidence <b>'}]}
const manager={kind:'job',id:1,capabilities:{sales:true,finance:true,production:true}}
const staff={kind:'job',id:1,capabilities:{sales:false,finance:false,production:true}}
test('Russian version compare safely escapes historical user data and shows manual decision evidence',async()=>{
 await initLanguage({language:'ru',fetcher})
 const html=renderSpecPanel(list,detail,manager,{selected:2})
 assert.match(html,/Версии ТЗ/);assert.match(html,/Согласование зафиксировано/)
 assert.match(html,/Версия 1/);assert.match(html,/Версия 2/)
 assert.match(html,/Изменения относительно предыдущей версии/)
 assert.match(html,/Согласование зафиксировано именно/)
 assert.match(html,/нет устойчивых идентификаторов/)
 assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.match(html,/&lt;script&gt;manager&lt;\/script&gt;/)
 assert.match(html,/Secret evidence &lt;b&gt;/);assert.match(html,/Коммерческие данные/)
 assert.match(html,/Сохранить текущий заказ как версию ТЗ/)
 assert.doesNotMatch(html,/<script>|<img src=x|<b>$/)
})
test('staff receives read-only technical history even for accidentally overbroad API data',async()=>{
 await initLanguage({language:'en',fetcher})
 const html=renderSpecPanel(list,detail,staff)
 assert.match(html,/Specification versions/);assert.match(html,/Approval recorded/)
 assert.match(html,/Blue/);assert.match(html,/Red/)
 assert.doesNotMatch(html,/Secret evidence|Client &lt;test&gt;|private note|new note|7,777|8,888|9,999|Commercial data|Unit price|Save current specification|data-spec-submit|ow-sr-decision|ow-sr-capture/)
})
test('only submitted versions expose manual decision form; first version never implies comparison',()=>{
 const first={...detail,revision:{...detail.revision,parent_id:null,status:'draft'}}
 const html=renderSpecPanel(list,first,manager)
 assert.match(html,/First saved version/);assert.match(html,/data-spec-submit/);assert.doesNotMatch(html,/class="ow-sr-decision"/)
 const submitted={...first,revision:{...first.revision,status:'submitted'}}
 const h=renderSpecPanel(list,submitted,manager)
 assert.match(h,/class="ow-sr-decision"/);assert.match(h,/This is not online consent/);assert.match(h,/type="datetime-local" required/)
 const blocked=renderSpecPanel({...list,source_hash:null},first,manager)
 assert.match(blocked,/type="submit" disabled/);assert.match(blocked,/No version can be saved/)
})
test('history tab only on an eligible job or manager estimate',()=>{
 assert.match(renderOrderWorkspace({...staff,job:{id:1}},'revisions'),/id="ow-tab-revisions"[^>]+aria-selected="true"/)
 assert.doesNotMatch(renderOrderWorkspace({...staff,kind:'estimate',job:null},'revisions'),/id="ow-tab-revisions"/)
 assert.match(renderOrderWorkspace({...manager,kind:'estimate',job:null},'revisions'),/id="ow-tab-revisions"/)
})
