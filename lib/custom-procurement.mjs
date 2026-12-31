import {tx} from './db.mjs'
import {readScopedProcurementDemands,readScopedProcurementDemand,readScopedProcurementReceipts} from './procurement.mjs'
const base='/api/custom-workspace/procurement/demands'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const exact=new RegExp('^'+base+'/'+uuid+'$'),receipts=new RegExp('^'+base+'/'+uuid+'/orders/'+uuid+'/receipts$')
export const customProcurementPath=(method,path)=>method==='GET'&&(path===base||exact.test(path)||receipts.test(path))
const invalid=()=>{throw Object.assign(Error('custom_procurement_invalid'),{code:'custom_procurement_invalid',status:400})}
function paging(q,search=false){
 if(Object.keys(q).some(k=>!['page',...(search?['q']:[])].includes(k))||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page))||
 q.q!==undefined&&(typeof q.q!=='string'||q.q.length>120||/[\u0000-\u001f\u007f]/.test(q.q)))invalid()
 return Number(q.page||1)
}
export function registerCustomProcurementRoutes(app,{access,wrap,securedMember,freshWorker}){
 const handle=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const body=access.withProcurementReadAccess(req.tenant.id,req.member.id,()=>freshWorker(req),()=>tx(()=>fn(req)))
  res.json(body)
 })
 app.get(base,handle(req=>readScopedProcurementDemands({page:paging(req.query,true),q:req.query.q})))
 app.get(base+'/:uid',handle(req=>{
  if(Object.keys(req.query).length||!exact.test(req.path))invalid()
  return readScopedProcurementDemand(req.params.uid)
 }))
 app.get(base+'/:uid/orders/:order_uid/receipts',handle(req=>{
  if(!receipts.test(req.path))invalid()
  return readScopedProcurementReceipts(req.params.uid,req.params.order_uid,paging(req.query))
 }))
}
