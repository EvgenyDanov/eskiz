import {placementSummary,previewPlacement,applyPlacement} from './receipt-placement.mjs'
export function registerReceiptPlacementRoutes(app,{requireRole,broadcast}){
 const manager=requireRole('manager'),actor=req=>({id:req.member?.id??null,name:req.member?.name||'Shop operator'}),context=req=>JSON.stringify([req.tenant?.slug||'single-shop',actor(req).id])
 const noStore=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
 const handle=(fn,write=false)=>(req,res,next)=>{try{const r=fn(req);if(write&&!r.replayed)try{broadcast?.('inventory',{})}catch{}
 res.status(write&&!r.replayed?201:200).json(r)}catch(e){if(e.status)return res.status(e.status).json({error:e.code||'receipt_placement_invalid',code:e.code||'receipt_placement_invalid'});next(e)}}
 app.get('/api/storage/receipt-placement/:id',noStore,manager,handle(req=>placementSummary(/^[1-9]\d*$/.test(req.params.id)?Number(req.params.id):NaN)))
 app.post('/api/storage/receipt-placement/preview',noStore,manager,handle(req=>previewPlacement(req.body,context(req))))
 app.post('/api/storage/receipt-placement',noStore,manager,handle(req=>applyPlacement(req.body,context(req),actor(req)),true))
}
