import {api,$,esc,routeToken,routeIsCurrent,setPage,guardLeave,confirmModal,go} from '../core.js'
import {getLanguage,t as tr} from '../i18n.js'

const P='/api/custom-access/picking/tasks',E=v=>esc(v??''),uid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x)
const text={
 ru:{title:'Назначение отбора',intro:'Назначайте исполнителя существующей заявке. В списке только сотрудники с разрешением выполнения своих заявок.',back:'Роли и доступ',backTask:'К складской заявке',open:'Открытые заявки',closed:'Закрытые заявки',refresh:'Обновить',assign:'Назначить',detail:'Назначение кладовщика',current:'Текущий исполнитель',legacy:'Прежнее назначение',custom:'Назначение ЭСКИЗ',inactive:'Доступ сотрудника отозван',choose:'Выберите сотрудника',reason:'Причина назначения',save:'Подтвердить назначение',done:'Назначение подтверждено.',no:'Нет доступных заявок.',noCandidates:'Нет активных сотрудников с правом выполнения отбора.',previous:'Назад',next:'Далее',page:'Страница',failed:'Не удалось получить данные.',denied:'Назначения доступны только владельцу.',stale:'Заявка или права изменились. Обновите данные.',uncertain:'Результат не подтверждён. Проверьте тот же запрос, не назначайте повторно.',retry:'Проверить результат / повторить тот же запрос',discard:'Отменить ввод или прекратить проверку неподтверждённого запроса?',leave:'Проверьте назначение перед выходом.',loading:'Загружаем…',warehouse:'Склад',reserved:'В резерве',closedSource:'Исходная потребность закрыта',closedHint:'Назначение закрытой заявки недоступно.'},
 en:{title:'Picking assignment',intro:'Assign an executor to an existing request. Only employees permitted to complete their own picking requests are listed.',back:'Roles and access',backTask:'Back to warehouse request',open:'Open requests',closed:'Closed requests',refresh:'Refresh',assign:'Assign',detail:'Assign picker',current:'Current executor',legacy:'Previous assignment',custom:'ESKIZ assignment',inactive:'Employee access revoked',choose:'Choose an employee',reason:'Reason for assignment',save:'Confirm assignment',done:'Assignment confirmed.',no:'No available requests.',noCandidates:'No active employees with picking work permission.',previous:'Previous',next:'Next',page:'Page',failed:'Could not load data.',denied:'Only the owner may assign requests.',stale:'The request or permissions changed. Refresh.',uncertain:'Result not confirmed. Check the same request; do not assign again.',retry:'Check result / repeat the same request',discard:'Discard input or stop checking the unconfirmed request?',leave:'Check the assignment before leaving.',loading:'Loading…',warehouse:'Warehouse',reserved:'Reserved',closedSource:'Source demand is closed',closedHint:'Closed requests cannot be assigned.'}
}
export async function companyPickingAccessView(id=null){
 const words=text[getLanguage()==='en'?'en':'ru'],T=k=>words[k]||k,H=k=>E(T(k)),view=$('#view'),token=routeToken(),current=()=>routeIsCurrent(token)
 const styles=document.getElementById('company-dept-css');if(!styles){const link=document.createElement('link');link.id='company-dept-css';link.rel='stylesheet';link.href='/css/company-access.css';document.head.append(link)}
 setPage(T('title'));let page=1,status='open',detail=null,pending=null,busy=false,dirty=false,notice='',serial=0
 const isAdmin=m=>m?.authed===true&&m?.is_owner===true&&m?.custom_access_admin===true
 const base=()=>id?P+'/'+id+'/assignment':P+'?'+new URLSearchParams({page:String(page),status})
 const qty=t=>Number.isSafeInteger(t.reserved_minor)&&Number.isInteger(t.precision)&&t.precision>=0&&t.precision<=3?new Intl.NumberFormat(getLanguage()==='en'?'en-GB':'ru-RU',{maximumFractionDigits:t.precision}).format(t.reserved_minor/10**t.precision)+' '+tr('inventory.'+String(t.unit||''),String(t.unit||'')):'—'
 const heading=()=>`<header class="ca-header"><div><h1>${H(id?'detail':'title')}</h1><p>${H('intro')}</p></div><div class="ca-actions">${uid(id)&&detail?.task?.uid===id?`<a class="btn ghost" href="#/warehouse-picks/${E(id)}" data-pick-owner-back-task>${H('backTask')}</a>`:''}<a class="btn ghost" href="${id?'#/team/roles/picking':'#/team/roles'}">${H(id?'previous':'back')}</a></div></header>`
 const shell=body=>{view.innerHTML=`<main class="company-access">${heading()}${notice?`<p class="ca-note" role="status">${E(notice)}</p>`:''}${body}</main>`}
 function fail(e){if(!current())return;pending=null;dirty=false;shell(`<section class="company-access-card"><p role="alert">${H(e.status===401||e.status===403?'denied':'failed')}</p><button class="btn ghost" data-pick-owner-refresh>${H('refresh')}</button></section>`);view.querySelector('[data-pick-owner-refresh]').onclick=load}
 async function load(){
  const n=++serial;shell(`<p role="status">${H('loading')}</p>`)
  try{const me=await api.get('/api/auth/me');if(!current()||n!==serial)return;if(!isAdmin(me)){fail({status:403});return}const d=await api.get(base());if(!current()||n!==serial)return;if(id){if(d.task?.uid!==id||!Array.isArray(d.candidates)||!d.assignment)throw Error('Invalid assignment');detail=d;draw()}else list(d)}
  catch(e){if(current()&&n===serial)fail(e)}
 }
 function list(d){
  if(!Array.isArray(d.rows))throw Error('Invalid list')
  shell(`<section class="company-access-card"><div class="ca-actions"><button class="btn ${status==='open'?'primary':'ghost'}" data-pick-owner-filter="open">${H('open')}</button><button class="btn ${status==='closed'?'primary':'ghost'}" data-pick-owner-filter="closed">${H('closed')}</button><button class="btn ghost" data-pick-owner-refresh>${H('refresh')}</button></div><div class="ca-role-list">${d.rows.length?d.rows.filter(t=>uid(t.uid)).map(t=>`<article class="ca-account-row"><div><strong>${E(t.item_name)} · ${E(t.sku)}</strong><small>${E(t.job_number||'—')} · ${E(t.warehouse)}</small></div><span>${H('reserved')}: ${E(qty(t))}</span><a class="btn ghost" href="#/team/roles/picking/${E(t.uid)}">${H('assign')} →</a></article>`).join(''):`<p class="dim">${H('no')}</p>`}</div><div class="ca-actions"><button class="btn ghost" data-page-dir="-1" ${page<=1?'disabled':''}>${H('previous')}</button><span>${H('page')} ${E(d.page)} / ${E(d.pages)}</span><button class="btn ghost" data-page-dir="1" ${page>=d.pages?'disabled':''}>${H('next')}</button></div></section>`)
  view.querySelectorAll('[data-pick-owner-filter]').forEach(b=>b.onclick=()=>{status=b.dataset.pickOwnerFilter;page=1;load()});view.querySelectorAll('[data-page-dir]').forEach(b=>b.onclick=()=>{page+=Number(b.dataset.pageDir);load()});view.querySelector('[data-pick-owner-refresh]').onclick=load
 }
 function draw(){
  const {task:t,assignment:a,candidates}=detail,eligible=t.status==='open'&&t.source_open===true
  shell(`<section class="company-access-card"><h2>${E(t.item_name)} · ${E(t.sku)}</h2><p>${E(t.job_number||'—')} · ${H('warehouse')}: ${E(t.warehouse)} · ${H('reserved')}: ${E(qty(t))}</p><p><b>${H('current')}:</b> ${E(a.name||'—')} · ${H(a.kind==='custom'?'custom':'legacy')}${a.active===false?' · '+H('inactive'):''}</p>${pending?`<p role="alert">${H('uncertain')}</p><div class="ca-actions"><button class="btn primary" data-pick-owner-retry>${H('retry')}</button><button class="btn ghost" data-pick-owner-discard>${H('refresh')}</button></div>`:eligible&&candidates.length?`<form class="ca-form" data-pick-owner-form><label>${H('choose')}<select class="input" name="member_id" required><option value="">${H('choose')}</option>${candidates.filter(c=>Number.isSafeInteger(c.id)&&c.id>0).map(c=>`<option value="${E(c.id)}">${E(c.name)}</option>`).join('')}</select></label><label>${H('reason')}<textarea class="input" name="reason" maxlength="500" required></textarea></label><div class="ca-actions"><button type="submit" class="btn primary">${H('save')}</button><button type="button" class="btn ghost" data-pick-owner-refresh>${H('refresh')}</button></div></form>`:`<p class="ca-note">${H(eligible?'noCandidates':t.status==='closed'?'closedHint':'closedSource')}</p>`}</section>`)
  const form=view.querySelector('[data-pick-owner-form]')
  if(form){form.oninput=()=>dirty=true;form.onsubmit=e=>{e.preventDefault();if(busy)return;const member_id=Number(form.elements.member_id.value),reason=form.elements.reason.value.trim();if(!member_id||!reason||/[\u0000-\u001f\u007f]/.test(reason))return;pending={revision:t.revision,request_id:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''),member_id,reason};dirty=false;submit()}}
  view.querySelector('[data-pick-owner-retry]')?.addEventListener('click',submit)
  view.querySelector('[data-pick-owner-refresh]')?.addEventListener('click',()=>{
   if(busy||!current())return
   const refresh=()=>{if(!busy&&current()){dirty=false;load()}}
   if(dirty)confirmModal(T('discard'),T('leave'),refresh,T('refresh'));else refresh()
  })
  view.querySelector('[data-pick-owner-discard]')?.addEventListener('click',()=>{
   if(busy||!current())return
   confirmModal(T('discard'),T('leave'),()=>{if(!busy&&current()){pending=null;load()}},T('refresh'))
  })
 }
 async function submit(){if(!current()||busy||!pending)return;busy=true;const enabled=Array.from(view.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)'));enabled.forEach(x=>x.disabled=true)
  try{const d=await api.post(base(),pending);if(!current())return;if(d.task?.uid!==id||typeof d.replayed!=='boolean'||!d.assignment)throw Error('Unconfirmed assignment');pending=null;notice=T('done');detail=d;draw()}
  catch(e){if(!current())return;if([400,403,404,409].includes(e.status)){pending=null;notice=T('stale');await load()}else draw()}
  finally{busy=false;enabled.forEach(x=>{if(x.isConnected)x.disabled=false})}
 }
 guardLeave(to=>{if(!current())return true;if(busy)return false;if(!dirty&&!pending)return true;confirmModal(T('discard'),T('leave'),()=>{dirty=false;pending=null;go(to)},T('refresh'));return false})
 if(id&&!uid(id)||!isAdmin(window.__me)){fail({status:403});return}
 await load()
}
