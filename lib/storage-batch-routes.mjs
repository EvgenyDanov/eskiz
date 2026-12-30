import {previewLocationBatch,createLocationBatch,batchLocationLabels} from './storage-batch.mjs'
const ROOT='/api/storage/location-batch'
const noStore=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
export function registerStorageBatchRoutes(app,{requireRole,trustedOrigin,broadcast}){
 const manager=requireRole('manager'),staff=requireRole('staff')
 const actor=req=>({id:Number.isSafeInteger(req.member?.id)?req.member.id:null,name:req.member?.name||'Shop operator'})
 const context=req=>JSON.stringify([req.tenant?.slug||'single-shop',actor(req).id])
 const handle=(fn,write=false)=>(req,res,next)=>{
  try{const r=fn(req);if(write&&!r.replayed)try{broadcast?.('inventory',{})}catch{/* creation already committed */}
   res.status(write&&!r.replayed?201:200).json(r)
  }catch(e){if(e?.status)return res.status(e.status).json({error:e.code||'storage_batch_invalid',code:e.code||'storage_batch_invalid'});next(e)}
 }
 app.post(ROOT+'/preview',noStore,manager,handle(req=>previewLocationBatch(req.body,context(req))))
 app.post(ROOT, noStore,manager,handle(req=>createLocationBatch(req.body,context(req),actor(req)),true))
 app.post(ROOT+'/labels',noStore,staff,handle(req=>batchLocationLabels(req.body,trustedOrigin(req),req.tenant?.slug)))
}
