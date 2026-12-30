import { api,esc,confirmModal } from '../core.js'
import {t,getLanguage} from '../i18n.js'
const en={title:'Start with an example',intro:'Choose real work centers and test a reusable route on fictional data before editing your own rules.',kind:'Example',supply:'Manufacture, stock or purchase',finishing:'Supply with optional finishing',manufactured:'Manufacturing',from_stock:'Stock preparation',purchased:'Purchasing / receipt',final:'Final check and handover preparation',finish:'Additional finishing',department:'Choose a work center',missing:'Create and explicitly link active work centers to route department IDs in the registry below. The example will not create departments.',exact:'Use the two exact text values stored in the specification decoration field (spec.decoration). Unknown or different values will fail route review rather than silently choose a route.',without:'Exact value for no finishing',with:'Exact value for finishing',mode:'When finishing may begin',full:'Only after the full supply quantity',quantity:'As each quantity is ready',preview:'Try on fictional orders',previewTitle:'Synthetic simulation — not an actual order',previewInfo:'Every example has 12 pieces. Assume that 6 pieces have been supplied. The displayed limit comes only from dependencies, not stock or permission to work.',apply:'Use example as draft',replaceTitle:'Replace editor draft?',replace:'This replaces only the unsaved editor draft with the simulated example. The current saved rule version remains unchanged. Review it and explicitly save a new version if appropriate.',replaceAction:'Use draft',applied:'Example loaded as an unsaved draft. Current saved rules have not changed.',invalid:'Select active route-linked work centers and distinct exact finishing values.',failed:'Could not simulate the example. Check work centers and exact condition values; no rule was saved.',noFinish:'No finishing',withFinish:'With finishing',requires:'Prerequisites',none:'None — independent operation',limit:'Potential further quantity: {n} of 12',fullShort:'Full quantity',quantityShort:'Partial quantity',notAutomatic:'Saving an example creates a new rule version only. It never creates or starts production work.'}
const T=(k,p)=>t('production-rules.starter_'+k,en[k]??k,p),H=(k,p)=>esc(T(k,p)),E=v=>esc(v??'')
const roles=['manufactured','from_stock','purchased','final']
const active=registry=>(registry?.departments??[]).filter(d=>!d.archived&&d.route_department_id)
const keys=s=>s.kind==='finishing'?[...roles,'finish']:roles
export function routeStarterState(){return{open:false,kind:'supply',departments:{},without:'',with:'',mode:'full',result:null,error:''}}
const option=(v,label,sel)=>`<option value="${E(v)}"${sel===v?' selected':''}>${E(label)}</option>`
const field=(key,html)=>{const id="rr-starter-"+key;return `<label class="rr-field" for="${E(id)}"><span>${H(key)}</span>${html.replace(/^<(select|input) /,`<$1 id="${E(id)}" `)}</label>`}
const button=(key,action,disabled=false)=>`<button type="button" class="btn ${action==='preview'?'primary':'ghost'}" data-rs-action="${E(action)}" ${disabled?'disabled':''}>${H(key)}</button>`
export function renderRouteStarter(registry,s){
 if(!s)return ''
 const departments=active(registry),canSelect=departments.length>0,finished=s.kind==='finishing'
 const valid=canSelect&&keys(s).every(k=>departments.some(d=>d.route_department_id===s.departments[k]))&&(!finished||(s.with&&s.without&&s.with===s.with.trim()&&s.without===s.without.trim()&&s.with!==s.without))
 const map=new Map(departments.map(d=>[d.route_department_id,d.name]))
 return `<details class="rr-card rr-starter" ${s.open?'open':''}><summary>${H('title')}</summary><p class="rr-muted">${H('intro')}</p>
 ${field('kind',`<select class="input" data-rs-field="kind">${['supply','finishing'].map(k=>option(k,T(k),s.kind)).join('')}</select>`)}
 ${canSelect?`<div class="rr-grid">${keys(s).map(k=>field(k,`<select class="input" data-rs-field="department.${E(k)}">${option('',T('department'),s.departments[k]??'')}${departments.map(d=>option(d.route_department_id,`${d.name} (${d.route_department_id})`,s.departments[k])).join('')}</select>`)).join('')}</div>`:`<p class="rr-notice">${H('missing')}</p>`}
 ${finished?`<p class="rr-muted">${H('exact')}</p><div class="rr-grid">${['without','with'].map(k=>field(k,`<input class="input" data-rs-field="${k}" value="${E(s[k])}" type="text" maxlength="120">`)).join('')}${field('mode',`<select class="input" data-rs-field="mode">${['full','quantity'].map(k=>option(k,T(k),s.mode)).join('')}</select>`)}</div>`:''}
 ${button('preview','preview',!valid)}${s.error?`<p role="alert" class="rr-error">${E(s.error)}</p>`:''}
 ${s.result?`<div class="rr-starter-result" aria-live="polite"><h3>${H('previewTitle')}</h3><p class="rr-muted">${H('previewInfo')}</p><div class="rr-result-grid">${s.result.scenarios.map(c=>{
 const names=new Map(c.operations.map(o=>[o.id,o.title]));return `<article class="rr-node"><h4>${H(c.source)}${finished?' · '+H(c.finish?'withFinish':'noFinish'):''}</h4><ol>${c.operations.map(o=>`<li><strong>${E(o.title)}</strong><small>${E(map.get(o.department_id)??o.department_id)}</small><small>${o.requires.length?H('requires')+': '+o.requires.map(d=>E(names.get(d.id)??d.id)+' ('+H(d.mode==='full'?'fullShort':'quantityShort')+')').join(', '):H('none')}</small><small>${H('limit',{n:o.ceiling_minor})}</small></li>`).join('')}</ol></article>`}).join('')}</div><p class="rr-notice">${H('notAutomatic')}</p>${button('apply','apply')}</div>`:''}</details>`
}
export function routeStarterInput(s,el,display){
 const path=el.dataset?.rsField;if(!path)return false;s.open=true;s.result=null;s.error=''
 if(path.startsWith('department.'))s.departments[path.slice(11)]=el.value
 else if(['kind','without','with','mode'].includes(path))s[path]=el.value
 if(el.tagName==='SELECT')display()
 else{ // Keep text input focus. The same field state is used by the next render.
  const root=el.closest('.rr-starter');root?.querySelector('.rr-starter-result')?.remove();const b=root?.querySelector('[data-rs-action="preview"]');if(b)b.disabled=!(keys(s).every(k=>s.departments[k])&&s.with.trim()===s.with&&s.without.trim()===s.without&&s.with&&s.without&&s.with!==s.without)
 }
 return true
}
export function routeStarterAction(s,button,{display,current,apply,onBusy}){
 const a=button.dataset.rsAction;s.open=true
 if(a==='apply'&&s.result){const rules=s.result.rules;confirmModal(T('replaceTitle'),T('replace'),()=>{if(current()){apply(rules,T('applied'));s.result=null;display()}},T('replaceAction'));return true}
 if(a!=='preview')return false
 const body={example:s.kind,language:getLanguage(),departments:Object.fromEntries(keys(s).map(k=>[k,s.departments[k]??''])),finishing:s.kind==='finishing'?{with:s.with,without:s.without,mode:s.mode}:null}
 s.result=null;s.error='';onBusy(true);display()
 ;(async()=>{try{const result=await api.post('/api/production/route-rule-example',body);if(!current())return;if(result.mode!=='synthetic_preview_only'||!result.rules||!Array.isArray(result.scenarios))throw Error('invalid');s.result=result}catch(e){if(current())s.error=T(e.status===400?'invalid':'failed')}finally{if(current()){onBusy(false);display()}}})()
 return true
}
