import {api,esc,modal,fmtDate,fmtTime} from '../core.js'
import {t} from '../i18n.js'
const en={title:'Department team',intro:'Associate employees with this department for assignment suggestions. Employees may belong to several departments. This does not grant access, change roles or reassign work.',search:'Find employees',selected:'Selected: {n}',inactive:'Inactive or removed employees (not suggested)',archived:'Archived department: history only',limit:'Roster revision limit reached: history only',reason:'Reason for roster change',save:'Save team',close:'Close',loading:'Loading team…',failed:'Could not load team.',changed:'Department or team changed. Reload and review before saving.',uncertain:'Result uncertain. Retry the identical change.',saved:'Team saved. Current assignments and access roles have not changed.',history:'Team history',revision:'Revision',inspect:'View revision',none:'No employees',noHistory:'No saved team versions.',inactiveHint:'Inactive members remain in the recorded history. Saving with only selected active members replaces the current roster.',selectLimit:'Choose up to 200 employees.',reasonRequired:'Enter a reason for the change.',refresh:'Reload',confirm:'History of revision {n}'}
const T=(k,p)=>t('production-rules.roster.'+k,en[k],p),H=(k,p)=>esc(T(k,p)),E=esc
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
export function departmentRosterDialog(code,current,onSaved=()=>{}){
 const path='/api/production/departments/'+encodeURIComponent(code)+'/roster'
 modal({title:T('title'),wide:true,body:`<div id="department-roster-root"><p role="status">${H('loading')}</p></div>`,footer:`<button class="btn ghost" data-close>${H('close')}</button>`,onMount:bg=>{
  const root=bg.querySelector('#department-roster-root'),alive=()=>root.isConnected&&current();let generation=0
  async function load(message=''){const ticket=++generation;root.innerHTML=`<p role="status">${H('loading')}</p>`
   try{const d=await api.get(path);if(!alive()||ticket!==generation)return;if(d.department.code!==code)throw Error('wrong department');render(d,message)}
   catch{if(alive()&&ticket===generation){root.innerHTML=`<p role="alert">${H('failed')}</p><button class="btn ghost" data-roster-load>${H('refresh')}</button>`;root.querySelector('[data-roster-load]').onclick=()=>load()}}
  }
  function render(d,message){
   const selected=new Set(d.effective_member_ids)
   const inactive=d.recorded.filter(m=>!m.active)
   root.innerHTML=`<h3>${E(d.department.name)} · ${E(d.department.code)}</h3><p class="dim">${H('intro')}</p><p data-roster-status role="status">${E(message)}</p>
    ${!d.can_edit?`<p class="rr-notice">${H(d.department.archived?'archived':'limit')}</p><p>${d.recorded.map(m=>E(m.name)+' (#'+E(m.id)+')').join(', ')||H('none')}</p>`:''}
    ${inactive.length?`<p class="rr-notice">${H('inactive')}: ${inactive.map(m=>E(m.name)+' (#'+E(m.id)+')').join(', ')}<br>${H('inactiveHint')}</p>`:''}
    ${d.can_edit?`<form id="department-roster-form" class="rr-grid"><label class="rr-field">${H('search')}<input maxlength="120" type="search" class="input" data-roster-search></label><p data-roster-count></p><div class="rr-roster-members" data-roster-members></div><label class="rr-field">${H('reason')}<input type="text" name="reason" class="input" maxlength="500" required></label><div><button class="btn primary" type="submit">${H('save')}</button></div></form>`:''}
    <details><summary>${H('history')} · ${E(d.history_total)}</summary><form class="rr-row" data-roster-history><label class="rr-field">${H('revision')}<input class="input" name="revision" type="number" min="1" max="${E(d.history_total)}" step="1" required></label><button class="btn ghost" type="submit" ${d.history_total?'':'disabled'}>${H('inspect')}</button></form><div data-roster-history-result></div>${d.history.map(r=>`<p><b>#${E(r.revision)} · ${E(r.member_count)}</b> · ${E(r.actor)} · ${E(fmtDate(r.created_at))} ${E(fmtTime(r.created_at))}<br>${E(r.reason)}</p>`).join('')||H('noHistory')}</details>`
   const form=root.querySelector('#department-roster-form'),status=root.querySelector('[data-roster-status]')
   if(form){
    const members=form.querySelector('[data-roster-members]'),search=form.querySelector('[data-roster-search]'),counter=form.querySelector('[data-roster-count]'),submit=form.querySelector('[type=submit]')
    const list=()=>{const q=search.value.trim().toLowerCase();members.innerHTML=d.members.filter(m=>(m.name+' #'+m.id).toLowerCase().includes(q)).map(m=>`<label class="rr-roster-member"><input type="checkbox" value="${E(m.id)}" ${selected.has(m.id)?'checked':''}><span>${E(m.name)} · #${E(m.id)}</span></label>`).join('')||H('none');counter.textContent=T('selected',{n:selected.size})}
    search.oninput=list;members.onchange=e=>{const el=e.target;if(el.type!=='checkbox')return;const id=Number(el.value);if(el.checked){if(selected.size>=200){el.checked=false;status.textContent=T('selectLimit');return}selected.add(id)}else selected.delete(id);counter.textContent=T('selected',{n:selected.size})};list()
    let pending=null
    form.onsubmit=async e=>{e.preventDefault();if(!alive()||submit.disabled)return
     if(!pending){
      const reason=form.elements.reason.value.trim();if(!reason){status.textContent=T('reasonRequired');return}
      pending={member_ids:[...selected].sort((a,b)=>a-b),reason,expected_revision:d.revision,department_revision:d.department.revision,request_id:requestId()}
      form.querySelectorAll('input').forEach(el=>el.disabled=true)
     }
     submit.disabled=true
     try{await api.post(path,pending);if(alive()){onSaved();load(T('saved'))}}
     catch(err){if(!alive())return;status.textContent=T(err.status&&err.status<500?'changed':'uncertain');if(err.status&&err.status<500){submit.disabled=true;const b=document.createElement('button');b.type='button';b.className='btn ghost';b.textContent=T('refresh');b.onclick=()=>load();form.append(b)}else submit.disabled=false}
    }
   }
   const history=root.querySelector('[data-roster-history]'),historyResult=root.querySelector('[data-roster-history-result]');let hs=0
   history.onsubmit=async e=>{e.preventDefault();const n=history.elements.revision.value,serial=++hs;historyResult.textContent=T('loading')
    try{const r=await api.get(path+'?revision='+encodeURIComponent(n));if(!alive()||serial!==hs||!historyResult.isConnected)return;const h=r.historical
     historyResult.innerHTML=`<p><strong>${H('confirm',{n:h.revision})}</strong> · ${E(h.reason)}</p><ul>${h.members.map(m=>`<li>${E(m.name)} · #${E(m.id)}</li>`).join('')||'<li>'+H('none')+'</li>'}</ul>`
    }catch{if(alive()&&serial===hs&&historyResult.isConnected)historyResult.textContent=T('failed')}
   }
  }
  load()
 }})
}
