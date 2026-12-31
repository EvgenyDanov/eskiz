import {api,$,esc,shopNumber} from '../core.js'
import {t,getLanguage} from '../i18n.js'
import {customPermissionDescription} from './company-access.js'
import {roleSummary,roleText} from '../shared/team-access.js'
import {navigationModel} from '../shared/workspace-navigation.js'
import {deskLayout} from '../../custom-workspace/desk.js'

const words={
 title:'Compare with a custom role',intro:'Select a saved role and departments to see the current restricted workspace and its permissions. Nothing will be assigned or saved.',
 loading:'Loading active roles and departments…',role:'Target role',choose:'Choose an active role…',noRoles:'There are no active custom roles. Create one in Roles and access first.',
 departments:'Departments for this comparison',deptHelp:'Choose explicitly; the old profile or planning roster is not used. Department-scoped production requires an active route mapping.',
 search:'Find a department',noneDept:'No active departments',mapped:'Production route mapped',unmapped:'No production route mapping',limit:'Up to 50 departments',noMatch:'No departments match the search.',
 compare:'Compare access',calculating:'Checking current role and department settings…',result:'Preview only — no account change',failed:'Could not check the role. Check the selection and try again.',
 stale:'The account, role or departments changed. Close or refresh the checklist to load current choices.',
 current:'Current built-in role',legacyMenu:'Current menu (navigation only)',legacyHint:'The old system has broader, built-in access rather than an equivalent permission matrix. These are menu sections, not proof of permission to every action.',
 restricted:'Proposed restricted workspace',targetMenu:'Visible menu',start:'Opens first',hidden:'Hidden in the menu (permissions may still apply)',noSections:'No visible work sections.',
 ownProfile:'My profile',selectedDept:'Selected departments',noSelected:'None selected',own:'Explicitly assigned to employee',dept:'Selected active departments',routeDept:'Selected departments with production route mapping',all:'All permitted records of this organization',
 effective:'Effective configured operations',suppressed:'Configured but not effective',notGranted:'Supported operations not granted',
 noneEffective:'No work operations are currently effective.',noneSuppressed:'No configured operations were suppressed by the projection.',
 route_department_required:'Requires at least one selected active department with a production route mapping.',
 department_required:'Requires at least one selected active department.',
 prerequisite_missing:'A required supporting permission is not effective. Review the role in Roles and access.',
 context:'Actual access to each record also requires its exact assignment, verified state or other authorization conditions. Nothing carries over from the old employee automatically.',
 noDiff:'This is a menu and scope comparison, not a complete list of rights gained or lost. Old screens and broad privileges do not carry over. The future maintenance procedure is not implemented.'
}
const T=k=>t('profile.team.comparison.'+k,words[k]||k),H=k=>esc(T(k)),E=esc
const scope=(s,id)=>T(s==='department'?(['production.tasks.read','production.tasks.assign'].includes(id)?'routeDept':'dept'):s)
const roleId=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x)
const code=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(x)&&!['__proto__','prototype','constructor'].includes(x)
const revision=(x,min=1)=>Number.isSafeInteger(x)&&x>=min
const unique=(a,key)=>new Set(a.map(x=>x[key])).size===a.length
const sameMember=(a,b)=>a?.id===b.id&&a.role==='staff'&&a.status==='active'
const roleValid=r=>roleId(r.id)&&typeof r.name==='string'&&r.name.length<=100&&revision(r.revision)&&revision(r.layout_revision,0)
const deptValid=d=>code(d.code)&&typeof d.name==='string'&&d.name.length<=120&&revision(d.revision)&&typeof d.route_mapped==='boolean'
const grantValid=g=>g&&typeof g.id==='string'&&!!customPermissionDescription(g.id)&&['own','department','all'].includes(g.scope)
const reasonKeys=new Set(['route_department_required','department_required','prerequisite_missing'])
const sameGrant=(a,b)=>a.id===b.id&&a.scope===b.scope
function validOptions(d,m){
 return d?.mode==='read_only_role_options'&&sameMember(d.member,m)&&d.migration_available===false&&
 Array.isArray(d.roles)&&d.roles.length<=200&&d.roles.every(roleValid)&&unique(d.roles,'id')&&
 Array.isArray(d.departments)&&d.departments.length<=1000&&d.departments.every(deptValid)&&unique(d.departments,'code')
}
function validPreview(d,m,role,selected){
 const p=d?.target
 if(d?.mode!=='read_only_role_comparison'||!sameMember(d.member,m)||d.migration_available!==false||d.assessment_complete!==false||d.maintenance_required!==true||d.previous?.legacy_matrix_known!==false||d.previous.role!=='staff'||p?.role_id!==role.id||p.role_revision!==role.revision||p.role_name!==role.name||p.layout_revision!==role.layout_revision)return false
 if(!Array.isArray(p.departments)||p.departments.length!==selected.length||!p.departments.every(deptValid)||!unique(p.departments,'code')||!p.departments.every(x=>selected.some(y=>x.code===y.code&&x.revision===y.revision&&x.name===y.name&&x.route_mapped===y.route_mapped)))return false
 for(const list of [p.configured_grants,p.effective_grants,p.suppressed_grants])if(!Array.isArray(list)||!list.every(grantValid)||!unique(list,'id'))return false
 if(!p.suppressed_grants.every(g=>reasonKeys.has(g.reason))||p.configured_grants.length!==p.effective_grants.length+p.suppressed_grants.length||
 !p.configured_grants.every(g=>[...p.effective_grants,...p.suppressed_grants].filter(x=>sameGrant(g,x)).length===1))return false
 const l=p.workspace_layout
 if(!l||l.revision!==role.layout_revision||!Array.isArray(l.order)||l.order.length!==p.effective_grants.length||new Set(l.order).size!==l.order.length||!l.order.every(id=>p.effective_grants.some(g=>g.id===id))||
 !Array.isArray(l.hidden)||new Set(l.hidden).size!==l.hidden.length||!l.hidden.every(id=>l.order.includes(id))||l.start!=='profile'&&(!l.order.includes(l.start)||l.hidden.includes(l.start)))return false
 return Array.isArray(p.not_granted)&&new Set(p.not_granted).size===p.not_granted.length&&p.not_granted.every(id=>typeof id==='string'&&!!customPermissionDescription(id)&&!p.configured_grants.some(g=>g.id===id))
}
const menuLabel=entry=>t(entry.navLabelKey||entry.labelKey,entry.name)
function legacyPanel(){
 const nav=navigationModel({role:'staff',authed:true,can_manage:false,is_owner:false},false)
 return '<section class="migration-comparison-card"><h4>'+H('current')+': '+E(roleText('staff'))+'</h4><p>'+E(roleSummary('staff'))+'</p><p class="dim">'+H('legacyHint')+'</p><p class="migration-legacy-groups">'+nav.groups.map(g=>E(t(g.labelKey,g.name))).join(' · ')+'</p>'+
 '<details class="migration-subdetails"><summary>'+H('legacyMenu')+' · '+E(shopNumber(nav.groups.length))+'</summary><ul>'+nav.groups.map(g=>'<li><strong>'+E(t(g.labelKey,g.name))+'</strong><p class="dim">'+g.items.map(n=>E(menuLabel(n))).join(' · ')+'</p></li>').join('')+'</ul></details></section>'
}
function grantRow(g,why=false){
 const desc=customPermissionDescription(g.id)
 return '<li data-comparison-grant="'+E(g.id)+'"><div><strong>'+E(desc.label)+'</strong><small class="dim">'+E(desc.group)+' · '+E(desc.operation)+' · '+E(scope(g.scope,g.id))+'</small>'+(desc.help?'<p class="dim">'+E(desc.help)+'</p>':'')+(why?'<p class="migration-reason">'+H(g.reason)+'</p>':'')+'</div></li>'
}
function comparisonMarkup(d){
 const p=d.target,lang=getLanguage()==='en'?'en':'ru',layout=deskLayout(p.effective_grants,p.workspace_layout)
 const menu=s=>'<li data-comparison-menu="'+E(s.id)+'"><span>'+E(s[lang])+'</span><small>'+E(scope(s.scope,s.id))+(layout.start===s.id?' · '+H('start'):'')+'</small></li>'
 const grants=(id,list,empty,open,why)=>'<details class="migration-subdetails" '+(open?'open':'')+'><summary>'+H(id)+' · '+E(shopNumber(list.length))+'</summary>'+(list.length?'<ul class="migration-grants">'+list.map(g=>grantRow(g,why)).join('')+'</ul>':'<p class="dim">'+H(empty)+'</p>')+'</details>'
 return '<section class="migration-result" data-comparison-result><strong>'+H('result')+'</strong><p class="dim">'+H('noDiff')+'</p>'+
 '<div class="migration-comparison-panels">'+legacyPanel()+'<section class="migration-comparison-card"><h4>'+H('restricted')+': '+E(p.role_name)+'</h4>'+
 '<strong>'+H('selectedDept')+'</strong><p>'+ (p.departments.length?p.departments.map(x=>E(x.name)+' ('+E(x.code)+') · '+H(x.route_mapped?'mapped':'unmapped')).join('<br>'):H('noSelected'))+'</p>'+
 '<strong>'+H('targetMenu')+'</strong><ul class="migration-menu">'+(layout.visible.length?layout.visible.map(menu).join(''):'<li class="dim">'+H('noSections')+'</li>')+
 '<li data-comparison-menu="profile"><span>'+H('ownProfile')+'</span>'+(layout.start==='profile'?'<small>'+H('start')+'</small>':'')+'</li></ul>'+
 (layout.sections.some(s=>s.hidden)?'<details class="migration-subdetails"><summary>'+H('hidden')+'</summary><ul class="migration-menu">'+layout.sections.filter(s=>s.hidden).map(menu).join('')+'</ul></details>':'')+'</section></div>'+
 '<p class="dim">'+H('context')+'</p>'+grants('effective',p.effective_grants,'noneEffective',true,false)+grants('suppressed',p.suppressed_grants,'noneSuppressed',!!p.suppressed_grants.length,true)+
 '<details class="migration-subdetails"><summary>'+H('notGranted')+' · '+E(shopNumber(p.not_granted.length))+'</summary><ul>'+p.not_granted.map(id=>'<li>'+E(customPermissionDescription(id).label)+'</li>').join('')+'</ul></details></section>'
}
export const staffComparisonMarkup=()=>'<details class="migration-target" data-staff-comparison><summary>'+H('title')+'</summary><div data-comparison-content></div></details>'
export function mountStaffComparison(root,m,current){
 const detail=$('[data-staff-comparison]',root);if(!detail)return
 const content=$('[data-comparison-content]',detail),active=()=>current()&&detail.isConnected
 const base='/api/custom-access/staff-assessment/'+m.id
 let loaded=false,seq=0
 async function load(){
  const n=++seq
  content.innerHTML='<p role="status">'+H('loading')+'</p>'
  try{
   const options=await api.get(base+'/role-options')
   if(!active()||n!==seq)return
   if(!validOptions(options,m)){content.innerHTML='<p role="alert">'+H('stale')+'</p>';return}
   loaded=true
   if(!options.roles.length){content.innerHTML='<p class="dim">'+H('noRoles')+'</p>';return}
   content.innerHTML='<p class="dim">'+H('intro')+'</p><label class="field">'+H('role')+'<select class="input" data-compare-role><option value="">'+H('choose')+'</option>'+options.roles.map(r=>'<option value="'+E(r.id)+'">'+E(r.name)+'</option>').join('')+'</select></label>'+
    '<details class="migration-subdetails" data-compare-depts><summary>'+H('departments')+' <span data-compare-dept-count>· 0</span></summary><p class="dim">'+H('deptHelp')+' '+H('limit')+'</p>'+
    (options.departments.length?'<label class="field">'+H('search')+'<input type="search" class="input" data-compare-dept-search autocomplete="off"></label><div class="migration-dept-list">'+options.departments.map(d=>'<label class="migration-dept-choice"><input type="checkbox" data-dept-code="'+E(d.code)+'"><span>'+E(d.name)+' <small>('+E(d.code)+') · '+H(d.route_mapped?'mapped':'unmapped')+'</small></span></label>').join('')+'</div><p data-no-dept-match class="dim" hidden>'+H('noMatch')+'</p>':'<p class="dim">'+H('noneDept')+'</p>')+'</details>'+
    '<div class="migration-compare-actions"><button type="button" class="btn" data-compare-run disabled>'+H('compare')+'</button></div><div data-compare-result aria-live="polite"></div>'
   const select=$('[data-compare-role]',content),run=$('[data-compare-run]',content),result=$('[data-compare-result]',content),boxes=Array.from(content.querySelectorAll('[data-dept-code]')),count=$('[data-compare-dept-count]',content),search=$('[data-compare-dept-search]',content)
   const chosen=()=>boxes.filter(x=>x.checked).map(x=>options.departments.find(d=>d.code===x.dataset.deptCode))
   const reset=()=>{
    seq++;result.innerHTML='';run.disabled=!select.value
    const n=chosen().length;count.textContent='· '+shopNumber(n)
    for(const box of boxes)box.disabled=!box.checked&&n>=50
   }
   select.onchange=reset;boxes.forEach(b=>b.onchange=reset)
   if(search)search.oninput=()=>{
    const q=search.value.toLocaleLowerCase().trim();let visible=0
    for(const box of boxes){const row=box.closest('label');row.hidden=!row.textContent.toLocaleLowerCase().includes(q);if(!row.hidden)visible++}
    $('[data-no-dept-match]',content).hidden=visible!==0
   }
   run.onclick=async()=>{
    const role=options.roles.find(r=>r.id===select.value),selected=chosen();if(!role||selected.length>50)return
    const n=++seq;run.disabled=true;result.innerHTML='<p role="status">'+H('calculating')+'</p>'
    const query=new URLSearchParams({role_id:role.id,role_revision:String(role.revision),layout_revision:String(role.layout_revision),department_selection:selected.map(d=>d.code+'@'+d.revision).join(',')})
    try{
     const d=await api.get(base+'/role-preview?'+query.toString())
     if(!active()||n!==seq)return
     if(!validPreview(d,m,role,selected)){result.innerHTML='<p role="alert">'+H('stale')+'</p>';return}
     result.innerHTML=comparisonMarkup(d)
    }catch(e){if(active()&&n===seq)result.innerHTML='<p role="alert">'+H([404,409].includes(e?.status)?'stale':'failed')+'</p>'}
    finally{if(active()&&n===seq)run.disabled=!select.value}
   }
  }catch(e){if(active()&&n===seq)content.innerHTML='<p role="alert">'+H([404,409].includes(e?.status)?'stale':'failed')+'</p>'}
 }
 detail.addEventListener('toggle',()=>{if(detail.open&&!loaded)load()})
}
