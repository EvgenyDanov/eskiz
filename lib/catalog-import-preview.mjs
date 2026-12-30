import { readXlsxRows, XLSX_LIMITS, previewError } from './catalog-xlsx-package.mjs'

const REQUIRED=['UUID','Тип','Код','Наименование']
const normalize=(value)=>String(value??'').normalize('NFKC').trim().toLowerCase()
const PRESENT=['Группы','UUID','Тип','Код','Наименование','Внешний код','Артикул','Единица измерения','Цена: Цена продажи','Закупочная цена','Минимальная цена','Валюта (Цена продажи)','Валюта (Закупочная цена)','Валюта (Минимальная цена)','Описание','Страна','НДС','Поставщик','UUID товара модификации','Код товара модификации','Архивный','Изображение','Изображения карточки контента','Штрихкод EAN13','Штрихкод EAN8','Штрихкод Code128','Штрихкод UPC','Штрихкод GTIN'].map(normalize)
const known=new Set(PRESENT)
const PRICE_FIELDS=[['Цена: Цена продажи','Валюта (Цена продажи)'],['Закупочная цена','Валюта (Закупочная цена)'],['Минимальная цена','Валюта (Минимальная цена)']]
const BARCODE_FIELDS=['Штрихкод EAN13','Штрихкод EAN8','Штрихкод Code128','Штрихкод UPC','Штрихкод GTIN']
const TYPES=new Map([['товар','product'],['услуга','service'],['модификация','variant']])
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const units=new Set(['шт','шт.','штука','кг','г','гр','м','см','мм','л','мл','м²','м2','см²','см2','уп','уп.','упак','упаковка','рулон','компл','компл.','комплект','piece','kg','g','m','cm','mm','l','ml','m2','cm2','pack','roll','set'].map(normalize))
const priceValid=value=>/^\d{1,12}(?:[.,]\d{1,2})?$/.test(value.replace(/(?<=\d)[\u00a0\u202f ](?=\d{3}(?:[\u00a0\u202f ,.]|$))/g,''))
const currencyValid=value=>/^[a-z]{3}$/i.test(value)||['руб','руб.','рубль','₽','€','$','доллар','евро'].includes(normalize(value))
const parseArchive=value=>value===''?null:['да','true','1'].includes(normalize(value))?true:['нет','false','0'].includes(normalize(value))?false:null
const limitedText=(s,max=240)=>s.length>max?s.slice(0,max)+'…':s
const addTo=(map,key,row)=>{if(!key)return;if(!map.has(key))map.set(key,[]);map.get(key).push(row)}

// Read-only structural inspection. This function takes no DB or tenant handle and makes
// no storage/network calls. "can_import" stays false even on a clean file until writing
// has an explicit, reviewed mapping/mutation workflow.
export function previewCatalogXlsx(bytes){
 const book=readXlsxRows(bytes),header=book.rows[0]
 if(header.row!==1||header.formulas.length||header.errors.length)throw previewError()
 const byName=new Map(),attributes=[],characteristics=[],unmapped=[]
 for(let c=0;c<book.columns;c++){
  const name=String(header.values[c]??'').trim(),key=normalize(name)
  if(!name){unmapped.push({index:c,name:`#${c+1}`});continue}
  if(name.length>160||byName.has(key))throw previewError()
  byName.set(key,c)
  if(/^доп\.\s*поле:\s*\S/.test(key))attributes.push({index:c,name})
  else if(/^характеристика:\s*\S/.test(key))characteristics.push({index:c,name})
  else if(!known.has(key))unmapped.push({index:c,name})
 }
 if(REQUIRED.some(field=>!byName.has(normalize(field))))throw previewError()
 const get=(r,field)=>String(r.values[byName.get(normalize(field))]??'').trim()
 const issues=new Map();let blockers=0,warnings=0
 function issue(severity,code,row,field){
  const key=JSON.stringify([severity,code,field]);let i=issues.get(key)
  if(!i){i={severity,code,row,field,count:0,sample_rows:[]};issues.set(key,i)}
  i.count++;if(i.sample_rows.length<12&&!i.sample_rows.includes(row))i.sample_rows.push(row)
  if(severity==='error')blockers++;else warnings++
 }
 const rows=[],parentsByUuid=new Map(),parentsByCode=new Map(),uuids=new Map(),codes=new Map(),barcodes=new Map(),groups=new Set(),variants=new Map()
 let products=0,services=0,variantCount=0,archived=0,parentUuidConflicts=0,parentUuidMatches=0
 for(const raw of book.rows.slice(1)){
  if(!raw.formulas.length&&!raw.errors.length&&!raw.values.some(x=>x!=null&&String(x).trim()))continue
  const row=raw.row,type=TYPES.get(normalize(get(raw,'Тип')))||'unknown',uuid=get(raw,'UUID'),code=get(raw,'Код'),name=get(raw,'Наименование'),group=get(raw,'Группы'),unit=get(raw,'Единица измерения'),arc=get(raw,'Архивный'),isArchived=parseArchive(arc),parentUuid=get(raw,'UUID товара модификации'),parentCode=get(raw,'Код товара модификации')
  const data={row,type,code,name,uuid,parent_uuid:parentUuid,parent_code:parentCode,group_path:group,unit,archived:isArchived,barcode:BARCODE_FIELDS.map(k=>get(raw,k)).find(Boolean)||'',parent_resolution:null,characteristics:characteristics.map(h=>[h.name,String(raw.values[h.index]??'').trim()]).filter(([,v])=>v)}
  rows.push(data)
  if(type==='product')products++;else if(type==='service')services++;else if(type==='variant')variantCount++;else issue('error','unknown_type',row,'Тип')
  if(isArchived===true)archived++;else if(arc&&isArchived===null)issue('error','bad_archived',row,'Архивный')
  if(!uuid)issue('error','missing_uuid',row,'UUID');else if(!UUID.test(uuid))issue('error','invalid_uuid',row,'UUID');else addTo(uuids,normalize(uuid),data)
  if(!code)issue('error','missing_code',row,'Код');else addTo(codes,normalize(code),data)
  if(type==='product'||type==='service'){
   if(!name)issue('error','missing_name',row,'Наименование')
   if(type==='product'&&!unit)issue('error','missing_unit',row,'Единица измерения')
   if(unit&&!units.has(normalize(unit)))issue('warning','unknown_unit',row,'Единица измерения')
   if(type==='service')issue('warning','services_nonstock',row,'Тип')
   if(uuid&&UUID.test(uuid))addTo(parentsByUuid,normalize(uuid),data)
   if(code)addTo(parentsByCode,normalize(code),data)
  }
  if(group){
   const path=group.split('/').map(s=>s.trim());if(path.length>16||path.some(s=>!s||s.length>160||s==='.'||s==='..'))issue('error','bad_group_path',row,'Группы')
   else for(let j=1;j<=path.length;j++)groups.add(normalize(path.slice(0,j).join('/')))
  }
  for(const field of BARCODE_FIELDS){const value=get(raw,field);if(value)addTo(barcodes,value,{row,field})}
  for(const [p,c] of PRICE_FIELDS){const price=get(raw,p),currency=get(raw,c);if(price&&!priceValid(price))issue('error','bad_price',row,p);if(price&&!currency||currency&&!currencyValid(currency))issue('error','bad_currency',row,c)}
  for(const c of raw.formulas)issue('error','formula_cell',row,String(header.values[c-1]??`#${c}`))
  for(const c of raw.errors)issue('error','excel_error_cell',row,String(header.values[c-1]??`#${c}`))
  for(const field of ['Код','Артикул','Внешний код','UUID','Код товара модификации','UUID товара модификации',...BARCODE_FIELDS]){
   if(get(raw,field)&&raw.cell_types[byName.get(normalize(field))]==='n')issue('warning','numeric_identifier',row,field)
  }
  if(get(raw,'Изображение')||get(raw,'Изображения карточки контента'))issue('warning','ignored_images',row,'Изображение')
  for(const col of unmapped)if(String(raw.values[col.index]??'').trim())issue('warning','ignored_columns',row,col.name)
 }
 // Duplicate UUID, code and barcode records are not silently normalized into a single SKU.
 for(const a of uuids.values())if(a.length>1)for(const r of a)issue('error','duplicate_uuid',r.row,'UUID')
 let duplicateCodeExtras=0
 for(const a of codes.values())if(a.length>1){duplicateCodeExtras+=a.length-1;for(const r of a)issue('error','duplicate_code',r.row,'Код')}
 for(const a of barcodes.values())if(new Set(a.map(x=>x.row)).size>1)for(const r of a)issue('error','duplicate_barcode',r.row,r.field)
 for(const r of rows.filter(x=>x.type==='variant')){
  const byUuid=parentsByUuid.get(normalize(r.parent_uuid))||[],byCode=parentsByCode.get(normalize(r.parent_code))||[]
  // The actual workbook's UUIDs don't resolve, even though its codes do. Record a
  // *conflict*, not a resolved parent. A unique code is a candidate for future review only.
  const candidate=byCode.length===1&&byCode[0].type==='product'?byCode[0]:null
  const exact=byUuid.length===1&&byUuid[0].type==='product'&&(!r.parent_code||candidate===byUuid[0])
  if(exact){r.parent_resolution='uuid';parentUuidMatches++;if(!r.parent_code)issue('warning','parent_code_missing',r.row,'Код товара модификации')}
  else if(candidate){r.parent_resolution='code_review';parentUuidConflicts++;issue('error','parent_uuid_code_conflict',r.row,'UUID товара модификации')}
  else {r.parent_resolution='unresolved';issue('error','parent_unresolved',r.row,'UUID товара модификации')}
  if(!r.characteristics.length)issue('error','missing_characteristics',r.row,'Характеристики')
  // Check repeated combinations in the source parent group, including review candidates,
  // without claiming a relationship was resolved or writing anything to the catalogue.
  const grouping=exact?byUuid[0]:candidate
  if(grouping&&r.characteristics.length){const key=JSON.stringify([grouping.row,r.characteristics.map(([k,v])=>[normalize(k),normalize(v)]).sort((a,b)=>a[0].localeCompare(b[0]))]);addTo(variants,key,r)}
 }
 for(const a of variants.values())if(a.length>1)for(const r of a)issue('error','duplicate_characteristics',r.row,'Характеристики')
 const samples=rows.slice(0,XLSX_LIMITS.sample_rows).map(r=>({row:r.row,type:r.type,code:limitedText(r.code),name:limitedText(r.name),parent_code:limitedText(r.parent_code),group_path:limitedText(r.group_path),unit:limitedText(r.unit,80),archived:r.archived,barcode:limitedText(r.barcode,80),parent_resolution:r.parent_resolution}))
 return {read_only:true,summary:{rows:rows.length,columns:book.columns,products,services,variants:variantCount,archived,groups:groups.size,attributes:attributes.length,characteristics:characteristics.length,issues:blockers+warnings,blockers,warnings,blocker_groups:[...issues.values()].filter(i=>i.severity==='error').length,warning_groups:[...issues.values()].filter(i=>i.severity==='warning').length,duplicate_code_extras:duplicateCodeExtras,parent_uuid_matches:parentUuidMatches,parent_uuid_conflicts:parentUuidConflicts,can_import:false},issues:[...issues.values()].sort((a,b)=>Number(b.severity==='error')-Number(a.severity==='error')||a.row-b.row||a.code.localeCompare(b.code)),sample:samples,limits:XLSX_LIMITS}
}
