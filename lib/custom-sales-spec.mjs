import {tx} from './db.mjs'
import {orderForSpecRead,orderForSpecPreview} from './custom-sales-orders.mjs'
import {listScopedSpecHistory,readScopedSpecHistory,previewScopedSpecPositions} from './spec-revisions.mjs'
const base='/api/custom-workspace/orders/:uid/specifications'
const path=/^\/api\/custom-workspace\/orders\/[a-f0-9]{32}\/specifications(?:\/(?:preview|[1-9][0-9]{0,15}))?$/
export const customSalesSpecPath=(method,value)=>method==='GET'&&path.test(value)
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
export function registerCustomSalesSpecRoutes(app,{access,wrap,securedMember,freshWorker,effectiveWorkspaceAccess}){
 const handle=(fn,preview=false)=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const tenant=req.tenant.id,member=req.member.id,uid=req.params.uid
  const body=access.withSalesSpecReadAccess(tenant,member,()=>freshWorker(req),()=>tx(()=>{
   const a=effectiveWorkspaceAccess(access,tenant,member)
   if(!a)fail('custom_access_forbidden',403)
   const jobId=(preview?orderForSpecPreview:orderForSpecRead)(access,tenant,member,a,uid)
   return {order_uid:uid,...fn(req,jobId)}
  }))
  res.json(body)
 })
 app.get(base,handle((req,id)=>{
  const q=req.query
  if(Object.keys(q).some(k=>k!=='page')||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,8}$/.test(q.page)))fail('custom_spec_invalid')
  return listScopedSpecHistory(id,Number(q.page||1))
 }))
 app.get(base+'/preview',handle((req,id)=>{
  if(Object.keys(req.query).length)fail('custom_spec_invalid')
  return previewScopedSpecPositions(id)
 },true))
 app.get(base+'/:number',handle((req,id)=>{
  const n=Number(req.params.number)
  if(Object.keys(req.query).length||!Number.isSafeInteger(n)||n<1||!/^[1-9][0-9]{0,15}$/.test(req.params.number))fail('custom_spec_invalid')
  return readScopedSpecHistory(id,n)
 }))
}
