// Display preferences only; never consulted by the action authorization gate.
// A role's current grants are the only universe of IDs; profile is a fixed fallback.
const invalid=()=>{throw Object.assign(Error('custom_layout_invalid'),{code:'custom_layout_invalid',status:400})}
const isIds=x=>Array.isArray(x)&&x.every(id=>typeof id==='string')&&new Set(x).size===x.length
const IDs=(grants,registry)=>{
 const granted=new Set(grants.map(g=>g.id))
 return registry.filter(c=>granted.has(c.id)).map(c=>c.id)
}
export function normalizeWorkspaceLayout(body,grants,registry){
 const keys=['revision','role_revision','order','hidden','start']
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==keys.length||keys.some(k=>!Object.hasOwn(body,k)))invalid()
 if(!Number.isSafeInteger(body.revision)||body.revision<0||!Number.isSafeInteger(body.role_revision)||body.role_revision<1)invalid()
 const allowed=IDs(grants,registry)
 if(!isIds(body.order)||body.order.length!==allowed.length||body.order.some(id=>!allowed.includes(id))||
 !isIds(body.hidden)||body.hidden.some(id=>!allowed.includes(id))||
 typeof body.start!=='string'||(body.start!=='profile'&&(!allowed.includes(body.start)||body.hidden.includes(body.start))))invalid()
 return {order:[...body.order],hidden:body.order.filter(id=>body.hidden.includes(id)),start:body.start}
}
export function projectWorkspaceLayout(stored,grants,registry){
 const allowed=IDs(grants,registry)
 const revision=Number.isSafeInteger(stored?.revision)&&stored.revision>=0?stored.revision:0
 const order=isIds(stored?.order)?stored.order.filter(id=>allowed.includes(id)):[]
 for(const id of allowed)if(!order.includes(id))order.push(id)
 const hidden=isIds(stored?.hidden)?order.filter(id=>stored.hidden.includes(id)):[]
 const visible=order.filter(id=>!hidden.includes(id))
 const start=stored?.start==='profile'||visible.includes(stored?.start)?stored.start:(visible[0]||'profile')
 return {revision,order,hidden,start}
}
