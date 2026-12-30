// Import verified initial physical counts only. No catalog creation, adjustment, reservation,
// quarantine, bin allocation, receipt or finance side effects. Ordinary immutable opening ledger
// documents are the only stock writing mechanism.
import {createHash} from 'node:crypto'
import {get,run,tx,now} from './db.mjs'
import {postDocument} from './inventory.mjs'
import {readXlsxRows,XLSX_LIMITS} from './catalog-xlsx-package.mjs'
import {parseMinor} from '../public/js/shared/inventory-quantity.js'
import {OPENING_HEADERS} from './inventory-opening-template.mjs'

const MAX_ROWS=500,MAX_CSV_BYTES=2*1024*1024,CHUNK=100
export const OPENING_IMPORT_LIMITS=Object.freeze({rows:MAX_ROWS,csv_bytes:MAX_CSV_BYTES,xlsx_bytes:XLSX_LIMITS.file_bytes,document_lines:CHUNK})
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const sha=v=>createHash('sha256').update(v).digest('hex')
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const text=v=>String(v??'')
const norm=v=>text(v).normalize('NFKC').trim().toLowerCase()
const headerAliases=new Map(Object.entries({'warehouse_code':'warehouse_code','код склада':'warehouse_code','sku':'sku','код sku':'sku','unit':'unit','единица':'unit','единица измерения':'unit','quantity':'quantity','количество':'quantity','state':'state','состояние':'state'}))
const unitAliases=new Map(Object.entries({piece:'piece','шт':'piece','шт.':'piece','штука':'piece',kg:'kg','кг':'kg',g:'g','г':'g',m:'m','м':'m',cm:'cm','см':'cm',mm:'mm','мм':'mm',l:'l','л':'l',ml:'ml','мл':'ml',m2:'m2','м2':'m2','м²':'m2',cm2:'cm2','см2':'cm2','см²':'cm2',pack:'pack','упак':'pack','упак.':'pack','упаковка':'pack',roll:'roll','рулон':'roll',set:'set','комплект':'set'}))
const states=new Map(Object.entries({counted:'counted','посчитано':'counted','подтверждено':'counted',unknown:'unknown','неизвестно':'unknown','не посчитано':'unknown'}))
const isTextCell=new Set(['s','inlineStr','str'])
const issue=(r,code,severity='error')=>{if(!r.issues.some(i=>i.code===code))r.issues.push({code,severity})}
const blocked=r=>r.issues.some(i=>i.severity==='error')
const validIdentity=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max&&v===v.trim()&&!/[\u0000-\u001f\u007f]/.test(v)
function headerMap(values){
 const names=values.slice()
 while(names.length&&!text(names.at(-1)).trim())names.pop()
 if(names.length!==OPENING_HEADERS.length)return null
 const keys=Array.from(names,n=>headerAliases.get(norm(n)))
 if(keys.some(k=>!k)||new Set(keys).size!==OPENING_HEADERS.length)return null
 return Object.fromEntries(keys.map((k,i)=>[k,i]))
}
// Strict single-line CSV records. No stock template field may contain a newline,
// so malformed/unclosed quotes fail closed instead of silently shifting columns.
function csvLine(line,delimiter){
 const values=[];let value='',quoted=false,closed=false
 for(let i=0;i<line.length;i++){
  const c=line[i]
  if(quoted){if(c==='"'){if(line[i+1]==='"'){value+='"';i++}else{quoted=false;closed=true}}else value+=c}
  else if(c===delimiter){values.push(value);value='';closed=false}
  else if(closed)return null
  else if(c==='"'){if(value!=='')return null;quoted=true}
  else value+=c
  if(values.length>OPENING_HEADERS.length||value.length>2048)return null
 }
 if(quoted)return null
 values.push(value);return values
}
function csvRows(buffer){
 if(buffer.length>MAX_CSV_BYTES)fail('opening_import_limit',413)
 let s
 try{s=new TextDecoder('utf-8',{fatal:true}).decode(buffer).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')}catch{fail('opening_import_format')}
 if(/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s))fail('opening_import_format')
 const lines=s.split('\n');if(lines.length>2502)fail('opening_import_limit',413)
 const options=[';',','].map(delimiter=>({delimiter,header:csvLine(lines[0]||'',delimiter)})).filter(x=>x.header&&headerMap(x.header))
 if(options.length!==1)fail('opening_import_header')
 const {delimiter,header}=options[0],rows=[]
 for(let i=1;i<lines.length;i++){
  if(!lines[i].trim())continue
  const values=csvLine(lines[i],delimiter)
  if(!values||values.length!==OPENING_HEADERS.length)fail('opening_import_format')
  if(values.some(v=>v.trim()))rows.push({row:i+1,values,formulas:[],errors:[],cell_types:[]})
  if(rows.length>MAX_ROWS)fail('opening_import_limit',413)
 }
 return {header,rows}
}
function workbookRows(buffer){
 const book=readXlsxRows(buffer),header=book.rows[0]
 if(!header||header.row!==1||header.formulas.length||header.errors.length)fail('opening_import_header')
 return {header:header.values,rows:book.rows.slice(1).filter(r=>r.values.some(v=>text(v).trim())||r.formulas.length||r.errors.length)}
}
function parseFile(buffer,format){
 if(!Buffer.isBuffer(buffer)||!buffer.length||!['xlsx','csv'].includes(format))fail('opening_import_file')
 const raw=format==='xlsx'?workbookRows(buffer):csvRows(buffer),map=headerMap(raw.header)
 if(!map)fail('opening_import_header')
 if(!raw.rows.length)fail('opening_import_empty')
 if(raw.rows.length>MAX_ROWS)fail('opening_import_limit',413)
 const rows=raw.rows.map(src=>{
  const v=k=>text(src.values[map[k]])
  const row={row:src.row,warehouse_code:v('warehouse_code'),sku:v('sku'),unit_source:v('unit').trim(),quantity_source:v('quantity').trim(),state_source:v('state').trim(),issues:[]}
  row.state=states.get(norm(row.state_source))||null
  row.unit=unitAliases.get(norm(row.unit_source))||null
  if(!validIdentity(row.warehouse_code,80))issue(row,'warehouse_code_invalid')
  if(!validIdentity(row.sku,100))issue(row,'sku_invalid')
  if(!row.unit)issue(row,'unit_invalid')
  if(!row.state)issue(row,'state_invalid')
  if(row.state==='unknown'&&row.quantity_source!=='')issue(row,'unknown_has_quantity')
  if(row.state==='counted'&&!row.quantity_source)issue(row,'quantity_missing')
  const indexes=new Set(Object.values(map))
  if(src.values.some((val,i)=>text(val).trim()&&!indexes.has(i)))issue(row,'extra_column')
  if(src.formulas.length)issue(row,'formula')
  if(src.errors.length)issue(row,'excel_error')
  if(format==='xlsx'){
   for(const k of ['warehouse_code','sku','unit','state'])if(v(k)&&!isTextCell.has(src.cell_types[map[k]]))issue(row,'numeric_identifier')
   if(v('quantity')&&!isTextCell.has(src.cell_types[map.quantity])&&src.cell_types[map.quantity]!=='n')issue(row,'quantity_invalid')
  }
  return row
 })
 const duplicate=new Map()
 for(const r of rows){if(!r.warehouse_code||!r.sku)continue;const key=JSON.stringify([norm(r.warehouse_code),norm(r.sku)]);if(!duplicate.has(key))duplicate.set(key,[]);duplicate.get(key).push(r)}
 for(const group of duplicate.values())if(group.length>1)for(const r of group)issue(r,'duplicate_position')
 return {rows,format,source_sha256:sha(buffer)}
}
function evaluate(parsed,context){
 const hasQuarantine=!!get("SELECT 1 FROM sqlite_master WHERE name='quarantine_current' AND type IN ('view','table')")
 const hasTransfer=!!get("SELECT 1 FROM sqlite_master WHERE name='warehouse_transfer_current' AND type IN ('view','table')")
 for(const r of parsed.rows){
  // Casefold indexes are used only to accelerate an exact original-code match.
  const w=r.warehouse_code?get('SELECT id,code,name,archived,revision FROM inventory_warehouses WHERE code_key=? AND code=?',norm(r.warehouse_code),r.warehouse_code):null
  const v=r.sku?get(`SELECT v.id,v.sku,v.archived,v.revision,i.id item_id,i.name item_name,i.unit,i.precision,i.archived item_archived,i.revision item_revision,
    COALESCE(c.product_type,'stock') product_type
    FROM inventory_variants v JOIN inventory_items i ON i.id=v.item_id LEFT JOIN catalog_item_details c ON c.item_id=i.id
    WHERE v.sku_key=? AND v.sku=?`,norm(r.sku),r.sku):null
  r.warehouse=w??null;r.variant=v??null;r.position=null;r.quantity_minor=null
  if(!w)issue(r,'warehouse_not_found');else if(w.archived)issue(r,'warehouse_archived')
  if(!v)issue(r,'sku_not_found');else{
   if(v.archived||v.item_archived)issue(r,'sku_archived')
   if(v.product_type!=='stock')issue(r,'sku_nonstock')
   if(r.unit!==v.unit)issue(r,'unit_conflict')
   if(r.state==='counted'){r.quantity_minor=parseMinor(r.quantity_source,v.precision);if(r.quantity_minor===null)issue(r,'quantity_invalid')}
  }
  if(w&&v){
   const params=[w.id,v.id]
   r.position=get('SELECT quantity_minor,revision,last_document_id FROM inventory_positions WHERE warehouse_id=? AND variant_id=?',...params)||null
   if(r.position)issue(r,'position_known')
   // Normal DB guards make orphan allocations impossible. If legacy/corrupt data
   // breaks those guards, a bulk opening must not legitimise that orphan history.
   else if(get('SELECT 1 FROM inventory_movements WHERE warehouse_id=? AND variant_id=? LIMIT 1',...params)||
       get('SELECT 1 FROM storage_current WHERE warehouse_id=? AND variant_id=? AND quantity_minor>0 LIMIT 1',...params)||
       get("SELECT 1 FROM handling_current WHERE warehouse_id=? AND variant_id=? AND (state='open' OR quantity_minor>0) LIMIT 1",...params)||
       get('SELECT 1 FROM picking_line_current WHERE warehouse_id=? AND variant_id=? AND reserved_minor>0 LIMIT 1',...params)||
       hasQuarantine&&get('SELECT 1 FROM quarantine_current WHERE warehouse_id=? AND variant_id=? AND quarantined_minor>0 LIMIT 1',...params)||
       hasTransfer&&get('SELECT 1 FROM warehouse_transfer_current WHERE (from_warehouse_id=? OR to_warehouse_id=?) AND variant_id=? AND remaining_minor>0 LIMIT 1',w.id,w.id,v.id))issue(r,'orphan_allocation')
  }
  if(r.state==='unknown'&&!blocked(r))issue(r,'count_unknown','notice')
  r.ready=r.state==='counted'&&!blocked(r)
 }
 const summary={rows:parsed.rows.length,ready:parsed.rows.filter(r=>r.ready).length,zero:parsed.rows.filter(r=>r.ready&&r.quantity_minor===0).length,
  unknown:parsed.rows.filter(r=>!blocked(r)&&r.state==='unknown').length,known:parsed.rows.filter(r=>r.issues.some(i=>i.code==='position_known')).length,blocked:parsed.rows.filter(blocked).length}
 const review_sha256=sha(JSON.stringify(['inventory-opening-v1',context,parsed.format,parsed.source_sha256,parsed.rows]))
 return {review_sha256,source_sha256:parsed.source_sha256,summary,rows:parsed.rows,limits:OPENING_IMPORT_LIMITS}
}
export const reviewOpeningImport=(buffer,format,context)=>evaluate(parseFile(buffer,format),context)
export function commitOpeningImport(buffer,format,context,body,actor){
 if(body.confirmed!=='true'||!uuid.test(text(body.request_id))||!/^[a-f0-9]{64}$/.test(text(body.review_sha256)))fail('opening_import_confirmation')
 const reason=text(body.reason).trim()
 if(!validIdentity(reason,320))fail('opening_import_reason')
 let chosen
 try{chosen=JSON.parse(text(body.selected))}catch{fail('opening_import_selection')}
 if(!Array.isArray(chosen)||!chosen.length||chosen.length>MAX_ROWS||chosen.some(n=>!Number.isSafeInteger(n)||n<2)||new Set(chosen).size!==chosen.length)fail('opening_import_selection')
 chosen.sort((a,b)=>a-b)
 const parsed=parseFile(buffer,format),fingerprint=sha(JSON.stringify([context,parsed.source_sha256,format,body.review_sha256,chosen,reason]))
 return tx(()=>{
  const prior=get('SELECT fingerprint,result FROM inventory_opening_imports WHERE request_id=?',body.request_id)
  if(prior){if(prior.fingerprint!==fingerprint)fail('opening_import_request_conflict',409);return {...JSON.parse(prior.result),replayed:true}}
  const review=evaluate(parsed,context)
  if(review.review_sha256!==body.review_sha256)fail('opening_import_stale',409)
  const map=new Map(review.rows.map(x=>[x.row,x])),rows=chosen.map(n=>map.get(n))
  if(rows.some(r=>!r?.ready||r.position||r.state!=='counted'||r.quantity_minor===null))fail('opening_import_selection',409)
  const documents=[],audit=[],chunks=Math.ceil(rows.length/CHUNK)
  for(let offset=0;offset<rows.length;offset+=CHUNK){
   const part=rows.slice(offset,offset+CHUNK),n=documents.length+1
   const response=postDocument({kind:'opening',reason:'Opening import '+body.request_id+' ['+n+'/'+chunks+']: '+reason,request_id:'opening-import:'+body.request_id+':'+n,lines:part.map(r=>({warehouse_id:r.warehouse.id,variant_id:r.variant.id,quantity_minor:r.quantity_minor,revision:0}))},actor)
   if(response.replayed||!response.document?.id||response.document.lines.length!==part.length)fail('opening_import_request_conflict',409)
   documents.push({id:response.document.id,number:response.document.number,lines:part.length})
   for(const r of part)audit.push({row:r.row,warehouse_code:r.warehouse_code,sku:r.sku,warehouse_id:r.warehouse.id,variant_id:r.variant.id,unit:r.variant.unit,precision:r.variant.precision,quantity_source:r.quantity_source,quantity_minor:r.quantity_minor,document_id:response.document.id})
  }
  const result={request_id:body.request_id,opened:rows.length,zero:rows.filter(r=>r.quantity_minor===0).length,skipped:review.rows.length-rows.length,documents,replayed:false}
  if(Number(run('INSERT INTO inventory_opening_imports(request_id,fingerprint,source_sha256,review_sha256,actor_id,actor,reason,created_at,result,audit_rows) VALUES(?,?,?,?,?,?,?,?,?,?)',body.request_id,fingerprint,parsed.source_sha256,body.review_sha256,actor.id??null,String(actor.name||'Shop operator').slice(0,160),reason,now(),JSON.stringify(result),JSON.stringify(audit)).changes)!==1)throw Error('Missing opening import receipt')
  return result
 })
}
export function openingImportReceipt(id){
 if(!uuid.test(text(id)))fail('opening_import_confirmation')
 const r=get('SELECT request_id,source_sha256,review_sha256,actor_id,actor,reason,created_at,result,audit_rows FROM inventory_opening_imports WHERE request_id=?',id)
 if(!r)fail('opening_import_not_found',404)
 return {...r,result:JSON.parse(r.result),audit_rows:JSON.parse(r.audit_rows)}
}
