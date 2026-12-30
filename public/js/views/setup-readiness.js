import {api,esc,shopNumber,routeToken,routeIsCurrent} from '../core.js'
import {t} from '../i18n.js'
const T=(k,f,v)=>t('settings-extra.readiness.'+k,f,v),H=(...a)=>esc(T(...a))
const N=x=>Number.isSafeInteger(x)&&x>=0?shopNumber(x):null
const check=(value)=>typeof value==='string'&&value.trim()!==''?value:null
const unknown=()=>T('unchecked','Not verified')
const unavailable=()=>T('unavailable','Could not check — open the section')
const action=(href,k,f)=>`<a class="btn ghost" href="${href}">${H(k,f)}</a>`
const row=(id,n,title,desc,state,links)=>`<article class="sr-step" data-readiness-step="${id}"><span class="sr-number" aria-hidden="true">${n}</span><div class="sr-copy"><h3>${title}</h3><p>${desc}</p><p class="sr-evidence">${state}</p></div><div class="sr-actions">${links}</div></article>`
export function renderReadiness({settings=null,catalog=null,warehouses=null,positions=null,rules=null,loading=false}={}){
 const s=settings?.settings,active=Array.isArray(settings?.members)?settings.members.filter(m=>m.status==='active').length:null
 const state=(value)=>esc(loading?T('checking','Checking saved records…'):value)
 const cfg=s?[check(s.currency),check(s.locale),check(s.timezone)].filter(Boolean).join(' · '):null
 const org=s?T('orgFact','Organization: {name}; regional values: {settings}. Verify these settings before work.',{name:check(s.shop_name)||T('notSet','not recorded'),settings:cfg||T('notSet','not recorded')}):unavailable()
 const team=settings?(settings.single_tenant===true?T('teamLocal','Local sign-in mode; account management is not verified.'):active===null?unknown():T('teamFact','Active accounts: {n} (including owners). Role assignments: not verified.',{n:N(active)})):unavailable()
 const catalogFact=N(catalog?.total)!==null?T('catalogFact','Active catalog cards: {n}. Variants, prices and counterparties: not verified.',{n:N(catalog.total)}):unavailable()
 // Warehouse list sorts non-archived before archived; one row proves existence, not readiness.
 const warehouseFact=warehouses&&Array.isArray(warehouses.rows)?warehouses.rows.some(w=>w.archived===false||w.archived===0)?T('warehouseExists','An active warehouse exists.'):T('warehouseMissing','No active warehouse found.'):unavailable()
 const stockFact=N(positions?.total)!==null?T('stockFact','Stock accounting positions: {n}. Address assignments and opening count: not verified.',{n:N(positions.total)}):unknown()
 const routeFact=rules?(Number.isSafeInteger(rules.current?.revision)?T('rulesFact','Saved rule revision: {n}. Departments, calendars and route correctness: not verified.',{n:N(rules.current.revision)}):rules.current===null?T('rulesMissing','No saved route rules. Departments and calendars: not verified.'):unavailable()):unavailable()
 return `<section class="sr-page" aria-labelledby="sr-title"><header class="card sr-header"><div><h2 id="sr-title">${H('title','Prepare for production')}</h2><p>${H('intro','Set up the essentials for your own workflow. You can do these in any order and keep working while you review them.')}</p><p class="dim">${H('truth','Saved records do not prove readiness. This checklist performs local read-only checks, never changes settings or runs a test order.')}</p></div><button class="btn ghost" type="button" id="sr-refresh" ${loading?'disabled':''}>${H('refresh','Refresh checks')}</button></header>
 <div class="card sr-list" aria-busy="${loading}">${[
 row('organization','01',H('org','Organization and region'),H('orgHelp','Check your business details, currency, number/date format and time zone. Review tax and costing before offering prices.'),state(org),action('#/settings?section=shop','openOrg','Organization settings')),
 row('team','02',H('team','Team and access'),H('teamHelp','Add colleagues with the roles they actually need. Test access from a regular employee account.'),state(team),action('#/team','openTeam','Team')),
 row('catalog','03',H('catalog','Products and counterparties'),H('catalogHelp','Create catalog groups, exact variants and units or review an import. Add customers and suppliers separately.'),state(catalogFact),action('#/catalog','openCatalog','Catalog')+action('#/contacts','openContacts','Counterparties')+action('#/procurement','openSuppliers','Suppliers & purchasing')),
 row('warehouse','04',H('warehouse','Warehouses and stock'),H('warehouseHelp','Create warehouses and storage addresses. Record actual opening stock or a count; verify balances and reservations before accepting work.'),esc(loading?T('checking','Checking saved records…'):[warehouseFact,stockFact].join(' ')),action('#/inventory','openInventory','Stock accounting')+action('#/storage','openStorage','Storage addresses')),
 row('production','05',H('production','Departments and production route'),H('productionHelp','Configure work centers, department calendars, operation rules and dependencies. Review a route preview before releasing any work.'),state(routeFact),action('#/production-rules','openRules','Production rules')+action('#/production/workflows','openWorkflows','Task templates')),
 row('trial','06',H('trial','Trial order'),H('trialHelp','In an isolated test organization, create a clearly marked synthetic order. Review items, specification, material needs, warehouse handoff and employee tasks. Do not send customer communications or modify actual stock just for a test.'),esc(T('trialFact','Not verified automatically. Work through an end-to-end example before live operation.')),action('#/board','openBoard','Order board'))
 ].join('')}</div></section>`
}
export async function mountReadiness(root,{onForbidden}={}){
 const token=routeToken();let seq=0
 const current=n=>root.isConnected&&routeIsCurrent(token)&&seq===n
 const get=path=>api.get(path).catch(()=>null)
 async function load(){
  const n=++seq
  root.innerHTML=renderReadiness({loading:true})
  const settings=await get('/api/settings')
  if(!current(n))return
  if(settings&&!['owner','manager'].includes(settings.role)){onForbidden?.();return}
  // Only short, local read endpoints; contacts, addresses, balances and calendar validation remain manual.
  const [catalog,warehouses,positions,rules]=settings?await Promise.all([
    get('/api/catalog?status=active&page=1&page_size=1'),get('/api/inventory/warehouses?page=1&page_size=1'),
    get('/api/inventory/positions?page=1&page_size=1'),get('/api/production/route-rules')
  ]):[null,null,null,null]
  if(!current(n))return
  root.innerHTML=renderReadiness({settings,catalog,warehouses,positions,rules})
  root.querySelector('#sr-refresh').onclick=load
 }
 await load()
}
