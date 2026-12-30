import * as storage from './storage.mjs'
import {qrSvg} from './qr.mjs'
const xml=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
export function registerStorageRoutes(app,{requireRole,hasRole,publicOrigin,broadcast}){
 const manager=requireRole('manager'),staff=requireRole('staff'),actor=req=>({id:req.member?.id??null,name:req.member?.name||'Shop operator'})
 const handle=(fn,write=false)=>(req,res,next)=>{res.set('Cache-Control','private, no-store');try{const r=fn(req);if(write&&!r.replayed)broadcast?.('inventory',{});res.status(write&&!r.replayed?201:200).json(r)}catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'storage_invalid'});next(e)}}
 app.get('/api/storage/locations',staff,handle(req=>storage.listLocations(hasRole(req,'manager'))))
 app.post('/api/storage/locations',manager,handle(req=>storage.createLocation(req.body),true))
 app.get('/api/storage/locations/:uid/qr',staff,(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const location=storage.readLocation(req.params.uid);if(location.kind!=='bin')return res.status(400).json({error:'Only storage cells have QR labels.',code:'storage_invalid'})
   const qr=qrSvg(publicOrigin(req)+'/#/storage/'+location.uid+'?shop='+encodeURIComponent(req.tenant?.slug||'local'),{size:180,label:location.path}).replace('<svg ','<svg x="30" y="12" ');const code=xml(location.path)
   res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="228" viewBox="0 0 240 228" role="img" aria-label="${code}"><rect width="240" height="228" fill="white"/>${qr}<text x="120" y="213" text-anchor="middle" font-family="sans-serif" font-size="14" ${location.path.length>25?'textLength="216" lengthAdjust="spacingAndGlyphs"':''} fill="black">${code}</text></svg>`)
  }catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code});next(e)}
 })
 app.get('/api/storage/locations/:uid',staff,handle(req=>storage.detailLocation(req.params.uid)))
 app.put('/api/storage/locations/:uid',manager,handle(req=>storage.archiveLocation(req.params.uid,req.body),true))
 app.post('/api/storage/commands',manager,handle(req=>storage.command(req.body,actor(req)),true))
 app.get('/api/storage/lookup',staff,handle(req=>storage.lookupVariants(req.query)))
 app.get('/api/storage/lookup/:variantId',staff,handle(req=>storage.lookupStock(req.params.variantId,req.query)))
 app.get('/api/storage/pick-preview',staff,handle(req=>storage.pickPreview(req.query.demand_uid,req.query.warehouse_id,req.query.include_all)))
}
