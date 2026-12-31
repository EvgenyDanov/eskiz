import {all,get,tx} from './db.mjs'
import {cellReserved} from './picking-balances.mjs'
import {lookupVariants,readAddressPosition,command} from './storage.mjs'

const uuid='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const validUid=new RegExp('^'+uuid+'$'),cellPath=new RegExp('^/api/custom-workspace/cells/'+uuid+'$')
const reads=new Set(['/api/custom-workspace/cells','/api/custom-workspace/warehouse/variants','/api/custom-workspace/warehouse/cell-position'])
const commandPath='/api/custom-workspace/warehouse/commands'
export const customWarehousePath=(method,path)=>method==='GET'&&(reads.has(path)||cellPath.test(path))||method==='POST'&&path===commandPath
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const integer=v=>typeof v==='string'&&/^[1-9][0-9]*$/.test(v)&&Number.isSafeInteger(Number(v))&&Number(v)>0?Number(v):fail('custom_warehouse_invalid')
function page(q,allowed){
 if(Object.keys(q).some(k=>!allowed.includes(k))||q.page!==undefined&&(typeof q.page!=='string'||! /^[1-9][0-9]{0,3}$/.test(q.page)))fail('custom_page_invalid')
 return Number(q.page||1)
}
const pageResult=(rows,page,total)=>({rows,page,pages:Math.max(1,Math.ceil(total/25)),total})
const variantProjection=v=>({variant_id:v.variant_id,sku:v.sku,item_name:v.item_name,unit:v.unit,precision:v.precision})
const cellsFrom=" FROM storage_locations l JOIN inventory_warehouses w ON w.id=l.warehouse_id WHERE l.kind='bin' AND l.archived=0 AND w.archived=0"
const cellFields='SELECT l.uid,l.path,l.name,l.warehouse_id,w.name warehouse_name'
export function registerCustomWarehouseRoutes(app,{access,wrap,securedMember,freshWorker,broadcast}){
 const handle=(mode,fn)=>wrap(req=>req.role==='custom'&&securedMember(req),(req,res)=>{
  // Hold control lock through the tenant read/command; no external calls or response while locked.
  const result=access.withWarehouseAccess(req.tenant.id,req.member.id,()=>freshWorker(req),mode,()=>fn(req))
  if(result.write&&!result.body.replayed)broadcast?.('inventory',{})
  res.status(result.status||200).json(result.body)
 })
 app.get('/api/custom-workspace/cells',handle('read',req=>tx(()=>{
  const p=page(req.query,['page','warehouse_id']),warehouse=req.query.warehouse_id===undefined?null:integer(req.query.warehouse_id)
  const from=cellsFrom+' AND (? IS NULL OR l.warehouse_id=?)'
  const total=get('SELECT count(*) n'+from,warehouse,warehouse).n
  return {body:pageResult(all(cellFields+from+' ORDER BY l.path,l.uid LIMIT 25 OFFSET ?',warehouse,warehouse,25*(p-1)),p,total)}
 })))
 app.get('/api/custom-workspace/cells/:uid',handle('read',req=>tx(()=>{
  if(Object.keys(req.query).length||!validUid.test(req.params.uid))fail('custom_cell_invalid')
  const location=get(cellFields+cellsFrom+' AND l.uid=?',req.params.uid);if(!location)fail('custom_cell_missing',404)
  const stock=all('SELECT c.variant_id,v.sku,i.name item_name,i.unit,i.precision,c.quantity_minor,c.revision FROM storage_current c JOIN inventory_variants v ON v.id=c.variant_id JOIN inventory_items i ON i.id=v.item_id WHERE c.location_uid=? AND c.quantity_minor>0 ORDER BY v.sku_key,v.id LIMIT 2001',location.uid)
  if(stock.length>2000)fail('custom_cell_limit',422)
  return {body:{location,stock:stock.map(row=>{const reserved_minor=cellReserved(location.uid,row.variant_id);if(!Number.isSafeInteger(reserved_minor)||reserved_minor<0||reserved_minor>row.quantity_minor)fail('custom_cell_integrity',409);return {...row,reserved_minor,available_minor:row.quantity_minor-reserved_minor}})}}
 })))
 app.get('/api/custom-workspace/warehouse/variants',handle('work',req=>tx(()=>{
  const p=page(req.query,['page','q']),q=req.query.q
  if(typeof q!=='string'||!q.trim()||q.length>120)fail('custom_warehouse_invalid')
  const r=lookupVariants({q,page:String(p),page_size:'25'},{stockIdentityOnly:true})
  return {body:{rows:r.rows.map(variantProjection),exact_barcode:r.exact_barcode,total:r.total,page:r.page,pages:r.pages}}
 })))
 app.get('/api/custom-workspace/warehouse/cell-position',handle('work',req=>tx(()=>{
  if(Object.keys(req.query).length!==2||typeof req.query.cell_uid!=='string'||!validUid.test(req.query.cell_uid))fail('custom_warehouse_invalid')
  const id=integer(req.query.variant_id),r=readAddressPosition(req.query.cell_uid,id)
  return {body:{...r,variant:variantProjection(r.variant)}}
 })))
 app.post(commandPath,handle('work',req=>{
  const b=req.body
  if(Object.keys(req.query).length||!b||typeof b!=='object'||Array.isArray(b)||b.physical_confirmed!==true||typeof b.reason!=='string'||!b.reason.trim())fail('custom_warehouse_confirmation')
  const {physical_confirmed,...input}=b
  const result=command(input,{id:req.member.id,name:req.member.name},{stockOnly:true})
  return {status:result.replayed?200:201,body:result,write:true}
 }))
}
