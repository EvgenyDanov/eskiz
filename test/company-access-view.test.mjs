import {SIZES} from '../public/js/shared/pricing.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {deskSections,deskLayout,scopeLabel,parseOutput,salesOrderDate,salesOrderState,salesOrderUid,buildCustomOrder,CUSTOM_ORDER_SIZES,cellReference,addressLimit,buildAddressCommand,validAssignmentTask,buildAssignment} from '../public/custom-workspace/desk.js'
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
 const a='a'.repeat(8)+'-aaaa-aaaa-aaaa-'+'a'.repeat(12),b='b'.repeat(8)+'-bbbb-bbbb-bbbb-'+'b'.repeat(12);assert.equal(cellReference('https://example.test/#/storage/'+a+'?shop=test'),a);assert.equal(cellReference('#/storage/'+a),a);assert.equal(cellReference('javascript:alert(1)'),null);const v={variant_id:3,precision:3},p=(u,w,available)=>({cell:{uid:u,warehouse_id:w},variant:v,position:{revision:1,quantity_minor:available,available_minor:available},warehouse:{id:w,physical_minor:9000,unassigned_minor:8000}});const addr={kind:'move',variant:v,from:{position:p(a,1,4000)},to:{position:p(b,1,0)},amount:'1,25',reason:'Synthetic',confirmed:true};assert.equal(addressLimit(addr),4000);assert.equal(buildAddressCommand(addr,'synthetic-address').quantity_minor,1250);addr.to.position=p(b,2,0);assert.equal(buildAddressCommand(addr,'synthetic-address'),null);
 const task={demand_uid:a,task_id:3,revision:0,can_assign:true,assigned:false,completed_minor:0,remaining_minor:4,running:false,held:false,assignee:null};assert(validAssignmentTask(task));assert.deepEqual(buildAssignment(task,[{id:7,name:'Worker'}],7,'synthetic-assign'),{action:'assign',assigned_id:7,revision:0,request_id:'synthetic-assign'});assert.equal(buildAssignment({...task,running:true},[{id:7,name:'Worker'}],7,'synthetic-assign'),null);assert.equal(buildAssignment(task,[{id:7,name:'Worker'}],8,'synthetic-assign'),null);assert.deepEqual(deskSections([{id:'production.tasks.assign',scope:'department'}]).map(x=>x.key),['assign-tasks']);assert.equal(deskSections([{id:'production.tasks.assign',scope:'own'}]).length,0);
 const me={role:'owner',is_owner:true,is_admin:true,can_manage:true,authed:true}
 assert(!destinationsFor(me,true).some(n=>n.href==='/team/roles'))
 const cfg=navigationModel({...me,custom_access_admin:true},true,'pro','/team/roles')
 assert.equal(cfg.section.id,'company')
 assert(cfg.section.items.some(n=>n.href==='/team/departments'))
 assert(cfg.section.items.some(n=>n.href==='/team/workspaces'))
 assert(!cfg.groups.find(g=>g.id==='settings').items.some(n=>n.href==='/team'))
 assert(!destinationsFor({role:'staff',can_manage:false,custom_access_admin:false}).some(n=>n.href.startsWith('/team')))
})
