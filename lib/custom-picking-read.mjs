import {tx} from './db.mjs'
import {readWarehousePickingTasks,readWarehousePickingTask} from './picking.mjs'

const base='/api/custom-workspace/picking/tasks'
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}'
const exact=new RegExp('^'+base+'/'+uuid+'$')
export const customPickingReadPath=(method,path)=>method==='GET'&&(path===base||exact.test(path))
const invalid=()=>{throw Object.assign(Error('custom_picking_invalid'),{code:'custom_picking_invalid',status:400})}
export function registerCustomPickingReadRoutes(app,{access,wrap,securedMember,freshWorker}){
 const read=fn=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  const result=access.withPickingReadAccess(req.tenant.id,req.member.id,()=>freshWorker(req),()=>tx(()=>fn(req)))
  res.json(result)
 })
 app.get(base,read(req=>{
  const q=req.query
  if(Object.keys(q).some(k=>!['page','status'].includes(k))||q.page!==undefined&&(typeof q.page!=='string'||!/^[1-9][0-9]{0,3}$/.test(q.page))||
   q.status!==undefined&&!['open','closed'].includes(q.status))invalid()
  return readWarehousePickingTasks({page:Number(q.page||1),status:q.status})
 }))
 app.get(base+'/:uid',read(req=>{
  if(Object.keys(req.query).length||!exact.test(req.path))invalid()
  return readWarehousePickingTask(req.params.uid)
 }))
}
