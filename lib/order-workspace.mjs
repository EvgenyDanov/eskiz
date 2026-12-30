// Read-only composition of existing job/order records. No schema, enrollment, or quote mutations.
// All database helpers resolve the request's tenant via the existing AsyncLocalStorage gate.
import { all, get, lineQty } from './db.mjs'
import {constructorOrderSource} from './constructor-intake.mjs'
export const WORKSPACE_LIMIT=50
const limit=WORKSPACE_LIMIT
const clip=(v,n=500)=>typeof v==='string'?v.slice(0,n):null
const finite=v=>(typeof v==='string'&&v.trim()!==''||typeof v==='number')&&Number.isFinite(Number(v))?Number(v):null
const parse=(v,fallback)=>{if(typeof v!=='string'||v.length>2_000_000)return fallback;try{return JSON.parse(v)}catch{return fallback}}
const capRows=(rows,key,warnings)=>{if(rows.length>limit)warnings.push(key+'_truncated');return rows.slice(0,limit)}
const fail=(status,message)=>{throw Object.assign(Error(message),{status})}
const sizeEntries=raw=>raw&&typeof raw==='object'&&!Array.isArray(raw)?Object.entries(raw).filter(([k,v])=>k.length<=40&&!['__proto__','prototype','constructor'].includes(k)&&finite(v)>0).map(([k,v])=>[k,Number(v)]):[]
const sizeMap=raw=>Object.fromEntries(sizeEntries(raw).slice(0,100))
const qty=row=>finite(lineQty({sizes:Object.fromEntries(sizeEntries(row?.sizes)),qty:finite(row?.qty??row?.quantity)}))||null
const item=(row,source,warnings)=>{if(sizeEntries(row.sizes).length>100)warnings.push('sizes_truncated');return {description:clip(row.description)||clip(row.garment)||'',garment:clip(row.garment)||null,sizes:sizeMap(row.sizes),qty:qty(row),source,...(source==='job_lines'?Object.fromEntries(['sku','style','color','garment_color','decoration','detail'].filter(k=>typeof row[k]==='string').map(k=>[k,clip(row[k],k==='detail'?2000:200)])):{}),...(source==='job_lines'&&Number.isSafeInteger(row.catalog_variant_id)&&row.catalog_variant_id>0?{catalog_variant_id:row.catalog_variant_id}:{})}}
const jobFields='id,job_number,contact_id,estimate_id,invoice_id,title,status,stage,decoration,garment,quantities,due_date,rush,sizes,line_sizes,assigned_to'
const jobSummary=j=>j?{id:j.id,job_number:clip(j.job_number),title:clip(j.title),status:clip(j.status),stage:clip(j.stage),decoration:clip(j.decoration),garment:clip(j.garment),quantities:clip(j.quantities),due_date:j.due_date,rush:Boolean(j.rush),assigned_to:clip(j.assigned_to),pieces:null}:null
const estimateFields='id,contact_id,estimate_number,status,total,created_at,items'
const shortJob=j=>({id:j.id,job_number:clip(j.job_number),title:clip(j.title),status:clip(j.status),stage:clip(j.stage)})
const statusCount=(rows)=>Object.fromEntries(rows.map(r=>[r.status,r.n]))
export function orderWorkspace(kind,id,{manager=false}={}){
 if(!['job','estimate'].includes(kind)||!Number.isSafeInteger(id)||id<1)fail(400,'Invalid workspace reference.')
 if(kind==='estimate'&&!manager)fail(403,'This needs manager access.')
 const warnings=[]
 const j=kind==='job'?get(`SELECT ${jobFields} FROM jobs WHERE id=?`,id):null
 if(kind==='job'&&!j)fail(404,'Job not found')
 let e=kind==='estimate'?get(`SELECT ${estimateFields} FROM estimates WHERE id=?`,id):j.estimate_id?get(`SELECT ${estimateFields} FROM estimates WHERE id=? AND contact_id=?`,j.estimate_id,j.contact_id):null
 if(kind==='estimate'&&!e)fail(404,'Estimate not found')
 if(j?.estimate_id&&!e)warnings.push('estimate_association_missing')
 const directInvoice=j?.invoice_id?get('SELECT id,estimate_id FROM invoices WHERE id=? AND contact_id=?',j.invoice_id,j.contact_id):null
 const invoiceLinked=Boolean(directInvoice&&(!j.estimate_id||e&&(!directInvoice.estimate_id||directInvoice.estimate_id===e.id)))
 if(j?.invoice_id&&!invoiceLinked)warnings.push('invoice_association_missing')
 const customerId=j?j.contact_id:e.contact_id
 const contact=get('SELECT id,name,company FROM contacts WHERE id=?',customerId??null)
 const linked_jobs=manager&&e?capRows(all('SELECT id,job_number,title,status,stage FROM jobs WHERE estimate_id=? AND contact_id=? ORDER BY id LIMIT ?',e.id,customerId,limit+1),'linked_jobs',warnings).map(shortJob):[]
 let items=[],source='estimate'
 if(j){
  const lines=parse(j.line_sizes,[]), sizes=parse(j.sizes,{})
  if(Array.isArray(lines)&&lines.length){items=lines;source='job_lines'}
  else if(Object.keys(sizeMap(sizes)).length||j.garment||j.quantities){
   // Legacy job fields are actual production inputs, not an inferred estimate line.
   items=[{description:j.garment||j.title,garment:j.garment,sizes}];source='job_legacy'
   if(!Object.keys(sizeMap(sizes)).length)warnings.push('legacy_quantity_unstructured')
  } else if(e){items=parse(e.items,[]);source='estimate_reference';warnings.push('estimate_items_not_production_plan')}
 } else items=parse(e.items,[])
 if(!Array.isArray(items)){items=[];warnings.push('items_unavailable')}
 items=capRows(items,'items',warnings).filter(row=>row&&typeof row==='object'&&!Array.isArray(row)).map(row=>item(row,source,warnings))
 if(!items.length)warnings.push('items_unavailable')
 const job=jobSummary(j)
 if(job){const lines=parse(j.line_sizes,[]);const quantities=Array.isArray(lines)&&lines.length?lines.map(x=>qty(x)):sizeEntries(parse(j.sizes,{})).map(([,v])=>v);const count=quantities.reduce((a,b)=>a+(Number(b)||0),0);job.pieces=count>0?count:null}
 let artwork=null,tasks=null,purchasing=null,finance=null,shipments=[],events=[]
 if(j){
  // Only metadata, never disk names, signed shares, Drive paths, composition/spec payloads, or confidential notes.
  const proofs=capRows(all('SELECT id,version,status,purpose,original_name,created_at FROM art_versions WHERE job_id=? ORDER BY version DESC,id DESC LIMIT ?',j.id,limit+1),'proofs',warnings).map(a=>({...a,original_name:clip(a.original_name)}))
  const files=capRows(all('SELECT id,role,original_name,mime,size,created_at FROM art_assets WHERE job_id=? ORDER BY id DESC LIMIT ?',j.id,limit+1),'files',warnings).map(a=>({...a,original_name:clip(a.original_name)}))
  const release=get('SELECT id,reviewed_at,revoked_at FROM art_releases WHERE job_id=? ORDER BY id DESC LIMIT 1',j.id)
  artwork={proofs,files,release:release?{id:release.id,status:release.revoked_at?'revoked':'recorded',created_at:release.reviewed_at}:null}
  // Recorded release != current technical readiness; the existing artwork screen owns that decision.
  const counts=statusCount(all('SELECT status,COUNT(*) n FROM production_tasks WHERE job_id=? GROUP BY status',j.id))
  tasks={enrolled:Boolean(get('SELECT 1 FROM production_jobs WHERE job_id=?',j.id)),total:Object.values(counts).reduce((a,b)=>a+b,0),by_status:counts,
   rows:capRows(all('SELECT id,title,department,stage,status,assigned_id FROM production_tasks WHERE job_id=? ORDER BY position,id LIMIT ?',j.id,limit+1),'tasks',warnings).map(t=>({...t,title:clip(t.title),department:clip(t.department)}))}
  if(manager){
   const totals=get(`SELECT (SELECT COUNT(*) FROM purchase_orders WHERE job_id=?) total,COALESCE(SUM(l.qty_ordered),0) ordered,COALESCE(SUM(l.qty_received),0) received FROM po_lines l JOIN purchase_orders p ON p.id=l.po_id WHERE p.job_id=? AND p.status!='cancelled'`,j.id,j.id)
   purchasing={...totals,scope:'recorded_po_lines',rows:capRows(all(`SELECT p.id,p.po_number,p.supplier,p.status,COALESCE(SUM(l.qty_ordered),0) ordered,COALESCE(SUM(l.qty_received),0) received FROM purchase_orders p LEFT JOIN po_lines l ON l.po_id=p.id WHERE p.job_id=? GROUP BY p.id ORDER BY p.id DESC LIMIT ?`,j.id,limit+1),'purchasing',warnings).map(p=>({...p,po_number:clip(p.po_number),supplier:clip(p.supplier)}))}
  }
  events=capRows(all('SELECT id,actor,action,created_at FROM production_events WHERE job_id=? ORDER BY id DESC LIMIT ?',j.id,limit+1),'events',warnings).map(r=>({...r,source:'production',actor:clip(r.actor),action:clip(r.action)}))
 }else if(manager&&e){
  artwork={proofs:capRows(all('SELECT id,version,status,purpose,original_name,created_at FROM art_versions WHERE estimate_id=? AND job_id IS NULL ORDER BY version DESC,id DESC LIMIT ?',e.id,limit+1),'proofs',warnings).map(a=>({...a,original_name:clip(a.original_name)})),files:[],release:null}
 }
 const shippingWhere=j?'(r.job_id=? AND (r.estimate_id IS NULL OR r.estimate_id=?)) OR (r.job_id IS NULL AND r.estimate_id=?)':'r.estimate_id=? AND (r.job_id IS NULL OR EXISTS (SELECT 1 FROM jobs sj WHERE sj.id=r.job_id AND sj.estimate_id=r.estimate_id AND sj.contact_id=?))'
 const shippingParams=j?[j.id,e?.id??null,e?.id??null]:[e.id,customerId]
 shipments=capRows(all(`SELECT r.id,r.kind,r.carrier,r.tracking_number,r.status,r.dispatched_on,r.created_at FROM shipping_records r WHERE ${shippingWhere} ORDER BY r.id DESC LIMIT ?`,...shippingParams,limit+1),'shipments',warnings).map(s=>({...s,carrier:clip(s.carrier),tracking_number:clip(s.tracking_number)}))
 if(shipments.length){
  const ids=shipments.map(r=>r.id), marks=ids.map(()=>'?').join(',')
  const history=all(`SELECT id,actor,action,created_at FROM shipping_events WHERE shipment_id IN (${marks}) ORDER BY id DESC LIMIT ?`,...ids,limit+1).map(r=>({...r,source:'shipment',actor:clip(r.actor),action:clip(r.action)}))
  events=capRows([...events,...history].sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))||b.id-a.id),'events',warnings)
 }
 if(manager){
  // Never join documents across customers. For estimate workspaces, keep all matching invoices separately.
  const invoices=capRows(all('SELECT id,invoice_number,status,amount_due,amount_paid,due_date FROM invoices WHERE contact_id=? AND (estimate_id=? OR id=?) ORDER BY id DESC LIMIT ?',customerId,e?.id??null,invoiceLinked?directInvoice.id:null,limit+1),'invoices',warnings)
  finance={currency:get('SELECT value FROM settings WHERE key=?','currency')?.value||null,estimate_total:e?finite(e.total):null,invoices}
 }
 const invoice=finance?.invoices.find(i=>i.id===j?.invoice_id&&i.status!=='void')||finance?.invoices.find(i=>i.status!=='void')
 const links={job:j?(manager?`#/jobs/${j.id}`:`#/production/jobs/${j.id}`):null,estimate:manager&&e?`#/estimates/${e.id}`:null,production:j?`#/production/jobs/${j.id}`:null,artwork:j?(manager?`#/jobs/${j.id}`:`#/production/jobs/${j.id}`):null,purchasing:manager&&j?'#/purchasing':null,contact:manager&&contact?`#/contacts/${contact.id}`:null,invoice:invoice?`#/invoices/${invoice.id}`:null,packing_slip:j&&!warnings.includes('estimate_association_missing')&&!warnings.includes('invoice_association_missing')?`/api/jobs/${j.id}/packing-slip.pdf`:null}
 return {kind,id,...(manager&&j?{constructor_source:constructorOrderSource(j.id)}:{}),capabilities:{sales:manager,finance:manager,production:Boolean(j),purchasing:manager&&Boolean(j),documents:manager||Boolean(j)},job,estimate:manager&&e?{id:e.id,estimate_number:clip(e.estimate_number),status:clip(e.status),created_at:e.created_at,total:finite(e.total)}:null,contact:contact?{id:contact.id,name:clip(contact.name),company:clip(contact.company)}:null,items,linked_jobs,artwork,tasks,purchasing,finance,shipments,events,links,warnings:[...new Set(warnings)],limits:{rows:limit}}
}
