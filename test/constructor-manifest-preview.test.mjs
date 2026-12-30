import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {previewConstructorManifest,CONSTRUCTOR_MANIFEST_LIMITS,ConstructorManifestError} from '../lib/constructor-manifest-preview.mjs'

const file=new URL('./fixtures/constructor-manifest-v1.synthetic.json',import.meta.url)
const knownFile=new URL('./fixtures/constructor-manifest-v1-known.synthetic.json',import.meta.url)
const source=readFileSync(file),known=readFileSync(knownFile)
const decode=bytes=>JSON.parse(bytes.toString('utf8'))
const encode=x=>Buffer.from(JSON.stringify(x))
const preview=(bytes=source,label='labs-custom-merch-ru')=>previewConstructorManifest(bytes,label)
const rejected=(fn,code,field)=>assert.throws(fn,e=>e instanceof ConstructorManifestError&&e.code===code&&(!field||e.field===field))
const mutate=(fn,bytes=source)=>{const a=decode(bytes);fn(a);return encode(a)}

test('actual upstream synthetic ZIP-root manifest retains distinct positions and incomplete pricing, not an Eskiz quote',()=>{
  const p=preview()
  assert.equal(p.read_only,true);assert.equal(p.can_import,false);assert.equal(p.source.authenticity_verified,false);assert.equal(p.source.duplicate_checked,false)
  assert.equal(p.source.order_id,123)
  assert.equal(p.source.sha256,createHash('sha256').update(source).digest('hex'))
  assert.deepEqual(p.summary,{positions:3,quantity:9,source_reported_total_rub:null,source_known_part_rub:2990,source_known_print_rub:1050,source_known_garment_rub:1940,source_unpriced_positions:2,eskiz_price:null})
  assert.deepEqual(p.items.map(i=>i.source_product_id),['apparel','apparel','mug'])
  assert.notEqual(p.items[0].source_line_id,p.items[1].source_line_id)
  assert.notEqual(p.items[0].source_project_id,p.items[1].source_project_id)
  assert.deepEqual(p.items.map(i=>i.source_price.state),['source_reported_total','source_print_only','source_quote_required'])
  assert.deepEqual(p.items.map(i=>i.eskiz_sku_id),[null,null,null])
  assert.equal(p.items[0].size_quantities,null,'No fabricated size breakdown')
  assert.equal(p.items[2].source_document.verified,false)
  assert(!JSON.stringify(p).includes('dtfGroups'))
})
test('actual upstream synthetic complete quote with supplier and size row, colorway menu swatch differs from body, bundled rate remains source-only',()=>{
  const p=preview(known)
  assert.equal(p.summary.source_reported_total_rub,5000)
  assert.equal(p.summary.eskiz_price,null)
  assert.deepEqual(p.items[0].size_quantities,[{size:'M',quantity:2}])
  assert.equal(p.items[0].supplier_color.code,'TEST-ART-55')
  assert.equal(p.items[1].appearance.body_hex,'#ffffff')
  assert.equal(p.items[1].appearance.display_swatch.hex,'#00aadd')
  assert.equal(p.items[1].appearance.has_detail_visual,true)
  assert.equal(p.items[1].source_price.includes_print,true)
  assert.equal(p.items[1].source_price.known_print_rub,0)
  assert.equal(p.items[1].source_price.known_garment_rub,2640)
})
test('known blank price with unresolved application remains partial, never final even if all other lines are priced',()=>{
  const bytes=mutate(x=>{x.items[2].price.knownGarmentTotal=1200;x.totals.knownTotal+=1200;x.totals.knownGarmentTotal+=1200})
  const p=preview(bytes)
  assert.equal(p.summary.source_reported_total_rub,null)
  assert.equal(p.summary.source_known_part_rub,4190)
  assert.equal(p.items[2].source_price.state,'source_blank_only')
  assert.equal(p.items[2].source_price.source_total_rub,null)
  assert.equal(p.items[2].source_price.known_garment_rub,1200)
  assert.equal(p.summary.eskiz_price,null)
})
test('byte fingerprint and candidate source identity are deterministic and separate across installations; changed bytes remain detectable',()=>{
  const a=preview(),b=preview(),c=preview(source,'maker-repost32-ru')
  assert.deepEqual(a,b);assert.notEqual(a.source.identity_candidate,c.source.identity_candidate);assert.equal(a.source.sha256,c.source.sha256)
  const d=preview(Buffer.concat([source,Buffer.from('\n')]))
  assert.notEqual(a.source.sha256,d.source.sha256)
  assert.equal(a.source.identity_candidate,d.source.identity_candidate)
  rejected(()=>preview(source,'https://external.test'),'constructor_manifest_invalid','source_instance')
})
test('reject legacy manifests, unsigned webhook, incorrect version, duplicated identity, invalid refs, quantity, totals, and price inconsistency',()=>{
  for(const obj of [{version:1,layers:[]},{event:'order.created',orderId:123,customer:{}},{version:2,draftId:'x',orderId:1,items:[],totals:{}}])
    rejected(()=>preview(encode(obj)),'constructor_manifest_unsupported')
  for(const fn of [
    x=>x.items[1].id=x.items[0].id,
    x=>x.items[0].position=0,
    x=>x.items[0].folder='../outside',
    x=>x.items[0].techcard='https://external.test/secret',
    x=>x.items[0].pages.from=1,
    x=>x.items[0].pages.to=301,
    x=>x.items[0].quantity=0,
    x=>x.items[0].quantity=2.5,
    x=>x.items[0].sizeQuantities={M:1},
    x=>x.items[0].price.price.qty=10,
    x=>x.items[0].price.price.total=0,
    x=>x.totals.knownTotal=0,
    x=>x.totals.total=2990,
    x=>x.totals.unpricedItems=0,
    x=>x.customer={name:'private'},
  ])rejected(()=>preview(mutate(fn)),'constructor_manifest_invalid')
  rejected(()=>preview(mutate(x=>x.items[0].supplierColor.hex='#000000',known)),'constructor_manifest_invalid','items[0].supplierColor')
  rejected(()=>preview(mutate(x=>x.items[1].price.price.printTotal=4,known)),'constructor_manifest_invalid')
})
test('bounds and hostile input fail closed without echoing file values',()=>{
  rejected(()=>preview(Buffer.from([0xff])),'constructor_manifest_invalid','file')
  rejected(()=>preview(Buffer.alloc(CONSTRUCTOR_MANIFEST_LIMITS.file_bytes+1)),'constructor_manifest_limit','file')
  rejected(()=>preview(Buffer.from('{"version":1,"v\\u0065rsion":1}')),'constructor_manifest_invalid','file')
  rejected(()=>preview(Buffer.from('{"version":1,"__proto__":{}}')),'constructor_manifest_invalid','file')
  rejected(()=>preview(Buffer.from('{"a":'+('['.repeat(50))+'null'+(']'.repeat(50))+'}')),'constructor_manifest_limit','file')
  rejected(()=>preview(mutate(x=>x.items[0].price.extra=Array.from({length:CONSTRUCTOR_MANIFEST_LIMITS.tokens},()=>0))),'constructor_manifest_limit','file')
  const bad=mutate(x=>x.items[0].price.price.total='PRIVATE_TEST_SECRET')
  assert.throws(()=>preview(bad),e=>!JSON.stringify(e).includes('PRIVATE_TEST_SECRET'))
  // Arbitrary unrelated fields within opaque print plans are never followed or emitted.
  const safe=preview(mutate(x=>x.items[0].price.dtfGroups[0].url='https://external.invalid/private'))
  assert(!JSON.stringify(safe).includes('external.invalid'))
})
test('offline CLI entry point uses the same preview and reports failures without credentials or network',()=>{
  const bin=new URL('../bin/preview-constructor-order.mjs',import.meta.url)
  const script=spawnSync(process.execPath,[bin.pathname,'labs-custom-merch-ru',file.pathname],{encoding:'utf8',timeout:10000})
  assert.equal(script.status,0,script.stderr);assert.deepEqual(JSON.parse(script.stdout),preview())
  const failure=spawnSync(process.execPath,[bin.pathname,'bad/source',file.pathname],{encoding:'utf8',timeout:10000})
  assert.equal(failure.status,1);assert.equal(failure.stdout,'')
  assert.equal(JSON.parse(failure.stderr).code,'constructor_manifest_invalid')
})
