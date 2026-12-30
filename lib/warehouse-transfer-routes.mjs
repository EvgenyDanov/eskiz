import * as t from './warehouse-transfer.mjs'
import {qrSvg} from './qr.mjs'
export function registerWarehouseTransferRoutes(app,{requireRole,hasRole,listMembers,publicOrigin,broadcast}){
 const manager=requireRole('manager'),staff=requireRole('staff')
 const ctx=req=>{
  const members=req.tenant?listMembers(req.tenant.id).filter(m=>m.status==='active'&&['owner','manager','staff'].includes(m.role)).map(({id,name})=>({id,name})):[]
  return {actor:{id:req.member?.id,name:req.member?.name||'Shop operator',active:members.some(m=>m.id===req.member?.id)},manager:hasRole(req,'manager'),members}
 }
 const handle=(fn,write=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const r=fn(req,ctx(req));if(write&&!r.replayed)broadcast?.('inventory',{});res.status(write&&!r.replayed?201:200).json(r)}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'warehouse_transfer_invalid'});next(e)}
 }
 app.get('/api/warehouse-transfers',staff,handle((req,c)=>t.listTransfers(req.query,c)))
 app.post('/api/warehouse-transfers',manager,handle((req,c)=>t.dispatch(req.body,c),true))
 app.get('/api/warehouse-transfers/members',manager,handle((req,c)=>t.members(c)))
 app.get('/api/warehouse-transfers/lookup',staff,handle((req,c)=>t.lookupTransfer(req.query.code,c)))
 app.get('/api/warehouse-transfers/:uid',staff,handle((req,c)=>t.readTransfer(req.params.uid,c)))
 app.post('/api/warehouse-transfers/:uid/commands',staff,handle((req,c)=>t.changeTransfer(req.params.uid,req.body,c),true))
 app.get('/api/warehouse-transfers/:uid/label.svg',staff,(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const {uid,display_code}=t.label(req.params.uid,ctx(req)),qr=qrSvg(publicOrigin(req)+'/#/warehouse-transfers/'+uid+'?shop='+encodeURIComponent(req.tenant?.slug||'local'),{size:180,label:display_code}).replace('<svg ','<svg x="30" y="12" ')
   res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="228" viewBox="0 0 240 228" role="img" aria-label="${display_code}"><rect width="240" height="228" fill="white"/>${qr}<text x="120" y="213" text-anchor="middle" font-family="sans-serif" font-size="15" fill="black">${display_code}</text></svg>`)
  }catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'warehouse_transfer_invalid'});next(e)}
 })
}
