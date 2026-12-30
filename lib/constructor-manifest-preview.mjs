import {createHash} from 'node:crypto'

// Exact root manifest v1 from buildMultiOrderExport, Custom-merch-labs-configurator
// f24033eca120816aceca6f06572498a2aea47732. Only a descriptive projection:
// no archive expansion, file reads, network, contact match, SKU match, quote or order write.
export const CONSTRUCTOR_MANIFEST_LIMITS=Object.freeze({file_bytes:4*1024*1024,items:10,quantity:100000,active_sizes:40,pages:300,depth:40,tokens:300000})
const SOURCE=/^[a-z0-9][a-z0-9_-]{0,63}$/
const ID=/^[A-Za-z0-9_.:-]{1,128}$/
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX=/^#[0-9a-f]{6}$/i
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const own=(o,k)=>Object.hasOwn(o,k)
const object=o=>!!o&&typeof o==='object'&&!Array.isArray(o)

export class ConstructorManifestError extends Error {
  constructor(code,field=null,status=400){super(code);this.code=code;this.field=field;this.status=status}
}
const fail=(code,field,status)=>{throw new ConstructorManifestError(code,field,status)}
const bad=field=>fail('constructor_manifest_invalid',field)
const bound=field=>fail('constructor_manifest_limit',field,413)
const requireObject=(o,field)=>object(o)?o:bad(field)
const known=(o,keys,field)=>{for(const k of Object.keys(o))if(!keys.includes(k))bad(field)}
const integer=(n,min,max,field)=>Number.isSafeInteger(n)&&n>=min&&n<=max?n:bad(field)
const string=(s,max,field,allowEmpty=false)=>typeof s==='string'&&(allowEmpty||s.trim())&&s.length<=max&&!/[\u0000-\u001f\u007f]/.test(s)?s:bad(field)
const code=(s,field,pattern=ID)=>typeof s==='string'&&pattern.test(s)?s:bad(field)
const color=(s,field)=>code(s,field,HEX)
// Source aggregate sums integer kopecks, not floating-point unit prices. A ceiling
// far above realistic source quotes keeps integer sums safe. This is not a pricing engine.
const cents=(n,field)=>{
  if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>1e12)bad(field)
  const c=Math.round(n*100)
  if(!Number.isSafeInteger(c)||Math.abs(n-c/100)>0.00001)bad(field)
  return c
}

function decode(bytes) {
  if(!Buffer.isBuffer(bytes))bad('file')
  if(bytes.length>CONSTRUCTOR_MANIFEST_LIMITS.file_bytes)bound('file')
  let text,root
  try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);root=JSON.parse(text)}catch{bad('file')}
  // JSON.stringify from the source never emits duplicate keys. Reject ambiguity
  // even when a native parser would silently retain the last value. Token pass is
  // bounded in bytes, nesting, and node count, and never uses recursion/eval.
  const tokenizer=/"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|[{}\[\]:,]|true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/gy
  const whitespace=/[ \n\r\t]*/y
  const stack=[];let i=0,tokens=0
  while(i<text.length) {
    whitespace.lastIndex=i;whitespace.exec(text);i=whitespace.lastIndex
    if(i===text.length)break
    tokenizer.lastIndex=i
    const match=tokenizer.exec(text)
    if(!match)bad('file')
    const token=match[0];i=tokenizer.lastIndex
    if(++tokens>CONSTRUCTOR_MANIFEST_LIMITS.tokens)bound('file')
    if(token==='{'||token==='['){
      stack.push(token==='{'?new Set():null)
      if(stack.length>CONSTRUCTOR_MANIFEST_LIMITS.depth)bound('file')
    }else if(token==='}'||token===']')stack.pop()
    else if(token[0]==='"'&&stack.at(-1) instanceof Set) {
      whitespace.lastIndex=i;whitespace.exec(text)
      if(text[whitespace.lastIndex]===':'){
        const key=JSON.parse(token),keys=stack.at(-1)
        if(keys.has(key)||['__proto__','prototype','constructor'].includes(key))bad('file')
        keys.add(key)
      }
    }
  }
  return requireObject(root,'manifest')
}

function sourceFolder(index,name) {
  const part=[...name.normalize('NFC').replace(/[^\p{L}\p{N}\s._-]/gu,' ').trim()
    .replace(/\s+/gu,'_').replace(/^[._-]+|[._-]+$/gu,'')].slice(0,64).join('').replace(/[ ._-]+$/u,'')
  return String(index).padStart(2,'0')+'_'+(part||'Изделие')
}

function sizeRows(raw,size,qty,field) {
  if(raw===undefined)return null
  requireObject(raw,field)
  const entries=Object.entries(raw)
  if(!entries.length||entries.length>128)bound(field)
  let sum=0
  const rows=entries.map(([key,n])=>({size:string(key,128,field),quantity:integer(n,0,CONSTRUCTOR_MANIFEST_LIMITS.quantity,field)}))
  for(const row of rows)sum+=row.quantity
  if(sum!==qty||!own(raw,size))bad(field)
  return rows
}

function supplier(raw,field) {
  if(raw===undefined)return null
  requireObject(raw,field)
  const s={paletteId:code(raw.paletteId,field),colorId:code(raw.colorId,field),
    supplier:string(raw.supplier,300,field,true),paletteName:string(raw.paletteName,300,field,true),
    code:string(raw.code,300,field,true),hex:color(raw.hex,field)}
  if(raw.name!==undefined)s.name=string(raw.name,300,field,true)
  // Description is intentionally not returned; the original snapshot is needed for manufacturing.
  return s
}

function priceInfo(raw,qty,field) {
  requireObject(raw,field)
  for(const key of ['problems','warnings']){
    if(!Array.isArray(raw[key])||raw[key].length>1000||raw[key].some(s=>typeof s!=='string'))bad(field+'.'+key)
  }
  const metrics={known:0,print:0,garment:0,unpriced:0}
  let mode='source_reported_total',sourceTotal=null
  if(raw.knownGarmentTotal!==undefined)cents(raw.knownGarmentTotal,field)
  if(raw.price===null){
    metrics.unpriced=1;mode='source_quote_required'
    if(raw.knownGarmentTotal!==undefined){
      metrics.garment=metrics.known=cents(raw.knownGarmentTotal,field);mode='source_blank_only'
    }
  }else{
    const p=requireObject(raw.price,field)
    if(p.qty!==qty||!Array.isArray(p.lines)||!Array.isArray(p.notes))bad(field)
    cents(p.perItem,field)
    metrics.known=cents(p.total,field)
    metrics.garment=p.garmentTotal==null?0:cents(p.garmentTotal,field)
    metrics.print=p.printTotal==null?metrics.known-metrics.garment:cents(p.printTotal,field)
    if(metrics.print<0||metrics.known!==metrics.print+metrics.garment)bad(field)
    if(p.includesPrint!==undefined&&p.includesPrint!==true)bad(field)
    if(p.includesPrint===true&&(p.garmentTotal==null||metrics.print!==0))bad(field)
    if(p.garmentTotal===null){metrics.unpriced=1;mode='source_print_only'}
    else sourceTotal=metrics.known/100
  }
  return {metrics,projection:{state:mode,source_total_rub:sourceTotal,known_part_rub:metrics.known/100,
    known_print_rub:metrics.print/100,known_garment_rub:metrics.garment/100,
    problems_count:raw.problems.length,warnings_count:raw.warnings.length,
    includes_print:raw.price?.includesPrint===true}}
}

export function previewConstructorManifest(bytes,sourceInstance) {
  const instance=code(sourceInstance,'source_instance',SOURCE)
  const root=decode(bytes)
  if(root.version!==1)fail('constructor_manifest_unsupported','version')
  // Only the root multi-order manifest identifies a specific order. A legacy
  // originals/manifest.json, raw webhook, or arbitrary JSON must not pass.
  if(!own(root,'orderId')||!own(root,'draftId')||!own(root,'items')||!own(root,'totals'))
    fail('constructor_manifest_unsupported','manifest')
  known(root,['version','draftId','orderId','totals','techcard','items'],'manifest')
  const orderId=integer(root.orderId,1,Number.MAX_SAFE_INTEGER,'orderId')
  const draftId=code(root.draftId,'draftId',UUID)
  if(root.techcard!=='techcard.pdf')bad('techcard')
  if(!Array.isArray(root.items)||!root.items.length||root.items.length>CONSTRUCTOR_MANIFEST_LIMITS.items)bad('items')
  const ids=new Set(),projection=[],sums={quantity:0,known:0,print:0,garment:0,unpriced:0}
  let activeSizes=0,previousEnd=Math.ceil(root.items.length/7)
  for(const [index,entry] of root.items.entries()){
    const n=index+1,f='items['+index+']',item=requireObject(entry,f)
    known(item,['position','id','folder','productId','productVersion','productName','projectId','quantity','size','sizeQuantities','color','supplierColor','optionId','technique','colorwayId','colorwayName','colorwayCustomHex','menuColor','optionLabel','optionVisual','price','techcard','pages'],f)
    if(item.position!==n)bad(f+'.position')
    const id=code(item.id,f+'.id',UUID)
    if(ids.has(id.toLowerCase()))bad(f+'.id')
    ids.add(id.toLowerCase())
    const name=string(item.productName,300,f+'.productName')
    if(item.folder!==sourceFolder(n,name)||item.techcard!==item.folder+'/techcard.pdf')bad(f+'.folder')
    const page=requireObject(item.pages,f+'.pages')
    known(page,['from','to'],f+'.pages')
    if(page.from!==previousEnd+1)bad(f+'.pages')
    previousEnd=integer(page.to,page.from,CONSTRUCTOR_MANIFEST_LIMITS.pages,f+'.pages')
    const qty=integer(item.quantity,1,CONSTRUCTOR_MANIFEST_LIMITS.quantity,f+'.quantity')
    const size=string(item.size,128,f+'.size',true)
    const sizes=sizeRows(item.sizeQuantities,size,qty,f+'.sizeQuantities')
    activeSizes+=sizes?sizes.filter(x=>x.quantity>0).length:1
    if(activeSizes>CONSTRUCTOR_MANIFEST_LIMITS.active_sizes)bound(f+'.sizeQuantities')
    sums.quantity+=qty
    if(sums.quantity>CONSTRUCTOR_MANIFEST_LIMITS.quantity)bound('totals.quantity')
    const bodyHex=color(item.color,f+'.color'),selectedSupplier=supplier(item.supplierColor,f+'.supplierColor')
    if(selectedSupplier&&selectedSupplier.hex.toLowerCase()!==bodyHex.toLowerCase())bad(f+'.supplierColor')
    const appearance={body_hex:bodyHex,display_swatch:null,colorway_id:null,colorway_name:null,custom_color_hex:null,has_detail_visual:false}
    if(item.colorwayId!==undefined)appearance.colorway_id=code(item.colorwayId,f+'.colorwayId')
    if(item.colorwayName!==undefined)appearance.colorway_name=string(item.colorwayName,300,f+'.colorwayName')
    if(item.colorwayCustomHex!==undefined)appearance.custom_color_hex=color(item.colorwayCustomHex,f+'.colorwayCustomHex')
    if(item.menuColor!==undefined){
      const m=requireObject(item.menuColor,f+'.menuColor')
      appearance.display_swatch={hex:color(m.hex,f+'.menuColor'),name:string(m.name,300,f+'.menuColor',true)}
    }
    if(item.optionVisual!==undefined){requireObject(item.optionVisual,f+'.optionVisual');appearance.has_detail_visual=true}
    if((appearance.colorway_name||appearance.custom_color_hex||appearance.display_swatch)&&!appearance.colorway_id)bad(f+'.colorwayId')
    const price=priceInfo(item.price,qty,f+'.price')
    for(const k of ['known','print','garment','unpriced'])sums[k]+=price.metrics[k]
    projection.push({position:n,source_line_id:id,source_product_id:code(item.productId,f+'.productId'),source_product_version:integer(item.productVersion,1,Number.MAX_SAFE_INTEGER,f+'.productVersion'),
      source_project_id:code(item.projectId,f+'.projectId'),product_name:name,
      option_id:item.optionId===undefined?null:code(item.optionId,f+'.optionId'),
      option_label:item.optionLabel===undefined?null:string(item.optionLabel,500,f+'.optionLabel',true),
      quantity:qty,selected_size:size,size_quantities:sizes,appearance,supplier_color:selectedSupplier,
      technique_label:string(item.technique,300,f+'.technique',true),source_price:price.projection,
      source_document:{archive_relative_reference:item.techcard,pages:{from:page.from,to:page.to},verified:false},eskiz_sku_id:null})
  }
  const totals=requireObject(root.totals,'totals')
  known(totals,['quantity','knownTotal','knownPrintTotal','knownGarmentTotal','total','unpricedItems'],'totals')
  if(totals.quantity!==sums.quantity||totals.unpricedItems!==sums.unpriced||
    cents(totals.knownTotal,'totals.knownTotal')!==sums.known||cents(totals.knownPrintTotal,'totals.knownPrintTotal')!==sums.print||
    cents(totals.knownGarmentTotal,'totals.knownGarmentTotal')!==sums.garment||
    (sums.unpriced?totals.total!==null:cents(totals.total,'totals.total')!==sums.known))bad('totals')
  return {
    read_only:true,can_import:false,source_contract:'custom-merch-multi-order-manifest-v1',
    source:{instance_label:instance,order_id:orderId,draft_id:draftId,sha256:sha(bytes),bytes:bytes.length,
      identity_candidate:sha(JSON.stringify([instance,orderId])),authenticity_verified:false,duplicate_checked:false},
    summary:{positions:projection.length,quantity:sums.quantity,source_reported_total_rub:sums.unpriced?null:sums.known/100,
      source_known_part_rub:sums.known/100,source_known_print_rub:sums.print/100,source_known_garment_rub:sums.garment/100,
      source_unpriced_positions:sums.unpriced,eskiz_price:null},
    items:projection,required_review:['verify_source_installation','select_customer','map_each_line_to_catalog_sku','review_original_artwork_and_specification','review_price_and_approval','confirm_import']
  }
}
