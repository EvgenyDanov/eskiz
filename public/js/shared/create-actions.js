import {th} from '../i18n.js'

// A short, explicit directory of actual creation screens. Unlike daily work
// shortcuts, this menu never contains read/review actions or external services.
// Shared routes still enforce their own server-side permissions.
export const CREATE_ACTIONS=Object.freeze([
 {key:'newjob',group:'sales',href:'#/do/job',ico:'orders',title:'Customer order',pro:true},
 {key:'estimate',group:'sales',href:'#/do/estimate',ico:'estimates',title:'Commercial quote'},
 {key:'invoice',group:'sales',href:'#/invoices/new',ico:'invoices',title:'Invoice',manage:true},
 {key:'customer',group:'contacts',href:'#/contacts?new=1',ico:'customers',title:'Counterparty'},
 {key:'catalog',group:'catalog',href:'#/catalog?new=1',ico:'products',title:'Catalog item',manage:true,pro:true},
 {key:'transfer',group:'operations',href:'#/warehouse-transfers?new=1',ico:'scan',title:'Transfer stock',manage:true,pro:true},
 {key:'defect',group:'operations',href:'#/quarantine?new=1',ico:'products',title:'Report a defect',pro:true},
 {key:'replenish',group:'operations',href:'#/production-demands/stock?new=1',ico:'cart',title:'Stock replenishment request',sub:'Manufacture or purchase for stock',manage:true,pro:true},
])
const GROUPS=Object.freeze([
 {key:'sales',title:'Orders and documents'},
 {key:'contacts',title:'Counterparties'},
 {key:'catalog',title:'Catalog',collapsed:true},
 {key:'operations',title:'Warehouse, purchasing and production',collapsed:true},
])
const H=(key,fallback)=>th('create-menu.'+key,fallback)
export function createActionsFor(me={},edition='pro'){
 // The separate scoped worker shell has no general ERP creation authority.
 if(me.authed===false||!['owner','manager','staff'].includes(me.role))return []
 return CREATE_ACTIONS.filter(a=>!(a.pro&&edition==='lite')&&!(a.manage&&me.can_manage!==true))
}
const contextualGroup=path=>{
 const clean=String(path||'').replace(/^#/,'').split('?')[0]
 if(/^\/(?:catalog|products|pricing)(?:\/|$)/.test(clean))return 'catalog'
 if(/^\/(?:inventory|storage|warehouse-(?:picks|transfers)|quarantine|handling-(?:units|groups|transfers)|production(?:-demands|-execution|-workload|-rules|-stats)?|procurement|purchasing|to-order)(?:\/|$)/.test(clean))return 'operations'
 return ''
}
const row=a=>`<li><a class="create-action" href="${a.href}" data-create-action="${a.key}" data-task="${a.key}"><span class="create-action-icon"><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><use href="#i-${a.ico}"></use></svg></span><span class="create-action-copy"><b>${H(a.key,a.title)}</b>${a.sub?`<small>${H(a.key+'.hint',a.sub)}</small>`:''}</span><svg class="create-action-chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m6 4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></a></li>`
export function actionMenuTiles(me,edition,path=''){
 const list=createActionsFor(me,edition),context=contextualGroup(path)
 if(!list.length)return `<p class="create-empty">${H('empty','You do not have permission to create records here.')}</p>`
 return `<div class="create-menu">${GROUPS.map(g=>{
   const actions=list.filter(a=>a.group===g.key);if(!actions.length)return ''
   const title=H('group.'+g.key,g.title),rows=`<ul class="create-action-list">${actions.map(row).join('')}</ul>`
   if(!g.collapsed)return `<section class="create-group" aria-labelledby="create-group-${g.key}"><h4 id="create-group-${g.key}">${title}</h4>${rows}</section>`
   return `<details class="create-group create-more" data-create-group="${g.key}"${context===g.key?' open':''}><summary tabindex="0"><span>${title}</span><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></summary>${rows}</details>`
 }).join('')}</div>`
}
