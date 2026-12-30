import multer from 'multer'
import { parseCounterparties, previewCounterparties, importCounterparties, getCounterpartyDetails } from './contact-counterparty-import.mjs'
import { getDb } from './db.mjs'

const MAX_FILE=8*1024*1024
// Max 2 in-flight uploads process-wide, bounded by total transfer time and multipart limits.
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_FILE,files:1,fields:5,parts:7,fieldSize:4096,fieldNameSize:64}}).single('file')
let active=0
function receive(req,res,next){
 if(active>=2)return res.status(429).json({error:'Too many imports in progress.',code:'counterparty_busy'})
 active++
 let released=false
 const release=()=>{if(!released){released=true;active--;clearTimeout(timer)}}
 const timer=setTimeout(()=>{release();req.destroy()},30000)
 res.once('finish',release);res.once('close',release)
 upload(req,res,err=>{
  clearTimeout(timer)
  if(released)return
  if(err){release();return res.status(err.code==='LIMIT_FILE_SIZE'?413:400).json({error:'The XLSX upload exceeds its limits or is malformed.',code:'counterparty_limit'})}
  next()
 })
}
export function registerContactCounterpartyRoutes(app,{requireRole,reTenant}) {
 const manager=requireRole('manager'),noStore=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
 const actor=req=>Number.isSafeInteger(req.member?.id)?req.member.id:null
 const tenant=req=>JSON.stringify([req.tenant?.slug||'single-shop',actor(req)])
 const handle=fn=>(req,res,next)=>{
  try{const result=fn(req);res.status(result.status||200).json(result.body)}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'counterparty_invalid'});next(e)}
 }
 app.post('/api/import/counterparties/preview',noStore,manager,receive,reTenant,handle(req=>{if(Object.keys(req.body||{}).length)return {status:400,body:{error:'Invalid preview fields.',code:'counterparty_file'}};return {body:previewCounterparties(getDb(),parseCounterparties(req.file?.buffer),tenant(req))}}))
 app.post('/api/import/counterparties',noStore,manager,receive,reTenant,handle(req=>{const fields=['preview_hash','selected','request_id','confirmed','ack_warnings'];if(Object.keys(req.body||{}).length!==fields.length||fields.some(k=>typeof req.body[k]!=='string'))return {status:400,body:{error:'Invalid import fields.',code:'counterparty_confirmation'}};return {body:importCounterparties(getDb(),parseCounterparties(req.file?.buffer),tenant(req),req.body,actor(req))}}))
 app.get('/api/contacts/:id/counterparty',noStore,manager,handle(req=>{
  const id=Number(req.params.id)
  if(!/^[1-9]\d*$/.test(req.params.id)||!Number.isSafeInteger(id)||!getDb().prepare('SELECT 1 FROM contacts WHERE id=?').get(id))return{status:404,body:{error:'Contact not found'}}
  return {body:{counterparty:getCounterpartyDetails(getDb(),id)}}
 }))
}
