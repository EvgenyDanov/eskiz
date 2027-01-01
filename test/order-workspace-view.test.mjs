import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { initLanguage } from '../public/js/i18n.js'
import { setShopFormat } from '../public/js/core.js'
import { renderOrderWorkspace } from '../public/js/views/order-workspace.js'
const fetcher=async path=>{try {const body=readFileSync(new URL('../public'+path,import.meta.url),'utf8');return{ok:true,text:async()=>body}}catch{return{ok:false,text:async()=>''}}}
const fixture=()=>({kind:'job',id:11,capabilities:{sales:true,finance:true,production:true,purchasing:true,documents:true},job:{id:11,job_number:'JOB-11',title:'<img src=x onerror=alert(1)>',status:'active',stage:'production',decoration:'Screen Print',due_date:'2027-01-05',assigned_to:'Nina',pieces:null},estimate:{id:21,estimate_number:'EST-21',status:'approved'},contact:{id:31,name:'Client <external>',company:'Company & Co'},items:[{description:'T-shirt',sizes:{M:24},qty:24,source:'job_lines'}],artwork:{proofs:[{id:1,version:2,status:'approved'}],files:[{id:2,role:'source',original_name:'<script>filename</script>'}],release:{id:1,status:'recorded'}},tasks:{enrolled:true,total:3,by_status:{done:1,skipped:1,pending:1},rows:[{id:1,title:'Print',department:'Shop',stage:'production',status:'pending'}]},purchasing:{total:1,ordered:24,received:10,rows:[{id:1,po_number:'PO-1',supplier:'Supplier',status:'partial',ordered:24,received:10}]},finance:{currency:'RUB',estimate_total:12345,invoices:[{id:41,invoice_number:'INV-41',status:'partial',amount_due:12345,amount_paid:2000}]},linked_jobs:[],shipments:[],events:[],warnings:[],links:{job:'#/jobs/11',estimate:'#/estimates/21',production:'#/production/jobs/11',artwork:'#/jobs/11',purchasing:'#/purchasing',contact:'#/contacts/31',invoice:'#/invoices/41',packing_slip:'/api/jobs/11/packing-slip.pdf'}})
test('workspace renders real records, separate task outcomes, linked actions, escaped names and all tabs for manager',async()=>{await initLanguage({language:'ru',fetcher});setShopFormat({currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow'});const d=fixture(),html=renderOrderWorkspace(d,'production');assert.match(html,/Карточка заказа/);assert.match(html,/Решено: 2 из 3/);assert.match(html,/Выполнено: 1 · Пропущено: 1/);assert.match(html,/value="2" max="3"/);assert.match(html,/aria-selected="true"[^>]+>Производство/);assert.match(html,/href="#\/jobs\/11"/);assert.match(html,/href="#\/production\/jobs\/11\?receiving=1"/);assert.match(html,/href="#\/invoices\/41"/);assert.match(html,/href="\/api\/jobs\/11\/packing-slip\.pdf"/);assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(html,/<img src=x|<script>filename/);assert.match(html,/Не указано/);assert.match(html,/Запись о допуске не означает/);assert.equal(d.job.pieces,null);assert.equal(d.tasks.total,3)})
test('staff view suppresses finance and sales links even if an unexpected payload contains them',async()=>{await initLanguage({language:'en',fetcher});const d=fixture();d.capabilities={sales:false,finance:false,production:true,purchasing:false,documents:true};d.links.job=d.links.artwork=d.links.production;const html=renderOrderWorkspace(d,'finance');assert.doesNotMatch(html,/ow-tab-finance|ow-panel-finance|INV-41|12345|\/invoices\/41|\/estimates\/21|\/contacts\/31|href="#\/jobs\/11|ow-tab-purchasing/);assert.match(html,/href="#\/production\/jobs\/11"/);assert.match(html,/href="\/api\/jobs\/11\/packing-slip\.pdf"/);assert.match(html,/id="ow-tab-overview"[^>]*aria-selected="true"/);assert.doesNotMatch(html,/Contact <external>/)})
test('estimate workspace links distinct production jobs, no inferred quantities or unauthorized raw routes',async()=>{const d=fixture();d.kind='estimate';d.id=21;d.job=null;d.capabilities.production=false;d.capabilities.purchasing=false;d.items=[{description:'Reference',qty:null,source:'estimate_reference'}];d.linked_jobs=[{id:11,job_number:'JOB-11',title:'A',stage:'production'},{id:12,job_number:'JOB-12',title:'B',stage:'shipping'}];d.tasks=null;d.links={estimate:'#/estimates/21',contact:'javascript:alert(1)',packing_slip:'https://foreign.example/secret'};const html=renderOrderWorkspace(d);assert.match(html,/href="#\/work-order\/job\/11"/);assert.match(html,/href="#\/work-order\/job\/12"/);assert.match(html,/Estimate reference only/);assert.match(html,/Not recorded/);assert.doesNotMatch(html,/href="javascript:|foreign\.example|ow-tab-production|ow-tab-purchasing|\/api\/jobs\/11\/packing-slip/);assert.equal(d.job,null)})

test('one recommended next step, stage-aware and not an approval gate',async()=>{
  await initLanguage({language:'ru',fetcher})
  const d=fixture()
  d.job.stage='new';d.artwork.proofs=[];d.tasks.enrolled=false
  const html=renderOrderWorkspace(d)
  const next=html.match(/<div class="ow-action-grid ow-next">([\s\S]*?)<\/div>/)?.[1]||''
  assert.equal((next.match(/<a /g)||[]).length,1)
  assert.match(next,/href="#\/work-order\/job\/11\?tab=revisions"/)
  assert.equal((html.match(/href="#\/jobs\/11"/g)||[]).length,1)
  assert.match(html,/Сохранение черновика не означает согласование заказа/)
  d.job.stage='shipping';assert.match(renderOrderWorkspace(d),/ow-next"><a[^>]+href="#\/production\/jobs\/11\?shipping=1"/)
  d.job.stage='complete';assert.match(renderOrderWorkspace(d),/ow-next"><a[^>]+href="#\/work-order\/job\/11\?tab=documents"/)
  d.job.stage='new';d.capabilities.sales=false;d.capabilities.finance=false;d.capabilities.purchasing=false
  const staff=renderOrderWorkspace(d)
  assert.match(staff,/ow-next"><a[^>]+href="#\/production\/jobs\/11"/)
  assert.doesNotMatch(staff,/ow-next"><a[^>]+tab=revisions|href="#\/jobs\/11"/)
})

test('history retains each source in record order, does not invent time, translates known codes and escapes historical text',async()=>{
  await initLanguage({language:'ru',fetcher})
  setShopFormat({currency:'RUB',locale:'ru-RU',timezone:'Europe/Moscow'})
  const d=fixture()
  d.events=[
    {source:'shipment',action:'record',actor:'Анна',created_at:'2026-12-30 09:00:00'},
    {source:'production',action:'shipment.record',actor:'Анна',created_at:'2026-12-30 09:00:00'},
    {source:'production',action:'art.changed',actor:'<img src=x>',created_at:'2026-12-29 21:15:00'},
    {source:'production',action:'garments.counted',actor:'Михаил',created_at:'2026-12-29'},
    {source:'production',action:'<script>unknown</script>',actor:'Михаил',created_at:null},
    {source:'production',action:'task.reopen',actor:'Михаил'},
  ]
  const html=renderOrderWorkspace(d,'documents')
  assert.equal((html.match(/class="ow-history-event"/g)||[]).length,6)
  assert.equal((html.match(/class="ow-history-time"/g)||[]).length,3)
  assert.equal((html.match(/<strong>Регистрация<\/strong>/g)||[]).length,2)
  assert.match(html,/12:00/)
  assert.match(html,/00:15/)
  assert.match(html,/Макет изменён/)
  assert.match(html,/Изделия пересчитаны/)
  assert.match(html,/&lt;img src=x&gt;/)
  assert.match(html,/&lt;script&gt;unknown&lt;\/script&gt;/)
  assert.doesNotMatch(html,/<img src=x>|<script>unknown/)
  d.capabilities.documents=false
  assert.doesNotMatch(renderOrderWorkspace(d,'documents'),/ow-history-event|ow-tab-documents/)
})
