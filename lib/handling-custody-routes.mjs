import * as custody from './handling-custody.mjs'
export function registerHandlingCustodyRoutes(app,{requireRole,hasRole,listMembers}){
 const manager=requireRole('manager'),ctx=req=>({actor:{id:req.member?.id??null,name:req.member?.name||'Shop operator'},manager:hasRole(req,'manager'),
  members:req.tenant&&hasRole(req,'manager')?listMembers(req.tenant.id).filter(m=>m.status==='active').map(({id,name})=>({id,name})):[]})
 const handle=(fn,write=false)=>(req,res,next)=>{
  res.set('Cache-Control','private, no-store')
  try{const r=fn(req,ctx(req));res.status(write&&!r.replayed?201:200).json(r)}
  catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'custody_invalid'});next(e)}
 }
 app.get('/api/handling-custody/locations',manager,handle((req,c)=>custody.listLocations(req.query,c)))
 app.post('/api/handling-custody/locations',manager,handle((req,c)=>custody.createLocation(req.body,c),true))
 app.get('/api/handling-custody/recipients',manager,handle((req,c)=>custody.recipients(c)))
 app.get('/api/handling-custody/mine',handle((req,c)=>custody.mine(req.query,c)))
 app.get('/api/handling-custody/transfers/:id',handle((req,c)=>custody.getTransfer(req.params.id,c)))
 app.get('/api/handling-custody/for-unit/:id',handle((req,c)=>custody.transferForUnit(req.params.id,c)))
 app.get('/api/handling-custody/history/:id',manager,handle((req,c)=>custody.history(req.params.id,req.query,c)))
 app.post('/api/handling-custody/commands',handle((req,c)=>custody.command(req.body,c),true))
}
