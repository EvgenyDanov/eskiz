import { th, tph } from '../i18n.js'

import { workspaceFor, workspaceLinks } from './workspace-navigation.js'

/**
 * The things a shop actually comes here to do, in its own words.
 *
 * The sidebar is a map of the product; this is the list of verbs. Home leads with it and the "New"
 * button in the top bar opens it on every screen, so "I want to make a mockup" is one click from
 * anywhere instead of a hunt through Job Board → job → art card. Each entry lands on a guided
 * screen that asks one question at a time, not on a blank form.
 */
export const TASKS = [
  { key: 'estimate', href: '#/do/estimate', ico: 'estimates', title: 'Make an estimate', sub: 'Pick the customer and the shirts. We do the math.', primary: true },
  { key: 'studio', href: '#/studio', ico: 'studio', title: 'Fix art and make a mockup', sub: 'Drop a logo. Clean it, size it, mock it up, gang it.', primary: true, pro: true },
  { key: 'followups', href: '#/auto-follow-ups', ico: 'followups', title: 'Automatic follow-ups', sub: 'Chase quotes, proofs and invoices for you.', primary: true, manage: true },
  { key: 'mockup', href: '#/do/mockup', ico: 'art', title: 'Mock up on your own photo', sub: 'Put their artwork on a product photo.', pro: true },
  { key: 'invoice', href: '#/do/invoice', ico: 'invoices', title: 'Bill a customer', sub: 'Turn an approved estimate into an invoice.' },
  { key: 'newjob', href: '#/do/job', ico: 'orders', title: 'Start a job', sub: 'No quote needed. Straight onto the board.', pro: true },
  { key: 'customer', href: '#/contacts?new=1', ico: 'customers', title: 'Add a customer', sub: 'Name and email is enough.' },
  { key: 'store', href: '#/stores?new=1', ico: 'products', title: 'Open a team store', sub: 'Share a link. Everyone picks their size.', pro: true },
  { key: 'job', href: '#/board', ico: 'board', title: 'Check on a job', sub: 'See where every order is.', pro: true },
  { key: 'paid', href: '#/followups', ico: 'invoices', title: 'See who owes you', sub: 'Quotes waiting and invoices unpaid.' },
  { key: 'messages', href: '#/conversations', ico: 'conversations', title: 'Reply to customers', sub: 'Texts, emails and web chats in one inbox.', pro: true },
]

/** The tasks this edition and this person can actually finish. */
export function tasksFor(me = {}, edition = 'pro') {
  return TASKS.filter((t) => !(t.pro && edition === 'lite') && !(t.manage && me.can_manage === false))
}

const tile = (t) => `<a class="task-tile${t.primary ? ' primary' : ''}" href="${t.href}" data-task="${t.key}">
  <span class="task-ic"><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><use href="#i-${t.ico}"></use></svg></span>
  <span class="task-t">${th('task.'+t.key+'.title',t.title)}</span>
  <span class="task-s">${th('task.'+t.key+'.sub',t.sub)}</span>
</a>`

/** The big three, then the rest as smaller tiles. */
export function taskTiles(me, edition, { compact = false, primaryKeys } = {}) {
  let list = tasksFor(me, edition)
  if(primaryKeys)list=list.map(x=>({...x,primary:primaryKeys.includes(x.key)})).sort((a,b)=>(primaryKeys.indexOf(a.key)<0?999:primaryKeys.indexOf(a.key))-(primaryKeys.indexOf(b.key)<0?999:primaryKeys.indexOf(b.key)))
  const big = list.filter((t) => t.primary), small = list.filter((t) => !t.primary)
  // Home with work waiting shows the three everyday tiles only; the rest are one click away under
  // the New button, which opens this same list on every screen.
  if (compact) return `<div class="task-grid small">${big.map(tile).join('')}</div>
    ${small.length ? `<p class="dim" style="margin:var(--sp-4) 0 0;font-size:var(--fs-sm)"><button type="button" class="link" data-more-tasks style="background:none;border:0;padding:0;color:var(--accent-text);cursor:pointer;font:inherit">${tph('task.more',small.length,{one:'{count} more thing you can do →',other:'{count} more things you can do →'})}</button></p>` : ''}`
  return `<div class="task-grid big">${big.map(tile).join('')}</div>
    ${small.length ? `<div class="task-grid small">${small.map(tile).join('')}</div>` : ''}`
}

const DAILY_HINTS={
 '/board':['orderBoard','Track orders and open specifications'],
 '/orders':['salesOrders','Track orders and sales stages'],
 '/invoices':['invoices','Review invoices and payment status'],
 '/estimates':['estimates','Calculate a job and send an estimate'],
 '/contacts':['contacts','Find or add a customer'],
 '/conversations':['messages','Read and answer customer messages'],
 '/inventory':['inventory','Check balances and record stock movements'],
 '/warehouse-picks':['picks','Reserve stock or open your picking tasks'],
 '/storage':['storage','Find stock by code or QR label'],
 '/catalog':['catalog','Find an item, variant or barcode'],
 '/handling-transfers/mine':['handoffs','Receive or confirm transfers'],
 '/production-execution/mine':['tasks','Open assigned work and report progress'],
 '/production':['queue','See work by department'],
 '/scan':['scan','Open a work ticket'],
 '/lookup':['lookup','Find an order, container or label by code'],
 '/cml-dispatch':['dispatch','Review deadlines and production risks'],
 '/production-stats':['stats','Review actual production activity'],
 '/reports':['reports','Review business reports']
}
export function dailyTiles(me={},edition='pro'){
 const workspace=workspaceFor(me)
 return `<div class="daily-workspace"><div class="daily-workspace-heading"><strong>${th('nav.workspace.label','Workspace')}: ${th(workspace.labelKey,workspace.label)}</strong><small>${th('nav.workspace.hint','Changes shortcuts only')}</small></div><div class="task-grid small">${workspaceLinks(me,me.update_access===true,edition).map(n=>{
 const [key,desc]=DAILY_HINTS[n.href]||['','']
 return `<a class="task-tile" href="#${n.href}" data-workspace-action="${n.href}"><span class="task-ic"><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><use href="#i-${n.ico}"></use></svg></span><span class="task-t">${th(n.labelKey,n.name)}</span><span class="task-s">${th('nav.workspace.action.'+key,desc)}</span></a>`
 }).join('')}</div></div>`
}
export function actionMenuTiles(me,edition){
 const context=workspaceFor(me).id,primaryKeys=edition==='lite'?['estimate','invoice','customer']:['newjob','estimate','customer']
 const legacy=taskTiles(me,edition,{primaryKeys})
 if(context==='floor'||context==='warehouse')return dailyTiles(me,edition)+`<details class="other-actions"><summary>${th('nav.workspace.createOther','Create and other actions')}</summary>${legacy}</details>`
 return legacy
}
