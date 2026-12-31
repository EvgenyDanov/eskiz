import {SIZES} from '../public/js/shared/pricing.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {deskSections,deskLayout,scopeLabel,parseOutput,salesOrderDate,salesOrderState,salesOrderUid,buildCustomOrder,CUSTOM_ORDER_SIZES} from '../public/custom-workspace/desk.js'
import {navigationModel,destinationsFor} from '../public/js/shared/workspace-navigation.js'
test('workspace projection contains only actual pilot capabilities and accepted scopes',()=>{
 assert.deepEqual(deskSections([{id:'warehouse.cells.read',scope:'all'},{id:'production.tasks.read',scope:'department'},{id:'finance.read',scope:'all'}]).map(x=>[x.key,x.scope]),[['cells','all'],['tasks','department']])
 assert.deepEqual(deskSections([{id:'warehouse.cells.read',scope:'own'},{id:'production.tasks.read',scope:'own'}]),[])
 assert.equal(scopeLabel('department','ru'),'Назначенные отделы')
 assert.deepEqual(deskSections([{id:'production.tasks.work',scope:'own'},{id:'production.tasks.read',scope:'all'}]).map(x=>x.key),['my-tasks','tasks'])
 assert.deepEqual(deskSections([{id:'production.tasks.work',scope:'all'}]),[])
 assert.equal(parseOutput('2,015',3,3000),2015);assert.equal(parseOutput('3',0,3),3);for(const v of ['0','-1','1e2','1.2','4','Infinity'])assert.equal(parseOutput(v,0,3),null)
 assert.deepEqual(deskSections([{id:'sales.orders.read',scope:'own'},{id:'sales.orders.read',scope:'invalid'}]).map(x=>x.key),['orders']);assert.equal(salesOrderState('new','stage','ru'),'Новый');assert.equal(salesOrderDate('2026-02-31'),'Не указано');assert.equal(salesOrderDate('2026-12-31'),'31.12.2026');assert(salesOrderUid('a'.repeat(32)));assert(!salesOrderUid('a'.repeat(31)));
 const layout=deskLayout([{id:'sales.orders.read',scope:'own'},{id:'production.tasks.work',scope:'own'}],{order:['production.tasks.work','finance.read','sales.orders.read'],hidden:['sales.orders.read'],start:'sales.orders.read'});assert.deepEqual(layout.visible.map(x=>x.key),['my-tasks']);assert.equal(layout.startKey,'my-tasks');assert.equal(deskLayout([{id:'sales.orders.read',scope:'own'}],{order:['sales.orders.read'],hidden:['sales.orders.read'],start:'sales.orders.read'}).startKey,'profile');
 assert.deepEqual(CUSTOM_ORDER_SIZES,SIZES);const draft={contact:{contact_uid:'a'.repeat(32)},title:'Test',due_date:'2027-01-15',notes:'',lines:[{variant:{id:1,sku:'TEST'},description:'',decoration:'DTF',sizes:[{size:'M',count:'4'},{size:'OSFA',count:'1'}]}]};assert.deepEqual(buildCustomOrder(draft,'synthetic-request-1234').line_sizes[0].sizes,{M:4,OSFA:1});draft.lines[0].sizes.push({size:'M',count:'1'});assert.equal(buildCustomOrder(draft,'synthetic-request-1234'),null);
 const me={role:'owner',is_owner:true,is_admin:true,can_manage:true,authed:true}
 assert(!destinationsFor(me,true).some(n=>n.href==='/team/roles'))
 const cfg=navigationModel({...me,custom_access_admin:true},true,'pro','/team/roles')
 assert.equal(cfg.section.id,'company')
 assert(cfg.section.items.some(n=>n.href==='/team/departments'))
 assert(cfg.section.items.some(n=>n.href==='/team/workspaces'))
 assert(!cfg.groups.find(g=>g.id==='settings').items.some(n=>n.href==='/team'))
 assert(!destinationsFor({role:'staff',can_manage:false,custom_access_admin:false}).some(n=>n.href.startsWith('/team')))
})
