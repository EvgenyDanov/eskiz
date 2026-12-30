// One directory for navigation and command search. Workspace presets change discovery, not authorization.
import { store } from '../core.js'
const NAV = [
  { href: '/cml-dispatch', ico: 'board', name: "Dispatch center", labelKey: 'nav.dispatch' },
  { href: '/', ico: 'home', name: "Home", labelKey: 'nav.home' },
  { href: '/conversations', ico: 'conversations', name: "Messages", labelKey: 'nav.messages', badge: 'unread' },
  { href: '/contacts', ico: 'customers', name: "Customers", labelKey: 'nav.customers' },
  { href: '/estimates', ico: 'estimates', name: "Estimates", labelKey: 'nav.estimates' },
  { href: '/board', ico: 'board', name: "Order board", labelKey: 'nav.workspace.orderBoard', badge: 'active_jobs' },
  { href: '/calendar', ico: 'today', name: "Calendar", labelKey: 'nav.calendar' },
  { href: '/studio', ico: 'studio', name: "Studio", labelKey: 'nav.studio' },
  { href: '/run', ico: 'run', name: "Run Next", labelKey: 'nav.run' },
  { href: '/invoices', ico: 'invoices', name: "Invoices", labelKey: 'nav.invoices', badge: 'open_invoices' },
  { label: 'Admin', labelKey: 'nav.admin', section: true, admin: true },
  { href: '/admin', ico: 'admin', name: "Control Room", labelKey: 'nav.control_room', admin: true },
  { href: '/admin/updates', ico: 'settings', name: "System updates", labelKey: 'updates.title', admin: true, operator: true },
]

// Остальные инструменты свёрнуты. Все маршруты по-прежнему
// доступны в один клик, через ⌘K или по адресу.
const TOOLS = [
  { label: 'Sales', labelKey: 'nav.sales', section: true },
  { href: '/orders', ico: 'orders', name: "Sales stages", labelKey: 'nav.workspace.salesStages' },
  { href: '/stores', ico: 'products', name: "Merch stores", labelKey: 'nav.stores' },
  { href: '/followups', ico: 'followups', name: "Who owes you", labelKey: 'nav.followups', badge: 'followups' },
  { href: '/pipeline', ico: 'pipeline', name: "Deals pipeline", labelKey: 'nav.pipeline' },
  { href: '/reorders', ico: 'reorders', name: "Repeat customers", labelKey: 'nav.reorders' },
  { href: '/autopilot', ico: 'autopilot', name: "Email to estimate", labelKey: 'nav.autopilot' },
  { label: 'Production', labelKey: 'nav.production', section: true },
  { href: '/art', ico: 'art', name: "Art & proofs", labelKey: 'nav.art', badge: 'art_pending' },
  { href: '/production', ico: 'board', name: "Department queue", labelKey: 'nav.department_queue' },
  { href: '/to-order', ico: 'cart', name: "Blanks to order", labelKey: 'nav.to_order' },
  { href: '/procurement', ico:'cart', name:'Demand-based purchasing', labelKey:'procurement.title', manage:true },
  { href: '/purchasing', ico: 'cart', name: "Purchase orders", labelKey: 'nav.purchasing' },
  { href: '/catalog', ico: 'products', name: 'Catalog', labelKey: 'catalog.title' },
  { href: '/storage', ico: 'products', name: 'Storage locations', labelKey:'storage.title' },
  { href: '/warehouse-picks', ico: 'cart', name:'Order picking', labelKey:'warehouse-picks.title' },
  { href: '/quarantine', ico:'products', name:'Defects & quarantine', labelKey:'quarantine.title' },
  { href: '/warehouse-transfers', ico:'scan', name:'Warehouse transfers', labelKey:'warehouse-transfers.title' },
  { href: '/inventory', ico: 'products', name: 'Inventory', labelKey: 'inventory.title' },
  { href: '/production-execution/mine', ico:'board', name:'My tasks', labelKey:'nav.workspace.myTasks' },
  { href: '/handling-transfers/mine', ico:'scan', name:'My handoffs', labelKey:'nav.workspace.handoffs' },
  { href: '/handling-units', ico:'products', name:'Handling units', labelKey:'handling.title', manage:true },
  { href: '/production-demands/stock', ico:'products', name:'Stock replenishment', labelKey:'production-demands.stock', manage:true },
  { href: '/production-stats', ico:'roi', name:'Production statistics', labelKey:'nav.workspace.stats', manage:true },
  { href: '/production/workflows', ico:'settings', name:'Workflows', labelKey:'production.editWorkflows', manage:true },
  { href: '/suppliers', ico:'cart', name:'Suppliers', labelKey:'nav.workspace.suppliers', manage:true },
  { href: '/production-rules', ico: 'settings', name: 'Production rules', labelKey: 'production-rules.title', manage: true },
  { href: '/capacity', ico: 'capacity', name: "Capacity", labelKey: 'nav.capacity' },
  { href: '/scan', ico: 'scan', name: "Floor Mode", labelKey: 'nav.scan' },
  { href: '/lookup', ico: 'scan', name:'Find by code', labelKey:'internal-lookup.title' },
  { href: '/dtf', ico: 'dtf', name: "DTF Resize", labelKey: 'nav.dtf' },
  { href: '/gangsheet', ico: 'gangsheet', name: "Gang Sheet Builder", labelKey: 'nav.gangsheet' },
  { href: '/job-statuses', ico: 'board', name: "Job statuses", labelKey: 'nav.job_statuses' },
  { href: '/costing', ico: 'roi', name: "Machine & job costs", labelKey: 'nav.costing', manage: true },
  { label: 'Money', labelKey: 'nav.money', section: true },
  { href: '/reports', ico: 'roi', name: "Reports", labelKey: 'nav.reports', manage: true },
  { href: '/pricing', ico: 'pricing', name: "Pricing", labelKey: 'nav.pricing' },
  { href: '/profit-planner', ico: 'roi', name: "Profit planner", labelKey: 'nav.profit_planner', manage: true },
  { href: '/roi', ico: 'roi', name: "Profitability", labelKey: 'nav.roi', manage:true },
  { href: '/books', ico: 'ledger', name: "Books & A/R", labelKey: 'nav.books' },
  { label: 'Automate', labelKey: 'nav.automate', section: true },
  { href: '/auto-follow-ups', ico: 'followups', name: "Auto follow-ups", labelKey: 'nav.auto_followups', manage: true },
  { href: '/automations', ico: 'automations', name: "Custom rules", labelKey: 'nav.automations', badge: 'automations' },
  { href: '/receptionist', ico: 'receptionist', name: "AI Receptionist", labelKey: 'nav.receptionist' },
  { label: 'Shop', labelKey: 'nav.shop', section: true },
  { href: '/tv', ico: 'tv', name: "Shop TV", labelKey: 'nav.tv' },
  { href: '/products', ico: 'products', name: "Products", labelKey: 'nav.products' },
  { href: '/activity', ico: 'activity', name: "Activity", labelKey: 'nav.activity' },
  { href: '/outbox', ico: 'outbox', name: "Sent mail", labelKey: 'nav.outbox' },
  { href: '/developers', ico: 'code', name: "Developers", labelKey: 'nav.developers', manage: true },
  { href: '/billing', ico: 'billing', name: "Hosting", labelKey: 'nav.billing', owner: true },
  { href: '/support', ico: 'customers', name: "Support the project", labelKey: 'nav.support' },
]

// Закреплённый внизу боковой панели раздел настроек работы мастерской.
const FOOT_NAV = [
  { href: '/move-in', ico: 'orders', name: "Bring your data in", labelKey: 'nav.move_in', manage: true },
  { href: '/setup', ico: 'settings', name: "Setup & connections", labelKey: 'nav.setup', manage: true },
  { href: '/settings', ico: 'settings', name: "Settings", labelKey: 'nav.settings' },
  { href: '/team', ico: 'customers', name: "Employees and access", labelKey: 'profile.team.title', manage: true },
]


export const DESTINATIONS=Object.freeze([...NAV,...TOOLS,...FOOT_NAV].filter(x=>!x.section))
export function destinationsFor(me={},operator=false){
 const owner=me.single_tenant||me.is_owner
 return DESTINATIONS.filter(n=>!(n.owner&&!owner)&&!(n.manage&&me.can_manage===false)&&!(n.admin&&(!me.is_admin||!owner))&&!(n.operator&&!operator))
}
export const WORKSPACES=Object.freeze([
 {id:'orders',label:'Order management',labelKey:'nav.workspace.orders',hrefs:['/board','/estimates','/contacts','/conversations']},
 {id:'warehouse',label:'Warehouse',labelKey:'nav.workspace.warehouse',hrefs:['/warehouse-picks','/storage','/inventory','/catalog']},
 {id:'floor',label:'Production floor',labelKey:'nav.workspace.floor',hrefs:['/production-execution/mine','/lookup','/handling-transfers/mine','/production']},
 {id:'lead',label:'Management',labelKey:'nav.workspace.lead',hrefs:['/cml-dispatch','/board','/production-stats','/reports']}
])
export const GROUPS=Object.freeze([
 {id:'orders',ico:'orders',labelKey:'nav.group.orders',name:'Orders',hrefs:['/board','/estimates','/calendar']},
 {id:'customers',ico:'customers',labelKey:'nav.group.customers',name:'Customers',hrefs:['/contacts','/conversations']},
 {id:'production',ico:'board',labelKey:'nav.group.production',name:'Production',hrefs:['/production-execution/mine','/handling-transfers/mine','/production','/cml-dispatch','/art','/production-stats','/tv','/lookup','/scan']},
 {id:'warehouse',ico:'products',labelKey:'nav.group.warehouse',name:'Inventory & purchasing',hrefs:['/warehouse-picks','/inventory','/storage','/catalog','/quarantine','/warehouse-transfers','/handling-units','/production-demands/stock','/procurement','/purchasing']},
 {id:'finance',ico:'invoices',labelKey:'nav.group.finance',name:'Finance',hrefs:['/invoices','/books','/reports']},
 {id:'settings',ico:'settings',labelKey:'nav.group.settings',name:'Settings',hrefs:['/settings','/team','/production-rules','/production/workflows','/setup','/admin','/admin/updates']}
])
export const SECONDARY=Object.freeze([
 {id:'sales',labelKey:'nav.group.orders',name:'Orders',hrefs:['/orders','/pipeline','/stores','/reorders','/followups','/auto-follow-ups','/autopilot','/outbox']},
 {id:'production',labelKey:'nav.group.production',name:'Production',hrefs:['/studio','/run','/capacity','/dtf','/gangsheet','/job-statuses']},
 {id:'warehouse',labelKey:'nav.group.warehouse',name:'Inventory & purchasing',hrefs:['/to-order','/suppliers','/products']},
 {id:'finance',labelKey:'nav.group.finance',name:'Finance',hrefs:['/pricing','/roi','/profit-planner','/costing']},
 {id:'settings',labelKey:'nav.group.settings',name:'Settings',hrefs:['/move-in','/automations','/receptionist','/activity','/developers','/billing','/support']}
])
export function defaultWorkspace(me={}){
 return me.is_owner||me.role==='owner'||me.single_tenant?'lead':me.can_manage||me.role==='manager'?'orders':'floor'
}
const valid=id=>WORKSPACES.some(x=>x.id===id)
// Save only browser-local preference, scoped to organization and member. Identity hash is not an authorization mechanism.
const keyFor=me=>{
 const id=String(me.slug??'single')+'|'+String(me.member?.email??me.role??'owner')
 let h=2166136261;for(const c of id){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}
 return 'eskiz-workspace-'+(h>>>0).toString(36)
}
const inMemory=new Map()
export function workspaceFor(me={}){
 const key=keyFor(me);let id=inMemory.get(key)
 id=id||store.get(key)
 return WORKSPACES.find(x=>x.id===(valid(id)?id:defaultWorkspace(me)))||WORKSPACES[0]
}
export function setWorkspace(me,id){
 if(!valid(id))return
 const key=keyFor(me)
 inMemory.set(key,id)
 store.set(key,id)
 if(typeof window!=='undefined')window.dispatchEvent?.(new Event('psc:workspace'))
}
export function workspaceLinks(me,operator,edition='pro'){
 const byHref=new Map(destinationsFor(me,operator).map(n=>[n.href,n]))
 const hrefs=edition==='lite'?['/orders','/estimates','/invoices','/contacts']:workspaceFor(me).hrefs
 return hrefs.map(h=>byHref.get(h)).filter(Boolean)
}
export function navigationModel(me={},operator=false,edition='pro'){
 const allowed=destinationsFor(me,operator),byHref=new Map(allowed.map(n=>[n.href,n]))
 const pinned=workspaceLinks(me,operator,edition),used=new Set(['/',...pinned.map(x=>x.href)])
 const resolveGroups=groups=>groups.map(g=>({...g,items:g.hrefs.map(h=>byHref.get(h)).filter(n=>n&&!used.has(n.href)).map(n=>{used.add(n.href);return n})})).filter(g=>g.items.length)
 const groups=resolveGroups(GROUPS),secondary=resolveGroups(SECONDARY)
 const remainder=allowed.filter(n=>!used.has(n.href))
 if(remainder.length)secondary.push({id:'remainder',labelKey:'nav.workspace.other',name:'Other',items:remainder})
 return {home:byHref.get('/'),pinned,groups,secondary}
}
