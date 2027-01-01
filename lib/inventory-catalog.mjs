// Extended catalog, not a second stock ledger. Existing article / SKU identities remain stable.
import {all,get,run,tx,now} from './db.mjs'
import {createItem,editItem,createVariant,editVariant} from './inventory.mjs'
import {pageOptions} from './paging.mjs'
import {catalogPhotoInfo,catalogPhotoBytes,normalizeCatalogPhoto,saveCatalogPhoto} from './catalog-photo.mjs'

const fail=(message,code='catalog_invalid',status=400)=>{throw Object.assign(Error(message),{code,status})}
const has=(x,key)=>Object.hasOwn(x,key)
const record=x=>{if(!x||typeof x!=='object'||Array.isArray(x))fail('Expected catalog object.');return x}
const only=(x,allowed)=>{for(const k of Object.keys(record(x)))if(!allowed.includes(k))fail('Unsupported catalog field: '+k+'.')}
const positive=x=>{if(!Number.isSafeInteger(x)||x<1)fail('Invalid catalog identifier.');return x}
const routeId=x=>{if(typeof x==='number')return positive(x);if(typeof x!=='string'||!/^([1-9]\d*)$/.test(x))fail('Invalid catalog identifier.');return positive(Number(x))}
const revision=x=>{if(!Number.isSafeInteger(x)||x<0)fail('Invalid catalog revision.');return x}
const stale=()=>fail('Catalog changed. Reload and review before saving.','catalog_stale',409)
const missing=(label)=>fail(label+' not found.','catalog_not_found',404)
const key=x=>x.normalize('NFKC').trim().toLowerCase()
const string=(v,max,label,{required=false,multiline=false}={})=>{
 if(typeof v!=='string'||(multiline?/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/:/[\u0000-\u001f\u007f]/).test(v))fail(label+' must be text.')
 const s=v.normalize('NFC').trim()
 if(s.length>max||(required&&!s))fail(label+' must be '+(required?'non-empty and ':'')+'at most '+max+' characters.')
 return s
}
const integerMinor=x=>{if(x!==null&&(!Number.isSafeInteger(x)||x<0||x>1_000_000_000_000))fail('Price must be a non-negative integer in minor currency units, or null.','catalog_price');return x}
const types=['EAN13','EAN8','CODE128','UPC','GTIN','OTHER']
// GS1 modulo-10 checksum: weight digits alternately 3,1 from the rightmost data digit.
function validGtinChecksum(code){
 let sum=0,weight=3
 for(let i=code.length-2;i>=0;i--){sum+=Number(code[i])*weight;weight=weight===3?1:3}
 return (10-sum%10)%10===Number(code.at(-1))
}

const currencies=new Set(Intl.supportedValuesOf('currency'))
const fieldNames=['catalog_article','external_code','description','barcodes','prices']
const itemMeta=[...fieldNames,'group_id','product_type','country','supplier','attributes','vat']
const itemCore=['name','kind','supply_mode','archived']
const createCore=['article','name','kind','unit','precision','supply_mode']
const variantCore=['archived']
const emptyPrice=()=>({currency:'RUB',sale_minor:null,purchase_minor:null,minimum_minor:null})
const groupFields='id,parent_id,name,revision'
const itemFields='i.id,i.article,i.name,i.kind,i.unit,i.precision,i.supply_mode,i.archived,i.revision,i.created_at'
const variantFields='v.id,v.item_id,v.sku,v.parameters,v.archived,v.revision,v.created_at'
const barcodes=(id,field)=>all('SELECT type,code FROM catalog_barcodes WHERE '+field+'=? ORDER BY type,code',id)
const metadataPrice=m=>m?{currency:m.currency,sale_minor:m.sale_minor,purchase_minor:m.purchase_minor,minimum_minor:m.minimum_minor}:emptyPrice()
const info=(total,page,pageSize)=>({total,page,page_size:pageSize,pages:Math.max(1,Math.ceil(total/pageSize))})
const splitCore=(b,fields)=>Object.fromEntries(fields.filter(k=>has(b,k)).map(k=>[k,b[k]]))
const groupRow=x=>get('SELECT '+groupFields+' FROM catalog_groups WHERE id=?',x)
const itemRow=x=>get('SELECT '+itemFields+' FROM inventory_items i WHERE i.id=?',x)
const variantRow=x=>get('SELECT '+variantFields+' FROM inventory_variants v WHERE v.id=?',x)
const itemDetails=x=>get('SELECT * FROM catalog_item_details WHERE item_id=?',x)
const variantDetails=x=>get('SELECT * FROM catalog_variant_details WHERE variant_id=?',x)
const maxGroups=2000,maxDepth=12

function groupSnapshot(){
 const rows=all('SELECT '+groupFields+' FROM catalog_groups ORDER BY parent_id,name_key,id')
 if(rows.length>maxGroups)fail('The group tree exceeds the catalog limit.','catalog_groups_limit',409)
 const byId=new Map(rows.map(g=>[g.id,g])),memo=new Map()
 function path(g,depth=0){
  if(depth>maxDepth)fail('Catalog group hierarchy is invalid.','catalog_group_conflict',409)
  if(memo.has(g.id))return memo.get(g.id)
  const parent=g.parent_id===null?null:byId.get(g.parent_id)
  if(g.parent_id!==null&&!parent)fail('Catalog group hierarchy is invalid.','catalog_group_conflict',409)
  const value=parent?path(parent,depth+1)+'/'+g.name:g.name
  memo.set(g.id,value);return value
 }
 const groups=rows.map(g=>({...g,path:path(g)}))
 return {groups,byId:new Map(groups.map(g=>[g.id,g]))}
}
export function listCatalogGroups(manager=false){return {groups:groupSnapshot().groups,can_manage:!!manager}}
const validGroupName=name=>{
 const n=string(name,120,'Group name',{required:true})
 if(/[\/\\]/.test(n)||n==='.'||n==='..')fail('A group name must not contain a path separator.')
 return n
}
const duplicateGroup=(parent,name,except=0)=>{
 if(get('SELECT 1 FROM catalog_groups WHERE parent_id IS ? AND name_key=? AND id!=?',parent,key(name),except))
   fail('A group with this name already exists here.','catalog_group_duplicate',409)
}
export function createCatalogGroup(input){
 const b=record(input);only(b,['name','parent_id']);const name=validGroupName(b.name),parent_id=b.parent_id==null?null:positive(b.parent_id)
 return tx(()=>{
   const {groups,byId}=groupSnapshot()
   if(groups.length>=maxGroups)fail('The catalog group limit has been reached.','catalog_groups_limit',409)
   if(parent_id!==null){
     const parent=byId.get(parent_id);if(!parent)missing('Catalog group')
     if(parent.path.split('/').length>=maxDepth)fail('Catalog group nesting limit reached.','catalog_groups_limit',409)
   }
   duplicateGroup(parent_id,name)
   const id=Number(run('INSERT INTO catalog_groups(parent_id,name,name_key,created_at) VALUES(?,?,?,?)',parent_id,name,key(name),now()).lastInsertRowid)
   return groupSnapshot().byId.get(id)
 })
}
export function renameCatalogGroup(raw,input){
 const id=routeId(raw),b=record(input);only(b,['name','revision']);const name=validGroupName(b.name),rev=revision(b.revision)
 return tx(()=>{const g=groupRow(id);if(!g)missing('Catalog group');if(rev!==g.revision)stale()
 duplicateGroup(g.parent_id,name,id)
 run('UPDATE catalog_groups SET name=?,name_key=?,revision=revision+1 WHERE id=?',name,key(name),id)
 return groupSnapshot().byId.get(id)
 })
}
function presentItem(row,manager,groups){
 const m=itemDetails(row.id),g=groups.get(m?.group_id),result={...row,archived:!!row.archived,group_id:m?.group_id??null,group_path:g?.path??'',
  product_type:m?.product_type??'stock',catalog_article:m?.catalog_article??row.article,external_code:m?.external_code??'',description:m?.description??'',
  country:m?.country??'',attributes:m?JSON.parse(m.attributes):{},vat:m?.vat??'',barcodes:barcodes(row.id,'item_id'),metadata_revision:m?.revision??0,
  variant_count:get('SELECT COUNT(*) n FROM inventory_variants WHERE item_id=?',row.id).n}
 const photo=catalogPhotoInfo('item',row.id);if(photo)result.photo=photo
 if(manager){result.supplier=m?.supplier??'';result.prices=metadataPrice(m);if(get('SELECT 1 FROM catalog_import_source WHERE item_id=?',row.id))result.has_import_source=true}
 return result
}
function presentVariant(row,manager){
 const m=variantDetails(row.id),result={...row,parameters:JSON.parse(row.parameters),archived:!!row.archived,
  catalog_article:m?.catalog_article??row.sku,external_code:m?.external_code??'',description:m?.description??'',
  barcodes:barcodes(row.id,'variant_id'),metadata_revision:m?.revision??0}
 const photo=catalogPhotoInfo('variant',row.id);if(photo)result.photo=photo
 if(manager){result.prices=metadataPrice(m);if(get('SELECT 1 FROM catalog_import_source WHERE variant_id=?',row.id))result.has_import_source=true}
 return result
}
const searchValue=q=>q===undefined||q===''?'':key(string(q,120,'Catalog search'))
export function listCatalog(q={},manager=false){
 only(q,['q','group_id','page','page_size','status','kind','product_type'])
 const {page,pageSize}=pageOptions({page:q.page??1,pageSize:q.page_size??25}),search=searchValue(q.q),status=q.status??'active',gid=q.group_id??'all'
 if(!['active','all','archived'].includes(status))fail('Invalid catalog status.')
 const {groups,byId}=groupSnapshot(),where=[],params=[]
 if(status!=='all'){where.push('i.archived=?');params.push(Number(status==='archived'))}
 if(gid==='none')where.push('m.group_id IS NULL')
 else if(gid!=='all'){
  const group=routeId(gid);if(!byId.has(group))missing('Catalog group')
  // Bounded recursive descent; the parent link cannot be moved, so no cycles via API.
  where.push('m.group_id IN (WITH RECURSIVE descendants(id) AS (SELECT ? UNION SELECT g.id FROM catalog_groups g JOIN descendants d ON g.parent_id=d.id) SELECT id FROM descendants)')
  params.push(group)
 }
 if(q.kind!==undefined){
  if(!['product','raw_material','consumable','semi_finished','other'].includes(q.kind))fail('Invalid item kind.')
  where.push('i.kind=?');params.push(q.kind)
 }
 if(q.product_type!==undefined){
  if(!['stock','service'].includes(q.product_type))fail('Invalid catalog product type.')
  where.push("COALESCE(m.product_type,'stock')=?");params.push(q.product_type)
 }
 if(search){
  where.push(`(instr(i.article_key,?)>0 OR instr(i.name_key,?)>0 OR instr(m.catalog_article_key,?)>0 OR instr(m.external_code_key,?)>0
   OR EXISTS(SELECT 1 FROM catalog_barcodes b WHERE b.item_id=i.id AND instr(b.search_key,?)>0)
   OR EXISTS(SELECT 1 FROM inventory_variants v LEFT JOIN catalog_variant_details vm ON vm.variant_id=v.id WHERE v.item_id=i.id AND
    (instr(v.sku_key,?)>0 OR instr(vm.catalog_article_key,?)>0 OR instr(vm.external_code_key,?)>0
     OR EXISTS(SELECT 1 FROM catalog_barcodes b WHERE b.variant_id=v.id AND instr(b.search_key,?)>0))))`)
  params.push(...Array(9).fill(search))
 }
 const from=' FROM inventory_items i LEFT JOIN catalog_item_details m ON m.item_id=i.id'+(where.length?' WHERE '+where.join(' AND '):'')
 const total=get('SELECT COUNT(*) n'+from,...params).n
 const rows=all('SELECT '+itemFields+from+' ORDER BY i.archived,i.name_key,i.article_key,i.id LIMIT ? OFFSET ?',...params,pageSize,(page-1)*pageSize)
 return {rows:rows.map(r=>presentItem(r,manager,byId)),groups,can_manage:!!manager,...info(total,page,pageSize)}
}
export function getCatalogItem(raw,q={},manager=false){
 const id=routeId(raw),row=itemRow(id);if(!row)missing('Catalog item')
 only(q,['variant_page','variant_page_size'])
 const {page,pageSize}=pageOptions({page:q.variant_page??1,pageSize:q.variant_page_size??50})
 const variant_total=get('SELECT COUNT(*) n FROM inventory_variants WHERE item_id=?',id).n
 const variants=all('SELECT '+variantFields+' FROM inventory_variants v WHERE v.item_id=? ORDER BY v.archived,v.sku_key,v.id LIMIT ? OFFSET ?',id,pageSize,(page-1)*pageSize).map(r=>presentVariant(r,manager))
 return {item:presentItem(row,manager,groupSnapshot().byId),variants,variant_total,variant_page:page,variant_page_size:pageSize,variant_pages:Math.max(1,Math.ceil(variant_total/pageSize)),can_manage:!!manager}
}
function normalizePrices(v){
 const b=record(v);only(b,['currency','sale_minor','purchase_minor','minimum_minor'])
 const currency=b.currency??'RUB'
 if(typeof currency!=='string'||! /^[A-Z]{3}$/.test(currency)||!currencies.has(currency))fail('Invalid price currency.','catalog_price')
 return {currency,sale_minor:integerMinor(b.sale_minor??null),purchase_minor:integerMinor(b.purchase_minor??null),minimum_minor:integerMinor(b.minimum_minor??null)}
}
function normalizeAttributes(v){
 const b=record(v),pairs=Object.entries(b)
 if(pairs.length>50)fail('Use at most 50 catalog attributes.')
 const out=[],seen=new Set()
 for(const [k,v] of pairs){
  const n=string(k,80,'Attribute name',{required:true}),nKey=key(n)
  if(['__proto__','constructor','prototype'].includes(nKey)||seen.has(nKey))fail('Duplicate or invalid attribute name.')
  seen.add(nKey);out.push([n,string(v,500,'Attribute value',{multiline:true})])
 }
 return JSON.stringify(Object.fromEntries(out))
}
function normalizeBarcodes(v){
 if(!Array.isArray(v)||v.length>20)fail('Use at most 20 barcodes.')
 const out=[],seen=new Set()
 for(const row of v){
  const b=record(row);only(b,['type','code'])
  if(!types.includes(b.type))fail('Invalid barcode type.','catalog_barcode')
  const code=string(b.code,120,'Barcode',{required:true}).normalize('NFKC')
  if(code.length>120)fail('Barcode is too long.','catalog_barcode')
  const lengths={EAN13:[13],EAN8:[8],UPC:[12],GTIN:[8,12,13,14]}[b.type]
  if(lengths&&(!/^\d+$/.test(code)||!lengths.includes(code.length)||!validGtinChecksum(code)))fail('The barcode digits, length or check digit do not match its type.','catalog_barcode')
  if(seen.has(code))fail('Barcode is duplicated.','catalog_barcode_duplicate',409)
  seen.add(code);out.push({type:b.type,code})
 }
 return out
}
function saveBarcodes(id,field,rows){
 for(const b of rows)if(get('SELECT 1 FROM catalog_barcodes WHERE code=? AND ('+field+' IS NULL OR '+field+'!=?)',b.code,id))
   fail('This barcode already belongs to a catalog item or variant.','catalog_barcode_duplicate',409)
 run('DELETE FROM catalog_barcodes WHERE '+field+'=?',id)
 for(const b of rows)run('INSERT INTO catalog_barcodes(code,search_key,type,'+field+') VALUES(?,?,?,?)',b.code,key(b.code),b.type,id)
}
function normalizeMeta(b,item){
 const m={}
 for(const [field,max] of [['catalog_article',100],['external_code',160],['description',10000],...(item?[['country',120],['supplier',160],['vat',80]]:[])]){
  if(has(b,field)){
   m[field]=string(b[field],max,field,{multiline:field==='description'})
   if(field==='catalog_article'||field==='external_code')m[field+'_key']=key(m[field])
  }
 }
 if(has(b,'prices'))Object.assign(m,normalizePrices(b.prices))
 if(has(b,'barcodes'))m.barcodes=normalizeBarcodes(b.barcodes)
 if(item){
  if(has(b,'attributes'))m.attributes=normalizeAttributes(b.attributes)
  if(has(b,'group_id')){const group=b.group_id===null?null:positive(b.group_id);if(group!==null&&!groupRow(group))missing('Catalog group');m.group_id=group}
  if(has(b,'product_type')){
   if(!['stock','service'].includes(b.product_type))fail('Invalid catalog product type.')
   m.product_type=b.product_type
  }
 }
 return m
}
function saveMeta(id,old,meta,table,column,createFallback){
 // Keys originate only from normalizeMeta above, never raw request property names.
 const {barcodes:rows,...data}=meta
 if(!old) {
  const values={...createFallback,...data}
  const keys=Object.keys(values)
  run('INSERT INTO '+table+'('+column+(keys.length?','+keys.join(','):'')+') VALUES('+Array(keys.length+1).fill('?').join(',')+')',id,...Object.values(values))
 }else{
  const keys=Object.keys(data)
  run('UPDATE '+table+' SET revision=revision+1'+(keys.length?','+keys.map(k=>k+'=?').join(','):'')+' WHERE '+column+'=?',...keys.map(k=>data[k]),id)
 }
 if(rows!==undefined)saveBarcodes(id,column,rows)
}
const archivedValue=v=>{if(v===0||v===1)return !!v;if(typeof v!=='boolean')fail('Archived must be true or false.');return v}
function checkRevision(row,m,b){
 if(!row)missing('Catalog record')
 if(revision(b.revision)!==row.revision||revision(b.metadata_revision)!==(m?.revision??0))stale()
}
const presentOne=(row)=>presentItem(row,true,groupSnapshot().byId)
export function createCatalogItem(input){
 const b=record(input);only(b,[...createCore,...itemMeta,'photo'])
 return tx(()=>{
  const meta=normalizeMeta(b,true),type=meta.product_type??'stock',photo=normalizeCatalogPhoto(b.photo)
  const core=splitCore(b,createCore)
  if(type==='service')Object.assign(core,{kind:'other',unit:'piece',precision:0,supply_mode:'unspecified'})
  const created=createItem(core)
  saveMeta(created.id,null,{...meta,product_type:type},'catalog_item_details','item_id',{})
  saveCatalogPhoto('item',created.id,photo)
  return presentOne(itemRow(created.id))
 })
}
export function updateCatalogItem(raw,input){
 const id=routeId(raw),b=record(input);only(b,['revision','metadata_revision',...itemCore,...itemMeta,'photo'])
 return tx(()=>{
  const row=itemRow(id),old=itemDetails(id);checkRevision(row,old,b)
  const meta=normalizeMeta(b,true),type=old?.product_type??'stock',photo=normalizeCatalogPhoto(b.photo)
  if(has(meta,'product_type')&&meta.product_type!==type)fail('The catalog product type is immutable.','catalog_immutable',409)
  delete meta.product_type
  const core=splitCore(b,itemCore)
  if(type==='service'&&((has(core,'kind')&&core.kind!=='other')||(has(core,'supply_mode')&&core.supply_mode!=='unspecified')))fail('A service is not a stock product.','catalog_service',409)
  if(has(core,'archived'))core.archived=archivedValue(core.archived)
  if(Object.keys(core).length)editItem(String(id),{revision:b.revision,...core})
  if(Object.keys(meta).length||photo!==undefined)saveMeta(id,old,meta,'catalog_item_details','item_id',{catalog_article:row.article,catalog_article_key:key(row.article),product_type:type})
  saveCatalogPhoto('item',id,photo)
  return presentOne(itemRow(id))
 })
}
export function createCatalogVariant(raw,input){
 const id=routeId(raw),b=record(input);only(b,['sku','parameters',...fieldNames,'photo'])
 return tx(()=>{
  if(!itemRow(id))missing('Catalog item')
  if(itemDetails(id)?.product_type==='service')fail('A service cannot own a stock variant.','catalog_service',409)
  const meta=normalizeMeta(b,false),photo=normalizeCatalogPhoto(b.photo),created=createVariant(String(id),splitCore(b,['sku','parameters']))
  saveMeta(created.id,null,meta,'catalog_variant_details','variant_id',{})
  saveCatalogPhoto('variant',created.id,photo)
  return presentVariant(variantRow(created.id),true)
 })
}
export function updateCatalogVariant(raw,input){
 const id=routeId(raw),b=record(input);only(b,['revision','metadata_revision',...variantCore,...fieldNames,'photo'])
 return tx(()=>{
  const row=variantRow(id),old=variantDetails(id);checkRevision(row,old,b)
  const meta=normalizeMeta(b,false),photo=normalizeCatalogPhoto(b.photo)
  if(has(b,'archived'))editVariant(String(id),{revision:b.revision,archived:archivedValue(b.archived)})
  if(Object.keys(meta).length||photo!==undefined)saveMeta(id,old,meta,'catalog_variant_details','variant_id',{catalog_article:row.sku,catalog_article_key:key(row.sku)})
  saveCatalogPhoto('variant',id,photo)
  return presentVariant(variantRow(id),true)
 })
}

// The importer validates manager-reviewed metadata with the same canonical constraints.
export const validateCatalogImportMeta=(input,item)=>normalizeMeta(input,item)

export function readCatalogPhoto(kind,raw){return catalogPhotoBytes(kind,routeId(raw))}
