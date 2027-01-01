import test from 'node:test'
import assert from 'node:assert/strict'
import {steadyWorkMotion,wireTouchPress} from '../public/js/core.js'

test('motion classification is conservative on production and scanner routes, never an access decision',()=>{
 for(const path of ['/scan','/lookup','/production','/production/jobs/15','/production-execution/mine','/production-execution/x','/inventory','/storage/x','/warehouse-picks/x','/warehouse-transfers/x','/handling-units/x','/handling-groups/x','/handling-transfers/mine','/quarantine/x','/cml-dispatch','/procurement/demand/x','/purchasing','/board','/tv','/run','/move-in'])assert.equal(steadyWorkMotion(path),true,path)
 for(const path of ['/','/modules','/settings','/do/job','/contacts','/work-order/job/1','/invoices','/catalog','/not-production','/inventory-admin',null,7])assert.equal(steadyWorkMotion(path),false,String(path))
})


test('passive touch feedback never clicks, prevents gestures, changes disabled/ARIA or strands a pressed class',()=>{
 const oldDoc=globalThis.document,oldWin=globalThis.window,docEvents=new Map(),winEvents=new Map(),attrs=new Set(),classNames=new Set(),el={
  classList:{add:k=>classNames.add(k),remove:k=>classNames.delete(k)},
  matches:()=>attrs.has('disabled')||attrs.has('aria-disabled'),closest:selector=>selector.includes('[inert]')?(attrs.has('inert')||attrs.has('ancestor-disabled')?el:null):el,
  click:()=>assert.fail('never click'),setAttribute:()=>assert.fail('never change attribute'),removeAttribute:()=>assert.fail('never change attribute')
 }
 const listener=(map,type,fn,opts)=>{assert.equal(opts.passive,true);map.set(type,fn)}
 globalThis.document={hidden:false,addEventListener:(...args)=>listener(docEvents,...args)};globalThis.window={addEventListener:(...args)=>listener(winEvents,...args)}
 const down=(extra={})=>docEvents.get('pointerdown')({target:el,pointerType:'touch',isPrimary:true,pointerId:1,preventDefault:()=>assert.fail('never prevent scroll'),stopPropagation:()=>assert.fail('never stop propagation'),...extra})
 const pressed=()=>classNames.has('motion-touch-pressed')
 try{
  wireTouchPress();down();assert(pressed());docEvents.get('pointerup')({pointerId:1});assert(!pressed())
  down();docEvents.get('pointercancel')({pointerId:1});assert(!pressed())
  down();docEvents.get('lostpointercapture')({pointerId:1});assert(!pressed())
  down();winEvents.get('blur')();assert(!pressed())
  down();docEvents.get('contextmenu')();assert(!pressed())
  down();globalThis.document.hidden=true;docEvents.get('visibilitychange')();assert(!pressed())
  down();down({isPrimary:false,pointerId:2});assert(!pressed(),'multiple fingers clear primary press')
  attrs.add('disabled');down();assert(!pressed());attrs.delete('disabled');attrs.add('aria-disabled');down();assert(!pressed());attrs.delete('aria-disabled');attrs.add('ancestor-disabled');down();assert(!pressed());attrs.delete('ancestor-disabled');attrs.add('inert');down();assert(!pressed());attrs.delete('inert')
  down({pointerType:'mouse'});assert(!pressed());assert.equal(attrs.size,0)
 }finally{if(oldDoc===undefined)delete globalThis.document;else globalThis.document=oldDoc;if(oldWin===undefined)delete globalThis.window;else globalThis.window=oldWin}
})
