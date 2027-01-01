import test from 'node:test'
import assert from 'node:assert/strict'
globalThis.document ??= { querySelector:()=>null, querySelectorAll:()=>[], addEventListener(){}, createElement:()=>({}) }
globalThis.window ??= { addEventListener(){} }
const {newHrefFor}=await import('../public/js/keys.js')
const {createActionsFor}=await import('../public/js/shared/create-actions.js')
test('keyboard creation follows visible order, invoice and quote actions by page, role and edition',()=>{
 const owner={role:'owner',can_manage:true,authed:true},manager={role:'manager',can_manage:true},staff={role:'staff',can_manage:false}
 for(const me of [owner,manager]){
  assert.equal(newHrefFor('/',me),'/do/job')
  assert.equal(newHrefFor('/dashboard',me),'/do/job')
  assert.equal(newHrefFor('/invoices',me),'/invoices/new')
  assert.equal(newHrefFor('#/invoices/42?from=board',me),'/invoices/new')
  assert.equal(newHrefFor('/estimates/42',me),'/do/estimate')
  assert.equal(newHrefFor('/do/estimate',me),'/do/estimate')
  assert.equal(newHrefFor('/do/invoice',me),'/invoices/new')
  assert.equal(newHrefFor('/work-order/estimate/42',me),'/do/estimate')
  assert.equal(newHrefFor('/orders',me),'/do/job')
  assert.equal(newHrefFor('/contacts/42',me),'/contacts?new=1')
  assert.equal(newHrefFor('/catalog/items/42',me),'/catalog?new=1')
  assert.equal(newHrefFor('/automations',me),null)
  assert.equal(newHrefFor('/pipeline',me),null)
  assert.equal(newHrefFor('/',me,'lite'),'/invoices/new')
  assert.equal(newHrefFor('/board',me,'lite'),null)
 }
 assert.equal(newHrefFor('/invoices',staff),null)
 assert.equal(newHrefFor('/catalog',staff),null)
 assert.equal(newHrefFor('/estimates',staff),'/do/estimate')
 assert.equal(newHrefFor('/',staff,'lite'),'/do/estimate','quote-only edition remains usable')
 for(const me of [owner,manager,staff,{role:'worker'},{...owner,authed:false},{}])for(const edition of ['lite','pro']){
  const allowed=new Set(createActionsFor(me,edition).map(a=>a.href.slice(1)))
  for(const path of ['/','/invoices','/estimates','/board','/jobs/1','/orders','/contacts/1','/catalog','/automations','/pipeline','/inventory','/settings','/invoices-malicious']){
   const href=newHrefFor(path,me,edition)
   assert(href===null||allowed.has(href),'shortcut never bypasses the visible Create directory')
  }
 }
})
