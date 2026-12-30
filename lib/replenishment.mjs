// A snapshot of competing open demands, not a reservation or purchase recommendation.
import {all,get} from './db.mjs'
import {pageOptions} from './paging.mjs'
import {getOpenDemand} from './production-demand.mjs'
import {getPosition} from './inventory.mjs'
import {demandReserved} from './picking-balances.mjs'
const fail=(message,code='replenishment_invalid',status=400)=>{throw Object.assign(Error(message),{code,status})}
const bounded=(rows,max)=>{if(rows.length>max)fail('Narrow the planning scope. Too many records for a complete snapshot.','replenishment_limit',409);return rows}
const plus=(a,b)=>{if(!Number.isSafeInteger(a+b)||b<0)fail('Planning quantity exceeds safe range.','replenishment_limit',409);return a+b}
const id=v=>{if(typeof v!=='string'||! /^[1-9]\d*$/.test(v)||!Number.isSafeInteger(Number(v)))fail('Invalid warehouse identifier.');return Number(v)}
const base=` FROM production_demands d JOIN inventory_variants v ON v.id=d.variant_id JOIN inventory_items i ON i.id=v.item_id
 LEFT JOIN jobs j ON j.id=d.job_id WHERE v.archived=0 AND i.archived=0
 AND (d.kind='stock_replenishment' OR (d.kind='job' AND j.status='active'))
 AND NOT EXISTS(SELECT 1 FROM production_demand_events e WHERE e.demand_id=d.id AND e.action='cancelled')`
export function replenishment(q={}){
 if(Object.keys(q).some(k=>!['page','page_size','q','warehouse_id'].includes(k)))fail('Unsupported planning filter.')
 const search=q.q??'';if(typeof search!=='string'||search.length>120||/[\u0000-\u001f]/.test(search))fail('Invalid search.')
 const selected=q.warehouse_id===undefined?null:id(q.warehouse_id), warehouses=bounded(all('SELECT id,name,code FROM inventory_warehouses WHERE archived=0 ORDER BY code_key,id LIMIT 101'),100)
 if(selected!==null&&!warehouses.some(w=>w.id===selected))fail('Warehouse not found.','replenishment_not_found',404)
 const where=base+' AND (instr(v.sku_key,?)>0 OR instr(i.name_key,?)>0 OR ?=\'\')',args=Array(3).fill(search.toLowerCase().trim())
 const {page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??10}),size=Math.min(20,pageSize)
 const total=get('SELECT count(DISTINCT d.variant_id) n'+where,...args).n
 const variants=all('SELECT DISTINCT v.id variant_id,v.sku,i.name item_name,i.unit,i.precision'+where+' ORDER BY v.sku_key,v.id LIMIT ? OFFSET ?',...args,size,(page-1)*size)
 let countDemands=0
 const rows=variants.map(v=>{
  const totals={stock_requested_minor:0,stock_in_handling_minor:0,stock_reserved_minor:0,stock_replacement_minor:0,stock_remaining_minor:0,purchased_requested_minor:0,manufactured_requested_minor:0,held_requested_minor:0}
  const openStock=[]
  const demands=bounded(all('SELECT d.uid,d.quantity_minor'+base+' AND d.variant_id=? ORDER BY d.id LIMIT 501',v.variant_id),500)
  countDemands+=demands.length;if(countDemands>1000)fail('Narrow the planning scope. Too many requirements for a complete snapshot.','replenishment_limit',409)
  for(const candidate of demands){
   let d
   try{d=getOpenDemand(candidate.uid)}catch(e){if(e.status===409){totals.held_requested_minor=plus(totals.held_requested_minor,candidate.quantity_minor);continue}throw e}
   if(d.source==='from_stock'){
    const h=get('SELECT coalesce(sum(quantity_minor),0) n FROM handling_current WHERE demand_id=?',d.id).n,r=demandReserved(d.id),l=d.replacement_linked_minor
    totals.stock_requested_minor=plus(totals.stock_requested_minor,d.quantity_minor);totals.stock_in_handling_minor=plus(totals.stock_in_handling_minor,h);totals.stock_reserved_minor=plus(totals.stock_reserved_minor,r);totals.stock_replacement_minor=plus(totals.stock_replacement_minor,l)
    const remaining_minor=Math.max(0,d.quantity_minor-h-r-l)
    totals.stock_remaining_minor=plus(totals.stock_remaining_minor,remaining_minor)
    if(remaining_minor)openStock.push({uid:d.uid,number:d.number,job_id:d.job_id,job_number:d.job_number,remaining_minor})
   }else totals[d.source+'_requested_minor']=plus(totals[d.source+'_requested_minor'],d.effective_quantity_minor)
  }
  let available=0,unknown=0,unassigned=0
  const procurement=bounded(all(`SELECT warehouse_id,confirmed,quantity_minor,received_minor FROM procurement_current
    WHERE variant_id=? AND cancelled=0 AND quantity_minor>received_minor LIMIT 1001`,v.variant_id),1000)
  const incoming=new Map()
  for(const p of procurement){
   const rec=incoming.get(p.warehouse_id)||{confirmed_inbound_minor:0,draft_minor:0}
   const field=p.confirmed?'confirmed_inbound_minor':'draft_minor'
   rec[field]=plus(rec[field],p.quantity_minor-p.received_minor);incoming.set(p.warehouse_id,rec)
  }
  const positions=warehouses.map(w=>{
   const p=getPosition({warehouse_id:String(w.id),variant_id:String(v.variant_id)})
   const received=incoming.get(w.id)||{confirmed_inbound_minor:0,draft_minor:0}
   const free=p.known?p.cell_allocated_minor-p.reserved_minor:null
   if(selected===null||w.id===selected){if(p.known){available=plus(available,free);unassigned=plus(unassigned,p.unassigned_minor)}else unknown++}
   return {warehouse_id:w.id,known:p.known,physical_minor:p.quantity_minor,cell_minor:p.cell_allocated_minor,reserved_minor:p.reserved_minor,handling_minor:p.allocated_minor,quarantine_minor:p.quarantined_minor,outbound_minor:p.outbound_transit_minor,inbound_minor:p.inbound_transit_minor,unassigned_minor:p.unassigned_minor,available_minor:free,...received}
  })
  return {...v,...totals,open_stock_count:openStock.length,open_stock_sample:openStock.slice(0,20),positions,available_minor:available,unassigned_minor:unassigned,unknown_warehouses:unknown,
   addressed_gap_minor:Math.max(0,totals.stock_remaining_minor-available)}
 })
 return {rows,warehouses,warehouse_id:selected,total,page,page_size:size,pages:Math.max(1,Math.ceil(total/size)),reserved:false}
}
