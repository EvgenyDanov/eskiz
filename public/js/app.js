import { productionExecutionView, assignedExecutionsView } from './views/production-execution.js'
import { productionStatsView } from './views/production-stats.js'
import { initLanguage, getLanguage, requestLanguageChange, t, th, tph } from './i18n.js'
import { cmlDispatchView } from './views/cml-dispatch.js'
import { mountDesktopNavigation } from './shared/desktop-navigation.js'
import { agentKeysView } from './views/agent-keys.js'
import { slackOperatorView } from './views/slack-operator.js'
import { shippingLabelsSetupView } from './views/shipping-labels.js'
import { calendarView } from './views/calendar.js'
import { brandingView } from './views/branding.js'
import { profileView } from './views/profile.js'
import { applyShopBranding,toggleShopTheme } from './shop-branding.js'
import {suppliersView} from './views/suppliers.js'
import {costingView,costingSettingsView,jobCostingView} from './views/costing.js'
import { productionView,productionJobView,workflowsView } from './views/production.js'
import { api, $, $$, esc, route, runRouter, initials, on, toast, announce, acceptRoute, modal, closeModal, store, setShopFormat } from './core.js'
import { dashboardView } from './views/dashboard.js'
import { agentView } from './views/agent.js'
import { productsView } from './views/products.js'
import { pricingView } from './views/pricing.js'
import { matricesView, matrixEditor } from './views/matrices.js'
import { contactsView, contactDetailView } from './views/contacts.js'
import { estimatesView, estimateEditor, estimateDetailView } from './views/estimates.js'
import { invoicesView, invoiceDetailView } from './views/invoices.js'
import { boardView, jobDetailView } from './views/board.js'
import { mockupComposerView } from './views/mockup-composer.js'
import { artView, activityView, outboxView, settingsView } from './views/misc.js'
import { adminView } from './views/admin.js'
import { updatesView, isUpdateOperator, verifyUpdateOperator } from './views/updates.js'
import { openSearch, closeSearch, wireSearchHotkey } from './views/search.js'
import { wireKeys } from './keys.js'
import { openAssistant, closeAssistant } from './views/assistant.js'
import { followupsView } from './views/followups.js'
import { automationsView } from './views/automations.js'
import { conversationsView } from './views/conversations.js'
import { pipelineView } from './views/pipeline.js'
import { autopilotView } from './views/autopilot.js'
import { roiView } from './views/roi.js'
import { profitPlannerView } from './views/profit-planner.js'
import { onboardingView } from './views/onboarding.js'
import { ordersView } from './views/orders.js'
import { orderWorkspaceView } from './views/order-workspace.js'
import { purchasingView } from './views/purchasing.js'
import { transfersView } from './views/handling-custody.js'
import { handlingUnitsView } from './views/handling-units.js'
import { storageLocationsView } from './views/storage-locations.js'
import { warehousePicksView } from './views/warehouse-picks.js'
import { inventoryView } from './views/inventory.js'
import { catalogView,catalogItemView } from './views/catalog.js'
import { productionDemandsView } from './views/production-demands.js'
import { productionRulesView } from './views/production-rules.js'
import { gangSheetView } from './views/gangsheet.js'
import { billingView } from './views/billing.js'
import { projectSupportView } from './views/project-support.js'
import { tvView } from './views/tv.js'
import { capacityView } from './views/capacity.js'
import { reorderView } from './views/reorder.js'
import { paymentsView } from './views/payments.js'
import { setupView } from './views/setup.js'
import { todayView } from './views/today.js'
import { dtfResizeView } from './views/dtfresize.js'
import { scanView } from './views/scan.js'
import { booksView } from './views/books.js'
import { reportsView } from './views/reports.js'
import { developersView } from './views/developers.js'
import { storesView, storeDetailView } from './views/stores.js'
import { doEstimateView } from './views/do-estimate.js'
import { doMockupView } from './views/do-mockup.js'
import { autoFollowupsView } from './views/auto-followups.js'
import { doInvoiceView } from './views/do-invoice.js'
import { doJobView } from './views/do-job.js'
import { studioView } from './views/studio.js'
import { runNextView } from './views/run-next.js'
import { moveInView } from './views/move-in.js'
import { jobStatusesView } from './views/job-statuses.js'
import { toOrderView } from './views/to-order.js'
import { taskTiles } from './shared/tasks.js'

// Навигация ориентирована на задачи. Раньше в шести разделах было 39
// пересекающихся пунктов. Теперь видны только повседневные экраны
// с привычными для производства названиями; остальные в один
// клик доступны через «Все инструменты». Действия вроде
// «Создать макет» вынесены на главную и в кнопку создания
// верхней панели (shared/tasks.js).
const NAV = [
  { href: '/cml-dispatch', ico: 'board', name: "Dispatch center", labelKey: 'nav.dispatch' },
  { href: '/', ico: 'home', name: "Home", labelKey: 'nav.home' },
  { href: '/conversations', ico: 'conversations', name: "Messages", labelKey: 'nav.messages', badge: 'unread' },
  { href: '/contacts', ico: 'customers', name: "Customers", labelKey: 'nav.customers' },
  { href: '/estimates', ico: 'estimates', name: "Estimates", labelKey: 'nav.estimates' },
  { href: '/board', ico: 'board', name: "Jobs", labelKey: 'nav.jobs', badge: 'active_jobs' },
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
  { href: '/orders', ico: 'orders', name: "Orders", labelKey: 'nav.orders' },
  { href: '/stores', ico: 'products', name: "Merch stores", labelKey: 'nav.stores' },
  { href: '/followups', ico: 'followups', name: "Who owes you", labelKey: 'nav.followups', badge: 'followups' },
  { href: '/pipeline', ico: 'pipeline', name: "Deals pipeline", labelKey: 'nav.pipeline' },
  { href: '/reorders', ico: 'reorders', name: "Repeat customers", labelKey: 'nav.reorders' },
  { href: '/autopilot', ico: 'autopilot', name: "Email to estimate", labelKey: 'nav.autopilot' },
  { label: 'Production', labelKey: 'nav.production', section: true },
  { href: '/art', ico: 'art', name: "Art & proofs", labelKey: 'nav.art', badge: 'art_pending' },
  { href: '/production', ico: 'board', name: "Department queue", labelKey: 'nav.department_queue' },
  { href: '/to-order', ico: 'cart', name: "Blanks to order", labelKey: 'nav.to_order' },
  { href: '/purchasing', ico: 'cart', name: "Purchase orders", labelKey: 'nav.purchasing' },
  { href: '/catalog', ico: 'products', name: 'Catalog', labelKey: 'catalog.title' },
  { href: '/storage', ico: 'products', name: 'Storage locations', labelKey:'storage.title' },
  { href: '/inventory', ico: 'products', name: 'Inventory', labelKey: 'inventory.title' },
  { href: '/production-rules', ico: 'settings', name: 'Production rules', labelKey: 'production-rules.title', manage: true },
  { href: '/capacity', ico: 'capacity', name: "Capacity", labelKey: 'nav.capacity' },
  { href: '/scan', ico: 'scan', name: "Floor Mode", labelKey: 'nav.scan' },
  { href: '/dtf', ico: 'dtf', name: "DTF Resize", labelKey: 'nav.dtf' },
  { href: '/gangsheet', ico: 'gangsheet', name: "Gang Sheet Builder", labelKey: 'nav.gangsheet' },
  { href: '/job-statuses', ico: 'board', name: "Job statuses", labelKey: 'nav.job_statuses' },
  { href: '/costing', ico: 'roi', name: "Machine & job costs", labelKey: 'nav.costing', manage: true },
  { label: 'Money', labelKey: 'nav.money', section: true },
  { href: '/reports', ico: 'roi', name: "Reports", labelKey: 'nav.reports', manage: true },
  { href: '/pricing', ico: 'pricing', name: "Pricing", labelKey: 'nav.pricing' },
  { href: '/profit-planner', ico: 'roi', name: "Profit planner", labelKey: 'nav.profit_planner', manage: true },
  { href: '/roi', ico: 'roi', name: "Profitability", labelKey: 'nav.roi' },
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
]

/**
 * Скрываем пункты, недоступные роли (оплата — владельцу, панель управления — администратору платформы), и пустые заголовки разделов. Ограничений по тарифу нет: все мастерские получают один продукт (2026-08-21, lib/billing.mjs).
 */
function visibleNav(list = NAV) {
  const me = window.__me || {}
  const owner = me.single_tenant || me.is_owner
  const items = list.filter((n) =>
    !(n.owner && !owner) &&
    // Третья проверка manage прежде отсутствовала. Сотрудники видели пункт
    // Developers без флага роли, но запрос /api/developers в developers.js
    // требовал requireRole('manager'). Необработанный 403 попадал в
    // обработчик маршрута, превращался в ошибку продукта и
    // бесконечно повторялся кнопкой повторной попытки.
    !(n.manage && me.can_manage === false) &&
    !(n.admin && !me.is_admin) &&
    !(n.operator && !isUpdateOperator(me)))
  return items.filter((n, i) => !n.section || items.slice(i + 1).some((x) => !x.section) && !items[i + 1]?.section)
}

/* Маршруты: порядок важен, побеждает первое совпадение. */
route(/^\/$/, todayView)
route(/^\/cml-dispatch$/, cmlDispatchView)
// Пошаговые сценарии запускаются с плиток главного экрана и кнопки создания верхней панели.
route(/^\/do\/estimate(?:\?.*)?$/, doEstimateView)
route(/^\/do\/mockup$/, doMockupView)
route(/^\/auto-follow-ups$/, autoFollowupsView)
route(/^\/do\/invoice$/, doInvoiceView)
route(/^\/do\/job$/, doJobView)
route(/^\/dashboard$/, dashboardView)
route(/^\/autopilot$/, autopilotView)
route(/^\/receptionist$/, agentView)
route(/^\/orders$/, ordersView)
route(/^\/work-order\/(job|estimate)\/(\d+)$/, orderWorkspaceView)
route(/^\/purchasing(?:\?.*)?$/, purchasingView)
route(/^\/inventory$/, inventoryView)
route(/^\/warehouse-picks$/, warehousePicksView)
route(/^\/warehouse-picks\/([a-f0-9-]{36})$/, warehousePicksView)
route(/^\/storage$/, storageLocationsView)
route(/^\/storage\/([a-f0-9-]{36})$/, storageLocationsView)
route(/^\/catalog$/, catalogView)
route(/^\/catalog\/items\/(\d+)$/, catalogItemView)
route(/^\/production-stats$/, productionStatsView)
route(/^\/production-execution\/mine$/, assignedExecutionsView)
route(/^\/production-execution\/([a-f0-9-]{36})$/, productionExecutionView)
route(/^\/handling-transfers\/mine$/, transfersView)
route(/^\/handling-transfers\/(\d+)$/, transfersView)
route(/^\/handling-units(?:\?[^#]*)?$/, handlingUnitsView)
route(/^\/handling-units\/([0-9a-f-]{36})$/, handlingUnitsView)
route(/^\/production-demands\/(stock|detached)$/, productionDemandsView)
route(/^\/production-demands\/(job)\/(\d+)$/, productionDemandsView)
route(/^\/products$/, productsView)
route(/^\/pricing$/, pricingView)
// Пользовательские матрицы находятся в разделе цен, а не в боковой панели: навигация
// упрощена (2026-08-24), это экран настройки, а не ежедневная работа.
route(/^\/matrices$/, matricesView)
route(/^\/matrices\/(\d+)$/, matrixEditor)
route(/^\/production-rules$/, productionRulesView)
route(/^\/production(?:\?.*)?$/, productionView)
route(/^\/production\/workflows$/, workflowsView)
route(/^\/production\/jobs\/(\d+)(?:\?.*)?$/, productionJobView)
route(/^\/suppliers$/, suppliersView)
route(/^\/branding$/, brandingView)
route(/^\/costing(?:\?.*)?$/, costingView)
route(/^\/costing\/settings$/, costingSettingsView)
route(/^\/costing\/jobs\/(\d+)$/, jobCostingView)
route(/^\/board$/, boardView)
route(/^\/tv$/, tvView)
route(/^\/jobs\/(\d+)\/mockup$/, mockupComposerView)
route(/^\/calendar(?:\?.*)?$/, calendarView)
route(/^\/job-statuses$/, jobStatusesView)
route(/^\/to-order$/, toOrderView)
route(/^\/agent-keys$/, agentKeysView)
route(/^\/slack-assistant$/, slackOperatorView)
route(/^\/shipping-labels$/, shippingLabelsSetupView)
route(/^\/capacity$/, capacityView)
route(/^\/jobs\/(\d+)$/, jobDetailView)
route(/^\/art$/, artView)
route(/^\/gangsheet$/, gangSheetView)
route(/^\/dtf$/, dtfResizeView)
route(/^\/studio(?:\?.*)?$/, studioView)
route(/^\/run$/, runNextView)
route(/^\/move-in$/, moveInView)
route(/^\/estimates$/, estimatesView)
route(/^\/estimates\/new/, () => estimateEditor('new'))
route(/^\/estimates\/(\d+)\/edit$/, estimateEditor)
route(/^\/estimates\/(\d+)$/, estimateDetailView)
route(/^\/stores$/, storesView)
route(/^\/stores\/(\d+)$/, storeDetailView)
route(/^\/invoices$/, invoicesView)
route(/^\/invoices\/(\d+)$/, invoiceDetailView)
route(/^\/roi$/, roiView)
route(/^\/profit-planner$/, profitPlannerView)
route(/^\/scan$/, scanView)
route(/^\/books$/, booksView)
route(/^\/reports(?:\?.*)?$/, reportsView)
route(/^\/developers$/, developersView)
route(/^\/welcome$/, onboardingView)
route(/^\/setup$/, setupView)
route(/^\/payments$/, paymentsView)
route(/^\/billing$/, billingView)
route(/^\/support$/, projectSupportView)
route(/^\/pipeline$/, pipelineView)
route(/^\/conversations\/(\d+)$/, conversationsView)
route(/^\/conversations$/, conversationsView)
route(/^\/followups$/, followupsView)
route(/^\/reorders$/, reorderView)
route(/^\/contacts$/, contactsView)
route(/^\/contacts\/(\d+)$/, contactDetailView)
route(/^\/activity$/, activityView)
route(/^\/outbox$/, outboxView)
route(/^\/automations$/, automationsView)
route(/^\/settings$/, settingsView)
route(/^\/profile$/, profileView)
route(/^\/admin$/, adminView)
route(/^\/admin\/updates$/, updatesView)

let badges = {}

// Главная мобильная навигация — нижняя панель в зоне большого пальца.
// Пять доступных пунктов; «Ещё» открывает боковое меню.
/**
 * Предпочтительный порядок мобильных вкладок для каждой редакции. Фильтрация через
 * visibleNav() оставляет только доступные редакции и тарифу маршруты. Раньше вкладки
 * расширенной доски и входящих показывались в lite, хотя там не было
 * соответствующих экранов, а боковая панель на узком экране скрыта.
 */
const TABBAR_PREF = {
  pro: [
    { href: '/', ico: 'home', name: "Home", labelKey: 'nav.home' },
    { href: '/estimates', ico: 'estimates', name: "Estimates", labelKey: 'nav.estimates' },
    { href: '/board', ico: 'board', name: "Jobs", labelKey: 'nav.jobs', badge: 'active_jobs' },
    { href: '/conversations', ico: 'conversations', name: "Messages", labelKey: 'nav.messages', badge: 'unread' },
  ],
  lite: [
    { href: '/', ico: 'home', name: "Home", labelKey: 'nav.home' },
    { href: '/orders', ico: 'orders', name: "Orders", labelKey: 'nav.orders' },
    { href: '/estimates', ico: 'estimates', name: "Estimates", labelKey: 'nav.estimates' },
    { href: '/invoices', ico: 'invoices', name: "Invoices", labelKey: 'nav.invoices', badge: 'open_invoices' },
  ],
}
function tabbarItems() {
  const allowed = new Set([...visibleNav(NAV), ...visibleNav(TOOLS)].filter((n) => !n.section).map((n) => n.href))
  const pref = TABBAR_PREF[window.__EDITION === 'lite' ? 'lite' : 'pro']
  return [...pref.filter((t) => allowed.has(t.href)).slice(0, 4), { more: true, ico: 'menu', name: 'More', labelKey: 'nav.more' }]
}

/**
 * Одна пиктограмма навигации. ico в NAV/TABBAR_PREF — имя спрайта (например
 * invoices), а не символ текста. Формы находятся во встроенном SVG в начале
 * index.html. stroke="currentColor" наследует цвет ссылки; правила hover,
 * .on, .hot и тем оформления в app.css остаются неизменными.
 */
const icon = (name, cls) => `<svg class="${cls}" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`

function isActive(href, path) {
  return href === '/' || href === '/admin' ? path === href : path.startsWith(href) || (href === '/board' && (path.startsWith('/jobs') || path.startsWith('/work-order/job/'))) || (path.startsWith('/work-order/estimate/') && href === (window.__EDITION === 'lite' ? '/orders' : '/estimates'))
}

/**
 * Дополнительные инструменты свёрнуты до запроса. Раньше
 * владельцу приходилось прочитывать все пункты в поисках
 * расчёта, включая инструменты, которыми он, возможно,
 * никогда не воспользуется. Все пункты по-прежнему
 * доступны в один клик, по ⌘K или адресу, но меню
 * начинается с ежедневных экранов.
 */
// Every destination has one owner group. The route and permission metadata above remain canonical.
const NAV_GROUPS = [
  { id: 'orders', ico: 'orders', labelKey:'nav.group.orders', name:'Orders', hrefs:['/orders','/estimates','/calendar','/pipeline','/stores','/reorders'] },
  { id: 'customers', ico: 'customers', labelKey:'nav.group.customers', name:'Customers', hrefs:['/contacts','/conversations','/followups','/auto-follow-ups','/autopilot','/outbox'] },
  { id: 'production', ico: 'board', labelKey:'nav.group.production', name:'Production', hrefs:['/board','/cml-dispatch','/production','/art','/studio','/run','/to-order','/purchasing','/catalog','/inventory','/storage','/production-rules','/capacity','/scan','/dtf','/gangsheet','/tv','/job-statuses'] },
  { id: 'finance', ico: 'invoices', labelKey:'nav.group.finance', name:'Finance', hrefs:['/invoices','/books','/pricing','/reports','/roi','/profit-planner','/costing'] },
  { id: 'settings', ico: 'settings', labelKey:'nav.group.settings', name:'Settings', hrefs:['/settings','/products','/setup','/move-in','/automations','/receptionist','/activity','/developers','/billing','/admin','/admin/updates','/support'] },
]
let lastNavPath = null, openGroup = null

function drawNav() {
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/'
  const allowed = [...visibleNav(NAV), ...visibleNav(TOOLS), ...visibleNav(FOOT_NAV)].filter(n=>!n.section)
  const byHref = new Map(allowed.map(n=>[n.href,n]))
  const groups = NAV_GROUPS.map(g=>({...g,items:g.hrefs.map(h=>byHref.get(h)).filter(Boolean)})).filter(g=>g.items.length)
  // Route changes reveal its parent, but a manual collapse is not undone by a badge refresh.
  if (lastNavPath !== path) {
    openGroup = groups.find(g=>g.items.some(n=>isActive(n.href,path)))?.id || null
    lastNavPath = path
  }
  const profileLink = $('#profile-link')
  if (profileLink?.hasAttribute('href')) {
    if (path === '/profile') profileLink.setAttribute('aria-current','page')
    else profileLink.removeAttribute('aria-current')
  }
  const nav = $('#nav')
  const focused = nav.contains(document.activeElement) ? document.activeElement.getAttribute('data-nav-group') || document.activeElement.getAttribute('href') : null
  const scroll = nav.scrollTop
  const link = (n) => {
    const on = isActive(n.href, path)
    const c = badges[n.badge]
    return `<a href="#${n.href}" class="${on ? 'on' : ''} ${n.hot ? 'hot' : ''}"${on ? ' aria-current="page"' : ''}>${icon(n.ico, 'ico')}<span class="nav-title">${th(n.labelKey, n.name)}</span>${n.hot ? '<span class="hotdot"></span>' : ''}${c ? `<span class="count">${esc(c)}</span>` : ''}</a>`
  }
  const home=byHref.get('/')
  const assigned=new Set(['/',...NAV_GROUPS.flatMap(g=>g.hrefs)])
  const remainder=allowed.filter(n=>!assigned.has(n.href))
  nav.innerHTML = (home?`<div class="nav-primary-home">${link(home)}</div>`:'') + groups.map(g=>{
    const expanded=openGroup===g.id, active=g.items.some(n=>isActive(n.href,path));const count=g.items.reduce((sum,n)=>sum+(Number(badges[n.badge])||0),0)
    return `<div class="nav-group${active?' current':''}"><button type="button" class="nav-group-trigger" data-nav-group="${g.id}" aria-expanded="${expanded}" aria-controls="nav-group-${g.id}">${icon(g.ico,'ico')}<span class="nav-title">${th(g.labelKey,g.name)}</span>${count&&!expanded?`<span class="count">${esc(count)}</span>`:''}<svg class="nav-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button><div class="nav-group-items" id="nav-group-${g.id}"${expanded?'':' hidden'}>${g.items.map(link).join('')}</div></div>`
  }).join('') + remainder.map(link).join('')
  nav.querySelectorAll('[data-nav-group]').forEach(button=>button.onclick=()=>{openGroup=openGroup===button.dataset.navGroup?null:button.dataset.navGroup;drawNav()})
  nav.scrollTop=scroll
  if(focused) [...nav.querySelectorAll('[data-nav-group],a')].find(el=>(el.getAttribute('data-nav-group')||el.getAttribute('href'))===focused&&!el.closest('[hidden]'))?.focus({preventScroll:true})
  drawTabbar(path)
}

function drawTabbar(path) {
  const el = $('#tabbar'); if (!el) return
  el.innerHTML = tabbarItems().map((t) => {
    if (t.more) return `<a href="#" data-more="1" role="button" aria-haspopup="menu" aria-controls="sidebar" aria-expanded="false" aria-label="${th('nav.more','More')}">${icon(t.ico, 'tico')}${th(t.labelKey,t.name)}</a>`
    const on = isActive(t.href, path)
    const c = badges[t.badge]
    return `<a href="#${t.href}" class="${on ? 'on' : ''}"${on ? ' aria-current="page"' : ''}>${icon(t.ico, 'tico')}${th(t.labelKey,t.name)}${c ? '<span class="tdot"></span>' : ''}</a>`
  }).join('')
  const more = el.querySelector('[data-more]')
  if (more) more.onclick = (e) => { e.preventDefault(); toggleDrawer(more) }
}
// Имя и аватар ведут в личный профиль только при обычном входе сотрудника.
function drawProfileCard(organization, role) {
  const link = $('#profile-link'), member = window.__me?.member
  const allowed = window.__me?.can_edit_profile === true && !!member
  const name = allowed ? (member.name || member.email) : organization
  $('#shop-name').textContent = name || t('shell.your_shop','Your shop')
  const avatar=$('#shop-initials')
  avatar.textContent=initials(name)
  if(allowed&&window.__me?.profile_preferences?.has_avatar){
    const image=document.createElement('img');image.alt='';image.src='/api/auth/profile/avatar?v='+(window.__me.profile_avatar_version||0)
    image.onerror=()=>image.remove()
    avatar.append(image)
  }
  const roleLabel = $('#shop-role')
  if (roleLabel) {
    const labels = { owner: ['shell.role.owner','Owner'], manager: ['shell.role.manager','Manager'], staff: ['shell.role.staff','Team member'] }
    const label = t(...(Object.hasOwn(labels,role) ? labels[role] : labels.staff))
    roleLabel.textContent = allowed && organization ? label + ' · ' + organization : label
    roleLabel.dataset.organization = organization || ''
  }
  if (!link) return
  const mark = link.querySelector('.profile-chevron')
  if (mark) mark.hidden = !allowed
  if (allowed) {
    link.href = '#/profile'
    link.setAttribute('aria-label',t('profile.edit','Open your personal profile'))
    link.title = t('profile.edit','Open your personal profile')
    if (location.hash.split('?')[0] === '#/profile') link.setAttribute('aria-current','page')
    else link.removeAttribute('aria-current')
  } else {
    for (const attr of ['href','aria-label','title','aria-current']) link.removeAttribute(attr)
  }
}
window.addEventListener('psc:profile',()=>drawProfileCard($('#shop-role')?.dataset.organization || window.__me?.shop_name,window.__me?.role))

async function drawChrome() {
  try {
    const [{ settings, role }, b] = await Promise.all([api.get('/api/settings'), api.get('/api/chrome/badges')])
    // До первой отрисовки core.js должен получить валюту и локаль мастерской.
    // Повторяем при обновлении оболочки, чтобы сохранённые настройки
    // вступали в силу на следующем экране без перезагрузки.
    setShopFormat(settings)
    applyShopBranding(settings)
    // В lite бренд задаётся развёртыванием в оболочке, а не настройкой мастерской;
    // brand_name не должен переопределять оформление InkVoice.
    if (window.__EDITION !== 'lite') {
      $('#brand-name').textContent = settings.brand_name
      $('#brand-tag').textContent = settings.brand_tagline
      document.title = settings.brand_name
    }
    drawProfileCard(settings.shop_name, role)
    badges = b
    drawNav()
  } catch (e) { console.error('chrome refresh failed', e) }
}

/*
 * boot() ожидает drawChrome(), затем вызывает navigate(). Раньше refreshChrome() повторно запрашивал /api/settings и счётчики через 250 мс после
 * первого отображения. Первый переход после полной отрисовки пропускает это; следующие обновляют только счётчики. Настройки и бренд
 * перечитываются при реальных изменениях: событии branding и psc:settings от сохранения настроек, оформления и ролей команды.
 */
let chromeFresh = false
let badgeTimer = null
function refreshBadges() {
  if (badgeTimer || chromeTimer) return   // Ожидаемое полное обновление включает и счётчики.
  badgeTimer = setTimeout(async () => {
    badgeTimer = null
    try { badges = await api.get('/api/chrome/badges'); drawNav() } catch (e) { console.error('badge refresh failed', e) }
  }, 250)
}

/**
 * Объединяем всплески событий. Перемещение заказа уведомляет все открытые вкладки мастерской, при
 * активной работе события идут потоком. Раньше каждое запускало отдельный запрос, создавая очередь;
 * теперь одновременно запланировано или выполняется не больше одного обновления.
 */
let chromeTimer = null
function refreshChrome() {
  if (chromeTimer) return
  chromeTimer = setTimeout(() => { chromeTimer = null; drawChrome() }, 250)
}

/**
 * Маршруты, действительно доступные редакции и тарифу. Скрытие пункта меню не
 * закрывает маршрут: все экраны зарегистрированы, поэтому #/board или #/roi
 * в lite через адрес, старую закладку или прежнее перенаправление
 * открывали неподдерживаемый экран pro. Перенаправляем домой.
 * Допустимые в lite префиксы /estimates/:id/edit, /invoices/:id и
 * /contacts/:id проверяются по первому сегменту пути.
 */
function allowedRoute() {
  return true // Все маршруты поставляются каждой мастерской.
}

async function navigate() {
  closeDrawer({ silent: true }) // Выбор пункта в выдвижном меню закрывает его, не перехватывая фокус.
  closeSearch() // Иначе палитра остаётся на новой странице при переходе назад или вперёд.
  // Перед уходом спрашиваем текущий экран, разрешено ли его перерисовать:
  // изменение hash — единственный механизм навигации, через него проходят
  // отмена, меню, сочетание g e и кнопка «Назад». false означает, что
  // адрес восстановлен и экран нельзя перерисовывать.
  if (!acceptRoute(location.hash || '#/')) return
  // Диалог принадлежит открывшему его экрану. При переходе он
  // перекрывает чужую страницу; после закрытия исходный элемент
  // уже удалён, document.contains() в closeModal() не
  // возвращает фокус и тот попадает на body. Обработчик диалога
  // также может перерисовать старый экран, несмотря на новый
  // адрес, заголовок, хлебные крошки и aria-current.
  // Закрываем здесь, а не рядом с closeSearch(): guardLeave
  // внутри acceptRoute() открывает подтверждение ухода
  // без сохранения и восстанавливает адрес, вызывая
  // второй hashchange. Преждевременное закрытие
  // уничтожило бы этот вопрос.
  closeModal()
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/'
  if (!allowedRoute(path)) { location.hash = '#/'; return }
  drawNav()
  await runRouter()
  const section = path === '/settings' ? new URLSearchParams(location.hash.split('?')[1] || '').get('section') : null
  const target = ['shop','costing','delivery','ai','slack','modes'].includes(section) ? document.getElementById(section) : null
  if (target) (target.closest('.card') || target).scrollIntoView({block:'start'})
  else window.scrollTo(0, 0)
  // Повторяем анимацию появления при каждом переходе, принудительно обновляя раскладку.
  const v = $('#view')
  v.classList.remove('view-in'); void v.offsetWidth; v.classList.add('view-in')
  if (chromeFresh) chromeFresh = false
  else refreshBadges()
}

window.addEventListener('hashchange', navigate)

/*
 * Присваивание location.hash того же значения не вызывает hashchange. Ссылки текущего экрана в боковом меню, нижних
 * вкладках и внутри страницы ничего не делают. Это ловушка при ошибке загрузки, устаревшем списке после потери
 * WebSocket или ссылке на главную из 404 на #/. Повторный клик должен означать перерисовку текущего экрана.
 */
const sameHash = (e) => {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const a = e.target?.closest?.('a[href^="#/"]')
  if (!a) return
  if (a.getAttribute('href') !== (location.hash || '#/')) return   // Реальный переход — его обработает hashchange.
  e.preventDefault()
  navigate()
}
document.addEventListener('click', sameHash)
window.addEventListener('psc:settings', refreshChrome)
window.addEventListener('psc:update-access', drawNav)

/*
 * Доступность оболочки: клавиатурное управление верхней панелью, мобильным меню и
 * ссылкой пропуска навигации. Поиск и меню в index.html изначально div; здесь
 * назначаем им роль кнопки, фокусируемость и Enter/Space.
 */

const sidebar = $('#sidebar')
const menuBtn = $('#menu-btn')

/** Превращаем нефокусируемый div в доступную с клавиатуры кнопку, сохраняя обработку клика. */
function asButton(el, label, onActivate) {
  if (!el) return
  el.setAttribute('role', 'button')
  el.setAttribute('tabindex', '0')
  if (label && !el.getAttribute('aria-label')) el.setAttribute('aria-label', label)
  el.addEventListener('click', onActivate)
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); onActivate(e) }
  })
}

// Мобильное боковое меню выдвигается при ширине менее 900 px. Добавляем фон, закрытие
// по Escape и клику снаружи, aria-expanded и удержание клавиатурного фокуса
// внутри. После закрытия фокус возвращается к открывшему элементу.
let drawerReturnFocus = null
let backdrop = document.getElementById('drawer-backdrop')
if (!backdrop) {
  backdrop = document.createElement('div')
  backdrop.id = 'drawer-backdrop'
  backdrop.className = 'drawer-backdrop'
  backdrop.hidden = true
  document.body.appendChild(backdrop)
}
backdrop.addEventListener('click', () => closeDrawer())

const drawerOpen = () => sidebar?.classList.contains('open')

/** Видимые элементы контейнера, доступные через Tab, для удержания и первоначальной установки фокуса. */
function focusablesIn(container) {
  return [...container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.hasAttribute('hidden') && el.offsetParent !== null)
}

function setToggles(expanded) {
  menuBtn?.setAttribute('aria-expanded', String(expanded))
  document.querySelectorAll('[data-more]').forEach((m) => m.setAttribute('aria-expanded', String(expanded)))
}

function openDrawer(opener) {
  if (!sidebar || drawerOpen()) return
  drawerReturnFocus = opener || menuBtn
  sidebar.classList.add('open')
  backdrop.hidden = false
  setToggles(true)
  focusablesIn(sidebar)[0]?.focus()
}

function closeDrawer(opts) {
  backdrop.hidden = true
  if (!sidebar || !drawerOpen()) return
  sidebar.classList.remove('open')
  setToggles(false)
  const back = drawerReturnFocus
  drawerReturnFocus = null
  // При навигации закрываем без возврата фокуса: он принадлежит новой странице, а не кнопке меню.
  if (!opts?.silent && back && document.contains(back) && back.offsetParent !== null) back.focus()
}

function toggleDrawer(opener) { drawerOpen() ? closeDrawer() : openDrawer(opener) }

// Escape закрывает меню; Tab циклически перемещается внутри него.
document.addEventListener('keydown', (e) => {
  if (!drawerOpen()) return
  if (e.key === 'Escape') { e.preventDefault(); closeDrawer(); return }
  if (e.key !== 'Tab') return
  const f = focusablesIn(sidebar)
  if (!f.length) return
  const first = f[0], last = f[f.length - 1]
  if (!sidebar.contains(document.activeElement)) { e.preventDefault(); first.focus() }
  else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
})

menuBtn?.setAttribute('aria-controls', 'sidebar')
menuBtn?.setAttribute('aria-haspopup', 'menu')
setToggles(false)
asButton(menuBtn, 'Menu', () => toggleDrawer(menuBtn))
const desktopNav = mountDesktopNavigation({
  translate: t,
  root: document.documentElement, sidebar, button: $('#desktop-nav-toggle'),
  media: matchMedia('(min-width: 901px)'),
  read: () => store.get('psc-desktop-navigation'),
  write: (value) => store.set('psc-desktop-navigation', value),
  closeMobileDrawer: () => closeDrawer({ silent: true }),
})
asButton($('#search-trigger'), 'Search', openSearch)

// Ссылка пропуска навигации — первый фокусируемый элемент, скрытый визуально до фокуса.
// Переносит фокус в основной контент, не вмешиваясь в hash-маршрутизатор.
const viewEl = $('#view')
if (viewEl && !document.querySelector('.skip-link')) {
  viewEl.setAttribute('tabindex', '-1')
  const skip = document.createElement('a')
  skip.href = '#view'
  skip.className = 'skip-link'
  skip.textContent = 'Skip to content'
  skip.addEventListener('click', (e) => { e.preventDefault(); viewEl.focus(); viewEl.scrollIntoView() })
  document.body.insertBefore(skip, document.body.firstChild)
}

$('#asst-trigger').onclick = () => openAssistant()

/** Кнопка создания верхней панели: те же действия, что на главной, доступны с любого экрана. */
function openTaskMenu() {
  modal({
    title: t('shell.task_menu','What do you want to do?'), wide: true,
    body: taskTiles(window.__me || {}, window.__EDITION === 'lite' ? 'lite' : 'pro'),
    // Плитка — обычная ссылка; изменение hash закрывает диалог через navigate().
  })
}
$('#new-trigger')?.addEventListener('click', openTaskMenu)
window.addEventListener('psc:tasks', openTaskMenu)
window.addEventListener('psc:assistant', (e) => openAssistant(e.detail))
wireSearchHotkey()
wireKeys()

// Переключатель темы сохраняет выбор; плавный переход всего интерфейса обеспечен transition у body.
$('#theme-toggle').onclick = toggleShopTheme

// Постоянный элемент шапки: не пересоздаётся при смене маршрута или обновлении счётчиков.
const lang = $('#app-language')
if (lang) lang.onchange = async () => {
  const next = lang.value
  const hadFocus = document.activeElement === lang
  lang.value = getLanguage()
  lang.disabled = true
  let restoreFocus = hadFocus
  try {
    const result = await requestLanguageChange(next, {confirm: () => window.confirm(t('language.confirm', 'Change the interface language and reload this page? Save any unsaved changes before continuing.')),
      ...(window.__me?.can_edit_profile===true?{persist:async code=>{await api.patch('/api/auth/profile',{language:code});return true}}:{})})
    restoreFocus = hadFocus && result !== 'reloading'
    if (result === 'storage-denied') toast(t('language.storage_denied','The language could not be saved on this device. The page has not been reloaded.'), true)
    if (result === 'unavailable') toast(t('language.unavailable','This language is unavailable. The page has not been reloaded.'), true)
  } finally {
    lang.disabled = false
    if (restoreFocus) lang.focus({preventScroll:true})
  }
}

// Выход завершает серверную сессию и возвращает на страницу входа.
$('#logout-btn').onclick = async () => {
  try { await api.post('/api/auth/logout') } catch { /* В любом случае завершаем локальный сеанс. */ }
  // Не оставляем данные мастерской на устройстве: производственные планшеты используются сообща.
  try { navigator.serviceWorker?.controller?.postMessage('CLEAR_CACHES') } catch { /* Нет Service Worker. */ }
  try { if (window.caches) await caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))) } catch { /* По возможности. */ }
  location.href = '/login'
}

// Баннер пробного периода или обновления версии вверху приложения.
function updateTrialBar(b) {
  const el = $('#trialbar'); if (!el) return
  if (!b || b.subscribed) { el.hidden = true; return }
  if (b.status === 'trial_expired' || b.locked) {
    el.hidden = false; el.className = 'trialbar danger'
    el.innerHTML = `${th('shell.trial_ended','Your free trial has ended —')} <strong>${th('shell.trial_choose','choose a plan to keep working →')}</strong>`
  } else if (b.status === 'trialing') {
    el.hidden = false; el.className = 'trialbar'
    el.innerHTML = `<strong>${tph('shell.trial_remaining',b.trial_days_left,{one:'{count} day left',other:'{count} days left'})}</strong> ${th('shell.trial_upgrade','in your free trial — see plans and upgrade →')}`
  } else { el.hidden = true }
}

/**
 * Обновления в реальном времени через WebSocket комнаты мастерской: перемещения заказов, новые
 * сообщения и заявки бота обновляют счётчики, порядок карточек и уведомления. Это
 * дополнение: без соединения приложение работает после обновления страницы.
 */
let ws = null, wsTries = 0, wsTimer = null
function connectRealtime() {
  // Уже подключены или подключаемся. События восстановления сети и видимости вкладки могут сработать
  // одновременно при пробуждении ноутбука; два сокета на вкладку удвоят сообщения.
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return
  clearTimeout(wsTimer); wsTimer = null
  try {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    // Храним соединение локально и в ws. Раньше обработчики ссылались
    // только на переменную модуля; позднее закрытие уже заменённого
    // сокета обнуляло новый и отключало обновления.
    const sock = new WebSocket(`${proto}://${location.host}/ws`)
    ws = sock
    sock.onopen = () => { wsTries = 0 }
    sock.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data) } catch { return }
      handleRealtime(m)
    }
    sock.onclose = () => {
      if (ws !== sock) return // Более позднее соединение уже заменило это.
      ws = null
      wsTries++
      // Повторяем подключение без ограничения числа попыток. Раньше после 40 попыток
      // (около восьми минут) обновление доски и уведомления навсегда прекращались без
      // предупреждения; у цехового планшета соединение к середине утра отключалось
      // до ручного обновления. Пауза до 30 секунд экономит ресурсы и позволяет
      // быстро восстановиться после возвращения сервера.
      wsTimer = setTimeout(connectRealtime, Math.min(30000, 1000 * wsTries))
    }
    sock.onerror = () => { try { sock.close() } catch { /* Соединение уже закрывается. */ } }
  } catch { wsTimer = setTimeout(connectRealtime, 5000) }
}
// После восстановления сети или возвращения вкладки к видимости стоит сразу
// повторить подключение, не дожидаясь очередного интервала. Это типично
// при потере Wi-Fi в цехе или закрытии ноутбука на обед.
addEventListener('online', () => { wsTries = 0; connectRealtime() })
addEventListener('visibilitychange', () => { if (!document.hidden) { wsTries = 0; connectRealtime() } })

function handleRealtime(m) {
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/'
  if (m.type === 'notify') {
    toast(`${m.data?.title || t('shell.update','Update')}${m.data?.body ? ' — ' + m.data.body : ''}`)
    refreshBadges()
  } else if (m.type === 'branding') {
    refreshChrome()
  } else if (m.type === 'production') {
    // Не перерисовываем элемент, с которым работает пользователь. Раньше любое событие
    // производства сбрасывало ещё не применённый выбор отдела и закрывало
    // редактируемую панель автоматических задач. Занятый элемент задерживает
    // перерисовку, следующее событие или навигация обновит список.
    const held = document.activeElement?.closest?.('#prod-filter, #view details[open]')
    if (path === '/calendar') runRouter()
    else if (/^#\/production(?:\?|$)/.test(location.hash||'') && !held) runRouter()
    else if (path === '/tv') window.__pscTvRefresh?.()
    announce('Production tasks updated. Refresh an open job before continuing.')
  } else if (m.type === 'board') {
    // Если сотрудник или бот переместил заказ, сообщаем об этом: незаметная перерисовка
    // меняет столбцы для пользователя экранного диктора без объяснения.
    if (path.startsWith('/board') || path === '/calendar') { runRouter(); announce('The job board was updated.') }
    // Цеховое табло перерисовывает карточки на месте, подсвечивая перемещённые, без повторного входа в маршрут.
    else if (path === '/tv') window.__pscTvRefresh?.()
    refreshBadges()
  } else if (m.type === 'conversation' || m.type === 'chat') {
    // Экран помощника содержит несохранённую базу знаний, приветствие, образ и FAQ.
    // rtBroadcast('chat') уведомляет всю мастерскую при каждом перехвате чата,
    // из-за чего ответ коллеги раньше стирал редактируемую форму.
    if (path.startsWith('/receptionist')) { if (!window.__pscAgentDirty?.()) runRouter() }
    else if (path.startsWith('/conversations')) runRouter()
    refreshBadges()
  }
}

/**
 * При запуске до показа приложения проверяем вход в мастерскую. В однопользовательской разработке проверка всегда
 * проходит. Новая мастерская с незавершённой первичной настройкой попадает в мастер приветствия.
 */
// Обновляем только известные элементы оболочки, не данные и не произвольное содержимое страниц.
function applyShellLanguage() {
  document.documentElement.lang = getLanguage()
  const label = (id, key, fallback) => {
    const element = document.getElementById(id)
    if (element) element.textContent = t(key,fallback)
  }
  const attrs = (id, values) => {
    const element = document.getElementById(id)
    if (element) for (const [name,key,fallback] of values) element.setAttribute(name,t(key,fallback))
  }
  label('page-title','shell.dashboard','Dashboard')
  label('shop-name','shell.your_shop','Your shop')
  label('shop-role','shell.team_access','Team access')
  const newLabel = $('#new-trigger .lbl'), askLabel = $('#asst-trigger .lbl')
  if (newLabel) newLabel.textContent = t('shell.new','New')
  if (askLabel) askLabel.textContent = t('shell.ask','Ask')
  attrs('new-trigger',[['title','shell.new_title','Make an estimate, a mockup, a follow-up…']])
  attrs('asst-trigger',[['title','shell.ask_title','Ask the assistant (a)']])
  attrs('search-trigger',[['aria-label','shell.search','Search']])
  attrs('theme-toggle',[['aria-label','shell.theme','Toggle theme'],['title','shell.theme_title','Toggle light / dark']])
  attrs('app-language',[['aria-label','language.label','Interface language'],['title','language.label','Interface language']])
  if (lang) { lang.value = getLanguage(); lang.disabled = false }
  attrs('logout-btn',[['title','shell.sign_out','Sign out'],['aria-label','shell.sign_out','Sign out']])
  attrs('menu-btn',[['title','nav.menu','Menu'],['aria-label','nav.menu','Menu']])
  attrs('tabbar',[['aria-label','nav.primary','Primary']])
  const skip = document.querySelector('.skip-link')
  if (skip) skip.textContent = t('nav.skip_content','Skip to content')
  const search = $('#search-trigger')
  if (search) {
    // Сохраняем SVG, горячую клавишу и обработчики исходного элемента.
    const text = [...search.childNodes].find(node => node.nodeType === 3 && node.textContent.trim())
    if (text) text.textContent = ' ' + t('shell.search_placeholder','Search…') + ' '
  }
  desktopNav?.render()
}
const languageReady = initLanguage().then(result => {
  applyShellLanguage()
  if (!result.loaded && result.requested !== 'en') toast(t('language.fallback','The selected language could not be loaded. English is displayed.'), true)
})

async function boot() {
  await languageReady
  try {
    const me = await api.get('/api/auth/me')
    if (!me.authed) { location.href = '/login' + (/^#\/(?:production\/jobs\/\d+|storage\/[a-f0-9-]{36}|warehouse-picks(?:\/[a-f0-9-]{36})?)(?:\?shop=[a-zA-Z0-9_-]+)?$/.test(location.hash)?location.hash:''); return }
    window.__me = me
    if(['ru','en'].includes(me.profile_preferences?.language)&&me.profile_preferences.language!==getLanguage()){
      await initLanguage({language:me.profile_preferences.language})
      applyShellLanguage()
    }
    me.update_access = await verifyUpdateOperator(me)
    if (!me.single_tenant) $('#logout-btn').hidden = false
    updateTrialBar(me.billing)
    // Предлагаем настройку новой мастерской только на корневой странице. Прямые
    // ссылки на предложение, макет или закладку заказа сохраняются.
    const h = (location.hash || '').replace(/^#/, '')
    const atRoot = h === '' || h === '/'
    // /api/auth/me содержит предпочитаемый отдел сотрудника, поэтому при первом запуске не нужно загружать
    // всю производственную очередь. В режиме одной мастерской отдельного сотрудника нет.
    if(atRoot && me.onboarding_done !== false && me.preferred_department)history.replaceState(null,'','#/production?department='+encodeURIComponent(me.preferred_department))
    if (me.authed && me.single_tenant !== true && me.onboarding_done === false && atRoot) {
      location.hash = '#/welcome'
    }
  } catch (e) {
    /*
     * Не любая ошибка /api/auth/me означает отсутствие
     * входа. На 401 api.req() уже перенаправляет.
     * Остальные ошибки — 502 nginx при развёртывании,
     * потеря связи, 500 — раньше также отправляли на
     * /login, ломая действующий сеанс и прямую
     * ссылку на макет, заказ или предложение,
     * после входа открывалась главная.
     * Сохраняем адрес и предлагаем повтор:
     * hash остаётся прежним.
     */
    bootFailed(e)
    return
  }
  // Запрос оболочки содержит валюту мастерской; первый экран должен дождаться
  // ответа. Два небольших параллельных запроса также убирают краткое
  // появление стандартного бренда до отложенной перерисовки.
  await drawChrome()
  chromeFresh = true
  drawNav()
  navigate()
  connectRealtime()
}

/** Не удалось запустить приложение: объясняем причину, сохраняем адрес и предлагаем повторить вход. */
function bootFailed(e) {
  const view = document.getElementById('view')
  const why = String(e?.message || t('shell.boot_no_answer','The server did not answer.'))
  if (!view) { location.reload(); return }
  view.innerHTML = `<div class="card" style="max-width:520px;margin:60px auto;text-align:center">
      <h2 style="margin-top:0">${th('shell.boot_unreachable','Could not reach your shop')}</h2>
      <p class="dim" style="line-height:1.6">${why.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}</p>
      <p class="dim" style="font-size:12px">${th('shell.boot_recovery','This page is usually back within a few seconds of a restart. Your link is still in the address bar.')}</p>
      <div class="row" style="gap:8px;justify-content:center;margin-top:14px">
        <button class="btn" id="boot-retry" type="button">${th('common.retry','Try again')}</button>
        <a class="btn ghost" href="/login">${th('common.sign_in','Sign in')}</a>
      </div>
    </div>`
  view.setAttribute('role', 'alert')
  const btn = document.getElementById('boot-retry')
  if (btn) { btn.onclick = () => { btn.disabled = true; btn.textContent = t('common.retrying','Trying…'); boot() }; btn.focus() }
}
boot()
