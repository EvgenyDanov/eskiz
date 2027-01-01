import {disabledCorePath} from './core-mode.js'
// One directory for navigation and command search. Workspace presets change discovery, not authorization.

const NAV = [
  { href: '/cml-dispatch', ico: 'board', name: "Dispatch center", labelKey: 'nav.dispatch' },
  { href: '/', ico: 'home', name: "Home", labelKey: 'nav.home' },
  { href: '/dashboard', ico:'roi', name:'Overview', labelKey:'nav.sections.overview' },
  { href: '/conversations', ico: 'conversations', name: "Messages", labelKey: 'nav.messages', badge: 'unread' },
  { href: '/contacts', ico: 'customers', name: "Customers", labelKey: 'nav.customers' },
  { href: '/estimates', ico: 'estimates', name: "Estimates", labelKey: 'nav.estimates' },
  { href: '/board', ico: 'board', name: "Order board", labelKey: 'nav.workspace.orderBoard', badge: 'active_jobs' },
  { href: '/calendar', ico: 'today', name: "Calendar", labelKey: 'nav.calendar' },
  { href: '/studio', ico: 'studio', name: "Studio", labelKey: 'nav.studio' },
  { href: '/run', ico: 'run', name: "Run Next", labelKey: 'nav.run' },
  { href: '/invoices', ico: 'invoices', name: "Invoices", labelKey: 'nav.invoices', badge: 'open_invoices' },
  { href: '/payments', ico:'billing', name:'Payment setup', labelKey:'nav.sections.paymentSetup', manage:true },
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
  { href: '/followups', ico: 'followups', name: "Payments and approvals", labelKey: 'nav.followups', badge: 'followups' },
  { href: '/pipeline', ico: 'pipeline', name: "Deals pipeline", labelKey: 'nav.pipeline' },
  { href: '/reorders', ico: 'reorders', name: "Repeat customers", labelKey: 'nav.reorders' },
  { href: '/autopilot', ico: 'autopilot', name: "Email to estimate", labelKey: 'nav.autopilot' },
  { label: 'Production', labelKey: 'nav.production', section: true },
  { href: '/art', ico: 'art', name: "Art & proofs", labelKey: 'nav.art', badge: 'art_pending' },
  { href: '/production', ico: 'factory', name: "Department queue", labelKey: 'nav.department_queue' },
  { href: '/to-order', ico: 'cart', name: "Blanks to order", labelKey: 'nav.to_order' },
  { href: '/procurement', ico:'cart', name:'Demand-based purchasing', labelKey:'procurement.title', manage:true },
  { href: '/purchasing', ico: 'cart', name: "Purchase orders", labelKey: 'nav.purchasing' },
  { href: '/catalog', ico: 'products', name: 'Catalog', labelKey: 'catalog.title' },
  { href: '/storage', ico: 'rack', name: 'Storage locations', labelKey:'storage.title' },
  { href: '/warehouse-picks', ico: 'tasks', name:'Order picking', labelKey:'warehouse-picks.title' },
  { href: '/quarantine', ico:'quarantine', name:'Defects & quarantine', labelKey:'quarantine.title' },
  { href: '/warehouse-transfers', ico:'transfer', name:'Warehouse transfers', labelKey:'warehouse-transfers.title',navLabelKey:'nav.sections.transfers' },
  { href: '/inventory', ico: 'package', name: 'Inventory', labelKey: 'inventory.title',navLabelKey:'nav.sections.stock' },
  { href: '/production-execution/mine', ico:'tasks', name:'My tasks', labelKey:'nav.workspace.myTasks' },
  { href: '/handling-transfers/mine', ico:'handoff', name:'My handoffs', labelKey:'nav.workspace.handoffs' },
  { href: '/handling-units', ico:'bin', name:'Handling units', labelKey:'handling.title', manage:true },
  { href: '/production-demands/stock', ico:'package', name:'Stock replenishment', labelKey:'production-demands.stock', manage:true },
  { href: '/production-workload', ico:'capacity', name:'Department planning', labelKey:'nav.sections.workload', manage:true },
  { href: '/handling-groups', ico:'rack', name:'Handling groups', labelKey:'nav.sections.handlingGroups', manage:true },
  { href: '/production-stats', ico:'roi', name:'Production statistics', labelKey:'nav.workspace.stats', manage:true },
  { href: '/production/workflows', ico:'settings', name:'Workflows', labelKey:'nav.workflowsShort', manage:true },
  { href: '/suppliers', ico:'cart', name:'Suppliers', labelKey:'nav.workspace.suppliers', manage:true },
  { href: '/production-rules', ico: 'settings', name: 'Production rules', labelKey: 'nav.routeRulesShort', manage: true },
  { href: '/capacity', ico: 'capacity', name: "Capacity", labelKey: 'nav.capacity' },
  { href: '/scan', ico: 'scan', name: "Floor Mode", labelKey: 'nav.scan' },
  { href: '/lookup', ico: 'qrcode', name:'Find by code', labelKey:'internal-lookup.title' },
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
  { href: '/move-in', ico: 'import', name: "Bring your data in", labelKey: 'nav.move_in', manage: true },
  { href: '/setup', ico: 'settings', name: "Setup & connections", labelKey: 'nav.setup', manage: true },
  { href: '/settings', ico: 'settings', name: "Settings", labelKey: 'nav.settings' },
  { href: '/team', ico: 'customers', name: "Employees", labelKey: 'profile.team.pageTitle', manage: true },
  { href: '/team/departments', ico: 'company', name: 'Departments', labelKey:'company.departments.title', manage:true },
  { href: '/team/roles', ico: 'admin', name: 'Roles and access', labelKey:'company.access.roles', owner:true, feature:'custom_access_admin' },
  { href: '/team/workspaces', ico: 'company', name: 'Workspaces', labelKey:'company.access.workspaces', owner:true, feature:'custom_access_admin' },
]


export const DESTINATIONS=Object.freeze([...NAV,...TOOLS,...FOOT_NAV].filter(x=>!x.section))
export function destinationsFor(me={},operator=false){
 const owner=me.single_tenant||me.is_owner
 return DESTINATIONS.filter(n=>!disabledCorePath(n.href)&&!(n.feature&&me[n.feature]!==true)&&!(n.owner&&!owner)&&!(n.manage&&me.can_manage===false)&&!(n.admin&&(!me.is_admin||!owner))&&!(n.operator&&!operator))
}
export const WORKSPACES=Object.freeze([
 {id:'orders',label:'Order management',labelKey:'nav.workspace.orders',hrefs:['/board','/invoices','/contacts','/followups']},
 {id:'warehouse',label:'Warehouse',labelKey:'nav.workspace.warehouse',hrefs:['/warehouse-picks','/storage','/inventory','/catalog']},
 {id:'floor',label:'Production floor',labelKey:'nav.workspace.floor',hrefs:['/production-execution/mine','/lookup','/handling-transfers/mine','/production']},
 {id:'lead',label:'Management',labelKey:'nav.workspace.lead',hrefs:['/cml-dispatch','/board','/production-stats','/reports']}
])
// Navigation is an information architecture, not a role or mutable workspace. Each
// destination has exactly one section. First items are the everyday work; later
// items are revealed only in that section's More menu. Direct URLs are unchanged.
export const GROUPS=Object.freeze([
 {id:'company',ico:'company',labelKey:'nav.sections.company',name:'Company',hrefs:['/','/dashboard','/team','/team/departments','/team/roles','/team/workspaces','/activity']},
 {id:'orders',ico:'orders',labelKey:'nav.group.orders',name:'Orders',hrefs:['/board','/orders','/calendar','/estimates','/stores','/reorders','/autopilot','/job-statuses']},
 {id:'customers',ico:'customers',labelKey:'nav.group.customers',name:'Customers',hrefs:['/contacts','/followups','/conversations','/pipeline','/outbox','/auto-follow-ups']},
 {id:'catalog',ico:'products',labelKey:'nav.sections.catalog',name:'Catalog',hrefs:['/catalog','/products','/pricing']},
 {id:'purchasing',ico:'cart',labelKey:'nav.sections.purchasing',name:'Purchasing',hrefs:['/procurement','/purchasing','/to-order','/suppliers']},
 {id:'warehouse',ico:'warehouse',labelKey:'nav.sections.warehouse',name:'Warehouse',hrefs:['/inventory','/storage','/warehouse-picks','/warehouse-transfers','/quarantine','/handling-units','/handling-groups','/production-demands/stock']},
 {id:'production',ico:'factory',labelKey:'nav.group.production',name:'Production',hrefs:['/production-execution/mine','/production','/tv','/handling-transfers/mine','/production-workload','/cml-dispatch','/production-stats','/production-rules','/production/workflows','/art','/studio','/run','/capacity','/scan','/lookup','/dtf','/gangsheet']},
 {id:'finance',ico:'finance',labelKey:'nav.group.finance',name:'Finance',hrefs:['/invoices','/books','/payments','/reports','/costing','/roi','/profit-planner']},
 {id:'settings',ico:'settings',labelKey:'nav.group.settings',name:'Settings',hrefs:['/settings','/setup','/move-in','/automations','/receptionist','/developers','/billing','/admin','/admin/updates','/support']}
])
export function defaultWorkspace(me={}){
 return me.is_owner||me.role==='owner'||me.single_tenant?'lead':me.can_manage||me.role==='manager'?'orders':'floor'
}
// Role-based quick links on Home and the create/actions dialog are separate from
// the navigation header. Retired browser-local workspace preferences are ignored.
export function workspaceFor(me={}){return WORKSPACES.find(x=>x.id===defaultWorkspace(me))||WORKSPACES[0]}
export function workspaceLinks(me,operator,edition='pro'){
 const byHref=new Map(destinationsFor(me,operator).map(n=>[n.href,n]))
 const hrefs=edition==='lite'?['/orders','/estimates','/invoices','/contacts']:workspaceFor(me).hrefs
 return hrefs.map(h=>byHref.get(h)).filter(Boolean)
}
const contextualPath=path=>{
 if(/^\/(jobs|work-order\/job|production-demands\/job)\//.test(path)||path==='/do/job'||path==='/do/mockup')return '/board'
 if(path.startsWith('/work-order/estimate/')||path==='/do/estimate')return '/estimates'
 if(path==='/do/invoice')return '/invoices'
 if(path==='/document-forms'||path==='/modules')return '/settings'
 if(/^\/production-execution\/[a-f0-9-]{36}$/.test(path))return '/production-execution/mine'
 if(/^\/handling-transfers\/\d+$/.test(path))return '/handling-transfers/mine'
 if(path==='/production-demands/detached')return '/production-demands/stock'
 if(/^\/matrices(?:\/|$)/.test(path))return '/pricing'
 if(['/branding','/shipping-labels','/agent-keys','/slack-assistant','/welcome'].includes(path))return '/settings'
 return path
}
// Longest matching destination prevents /production shadowing /production/workflows,
// and /admin shadowing system updates. Contextual detail routes have one parent.
export function destinationForPath(path,items=DESTINATIONS){
 path=contextualPath(String(path||'/').replace(/^#/,'').split('?')[0])
 return items.filter(n=>path===n.href||(n.href!=='/'&&path.startsWith(n.href+'/'))).sort((a,b)=>b.href.length-a.href.length)[0]||null
}
export function navigationModel(me={},operator=false,edition='pro',path='/'){
 const allowed=destinationsFor(me,operator),byHref=new Map(allowed.map(n=>[n.href,n]))
 const groups=GROUPS.map(g=>({...g,items:g.hrefs.map(h=>byHref.get(h)).filter(Boolean)})).filter(g=>g.items.length)
 const used=new Set(groups.flatMap(g=>g.items.map(n=>n.href)))
 // Future additions must be intentionally categorized; fail gracefully while
 // the registry coverage test reports a missing assignment to maintainers.
 const remainder=allowed.filter(n=>!used.has(n.href))
 if(remainder.length)groups.push({id:'other',ico:'menu',labelKey:'nav.workspace.other',name:'Other',items:remainder})
 const active=destinationForPath(path,allowed)
 const section=groups.find(g=>g.items.some(n=>n.href===active?.href))||groups.find(g=>g.id===(String(path).split('?')[0]==='/profile'?'settings':'company'))||groups[0]
 return {groups,section,active}
}
