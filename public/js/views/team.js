import {api,$,esc,fmtDate,fmtTime,modal,closeModal,routeToken,routeIsCurrent,setPage,toast,formData,onceClick,shopNumber} from '../core.js'
import {t} from '../i18n.js'
import {TEAM_ROLES,teamT as T,teamH as H,roleText,roleSummary,statusText,canEditMember,canEditPersonnel} from '../shared/team-access.js'
import {mountCustomAccountsPanel} from "./company-access.js"
import {staffAssessmentLabel,openStaffAssessment} from "./team-migration-assessment.js"
const E=x=>esc(x??'')
const option=(r,selected)=>'<option value="'+r+'" '+(r===selected?'selected':'')+'>'+E(roleText(r))+'</option>'
const roleOptions=(me,r,create)=>TEAM_ROLES.filter(x=>r==='worker'&&!create?x==='worker':x==='worker'?create&&me.is_owner===true:x!=='owner'||me.is_owner===true).map(x=>option(x,r)).join('')
const errors=e=>e?.status===403?T('accessChanged'):e?.status===409&&/must keep at least one owner/i.test(String(e?.data?.error||e?.message))?T('lastOwner'):e?.status===409?T('duplicate'):T('failed')
const roleCard=role=>'<article class="team-role"><strong><span class="team-badge '+role+'">'+E(roleText(role))+'</span></strong><p>'+E(roleSummary(role))+'</p></article>'
const rolesGuide=me=>'<details class="team-guide"><summary>'+H('roleInfo')+'</summary><div class="team-role-list">'+TEAM_ROLES.map(roleCard).join('')+'</div><p class="dim">'+H(me?.custom_access_admin?'legacyRoleLimits':'roleLimits')+'</p></details>'
function style(){if(!$('#team-style')){const el=document.createElement('link');el.id='team-style';el.rel='stylesheet';el.href='/css/team.css';document.head.append(el)}}
function rolePicker(me,selected,create=false){
 return '<label class="field" for="team-role-choice">'+H('role')+'<select id="team-role-choice" class="input role-sel" name="role" aria-describedby="team-role-help">'+roleOptions(me,selected,create)+'</select></label><p class="team-role-caption" id="team-role-help" data-role-caption>'+E(roleSummary(selected))+'</p><p class="team-warning" data-owner-warning '+(selected==='owner'?'':'hidden')+'>'+H('ownerWarning')+'</p>'
}
function mountRole(bg){const select=bg.querySelector('[name=role]');if(!select)return
 select.onchange=()=>{bg.querySelector('[data-role-caption]').textContent=roleSummary(select.value);bg.querySelector('[data-owner-warning]').hidden=select.value!=='owner'}
}
function formError(bg,text=''){const e=bg.querySelector('[data-team-error]');if(e){e.textContent=text;e.hidden=!text}}
function memberRow(m,me){
 const own=m.email===me.member?.email,editable=canEditMember(me,m),personnel=canEditPersonnel(me,m)
 const last=m.last_login?E(fmtDate(m.last_login)+' · '+fmtTime(m.last_login)):H('never')
 return '<article class="team-member"><div class="team-identity"><strong>'+E(m.name||m.email)+(own?' <small>'+H('you')+'</small>':'')+'</strong><span>'+E(m.email)+'</span><small>'+H('lastLogin')+': '+last+'</small></div><div class="team-states"><span class="team-badge '+(TEAM_ROLES.includes(m.role)?m.role:'unknown')+'">'+E(roleText(m.role))+'</span><span class="team-status '+(m.status==='active'?'active':'blocked')+'">'+E(statusText(m.status))+'</span></div><div class="team-actions">'+(own&&me.can_edit_profile===true?'<a class="btn ghost sm" href="#/profile">'+H('personal')+'</a>':'')+(editable?'<button class="btn sm" type="button" data-edit="'+m.id+'">'+H('editAccess')+'</button>':'')+(personnel?'<button class="btn ghost sm" type="button" data-member-profile="'+m.id+'">'+H('profile')+'</button>':'')+(me.custom_access_admin===true&&me.is_owner===true&&m.role==='staff'?'<button class="btn ghost sm" type="button" data-staff-assessment="'+m.id+'">'+E(staffAssessmentLabel())+'</button>':'')+(!editable&&!own&&m.role==='owner'?'<small class="dim">'+H('restricted')+'</small>':'')+(own?'<small class="dim">'+H('ownAccess')+'</small>':'')+'</div></article>'
}
let visit=0
export async function teamView(){
 const token=routeToken(),ticket=++visit,current=()=>routeIsCurrent(token)&&ticket===visit
 style();setPage(T('pageTitle'))
 const view=$('#view')
 function denied(text){view.innerHTML='<section class="card card-b team-denied"><h2>'+H('title')+'</h2><p>'+E(text)+'</p>'+(window.__me?.can_edit_profile===true?'<a class="btn ghost" href="#/profile">'+H('personal')+'</a>':'')+'</section>'}
 if(window.__me?.single_tenant){denied(T('single'));return}
 if(window.__me?.can_manage!==true){denied(T('noAccess'));return}
 let me,members=[],search='',filter='all',seq=0
 view.innerHTML='<section class="card card-b"><p role="status">'+H('refresh')+'…</p></section>'
 async function load(){
  const n=++seq
  try{
   const fresh=await api.get('/api/auth/me')
   if(!current()||n!==seq)return
   if(fresh.single_tenant){denied(T('single'));return}
   if(fresh.can_manage!==true||!fresh.authed){denied(T('noAccess'));return}
   const data=await api.get('/api/members')
   if(!current()||n!==seq)return
   if(!Array.isArray(data.members))throw Error()
   me=fresh;members=data.members.filter(m=>m.role!=='custom');render()
  }catch(e){if(current()&&n===seq){denied(e.status===403?T('noAccess'):T('loadFailed'));if(e.status!==403){const b=document.createElement('button');b.className='btn ghost';b.textContent=T('refresh');b.onclick=load;view.querySelector('section').append(b)}}}
 }
 function render(){
  view.innerHTML='<section class="team-page"><header class="card team-header"><div><h2>'+H('title')+'</h2><p class="dim">'+H('intro')+'</p></div><div class="team-actions">'+(me.can_edit_profile===true?'<a class="btn ghost" href="#/profile">'+H('personal')+'</a>':'')+'<button type="button" class="btn primary" id="team-add">+ '+H('add')+'</button></div></header>'+rolesGuide(me)+'<section class="card team-roster"><header><h3>'+H('count',{count:shopNumber(members.length)})+'</h3><button type="button" id="team-refresh" class="btn ghost">'+H('refresh')+'</button></header><div class="team-filters"><label class="field">'+H('search')+'<input type="search" class="input" id="team-search" value="'+E(search)+'" autocomplete="off"></label><label class="field">'+H('statusTitle')+'<select id="team-filter" class="input">'+[['all','filterAll'],['active','filterActive'],['blocked','filterBlocked']].map(([k,v])=>'<option value="'+k+'" '+(filter===k?'selected':'')+'>'+H(v)+'</option>').join('')+'</select></label></div><div id="team-members"></div></section>'+(me.custom_access_admin===true?'<div id="team-custom-accounts"></div>':'')+'</section>'
  $('#team-search').oninput=e=>{search=e.target.value;drawRows()}
  $('#team-filter').onchange=e=>{filter=e.target.value;drawRows()}
  $('#team-add').onclick=invite
  $('#team-refresh').onclick=load
  const rows=$('#team-members')
  rows.onclick=e=>{
   const b=e.target.closest('button');if(!b)return
   const id=Number(b.dataset.edit||b.dataset.memberProfile||b.dataset.staffAssessment),m=members.find(x=>x.id===id)
   if(!m)return
   if(b.dataset.edit&&canEditMember(me,m))editAccess(m)
   if(b.dataset.memberProfile&&canEditPersonnel(me,m))personnel(m)
   if(b.dataset.staffAssessment&&me.custom_access_admin===true&&me.is_owner===true&&m.role==='staff')openStaffAssessment(m,current)
  }
  drawRows()
  const customRoot=$('#team-custom-accounts');if(customRoot)mountCustomAccountsPanel(customRoot,{current})
 }
 function drawRows(){
  const q=search.trim().toLocaleLowerCase(),rows=members.filter(m=>(filter==='all'||(filter==='active'?m.status==='active':m.status!=='active'))&&(!q||[m.name,m.email].some(x=>String(x||'').toLocaleLowerCase().includes(q))))
  $('#team-members').innerHTML=rows.length?rows.map(m=>memberRow(m,me)).join(''):'<p class="team-empty">'+H(members.length?'empty':'emptyTeam')+'</p>'
 }
 const updated=message=>{closeModal();toast(message);load()}
 async function stillCurrent(m,bg){
  // Existing API has no compare-and-swap revision. Check the current visible account again
  // before making a consequential write; the server remains the final authorization guard.
  const data=await api.get('/api/members'),latest=data.members?.find(x=>x.id===m.id)
  if(!current()||!bg.isConnected)return false
  if(!latest||latest.role!==m.role||latest.status!==m.status||latest.email!==m.email||latest.name!==m.name){formError(bg,T('memberChanged'));return false}
  return true
 }
 function invite(){
  modal({title:T('add'),body:'<div class="team-dialog"><p class="dim">'+H('roleHelp')+'</p>'+
   '<section class="team-dialog-group"><h4>'+E(t('team.workflow.identity','Account details'))+'</h4><label class="field" for="team-member-name">'+H('name')+'<input id="team-member-name" class="input" name="name" maxlength="80" autocomplete="off"></label><label class="field" for="team-member-email">'+H('email')+'<input id="team-member-email" class="input" name="email" type="email" required autocomplete="off"></label><label for="team-member-password" class="field">'+H('password')+'<input id="team-member-password" class="input" name="password" minlength="8" type="password" autocomplete="new-password" required aria-describedby="team-password-help"></label><p class="dim" id="team-password-help">'+H('passwordHint')+'</p></section>'+
   '<section class="team-dialog-group"><h4>'+E(t('team.workflow.access','Access to work areas'))+'</h4>'+rolePicker(me,'staff',true)+'</section><p class="dim">'+H('inviteHint')+'</p><p role="alert" data-team-error hidden></p></div>',footer:'<button class="btn ghost" data-close>'+H('cancel')+'</button><button type="button" class="btn primary" id="team-invite-save">'+H('create')+'</button>',onMount:bg=>{
   mountRole(bg);onceClick($('#team-invite-save',bg),T('create'),async()=>{
    if(!current()||!bg.isConnected)return
    const body=formData(bg),email=bg.querySelector('[name=email]')
    if(!email.reportValidity())return
    if(!body.email||String(body.password).length<8||!/^[\x21-\x7e]+$/.test(String(body.password))||!TEAM_ROLES.includes(body.role)||['owner','worker'].includes(body.role)&&!me.is_owner){formError(bg,T('required'));return}
    try{await api.post('/api/members',body);if(current()&&bg.isConnected)updated(T('created'))}catch(e){if(bg.isConnected)formError(bg,errors(e))}
   })
  }})
 }
 function editAccess(m){
  modal({title:T('editAccess'),body:'<div class="team-dialog"><strong>'+E(m.name||m.email)+'</strong><p class="dim">'+E(m.email)+'</p><p class="team-current">'+H('current',{role:roleText(m.role),status:statusText(m.status)})+'</p>'+rolePicker(me,m.role)+'<label class="field">'+H('access')+'<select class="input" name="status"><option value="active" '+(m.status==='active'?'selected':'')+'>'+H('activeLabel')+'</option><option value="disabled" '+(m.status==='active'?'':'selected')+'>'+H('blockedLabel')+'</option></select></label><p class="dim">'+H('blockHint')+'</p><p class="dim">'+H('review')+'</p><p role="alert" data-team-error hidden></p></div>',footer:'<button type="button" class="btn ghost team-remove-action" id="team-remove-open">'+H('remove')+'</button><button class="btn ghost" data-close>'+H('cancel')+'</button><button type="button" class="btn primary" id="team-access-save">'+H('save')+'</button>',onMount:bg=>{
   mountRole(bg);$('#team-remove-open',bg).onclick=()=>remove(m);onceClick($('#team-access-save',bg),T('save'),async()=>{
    if(!current()||!bg.isConnected||!canEditMember(me,m))return
    const selected=formData(bg),body={}
    if(selected.role!==m.role){if(!TEAM_ROLES.includes(selected.role)||selected.role==='owner'&&!me.is_owner)return;body.role=selected.role}
    if((selected.status==='active')!==(m.status==='active'))body.status=selected.status==='active'?'active':'disabled'
    if(!Object.keys(body).length){formError(bg,T('noChanges'));return}
    const removeButton=$('#team-remove-open',bg);removeButton.disabled=true
    try{if(!await stillCurrent(m,bg))return;await api.patch('/api/members/'+m.id,body);if(current()&&bg.isConnected)updated(T('saved'))}catch(e){if(bg.isConnected)formError(bg,errors(e))}finally{removeButton.disabled=false}
   })
  }})
 }
 async function personnel(m){
  if(!canEditPersonnel(me,m))return
  try{
   const data=await api.get('/api/members/'+m.id+'/profile');if(!current())return
   modal({title:T('profile'),body:'<div class="team-dialog"><strong>'+E(m.name||m.email)+'</strong><p class="dim">'+H('departmentHint')+'</p><label class="field">'+E(t('profile.position','Job title'))+'<input class="input" name="position" maxlength="100" value="'+E(data.position)+'"></label><label class="field">'+E(t('profile.department','Department'))+'<input class="input" name="department" maxlength="100" value="'+E(data.department)+'"></label><p role="alert" data-team-error hidden></p></div>',footer:'<button class="btn ghost" data-close>'+H('cancel')+'</button><button class="btn primary" id="staff-profile-save">'+H('save')+'</button>',onMount:bg=>onceClick($('#staff-profile-save',bg),T('save'),async()=>{
    if(!current()||!bg.isConnected)return
    try{await api.patch('/api/members/'+m.id+'/profile',formData(bg));if(current()&&bg.isConnected)updated(T('personnelSaved'))}catch(e){if(bg.isConnected)formError(bg,errors(e))}
   })})
  }catch(e){if(current())toast(errors(e),true)}
 }
 function remove(m){
  modal({title:T('removeTitle',{name:m.name||m.email}),body:'<div class="team-dialog"><p>'+H('removeHint')+'</p><p class="dim">'+E(m.email)+'</p><p role="alert" data-team-error hidden></p></div>',footer:'<button class="btn ghost" data-close>'+H('cancel')+'</button><button class="btn danger" id="team-remove-save">'+H('remove')+'</button>',onMount:bg=>onceClick($('#team-remove-save',bg),T('remove'),async()=>{
   if(!current()||!bg.isConnected||!canEditMember(me,m))return
   try{if(!await stillCurrent(m,bg))return;await api.del('/api/members/'+m.id);if(current()&&bg.isConnected)updated(T('removed'))}catch(e){if(bg.isConnected)formError(bg,errors(e))}
  })})
 }
 await load()
}
