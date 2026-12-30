import {createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {manufacturedOutputEvidence} from './production-execution.mjs'
import {getPosition,postDocument,MAX_QUANTITY} from './inventory.mjs'
const fail=(code,message,status=409)=>{throw Object.assign(Error(message),{code,status,expose:true})}
const invalid=()=>fail('manufactured_receipt_invalid','Review the physical quantity and warehouse.',400)
const manager=ctx=>{if(!ctx.manager||!Number.isSafeInteger(ctx.actor?.id)||ctx.actor.id<1)fail('manufactured_receipt_forbidden','Manager access required.',403)}
const positive=x=>Number.isSafeInteger(x)&&x>0
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const reqId=x=>typeof x==='string'&&/^[A-Za-z0-9._:-]{8,128}$/.test(x)
const allowed=(b,keys)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!keys.includes(k)))invalid()}
const fields=['warehouse_id','quantity_minor','reason']
const select=`SELECT r.id,r.quantity_minor,r.warehouse_id,w.name warehouse,r.document_id,r.proven_minor,r.actor,r.reason,r.created_at,
 rev.id reversed_by FROM manufactured_stock_receipts r JOIN inventory_warehouses w ON w.id=r.warehouse_id
 LEFT JOIN inventory_documents rev ON rev.reversal_of=r.document_id`
const present=r=>({...r,number:'INV-'+String(r.document_id).padStart(6,'0')})
function summary(key,ctx){
 const e=manufacturedOutputEvidence(key,ctx),d=e.demand
 const total=get(`SELECT count(*) n,coalesce(sum(r.quantity_minor),0) accepted,coalesce(sum(rev.id IS NOT NULL),0) reversed
 FROM manufactured_stock_receipts r LEFT JOIN inventory_documents rev ON rev.reversal_of=r.document_id WHERE r.demand_id=?`,d.id)
 const history=all(select+' WHERE r.demand_id=? ORDER BY r.id DESC LIMIT 100',d.id).map(present)
 const proven=e.terminal?.completed_minor??0,remaining=Math.max(0,proven-total.accepted)
 const reason=total.reversed?'manufactured_receipt_reversed':e.held_reason?'manufactured_receipt_held':!e.terminal?'manufactured_receipt_terminal':total.n>=1000?'manufactured_receipt_limit':remaining===0?'manufactured_receipt_no_output':null
 // Same SKU unlinked receipts are only a review aid; this never assumes their provenance.
 const unlinked=all(`SELECT i.id document_id,i.created_at,m.warehouse_id,m.warehouse,m.delta_minor quantity_minor,rev.id reversed_by
 FROM inventory_movements m JOIN inventory_documents i ON i.id=m.document_id AND i.kind='receipt'
 LEFT JOIN inventory_documents rev ON rev.reversal_of=i.id
 WHERE m.variant_id=? AND i.created_at>=? AND NOT EXISTS(SELECT 1 FROM manufactured_stock_receipts r WHERE r.document_id=i.id)
 ORDER BY i.id DESC LIMIT 11`,d.variant_id,e.created_at)
 return {...e,accepted_minor:total.accepted,history_total:total.n,history,reversed_count:total.reversed,proven_minor:proven,remaining_minor:remaining,can_receive:reason===null,reason,
  unlinked_receipts:unlinked.slice(0,10),more_unlinked:unlinked.length>10}
}
export function readManufacturedReceipt(key,ctx){manager(ctx);return tx(()=>summary(key,ctx))}
function input(b){
 if(!positive(b.warehouse_id)||!positive(b.quantity_minor)||b.quantity_minor>MAX_QUANTITY||typeof b.reason!=='string'||!b.reason.trim()||b.reason.trim().length>300||/[\u0000-\u001f\u007f]/.test(b.reason))invalid()
 return {warehouse_id:b.warehouse_id,quantity_minor:b.quantity_minor,reason:b.reason.trim()}
}
function candidate(key,b,ctx){
 const s=summary(key,ctx),d=s.demand
 if(!s.can_receive)fail(s.reason,'The route output is not available for a direct stock receipt.')
 if(b.quantity_minor>s.remaining_minor)fail('manufactured_receipt_quantity','Counted stock exceeds unreceived reported output.')
 const p=getPosition({warehouse_id:String(b.warehouse_id),variant_id:String(d.variant_id)})
 if(!p.known||p.warehouse_archived||p.item_archived||p.variant_archived)fail('manufactured_receipt_position','Choose an active warehouse with a verified stock position.')
 if(p.quantity_minor+b.quantity_minor+p.inbound_transit_minor>MAX_QUANTITY)fail('manufactured_receipt_quantity','Stock quantity exceeds the warehouse balance limit.')
 const review={key,plan_sha256:s.plan_sha256,terminal:s.terminal,accepted_minor:s.accepted_minor,history_total:s.history_total,
  unlinked_receipts:s.unlinked_receipts,more_unlinked:s.more_unlinked,warehouse_id:p.warehouse_id,stock_revision:p.revision,physical_before:p.quantity_minor,physical_after:p.quantity_minor+b.quantity_minor,variant_id:d.variant_id,unit:d.unit,precision:d.precision,...b}
 return {summary:s,position:p,input:b,preview_sha256:hash(review),physical_after:review.physical_after}
}
export function previewManufacturedReceipt(key,b,ctx){manager(ctx);allowed(b,fields);return tx(()=>candidate(key,input(b),ctx))}
export function confirmManufacturedReceipt(key,b,ctx){
 manager(ctx);allowed(b,[...fields,'request_id','preview_sha256','attested_not_received'])
 if(!reqId(b.request_id)||!digest(b.preview_sha256)||b.attested_not_received!==true)invalid()
 const normalized=input(b),signature=hash({key,input:normalized,preview_sha256:b.preview_sha256,attested_not_received:true,actor:ctx.actor.id})
 return tx(()=>{
  const prior=get('SELECT r.*,d.uid demand_uid FROM manufactured_stock_receipts r JOIN production_demands d ON d.id=r.demand_id WHERE r.request_id=?',b.request_id)
  if(prior){
   if(prior.demand_uid!==key||prior.request_sha256!==signature)fail('manufactured_receipt_request_conflict','Request identifier already used.')
   return {receipt:present(get(select+' WHERE r.id=?',prior.id)),replayed:true}
  }
  const c=candidate(key,normalized,ctx),s=c.summary,d=s.demand
  if(c.preview_sha256!==b.preview_sha256)fail('manufactured_receipt_stale','The route output, receipt history or warehouse changed. Review again.')
  const stock=postDocument({kind:'receipt',reason:d.number+' · '+normalized.reason,request_id:'manufactured-output:'+hash({key,request_id:b.request_id}),lines:[{warehouse_id:normalized.warehouse_id,variant_id:d.variant_id,quantity_minor:normalized.quantity_minor,revision:c.position.revision}]},ctx.actor)
  if(stock.replayed)fail('manufactured_receipt_request_conflict','A separate stock movement already uses this identifier.')
  const id=Number(run(`INSERT INTO manufactured_stock_receipts(demand_id,plan_id,terminal_task_id,terminal_revision,proven_minor,warehouse_id,quantity_minor,document_id,
    actor_id,actor,reason,attested_not_received,created_at,review_sha256,request_id,request_sha256) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,d.id,s.plan_id,s.terminal.task_id,s.terminal.revision,s.proven_minor,normalized.warehouse_id,normalized.quantity_minor,stock.document.id,ctx.actor.id,String(ctx.actor.name||'Shop operator').slice(0,160),normalized.reason,1,now(),b.preview_sha256,b.request_id,signature).lastInsertRowid)
  return {receipt:present(get(select+' WHERE r.id=?',id)),replayed:false}
 })
}
