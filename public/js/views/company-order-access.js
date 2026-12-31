import {api,$,esc,fmtDate,fmtTime,routeToken,routeIsCurrent,setPage,guardLeave,confirmModal,go,toast} from '../core.js'
import {t,getLanguage} from '../i18n.js'
import {salesOrderUid,salesOrderDate,salesOrderState} from '../../custom-workspace/desk.js'
const P='/api/custom-access/orders'
const words={title:'Order responsibility',intro:'Assign an employee and/or department only when an order needs restricted sales access.',hint:'New and existing orders have no inferred responsibility. The assignment controls visibility for own or department access; it does not change order status, production, or payment.',back:'All orders',roles:'Roles and access',search:'Order number or title',find:'Find',clear:'Clear',refresh:'Refresh',open:'Assign',order:'Order',stage:'Stage',status:'Status',due:'Due date',employee:'Responsible employee',department:'Responsible department',unassigned:'Unassigned',none:'None',invalid:'No longer available — choose another or clear',save:'Save assignment',saved:'Assignment saved',failed:'Could not load or save the assignment.',stale:'Assignment changed. Reload and review before saving.',uncertain:'Result not confirmed. Reload the assignment and check before saving again.',empty:'No matching orders.',owner:'Only the signed-in owner can manage order responsibility.',unsupported:'Order permissions are not available in this installation.',history:'Assignment history',noHistory:'No explicit assignment changes yet.',historyLimit:'Showing the latest 50 changes.',by:'Changed by',when:'Changed at',previous:'Previous',next:'Next',page:'Page',leave:'Discard unsaved assignment?',leaveHint:'Unsaved responsibility changes will be lost.',discard:'Discard',noEmployee:'Without a responsible employee',noDepartment:'Without a department',scopeWarning:'Own visibility requires the assigned employee; department visibility requires an assigned department. A person assigned to a department must be a member of that department.',invalidChoice:'Choose an eligible employee and active department, or clear the unavailable assignment.',request:'Loading…',orderAccess:'Responsible employee',returnOrder:'Open order responsibility'}
const T=k=>t('company.orderaccess.'+k,words[k]||k),E=x=>esc(x??'')
const contactWords={title:'Contact responsibility',intro:'Assign an employee and/or department only when a contact needs restricted access.',hint:'Contact responsibility is separate from responsibility for orders. Existing contacts are not assigned automatically; no order or financial data changes.',back:'All contacts',search:'Contact name or company',owner:'Only the signed-in owner can manage contact responsibility.',unsupported:'Contact permissions are not available in this installation.',empty:'No matching contacts.',scopeWarning:'Own visibility requires an assigned employee; department visibility requires an assigned department. The responsible employee must belong to that department if specified.'}
const admin=me=>me?.authed===true&&me?.is_owner===true&&me?.custom_access_admin===true
function style(){if(!$('#company-dept-css')){const el=document.createElement('link');el.id='company-dept-css';el.rel='stylesheet';el.href='/css/company-access.css';document.head.append(el)}}
const isId=x=>Number.isSafeInteger(x)&&x>0
const validR=r=>r&&Number.isSafeInteger(r.revision)&&r.revision>=0&&(r.member_id===null||isId(r.member_id))&&(r.department_code===null||typeof r.department_code==='string')
const orderHead=(o,lang)=>`<strong>${E(o.job_number||'—')}</strong><small>${E(o.title||'—')}</small><small>${E(T('stage'))}: ${E(salesOrderState(o.stage,'stage',lang))} · ${E(T('due'))}: ${E(salesOrderDate(o.due_date,lang))}</small>`
let visit=0
export const companyOrderAccessView=(rawUid=null)=>companyRecordAccessView('orders',rawUid)
export const companyContactAccessView=(rawUid=null)=>companyRecordAccessView('contacts',rawUid)
async function companyRecordAccessView(kind,rawUid=null){
 const contact=kind==='contacts',P='/api/custom-access/'+kind,C=contact?'sales.contacts.read':'sales.orders.read',uidKey=contact?'contact_uid':'order_uid',recordKey=contact?'contact':'order'
 const baseT=T;const tr=k=>contact&&Object.hasOwn(contactWords,k)?t('company.contactaccess.'+k,contactWords[k]):baseT(k),H=k=>E(tr(k)),head=(r,lang)=>contact?`<strong>${E(r.name||'—')}</strong><small>${E(r.company||'—')}</small>`:orderHead(r,lang)
 const uid=salesOrderUid(rawUid)?rawUid:null,token=routeToken(),ticket=++visit,current=()=>routeIsCurrent(token)&&ticket===visit,view=$('#view'),lang=getLanguage()==='en'?'en':'ru'
 style();setPage(tr('title'));view.innerHTML=`<p role="status">${H('request')}</p>`
 if(!admin(window.__me)){view.innerHTML=`<section class="company-access-card" role="alert">${H('owner')}</section>`;return}
 let registry=null,query='',page=1,seq=0,dirty=false,busy=false
 const path='/team/roles/'+kind
 const wrap=body=>`<main class="company-access"><header class="ca-header"><div><h1>${H('title')}</h1><p>${H('intro')}</p></div><div class="ca-actions"><a class="btn ghost" href="#/team/roles">${H('roles')}</a>${uid?`<a class="btn ghost" href="#${path}">${H('back')}</a>`:''}</div></header><p class="ca-note">${H('hint')}</p>${body}</main>`
 function denied(key){view.innerHTML=wrap(`<section class="company-access-card" role="alert">${H(key)} <button class="btn ghost" data-ca-retry>${H('refresh')}</button></section>`);view.querySelector('[data-ca-retry]').onclick=()=>load()}
 if(uid)guardLeave(to=>{if(busy)return false;if(!dirty)return true;confirmModal(tr('leave'),tr('leaveHint'),()=>{dirty=false;go(to)},tr('discard'));return false})
 const memberName=(id,active)=>id===null?tr('unassigned'):(registry.accounts.find(a=>a.id===id)?.name||tr('invalid'))+(active===false?' · '+tr('invalid'):'')
 const deptName=(code,active)=>code===null?tr('unassigned'):(registry.departments.find(d=>d.code===code)?.name||code)+(active===false?' · '+tr('invalid'):'')
 async function load(){
  const n=++seq
  try{
   const me=await api.get('/api/auth/me');if(!current()||n!==seq)return;if(!admin(me)){denied('owner');return}
   const data=await api.get('/api/custom-access');if(!current()||n!==seq)return
   if(!Array.isArray(data.capabilities)||!data.capabilities.some(c=>c.id===C)||!Array.isArray(data.accounts)||!Array.isArray(data.roles)||!Array.isArray(data.departments)){denied('unsupported');return}
   registry=data
   if(uid){const d=await api.get(P+'/'+uid+'/responsibility');if(!current()||n!==seq)return;if(d[uidKey]!==uid||d[recordKey]?.[uidKey]!==uid||!validR(d.responsibility)||!Array.isArray(d.history))throw Error('Invalid assignment');dirty=false;detail(d)}
   else {const params=new URLSearchParams({page:String(page)});if(query)params.set('q',query);const d=await api.get(P+'?'+params);if(!current()||n!==seq)return;if(!Array.isArray(d.rows))throw Error('Invalid orders');list(d)}
  }catch(e){if(current()&&n===seq)denied(e.status===403?'owner':'failed')}
 }
 function list(d){
  page=Number.isSafeInteger(d.page)&&d.page>0?d.page:1
  const rows=d.rows.filter(o=>salesOrderUid(o[uidKey])&&validR(o.responsibility))
  view.innerHTML=wrap(`<section class="company-access-card"><form class="ca-order-search"><label>${H('search')}<input class="input" type="search" name="q" maxlength="120" value="${E(query)}"></label><button class="btn primary" type="submit">${H('find')}</button>${query?`<button class="btn ghost" type="button" data-ca-clear>${H('clear')}</button>`:''}<button class="btn ghost" type="button" data-ca-refresh>${H('refresh')}</button></form></section><section class="company-access-card"><div class="ca-order-list">${rows.length?rows.map(o=>`<article class="ca-order-row"><div>${head(o,lang)}</div><div><small>${H('employee')}</small><b>${E(memberName(o.responsibility.member_id,o.responsibility.member_active))}</b></div><div><small>${H('department')}</small><b>${E(deptName(o.responsibility.department_code,o.responsibility.department_active))}</b></div><a class="btn ghost" href="#${path}/${E(o[uidKey])}" data-order-assign>${H('open')} →</a></article>`).join(''):`<p class="dim">${H('empty')}</p>`}</div><div class="ca-order-pager"><button class="btn ghost" data-ca-page="${page-1}" ${page<=1?'disabled':''}>${H('previous')}</button><span>${H('page')} ${page} / ${Number.isSafeInteger(d.pages)?d.pages:1}</span><button class="btn ghost" data-ca-page="${page+1}" ${page>=d.pages?'disabled':''}>${H('next')}</button></div></section>`)
  const form=view.querySelector('form');form.onsubmit=e=>{e.preventDefault();query=form.elements.q.value.trim().slice(0,120);page=1;load()}
  view.querySelector('[data-ca-clear]')?.addEventListener('click',()=>{query='';page=1;load()});view.querySelector('[data-ca-refresh]').onclick=load
  view.querySelectorAll('[data-ca-page]').forEach(b=>b.onclick=()=>{const p=Number(b.dataset.caPage);if(isId(p)){page=p;load()}})
 }
 function detail(d){
  const r=d.responsibility,activeDeps=registry.departments.filter(x=>!x.archived),roleIds=new Set(registry.roles.filter(x=>!x.archived&&x.grants?.some(g=>g.id===C)).map(x=>String(x.id))),accounts=registry.accounts.filter(a=>a.status==='active'&&roleIds.has(String(a.role_id)))
  const opt=(v,label,sel)=>`<option value="${E(v)}"${String(v)===String(sel??'')?' selected':''}>${E(label)}</option>`
  const depValid=r.department_code===null||activeDeps.some(a=>a.code===r.department_code)
  view.innerHTML=wrap(`<div class="ca-columns"><section class="company-access-card"><div class="ca-order-heading">${head(d[recordKey],lang)}</div><form class="ca-form" id="ca-order-responsibility"><label>${H('department')}<select name="department_code" class="input">${opt('',tr('noDepartment'),r.department_code)}${activeDeps.map(x=>opt(x.code,x.name,r.department_code)).join('')}${depValid?'':opt(r.department_code,tr('invalid'),r.department_code)}</select></label><label>${H('employee')}<select name="member_id" class="input"></select></label><p class="ca-note">${H('scopeWarning')}</p><p data-order-access-error class="ca-error" role="alert" hidden></p><div class="ca-actions"><button type="submit" class="btn primary">${H('save')}</button><button type="button" class="btn ghost" data-ca-refresh>${H('refresh')}</button></div></form></section><section class="company-access-card"><h3>${H('history')}</h3>${d.history.length?d.history.map(x=>`<article class="ca-order-history"><b>${H('employee')}: ${E(memberName(x.member_id,null))}</b><span>${H('department')}: ${E(deptName(x.department_code,null))}</span><small>${H('by')}: ${E(x.actor_name||'—')} · ${E(x.changed_at?fmtDate(x.changed_at)+' '+fmtTime(x.changed_at):'—')}</small></article>`).join(''):`<p class="dim">${H('noHistory')}</p>`}${d.truncated===true?`<p class="dim">${H('historyLimit')}</p>`:''}</section></div>`)
  let retryRequired=false
  const form=view.querySelector('form'),dep=form.elements.department_code,emp=form.elements.member_id,submit=form.querySelector('[type=submit]'),err=form.querySelector('[role=alert]')
  const eligible=()=>accounts.filter(a=>!dep.value||a.department_codes.includes(dep.value))
  const options=id=>{const candidates=eligible();emp.innerHTML=opt('',tr('noEmployee'),id)+candidates.map(a=>opt(a.id,a.name,id)).join('')+(id!==null&&id!==''&&!candidates.some(a=>String(a.id)===String(id))?opt(id,tr('invalid'),id):'')}
  options(r.member_id)
  dep.onchange=()=>{const prev=emp.value;if(!prev||eligible().some(a=>String(a.id)===prev))options(prev);else options(null);dirty=true}
  emp.onchange=()=>{dirty=true}
  form.querySelector('[data-ca-refresh]').onclick=()=>{const refresh=()=>{dirty=false;load()};if(!busy){if(dirty)confirmModal(tr('leave'),tr('leaveHint'),refresh,tr('discard'));else refresh()}}
  form.onsubmit=async e=>{
   e.preventDefault();if(!current()||busy||retryRequired)return;err.hidden=true
   const payload={revision:r.revision,member_id:emp.value?Number(emp.value):null,department_code:dep.value||null}
   if(payload.department_code!==null&&!activeDeps.some(d=>d.code===payload.department_code)||payload.member_id!==null&&!eligible().some(a=>a.id===payload.member_id)){err.textContent=tr('invalidChoice');err.hidden=false;return}
   if(payload.member_id===r.member_id&&payload.department_code===r.department_code){dirty=false;toast(tr('saved'));return}
   busy=true;form.querySelectorAll('button,select').forEach(el=>el.disabled=true)
   try{const response=await api.patch(P+'/'+uid+'/responsibility',payload);if(response[uidKey]!==uid||!validR(response.responsibility)||response.responsibility.member_id!==payload.member_id||response.responsibility.department_code!==payload.department_code)throw Error('Unconfirmed assignment')
    if(current()){dirty=false;toast(tr('saved'));await load()}
   }catch(e){if(current()&&form.isConnected){retryRequired=e.status===409||!e.status||e.status>=500;err.textContent=tr(e.status===409?'stale':retryRequired?'uncertain':'failed');err.hidden=false}}
   finally{busy=false;if(form.isConnected){form.querySelectorAll('button,select').forEach(el=>el.disabled=false);submit.disabled=retryRequired}}
  }
 }
 await load()
}
// Legacy order card: show a link only after the owner-only exact resolve succeeds.
export async function mountOrderResponsibility(root,d,current=()=>true){
 if(!root||!admin(window.__me)||d?.kind!=='job'||!isId(d.job?.id)||typeof d.job.job_number!=='string')return
 try{
  const p=new URLSearchParams({job_id:String(d.job.id),job_number:d.job.job_number}),r=await api.get(P+'/resolve?'+p)
  if(!current()||!root.isConnected||!salesOrderUid(r.order_uid)||r.job_number!==d.job.job_number)return
  const a=document.createElement('a');a.className='btn ghost';a.href='#/team/roles/orders/'+r.order_uid;a.textContent=T('orderAccess');a.dataset.orderResponsibility='true';root.append(a)
 }catch{}
}
