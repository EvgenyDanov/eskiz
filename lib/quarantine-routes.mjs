import * as q from './quarantine.mjs'
import {readReplacements,createReplacement} from './defect-replacement.mjs'
import {qrSvg} from './qr.mjs'
export function registerQuarantineRoutes(app,{requireRole,hasRole,listMembers,publicOrigin,broadcast}){
 const manager=requireRole('manager'),staff=requireRole('staff')
 const ctx=req=>{
  const active=!!req.tenant&&listMembers(req.tenant.id).some(m=>m.id===req.member?.id&&m.status==='active'&&['owner','manager','staff'].includes(m.role))
  return {actor:{id:req.member?.id,name:req.member?.name||'Shop operator',active},manager:hasRole(req,'manager')}
 }
 const handle=(fn,write=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const r=fn(req,ctx(req));if(write&&!r.replayed)broadcast?.('inventory',{});res.status(write&&!r.replayed?201:200).json(r)}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'quarantine_invalid'});next(e)}
 }
 app.get('/api/quarantine/reports',staff,handle((req,c)=>q.listReports(req.query,c)))
 app.post('/api/quarantine/reports',staff,handle((req,c)=>q.createReport(req.body,c),true))
 app.get('/api/quarantine/reports/lookup',staff,handle((req,c)=>q.lookupReport(req.query.code,c)))
 app.get('/api/quarantine/reports/:uid',staff,handle((req,c)=>q.readReport(req.params.uid,c)))
 app.get('/api/quarantine/reports/:uid/replacements',staff,handle((req,c)=>readReplacements(req.params.uid,c)))
 app.post('/api/quarantine/reports/:uid/replacements',manager,handle((req,c)=>createReplacement(req.params.uid,req.body,c),true))
 app.get('/api/quarantine/reports/:uid/sources',manager,handle((req,c)=>q.sources(req.params.uid,c)))
 app.post('/api/quarantine/reports/:uid/commands',manager,handle((req,c)=>q.changeReport(req.params.uid,req.body,c),true))
 app.get('/api/quarantine/reports/:uid/label.svg',staff,(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const {uid,display_code}=q.label(req.params.uid,ctx(req)),qr=qrSvg(publicOrigin(req)+'/#/quarantine/'+uid+'?shop='+encodeURIComponent(req.tenant?.slug||'local'),{size:180,label:display_code}).replace('<svg ','<svg x="30" y="12" ')
   res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="228" viewBox="0 0 240 228" role="img" aria-label="${display_code}"><rect width="240" height="228" fill="white"/>${qr}<text x="120" y="213" text-anchor="middle" font-family="sans-serif" font-size="15" fill="black">${display_code}</text></svg>`)
  }catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'quarantine_invalid'});next(e)}
 })
}
