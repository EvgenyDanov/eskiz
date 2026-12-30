// A personal, bounded projection of current canonical assignments. No notification/event table.
import {personalOpenExecutionSample} from './production-execution.mjs'
import {pendingHandoffSample} from './handling-custody.mjs'
import {listTasks} from './picking.mjs'
import {listTransfers} from './warehouse-transfer.mjs'
const LIMIT=6
const fail=(status,code)=>{throw Object.assign(Error('Personal work inbox unavailable.'),{status,code})}
export function workInbox(ctx,q={}){
 if(!Number.isSafeInteger(ctx.actor?.id)||ctx.actor.id<1||ctx.actor.active!==true)fail(403,'work_inbox_auth')
 if(Object.keys(q).length)fail(400,'work_inbox_invalid')
 // Never pass management mode through: a manager's personal queue is also their own.
 const self={actor:ctx.actor,manager:false,members:[],uploads:ctx.uploads}
 const section=(kind,fn)=>{
  try{const r=fn();return {kind,rows:r.rows,more:r.more===true,available:true}}
  catch(e){if(!e.status)console.warn('Personal work inbox section unavailable:',kind);return {kind,rows:[],more:false,available:false}}
 }
 return {sections:[
  section('route',()=>personalOpenExecutionSample(self,LIMIT)),
  section('picking',()=>{
   const p=listTasks({status:'open',page:'1',page_size:String(LIMIT)},self)
   return {rows:p.rows.map(t=>({uid:t.uid,code:t.job_number??null,title:t.item_name,sku:t.sku,quantity_minor:t.reserved_minor,unit:t.unit,precision:t.precision,state:t.can_pick?'ready':'held'})),more:p.total>p.rows.length}
  }),
  section('handoff',()=>pendingHandoffSample(self,LIMIT)),
  section('transfer',()=>{
   const p=listTransfers({status:'in_transit',page:'1',page_size:String(LIMIT)},self)
   return {rows:p.rows.map(t=>({uid:t.uid,code:t.display_code,title:t.item_name,sku:t.sku,quantity_minor:t.remaining_minor,unit:t.unit,precision:t.precision,state:t.can_receive?'awaiting_receipt':'held'})),more:p.total>p.rows.length}
  })
 ],as_of:new Date().toISOString()}
}
