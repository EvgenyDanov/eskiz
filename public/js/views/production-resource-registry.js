import {api,esc,modal,fmtDate,fmtTime} from '../core.js'
import {t} from '../i18n.js'
const en={title:'Physical resources',intro:'One entry is one real machine or workplace. The registry does not calculate capacity, staffing, compatible operations or dates.',equipment:'Equipment',workplace:'Workplace',code:'Unique asset code (lowercase Latin characters or digits)',codeHelp:'Permanent code and kind, even after archival. Use a distinct code for each real instance.',name:'Display name',kind:'Kind',reason:'Reason for change',add:'Add resource',rename:'Rename',archive:'Archive resource',archiveHelp:'Archival is permanent. The code and old versions remain in history.',active:'Active',archived:'Archived',departmentArchived:'Work center archived; history only.',limit:'Resource registry limit reached.',noResources:'No physical resources configured.',history:'Version history',historyMore:'Latest 50 versions shown. Enter an older version to inspect it.',revision:'Version {n}',version:'Version number',inspect:'View version',close:'Close',loading:'Loading resources…',retry:'Reload resources',failed:'Could not load resources.',changed:'Data changed or archived. Reload before editing.',conflict:'This code is already used or request conflicts. Check and reload.',invalid:'Check resource code, fields and reason.',uncertain:'Result uncertain. Retry the identical change.',saved:'Resource saved. No route, norm or schedule changed.'}
const T=(k,p)=>t('production-rules.resources.'+k,en[k],p),H=(k,p)=>esc(T(k,p)),E=x=>esc(x??'')
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
let fieldSerial=0
const field=(key,control)=>{
 const id='rr-resource-field-'+(++fieldSerial)
 return `<label class="rr-field" for="${id}">${H(key)}${control.replace(/^<(input|select)\b/,`<$1 id="${id}"`)}</label>`
}
const input=(name,value,maxlength,rest='')=>`<input class="input" name="${name}" value="${E(value)}" maxlength="${maxlength}" required ${rest}>`
const historyRow=h=>`<p><strong>${H('revision',{n:h.revision})} · ${H(h.archived?'archived':'active')}</strong> · ${E(h.name)}<br>${E(h.reason)} · ${E(h.actor)} · ${E(fmtDate(h.created_at))} ${E(fmtTime(h.created_at))}</p>`
export function resourceRegistryDialog(code,current,onChanged){
 const path='/api/production/departments/'+encodeURIComponent(code)+'/resources'
 modal({title:T('title'),wide:true,body:`<div id="department-resource-root"><p role="status">${H('loading')}</p></div>`,footer:`<button class="btn ghost" data-close>${H('close')}</button>`,onMount:bg=>{
  const root=bg.querySelector('#department-resource-root'),alive=()=>root.isConnected&&current();let generation=0
  async function load(message=''){
   const ticket=++generation;root.innerHTML=`<p role="status">${H('loading')}</p>`
   try{const d=await api.get(path);if(!alive()||ticket!==generation)return;if(d.department.code!==code)throw Error('wrong department');render(d,message)}
   catch{if(alive()&&ticket===generation){root.innerHTML=`<p role="alert">${H('failed')}</p><button class="btn ghost" type="button" data-resource-reload>${H('retry')}</button>`;root.querySelector('[data-resource-reload]').onclick=()=>load()}}
  }
  function render(d,message){
   const isArchived=!!d.department.archived
   root.innerHTML=`<h3>${E(d.department.name)} · ${E(code)}</h3><p class="dim">${H('intro')}</p><p data-resource-status role="status">${E(message)}</p>
   ${isArchived?`<p class="rr-notice">${H('departmentArchived')}</p>`:!d.can_create?`<p class="rr-notice">${H('limit')}</p>`:''}
   ${d.can_create?`<details class="rr-resource-add" ${d.resources.length?'':'open'}><summary>${H('add')}</summary><form data-resource-form data-action="create" class="rr-grid">${field('code',input('code','',80,'pattern="[a-z0-9][a-z0-9._:\\-]{0,79}" autocapitalize="none"'))}${field('kind',`<select name="kind" class="input"><option value="equipment">${H('equipment')}</option><option value="workplace">${H('workplace')}</option></select>`)}${field('name',input('name','',120))}${field('reason',input('reason','',500))}<small>${H('codeHelp')}</small><div><button class="btn primary" type="submit">${H('add')}</button></div><p data-form-status role="status"></p></form></details>`:''}
   <div class="rr-resource-list">${d.resources.length?d.resources.map(r=>`<section class="rr-resource-row"><h4>${E(r.name)} <span class="rr-badge ${r.archived?'rr-blocked':''}">${H(r.archived?'archived':'active')}</span></h4><small>${E(r.code)} · ${H(r.kind)} · ${H('revision',{n:r.revision})}</small>
   ${!isArchived&&!r.archived&&r.revision<499?`<details><summary>${H('rename')}</summary><form data-resource-form data-action="rename" data-code="${E(r.code)}" data-revision="${E(r.revision)}" class="rr-grid">${field('name',input('name',r.name,120))}${field('reason',input('reason','',500))}<button class="btn primary" type="submit">${H('rename')}</button><p data-form-status role="status"></p></form></details>`:''}
   ${!isArchived&&!r.archived&&r.revision<500?`<details><summary>${H('archive')}</summary><p class="dim">${H('archiveHelp')}</p><form data-resource-form data-action="archive" data-code="${E(r.code)}" data-revision="${E(r.revision)}" class="rr-grid">${field('reason',input('reason','',500))}<button class="btn" type="submit">${H('archive')}</button><p data-form-status role="status"></p></form></details>`:''}
   <details data-resource-history="${E(r.code)}"><summary>${H('history')}</summary><div data-history-body></div></details></section>`).join(''):`<p>${H('noResources')}</p>`}</div>`
   let busy=false
   root.querySelectorAll('[data-resource-form]').forEach(form=>{
    let pending=null
    const status=form.querySelector('[data-form-status]'),submit=form.querySelector('button[type=submit]')
    form.onsubmit=async e=>{
     e.preventDefault();if(!alive()||busy)return
     if(!pending){const action=form.dataset.action,fields=new FormData(form);pending={action,code:action==='create'?String(fields.get('code')).trim():form.dataset.code,expected_revision:action==='create'?0:Number(form.dataset.revision),department_revision:d.department.revision,request_id:requestId(),reason:String(fields.get('reason')).trim(),...(action==='create'?{kind:fields.get('kind'),name:String(fields.get('name')).trim()}:action==='rename'?{name:String(fields.get('name')).trim()}:{})}}
     busy=true;form.querySelectorAll('input,select,button').forEach(el=>el.disabled=true)
     try{await api.post(path,pending);if(alive()){load(T('saved'));onChanged?.()}}
     catch(err){if(!alive())return;busy=false
      if(err.status&&err.status<500){status.textContent=T(err.status===409?err.data?.code==='resource_stale'?'changed':'conflict':'invalid');if(err.status===400){pending=null;form.querySelectorAll('input,select,button').forEach(el=>el.disabled=false)}else {const retry=document.createElement('button');retry.type='button';retry.className='btn ghost';retry.textContent=T('retry');retry.onclick=()=>load();form.append(retry)}}
      else{status.textContent=T('uncertain');submit.disabled=false}}
    }
   })
   root.querySelectorAll('[data-resource-history]').forEach(details=>{
    const output=details.querySelector('[data-history-body]'),historyPath=path+'/'+encodeURIComponent(details.dataset.resourceHistory);let ticket=0
    details.ontoggle=()=>{if(details.open&&!output.innerHTML)read()}
    async function read(){const id=++ticket;output.textContent=T('loading');try{const r=await api.get(historyPath);if(!alive()||!output.isConnected||id!==ticket)return
      output.innerHTML=r.history.map(historyRow).join('')+(r.history_truncated?`<p>${H('historyMore')}</p><form class="rr-grid" data-resource-version>${field('version',`<input class="input" type="number" name="revision" min="1" max="${E(r.resource.revision)}" required>`)}<button class="btn ghost" type="submit">${H('inspect')}</button></form><div data-version-result></div>`:'')
      const form=output.querySelector('[data-resource-version]');if(form)form.onsubmit=async e=>{e.preventDefault();const result=output.querySelector('[data-version-result]'),generation=++ticket;result.textContent=T('loading');try{const r=await api.get(historyPath+'?revision='+encodeURIComponent(form.elements.revision.value));if(alive()&&result.isConnected&&generation===ticket)result.innerHTML=historyRow(r.historical)}catch{if(alive()&&result.isConnected&&generation===ticket)result.textContent=T('failed')}}
     }catch{if(alive()&&output.isConnected&&id===ticket){output.innerHTML=`<p role="alert">${H('failed')}</p><button class="btn ghost" type="button">${H('retry')}</button>`;output.querySelector('button').onclick=read}}}
   })
  }
  load()
 }})
}
