import test from 'node:test'
import assert from 'node:assert/strict'
import {deskSections,scopeLabel} from '../public/custom-workspace/desk.js'
import {navigationModel,destinationsFor} from '../public/js/shared/workspace-navigation.js'
test('workspace projection contains only actual pilot capabilities and accepted scopes',()=>{
 assert.deepEqual(deskSections([{id:'warehouse.cells.read',scope:'all'},{id:'production.tasks.read',scope:'department'},{id:'finance.read',scope:'all'}]).map(x=>[x.key,x.scope]),[['cells','all'],['tasks','department']])
 assert.deepEqual(deskSections([{id:'warehouse.cells.read',scope:'own'},{id:'production.tasks.read',scope:'own'}]),[])
 assert.equal(scopeLabel('department','ru'),'Назначенные отделы')
 const me={role:'owner',is_owner:true,is_admin:true,can_manage:true,authed:true}
 assert(!destinationsFor(me,true).some(n=>n.href==='/team/roles'))
 const cfg=navigationModel({...me,custom_access_admin:true},true,'pro','/team/roles')
 assert.equal(cfg.section.id,'company')
 assert(cfg.section.items.some(n=>n.href==='/team/departments'))
 assert(cfg.section.items.some(n=>n.href==='/team/workspaces'))
 assert(!cfg.groups.find(g=>g.id==='settings').items.some(n=>n.href==='/team'))
 assert(!destinationsFor({role:'staff',can_manage:false,custom_access_admin:false}).some(n=>n.href.startsWith('/team')))
})
