import test from 'node:test'
import assert from 'node:assert/strict'
import {lineEditorProjection,lineEditToken,prepareLineMetadata,technicalLineFields} from '../lib/job-line-metadata.mjs'
const job={id:1,line_sizes:'[]',sizes:'{}',garment:'',quantities:'',estimate_id:null}
const source='stored'
const first={description:'A',garment:'A',sizes:{M:5},sku:'EXACT',color:null,decoration:'DTF',catalog_variant_id:7,extra:{legacy:'kept'}}
const second={description:'A',garment:'A',sizes:{L:2},sku:'OTHER',decoration:'Screen Print'}
const rows=[first,second]
const lookupVariant=id=>id===7?{sku:'EXACT',unit:'piece',precision:0,variant_archived:0,item_archived:0,product_type:'stock'}:id===9?{sku:'SERVICE',unit:'piece',precision:0,product_type:'service'}:null
const opts={job,rows,source,base:lineEditToken(job,rows,source),manager:true,lookupVariant}
const base=(r)=>({description:r.description,garment:r.garment,sizes:r.sizes})
test('metadata stays with explicitly selected source row, not duplicate names or array order',()=>{
 const changed=prepareLineMetadata([{source_index:1},{source_index:0,color:'Blue'}],[base(second),{...base(first),sizes:{M:6}}],opts)
 assert.deepEqual(changed,[second,{...first,color:'Blue',sizes:{M:6}}])
 assert(!Object.hasOwn(changed[0],'source_index'))
 assert.throws(()=>prepareLineMetadata([{source_index:1},{source_index:1}],[base(second),base(first)],opts),{code:'bad_line_metadata'})
 assert.throws(()=>prepareLineMetadata([{source_index:0}],[base(first)],{...opts,base:'stale'}),{code:'line_editor_stale'})
 assert.throws(()=>prepareLineMetadata([{},{}],[base(first),base(second)],{...opts,base:undefined}),{code:'line_metadata_review'})
 assert.throws(()=>prepareLineMetadata([{source_index:0,sku:'OTHER'}],[base(first)],opts),{code:'bad_line_metadata'})
 assert.throws(()=>prepareLineMetadata([{source_index:null,sku:'SERVICE',catalog_variant_id:9}],[base(first)],opts),{code:'bad_line_metadata'})
 assert.throws(()=>prepareLineMetadata([{source_index:null,sku:'EXACT',catalog_variant_id:7}],[base(first)],{...opts,manager:false}),{code:'line_manager_required'})
 const projected=lineEditorProjection(job,rows,source)
 assert.equal(projected.rows[0].protected_metadata,true)
 assert(!Object.hasOwn(projected.rows[0],'extra'))
 assert.equal(projected.rows[1].source_index,1)
})
test('quote conversion takes only actual nonempty supported technical text, not price details',()=>{
 assert.deepEqual(technicalLineFields({sku:'SKU',style:'',decoration:'DTF',color:null,garment_color:'Black',detail:'Price 123',unit_price:123,catalog_variant_id:7}),{sku:'SKU',decoration:'DTF',garment_color:'Black'})
})
