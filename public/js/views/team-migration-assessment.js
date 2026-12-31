import {api,$,esc,modal,shopNumber} from '../core.js'
import {t} from '../i18n.js'
import {staffComparisonMarkup,mountStaffComparison} from './team-migration-comparison.js'

const defaults={
 button:'Check before role migration',title:'Role migration checklist',loading:'Checking recorded assignments…',
 intro:'Read-only review. Existing sign-in, permissions, sessions and history stay unchanged.',
 unavailable:'Migration is not available yet.',
 ordinary_active_staff:'This is an active built-in Employee account, the account type intended for a future migration.',
 account_not_active:'Sign-in is currently blocked. The future procedure is planned only for active Employee accounts.',
 identity_not_verified:'The account has an inconsistent or unverified restricted identity. It needs administrator review.',
 role_not_supported:'This account type is outside the planned migration scope.',
 work:'Work requiring review',links:'Other identity links',signins:'Sign-in records to handle during maintenance',
 legacy_tasks:'Unfinished tasks in the old workflow',route_pending:'Route operations with remaining quantities',
 route_unverified:'Current route assignments whose state could not be verified',picking:'Unresolved picking tasks',handling_handoffs:'Containers awaiting handoff',warehouse_transfers:'Unresolved warehouse transfers',
 defects:'Unresolved defect records reported by the employee',shift_reports:'Shift reports not marked reviewed',costing:'Costing operations without actual time',
 order_responsibility:'Order responsibility references',contact_responsibility:'Contact responsibility references',roster:'Active department rosters',
 slack_links:'Slack identity links',free_text_orders:'Active orders with free-text assignees (whole organization; identity unknown)',
 sessions:'Stored sign-in sessions (including expired records)',resets:'Unused password reset records (including expired records)',keys:'Unrevoked personal access keys (including expired records)',
 unknown:'Not verified',reviewAreas:'Areas to review (not a total quantity)',next:'Next steps',nextWork:'Review outstanding assignments in the relevant work areas. Finish or reassign work only through the usual confirmed actions.',
 nextLinks:'Review department, integration and name-only references separately. They do not prove an employee assignment or grant custom access.',
 nextMaintenance:'A future migration must recheck the account and new role with the owner, stop running services, verify backups and revoke old sign-ins and keys. No conversion button is available here.',
 partial:'This checklist covers specific recorded references only. The databases are read separately; additional links and live requests may exist. Even all zero counts do not establish readiness.',
 separate:'For now, use a separate restricted account with a different sign-in email if needed. Do not remove the old account to transfer history.',
 failed:'Could not check the account. Refresh the employee list and try again.',changed:'The account changed; refresh the employee list before reviewing it.',
 refresh:'Check again',close:'Close'
}
const T=k=>t('profile.team.migration.'+k,defaults[k]||k),H=k=>esc(T(k))
const groups={
 work:['legacy_tasks','route_pending','route_unverified','picking','handling_handoffs','warehouse_transfers','defects','shift_reports','costing'],
 links:['order_responsibility','contact_responsibility','roster','slack_links','free_text_orders'],
 signins:['sessions','resets','keys']
}
const checkIds=Object.values(groups).flat()
const states=['ordinary_active_staff','account_not_active','identity_not_verified','role_not_supported']
const validCount=c=>typeof c.capped==='boolean'&&(c.count===null&&!c.capped||Number.isSafeInteger(c.count)&&c.count>=0&&c.count<=1000&&(!c.capped||c.count===1000))
function valid(d,m){
 return d?.mode==='read_only_assessment'&&d.migration_available===false&&d.assessment_complete===false&&d.maintenance_required===true&&
 states.includes(d.account_state)&&d.member?.id===m.id&&d.member.role===m.role&&d.member.status===m.status&&Array.isArray(d.checks)&&
 d.checks.length===checkIds.length&&checkIds.every(id=>d.checks.filter(c=>c.id===id&&validCount(c)).length===1)
}
function render(d){
 const row=id=>{
  const c=d.checks.find(c=>c.id===id),attention=c.count===null||c.count>0
  return '<li><span>'+H(id)+'</span><strong class="'+(attention?'migration-attention':'dim')+'" data-assessment-count="'+id+'">'+(c.count===null?H('unknown'):esc((c.capped?'≥ ':'')+shopNumber(c.capped?1000:c.count)))+'</strong></li>'
 }
 const group=(id,open)=>{
  const attention=d.checks.filter(c=>groups[id].includes(c.id)&&(c.count===null||c.count>0)).length
  return '<details class="migration-group" '+(open?'open':'')+'><summary>'+H(id)+' <span class="migration-group-count '+(attention?'migration-attention':'dim')+'" title="'+H('reviewAreas')+'">'+esc(shopNumber(attention))+'</span></summary><ul>'+groups[id].map(row).join('')+'</ul></details>'
 }
 return '<section class="team-warning"><strong>'+H('unavailable')+'</strong><p>'+H(d.account_state)+'</p></section>'+
 (d.account_state==='ordinary_active_staff'?staffComparisonMarkup():'')+'<p class="dim">'+H('partial')+'</p>'+group('work',true)+group('links',false)+group('signins',false)+
 '<section class="migration-next"><strong>'+H('next')+'</strong><ul><li>'+H('nextWork')+'</li><li>'+H('nextLinks')+'</li><li>'+H('nextMaintenance')+'</li></ul><p class="dim">'+H('separate')+'</p></section>'
}
export const staffAssessmentLabel=()=>T('button')
export function openStaffAssessment(m,current){
 let seq=0
 modal({title:T('title'),body:'<div class="team-dialog migration-dialog"><strong>'+esc(m.name||m.email)+'</strong><p class="dim">'+H('intro')+'</p><div data-assessment-body aria-live="polite"></div></div>',
 footer:'<button type="button" class="btn ghost" data-close>'+H('close')+'</button><button type="button" class="btn" data-assessment-refresh>'+H('refresh')+'</button>',
 onMount:bg=>{
  bg.querySelector('.modal').classList.add('staff-assessment-modal')
  const box=$('[data-assessment-body]',bg),refresh=$('[data-assessment-refresh]',bg)
  async function load(){
   const n=++seq
   box.innerHTML='<p role="status">'+H('loading')+'</p>'
   refresh.disabled=true
   try{
    const d=await api.get('/api/custom-access/staff-assessment/'+m.id)
    if(!current()||!bg.isConnected||n!==seq)return
    if(!valid(d,m)){box.innerHTML='<p role="alert">'+H('changed')+'</p>';return}
    box.innerHTML=render(d);mountStaffComparison(box,m,()=>current()&&bg.isConnected)
   }catch{if(current()&&bg.isConnected&&n===seq)box.innerHTML='<p role="alert">'+H('failed')+'</p>'}
   finally{if(bg.isConnected&&n===seq)refresh.disabled=false}
  }
  refresh.onclick=load;load()
 }})
}
