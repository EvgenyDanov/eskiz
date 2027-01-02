import { t as i18nText, th as i18nHtml } from '../i18n.js'
import {icon,  api, $, $$, el, esc, go, on, trapTab, focusKeeper } from '../core.js'
import { DESTINATIONS, GROUPS, destinationsFor, workspaceLinks } from '../shared/workspace-navigation.js'
import { coreOnlyUI, disabledCorePath } from '../shared/core-mode.js'
import { enumText } from '../shared/display-labels.js'
import { normalizeUnifiedOrderCode } from '../shared/order-code-format.js'
import { openThemePicker } from '../shop-branding.js'

/**
 * ⌘K command palette — "go to anything, do anything".
 *
 * Two things in one box: fuzzy-matched COMMANDS (create, navigate, toggle) that run
 * instantly and locally, plus live entity SEARCH (jobs, customers, estimates, invoices,
 * deals) from the server. Commands are the click-saver; nothing here is the only way to do
 * a thing — every command is also a button somewhere, and the palette shows its shortcut.
 */
let box = null
let items = []
let cursor = -1
let cancelSearch = null
// Where focus goes when the palette closes. `box.remove()` used to drop it on <body>, so opening
// the app's own front door and pressing Escape dumped a keyboard user at the top of the document.
let boxReturnFocus = null

const themeToggle = openThemePicker

/** The static command set. `run` fires the action; `hint` shows the keyboard equivalent. */
const COMMANDS = [
  { icon: 'conversations', title: 'Ask the assistant', labelKey: 'release210.search.command0', kw: 'ask assistant ai help chat message', run: () => window.dispatchEvent(new Event('psc:assistant')), hint: 'a' },
  { icon: 'estimates', title: 'Make an estimate', labelKey: 'release210.search.command1', kw: 'create quote new estimate price', href: '/do/estimate', run: () => go('/do/estimate'), hint: 'n' },
  { icon: 'art', title: 'Make a mockup', labelKey: 'release210.search.command2', kw: 'mockup proof artwork logo shirt photo preview', href: '/do/mockup', run: () => go('/do/mockup') },
  { icon: 'followups', title: 'Automatic follow-ups', labelKey: 'release210.search.command3', kw: 'follow up chase nudge reminder automatic email quote invoice', href: '/auto-follow-ups', run: () => go('/auto-follow-ups') },
  { icon: 'new-order', title: 'New job', labelKey: 'release210.search.command4', kw: 'create job board production', href: '/do/job', run: () => go('/do/job') },
  { icon: 'new-contact', title: 'New customer', labelKey: 'release210.search.command5', kw: 'create contact customer add', href: '/contacts?new=1', run: () => go('/contacts?new=1') },
  { icon: 'pipeline', title: 'New opportunity', labelKey: 'release210.search.command6', kw: 'create deal pipeline lead', href: '/pipeline?new=1', run: () => go('/pipeline?new=1') },
  { icon: 'autopilot', title: 'Run autopilot', labelKey: 'release210.search.command7', kw: 'autopilot email automate front office', href: '/autopilot', run: () => go('/autopilot') },
  { icon: 'automations', title: 'New automation', labelKey: 'release210.search.command8', kw: 'create automation rule workflow', href: '/automations?new=1', run: () => go('/automations?new=1') },
  { icon: 'dtf', title: 'DTF Resize — trim art to print size', labelKey: 'release210.search.command9', kw: 'dtf resize trim transparent png dpi print size film', href: '/dtf', run: () => go('/dtf') },
  { icon: 'capacity', title: 'Screen print capacity', labelKey: 'release210.search.command10', kw: 'capacity promise date schedule deadline can we hit press hours booked', href: '/capacity', run: () => go('/capacity'), hint: 'g y' },
  { icon: 'reorders', title: 'Reorder Radar — who\'s due to reorder', labelKey: 'release210.search.command11', kw: 'reorder radar repeat customers due follow up cadence returning', href: '/reorders', run: () => go('/reorders'), hint: 'g r' },
  { icon: 'moon', title: 'Switch appearance', labelKey: 'release210.search.command12', kw: 'theme dark light airy storm glass mode toggle', run: themeToggle, hint: 't' },
  { icon: 'keyboard', title: 'Keyboard shortcuts', labelKey: 'release210.search.command13', kw: 'help shortcuts keys cheatsheet', run: () => window.dispatchEvent(new Event('psc:help')), hint: '?' },
  // Navigation — same targets as `g <key>`.
  { icon: 'home', title: 'Go to Home', labelKey: 'release210.search.command14', kw: 'dashboard home today', href: '/', run: () => go('/'), hint: 'g d' },
  { icon: 'board', title: 'Go to Job Board', labelKey: 'release210.search.command15', kw: 'board jobs production kanban', href: '/board', run: () => go('/board'), hint: 'g b' },
  { icon: 'estimates', title: 'Go to Estimates', labelKey: 'release210.search.command16', kw: 'estimates quotes', href: '/estimates', run: () => go('/estimates'), hint: 'g e' },
  { icon: 'invoices', title: 'Go to Invoices', labelKey: 'release210.search.command17', kw: 'invoices money billing', href: '/invoices', run: () => go('/invoices'), hint: 'g v' },
  { icon: 'pipeline', title: 'Go to Pipeline', labelKey: 'release210.search.command18', kw: 'pipeline deals sales opportunities', href: '/pipeline', run: () => go('/pipeline'), hint: 'g p' },
  { icon: 'conversations', title: 'Go to Conversations', labelKey: 'release210.search.command19', kw: 'inbox messages conversations chat', href: '/conversations', run: () => go('/conversations'), hint: 'g i' },
  { icon: 'customers', title: 'Go to Customers', labelKey: 'release210.search.command20', kw: 'customers contacts crm', href: '/contacts', run: () => go('/contacts'), hint: 'g c' },
  { icon: 'followups', title: 'Go to Follow-ups', labelKey: 'release210.search.command21', kw: 'followups chase money quotes', href: '/followups', run: () => go('/followups'), hint: 'g f' },
  { icon: 'automations', title: 'Go to Automations', labelKey: 'release210.search.command22', kw: 'automations rules workflows', href: '/automations', run: () => go('/automations'), hint: 'g u' },
  // Every other screen, under the words people type for it. "Calendar" and "reports" found nothing.
  { icon: 'today', title: 'Go to Calendar', labelKey: 'release210.search.command23', kw: 'calendar schedule due dates month week', href: '/calendar', run: () => go('/calendar') },
  { icon: 'board', title: 'Go to Job statuses', labelKey: 'release210.search.command24', kw: 'status statuses custom stage column color', href: '/job-statuses', run: () => go('/job-statuses') },
  { icon: 'cart', title: 'Go to Blanks to order', labelKey: 'release210.search.command25', kw: 'blanks order garments shirts buy purchasing shopping list', href: '/to-order', run: () => go('/to-order') },
  { icon: 'cart', title: 'Go to Purchase orders', labelKey: 'release210.search.command26', kw: 'purchase order po receiving receive supplier purchasing', href: '/purchasing', run: () => go('/purchasing') },
  { icon: 'studio', title: 'Go to Studio', labelKey: 'release210.search.command27', kw: 'studio art background remove gang sheet mockup clean', href: '/studio', run: () => go('/studio') },
  { icon: 'run', title: 'Go to Run Next', labelKey: 'release210.search.command28', kw: 'run next print ready press queue', href: '/run', run: () => go('/run') },
  { icon: 'art', title: 'Go to Art & proofs', labelKey: 'release210.search.command29', kw: 'art proofs approval waiting', href: '/art', run: () => go('/art') },
  { icon: 'factory', title: 'Go to Department queue', labelKey: 'release210.search.command30', kw: 'department queue tasks production', href: '/production', run: () => go('/production') },
  { icon: 'roi', title: 'Go to Reports', labelKey: 'release210.search.command31', kw: 'reports sales tax revenue top customers', href: '/reports', run: () => go('/reports'), manage: true },
  { icon: 'ledger', title: 'Go to Books & A/R', labelKey: 'release210.search.command32', kw: 'books receivable aging quickbooks statement owed', href: '/books', run: () => go('/books') },
  { icon: 'roi', title: 'Go to Profitability', labelKey: 'release210.search.command33', kw: 'profitability profit margin roi', href: '/roi', run: () => go('/roi') },
  { icon: 'pricing', title: 'Go to Pricing', labelKey: 'release210.search.command34', kw: 'pricing price matrix sheet rates', href: '/pricing', run: () => go('/pricing') },
  { icon: 'orders', title: 'Go to Orders', labelKey: 'release210.search.command35', kw: 'orders tracking', href: '/orders', run: () => go('/orders') },
  { icon: 'products', title: 'Go to Merch stores', labelKey: 'release210.search.command36', kw: 'store team merch shop online', href: '/stores', run: () => go('/stores') },
  { icon: 'import', title: 'Bring your data in', labelKey: 'release210.search.command37', kw: 'import printavo csv migrate move', href: '/move-in', run: () => go('/move-in'), manage: true },
  { icon: 'settings', title: 'Setup & connections', labelKey: 'release210.search.command38', kw: 'setup connect email stripe card payments twilio supplier', href: '/setup', run: () => go('/setup'), manage: true },
  { icon: 'settings', title: 'Go to Settings', labelKey: 'release210.search.command39', kw: 'settings config shop preferences', href: '/settings', run: () => go('/settings'), hint: 'g ,' },
]

/** Does the command literally contain what was typed (in its name or its keywords)? */
const commandTitle=c=>i18nText(c.labelKey,c.title)
const saysIt = (q, c) => { const n = q.toLowerCase(); return c.title.toLowerCase().includes(n) || commandTitle(c).toLowerCase().includes(n) || ` ${c.kw} `.includes(` ${n}`) }

/** Subsequence fuzzy score: matches "tgldk" → "Toggle dark", rewards start + consecutive hits. */
function fuzzy(query, text) {
  const q = query.toLowerCase(), t = text.toLowerCase()
  if (!q) return 0
  let qi = 0, score = 0, streak = 0, prevMatch = -2
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      streak = ti === prevMatch + 1 ? streak + 1 : 0
      score += 1 + streak * 2 + (ti === 0 ? 4 : t[ti - 1] === ' ' ? 3 : 0)
      prevMatch = ti; qi++
    }
  }
  return qi === q.length ? score : -1
}

/** The six best commands for what was typed. One that says the word beats any scatter of letters. */
const restricted=me=>['worker','production_worker','custom'].includes(me?.role)||me?.authed===false
function commandsFor(me){
 if(!me)return COMMANDS
 if(restricted(me))return []
 const operator=me.update_access===true&&me.is_owner===true&&me.is_admin===true&&!me.single_tenant
 const allowed=destinationsFor(me,operator),byHref=new Map(allowed.map(n=>[n.href,n]))
 // Preserve verb commands (including keyboard shortcuts); exact destination commands share the
 // same permission and labels as navigation while retaining their previous search aliases.
 const existing=new Map(COMMANDS.filter(c=>c.href&&byHref.has(c.href)&&c.href!=='/do/estimate'&&c.href!=='/do/mockup').map(c=>[c.href,c]))
 const known=new Set(DESTINATIONS.map(n=>n.href))
 const local=COMMANDS.filter(c=>(!c.href||!known.has(c.href))&&(!c.href||!disabledCorePath(c.href.split('?')[0]))&&!(coreOnlyUI()&&c.labelKey==='release210.search.command0'))
 const navigation=allowed.map(n=>{const old=existing.get(n.href)
  const group=GROUPS.find(g=>g.hrefs.includes(n.href))
  return {icon:n.ico,title:n.name,labelKey:n.labelKey,kw:[old?.kw,old&&commandTitle(old),n.href,n.name].filter(Boolean).join(' '),href:n.href,run:()=>go(n.href),hint:old?.hint,manage:n.manage,section:true,sub:group?i18nText(group.labelKey,group.name):''}
 })
 return [...local,...navigation]
}
export const matchCommands = (q, manager = true, me) => commandsFor(me).filter((c) => manager || !c.manage)
  .map((c) => ({ ...c, title:commandTitle(c), strong: saysIt(q, c), s: Math.max(fuzzy(q, c.title), fuzzy(q, commandTitle(c)), fuzzy(q, c.kw) - 1) }))
  .filter((x) => x.s >= 0).sort((a, b) => b.strong - a.strong || b.s - a.s).slice(0, 6)

// A scope is only a view on already authorized search results; it never changes access.
const S=(key,fallback,params)=>i18nText('release210.search.'+key,fallback,params)
const H=(key,fallback,params)=>i18nHtml('release210.search.'+key,fallback,params)
const recordIcons={customer:'customers',job:'orders',estimate:'estimates',invoice:'invoices',deal:'pipeline'}
const typeLabels={
 customer:['customer','Customer'],job:['job','Order'],estimate:['estimate','Estimate'],
 invoice:['invoice','Invoice'],deal:['deal','Deal']
}
const badge=r=>r.isCmd?(r.section?S('section','Section'):S('action','Action')):Object.hasOwn(typeLabels,r.type)?S(...typeLabels[r.type]):S('record','Record')
const keyOf=r=>r?.isCmd?'command:'+r.labelKey:r?'record:'+r.type+':'+r.id:null
// The exact unified order code is also a customer-status bearer. Never put a
// complete code or QR URL into this GET's query string; the dedicated lookup
// applies its own strict parser and POST for bearer-based references.
export const isExactLookupInput=q=>!!normalizeUnifiedOrderCode(q)||/^https?:\/\/|^\/?#\/|^eskiz:/i.test(q)
const resultSubtitle=r=>{
  if(!Array.isArray(r.context))return r.sub||''
  const parts=r.context.filter(v=>typeof v==='string'&&v.trim())
  if(r.state){
    const value=r.type==='job'?enumText('job-stage',r.state):r.type==='deal'?i18nText('sales-extra.pipeline.'+(r.state==='negotiation'?'negotiating':r.state),r.state):r.state==='void'?S('void','Voided'):i18nText('status.'+r.state,r.state)
    if(value)parts.push(value)
  }
  return parts.join(' · ')
}

export function openSearch() {
  if (box||restricted(window.__me)) return
  boxReturnFocus = focusKeeper()
  const scopes=[['all','All'],['commands','Sections and actions'],['records','Orders and records']]
  box = el(`<div class="cmd-bg">
    <div class="cmd" role="dialog" aria-modal="true" aria-label="${H('dialog','Search and run commands')}">
      <div class="cmd-in"><svg class="cmd-ico ico" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-search"></use></svg>
        <input id="cmd-q" placeholder="${H('placeholderNext','Order number, customer, section…')}" autocomplete="off" spellcheck="false" maxlength="120"
          role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-autocomplete="list" aria-label="${H('label','Search or run a command')}">
        <button type="button" class="cmd-clear" hidden aria-label="${H('clear','Clear search')}" title="${H('clear','Clear search')}">${icon('x')}</button>
        <button type="button" class="cmd-close" aria-label="${H('close','Close search')}">${H('close','Close search')}</button>
      </div>
      <div class="cmd-scopes" role="group" aria-label="${H('scope','Search scope')}">${scopes.map(([id,label])=>`<button type="button" data-scope="${id}" aria-pressed="${id==='all'}">${H('scope.'+id,label)}</button>`).join('')}</div>
      <div class="cmd-state" role="status" aria-live="polite"></div>
      <button type="button" class="cmd-retry" hidden>${H('retry','Retry search')}</button>
      <div class="cmd-list" id="cmd-list" role="listbox" aria-label="${H('results','Results')}"></div>
      <footer class="cmd-footer"><span><kbd>↑</kbd><kbd>↓</kbd> ${H('select','Select')} · <kbd>Enter</kbd> ${H('open','Open')}</span><span>${H('foot','Search within your workspace')}</span></footer>
    </div></div>`)
  const root=box, me=window.__me||{}
  document.body.appendChild(root)
  const input=$('#cmd-q',root),list=$('#cmd-list',root),status=$('.cmd-state',root),retry=$('.cmd-retry',root),clear=$('.cmd-clear',root)
  let timer, revision=0, scope='all', state='idle', commands=[],records=[],manualSelection=false
  const alive=()=>box===root&&root.isConnected&&(!window.__me||window.__me===me)
  cancelSearch=()=>{clearTimeout(timer);revision++}
  root.addEventListener('mousedown',e=>{if(e.target===root)closeSearch()})
  root.addEventListener('keydown', e => {
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeSearch();return}
    trapTab(box, e)
  })

  const option=(r,i)=>`<div class="cmd-i ${i === cursor ? 'on' : ''}" role="option" id="cmd-i-${i}" aria-selected="${i === cursor}" data-i="${i}">
    <span class="ci" aria-hidden="true">${icon(r.isCmd?r.icon:recordIcons[r.type]||'search')}</span>
    <div class="ct"><div class="c1">${esc(r.title)}</div>${r.sub?`<div class="c2">${esc(r.sub)}</div>`:''}</div>
    ${r.hint?`<span class="cmd-hintkey">${r.hint.split(' ').map(k=>`<kbd>${esc(k)}</kbd>`).join('')}</span>`:`<span class="cty">${esc(badge(r))}</span>`}</div>`
  const draw=()=>{
    if(!alive())return
    const q=input.value.trim(), oldKey=manualSelection?keyOf(items[cursor]):null
    clear.hidden=!input.value
    retry.hidden=state!=='error'
    const defaultView=!q, groups=[]
    const add=(name,rows)=>{if(rows.length)groups.push({name,rows})}
    if(state==='exactLookup'){add(S('commands','Sections and actions'),commands)}
    else if(defaultView){
      if(scope!=='records')add(S('quick','Quick actions'),commands)
    }else if(scope==='commands'){
      add(S('commands','Sections and actions'),commands)
    }else if(scope==='records'){
      add(S('records','Records'),records)
    }else{
      // Literal section matches remain useful immediately. While records are pending,
      // never make a loose fuzzy match the default action for a typed customer name.
      const strong=commands.filter(c=>c.strong), weak=commands.filter(c=>!c.strong)
      if(state==='loading')add(S('commands','Sections and actions'),strong)
      else if(records.length){
        add(S('commands','Sections and actions'),strong)
        add(S('records','Records'),records)
        add(S('otherCommands','Other actions'),weak)
      }else add(S('commands','Sections and actions'),commands)
    }
    items=groups.flatMap(g=>g.rows)
    const retained=oldKey?items.findIndex(r=>keyOf(r)===oldKey):-1
    const safeDefault=scope!=='all'||defaultView||records.length>0||commands.some(r=>r.strong)
    cursor=retained>=0?retained:items.length&&safeDefault?0:-1
    if(retained<0)manualSelection=false
    let i=0
    list.innerHTML=groups.map(g=>`<div role="group" aria-label="${esc(g.name)}" class="cmd-group"><div class="cmd-group-title" aria-hidden="true">${esc(g.name)}</div>${g.rows.map(r=>option(r,i++)).join('')}</div>`).join('')
    list.setAttribute('aria-busy',String(state==='loading'))
    if(cursor>=0)input.setAttribute('aria-activedescendant','cmd-i-'+cursor)
    else input.removeAttribute('aria-activedescendant')
    if(state==='exactLookup')status.textContent=S('exactLookup','Use the dedicated lookup for a complete order code or QR link. Paste the code there.')
    else if(defaultView)status.textContent=scope==='records'?S('typeRecord','Enter an order number or customer name.'):S('intro','Find an order, customer or workspace section.')
    else if(state==='loading')status.textContent=S('loading','Searching records…')
    else if(state==='error')status.textContent=S('failed','Could not load records. You can retry without losing your search.')
    else if(!items.length)status.textContent=S('none','No matches')
    else if(scope==='all'&&!records.length)status.textContent=cursor<0?S('noRecordsChoose','No matching records. Choose a suggested action or refine the query.'):S('noRecords','No matching records; sections and actions are shown.')
    else if(scope==='commands')status.textContent=S('commandCount','Sections and actions shown: {count}',{count:items.length})
    else status.textContent=S('recordCount','Records shown: {count}. Refine the query for more specific results.',{count:records.length})
  }
  const pick=i=>{
    const r=items[i];if(!r||!alive())return
    closeSearch()
    if(r.isCmd)r.run();else go(r.href)
  }
  on(list,'[data-i]',(_e,t)=>pick(+t.dataset.i))
  const defaultCommands=()=>{
    const available=commandsFor(me).filter(c=>me.can_manage!==false||!c.manage)
    const pinned=workspaceLinks(me,me.update_access===true).map(n=>available.find(c=>c.href===n.href)).filter(Boolean)
    const relevant=[...pinned,...available.filter(c=>!pinned.includes(c))]
    return relevant.slice(0,6).map(c=>({...c,title:commandTitle(c),isCmd:true}))
  }
  const search=()=>{
    clearTimeout(timer)
    const mine=++revision,q=input.value.trim(),requestScope=scope
    manualSelection=false;records=[]
    if(isExactLookupInput(q)){
      commands=commandsFor(me).filter(c=>c.href==='/lookup').map(c=>({...c,title:commandTitle(c),isCmd:true,strong:true}))
      state='exactLookup';draw();return
    }
    commands=q?matchCommands(q,me.can_manage!==false,me).map(c=>({...c,isCmd:true})):defaultCommands()
    state=q&&scope!=='commands'?'loading':'idle'
    draw()
    if(state!=='loading')return
    timer=setTimeout(async()=>{
      if(!alive()||mine!==revision)return
      try{
        const rows=await api.get(`/api/search?q=${encodeURIComponent(q)}`)
        if(!alive()||mine!==revision||input.value.trim()!==q||scope!==requestScope)return
        if(!Array.isArray(rows))throw Error('Invalid search response')
        records=rows.map(r=>({...r,sub:resultSubtitle(r)}))
        state='ready';draw()
      }catch{
        if(!alive()||mine!==revision)return
        state='error';draw()
      }
    },160)
  }
  input.addEventListener('input',search)
  for(const b of $$('[data-scope]',root))b.addEventListener('click',()=>{
    if(scope===b.dataset.scope)return
    scope=b.dataset.scope
    $$('[data-scope]',root).forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.scope===scope)))
    search();input.focus()
  })
  clear.addEventListener('click',()=>{input.value='';search();input.focus()})
  retry.addEventListener('click',()=>{search();input.focus()})
  input.addEventListener('keydown',e=>{
    if(e.isComposing)return
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();if(!items.length)return
      manualSelection=true;cursor=Math.max(0,Math.min(cursor+(e.key==='ArrowDown'?1:-1),items.length-1))
      // No DOM redraw on Arrow: preserves scroll, reader context and the request's selected row.
      $$('.cmd-i',root).forEach((row,i)=>{row.classList.toggle('on',i===cursor);row.setAttribute('aria-selected',String(i===cursor))})
      input.setAttribute('aria-activedescendant','cmd-i-'+cursor)
      $('.cmd-i.on',root)?.scrollIntoView({block:'nearest'})
    }
    if(e.key==='Enter'){e.preventDefault();pick(cursor)}
  })
  $('.cmd-close',root).addEventListener('click',closeSearch)
  search();input.focus()
}

export function closeSearch() {
  const back=boxReturnFocus
  boxReturnFocus=null
  cancelSearch?.();cancelSearch=null
  box?.remove();box=null;items=[];cursor=-1
  back?.()
}

/** ⌘K / Ctrl-K anywhere. (`/` and other keys are handled by the keyboard system.) */
export function wireSearchHotkey() {
  window.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){
      if(!box&&(restricted(window.__me)||$('#modal-root')?.firstElementChild||$('.kbd-help')||$('.asst')))return
      e.preventDefault();box?closeSearch():openSearch()
    }
  })
}
