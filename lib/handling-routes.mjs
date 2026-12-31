import {binReturnSummary,previewBinReturn,applyBinReturn} from './handling-bin-return.mjs'
import * as hu from './handling-units.mjs'
import { qrSvg } from './qr.mjs'
const xml=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
export function registerHandlingRoutes(app,{requireRole,publicOrigin}){
 const manager=requireRole('manager'),actor=req=>({id:req.member?.id??null,name:req.member?.name||'Shop operator'})
 const handle=(fn,write=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const r=fn(req);res.status(write&&!r.replayed?201:200).json(r)}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'handling_invalid'});next(e)}
 }
 app.get('/api/handling-units',manager,handle(req=>hu.listUnits(req.query)))
 app.get('/api/handling-units/lookup',manager,handle(req=>({unit:hu.lookupUnit(req.query.code)})))
 const context=req=>JSON.stringify([req.tenant?.slug||'single-shop',actor(req).id])
 app.get('/api/handling-units/:id/bin-returns',manager,handle(req=>binReturnSummary(req.params.id)))
 app.post('/api/handling-bin-returns/preview',manager,handle(req=>previewBinReturn(req.body,context(req))))
 app.post('/api/handling-bin-returns',manager,handle(req=>applyBinReturn(req.body,context(req),actor(req)),true))
 app.get('/api/handling-units/:id/history',manager,handle(req=>hu.history(req.params.id,req.query)))
 app.get('/api/handling-units/:id/label.svg',manager,(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{
   const unit=hu.readUnit(req.params.id)
   const url=publicOrigin(req)+'/#/handling-units/'+unit.id+'?shop='+encodeURIComponent(req.tenant?.slug||'local')
   const code=xml(unit.display_code),qr=qrSvg(url,{size:180,label:unit.display_code}).replace('<svg ','<svg x="30" y="12" ')
   const scope=unit.demand_kind==='job'?'Заказ / Order: '+unit.job_number:'Пополнение / Stock',scopeText=xml(scope)
   res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="251" viewBox="0 0 240 251" role="img" aria-label="${code}"><rect width="240" height="251" fill="white"/>${qr}<text x="120" y="213" text-anchor="middle" font-family="sans-serif" font-size="15" ${unit.display_code.length>24?'textLength="216" lengthAdjust="spacingAndGlyphs"':''} fill="black">${code}</text><text x="120" y="235" text-anchor="middle" font-family="sans-serif" font-size="11" ${scope.length>34?'textLength="216" lengthAdjust="spacingAndGlyphs"':''} fill="black">${scopeText}</text></svg>`)
  }catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'handling_invalid'});next(e)}
 })
 app.get('/api/handling-units/:id',manager,handle(req=>({unit:hu.readUnit(req.params.id)})))
 app.post('/api/handling-commands',manager,handle(req=>hu.command(req.body,actor(req)),true))
}
