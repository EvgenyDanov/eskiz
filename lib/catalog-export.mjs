// A small, bounded OOXML writer for the shop's own nomenclature. No imports of stock
// or financial records, spreadsheet formulas, external links, or executable content.
import { crc32 } from 'node:zlib'
import {currencyDigits} from '../public/js/shared/pricing.js'

export const CATALOG_EXPORT_LIMITS=Object.freeze({
  items:5000,rows:10000,columns:220,rawBytes:12*1024*1024,xmlBytes:24*1024*1024,readMs:3500,
})
const fail=(message,code='catalog_export_invalid',status=400)=>{throw Object.assign(new Error(message),{code,status})}
const tooLarge=()=>fail('Catalog exceeds the spreadsheet export limits. Select a smaller group or status.','catalog_export_limit',413)
const changed=()=>fail('Catalog listing changed or was incomplete. Refresh and retry.','catalog_export_incomplete',409)

const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const pkg='http://schemas.openxmlformats.org/package/2006/relationships'
const prolog='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const sheetName='Номенклатура ЭСКИЗ'

// OOXML text nodes, not formula cells: even = + - @, number-like strings,
// and identifiers with leading zeroes remain literal text.
function xmlText(value){
 const str=String(value)
 if(str.length>32767)tooLarge()
 for(const char of str){ const c=char.codePointAt(0);if((c<32&&c!==9&&c!==10&&c!==13)||(c>=0xd800&&c<=0xdfff)||c===0xfffe||c===0xffff)fail('Catalog contains an invalid spreadsheet character. Correct the record and retry.','catalog_export_text',422) }
 return str.replace(/_x[\dA-Fa-f]{4}_/g,s=>'_x005F_'+s.slice(1))
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\r/g,'&#13;')
}
function col(n){
 let name=''
 for(;n>0;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name
 return name
}
function cell(r,c,v,style=0){
 if(v===null||v===undefined||v==='')return ''
 const ref=col(c)+r,sty=style?' s="'+style+'"':''
 if(typeof v==='number'){
  // Excel represents at most 15 significant decimal digits; larger identifiers
  // or amounts must be exported as text, to avoid a silent rounding.
  if(!Number.isFinite(v))fail('Catalog contains an invalid numeric value.','catalog_export_text',422)
  if(Math.abs(v)<1e15&&String(v).replace(/[^0-9]/g,'').length<=15)return '<c r="'+ref+'"'+sty+'><v>'+v+'</v></c>'
 }
 return '<c r="'+ref+'" t="inlineStr"'+sty+'><is><t xml:space="preserve">'+xmlText(v)+'</t></is></c>'
}

const kindLabel={product:'Изделие',raw_material:'Материал',consumable:'Расходный материал',semi_finished:'Полуфабрикат',other:'Прочее'}
const unitLabel={piece:'шт',kg:'кг',g:'г',m:'м',cm:'см',mm:'мм',l:'л',ml:'мл',m2:'м²',cm2:'см²',pack:'упак.',roll:'рулон',set:'комплект'}
const supplyLabel={manufactured:'Производство',purchased:'Закупка',mixed:'Смешанное',unspecified:'Не задан'}
const yesNo=v=>v?'да':'нет'
const itemId=v=>'item:'+String(v)
const variantId=v=>'variant:'+String(v)

const fixedColumns=[
 ['group','Группы'],['id','ID ЭСКИЗ'],['type','Тип'],['code','Код'],['name','Наименование'],['external','Внешний код'],['article','Артикул'],
 ['parent_id','ID родителя (ЭСКИЗ)'],['parent_code','Код родителя'],['kind','Вид номенклатуры'],['unit','Единица измерения'],['precision','Точность количества'],
 ['supply','Способ обеспечения'],['archived','Архивный'],['description','Описание'],['country','Страна'],['supplier','Поставщик'],['vat','НДС'],
 ['saleMajor','Цена продажи'],['purchaseMajor','Закупочная цена'],['minimumMajor','Минимальная цена'],['currency','Валюта цены'],
 ['sale','Цена продажи (мин. единицы)'],['purchase','Закупочная цена (мин. единицы)'],['minimum','Минимальная цена (мин. единицы)'],['currencyDigits','Точность цены'],
]
const valueMap=(r, parent, variant)=>{
 const p=parent??r,v=variant,prices=r.prices,currency=prices?.currency??''
 const digits=currency?currencyDigits(currency):null
 const major=k=>Number.isSafeInteger(prices?.[k])&&digits!==null?prices[k]/10**digits:null
 return {
  group:p.group_path??'',id:v?variantId(r.id):itemId(r.id),type:v?'Модификация':p.product_type==='service'?'Услуга':'Товар',
  code:v?r.sku:r.article,name:p.name,external:r.external_code??'',article:r.catalog_article??'',
  parent_id:v?itemId(p.id):'',parent_code:v?p.article:'',kind:p.product_type==='service'?'Услуга':kindLabel[p.kind]??p.kind,
  unit:p.product_type==='service'?'':unitLabel[p.unit]??p.unit,precision:p.product_type==='service'?'':p.precision,
  supply:supplyLabel[p.supply_mode]??p.supply_mode,archived:yesNo(r.archived),
  description:r.description??'',country:v?'':r.country??'',supplier:v?'':r.supplier??'',vat:v?'':r.vat??'',
  saleMajor:major('sale_minor'),purchaseMajor:major('purchase_minor'),minimumMajor:major('minimum_minor'),
  sale:prices?.sale_minor??null,purchase:prices?.purchase_minor??null,minimum:prices?.minimum_minor??null,currency,currencyDigits:digits
 }
}
function sorted(keys){return [...keys].sort((a,b)=>a<b?-1:a>b?1:0)}
function toRows(snapshot){
 const rows=[], attrs=new Set(), characteristics=new Set(), barcodeTypes=new Map()
 function push(r,p,variant=false){
  const values=valueMap(r,p,variant),barcodes=Object.create(null)
  const fields=r.attributes??{},params=variant?r.parameters??{}:{}
  for(const key of Object.keys(fields))attrs.add(key)
  for(const key of Object.keys(params))characteristics.add(key)
  for(const {type,code} of (r.barcodes??[])){
   if(!Object.hasOwn(barcodes,type))barcodes[type]=[]
   barcodes[type].push(code)
   barcodeTypes.set(type,Math.max(barcodeTypes.get(type)??0,barcodes[type].length))
  }
  rows.push({values,fields,params,barcodes})
  if(rows.length>CATALOG_EXPORT_LIMITS.rows||fixedColumns.length+attrs.size+characteristics.size+[...barcodeTypes.values()].reduce((a,b)=>a+b,0)>CATALOG_EXPORT_LIMITS.columns)tooLarge()
 }
 for(const {item,variants} of snapshot){
  push(item,null)
  for(const v of variants)push(v,item,true)
 }
 const columns=fixedColumns.map(([key,label])=>({label,get:r=>r.values[key]}))
 for(const type of sorted(barcodeTypes.keys()))for(let i=0;i<barcodeTypes.get(type);i++)columns.push({label:'Штрихкод '+type+(i?' #'+(i+1):''),get:r=>Object.hasOwn(r.barcodes,type)?r.barcodes[type][i]??'':''})
 for(const k of sorted(attrs))columns.push({label:'Доп. поле: '+k,get:r=>Object.hasOwn(r.fields,k)?r.fields[k]:''})
 for(const k of sorted(characteristics))columns.push({label:'Характеристика: '+k,get:r=>Object.hasOwn(r.params,k)?r.params[k]:''})
 return {rows,columns}
}

// All pages must be present. The caller collects them within a database transaction;
// not even a single partial page is silently exported as if it were the whole file.
export function collectCatalogExport(query,{listCatalog,getCatalogItem}){
 const status=query.status??'active'
 if(typeof status!=='string'||!['active','all','archived'].includes(status))fail('Choose a valid catalog status.')
 const group_id=query.group_id??'all'
 const q=query.q??''
 if(typeof group_id!=='string'||typeof q!=='string'||q.length>120||!(/^(all|none|[1-9]\d*)$/.test(group_id)))fail('Invalid catalog filter.')
 for(const k of Object.keys(query))if(!['status','group_id','q','kind','product_type'].includes(k))fail('Unknown catalog export filter.')
 const extra={}
 if(query.kind!==undefined){if(typeof query.kind!=='string'||!Object.hasOwn(kindLabel,query.kind))fail('Invalid item kind.');extra.kind=query.kind}
 if(query.product_type!==undefined){if(!['stock','service'].includes(query.product_type))fail('Invalid catalog product type.');extra.product_type=query.product_type}
 const deadline=Date.now()+CATALOG_EXPORT_LIMITS.readMs,checkTime=()=>{if(Date.now()>deadline)tooLarge()}
 const args={status,group_id,q,...extra,page:1,page_size:100},first=listCatalog(args,true)
 checkTime()
 if(!Number.isSafeInteger(first.total)||first.total<0||!Number.isSafeInteger(first.pages)||first.pages!==Math.max(1,Math.ceil(first.total/100)))changed()
 if(first.total>CATALOG_EXPORT_LIMITS.items)tooLarge()
 let bytes=0,count=0,items=0
 const snapshot=[],seenItems=new Set(),seenVariants=new Set()
 for(let page=1;page<=first.pages;page++){
  const result=page===1?first:listCatalog({...args,page},true)
  if(result.total!==first.total||result.pages!==first.pages||!Array.isArray(result.rows)||result.rows.length!==Math.min(100,first.total-(page-1)*100))changed()
  for(const row of result.rows){
   checkTime()
   const id=row.id
   if(!Number.isSafeInteger(id)||id<1||seenItems.has(id))changed()
   seenItems.add(id);items++
   const detailArgs={variant_page:1,variant_page_size:100},detail=getCatalogItem(String(id),detailArgs,true)
   if(!detail.item||detail.item.id!==id||typeof detail.item.archived!=='boolean'||(status==='active'&&detail.item.archived)||(status==='archived'&&!detail.item.archived))changed()
   if(!Number.isSafeInteger(detail.variant_total)||detail.variant_total<0||detail.variant_pages!==Math.max(1,Math.ceil(detail.variant_total/100)))changed()
   // Per-item safety even when archives are excluded. We still inspect all variants to
   // know what was excluded, so huge sets cannot bypass the export bounds.
   count+=1+detail.variant_total
   if(count>CATALOG_EXPORT_LIMITS.rows)tooLarge()
   const variants=[]
   function account(record){bytes+=Buffer.byteLength(JSON.stringify(record));if(bytes>CATALOG_EXPORT_LIMITS.rawBytes)tooLarge()}
   account(detail.item)
   for(let p=1;p<=detail.variant_pages;p++){
    checkTime()
    const d=p===1?detail:getCatalogItem(String(id),{...detailArgs,variant_page:p},true)
    if(d.item?.id!==id||d.variant_total!==detail.variant_total||d.variant_pages!==detail.variant_pages||!Array.isArray(d.variants)||d.variants.length!==Math.min(100,detail.variant_total-(p-1)*100))changed()
    for(const v of d.variants){
     if(v.item_id!==id||!Number.isSafeInteger(v.id)||v.id<1||seenVariants.has(v.id)||typeof v.archived!=='boolean')changed()
     seenVariants.add(v.id)
     if(status==='active'&&v.archived)continue
     account(v);variants.push(v)
    }
   }
   snapshot.push({item:detail.item,variants})
  }
 }
 if(items!==first.total)changed()
 checkTime()
 return snapshot
}
function sheetXml(snapshot){
 const {rows,columns}=toRows(snapshot)
 const chunks=[],append=s=>{if(!s)return;size+=Buffer.byteLength(s);if(size>CATALOG_EXPORT_LIMITS.xmlBytes)tooLarge();chunks.push(s)}
 let size=0
 const end=col(columns.length)+(rows.length+1)
 append(prolog+'<worksheet xmlns="'+ns+'"><dimension ref="A1:'+end+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="36" customWidth="1"/><col min="2" max="4" width="18" customWidth="1"/><col min="5" max="5" width="46" customWidth="1"/><col min="6" max="'+columns.length+'" width="25" customWidth="1"/></cols><sheetData>')
 append('<row r="1" ht="28" customHeight="1">'+columns.map((c,i)=>cell(1,i+1,c.label,1)).join('')+'</row>')
 for(let i=0;i<rows.length;i++){
  const r=i+2,row=rows[i]
  append('<row r="'+r+'">')
  for(let j=0;j<columns.length;j++)append(cell(r,j+1,columns[j].get(row)))
  append('</row>')
 }
 append('</sheetData><autoFilter ref="A1:'+end+'"/></worksheet>')
 return chunks.join('')
}

// ZIP store only: bounded, predictable, no dependency, no extraction/ZIP64. Known filenames only.
function zip(files){
 const locals=[],central=[];let offset=0,centralSize=0
 for(const [name,value] of files){
  const n=Buffer.from(name,'ascii'),b=Buffer.from(value,'utf8'),check=crc32(b)
  const head=Buffer.alloc(30),dir=Buffer.alloc(46)
  head.writeUInt32LE(0x04034b50,0);head.writeUInt16LE(20,4);head.writeUInt16LE(33,12);head.writeUInt32LE(check,14);head.writeUInt32LE(b.length,18);head.writeUInt32LE(b.length,22);head.writeUInt16LE(n.length,26)
  dir.writeUInt32LE(0x02014b50,0);dir.writeUInt16LE(20,4);dir.writeUInt16LE(20,6);dir.writeUInt16LE(33,14);dir.writeUInt32LE(check,16);dir.writeUInt32LE(b.length,20);dir.writeUInt32LE(b.length,24);dir.writeUInt16LE(n.length,28);dir.writeUInt32LE(offset,42)
  locals.push(head,n,b);central.push(dir,n)
  offset+=head.length+n.length+b.length;centralSize+=dir.length+n.length
 }
 const eocd=Buffer.alloc(22)
 eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(files.length,8);eocd.writeUInt16LE(files.length,10);eocd.writeUInt32LE(centralSize,12);eocd.writeUInt32LE(offset,16)
 return Buffer.concat([...locals,...central,eocd],offset+centralSize+eocd.length)
}
export function catalogXlsx(snapshot){
 const content=prolog+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'
 const rootRels=prolog+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'
 const workbook=prolog+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="'+sheetName+'" sheetId="1" r:id="rId1"/></sheets></workbook>'
 const bookRels=prolog+'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>'
 const styles=prolog+'<styleSheet xmlns="'+ns+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF263C53"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
 return zip([['[Content_Types].xml',content],['_rels/.rels',rootRels],['xl/workbook.xml',workbook],['xl/_rels/workbook.xml.rels',bookRels],['xl/styles.xml',styles],['xl/worksheets/sheet1.xml',sheetXml(snapshot)]])
}

// Reuse the bounded stored-ZIP writer for another fixed, local spreadsheet template.
export {zip as zipStoredXml}
