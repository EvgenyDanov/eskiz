import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseLanguageIni} from '../public/js/i18n.js'
import {CREATE_ACTIONS,createActionsFor,actionMenuTiles} from '../public/js/shared/create-actions.js'
const owner={role:'owner',can_manage:true,authed:true},manager={role:'manager',can_manage:true,authed:true},staff={role:'staff',can_manage:false,authed:true}
test('Create is a compact create-only directory, role-aware and contextual',()=>{
 const keys=(me,edition)=>createActionsFor(me,edition).map(x=>x.key)
 assert.deepEqual(keys(owner),['newjob','estimate','invoice','customer','catalog','transfer','defect','replenish'])
 assert.deepEqual(keys(manager),keys(owner))
 assert.deepEqual(keys(staff),['newjob','estimate','customer','defect'])
 assert.deepEqual(keys(owner,'lite'),['estimate','invoice','customer'])
 assert.deepEqual(keys({role:'worker',can_manage:false}),[])
 assert.deepEqual(keys({role:'owner',authed:false,can_manage:true}),[])
 assert.equal(new Set(CREATE_ACTIONS.map(x=>x.href)).size,CREATE_ACTIONS.length)
 const home=actionMenuTiles(owner,'pro','#/')
 assert.match(home,/data-create-group="operations">/)
 assert.match(home,/data-create-group="catalog">/)
 const stock=actionMenuTiles(manager,'pro','#/warehouse-transfers')
 assert.match(stock,/data-create-group="operations" open>/)
 assert.match(stock,/data-create-group="catalog">/)
 assert.match(actionMenuTiles(manager,'pro','#/catalog/items/15'),/data-create-group="catalog" open>/)
 assert(!/followups|automations|mockup|studio|conversations|stores|#[^" ]*support/.test(home))
 assert(!actionMenuTiles(staff,'pro').includes('data-create-action="invoice"'))
 for(const lang of ['en','ru']){
   const messages=parseLanguageIni(readFileSync(new URL('../public/lang/'+lang+'.ini',import.meta.url),'utf8'))
   for(const action of CREATE_ACTIONS)assert(messages['create-menu.'+action.key],lang+': '+action.key)
 }
})
