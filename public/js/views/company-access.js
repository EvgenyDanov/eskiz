import {api,$,esc,modal,closeModal,confirmModal,routeToken,routeIsCurrent,setPage,toast,guardLeave,go} from '../core.js'
import {t,getLanguage} from '../i18n.js'
import {deskSections,deskLayout,scopeLabel} from '../../custom-workspace/desk.js'

const P='/api/custom-access'
const WORDS={roles:'Roles and access',workspaces:'Workspaces',intro:'Define custom roles with the operations actually available in this restricted pilot.',pilot:'Custom access pilot: read-only storage bins and production tasks. Other operations remain unavailable in custom roles. Existing system roles and accounts are not converted.',owner:'Only the signed-in owner can administer custom access.',create:'New role',copy:'Copy role',archive:'Archive role',archived:'Archived',active:'Active',name:'Role name',select:'Select a role or create a new one.',noRoles:'No custom roles yet.',noGrant:'No work areas granted',noAccess:'No access',scopeOwn:'Own',scopeDepartment:'Assigned departments',scopeAll:'All permitted records',area:'Area',read:'View',createOp:'Create',edit:'Edit',confirm:'Confirm',remove:'Delete',unsupported:'Not available in the pilot',matrixHint:'Only the supported cells can be edited. A blank permission grants nothing.',warehouse:'Warehouse · bins and contents',tasks:'Production · tasks',save:'Save',cancel:'Cancel',saved:'Saved.',failed:'Could not save. Check the fields and retry.',stale:'The record changed. Refresh and review it before saving.',uncertain:'Result not confirmed. Refresh the list before trying again.',refresh:'Refresh',members:'Employees and access',grants:'Permissions',assigned:'Employees assigned',draft:'Role draft',archivedHint:'Archived roles cannot be assigned.',archiveQuestion:'Archive this role?',archiveHint:'A role can be archived only after all accounts using it have been reassigned.',preview:'Workspace preview',previewHint:'Preview of the menu derived from granted permissions. Department access requires an active assigned department linked to production. Configure menu order in Workspaces.',previewDraft:'Preview of unsaved settings',profile:'My profile',profileHint:'Own profile is available to every signed-in custom employee.',none:'No working sections',leave:'Discard unsaved role changes?',leaveHint:'The draft has not been saved.',discard:'Discard changes',accounts:'Employees with custom roles',accountsIntro:'Custom roles are assigned to new restricted accounts in this pilot. Existing employee accounts keep their existing access until a separate migration is implemented.',addAccount:'Add employee with custom role',addRoleFirst:'Create an active custom role first.',accountName:'Employee name',email:'Sign-in email',password:'Temporary password',passwordHint:'Use at least 8 characters without spaces. Share the temporary password securely and ask the employee to change it.',role:'Role',department:'Departments for access',deptHint:'Owner-assigned departments restrict department-scoped permissions. This is separate from the planning roster. An unmapped or archived department does not grant production task access.',blocked:'Blocked',status:'Sign-in',choose:'Choose…',editAccount:'Edit assignment',noAccounts:'No custom accounts yet.',openRole:'Manage roles',previewMember:'Employee preview',conditional:'For department scope, the employee must have an active mapped department.',memberPick:'Choose an employee',rolePick:'Choose a role',memberExact:'Actual effective permissions for this employee',notConfirmed:'Effective employee permissions are not available; showing the saved role conditionally.',profileNote:'Personal profile remains available.',prepared:'Workspace menu is derived from the same capability registry used by the restricted desk, not from legacy navigation.'}
Object.assign(WORDS,{salesOrders:'Sales · orders',salesLink:'Order responsibility',salesPilot:'Custom access pilot: order, storage and production viewing, plus work on own assigned tasks. Other operations remain unavailable; old accounts are not automatically converted.',work:'Work on assigned tasks',workHelp:'Start, pause and report output only on tasks explicitly assigned to this employee.',workOp:'Perform',pilotWork:'Custom access pilot: storage and production viewing, plus work on own assigned tasks. Other operations remain unavailable; old accounts are not automatically converted.'})
Object.assign(WORDS,{layoutTitle:'Workspace layout',layoutHelp:'Choose which granted sections appear, their order, and the first page after sign-in. Hiding a section does not revoke its permission. The profile always remains available.',layoutShow:'Show',layoutUp:'Move up',layoutDown:'Move down',layoutStart:'First page after sign-in',layoutDefault:'Opens first',layoutMember:'Effective layout for this employee. Department restrictions are already applied.',layoutHidden:'Hidden from the menu',layoutPreview:'Draft workspace preview',layoutSaved:'Workspace layout saved.',layoutUnavailable:'Layout editing is not available for this role on this installation.',layoutReadOnly:'The employee preview is read-only. Select a role to edit its layout.',layoutPrepared:'Choose which granted pages employees see and where they start. Preview the actual workspace of a named employee.',layoutPreviewHint:'Preview of this role. Department restrictions are applied when an employee signs in.',layoutStale:'Role or layout changed. Reload and review before saving again.',layoutUncertain:'Save not confirmed. Reload the layout before retrying.',layoutAllHidden:'All work sections are hidden; the profile remains visible.'})
const T=k=>t('company.access.'+k,WORDS[k]||k),H=k=>esc(T(k)),E=x=>esc(x??'')
const KNOWN=new Map([['warehouse.cells.read','warehouse'],['production.tasks.read','tasks'],['sales.orders.read','salesOrders']])
const scopes={all:'scopeAll',department:'scopeDepartment',own:'scopeOwn'}
const escId=x=>encodeURIComponent(String(x))
const byId=(rows,id)=>rows.find(x=>String(x.id)===String(id))
const grantKeys=grants=>JSON.stringify([...grants].map(g=>({id:g.id,scope:g.scope})).sort((a,b)=>a.id.localeCompare(b.id)))
const equalRole=(a,b)=>a?.name===b.name&&Array.isArray(a.grants)&&grantKeys(a.grants)===grantKeys(b.grants)
const hasAdmin=me=>me?.authed===true&&me?.is_owner===true&&me?.custom_access_admin===true
const statusText=e=>T(e?.status===409?'stale':!e?.status||e.status>=500?'uncertain':'failed')
function styles(){if(!$('#company-dept-css')){const link=document.createElement('link');link.id='company-dept-css';link.rel='stylesheet';link.href='/css/company-access.css';document.head.append(link)}}
async function loadAccess(){const data=await api.get(P);if(!Array.isArray(data.roles)||!Array.isArray(data.capabilities)||!Array.isArray(data.accounts)||!Array.isArray(data.departments))throw Error('Invalid access registry');return data}
function previewMarkup(grants,caption='previewHint',layout=null){
 const projection=deskLayout(grants,layout),list=projection.visible,lang=getLanguage()==='en'?'en':'ru',first=projection.start
 const badge=id=>layout&&first===id?`<span class="ca-badge">${H('layoutDefault')}</span>`:''
 return `<section class="company-access-card ca-preview"><h3>${H('preview')}</h3><p class="dim">${H(caption)}</p><div class="ca-preview-list">${list.length?list.map(s=>`<article data-preview-cap="${E(s.id)}"><div class="ca-preview-row"><b>${E(s[lang])}</b>${badge(s.id)}</div><small>${E(scopeLabel(s.scope,lang))}</small></article>`).join(''):`<p class="ca-note">${H(projection.sections.length?'layoutAllHidden':'none')}</p>`}<article data-preview-cap="profile"><div class="ca-preview-row"><b>${H('profile')}</b>${badge('profile')}</div><small>${H('profileHint')}</small></article></div></section>`
}
let visits=0
export async function companyAccessView(mode='roles'){
 styles();const ticket=++visits,token=routeToken(),current=()=>ticket===visits&&routeIsCurrent(token),view=$('#view')
 setPage(T(mode==='workspaces'?'workspaces':'roles'))
 function denied(msg){view.innerHTML=`<section class="company-access-card" role="alert">${H(msg)}</section>`}
 if(!hasAdmin(window.__me)){denied('owner');return}
 let data=null,selected=null,draft=null,dirty=false,seq=0,busy=false,previewRole=null,previewAccount=null,layoutDraft=null,layoutRole=null,layoutDirty=false,layoutRetry=false
 view.innerHTML=`<p role="status">${H('refresh')}…</p>`
 async function load(keep=null){
  const n=++seq
  try{const me=await api.get('/api/auth/me');if(!current()||n!==seq)return;if(!hasAdmin(me)){denied('owner');return}
   data=await loadAccess();if(!current()||n!==seq)return
   if(keep!==null){const r=byId(data.roles,keep);if(r&&!r.archived)setDraft(r);else{draft=null;selected=null;dirty=false}}
   if(mode==='workspaces')renderWorkspaces();else render()
  }catch(e){if(current()&&n===seq){denied(e.status===403?'owner':'failed');if(e.status!==403){const b=document.createElement('button');b.className='btn ghost';b.textContent=T('refresh');b.onclick=()=>load(keep);view.querySelector('section').append(b)}}}
 }
 function setDraft(row,copy=false){selected=copy?null:row?.id??null;draft={name:copy?'':row?.name||'',grants:Array.isArray(row?.grants)?row.grants.map(g=>({...g})):[],revision:copy?null:row?.revision??null};dirty=false}
 function changeDraft(row,copy=false){const action=()=>{setDraft(row,copy);render();view.querySelector('[data-ca-role-editor] input[name=name]')?.focus();if(matchMedia('(max-width:760px)').matches)view.querySelector('[data-ca-role-editor]')?.scrollIntoView({block:'nearest'})};if(dirty){confirmModal(T('leave'),T('leaveHint'),action,T('discard'))}else action()}
 if(mode==='workspaces')guardLeave(to=>{if(busy)return false;if(!layoutDirty)return true;confirmModal(T('leave'),T('leaveHint'),()=>{layoutDirty=false;go(to)},T('discard'));return false})
 if(mode==='roles')guardLeave(to=>{if(!dirty)return true;confirmModal(T('leave'),T('leaveHint'),()=>{dirty=false;go(to)},T('discard'));return false})
 function render(){
  const roles=data.roles
  view.innerHTML=`<main class="company-access"><header class="ca-header"><div><h1>${H('roles')}</h1><p>${H('intro')}</p></div><div class="ca-actions"><button type="button" class="btn primary" data-ca-role-new>+ ${H('create')}</button><a class="btn ghost" href="#/team">${H('members')}</a><a class="btn ghost" href="#/team/workspaces">${H('workspaces')}</a>${data.capabilities.some(c=>c.id==='sales.orders.read')?`<a class="btn ghost" href="#/team/roles/orders">${H('salesLink')}</a>`:''}</div></header><p class="ca-note">${H(data.capabilities.some(c=>c.id==='sales.orders.read')?'salesPilot':data.capabilities.some(c=>c.id==='production.tasks.work'&&c.scopes?.includes('own'))?'pilotWork':'pilot')}</p><div class="ca-role-layout"><section class="company-access-card"><h3>${H('roles')}</h3><button class="btn ghost" type="button" data-ca-role-refresh>${H('refresh')}</button><div class="ca-role-list">${roles.length?roles.map(r=>`<button class="ca-row" type="button" data-ca-role="${E(r.id)}" aria-pressed="${selected!==null&&String(r.id)===String(selected)}" ${r.archived?'disabled':''}><span><strong>${E(r.name)}</strong><small>${H('grants')}: ${r.grants.length} · ${H('assigned')}: ${data.accounts.filter(a=>String(a.role_id)===String(r.id)).length}</small></span><span class="ca-badge ${r.archived?'is-archived':''}">${H(r.archived?'archived':'active')}</span></button>`).join(''):`<p class="dim">${H('noRoles')}</p>`}</div></section><div data-ca-role-editor>${draft?editor():`<section class="company-access-card"><p class="dim">${H('select')}</p></section>`}</div></div></main>`
  view.querySelector('[data-ca-role-new]').onclick=()=>changeDraft(null)
  view.querySelector('[data-ca-role-refresh]').onclick=()=>{const reload=()=>{dirty=false;load(selected)};if(dirty)confirmModal(T('leave'),T('leaveHint'),reload,T('discard'));else reload()}
  view.querySelectorAll('[data-ca-role]').forEach(b=>b.onclick=()=>changeDraft(byId(roles,b.dataset.caRole)))
  if(draft)wireEditor()
 }
 function editor(){
  const row=selected!==null?byId(data.roles,selected):null,canArchive=row&&!row.archived&&!data.accounts.some(a=>String(a.role_id)===String(row.id))
  const caps=data.capabilities.filter(c=>KNOWN.has(c.id)&&Array.isArray(c.scopes)),work=data.capabilities.find(c=>c.id==='production.tasks.work'&&c.scopes?.includes('own'))
  return `<section class="company-access-card"><div class="ca-detail-head"><h2>${row?E(row.name):H('draft')}</h2><div class="ca-actions">${row?`<button type="button" class="btn ghost" data-ca-copy>${H('copy')}</button>`:''}${canArchive?`<button type="button" class="btn ghost" data-ca-archive-role>${H('archive')}</button>`:''}</div></div><form class="ca-form" id="ca-role-form"><label>${H('name')}<input class="input" name="name" maxlength="80" required value="${E(draft.name)}"></label><h3>${H('grants')}</h3><p class="dim">${H('matrixHint')}</p><div class="ca-permissions" role="table" aria-label="${H('grants')}"><div class="ca-permission-head" role="row">${['area','read','createOp','edit','confirm','remove'].map(k=>`<span role="columnheader">${H(k)}</span>`).join('')}</div>
  ${caps.map(c=>`<div class="ca-permission-row" role="row"><strong class="ca-permission-name" role="rowheader">${H(KNOWN.get(c.id))}</strong><label class="ca-permission-select" role="cell"><span class="ca-mobile-label">${H('read')}</span><select class="input" data-capability="${E(c.id)}" aria-label="${H(KNOWN.get(c.id))} · ${H('read')}"><option value="">${H('noAccess')}</option>${c.scopes.filter(s=>Object.hasOwn(scopes,s)).map(scope=>`<option value="${E(scope)}"${draft.grants.find(g=>g.id===c.id)?.scope===scope?' selected':''}>${H(scopes[scope])}</option>`).join('')}</select></label>${['createOp','edit','confirm','remove'].map(k=>`<span class="ca-not-supported" role="cell" aria-label="${H(k)}: ${H('unsupported')}" title="${H('unsupported')}">—</span>`).join('')}<small class="ca-permission-mobile-note">${H('unsupported')}: ${['createOp','edit','confirm','remove'].map(H).join(', ')}</small></div>`).join('')}</div>${work?`<section class="ca-work-permission"><h3>${H('work')}</h3><p class="dim">${H('workHelp')}</p><label>${H('workOp')}<select class="input" data-capability="production.tasks.work" aria-label="${H('work')}"><option value="">${H('noAccess')}</option><option value="own"${draft.grants.some(g=>g.id==='production.tasks.work'&&g.scope==='own')?' selected':''}>${H('scopeOwn')}</option></select></label></section>`:''}<p data-ca-role-error class="ca-error" role="alert" hidden></p><div class="ca-actions"><button type="submit" class="btn primary">${H('save')}</button><button type="button" class="btn ghost" data-ca-cancel-role>${H('cancel')}</button></div></form></section><div data-ca-preview-root>${previewMarkup(draft.grants,'previewHint')}</div>`
 }
 function wireEditor(){
  const form=view.querySelector('#ca-role-form'),err=form.querySelector('[data-ca-role-error]'),submit=form.querySelector('[type=submit]')
  const updatePreview=()=>{view.querySelector('[data-ca-preview-root]').innerHTML=previewMarkup(draft.grants,'previewHint');const archive=view.querySelector('[data-ca-archive-role]');if(archive)archive.disabled=dirty}
  form.elements.name.oninput=e=>{draft.name=e.target.value;dirty=true;updatePreview()}
  form.querySelectorAll('[data-capability]').forEach(el=>el.onchange=()=>{draft.grants=draft.grants.filter(g=>g.id!==el.dataset.capability);if(el.value)draft.grants.push({id:el.dataset.capability,scope:el.value});dirty=true;updatePreview()})
  view.querySelector('[data-ca-copy]')?.addEventListener('click',()=>changeDraft(byId(data.roles,selected),true))
  form.querySelector('[data-ca-cancel-role]').onclick=()=>{const cancel=()=>{draft=null;selected=null;dirty=false;render()};if(dirty)confirmModal(T('leave'),T('leaveHint'),cancel,T('discard'));else cancel()}
  view.querySelector('[data-ca-archive-role]')?.addEventListener('click',()=>{const row=byId(data.roles,selected);if(!row||dirty)return;confirmModal(T('archiveQuestion'),T('archiveHint'),async()=>{if(!current())return;try{await api.patch(P+'/roles/'+escId(row.id),{revision:row.revision,archived:true});if(current()){selected=null;draft=null;dirty=false;toast(T('saved'));await load()}}catch(e){if(current())toast(statusText(e),true)}},T('archive'))})
  form.onsubmit=async e=>{e.preventDefault();if(!current()||busy||submit.disabled)return;err.hidden=true
   const payload={name:draft.name.trim(),grants:draft.grants.map(g=>({...g}))};if(!payload.name){form.elements.name.focus();return}
   busy=true;submit.disabled=true;const original=selected,before=new Set(data.roles.map(r=>String(r.id)))
   try{
    const response=original===null?await api.post(P+'/roles',payload):await api.patch(P+'/roles/'+escId(original),{revision:draft.revision,...payload})
    if(!current()||!form.isConnected)return;if(!response.role?.id)throw Error('Unconfirmed role')
    dirty=false;toast(T('saved'));await load(response.role.id)
   }catch(e){
    if(!current()||!form.isConnected)return
    if(!e.status||e.status>=500)try{const check=await loadAccess(),matches=check.roles.filter(r=>(original===null?!before.has(String(r.id)):String(r.id)===String(original))&&equalRole(r,payload));if(matches.length===1){dirty=false;toast(T('saved'));await load(matches[0].id);return}}catch{}
    err.textContent=statusText(e);err.hidden=false
   }finally{busy=false;if(form.isConnected)submit.disabled=false}
  }
 }
 function validLayout(role){
  const l=role?.workspace_layout,g=role?.grants
  return l&&Number.isSafeInteger(l.revision)&&l.revision>=0&&Array.isArray(g)&&Array.isArray(l.order)&&Array.isArray(l.hidden)&&l.order.length===g.length&&new Set(l.order).size===l.order.length&&deskLayout(g,l).sections.length===g.length&&l.order.every(id=>g.some(x=>x.id===id))&&l.hidden.every(id=>l.order.includes(id))&&(l.start==='profile'||l.order.includes(l.start)&&!l.hidden.includes(l.start))
 }
 function resetLayout(role){layoutRole=role?.id??null;layoutDraft=validLayout(role)?{revision:role.workspace_layout.revision,role_revision:role.revision,order:[...role.workspace_layout.order],hidden:[...role.workspace_layout.hidden],start:role.workspace_layout.start}:null;layoutDirty=false;layoutRetry=false}
 function renderWorkspaces(){
  const roles=data.roles.filter(r=>!r.archived),accounts=data.accounts
  if(previewRole===null&&roles.length)previewRole=roles[0].id
  const role=byId(roles,previewRole),account=byId(accounts,previewAccount),effective=account&&Array.isArray(account.effective_capabilities)
  const grants=effective?account.effective_capabilities:account?byId(roles,account.role_id)?.grants||[]:role?.grants||[]
  if(!account&&String(layoutRole)!==String(role?.id??null))resetLayout(role)
  const layout=account?(effective?account.workspace_layout:byId(roles,account.role_id)?.workspace_layout):layoutDraft||role?.workspace_layout
  const caption=account?(effective?'memberExact':'notConfirmed'):layoutDirty?'layoutPreview':'layoutPreviewHint',projection=deskLayout(grants,layout),lang=getLanguage()==='en'?'en':'ru'
  const supported=!account&&!!layoutDraft
  view.innerHTML=`<main class="company-access"><header class="ca-header"><div><h1>${H('workspaces')}</h1><p>${H('layoutPrepared')}</p></div><div class="ca-actions"><a class="btn ghost" href="#/team/roles">${H('roles')}</a>${data.capabilities.some(c=>c.id==='sales.orders.read')?`<a class="btn ghost" href="#/team/roles/orders">${H('salesLink')}</a>`:''}</div></header><p class="ca-note">${H('layoutHelp')}</p><div class="ca-columns"><section class="company-access-card"><div class="ca-form"><label>${H('rolePick')}<select class="input" data-preview-role>${roles.map(r=>`<option value="${E(r.id)}"${String(r.id)===String(previewRole)&&!account?' selected':''}>${E(r.name)}</option>`).join('')}</select></label><label>${H('memberPick')}<select class="input" data-preview-member><option value="">${H('rolePick')}</option>${accounts.map(a=>`<option value="${E(a.id)}"${String(a.id)===String(previewAccount)?' selected':''}>${E(a.name)} · ${E(a.email)}</option>`).join('')}</select></label><button class="btn ghost" data-ca-preview-refresh>${H('refresh')}</button></div>${supported?`<form id="ca-layout-form" class="ca-form ca-layout-form"><h3>${H('layoutTitle')}</h3><div class="ca-layout-list">${projection.sections.map((s,i)=>`<article class="ca-layout-row" data-layout-row="${E(s.id)}"><div><b>${E(s[lang])}</b><small>${E(scopeLabel(s.scope,lang))}${s.hidden?' · '+H('layoutHidden'):''}</small></div><label class="ca-layout-check"><input type="checkbox" data-layout-show="${E(s.id)}"${s.hidden?'':' checked'}> ${H('layoutShow')}</label><div class="ca-layout-move"><button type="button" class="btn ghost sm" data-layout-up="${E(s.id)}" aria-label="${H('layoutUp')}: ${E(s[lang])}" ${i===0?'disabled':''}>↑</button><button type="button" class="btn ghost sm" data-layout-down="${E(s.id)}" aria-label="${H('layoutDown')}: ${E(s[lang])}" ${i===projection.sections.length-1?'disabled':''}>↓</button></div></article>`).join('')}<article class="ca-layout-row"><div><b>${H('profile')}</b><small>${H('profileHint')}</small></div><span class="ca-badge">✓</span></article></div><label>${H('layoutStart')}<select class="input" data-layout-start>${projection.visible.map(s=>`<option value="${E(s.id)}"${projection.start===s.id?' selected':''}>${E(s[lang])}</option>`).join('')}<option value="profile"${projection.start==='profile'?' selected':''}>${H('profile')}</option></select></label><p class="ca-error" role="alert" data-layout-error hidden></p><div class="ca-actions"><button type="submit" class="btn primary" ${!layoutDirty||layoutRetry?'disabled':''}>${H('save')}</button><button type="button" class="btn ghost" data-layout-cancel ${!layoutDirty?'disabled':''}>${H('cancel')}</button></div></form>`:`<p class="ca-note">${H(account?'layoutReadOnly':'layoutUnavailable')}</p>`}</section><div data-workspace-preview>${previewMarkup(grants,caption,layout)}</div></div></main>`
  function change(action){if(busy)return;if(layoutDirty){confirmModal(T('leave'),T('leaveHint'),()=>{layoutDirty=false;layoutDraft=null;layoutRole=null;action()},T('discard'));renderWorkspaces()}else {layoutDraft=null;layoutRole=null;action()}}
  view.querySelector('[data-preview-role]').onchange=e=>{const id=e.target.value;change(()=>{previewRole=id;previewAccount=null;renderWorkspaces()})}
  view.querySelector('[data-preview-member]').onchange=e=>{const id=e.target.value||null;change(()=>{previewAccount=id;renderWorkspaces()})}
  view.querySelector('[data-ca-preview-refresh]').onclick=()=>change(()=>load())
  if(!supported)return
  const form=view.querySelector('#ca-layout-form')
  function edit(fn,focus){if(busy||layoutRetry)return;fn();layoutDraft.start=deskLayout(grants,layoutDraft).start;layoutDirty=true;renderWorkspaces();if(focus)view.querySelector(focus)?.focus()}
  form.querySelectorAll('[data-layout-show]').forEach(x=>x.onchange=()=>{const id=x.dataset.layoutShow,show=x.checked;edit(()=>{layoutDraft.hidden=layoutDraft.hidden.filter(v=>v!==id);if(!show)layoutDraft.hidden.push(id)},'[data-layout-show="'+id+'"]')})
  for(const [attr,delta] of [['up',-1],['down',1]])form.querySelectorAll('[data-layout-'+attr+']').forEach(x=>x.onclick=()=>{const id=x.dataset[attr==='up'?'layoutUp':'layoutDown'];edit(()=>{const i=layoutDraft.order.indexOf(id),j=i+delta;if(i>=0&&j>=0&&j<layoutDraft.order.length)[layoutDraft.order[i],layoutDraft.order[j]]=[layoutDraft.order[j],layoutDraft.order[i]]},'[data-layout-'+attr+'="'+id+'"]')})
  form.querySelector('[data-layout-start]').onchange=e=>{const value=e.target.value;edit(()=>{layoutDraft.start=value},'[data-layout-start]')}
  form.querySelector('[data-layout-cancel]').onclick=()=>change(()=>{resetLayout(role);renderWorkspaces()})
  form.onsubmit=async e=>{e.preventDefault();if(!current()||busy||layoutRetry||!layoutDirty)return;const err=form.querySelector('[data-layout-error]');err.hidden=true
   const payload={revision:layoutDraft.revision,role_revision:layoutDraft.role_revision,order:[...layoutDraft.order],hidden:layoutDraft.order.filter(id=>layoutDraft.hidden.includes(id)),start:layoutDraft.start}
   busy=true;const enabled=Array.from(form.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')),selectors=Array.from(view.querySelectorAll('[data-preview-role],[data-preview-member],[data-ca-preview-refresh]'));[...enabled,...selectors].forEach(x=>x.disabled=true)
   try{const response=await api.patch(P+'/roles/'+escId(role.id)+'/workspace',payload),saved=response.role?.workspace_layout
    if(String(response.role?.id)!==String(role.id)||!saved||JSON.stringify(saved.order)!==JSON.stringify(payload.order)||JSON.stringify(saved.hidden)!==JSON.stringify(payload.hidden)||saved.start!==payload.start)throw Error('Unconfirmed layout')
    if(current()){layoutDraft=null;layoutRole=null;layoutDirty=false;toast(T('layoutSaved'));await load()}
   }catch(e){if(current()&&form.isConnected){layoutRetry=e.status===409||!e.status||e.status>=500;err.textContent=T(e.status===409?'layoutStale':layoutRetry?'layoutUncertain':'failed');err.hidden=false}}
   finally{busy=false;if(form.isConnected){selectors.forEach(x=>x.disabled=false);enabled.forEach(x=>x.disabled=layoutRetry&&!x.matches('[data-layout-cancel]'));form.querySelector('[type=submit]').disabled=layoutRetry||!layoutDirty}}
  }
 }

 await load()
}

// Owner-only custom accounts appear alongside, but never inside, the legacy
// role editor. Department membership here is the authoritative access binding.
export function mountCustomAccountsPanel(root,{current=()=>true}={}){
 styles();let seq=0,data=null
 const live=()=>root.isConnected&&current()&&hasAdmin(window.__me)
 async function load(){
  const n=++seq;root.innerHTML=`<p role="status">${H('refresh')}…</p>`
  try{data=await loadAccess();if(!live()||n!==seq)return;render()}
  catch(e){if(live()&&n===seq)root.innerHTML=`<p role="alert">${H(e.status===403?'owner':'failed')}</p>`}
 }
 function render(){
  const roles=data.roles.filter(r=>!r.archived)
  root.innerHTML=`<section class="company-access-card ca-custom-accounts"><div class="ca-detail-head"><div><h2>${H('accounts')}</h2><p>${H('accountsIntro')}</p></div><div class="ca-actions"><button class="btn primary" type="button" data-ca-add-account ${roles.length?'':'disabled'}>+ ${H('addAccount')}</button><a class="btn ghost" href="#/team/roles">${H('openRole')}</a></div></div>${!roles.length?`<p class="ca-note">${H('addRoleFirst')}</p>`:''}<div class="ca-custom-list">${data.accounts.length?data.accounts.map(a=>`<article class="ca-account-row"><div><strong>${E(a.name)}</strong><small>${E(a.email)}</small></div><div><b>${E(byId(data.roles,a.role_id)?.name||T('noGrant'))}</b><small>${a.department_codes.map(c=>data.departments.find(d=>d.code===c)?.name||c).map(E).join(', ')||'—'}</small></div><span class="ca-badge ${a.status==='active'?'':'is-archived'}">${H(a.status==='active'?'active':'blocked')}</span><button class="btn ghost" type="button" data-ca-account="${E(a.id)}">${H('editAccount')}</button></article>`).join(''):`<p class="dim">${H('noAccounts')}</p>`}</div></section>`
  root.querySelector('[data-ca-add-account]').onclick=()=>edit()
  root.querySelectorAll('[data-ca-account]').forEach(b=>b.onclick=()=>edit(byId(data.accounts,b.dataset.caAccount)))
 }
 function edit(account=null){
  const roles=data.roles.filter(r=>!r.archived),departments=data.departments.filter(d=>!d.archived),chosen=new Set(account?.department_codes||[])
  if(!account&&!roles.length)return
  modal({title:T(account?'editAccount':'addAccount'),body:`<form class="ca-form" id="ca-account-form">${account?`<p><b>${E(account.name)}</b> · ${E(account.email)}</p>`:`<label>${H('accountName')}<input name="name" maxlength="80" required class="input" autocomplete="off"></label><label>${H('email')}<input name="email" type="email" maxlength="254" required class="input" autocomplete="off"></label><label>${H('password')}<input name="password" type="password" minlength="8" maxlength="256" required class="input" autocomplete="new-password"></label><p class="dim">${H('passwordHint')}</p>`}
   <label>${H('role')}<select name="role_id" class="input" required><option value="">${H('choose')}</option>${roles.map(r=>`<option value="${E(r.id)}"${String(r.id)===String(account?.role_id)?' selected':''}>${E(r.name)}</option>`).join('')}</select></label><p class="ca-note">${H('deptHint')}</p><fieldset class="ca-dept-check"><legend>${H('department')}</legend>${departments.map(d=>`<label><input type="checkbox" name="department_codes" value="${E(d.code)}"${chosen.has(d.code)?' checked':''}><span>${E(d.name)}${d.route_mapped===false?' · '+H('conditional'):''}</span></label>`).join('')||'—'}</fieldset>${account?`<label>${H('status')}<select name="status" class="input"><option value="active"${account.status==='active'?' selected':''}>${H('active')}</option><option value="disabled"${account.status==='disabled'?' selected':''}>${H('blocked')}</option></select></label>`:''}<p role="alert" class="ca-error" hidden></p></form>`,footer:`<button class="btn ghost" data-close>${H('cancel')}</button><button class="btn primary" form="ca-account-form" type="submit">${H('save')}</button>`,onMount:bg=>{
   const form=bg.querySelector('form'),submit=bg.querySelector('[type=submit]'),err=form.querySelector('[role=alert]')
   form.onsubmit=async e=>{e.preventDefault();if(!live()||!form.isConnected||submit.disabled)return;err.hidden=true
    const fd=new FormData(form),role=byId(roles,String(fd.get('role_id')));if(!role)return
    const payload={role_id:role.id,department_codes:fd.getAll('department_codes').sort(),...(account?{revision:account.revision,status:fd.get('status')}:{name:String(fd.get('name')).trim(),email:String(fd.get('email')).trim(),password:String(fd.get('password'))})}
    if(!account&&(!payload.name||!payload.email||!/^[\x21-\x7e]{8,256}$/.test(payload.password))){err.textContent=T('failed');err.hidden=false;return}
    const before=new Set(data.accounts.map(a=>String(a.id)));submit.disabled=true
    try{if(account)await api.patch(P+'/accounts/'+escId(account.id),payload);else await api.post(P+'/accounts',payload);if(live()&&form.isConnected){closeModal();toast(T('saved'));await load()}}
    catch(e){if(!live()||!form.isConnected)return
     if(!e.status||e.status>=500)try{const check=await loadAccess(),matches=check.accounts.filter(a=>(account?String(a.id)===String(account.id):!before.has(String(a.id))&&a.email.toLowerCase()===payload.email.toLowerCase()&&a.name===payload.name)&&String(a.role_id)===String(payload.role_id)&&JSON.stringify([...a.department_codes].sort())===JSON.stringify(payload.department_codes)&&(!account||a.status===payload.status));if(matches.length===1){closeModal();toast(T('saved'));await load();return}}catch{}
     if(form.isConnected){err.textContent=statusText(e);err.hidden=false}
    }finally{if(form.isConnected)submit.disabled=false}
   }
  }})
 }
 if(live())load()
}
