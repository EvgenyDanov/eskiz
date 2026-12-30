// Reviewed create-only MoySklad import. No source file, prices or stock are transmitted elsewhere.
import {createHash} from 'node:crypto'
import {all,get,run,tx,now} from './db.mjs'
import {readXlsxRows,XLSX_LIMITS,previewError} from './catalog-xlsx-package.mjs'
import {createCatalogGroup,createCatalogItem,createCatalogVariant,listCatalogGroups,validateCatalogImportMeta} from './inventory-catalog.mjs'
import {normalizeVariantParameters} from './inventory.mjs'
import {currencyDigits} from '../public/js/shared/pricing.js'

const MAX_ROWS=500,MAX_GROUPS=2000
const sha=v=>createHash('sha256').update(v).digest('hex')
const norm=v=>String(v??'').normalize('NFKC').trim().toLowerCase()
const text=v=>String(v??'').trim()
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const has=(x,key)=>Object.hasOwn(x,key)
const lookup=(obj,key)=>has(obj,key)?obj[key]:undefined
const typeNames={товар:'product',услуга:'service',модификация:'variant'}
const unitMap=Object.fromEntries(Object.entries({piece:['шт','шт.','штука','piece'],kg:['кг','kg'],g:['г','гр','g'],m:['м','m'],cm:['см','cm'],mm:['мм','mm'],l:['л','l'],ml:['мл','ml'],m2:['м2','м²','m2'],cm2:['см2','см²','cm2'],pack:['уп','уп.','упак','упак.','упаковка','pack'],roll:['рулон','roll'],set:['компл','компл.','комплект','set']}).flatMap(([k,arr])=>arr.map(u=>[norm(u),k])))
const barFields={EAN13:'Штрихкод EAN13',EAN8:'Штрихкод EAN8',CODE128:'Штрихкод Code128',UPC:'Штрихкод UPC',GTIN:'Штрихкод GTIN'}
const priceFields=[['sale_minor','Цена: Цена продажи','Валюта (Цена продажи)'],['purchase_minor','Закупочная цена','Валюта (Закупочная цена)'],['minimum_minor','Минимальная цена','Валюта (Минимальная цена)']]
const textTypes=new Set(['s','inlineStr','str'])
const unitPrecision=u=>['piece','pack','set'].includes(u)?0:3
const validStr=(s,max,required=false,multiline=false)=>typeof s==='string'&&(!required||!!s.trim())&&s.normalize('NFKC').trim().length<=max&&!(multiline?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/:/[\u0000-\u001f\u007f]/).test(s)
const issue=(r,code,severity='error')=>{if(!r.issues.some(x=>x.code===code))r.issues.push({code,severity})}
const blocked=r=>r.issues.some(i=>i.severity==='error')
const index=(map,key,row)=>{if(!key)return;if(!map.has(key))map.set(key,[]);map.get(key).push(row)}
const currencies=new Set(Intl.supportedValuesOf('currency'))
const currency=v=>(lookup({руб:'RUB','руб.':'RUB',рубль:'RUB','₽':'RUB','€':'EUR','$':'USD',евро:'EUR',доллар:'USD'},norm(v))||String(v).toUpperCase())
function priceMinor(raw,cur){
 const s=text(raw)
 if(!/^(?:\d{1,15}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,4})(?:[.,]\d{1,4})?$/.test(s))return null
 const [whole,fraction='']=s.replace(/[ \u00a0\u202f]/g,'').replace(',','.').split('.'),digits=currencyDigits(cur)
 if(!Number.isInteger(digits)||digits<0||digits>4||fraction.length>digits)return null
 const n=BigInt(whole)*10n**BigInt(digits)+BigInt(fraction.padEnd(digits,'0')||'0')
 return n<=1000000000000n?Number(n):null
}
const gtinKey=b=>['EAN13','EAN8','UPC','GTIN'].includes(b.type)&&/^\d{8,14}$/.test(b.code)?b.code.padStart(14,'0'):null
function priceMeta(r,getValue){
 const values=priceFields.map(([key,p,c])=>({key,raw:getValue(p),currency:currency(getValue(c))})).filter(x=>x.raw!=='')
 if(!values.length)return undefined
 const cs=new Set(values.map(v=>v.currency))
 if(cs.size!==1||!currencies.has(values[0].currency)){issue(r,'price_reference_only','warning');return undefined}
 const cur=values[0].currency,result={currency:cur,sale_minor:null,purchase_minor:null,minimum_minor:null}
 for(const v of values){const n=priceMinor(v.raw,cur);if(n===null){issue(r,'price_reference_only','warning');return undefined}result[v.key]=n}
 return result
}
function groupParts(r,raw){
 if(!raw)return []
 const parts=raw.split('/').map(text)
 if(parts.length>12||parts.some(s=>!validStr(s,120,true)||['.','..'].includes(norm(s))||/[\\/]/.test(norm(s)))){issue(r,'group_invalid');return []}
 return parts
}
const fieldKey=s=>s.normalize('NFC').trim()
function parseFile(buffer){
 const book=readXlsxRows(buffer),header=book.rows[0]
 if(!header||header.row!==1||header.formulas.length||header.errors.length)throw previewError()
 const columns=new Map(),headers=[]
 for(let i=0;i<book.columns;i++){const name=text(header.values[i]),key=norm(name);if(!name){headers.push('');continue}if(name.length>160||columns.has(key))throw previewError();columns.set(key,i);headers.push(name)}
 for(const k of ['UUID','Тип','Код','Наименование'])if(!columns.has(norm(k)))throw previewError()
 const rows=[], byUuid=new Map(),byCode=new Map(),byExternal=new Map(),byBarcode=new Map(),byGtin=new Map()
 for(const raw of book.rows.slice(1)){
  if(!raw.values.some(x=>text(x))&&!raw.errors.length&&!raw.formulas.length)continue
  if(rows.length>=MAX_ROWS)fail('catalog_write_limit',413)
  const value=k=>text(raw.values[columns.get(norm(k))]),type=lookup(typeNames,norm(value('Тип')))||'unknown'
  const source=Object.fromEntries(headers.map((h,i)=>[h||'#'+(i+1),String(raw.values[i]??'')]).filter(([,v])=>v!==''))
  const r={row:raw.row,type,uuid:value('UUID').toLowerCase(),code:value('Код'),external:value('Внешний код'),name:value('Наименование'),parent_uuid:value('UUID товара модификации').toLowerCase(),parent_code:value('Код товара модификации'),group_path:value('Группы'),unit_source:value('Единица измерения'),issues:[],source,source_hash:sha(JSON.stringify(source))}
  if(type==='unknown')issue(r,'unknown_type')
  if(!uuid.test(r.uuid))issue(r,'invalid_uuid')
  if(!validStr(r.code,type==='variant'?100:80,true))issue(r,'invalid_code')
  if(r.code.normalize('NFKC')!==r.code)issue(r,'normalized_code','warning')
  if(type!=='variant'&&!validStr(r.name,160,true))issue(r,'invalid_name')
  if(r.parent_uuid&&!uuid.test(r.parent_uuid))issue(r,'invalid_parent_uuid')
  if(!validStr(r.parent_code,100)||!validStr(r.external,160))issue(r,'invalid_identifier')
  if(type!=='variant'&&(r.parent_uuid||r.parent_code))issue(r,'unexpected_parent')
  const archive=norm(value('Архивный'))
  r.explicitArchived=['да','1','true'].includes(archive)
  if(r.explicitArchived)issue(r,'archived')
  else if(archive&&!['нет','0','false'].includes(archive))issue(r,'invalid_archive')
  if(headers.some((h,i)=>!h&&text(raw.values[i])))issue(r,'missing_header')
  if(raw.formulas.length)issue(r,'formula_cell')
  if(raw.errors.length)issue(r,'excel_error_cell')
  for(const k of ['UUID','Код','Внешний код','Артикул','UUID товара модификации','Код товара модификации',...Object.values(barFields)])if(value(k)&&!textTypes.has(raw.cell_types[columns.get(norm(k))]))issue(r,'numeric_identifier')
  r.groups=groupParts(r,r.group_path)
  if(type==='product'){
   r.unit=lookup(unitMap,norm(r.unit_source));if(!r.unit)issue(r,'unknown_unit');else r.precision=unitPrecision(r.unit)
  }else if(type==='service'){r.unit='piece';r.precision=0;if(r.unit_source&&norm(r.unit_source)!=='шт'&&norm(r.unit_source)!=='piece')issue(r,'service_unit_reference','warning')}
  const barcodes=Object.entries(barFields).map(([type,k])=>({type,code:value(k)})).filter(b=>b.code)
  const attributes=Object.fromEntries(headers.filter(h=>/^доп\.\s*поле:\s*\S/i.test(h)&&value(h)).map(h=>[fieldKey(h.replace(/^доп\.\s*поле:\s*/i,'')),value(h)]))
  const parameters=Object.fromEntries(headers.filter(h=>/^характеристика:\s*\S/i.test(h)&&value(h)).map(h=>[fieldKey(h.replace(/^характеристика:\s*/i,'')),value(h)]))
  const attrCount=headers.filter(h=>/^доп\.\s*поле:\s*\S/i.test(h)&&value(h)).length,paramCount=headers.filter(h=>/^характеристика:\s*\S/i.test(h)&&value(h)).length
  if(Object.keys(attributes).length!==attrCount||Object.keys(parameters).length!==paramCount)issue(r,'duplicate_fields')
  const meta={catalog_article:value('Артикул'),external_code:r.external,description:value('Описание'),barcodes}
  const prices=priceMeta(r,value);if(prices)meta.prices=prices
  if(type!=='variant')Object.assign(meta,{country:value('Страна'),supplier:value('Поставщик'),vat:value('НДС'),attributes,product_type:type==='service'?'service':'stock'})
  else {r.parameters=parameters;if(!Object.keys(parameters).length)issue(r,'missing_characteristics');try{r.parameter_key=normalizeVariantParameters(parameters).key}catch{issue(r,'invalid_characteristics')}}
  try{r.barcodeKeys=validateCatalogImportMeta({barcodes},false).barcodes||[]}catch{issue(r,'invalid_barcode');r.barcodeKeys=[]}
  try{validateCatalogImportMeta(meta,type!=='variant')}catch(e){issue(r,e.code==='catalog_barcode'||e.code==='catalog_barcode_duplicate'?'invalid_barcode':'invalid_metadata')}
  r.meta=meta
  const supported=new Set(['UUID','Тип','Код','Наименование','Внешний код','Артикул','Единица измерения','Группы','Архивный','UUID товара модификации','Код товара модификации','Описание',...Object.values(barFields),...priceFields.flatMap(([,p,c])=>[p,c]),...(type!=='variant'?['Страна','Поставщик','НДС']:[])].map(norm))
  if(headers.some(h=>value(h)&&!supported.has(norm(h))&&!(type==='variant'?/^характеристика:\s*\S/i:/^доп\.\s*поле:\s*\S/i).test(h)))issue(r,'source_fields_reference','warning')
  if(value('Изображение')||value('Изображения карточки контента'))issue(r,'images_reference','warning')
  if(type==='variant'&&r.name)issue(r,'variant_name_reference','warning')
  rows.push(r)
  index(byUuid,r.uuid,r);index(byCode,norm(r.code),r);index(byExternal,norm(r.external),r)
  for(const rawBarcode of barcodes){const b={...rawBarcode,code:rawBarcode.code.normalize('NFKC')};index(byBarcode,b.code,r);index(byGtin,gtinKey(b),r)}
 }
 if(!rows.length)fail('catalog_write_empty')
 for(const [map,code] of [[byUuid,'duplicate_uuid'],[byExternal,'duplicate_external'],[byBarcode,'duplicate_barcode'],[byGtin,'duplicate_gtin']])for(const a of map.values())if(a.length>1)for(const r of a)issue(r,code)
 // An archived row cannot take a code in this create-only import. Allow exactly one
 // nonarchived source row with that duplicate code, and require explicit warning review.
 // This does not resolve any pair of active rows or unknown archive flags.
 for(const a of byCode.values())if(a.length>1){const candidate=a.filter(r=>!r.explicitArchived);if(candidate.length===1){issue(candidate[0],'archived_code_duplicate','warning');for(const r of a.filter(r=>r.explicitArchived))issue(r,'duplicate_code')}else for(const r of a)issue(r,'duplicate_code')}
 return {rows,byUuid,byCode,byExternal,file_hash:sha(buffer)}
}
function sourceIdentity(id){
 if(!uuid.test(id||''))return null
 return get(`SELECT s.source_uuid,s.source_type,s.source_code,s.source_external,s.source_row_sha256,s.resolved_parent_uuid,s.item_id,s.variant_id,
  i.article item_code,i.name item_name,i.unit,i.precision,i.archived item_archived,i.revision item_revision,
  COALESCE(m.product_type,'stock') product_type,COALESCE(m.revision,0) metadata_revision,m.group_id,
  v.sku variant_code,v.archived variant_archived,v.item_id variant_parent,v.revision variant_revision
 FROM catalog_import_source s LEFT JOIN inventory_variants v ON v.id=s.variant_id
 LEFT JOIN inventory_items i ON i.id=COALESCE(s.item_id,v.item_id)
 LEFT JOIN catalog_item_details m ON m.item_id=i.id WHERE s.source_uuid=?`,id)||null
}
const groupKey=parts=>parts.map(norm).join('/')
const checkCode=(r)=>get(`SELECT 1 FROM inventory_items WHERE article_key=? UNION ALL SELECT 1 FROM inventory_variants WHERE sku_key=? LIMIT 1`,norm(r.code),norm(r.code))
const checkExternal=r=>r.external&&get(`SELECT 1 FROM catalog_item_details WHERE external_code_key=? UNION ALL SELECT 1 FROM catalog_variant_details WHERE external_code_key=? LIMIT 1`,norm(r.external),norm(r.external))
function checkBarcode(row){
 for(const b of row.barcodeKeys){
  if(get('SELECT 1 FROM catalog_barcodes WHERE code=?',b.code))issue(row,'existing_barcode')
  const k=gtinKey(b)
  if(k){const aliases=[8,12,13,14].map(n=>k.slice(-n)).filter(c=>c.padStart(14,'0')===k)
   if(get('SELECT 1 FROM catalog_barcodes WHERE code IN ('+aliases.map(()=>'?').join(',')+') LIMIT 1',...aliases))issue(row,'existing_gtin')}
 }
}
const existingParent=p=>p&&p.source_type==='product'&&p.item_id&&p.product_type==='stock'&&!p.item_archived&&norm(p.source_code)===norm(p.item_code)
 ?{row:null,uuid:p.source_uuid,id:p.item_id,code:p.item_code,name:p.item_name,unit:p.unit,precision:p.precision,item_revision:p.item_revision,metadata_revision:p.metadata_revision,group_id:p.group_id}:null
function newParent(row){
 if(row.type!=='product'||blocked(row))return null
 if(row.existing)return existingParent(row.existing)
 return {row:row.row,uuid:row.uuid,id:null,code:row.code,name:row.name,unit:row.unit,precision:row.precision,group_path:row.group_path}
}
function evaluate(parsed,context){
 // A new evaluation is built on every preview AND commit. No client-supplied object is
 // accepted as a write recipe. All identity/group state is read from the current tenant DB.
 const {groups}=listCatalogGroups(true),groupMap=new Map(groups.map(g=>[groupKey(g.path.split('/')),g])),plannedGroups=new Set()
 const rows=parsed.rows,byUuid=parsed.byUuid,byCode=parsed.byCode
 for(const r of rows){
  r.existing=sourceIdentity(r.uuid)
  r.group_plan=[]
  if(r.existing){
   const e=r.existing
   if(e.source_type!==r.type||e.source_row_sha256!==r.source_hash||norm(e.source_code)!==norm(r.code)||norm(e.source_external)!==norm(r.external)||e.source_type==='variant'&&norm(e.variant_code)!==norm(r.code)||e.source_type!=='variant'&&norm(e.item_code)!==norm(r.code))issue(r,'source_changed')
   else issue(r,'already_imported','notice')
  }else{
   if(r.code&&checkCode(r))issue(r,'existing_code')
   if(checkExternal(r))issue(r,'existing_external')
   checkBarcode(r)
   if(r.type!=='variant')for(let i=1;i<=r.groups.length;i++){const parts=r.groups.slice(0,i),key=groupKey(parts),found=groupMap.get(key);r.group_plan.push({path:parts.join('/'),key,id:found?.id??null,revision:found?.revision??null});if(!found&&!blocked(r))plannedGroups.add(key)}
  }
 }
 if(groups.length+plannedGroups.size>MAX_GROUPS)for(const r of rows)if(r.group_plan.some(g=>g.id===null))issue(r,'group_limit')
 const candidates=new Map(),paramKeys=new Map()
 for(const r of rows.filter(r=>r.type==='variant')){
  // The exact parent UUID may be in the source workbook or an earlier committed identity,
  // but a code alone never maps to an arbitrary existing item.
  const us=byUuid.get(r.parent_uuid)||[],cs=(byCode.get(norm(r.parent_code))||[]).filter(p=>!p.explicitArchived)
  const foundSource=sourceIdentity(r.parent_uuid)
  let parent=null,resolution=null
  if(us.length===1&&us[0].type==='product'){
   if(!r.parent_code||cs.length===1&&cs[0]===us[0]){parent=newParent(us[0]);resolution='uuid';if(!r.parent_code)issue(r,'parent_code_missing','warning')}
   else issue(r,'parent_conflict')
  }else if(us.length||foundSource){
   if(!us.length&&foundSource){
    parent=existingParent(foundSource)
    if(parent&&(!r.parent_code||norm(parent.code)===norm(r.parent_code))&&(!cs.length||cs.length===1&&cs[0].uuid===parent.uuid))resolution='uuid'
    else {parent=null;issue(r,'parent_conflict')}
   }else issue(r,'parent_conflict')
  }else if(cs.length===1&&cs[0].type==='product'){
   parent=newParent(cs[0]);resolution='review'
   // A parent reference is meaningful only if its old UUID is syntactically valid or absent.
   if(parent&&!blocked(r)){
    const key=sha(JSON.stringify([r.parent_uuid,r.parent_code,parent.uuid,parent.row,parent.id]))
    r.parent_review=key
    if(!candidates.has(key))candidates.set(key,{key,source_uuid:r.parent_uuid,source_code:r.parent_code,target:parent,rows:[]})
    candidates.get(key).rows.push(r.row)
   }
  }else issue(r,'parent_unresolved')
  if(!parent){issue(r,'parent_unavailable');continue}
  r.parent=parent;r.parent_resolution=resolution;r.unit=parent.unit;r.precision=parent.precision
  if(r.existing&&(r.existing.resolved_parent_uuid!==parent.uuid||parent.id===null||r.existing.variant_parent!==parent.id))issue(r,'source_changed')
  if(r.unit_source&&lookup(unitMap,norm(r.unit_source))!==parent.unit)issue(r,'variant_unit_conflict')
  if(r.group_path&&(!parent.group_path||groupKey(r.groups)!==groupKey(parent.group_path.split('/'))))issue(r,'variant_group_reference','warning')
  if(r.parameter_key){
   index(paramKeys,JSON.stringify([parent.uuid,r.parameter_key]),r)
   if(parent.id!==null&&!r.existing&&get('SELECT 1 FROM inventory_variants WHERE item_id=? AND parameter_key=?',parent.id,r.parameter_key))issue(r,'existing_characteristics')
  }
 }
 for(const rr of paramKeys.values())if(rr.length>1)for(const r of rr)issue(r,'duplicate_characteristics')
 // Source record IDs are bound even when a row is merely a parent of another selected row.
 // A newly conflicting code, group rename or archived parent changes review_hash.
 const publicRows=rows.map(r=>({row:r.row,type:r.type,uuid:r.uuid,code:r.code,internal_code:r.code.normalize('NFKC'),name:r.name,external:r.external,article:r.meta.catalog_article,group_path:r.group_path,unit_source:r.unit_source,unit:r.unit??null,precision:r.precision??null,
  source_parent_uuid:r.parent_uuid,source_parent_code:r.parent_code,parent:r.parent??null,parent_resolution:r.parent_resolution??null,parent_review:r.parent_review??null,
  issues:r.issues,ready:!r.existing&&!blocked(r),existing:!!r.existing,group_plan:r.group_plan,prices:r.meta.prices??null,barcodes:r.barcodeKeys,parameters:r.parameters??null}))
 const byRow=new Map(publicRows.map(r=>[r.row,r]))
 for(const c of candidates.values())c.rows=c.rows.filter(n=>byRow.get(n)?.ready)
 const reviews=[...candidates.values()].filter(c=>c.rows.length)
 const review_hash=sha(JSON.stringify(['catalog-import-v1',context,parsed.file_hash,publicRows,rows.map(r=>r.existing??null),reviews]))
 const summary={rows:rows.length,ready:publicRows.filter(r=>r.ready).length,existing:publicRows.filter(r=>r.existing&&!r.issues.some(i=>i.severity==='error')).length,blocked:publicRows.filter(r=>!r.ready&&(!r.existing||r.issues.some(i=>i.severity==='error'))).length,
  warnings:publicRows.filter(r=>r.ready&&r.issues.some(i=>i.severity==='warning')).length,review_groups:reviews.length,review_rows:reviews.reduce((n,r)=>n+r.rows.length,0),new_groups:plannedGroups.size}
 return {review_hash,summary,rows:publicRows,parent_reviews:reviews,limits:{rows:MAX_ROWS,file_bytes:XLSX_LIMITS.file_bytes}}
}
export function reviewCatalogImport(buffer,context){return evaluate(parseFile(buffer),context)}
const selection=(body,key,max,predicate)=>{
 let x
 try{x=JSON.parse(String(body[key]??''))}catch{fail('catalog_write_selection')}
 if(!Array.isArray(x)||x.length>max||new Set(x).size!==x.length||x.some(v=>!predicate(v)))fail('catalog_write_selection')
 return x.sort(typeof x[0]==='number'?(a,b)=>a-b:undefined)
}
function storeSource(row,ids,actor){
 const changed=run(`INSERT INTO catalog_import_source(source_uuid,source_type,item_id,variant_id,source_code,source_external,source_row_sha256,source_payload,source_parent_uuid,resolved_parent_uuid,created_at,actor_id)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,row.uuid,row.type,ids.item_id??null,ids.variant_id??null,row.code,row.external,row.source_hash,JSON.stringify(row.source),row.parent_uuid||null,row.parent?.uuid??null,now(),actor).changes
 if(Number(changed)!==1)throw Error('Missing import source record')
}
export function writeCatalogImport(buffer,context,body={},actor=null){
 const parsed=parseFile(buffer)
 if(body.confirmed!=='true'||!['true','false'].includes(body.ack_warnings)||!uuid.test(String(body.request_id??''))||!/^[a-f0-9]{64}$/.test(String(body.review_hash??'')))fail('catalog_write_confirmation')
 const selected=selection(body,'selected',MAX_ROWS,x=>Number.isSafeInteger(x)&&x>=2)
 if(!selected.length)fail('catalog_write_selection')
 const acknowledged=selection(body,'parent_reviews',MAX_ROWS,x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x))
 const acknowledgedWarnings=body.ack_warnings==='true',fingerprint=sha(JSON.stringify([context,parsed.file_hash,body.review_hash,selected,acknowledged,acknowledgedWarnings]))
 return tx(()=>{
  const receipt=get('SELECT fingerprint,result FROM catalog_import_receipts WHERE request_id=?',body.request_id)
  if(receipt){if(receipt.fingerprint!==fingerprint)fail('catalog_write_request_conflict',409);return {...JSON.parse(receipt.result),replayed:true}}
  const review=evaluate(parsed,context)
  if(review.review_hash!==body.review_hash)fail('catalog_write_stale',409)
  const map=new Map(parsed.rows.map(r=>[r.row,r])),chosen=selected.map(n=>map.get(n)),selectedSet=new Set(selected)
  if(chosen.some(r=>!r||r.existing||blocked(r)))fail('catalog_write_selection',409)
  if(chosen.some(r=>r.issues.some(i=>i.severity==='warning'))&&!acknowledgedWarnings)fail('catalog_write_warnings',409)
  const required=[...new Set(chosen.map(r=>r.parent_review).filter(Boolean))].sort()
  if(JSON.stringify(required)!==JSON.stringify(acknowledged))fail('catalog_write_parent_review',409)
  for(const r of chosen.filter(x=>x.type==='variant'))if(!r.parent||r.parent.id===null&&!selectedSet.has(r.parent.row))fail('catalog_write_parent_selection',409)
  const created={products:0,services:0,variants:0,groups:0,total:selected.length,skipped:parsed.rows.length-selected.length},ids=new Map(),groupMap=new Map(listCatalogGroups(true).groups.map(g=>[groupKey(g.path.split('/')),g.id]))
  function groupFor(r){let parent=null;for(let i=1;i<=r.groups.length;i++){const k=groupKey(r.groups.slice(0,i));if(groupMap.has(k))parent=groupMap.get(k);else{parent=createCatalogGroup({parent_id:parent,name:r.groups[i-1]}).id;groupMap.set(k,parent);created.groups++}}return parent}
  for(const r of chosen.filter(r=>r.type!=='variant')){
   const item=createCatalogItem({...r.meta,article:r.code,name:r.name,kind:r.type==='service'?'other':'product',unit:r.unit,precision:r.precision,supply_mode:'unspecified',group_id:groupFor(r)})
   ids.set(r.uuid,item.id);storeSource(r,{item_id:item.id},actor);created[r.type==='product'?'products':'services']++
  }
  for(const r of chosen.filter(r=>r.type==='variant')){
   const parent=r.parent.id??ids.get(r.parent.uuid)
   if(!parent)fail('catalog_write_parent_selection',409)
   const variant=createCatalogVariant(parent,{...r.meta,sku:r.code,parameters:r.parameters})
   storeSource(r,{variant_id:variant.id},actor);created.variants++
  }
  const changed=run('INSERT INTO catalog_import_receipts(request_id,fingerprint,result,created_at,actor_id) VALUES(?,?,?,?,?)',body.request_id,fingerprint,JSON.stringify(created),now(),actor).changes
  if(Number(changed)!==1)throw Error('Missing import receipt')
  return {...created,replayed:false}
 })
}

export function catalogSourceDetails(kind,id){
 if(!['item','variant'].includes(kind)||typeof id!=='string'||!/^[1-9]\d*$/.test(id)||!Number.isSafeInteger(Number(id)))fail('catalog_write_selection')
 const r=get(`SELECT source_uuid,source_type,source_code,source_external,source_parent_uuid,resolved_parent_uuid,source_payload,created_at FROM catalog_import_source WHERE ${kind==='item'?'item_id':'variant_id'}=?`,Number(id))
 return {source:r?{...r,source_payload:JSON.parse(r.source_payload)}:null}
}
