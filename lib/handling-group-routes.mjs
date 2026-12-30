import * as groups from './handling-groups.mjs'
import {qrSvg} from './qr.mjs'
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
export function registerHandlingGroupRoutes(app,{requireRole,publicOrigin}){
 const manager=requireRole('manager'),actor=req=>({id:req.member?.id,name:req.member?.name})
 const handle=(fn,write=false)=>(req,res,next)=>{res.set('Cache-Control','private, no-store');try{const result=fn(req);res.status(write&&!result.replayed?201:200).json(result)}catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'group_invalid'});next(e)}}
 app.get('/api/handling-groups',manager,handle(req=>groups.listGroups(req.query)))
 app.get('/api/handling-groups/candidates',manager,handle(req=>groups.candidates(req.query)))
 app.get('/api/handling-groups/lookup',manager,handle(req=>({group:groups.lookupGroup(req.query.code)})))
 app.get('/api/handling-groups/:uid/history',manager,handle(req=>groups.history(req.params.uid,req.query)))
 app.get('/api/handling-groups/:uid/label.svg',manager,(req,res,next)=>{res.set('Cache-Control','private, no-store');try{const g=groups.getGroup(req.params.uid),url=publicOrigin(req)+'/#/handling-groups/'+g.uid+'?shop='+encodeURIComponent(req.tenant?.slug||'local'),qr=qrSvg(url,{size:180,label:g.display_code}).replace('<svg ','<svg x="30" y="10" '),code=esc(g.display_code),order=esc('Заказ / Order: '+g.job_number)
 res.type('image/svg+xml').send(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="281" viewBox="0 0 240 281" role="img" aria-label="${code}"><rect width="240" height="281" fill="white"/>${qr}<text x="120" y="207" text-anchor="middle" font-family="sans-serif" font-size="16" fill="black">${code}</text><text x="120" y="226" text-anchor="middle" font-family="sans-serif" font-size="11" fill="black" ${String(g.job_number).length>20?'textLength="216" lengthAdjust="spacingAndGlyphs"':''}>${order}</text><text x="120" y="244" text-anchor="middle" font-family="sans-serif" font-size="10" fill="black">Сборная тара (учётная) / Logical group</text><text x="120" y="259" text-anchor="middle" font-family="sans-serif" font-size="9" fill="black">Не перемещение / Not a stock transfer</text><text x="120" y="273" text-anchor="middle" font-family="sans-serif" font-size="9" fill="black">${g.status==='disbanded'?'Расформирован / Disbanded':g.status==='unresolved'?'Требуется проверка / Review required':'Проверьте текущий состав / Scan to review'}</text></svg>`)}catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code||'group_invalid'});next(e)}})
 app.get('/api/handling-groups/:uid',manager,handle(req=>({group:groups.getGroup(req.params.uid)})))
 app.post('/api/handling-groups',manager,handle(req=>groups.createGroup(req.body,actor(req)),true))
 app.post('/api/handling-groups/:uid/commands',manager,handle(req=>groups.changeGroup(req.params.uid,req.body,actor(req)),true))
}
