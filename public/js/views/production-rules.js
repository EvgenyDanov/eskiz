import {resourceRegistryDialog} from './production-resource-registry.js'
import {departmentRosterDialog} from './department-roster.js'
import {routeStarterState,renderRouteStarter,routeStarterInput,routeStarterAction} from './route-rule-starter.js'
import {calendarState,renderDepartmentCalendar,calendarInput,calendarAction} from './department-calendar.js'
import { api, $, esc, setPage, routeToken, routeIsCurrent, fmtDate, shopLocale, confirmModal } from '../core.js'
import { t } from '../i18n.js'
import { parseMinor, minorText } from '../shared/inventory-quantity.js'
import {SPEC_FACT_KEYS,variantFactKey} from '../shared/route-facts.js'

const en = {
 departmentResources:'Physical resources',departmentResourcesActive:'Archive active resources first',
 setup:'Production settings', setupHelp:'Work centers, opening calendars and release conditions.', policyCurrent:'Loaded release condition: {mode}',
 factValues:'Values used in rules: {values}', reservedValues:'System parameters: supply_source (manufactured, purchased, from_stock), demand_kind (customer_order, stock_replenishment), and variant_id (integer). These are provided by the demand.',
 title:'Production rules', intro:'Configure reusable operations once. The proposed route is calculated separately for each demand from its facts and the saved rules.',
 warning:'Planning preview only. Saving rules or calculating a route does not approve a specification, reserve stock, create work or authorize production.',
 noAccess:'Production rules are available to managers only.', loading:'Loading production rules…', loadError:'Could not load production rules.', retry:'Retry', refresh:'Reload saved rules',
 revision:'Version {n}', chooseVersion:'Saved rule version', noRules:'No rules have been saved yet. Add operations that match your actual process.',
 edit:'Rule editor', guided:'Visual editor', advanced:'Advanced JSON', advancedHelp:'The JSON contains operations and choice groups only. Apply it to the visual editor before switching back. Unsupported fields are rejected, not removed.',
 applyJson:'Apply JSON to editor', jsonInvalid:'Invalid or unsupported JSON configuration. Check all fields and value types.',
 operation:'Operation {n}', operations:'Operations', addOperation:'Add operation', remove:'Remove', identifier:'Stable identifier', name:'Operation name', department:'Department identifier',
 idHelp:'Use letters, digits, dot, underscore, colon or hyphen in stable identifiers (ASCII). Names may be in any language.',
 quantity:'Quantity', lineQuantity:'Match demand quantity', fixedQuantity:'Fixed quantity', unit:'Unit', precision:'Decimal places', amount:'Amount',
 condition:'Condition', conditions:'Applies when', conditionHelp:'All conditions must match; within a condition any listed value can match. Leave empty to apply always.',
 addCondition:'Add condition', field:'Fact identifier', value:'Value', addValue:'Alternative value', text:'Text', number:'Integer', boolean:'Boolean', null:'Not applicable (null)', chooseType:'Choose type', true:'True', false:'False',
 dependency:'Prerequisite', dependencies:'Preceding operations', addDependency:'Add prerequisite', selectOperation:'Choose operation', mode:'Dependency type', full:'Entire quantity must be completed', partial:'Allow partial quantity', dependencyHelp:'Partial flow requires the same unit, precision and total quantity. Order in this list is not a dependency.',
 choiceGroups:'Mutually exclusive groups', choiceHelp:'When a group applies, precisely one member operation must match. Outside the group, no member may match.', addGroup:'Add group', group:'Group {n}', memberOf:'Choice group', noGroup:'None',
 reason:'Reason for new version', save:'Save rules as new version', saved:'Rules saved; no production was started.', saveInvalid:'Check operation identifiers, conditions, quantities and required fields.', stale:'Rules were changed elsewhere. Reload the current version before saving; your draft is kept until you reload.', uncertain:'The request did not complete successfully. Retry the identical change if needed.',
 history:'Saved rule versions', historyEmpty:'No saved versions.', historical:'Inspect version', inspect:'Stored version {n}', copyVersion:'Use as current draft', historyMore:'Only the latest 100 versions are listed.',
 preview:'Preview route', previewIntro:'Open this page from a production demand to calculate a proposed route for its recorded quantity and the selected saved version of rules.', demand:'Demand identifier', invalidDemand:'Invalid demand identifier. Open the link from the demand screen.', factIntro:'Fill every referenced fact explicitly. These values are preview inputs, not an approved order specification.', systemFacts:'Provided automatically by the demand', noFacts:'These rules require no manually entered facts.', supplySource:'Supply source', demandKind:'Demand type', variantId:'Variant identifier',
 calculate:'Calculate proposed route', calculating:'Calculating…', useSaved:'Calculates using the selected saved version, not unsaved edits.', previewFailed:'Could not calculate the complete route.', previewResult:'Proposed route (not activated)', noDependencies:'No prerequisites — may run in parallel', eligible:'No dependency block', blocked:'Blocked by prerequisites', held:'On hold', complete:'Complete', ceiling:'Upper bound from dependencies', previewNote:'A dependency bound is not stock availability, a reservation, or permission to start. No operation has been activated.', revisionUsed:'Using saved rules, version {n}.',
 noVersion:'Save rules first to calculate a preview.', noVersionReason:'Enter a reason of 1–500 characters.', conflict:'A rule or demand changed. Reload and verify the source.', invalidFacts:'Choose a value for every explicit fact. Integer facts must be safe whole numbers.',
 errorDetail:'Details: {message}', previewEmpty:'The route contains no operations.', cancelReload:'Discard unsaved editor changes and reload?', cancelCopy:'Replace the current draft with this saved version?', discardTitle:'Discard draft changes', discardAction:'Discard changes', replaceTitle:'Replace draft', replaceAction:'Replace draft', previewFor:'Demand: {uid}', departmentShort:'Department: {id}',
}
Object.assign(en,{"sourceGuide":"Automatic condition values from SKU and specification","sourceGuideHelp":"Use the explicit spec.* keys below for the matching recorded position at route review. For a SKU characteristic, generate a fact key from its exact stored name and insert the result in a condition. Values must match saved rules exactly, including their type; SKU characteristics are text. The standalone demand preview is manual and is not an approved specification. Unknown values always need review.","sourceCharacteristic":"Exact SKU characteristic name","sourceCharacteristicKey":"Generated fact key (insert into condition)","sourceCharacteristicHelp":"Copy this key to the condition field. It works for Latin and non-Latin names if the generated identifier fits 80 characters.","sourceCharacteristicInvalid":"This name cannot be represented within the fact key limit. Use a shorter exact characteristic name when defining a new SKU, or enter this condition manually."})
Object.assign(en,{"departmentRoster":"Department team","departmentRegistry": "Departments and work centers", "departmentRegistryHelp": "Give each work center a display name and stable code. Link exact source identifiers explicitly. This changes labels only; order tasks and route operations remain separate.", "departmentCode": "Stable code (Latin characters)", "departmentName": "Display name", "departmentLegacy": "Existing order-task department (optional)", "departmentRoute": "Exact route department ID (optional)", "departmentNone": "Not linked", "departmentCreate": "Add work center", "departmentRename": "Save name", "departmentArchive": "Archive", "departmentArchived": "Archived", "departmentAvailable": "Available", "departmentInUse": "Active source — cannot archive", "departmentCreateHelp": "Use an existing route ID or plan a new one. Code and source links are permanent; only the name can be changed.", "departmentEmpty": "No work centers yet.", "departmentError": "Could not save work center. Verify the values, uniqueness and current state.", "departmentLoadError": "Could not load work centers. Reload before editing.", "departmentSaved": "Work center saved. No route or task was changed.", "departmentArchiveConfirm": "Archive this work center? Its permanent code and exact source links will not be reused."})
Object.assign(en,{"paymentPolicyTitle": "Payment condition for new customer routes", "paymentPolicyHelp": "Only applies to new customer-order routes. Stock replenishment and already released routes are unchanged. Approval and explicit manager release are always required.", "paymentPolicyMode": "Release condition", "paymentPolicyManual": "Manager verifies payment terms manually", "paymentPolicyFull": "Require recorded full payment on one direct invoice", "paymentPolicyFullHelp": "Strict mode requires an unambiguous linked invoice matching the approved commercial specification, a reconciled ledger in one currency, and no outstanding payment review. Manual/bank entries require a separate currency attestation. Shared, credited, missing, or ambiguous invoices are blocked. No bank verification or automatic release.", "paymentPolicyRevision": "Current policy: version {n}", "paymentPolicyReason": "Reason for changing the condition", "paymentPolicySave": "Save payment condition", "paymentPolicySaved": "Payment condition saved. Existing routes remain unchanged.", "paymentPolicyError": "Could not save. Check the reason and reload the current policy if it changed.", "paymentPolicyLoad": "Could not load the payment condition. Reload before editing."})
Object.assign(en,{jumpTitle:'Production rules sections',jumpEditor:'Edit reusable rules',jumpPreview:'Preview saved route',jumpSetup:'Departments and release settings',jumpHistory:'Version history'})
const T=(k,vars)=>t('production-rules.'+k,en[k]??k,vars), H=(k,vars)=>esc(T(k,vars)), E=v=>esc(v??'')
const A=x=>Array.isArray(x)?x:[]
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)
const reserved=Object.freeze({supply_source:'supplySource',demand_kind:'demandKind',variant_id:'variantId'})
const idPattern=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const validId=s=>typeof s==='string'&&idPattern.test(s)&&!['__proto__','prototype','constructor'].includes(s)
const bad=()=>{throw new Error('Invalid editor value')}
function objectKeys(v, keys, required=[]){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k))||required.some(k=>!own(v,k)))bad()
 return v
}
const scalarDraft=v=>v===null?{kind:'null',value:''}:typeof v==='string'?{kind:'text',value:v}:typeof v==='boolean'?{kind:'boolean',value:String(v)}:Number.isSafeInteger(v)?{kind:'number',value:String(v)}:bad()
const scalar=d=>{
 if(d.kind==='null')return null
 if(d.kind==='text'&&typeof d.value==='string'&&d.value.trim()&&d.value===d.value.trim()&&d.value.length<=120&&!/[\u0000-\u001f\u007f]/.test(d.value))return d.value
 if(d.kind==='number'&&/^-?\d+$/.test(d.value)&&Number.isSafeInteger(Number(d.value)))return Number(d.value)
 if(d.kind==='boolean'&&['true','false'].includes(d.value))return d.value==='true'
 return bad()
}
const conditionDraft=xs=>{
 if(xs===undefined)return []
 if(!Array.isArray(xs))bad()
 return xs.map(c=>{objectKeys(c,['fact','values'],['fact','values']);if(!Array.isArray(c.values)||typeof c.fact!=='string')bad();return{fact:c.fact,values:c.values.map(scalarDraft)}})
}
const quantityDraft=q=>{
 if(q==='line')return {mode:'line',unit:'',precision:'0',amount:''}
 objectKeys(q,['unit','precision','quantity_minor'],['unit','precision','quantity_minor'])
 const amount=minorText(q.quantity_minor,q.precision)
 if(amount===null)bad()
 return {mode:'fixed',unit:q.unit,precision:String(q.precision),amount}
}
export function draftFromRules(raw){
 objectKeys(raw,['operations','choice_groups'],['operations'])
 if(!Array.isArray(raw.operations)||raw.operations.length>100||raw.choice_groups!==undefined&&!Array.isArray(raw.choice_groups))bad()
 return {operations:raw.operations.map(o=>{
  objectKeys(o,['id','title','department_id','quantity','when','requires','choice_group'],['id','title','department_id','quantity','requires'])
  if(!Array.isArray(o.requires)||['id','title','department_id'].some(k=>typeof o[k]!=='string')||o.choice_group!==undefined&&typeof o.choice_group!=='string')bad()
  return{id:o.id,title:o.title,department_id:o.department_id,quantity:quantityDraft(o.quantity),when:conditionDraft(o.when),choice_group:o.choice_group??'',requires:o.requires.map(d=>{
   objectKeys(d,['operation_id','mode','when'],['operation_id','mode']);if(typeof d.operation_id!=='string'||!['full','quantity'].includes(d.mode))bad()
   return{operation_id:d.operation_id,mode:d.mode,when:conditionDraft(d.when)}
  })}
 }),choice_groups:A(raw.choice_groups).map(g=>{objectKeys(g,['id','when'],['id']);if(typeof g.id!=='string')bad();return{id:g.id,when:conditionDraft(g.when)}})}
}
const textName=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=160&&!/[\u0000-\u001f\u007f]/.test(s)?s:bad()
const identifier=s=>validId(s)?s:bad()
function serializeConditions(xs){
 if(xs.length>32)bad()
 return xs.map(c=>{if(!c.values.length||c.values.length>32)bad();return {fact:identifier(c.fact),values:c.values.map(scalar)}})
}
function serializeQuantity(q){
 if(q.mode==='line')return 'line'
 if(q.mode!=='fixed'||!/^\d$/.test(q.precision))bad()
 const precision=Number(q.precision),quantity_minor=parseMinor(q.amount,precision)
 if(!quantity_minor)bad()
 return{unit:identifier(q.unit),precision,quantity_minor}
}
export function rulesFromDraft(draft){
 if(!draft.operations.length||draft.operations.length>100||draft.choice_groups.length>32)bad()
 return {operations:draft.operations.map(o=>{
  if(o.requires.length>32)bad()
  return{id:identifier(o.id),title:textName(o.title),department_id:identifier(o.department_id),quantity:serializeQuantity(o.quantity),when:serializeConditions(o.when),
   ...(o.choice_group?{choice_group:identifier(o.choice_group)}:{}),requires:o.requires.map(d=>{if(!['full','quantity'].includes(d.mode))bad();return{operation_id:identifier(d.operation_id),mode:d.mode,when:serializeConditions(d.when)}})}
 }),choice_groups:draft.choice_groups.map(g=>({id:identifier(g.id),when:serializeConditions(g.when)}))}
}
function ruleConditions(rules){return [...A(rules?.choice_groups).flatMap(g=>A(g.when)),...A(rules?.operations).flatMap(o=>[...A(o.when),...A(o.requires).flatMap(d=>A(d.when))])]}
export function requiredPreviewFacts(rules){return [...new Set(ruleConditions(rules).map(c=>c.fact))].filter(validId).sort()}
const factValues=(rules,key)=>[...new Set(ruleConditions(rules).filter(c=>c.fact===key).flatMap(c=>A(c.values)).map(v=>JSON.stringify(v)))].join(' · ')
const option=(v,label,selected)=>`<option value="${E(v)}"${String(v)===String(selected)?' selected':''}>${E(label)}</option>`
const controlId=path=>'rr-control-'+path
const input=(path,val,opts='')=>({id:controlId(path),html:`<input class="input" type="text" id="${E(controlId(path))}" data-rr-path="${E(path)}" value="${E(val)}" ${opts}>`})
const select=(path,val,opts)=>({id:controlId(path),html:`<select class="input" id="${E(controlId(path))}" data-rr-path="${E(path)}">${opts.map(([v,label])=>option(v,label,val)).join('')}</select>`})
const field=(key,control)=>`<label class="rr-field" for="${E(control.id)}"><span>${H(key)}</span>${control.html}</label>`
const action=(kind,path,key,extra='')=>`<button type="button" class="btn ghost rr-action" data-rr-action="${E(kind)}" data-rr-target="${E(path)}" ${extra}>${H(key)}</button>`
const title=(key,vars)=>`<h3>${H(key,vars)}</h3>`
const describe=(key,vars)=>`<p class="rr-muted">${H(key,vars)}</p>`
const valueEditor=(path,v)=>field('value',select(path+'.kind',v.kind,[['',T('chooseType')],...['text','number','boolean','null'].map(k=>[k,T(k)])]))+
 (v.kind==='boolean'?field('boolean',select(path+'.value',v.value,[['',T('chooseType')],['true',T('true')],['false',T('false')]])):v.kind==='text'||v.kind==='number'?field(v.kind,input(path+'.value',v.value,`maxlength="120" ${v.kind==='number'?'inputmode="numeric"':''}`)):'')
function conditions(path,cs){
 return `<div class="rr-conditions">${describe('conditionHelp')}${cs.map((c,i)=>{
  const p=path+'.'+i
  return `<div class="rr-condition"><div class="rr-row">${field('field',input(p+'.fact',c.fact,'maxlength="80" list="rr-known-facts"'))}${action('remove',p,'remove')}</div>${c.values.map((v,j)=>`<div class="rr-row rr-value">${valueEditor(p+'.values.'+j,v)}${action('remove',p+'.values.'+j,'remove',c.values.length<=1?'disabled':'')}</div>`).join('')}${action('add-value',p+'.values','addValue',c.values.length>=32?'disabled':'')}</div>`
 }).join('')}${action('add-condition',path,'addCondition',cs.length>=32?'disabled':'')}</div>`
}
const listedOptions=(items,value,none)=>{const a=[['',none],...items.filter(x=>x[0]).map(x=>[String(x[0]),x[1]])];if(value&&!a.some(x=>x[0]===value))a.push([value,value]);return a}
function operationCard(o,i,draft){
 const p='operations.'+i
 const prereqs=listedOptions(draft.operations.filter((_,k)=>i!==k).map(x=>[x.id,x.title?x.title+' ('+x.id+')':x.id]),'',T('selectOperation'))
 return `<section class="rr-card rr-operation"><div class="rr-top">${title('operation',{n:i+1})}${action('remove',p,'remove')}</div><div class="rr-grid">${field('name',input(p+'.title',o.title,'maxlength="160"'))}${field('department',input(p+'.department_id',o.department_id,'maxlength="80" list="rr-route-departments"'))}${field('identifier',input(p+'.id',o.id,'maxlength="80"'))}${field('memberOf',select(p+'.choice_group',o.choice_group,listedOptions(draft.choice_groups.map(g=>[g.id,g.id]),o.choice_group,T('noGroup'))))}</div>
 <div class="rr-grid">${field('quantity',select(p+'.quantity.mode',o.quantity.mode,[['line',T('lineQuantity')],['fixed',T('fixedQuantity')]]))}${o.quantity.mode==='fixed'?field('unit',input(p+'.quantity.unit',o.quantity.unit,'maxlength="80"'))+field('precision',select(p+'.quantity.precision',o.quantity.precision,[0,1,2,3].map(n=>[n,n])))+field('amount',input(p+'.quantity.amount',o.quantity.amount,'inputmode="decimal"')):''}</div>
 <details ${o.when.length?'open':''}><summary>${H('conditions')}</summary>${conditions(p+'.when',o.when)}</details>
 <details ${o.requires.length?'open':''}><summary>${H('dependencies')}</summary>${describe('dependencyHelp')}${o.requires.map((d,j)=>{
  const dp=p+'.requires.'+j,opts=listedOptions(prereqs.slice(1),d.operation_id,T('selectOperation'))
  return `<div class="rr-condition"><div class="rr-row">${field('dependency',select(dp+'.operation_id',d.operation_id,opts))}${field('mode',select(dp+'.mode',d.mode,[['full',T('full')],['quantity',T('partial')]]))}${action('remove',dp,'remove')}</div><details ${d.when.length?'open':''}><summary>${H('conditions')}</summary>${conditions(dp+'.when',d.when)}</details></div>`
 }).join('')}${action('add-dependency',p+'.requires','addDependency',o.requires.length>=32?'disabled':'')}</details></section>`
}
function guided(draft,characteristic){
 const characteristicKey=variantFactKey(characteristic||'')
 return `<details class="rr-card rr-sources"><summary>${H('sourceGuide')}</summary>${describe('idHelp')}${describe('reservedValues')}${describe('sourceGuideHelp')}<p><code>${E(SPEC_FACT_KEYS.join(' · '))}</code></p><label class="rr-field" for="rr-characteristic"><span>${H('sourceCharacteristic')}</span><input id="rr-characteristic" class="input" type="text" maxlength="60" value="${E(characteristic||'')}"></label><label class="rr-field" for="rr-characteristic-key"><span>${H('sourceCharacteristicKey')}</span><input class="input" id="rr-characteristic-key" value="${E(characteristicKey||'')}" readonly></label><p class="rr-muted" id="rr-characteristic-help">${H('sourceCharacteristicHelp')}</p></details><datalist id="rr-known-facts">${[...Object.keys(reserved),...SPEC_FACT_KEYS,...(characteristicKey?[characteristicKey]:[])].map(k=>`<option value="${E(k)}"></option>`).join('')}</datalist>${title('operations')}${draft.operations.map((o,i)=>operationCard(o,i,draft)).join('')}${action('add-operation','operations','addOperation',draft.operations.length>=100?'disabled':'')}
 <details class="rr-card" ${draft.choice_groups.length?'open':''}><summary>${H('choiceGroups')}</summary>${describe('choiceHelp')}${draft.choice_groups.map((g,i)=>`<div class="rr-condition"><div class="rr-top">${title('group',{n:i+1})}${action('remove','choice_groups.'+i,'remove')}</div>${field('identifier',input('choice_groups.'+i+'.id',g.id,'maxlength="80"'))}${conditions('choice_groups.'+i+'.when',g.when)}</div>`).join('')}${action('add-group','choice_groups','addGroup',draft.choice_groups.length>=32?'disabled':'')}</details>`
}
function quantityLabel(q){const a=minorText(q?.quantity_minor,q?.precision,shopLocale().startsWith('ru')?',':'.');return a===null?'—':a+' '+(['piece','kg','g','m','cm','mm','l','ml','m2','cm2','pack','roll','set'].includes(q?.unit)?t('inventory.'+q.unit,q.unit):String(q?.unit??''))}
export function renderRoutePreview(data){
 if(data?.mode!=='preview_only'||data.approved_spec!==false||!Array.isArray(data.plan?.nodes)||!data.plan.nodes.length)return `<p class="rr-error">${H('previewEmpty')}</p>`
 const map=new Map(data.plan.nodes.map(n=>[n.id,n])),readiness=new Map(A(data.readiness).map(r=>[r.node_id,r]))
 return `<section class="rr-card rr-result" aria-live="polite">${title('previewResult')}${describe('revisionUsed',{n:data.ruleset_revision})}${describe('previewNote')}<div class="rr-result-grid">${data.plan.nodes.map(node=>{
  const r=readiness.get(node.id),status=r?({candidate:'eligible',blocked:'blocked',held:'held',complete:'complete'}[r.status]):null
  return `<article class="rr-node"><div class="rr-top"><strong>${E(node.title)}</strong>${status?`<span class="rr-badge ${r.status==='blocked'||r.status==='held'?'rr-blocked':''}">${H(status)}</span>`:''}</div><p>${H('departmentShort',{id:node.department_id})} · ${E(quantityLabel(node.quantity))}</p>${A(node.requires).length?`<ul>${node.requires.map(dep=>`<li>${E(map.get(dep.node_id)?.title??dep.node_id)} — ${H(dep.mode==='quantity'?'partial':'full')}</li>`).join('')}</ul>`:describe('noDependencies')}${r?`<p class="rr-muted">${H('ceiling')}: ${E(quantityLabel({...node.quantity,quantity_minor:r.dependency_ceiling_minor}))}</p>`:''}</article>`
 }).join('')}</div></section>`
}
function registryPanel(state){
 const registry=state.registry
 if(!registry)return '<details class="rr-card"><summary>'+H('departmentRegistry')+'</summary>'+describe('departmentLoadError')+'</details>'
 const rows=A(registry.departments),sources=A(registry.identities),f=state.departmentForm||{}
 const routeOptions=new Map(sources.filter(x=>x.source==='route').map(x=>[x.label,x.label]))
 for(const row of rows)if(!row.archived&&row.route_department_id)routeOptions.set(row.route_department_id,row.name+' ('+row.route_department_id+')')
 return `<datalist id="rr-route-departments">${[...routeOptions].map(([id,label])=>`<option value="${E(id)}" label="${E(label)}"></option>`).join('')}</datalist>
 <details class="rr-card rr-departments" ${state.registryOpen?'open':''}><summary>${H('departmentRegistry')}</summary>${describe('departmentRegistryHelp')}
 ${state.registryMessage?`<p role="status">${E(state.registryMessage)}</p>`:''}
 <div class="rr-history">${rows.length?rows.map(d=>`<section class="rr-condition"><strong>${E(d.code)}</strong> · ${H(d.archived?'departmentArchived':d.can_archive?'departmentAvailable':d.has_active_resources?'departmentResourcesActive':'departmentInUse')}
 <label class="rr-field"><span>${H('departmentName')}</span><input class="input" data-dept-name="${E(d.code)}" maxlength="120" value="${E(state.departmentNames?.get(d.code)??d.name)}" ${d.archived?'readonly':''}></label>
 <p class="rr-muted">${H('departmentLegacy')}: ${E(d.legacy_department??T('departmentNone'))}<br>${H('departmentRoute')}: ${E(d.route_department_id??T('departmentNone'))}</p>
 ${action('dept-resources',d.code,'departmentResources')} ${action('dept-roster',d.code,'departmentRoster')} ${!d.archived?action('dept-rename',d.code,'departmentRename')+(d.can_archive?action('dept-archive',d.code,'departmentArchive'):''):''}</section>`).join(''):describe('departmentEmpty')}</div>
 <div class="rr-grid"><label class="rr-field"><span>${H('departmentCode')}</span><input class="input" data-dept-field="code" maxlength="80" value="${E(f.code)}"></label>
 <label class="rr-field"><span>${H('departmentName')}</span><input class="input" data-dept-field="name" maxlength="120" value="${E(f.name)}"></label>
 <label class="rr-field"><span>${H('departmentLegacy')}</span><select class="input" data-dept-field="legacy_department">${[['',T('departmentNone')],...sources.filter(x=>x.source==='legacy'&&!rows.some(d=>d.legacy_department===x.label)).map(x=>[x.label,x.label])].map(([id,label])=>option(id,label,f.legacy_department||'')).join('')}</select></label>
 <label class="rr-field"><span>${H('departmentRoute')}</span><input class="input" data-dept-field="route_department_id" maxlength="80" list="rr-route-departments" value="${E(f.route_department_id)}"></label></div>
 ${describe('departmentCreateHelp')}${action('dept-create','','departmentCreate')}</details>`
}
function paymentPolicyPanel(state){
 const p=state.paymentPolicy
 if(!p)return `<details class="rr-card"><summary>${H('paymentPolicyTitle')}</summary>${describe('paymentPolicyLoad')}</details>`
 return `<details class="rr-card rr-payment-policy" ${state.paymentPolicyOpen?'open':''}><summary>${H('paymentPolicyTitle')}</summary>${describe('paymentPolicyHelp')}<p><strong>${H('paymentPolicyRevision',{n:p.revision})}</strong> · ${H(p.mode==='full_payment'?'paymentPolicyFull':'paymentPolicyManual')}</p>
 <label class="rr-field"><span>${H('paymentPolicyMode')}</span><select class="input" data-payment-policy-field="mode">${[['manual',T('paymentPolicyManual')],['full_payment',T('paymentPolicyFull')]].map(([v,label])=>option(v,label,state.paymentPolicyMode)).join('')}</select></label>
 ${describe('paymentPolicyFullHelp')}
 <div class="rr-row"><label class="rr-field"><span>${H('paymentPolicyReason')}</span><input class="input" maxlength="500" data-payment-policy-field="reason" value="${E(state.paymentPolicyReason)}"></label>${action('payment-policy-save','','paymentPolicySave')}</div>
 ${state.paymentPolicyMessage?`<p role="status">${E(state.paymentPolicyMessage)}</p>`:''}</details>`
}
export function renderProductionRules(data,state){
 const cur=data?.current, saved=state.selectedRules??cur,previewFields=requiredPreviewFacts(saved?.ruleset),sys=previewFields.filter(k=>own(reserved,k)),manual=previewFields.filter(k=>!own(reserved,k))
 const previewArea=` <section class="rr-card" id="rr-preview" tabindex="-1">${title('preview')}${describe('previewIntro')}${state.demand?uuidPattern.test(state.demand)?describe('previewFor',{uid:state.demand}):`<p class="rr-error">${H('invalidDemand')}</p>`:''}
 ${saved?field('chooseVersion',{id:'rr-version',html:`<select class="input" id="rr-version">${A(data.history).map(h=>option(h.revision,T('revision',{n:h.revision}),saved.revision)).join('')}</select>`}):describe('noVersion')}
 ${state.demand&&uuidPattern.test(state.demand)&&saved?describe('factIntro')+(sys.length?`<p class="rr-muted">${H('systemFacts')}: ${sys.map(k=>H(reserved[k])).join(' · ')}</p>`:'')+(manual.length?manual.map((k,i)=>`<div class="rr-row rr-fact"><strong>${E(k)}</strong>${describe('factValues',{values:factValues(saved.ruleset,k)})}${valueEditor('facts.'+i,state.facts[i]??{kind:'',value:''})}</div>`).join(''):describe('noFacts'))+describe('useSaved')+`<button data-rr-action="preview" type="button" class="btn primary" ${state.busy?'disabled':''}>${H(state.previewBusy?'calculating':'calculate')}</button>`:''}
 </section>${state.preview?renderRoutePreview(state.preview):''}`
 return `<section class="rr-page"><div class="rr-intro">${describe('intro')}<p class="rr-notice">${H('warning')}</p></div>
 ${state.message?`<p class="rr-message ${state.error?'rr-error':''}" role="${state.error?'alert':'status'}">${E(state.message)}</p>`:''}
 <nav class="rr-jump" aria-label="${H('jumpTitle')}">${(state.demand?[['rr-preview','jumpPreview'],['rr-editor','jumpEditor']]:[['rr-editor','jumpEditor'],['rr-preview','jumpPreview']]).concat([['rr-config','jumpSetup'],['rr-history','jumpHistory']]).map(([id,k])=>`<button type="button" class="btn ghost" data-rr-action="jump" data-rr-target="${id}">${H(k)}</button>`).join('')}</nav>${state.demand?previewArea:''}
 <section class="rr-card" id="rr-editor" tabindex="-1"><div class="rr-top">${title('edit')}<strong>${cur?H('revision',{n:cur.revision}):H('noRules')}</strong></div><div class="rr-row"><button type="button" class="btn ${state.mode==='guided'?'primary':'ghost'}" data-rr-action="to-guided">${H('guided')}</button><button type="button" class="btn ${state.mode==='advanced'?'primary':'ghost'}" data-rr-action="to-advanced">${H('advanced')}</button>${action('reload','','refresh')}${action('open-config','','setup')}</div>
 ${renderRouteStarter(state.registry,state.starter)}
 ${state.mode==='advanced'?describe('advancedHelp')+`<label class="rr-field"><span>${H('advanced')}</span><textarea rows="15" class="input rr-json" id="rr-json">${E(state.json)}</textarea></label>${action('to-guided','','applyJson')}`:guided(state.draft,state.characteristic)}
 <div class="rr-row rr-save">${field('reason',{id:'rr-reason',html:`<input class="input" id="rr-reason" maxlength="500" value="${E(state.reason)}">`})}<button class="btn primary" type="button" data-rr-action="save" ${state.busy?'disabled':''}>${H('save')}</button></div></section>
 <p class="rr-muted" role="${state.paymentPolicy?'status':'alert'}">${state.paymentPolicy?H('policyCurrent',{mode:T(state.paymentPolicy.mode==='full_payment'?'paymentPolicyFull':'paymentPolicyManual')}):H('paymentPolicyLoad')}</p>
 <details class="rr-card rr-config" id="rr-config" ${state.configOpen?'open':''}><summary>${H('setup')}</summary>${describe('setupHelp')}
 ${paymentPolicyPanel(state)}${registryPanel(state)}${renderDepartmentCalendar(state.registry,state.calendar)}</details>
 <details class="rr-card rr-rule-history" id="rr-history" ${state.historyOpen?'open':''}><summary>${H('history')} · ${A(data?.history).length}</summary>${A(data?.history).length?`<div class="rr-history">${data.history.map(h=>`<div class="rr-history-row"><div><strong>${H('revision',{n:h.revision})}</strong><p>${E(h.reason)} · ${E(h.actor)} · ${E(fmtDate(h.created_at))}</p></div>${action('inspect',String(h.revision),'historical')}</div>`).join('')}</div>`:describe('historyEmpty')}${data.truncated?describe('historyMore'):''}
 ${state.inspected?`<div class="rr-inspected">${title('inspect',{n:state.inspected.revision})}<pre class="rr-json">${E(JSON.stringify(pickRules(state.inspected.ruleset),null,2))}</pre>${action('copy-version','','copyVersion')}</div>`:''}</details>
 ${state.demand?'':previewArea}</section>`
}
function pickRules(r){return {operations:r?.operations??[],choice_groups:r?.choice_groups??[]}}
const pathParts=s=>String(s).split('.').filter(Boolean)
function getPath(r,p){return pathParts(p).reduce((a,k)=>a[k],r)}
function setPath(r,p,v){const parts=pathParts(p),key=parts.pop();let target=parts.reduce((a,k)=>a[k],r);target[key]=v}
function removePath(r,p){const parts=pathParts(p),index=Number(parts.pop());parts.reduce((a,k)=>a[k],r).splice(index,1)}
const newValue=()=>({kind:'text',value:''}),newCondition=()=>({fact:'',values:[newValue()]})
function nextId(list,prefix){let n=1;while(list.some(o=>o.id===prefix+n))n++;return prefix+n}
function requestID(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')}
function loadStyles(){if(document.getElementById('rr-style'))return;const el=document.createElement('link');el.id='rr-style';el.rel='stylesheet';el.href='/css/production-rules.css';document.head.appendChild(el)}
function parseRulesJSON(text){if(typeof text!=='string'||text.length>262144)bad();return draftFromRules(JSON.parse(text))}
export async function productionRulesView(){
 const token=routeToken(),hash=location.hash,current=()=>routeIsCurrent(token)&&hash===location.hash
 setPage(T('title'));loadStyles()
 const view=$('#view')
 if(window.__me?.can_manage!==true){view.innerHTML=`<section class="rr-card"><p role="alert">${H('noAccess')}</p></section>`;return}
 view.innerHTML=`<p class="rr-muted" role="status">${H('loading')}</p>`
 const demand=new URLSearchParams(location.hash.split('?')[1]||'').get('demand')||''
 const state={draft:{operations:[],choice_groups:[]},mode:'guided',json:'',reason:'',facts:[],factKeys:[],demand,characteristic:'',selectedRules:null,inspected:null,preview:null,message:'',error:false,busy:false,previewBusy:false,registry:null,registryOpen:false,configOpen:false,historyOpen:false,departmentNames:new Map(),departmentForm:{},registryMessage:'',calendar:calendarState(),paymentPolicy:null,paymentPolicyMode:'manual',paymentPolicyReason:'',paymentPolicyOpen:false,paymentPolicyMessage:'',starter:routeStarterState()}
 let data=null,lastRequest=null
 const resetFacts=()=>{state.factKeys=requiredPreviewFacts((state.selectedRules??data.current)?.ruleset).filter(k=>!own(reserved,k));state.facts=state.factKeys.map(()=>({kind:'',value:''}));state.preview=null}
 const message=(k,error=false,vars)=>{state.message=T(k,vars);state.error=error}
 const display=()=>{if(current()){
  const focusKeys=['id','data-rr-path','data-rs-field','data-cp-field','data-dept-field','data-dept-name','data-payment-policy-field']
  const active=document.activeElement,focused=view.contains?.(active)&&focusKeys.map(k=>[k,active.getAttribute(k)]).find(([k,v])=>v)
  for(const [selector,key] of [['.rr-config','configOpen'],['.rr-departments','registryOpen'],['.rr-rule-history','historyOpen']]){const d=view.querySelector(selector);if(d)state[key]=d.open}
  const policyDetails=view.querySelector('.rr-payment-policy');if(policyDetails)state.paymentPolicyOpen=policyDetails.open
  const starterDetails=view.querySelector('.rr-starter');if(starterDetails)state.starter.open=starterDetails.open
  const calendarDetails=view.querySelector('.rr-calendar');if(calendarDetails)state.calendar.open=calendarDetails.open
  view.innerHTML=renderProductionRules(data,state)
  if(state.busy)view.querySelectorAll('button,input,select,textarea').forEach(el=>{el.disabled=true})
  else if(focused)Array.from(view.querySelectorAll('['+focused[0]+']')).find(el=>el.getAttribute(focused[0])===focused[1])?.focus({preventScroll:true})
 }}
 const draftPayload=()=>state.mode==='advanced'?rulesFromDraft(parseRulesJSON(state.json)):rulesFromDraft(state.draft)
 function setDraft(raw){state.draft=draftFromRules(raw);state.mode='guided';state.json='';state.reason='';lastRequest=null}
 async function reload({resetPolicy=false}={}){
  if(!current())return
  state.busy=true;state.preview=null
  try {const response=await api.get('/api/production/route-rules');if(!current())return;data=response;try{state.registry=await api.get('/api/production/departments')}catch{state.registry=null}try{const p=await api.get('/api/production/release-payment-policy');if(resetPolicy||!state.paymentPolicy||(!state.paymentPolicyReason&&state.paymentPolicyMode===state.paymentPolicy.mode)){state.paymentPolicy=p;state.paymentPolicyMode=p.mode;state.paymentPolicyReason=''}}catch{if(resetPolicy||!state.paymentPolicy)state.paymentPolicy=null}if(!current())return;setDraft(pickRules(data.current?.ruleset));state.starter.result=null;state.selectedRules=data.current;state.inspected=null;state.message='';resetFacts();state.busy=false;display();return true}
  catch(e){if(!current())return false;state.busy=false;view.innerHTML=`<section class="rr-card" role="alert"><p>${H(e.status===403?'noAccess':'loadError')}</p><button class="btn ghost" type="button" data-rr-action="reload">${H('retry')}</button></section>`}
 }
 async function save(){
  if(state.busy||!data)return
  let body
  try{const reason=state.reason.trim();if(!reason||reason.length>500){message('noVersionReason',true);display();return}body={expected_revision:data.current?.revision??0,reason,...draftPayload()}}
  catch{message(state.mode==='advanced'?'jsonInvalid':'saveInvalid',true);display();return}
  const fingerprint=JSON.stringify(body)
  if(!lastRequest||lastRequest.fingerprint!==fingerprint)lastRequest={fingerprint,id:requestID()}
  state.busy=true;state.message='';display()
  try{
   await api.post('/api/production/route-rules',{...body,request_id:lastRequest.id});if(!current())return
   if(!await reload()||!current())return;message('saved');display()
  }catch(e){if(!current())return;state.busy=false;message(e.status===409?'stale':e.status===400?'saveInvalid':'uncertain',true);if(e.status===400&&e.message)state.message+=' '+T('errorDetail',{message:e.message});display()}
 }
 async function inspect(rev,selectPreview=false){
  if(!data||state.busy||!Number.isSafeInteger(rev)||!data.history.some(v=>v.revision===rev))return
  state.busy=true;display()
  try{const r=rev===data.current?.revision?data.current:await api.get('/api/production/route-rules/'+rev);if(!current())return;if(selectPreview){state.selectedRules=r;resetFacts()}else state.inspected=r;state.message=''}
  catch(e){if(!current())return;message('loadError',true)}
  finally{if(current()){state.busy=false;display()}}
 }
 async function preview(){
  const rules=state.selectedRules??data?.current
  if(state.busy||!uuidPattern.test(state.demand)||!rules)return
  let facts;try{facts=Object.fromEntries(state.factKeys.map((k,i)=>[k,scalar(state.facts[i])]))}catch{message('invalidFacts',true);state.preview=null;display();return}
  state.busy=true;state.previewBusy=true;state.message='';state.preview=null;display()
  try{const r=await api.post('/api/production-demands/'+encodeURIComponent(state.demand)+'/route-preview',{ruleset_revision:rules.revision,facts});if(!current())return;if(r?.mode!=='preview_only'||r.approved_spec!==false||r.demand_uid!==state.demand||r.ruleset_revision!==rules.revision)throw new Error(T('previewFailed'));state.preview=r}
  catch(e){if(!current())return;message(e.status===409?'conflict':'previewFailed',true);if(e.status===400&&e.message)state.message+=' '+T('errorDetail',{message:e.message})}
  finally{if(current()){state.busy=false;state.previewBusy=false;display();if(state.preview)view.querySelector('.rr-result')?.scrollIntoView?.({block:'nearest'})}}
 }
 async function saveDepartment(actionName,code){
  state.registryOpen=true
  const d=A(state.registry?.departments).find(row=>row.code===code),f=state.departmentForm
  const updatedName=Array.from(view.querySelectorAll('[data-dept-name]')).find(el=>el.dataset.deptName===code)?.value
  if(actionName!=='dept-create'&&!d)return
  state.busy=true;state.registryMessage='';display()
  try{
   if(actionName==='dept-create'){
    await api.post('/api/production/departments',{code:f.code??'',name:f.name??'',legacy_department:f.legacy_department||null,route_department_id:f.route_department_id||null})
    state.departmentForm={}
   }else await api.put('/api/production/departments/'+encodeURIComponent(code),{revision:d.revision,...(actionName==='dept-archive'?{archived:true}:{name:updatedName})})
   state.registry=await api.get('/api/production/departments');state.departmentNames.delete(code);state.starter.result=null;if(state.calendar.data){const updated=state.registry.departments.find(d=>d.code===state.calendar.data.department.code);if(updated){state.calendar.data.department=updated;if(updated.archived)state.calendar.preview=null}}state.registryMessage=T('departmentSaved')
  }catch(e){state.registryMessage=T(e.data?.code==='department_resources_active'?'departmentResourcesActive':'departmentError')}
  finally{if(current()){state.busy=false;display()}}
 }
 async function savePaymentPolicy(){
  if(!state.paymentPolicy||state.busy)return
  const reason=state.paymentPolicyReason.trim()
  if(!reason){state.paymentPolicyMessage=T('paymentPolicyError');display();return}
  state.busy=true;state.paymentPolicyMessage='';display()
  try{const p=await api.post('/api/production/release-payment-policy',{expected_revision:state.paymentPolicy.revision,mode:state.paymentPolicyMode,reason});if(current()){state.paymentPolicy=p;state.paymentPolicyMode=p.mode;state.paymentPolicyReason='';state.paymentPolicyMessage=T('paymentPolicySaved')}}
  catch{state.paymentPolicyMessage=T('paymentPolicyError')}
  finally{if(current()){state.busy=false;display()}}
 }
 function getRoot(path){return path.startsWith('facts.')?state:state.draft}
 view.oninput=e=>{
  if(!current())return
  const el=e.target,path=el.dataset.rrPath
  if(el.dataset.paymentPolicyField){if(el.dataset.paymentPolicyField==='mode')state.paymentPolicyMode=el.value;else state.paymentPolicyReason=el.value;return}
  if(routeStarterInput(state.starter,el,display))return
  if(calendarInput(state.calendar,el,display))return
  if(el.dataset.deptName)state.departmentNames.set(el.dataset.deptName,el.value)
  else if(el.dataset.deptField)state.departmentForm[el.dataset.deptField]=el.value
  else if(el.id==='rr-json')state.json=el.value
  else if(el.id==='rr-reason')state.reason=el.value
  else if(el.id==='rr-characteristic'){
    state.characteristic=el.value
    const key=variantFactKey(el.value),output=view.querySelector('#rr-characteristic-key')
    output.value=key||''
    const list=view.querySelector('#rr-known-facts')
    list.innerHTML=[...Object.keys(reserved),...SPEC_FACT_KEYS,...(key?[key]:[])].map(v=>`<option value="${E(v)}"></option>`).join('')
    view.querySelector('#rr-characteristic-help').textContent=key||!el.value?T('sourceCharacteristicHelp'):T('sourceCharacteristicInvalid')
  }
  else if(path&&el.tagName!=='SELECT'){
   setPath(getRoot(path),path,el.value)
   if(path.startsWith('facts.')){state.preview=null;view.querySelector('.rr-result')?.remove()}
   if(/^(?:operations\.\d+\.(?:id|title)|choice_groups\.\d+\.id)$/.test(path)){
    for(const select of view.querySelectorAll('select[data-rr-path]')){
     const p=select.dataset.rrPath;if(!/\.(?:choice_group|operation_id)$/.test(p))continue;const old=getPath(state.draft,p)
     if(/\.choice_group$/.test(p))select.innerHTML=listedOptions(state.draft.choice_groups.map(g=>[g.id,g.id]),old,T('noGroup')).map(([v,label])=>option(v,label,old)).join('')
     else if(/\.operation_id$/.test(p)){
      const i=Number(p.split('.')[1])
      select.innerHTML=listedOptions(state.draft.operations.filter((_,k)=>i!==k).map(o=>[o.id,o.title?o.title+' ('+o.id+')':o.id]),old,T('selectOperation')).map(([v,label])=>option(v,label,old)).join('')
     }
    }
   }
  }
 }
 view.onchange=e=>{
  if(!current()||state.busy)return
  const el=e.target,path=el.dataset.rrPath
  if(el.dataset.paymentPolicyField){if(el.dataset.paymentPolicyField==='mode')state.paymentPolicyMode=el.value;else state.paymentPolicyReason=el.value;return}
  if(routeStarterInput(state.starter,el,display))return
  if(calendarInput(state.calendar,el,display))return
  if(el.dataset.deptField){state.departmentForm[el.dataset.deptField]=el.value;return}
  if(el.id==='rr-version'){inspect(Number(el.value),true);return}
  if(path&&el.tagName==='SELECT'){
   setPath(getRoot(path),path,el.value)
   if(path.endsWith('.kind')){const p=path.slice(0,-5);setPath(getRoot(path),p+'.value','')}
   if(path.startsWith('facts.'))state.preview=null
   display()
  }
 }
 view.onclick=e=>{
  if(!current())return
  if(state.busy)return
  const starterButton=e.target.closest?.('[data-rs-action]');if(starterButton&&routeStarterAction(state.starter,starterButton,{display,current,apply:(raw,msg)=>{setDraft(raw);state.message=msg;state.error=false},onBusy:busy=>{state.busy=busy}}))return
  const calendarButton=e.target.closest?.('[data-cp-action]');if(calendarButton&&calendarAction(state.calendar,calendarButton,{display,current}))return
  const el=e.target.closest?.('[data-rr-action]');if(!el)return
  const a=el.dataset.rrAction,p=el.dataset.rrTarget??''
  state.registryOpen=view.querySelector('.rr-departments')?.open??false
  if(a==='jump'){const target=['rr-preview','rr-editor','rr-config','rr-history'].includes(p)?view.querySelector('#'+p):null;if(target){if(target.tagName==='DETAILS')target.open=true;const focus=target.tagName==='DETAILS'?target.querySelector('summary'):target;focus?.focus({preventScroll:true});target.scrollIntoView({block:'start'})}return}
  if(a==='open-config'){const panel=view.querySelector('.rr-config');if(panel){panel.open=true;panel.querySelector('summary')?.focus();panel.scrollIntoView({block:'start'})}return}
  if(a==='dept-resources'){resourceRegistryDialog(p,current,async()=>{try{const registry=await api.get('/api/production/departments');if(current()){state.registry=registry;display()}}catch{}});return}
  if(a==='dept-roster'){departmentRosterDialog(p,current);return}
  if(a==='payment-policy-save'){savePaymentPolicy();return}
  if(a==='dept-create'||a==='dept-rename'){saveDepartment(a,p);return}
  if(a==='dept-archive'){confirmModal(T('departmentArchive'),T('departmentArchiveConfirm'),()=>{if(current())return saveDepartment(a,p)},T('departmentArchive'));return}
  if(a==='save'){save();return}
  if(a==='preview'){preview();return}
  if(a==='inspect'){inspect(Number(p));return}
  if(a==='reload'){
   let dirty=Boolean(state.reason.trim()||state.paymentPolicyReason.trim()||(state.paymentPolicy&&state.paymentPolicyMode!==state.paymentPolicy.mode))
   try{dirty ||= JSON.stringify(draftPayload())!==JSON.stringify(rulesFromDraft(draftFromRules(pickRules(data?.current?.ruleset))))}
   catch{dirty ||= state.mode==='advanced'||state.draft.operations.length>0||state.draft.choice_groups.length>0}
   if(!data||!dirty)reload({resetPolicy:true})
   else confirmModal(T('discardTitle'),T('cancelReload'),()=>{if(current())return reload({resetPolicy:true})},T('discardAction'))
   return
  }
  if(a==='copy-version'&&state.inspected){
   const version=state.inspected
   confirmModal(T('replaceTitle'),T('cancelCopy'),()=>{if(current()){setDraft(pickRules(version.ruleset));display()}},T('replaceAction'))
   return
  }
  if(a==='to-advanced'&&state.mode!=='advanced'){try{state.json=JSON.stringify(!state.draft.operations.length&&!state.draft.choice_groups.length?{operations:[],choice_groups:[]}:rulesFromDraft(state.draft),null,2);state.mode='advanced';state.message=''}catch{message('saveInvalid',true)}display();return}
  if(a==='to-guided'&&state.mode==='advanced'){try{state.draft=parseRulesJSON(state.json);state.mode='guided';state.message=''}catch{message('jsonInvalid',true)}display();return}
  if(a==='add-operation'){const l=state.draft.operations;l.push({id:nextId(l,'operation-'),title:'',department_id:'',quantity:quantityDraft('line'),when:[],requires:[],choice_group:''})}
  else if(a==='add-group'){const l=state.draft.choice_groups;l.push({id:nextId(l,'group-'),when:[]})}
  else if(a==='remove')removePath(state.draft,p)
  else if(a==='add-condition')getPath(state.draft,p).push(newCondition())
  else if(a==='add-value')getPath(state.draft,p).push(newValue())
  else if(a==='add-dependency')getPath(state.draft,p).push({operation_id:'',mode:'full',when:[]})
  else return
  display()
 }
 await reload()
}
