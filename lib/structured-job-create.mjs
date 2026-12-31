/** Explicit creation of a new order with verified physical piece lines; no prices, documents,
 * stock movement, reserve, approval or route launch. Separate from historical POST /api/jobs. */
import {createHash} from 'node:crypto'
import {get,all,run,tx,now,SIZE_KEY} from './db.mjs'
import {createJobRecord} from './job-create.mjs'
import {prepareLineMetadata,TECH_FIELDS} from './job-line-metadata.mjs'
import {postalAddress} from './addresses.mjs'
const own=(o,k)=>Object.hasOwn(o,k)
const record=o=>!!o&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o))
const fail=(status,code,message)=>{throw Object.assign(Error(message),{status,code,expose:true})}
const invalid=message=>fail(400,'structured_job_invalid',message)
const boundedText=(v,k,max,multiline=false)=>{
 if(typeof v!=='string'||v.length>max||(multiline?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/:/[\u0000-\u001f\u007f]/).test(v))invalid('Invalid '+k+'.')
 return v.trim()
}
const safeDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d
// Shared exact validation for the minimal editable portion of a structured order.
export function normalizeStructuredJobDraftHeader(b){
 const title=boundedText(b.title,'title',300);if(!title)invalid('Enter an order title.')
 const due_date=b.due_date==null||b.due_date===''?null:b.due_date
 if(due_date!==null&&!safeDate(due_date))fail(400,'invalid_date','Due date must be a real date, as YYYY-MM-DD.')
 const notes=own(b,'notes')?boundedText(b.notes,'notes',10000,true):''
 return {title,due_date,notes}
}
const headerKeys=['request_id','contact_id','title','due_date','notes','assigned_to','rush','shipping_address','decoration','line_sizes']
const rowKeys=['description','garment','sizes','catalog_variant_id',...Object.keys(TECH_FIELDS)]
function normalize(b){
 if(!record(b)||Object.keys(b).some(k=>!headerKeys.includes(k)))invalid('Unknown structured order field.')
 if(typeof b.request_id!=='string'||!/^[A-Za-z0-9._:-]{16,120}$/.test(b.request_id))invalid('A stable creation request ID is required.')
 if(!Number.isSafeInteger(b.contact_id)||b.contact_id<1)invalid('Choose a customer.')
 const {title,due_date:due,notes}=normalizeStructuredJobDraftHeader(b)
 if(own(b,'rush')&&typeof b.rush!=='boolean')invalid('Rush must be true or false.')
 const assigned_to=own(b,'assigned_to')?boundedText(b.assigned_to,'assigned to',200):''
 const decoration=own(b,'decoration')?boundedText(b.decoration,'decoration',120):''
 const shipping_address=own(b,'shipping_address')?postalAddress(b.shipping_address,'Shipping address'):null
 if(!Array.isArray(b.line_sizes)||b.line_sizes.length<1||b.line_sizes.length>50)invalid('Add 1–50 nonempty order lines.')
 let total=0
 const lines=b.line_sizes.map((r,i)=>{
  if(!record(r)||Object.keys(r).some(k=>!rowKeys.includes(k))||!record(r.sizes))invalid('Invalid order line '+(i+1)+'.')
  const keys=Object.keys(r.sizes);if(!keys.length||keys.length>50)invalid('Each line needs 1–50 sizes.')
  const counts=new Map()
  for(const [key,n] of Object.entries(r.sizes)){
   const size=key.trim().toUpperCase()
   if(!SIZE_KEY.test(size)||counts.has(size)||!Number.isSafeInteger(n)||n<1||n>1000000)invalid('Enter distinct valid sizes and positive whole-piece counts.')
   total+=n;if(total>1000000)invalid('Total quantity exceeds 1,000,000 pieces.');counts.set(size,n)
  }
  const sizes=Object.fromEntries([...counts.entries()].sort(([a],[b])=>a.localeCompare(b,'en')))
  const description=own(r,'description')?boundedText(r.description,'description',300):''
  const garment=own(r,'garment')?boundedText(r.garment,'garment',200):''
  const out={description,garment,sizes}
  for(const [k,max] of Object.entries(TECH_FIELDS))if(own(r,k)){
   // Technical text uses the same canonical bounds as the existing line editor.
   out[k]=boundedText(r[k],k,max,k==='detail')
  }
  if(own(r,'catalog_variant_id')){
   if(r.catalog_variant_id!==null&&(!Number.isSafeInteger(r.catalog_variant_id)||r.catalog_variant_id<1))invalid('Invalid catalog variant.')
   out.catalog_variant_id=r.catalog_variant_id
  }
  if(!description&&!garment&&!out.catalog_variant_id)invalid('Give each line a name or select a catalog variant.')
  return out
 })
 return {request_id:b.request_id,contact_id:b.contact_id,title,due_date:due,notes,assigned_to,rush:!!b.rush,shipping_address,decoration,lines}
}
export function structuredJobVariants(q){
 if(typeof q!=='string'||!q.trim()||q.length>120||/[\u0000-\u001f\u007f]/.test(q))invalid('Use a nonempty SKU or catalog search.')
 const key=q.normalize('NFKC').trim().toLowerCase()
 const rows=all(`SELECT v.id,v.sku,v.parameters,i.name AS item_name,i.article FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id
   LEFT JOIN catalog_item_details c ON c.item_id=i.id
   WHERE v.archived=0 AND i.archived=0 AND i.unit='piece' AND i.precision=0 AND COALESCE(c.product_type,'stock')='stock'
     AND (instr(v.sku_key,?)>0 OR instr(i.name_key,?)>0 OR instr(i.article_key,?)>0)
   ORDER BY (v.sku_key=?) DESC,i.name_key,v.sku_key LIMIT 26`,key,key,key,key)
 return {rows:rows.slice(0,25).map(r=>({...r,parameters:JSON.parse(r.parameters)})),truncated:rows.length>25}
}
const lookupVariant=id=>get(`SELECT v.id,v.sku,v.archived AS variant_archived,i.archived AS item_archived,i.unit,i.precision,i.name AS item_name,
 COALESCE(c.product_type,'stock') AS product_type FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id
 LEFT JOIN catalog_item_details c ON c.item_id=i.id WHERE v.id=? AND COALESCE(c.product_type,'stock')='stock'`,id)
export function createStructuredJob(body,actorKey,onCreated=()=>{}){
 if(typeof actorKey!=='string'||!actorKey||actorKey.length>100)fail(403,'structured_job_actor','A signed-in manager or trusted local shop is required.')
 const b=normalize(body),{request_id,...payload}=b,signature=createHash('sha256').update(JSON.stringify(payload)).digest('hex')
 return tx(()=>{
  const receipt=get('SELECT * FROM structured_job_create_receipts WHERE request_id=?',request_id)
  if(receipt){
   if(receipt.actor_key!==actorKey||receipt.request_hash!==signature)fail(409,'structured_job_request_conflict','Creation request belongs to a different order draft.')
   const saved=receipt.job_id==null?null:get('SELECT * FROM jobs WHERE id=? AND job_number=?',receipt.job_id,receipt.job_number)
   if(!saved)fail(409,'structured_job_removed','The earlier order was removed. Use a new request to create another order.')
   return {...saved,replayed:true}
  }
  if(!get('SELECT id FROM contacts WHERE id=?',b.contact_id))fail(404,'contact_not_found','Customer not found.')
  const clean=b.lines.map(r=>{
   let description=r.description,garment=r.garment
   if(r.catalog_variant_id&&!description&&!garment){const v=lookupVariant(r.catalog_variant_id);if(v)description=v.item_name}
   return {description,garment:garment||description.slice(0,200),sizes:r.sizes}
  })
  // Reuse existing exact metadata rules with an empty source. No source_index or old row is accepted.
  const lines=prepareLineMetadata(b.lines,clean,{job:null,rows:[],source:'stored',manager:true,lookupVariant})
  const methods=new Set(lines.map(l=>l.decoration||b.decoration||'')),method=methods.size===1?[...methods][0]:''
  // Per-line techniques are authoritative. Never default an unknown or mixed order to screen printing.
  const decoration=methods.size>1?(methods.has('')?'Технология требует проверки':'Смешанные технологии'):(method||'Технология требует проверки')
  const garmentSet=new Set(lines.map(l=>l.garment).filter(Boolean)),garment=garmentSet.size===1?[...garmentSet][0]:null
  const job=createJobRecord({contactId:b.contact_id,title:b.title,stage:'new',decoration,garment,lines,dueDate:b.due_date,notes:b.notes,assignedTo:b.assigned_to,rush:b.rush,shippingAddress:b.shipping_address})
  run('INSERT INTO structured_job_create_receipts(request_id,actor_key,request_hash,original_job_id,job_id,job_number,created_at) VALUES(?,?,?,?,?,?,?)',request_id,actorKey,signature,job.id,job.id,job.job_number,now())
  onCreated(job) // in the same transaction, after the durable creation receipt
  return {...job,replayed:false}
 })
}
