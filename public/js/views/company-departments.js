import {api,$,esc,modal,closeModal,confirmModal,routeToken,routeIsCurrent,setPage,toast} from '../core.js'
import {t} from '../i18n.js'
import {departmentRosterDialog} from './department-roster.js'

const words={title:'Departments',intro:'Create departments with your own names and maintain the team used for production planning.',add:'New department',name:'Department name',search:'Find a department',active:'Active',archived:'Archived',all:'All departments',empty:'No departments found.',select:'Select a department to see its team.',organisation:'Organizational department',production:'Production department',team:'Planning team',teamHint:'This team is used for production assignment suggestions. It does not grant access or change existing assignments.',teamEmpty:'No active employees assigned to the planning team.',editTeam:'Choose employees',history:'Planning team and history',archivedHint:'Archived departments are retained for history.',createLink:'Link to production',newRoute:'New production department',noRoute:'No production link',existingRoute:'Existing route department',existingLegacy:'Existing legacy department',advanced:'Production mapping (optional)',advancedHint:'Production identities are permanent. Link exact existing sources, or create a new route identity for this department.',rename:'Rename',archive:'Archive',archiveQuestion:'Archive this department?',archiveHint:'The department remains in history. Active production sources or resources prevent archival.',cannotArchive:'The department is used by active production sources or resources.',save:'Save',cancel:'Cancel',saved:'Department saved.',failed:'Could not save the department. Review the fields and refresh.',stale:'The department changed. Refresh before continuing.',conflict:'This production source is already linked to another department.',loading:'Loading departments…',loadFailed:'Could not load departments.',noAccess:'Only administrators can manage departments.',refresh:'Refresh',members:'Employees',route:'Production route',legacy:'Legacy production',none:'Not linked',technical:'Technical identity',single:'Employee accounts are unavailable in this mode.',teamLoad:'Loading planning team…',teamFailed:'Could not load the planning team.'}
const T=k=>t('company.departments.'+k,words[k]||k),H=k=>esc(T(k)),E=x=>esc(x??'')
const P='/api/production/departments',uid=()=>globalThis.crypto?.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
const opt=(v,label)=>`<option value="${E(v)}">${E(label)}</option>`
function styles(){for(const [id,path] of [['company-dept-css','/css/company-access.css'],['rr-style','/css/production-rules.css']])if(!document.getElementById(id)){const link=document.createElement('link');link.id=id;link.rel='stylesheet';link.href=path;document.head.append(link)}}
let generation=0
export async function companyDepartmentsView(){
 styles();const ticket=++generation,token=routeToken(),current=()=>ticket===generation&&routeIsCurrent(token),view=$('#view')
 setPage(T('title'))
 if(window.__me?.can_manage!==true){view.innerHTML=`<section class="company-access-card" role="alert">${H('noAccess')}</section>`;return}
 let data=null,selected=null,filter='active',search='',seq=0,detailSeq=0
 const single=window.__me?.single_tenant===true
 view.innerHTML=`<div class="company-access"><p role="status">${H('loading')}</p></div>`
 async function load(select=selected){
  const n=++seq
  try{const response=await api.get(P);if(!current()||n!==seq)return
   if(!Array.isArray(response.departments)||!Array.isArray(response.identities))throw Error('Invalid department registry')
   data=response;selected=data.departments.some(d=>d.code===select)?select:null;render();if(selected)await detail(selected)
  }catch(e){if(!current()||n!==seq)return;view.innerHTML=`<section class="company-access-card"><p role="alert">${H(e.status===403?'noAccess':'loadFailed')}</p><button class="btn ghost" data-ca-retry>${H('refresh')}</button></section>`;view.querySelector('[data-ca-retry]').onclick=()=>load()}
 }
 function render(){
  view.innerHTML=`<main class="company-access"><header class="ca-header"><div><h1>${H('title')}</h1><p>${H('intro')}</p></div><div class="ca-actions"><button type="button" class="btn primary" data-ca-add>+ ${H('add')}</button><button type="button" class="btn ghost" data-ca-refresh>${H('refresh')}</button></div></header>
   <div class="ca-columns"><section class="company-access-card"><div class="ca-filters"><label>${H('search')}<input class="input" type="search" data-ca-search value="${E(search)}" autocomplete="off"></label><label>${H('all')}<select class="input" data-ca-filter><option value="active"${filter==='active'?' selected':''}>${H('active')}</option><option value="all"${filter==='all'?' selected':''}>${H('all')}</option><option value="archived"${filter==='archived'?' selected':''}>${H('archived')}</option></select></label></div><div data-ca-list></div></section><section class="company-access-card ca-detail" data-ca-detail aria-live="polite">${H('select')}</section></div></main>`
  view.querySelector('[data-ca-add]').onclick=()=>edit()
  view.querySelector('[data-ca-refresh]').onclick=()=>load()
  view.querySelector('[data-ca-search]').oninput=e=>{search=e.target.value;list()}
  view.querySelector('[data-ca-filter]').onchange=e=>{filter=e.target.value;list()}
  const root=view.querySelector('[data-ca-list]');root.onclick=e=>{const el=e.target.closest('[data-ca-code]');if(!el)return;selected=el.dataset.caCode;list();detail(selected);if(matchMedia('(max-width:760px)').matches)view.querySelector('[data-ca-detail]').scrollIntoView({block:'nearest',behavior:'smooth'})}
  list()
 }
 function list(){
  const q=search.trim().toLocaleLowerCase(),rows=data.departments.filter(d=>(filter==='all'||Boolean(d.archived)===(filter==='archived'))&&(!q||d.name.toLocaleLowerCase().includes(q)))
  view.querySelector('[data-ca-list]').innerHTML=rows.length?rows.map(d=>`<button type="button" class="ca-row" data-ca-code="${E(d.code)}" aria-pressed="${d.code===selected}"><span><strong>${E(d.name)}</strong><small>${H(d.route_department_id||d.legacy_department?'production':'organisation')}</small></span><span class="ca-badge ${d.archived?'is-archived':''}">${H(d.archived?'archived':'active')}</span></button>`).join(''):`<p class="dim">${H('empty')}</p>`
 }
 async function detail(code){
  const d=data.departments.find(x=>x.code===code),panel=view.querySelector('[data-ca-detail]'),n=++detailSeq
  if(!d||!panel)return
  panel.innerHTML=`<div class="ca-detail-head"><div><h2>${E(d.name)}</h2><p>${H(d.route_department_id||d.legacy_department?'production':'organisation')}</p></div><span class="ca-badge ${d.archived?'is-archived':''}">${H(d.archived?'archived':'active')}</span></div>
   <div class="ca-actions">${!d.archived?`<button class="btn ghost" type="button" data-ca-rename>${H('rename')}</button>${d.can_archive?`<button class="btn ghost" type="button" data-ca-archive>${H('archive')}</button>`:''}`:''}</div>${d.archived?`<p class="ca-note">${H('archivedHint')}</p>`:!d.can_archive?`<p class="dim">${H('cannotArchive')}</p>`:''}
   <section class="ca-detail-section"><h3>${H('team')}</h3><p class="ca-note">${H('teamHint')}</p><div data-ca-roster><p role="status">${H(single?'single':'teamLoad')}</p></div></section>
   <details class="ca-detail-section"><summary>${H('technical')}</summary><dl class="ca-kv"><div><dt>${H('technical')}</dt><dd>${E(d.code)}</dd></div><div><dt>${H('route')}</dt><dd>${E(d.route_department_id||T('none'))}</dd></div><div><dt>${H('legacy')}</dt><dd>${E(d.legacy_department||T('none'))}</dd></div></dl></details>`
  panel.querySelector('[data-ca-rename]')?.addEventListener('click',()=>edit(d))
  panel.querySelector('[data-ca-archive]')?.addEventListener('click',()=>archive(d))
  if(single)return
  const roster=panel.querySelector('[data-ca-roster]')
  try{const r=await api.get(P+'/'+encodeURIComponent(code)+'/roster');if(!current()||n!==detailSeq||!roster.isConnected)return
   if(r.department?.code!==code||!Array.isArray(r.recorded))throw Error('Invalid roster')
   const active=r.recorded.filter(m=>m.active),names=active.map(m=>`<li>${E(m.current_name||m.name)}</li>`).join('')
   roster.innerHTML=`<p><b>${H('members')}: ${active.length}</b></p>${names?`<ul class="ca-team-list">${names}</ul>`:`<p class="dim">${H('teamEmpty')}</p>`}<button type="button" class="btn ${r.can_edit?'primary':'ghost'}" data-ca-roster-open>${H(r.can_edit?'editTeam':'history')}</button>`
   roster.querySelector('[data-ca-roster-open]').onclick=()=>departmentRosterDialog(code,current,()=>{if(current()&&selected===code)detail(code)})
  }catch{if(current()&&n===detailSeq&&roster.isConnected)roster.innerHTML=`<p role="alert">${H('teamFailed')}</p><button class="btn ghost" data-ca-team-retry>${H('refresh')}</button>`,roster.querySelector('[data-ca-team-retry]').onclick=()=>detail(code)}
 }
 function error(e){return T(e?.data?.code==='department_stale'?'stale':e?.data?.code==='department_conflict'?'conflict':'failed')}
 function edit(row=null){
  const code=row?.code||'dept-'+uid(),used=new Set(data.departments.flatMap(d=>[d.legacy_department&&'legacy:'+d.legacy_department,d.route_department_id&&'route:'+d.route_department_id].filter(Boolean)))
  const options=kind=>opt('',T('none'))+data.identities.filter(x=>x.source===kind&&!used.has(x.id)).map(x=>opt(x.id.slice(kind.length+1),x.label)).join('')
  modal({title:T(row?'rename':'add'),body:`<form id="ca-dept-form" class="ca-form"><label>${H('name')}<input class="input" name="name" maxlength="120" required value="${E(row?.name)}"></label>${row?'':`<details class="ca-extra"><summary>${H('advanced')}</summary><p class="dim">${H('advancedHint')}</p><label>${H('createLink')}<select class="input" name="route_mode"><option value="none">${H('noRoute')}</option><option value="new">${H('newRoute')}</option><option value="existing">${H('existingRoute')}</option></select></label><label data-ca-existing-route hidden>${H('existingRoute')}<select class="input" name="route">${options('route')}</select></label><label>${H('existingLegacy')}<select class="input" name="legacy">${options('legacy')}</select></label></details>`}<p class="ca-error" role="alert" hidden></p></form>`,footer:`<button class="btn ghost" data-close>${H('cancel')}</button><button type="submit" class="btn primary" form="ca-dept-form">${H('save')}</button>`,onMount:bg=>{
   const form=bg.querySelector('form'),submit=bg.querySelector('[type=submit]'),err=form.querySelector('p[role=alert]')
   if(!row){const mode=form.elements.route_mode;mode.onchange=()=>{const show=mode.value==='existing';form.querySelector('[data-ca-existing-route]').hidden=!show;form.elements.route.required=show;if(!show)form.elements.route.value=''}}
   form.onsubmit=async e=>{e.preventDefault();if(!current()||!form.isConnected||submit.disabled)return;err.hidden=true
    const name=form.elements.name.value.trim();if(!name){form.elements.name.setCustomValidity(T('name'));form.elements.name.reportValidity();form.elements.name.setCustomValidity('');return}
    const payload=row?{name,revision:row.revision}:{code,name,legacy_department:form.elements.legacy.value||null,route_department_id:form.elements.route_mode.value==='new'?code:form.elements.route_mode.value==='existing'?form.elements.route.value:null}
    submit.disabled=true
    try{if(row)await api.put(P+'/'+encodeURIComponent(code),payload);else await api.post(P,payload)
     if(current()&&form.isConnected){closeModal();toast(T('saved'));await load(code)}
    }catch(e){
     // A department creation uses the same opaque identity on every retry.
     // If the request committed but the acknowledgement was lost, verify
     // the exact persisted values before treating it as success.
     if(!row&&current()&&form.isConnected)try{const check=await api.get(P),d=check.departments.find(x=>x.code===code);if(d&&d.name===payload.name&&d.legacy_department===payload.legacy_department&&d.route_department_id===payload.route_department_id){closeModal();toast(T('saved'));await load(code);return}}catch{}
     if(current()&&form.isConnected){err.textContent=error(e);err.hidden=false}
    }finally{if(form.isConnected)submit.disabled=false}
   }
  }})
 }
 function archive(row){confirmModal(T('archiveQuestion'),T('archiveHint'),async()=>{if(!current())return;try{await api.put(P+'/'+encodeURIComponent(row.code),{revision:row.revision,archived:true});toast(T('saved'));await load(row.code)}catch(e){if(current())toast(error(e),true)}},T('archive'))}
 await load()
}
