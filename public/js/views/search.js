import { t as i18nText, th as i18nHtml } from '../i18n.js'
import { api, $, $$, el, esc, go, on, trapTab, focusKeeper } from '../core.js'
import { DESTINATIONS, destinationsFor, workspaceLinks } from '../shared/workspace-navigation.js'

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
let cursor = 0
let seq = 0
// Where focus goes when the palette closes. `box.remove()` used to drop it on <body>, so opening
// the app's own front door and pressing Escape dumped a keyboard user at the top of the document.
let boxReturnFocus = null

const themeToggle = () => $('#theme-toggle')?.click()

/** The static command set. `run` fires the action; `hint` shows the keyboard equivalent. */
const COMMANDS = [
  { icon: '◍', title: 'Ask the assistant', labelKey: 'release210.search.command0', kw: 'ask assistant ai help chat message', run: () => window.dispatchEvent(new Event('psc:assistant')), hint: 'a' },
  { icon: '▤', title: 'Make an estimate', labelKey: 'release210.search.command1', kw: 'create quote new estimate price', href: '/do/estimate', run: () => go('/do/estimate'), hint: 'n' },
  { icon: '◈', title: 'Make a mockup', labelKey: 'release210.search.command2', kw: 'mockup proof artwork logo shirt photo preview', href: '/do/mockup', run: () => go('/do/mockup') },
  { icon: '⟳', title: 'Automatic follow-ups', labelKey: 'release210.search.command3', kw: 'follow up chase nudge reminder automatic email quote invoice', href: '/auto-follow-ups', run: () => go('/auto-follow-ups') },
  { icon: '▦', title: 'New job', labelKey: 'release210.search.command4', kw: 'create job board production', run: () => go('/board?new=1') },
  { icon: '◉', title: 'New customer', labelKey: 'release210.search.command5', kw: 'create contact customer add', run: () => go('/contacts?new=1') },
  { icon: '◱', title: 'New opportunity', labelKey: 'release210.search.command6', kw: 'create deal pipeline lead', run: () => go('/pipeline?new=1') },
  { icon: '◆', title: 'Run autopilot', labelKey: 'release210.search.command7', kw: 'autopilot email automate front office', href: '/autopilot', run: () => go('/autopilot') },
  { icon: '⟳', title: 'New automation', labelKey: 'release210.search.command8', kw: 'create automation rule workflow', run: () => go('/automations?new=1') },
  { icon: '◳', title: 'DTF Resize — trim art to print size', labelKey: 'release210.search.command9', kw: 'dtf resize trim transparent png dpi print size film', href: '/dtf', run: () => go('/dtf') },
  { icon: '◷', title: 'Screen print capacity', labelKey: 'release210.search.command10', kw: 'capacity promise date schedule deadline can we hit press hours booked', href: '/capacity', run: () => go('/capacity'), hint: 'g y' },
  { icon: '⊛', title: 'Reorder Radar — who\'s due to reorder', labelKey: 'release210.search.command11', kw: 'reorder radar repeat customers due follow up cadence returning', href: '/reorders', run: () => go('/reorders'), hint: 'g r' },
  { icon: '◐', title: 'Toggle light / dark', labelKey: 'release210.search.command12', kw: 'theme dark light mode toggle', run: themeToggle, hint: 't' },
  { icon: '⌨', title: 'Keyboard shortcuts', labelKey: 'release210.search.command13', kw: 'help shortcuts keys cheatsheet', run: () => window.dispatchEvent(new Event('psc:help')), hint: '?' },
  // Navigation — same targets as `g <key>`.
  { icon: '◧', title: 'Go to Home', labelKey: 'release210.search.command14', kw: 'dashboard home today', href: '/', run: () => go('/'), hint: 'g d' },
  { icon: '▦', title: 'Go to Job Board', labelKey: 'release210.search.command15', kw: 'board jobs production kanban', href: '/board', run: () => go('/board'), hint: 'g b' },
  { icon: '▤', title: 'Go to Estimates', labelKey: 'release210.search.command16', kw: 'estimates quotes', href: '/estimates', run: () => go('/estimates'), hint: 'g e' },
  { icon: '▣', title: 'Go to Invoices', labelKey: 'release210.search.command17', kw: 'invoices money billing', href: '/invoices', run: () => go('/invoices'), hint: 'g v' },
  { icon: '◱', title: 'Go to Pipeline', labelKey: 'release210.search.command18', kw: 'pipeline deals sales opportunities', href: '/pipeline', run: () => go('/pipeline'), hint: 'g p' },
  { icon: '▭', title: 'Go to Conversations', labelKey: 'release210.search.command19', kw: 'inbox messages conversations chat', href: '/conversations', run: () => go('/conversations'), hint: 'g i' },
  { icon: '◉', title: 'Go to Customers', labelKey: 'release210.search.command20', kw: 'customers contacts crm', href: '/contacts', run: () => go('/contacts'), hint: 'g c' },
  { icon: '◎', title: 'Go to Follow-ups', labelKey: 'release210.search.command21', kw: 'followups chase money quotes', href: '/followups', run: () => go('/followups'), hint: 'g f' },
  { icon: '⟳', title: 'Go to Automations', labelKey: 'release210.search.command22', kw: 'automations rules workflows', href: '/automations', run: () => go('/automations'), hint: 'g u' },
  // Every other screen, under the words people type for it. "Calendar" and "reports" found nothing.
  { icon: '▦', title: 'Go to Calendar', labelKey: 'release210.search.command23', kw: 'calendar schedule due dates month week', href: '/calendar', run: () => go('/calendar') },
  { icon: '▦', title: 'Go to Job statuses', labelKey: 'release210.search.command24', kw: 'status statuses custom stage column color', href: '/job-statuses', run: () => go('/job-statuses') },
  { icon: '▣', title: 'Go to Blanks to order', labelKey: 'release210.search.command25', kw: 'blanks order garments shirts buy purchasing shopping list', href: '/to-order', run: () => go('/to-order') },
  { icon: '▣', title: 'Go to Purchase orders', labelKey: 'release210.search.command26', kw: 'purchase order po receiving receive supplier purchasing', href: '/purchasing', run: () => go('/purchasing') },
  { icon: '◈', title: 'Go to Studio', labelKey: 'release210.search.command27', kw: 'studio art background remove gang sheet mockup clean', href: '/studio', run: () => go('/studio') },
  { icon: '▦', title: 'Go to Run Next', labelKey: 'release210.search.command28', kw: 'run next print ready press queue', href: '/run', run: () => go('/run') },
  { icon: '◈', title: 'Go to Art & proofs', labelKey: 'release210.search.command29', kw: 'art proofs approval waiting', href: '/art', run: () => go('/art') },
  { icon: '▦', title: 'Go to Department queue', labelKey: 'release210.search.command30', kw: 'department queue tasks production', href: '/production', run: () => go('/production') },
  { icon: '▣', title: 'Go to Reports', labelKey: 'release210.search.command31', kw: 'reports sales tax revenue top customers', href: '/reports', run: () => go('/reports'), manage: true },
  { icon: '▣', title: 'Go to Books & A/R', labelKey: 'release210.search.command32', kw: 'books receivable aging quickbooks statement owed', href: '/books', run: () => go('/books') },
  { icon: '▣', title: 'Go to Profitability', labelKey: 'release210.search.command33', kw: 'profitability profit margin roi', href: '/roi', run: () => go('/roi') },
  { icon: '▤', title: 'Go to Pricing', labelKey: 'release210.search.command34', kw: 'pricing price matrix sheet rates', href: '/pricing', run: () => go('/pricing') },
  { icon: '▤', title: 'Go to Orders', labelKey: 'release210.search.command35', kw: 'orders tracking', href: '/orders', run: () => go('/orders') },
  { icon: '▤', title: 'Go to Merch stores', labelKey: 'release210.search.command36', kw: 'store team merch shop online', href: '/stores', run: () => go('/stores') },
  { icon: '⚙', title: 'Bring your data in', labelKey: 'release210.search.command37', kw: 'import printavo csv migrate move', href: '/move-in', run: () => go('/move-in'), manage: true },
  { icon: '⚙', title: 'Setup & connections', labelKey: 'release210.search.command38', kw: 'setup connect email stripe card payments twilio supplier', href: '/setup', run: () => go('/setup'), manage: true },
  { icon: '⚙', title: 'Go to Settings', labelKey: 'release210.search.command39', kw: 'settings config shop preferences', href: '/settings', run: () => go('/settings'), hint: 'g ,' },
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
function commandsFor(me){
 if(!me)return COMMANDS
 const operator=me.update_access===true&&me.is_owner===true&&me.is_admin===true&&!me.single_tenant
 const allowed=destinationsFor(me,operator),byHref=new Map(allowed.map(n=>[n.href,n]))
 // Preserve verb commands (including keyboard shortcuts); exact destination commands share the
 // same permission and labels as navigation while retaining their previous search aliases.
 const existing=new Map(COMMANDS.filter(c=>c.href&&byHref.has(c.href)&&c.href!=='/do/estimate'&&c.href!=='/do/mockup').map(c=>[c.href,c]))
 const known=new Set(DESTINATIONS.map(n=>n.href))
 const local=COMMANDS.filter(c=>!c.href||!known.has(c.href))
 const navigation=allowed.map(n=>{const old=existing.get(n.href)
  return {icon:old?.icon||'▦',title:n.name,labelKey:n.labelKey,kw:[old?.kw,old&&commandTitle(old),n.href,n.name].filter(Boolean).join(' '),href:n.href,run:()=>go(n.href),hint:old?.hint,manage:n.manage}
 })
 return [...local,...navigation]
}
export const matchCommands = (q, manager = true, me) => commandsFor(me).filter((c) => manager || !c.manage)
  .map((c) => ({ ...c, title:commandTitle(c), strong: saysIt(q, c), s: Math.max(fuzzy(q, c.title), fuzzy(q, commandTitle(c)), fuzzy(q, c.kw) - 1) }))
  .filter((x) => x.s >= 0).sort((a, b) => b.strong - a.strong || b.s - a.s).slice(0, 6)

/**
 * The palette is offered as the app's front door — ⌘K from anywhere, the header search button, and
 * `/` — and it was a full-screen overlay with none of the semantics modal() has had since v11.
 * A screen-reader user opening it was told only "edit text, blank": no dialog role, so the page
 * behind was never announced as blocked; the results were plain <div>s, so arrowing through them
 * spoke nothing at all; and Tab walked invisibly out into the sidebar behind a dimmed backdrop
 * where Enter fired whatever it landed on.
 */
export function openSearch() {
  if (box) return
  boxReturnFocus = focusKeeper()
  box = el(`<div class="cmd-bg">
    <div class="cmd" role="dialog" aria-modal="true" aria-label="${i18nHtml("release210.search.dialog","Search and run commands")}">
      <div class="cmd-in"><span class="cmd-ico" aria-hidden="true">⌕</span>
        <input id="cmd-q" placeholder="${i18nHtml("release210.search.placeholder","Search or run a command…")}" autocomplete="off" spellcheck="false"
          role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-autocomplete="list" aria-label="${i18nHtml("release210.search.label","Search or run a command")}">
        <kbd>esc</kbd></div>
      <div class="cmd-list" id="cmd-list" role="listbox" aria-label="${i18nHtml("release210.search.results","Results")}"></div>
    </div></div>`)
  document.body.appendChild(box)
  box.addEventListener('mousedown', (e) => { if (e.target === box) closeSearch() })
  const input = $('#cmd-q', box)
  // The palette is Arrow-driven and its only focusable control is the input, so trapTab's
  // first/last wrap collapses to "stay here" — which is exactly right, and is the same rule
  // rather than a second one.
  box.addEventListener('keydown', (e) => trapTab(box, e))

  const draw = () => {
    if (!items.length) {
      $('#cmd-list', box).innerHTML = `<div class="cmd-empty">${i18nHtml("release210.search.none","No matches")}</div>`
      input.setAttribute('aria-activedescendant', '')
      return
    }
    $('#cmd-list', box).innerHTML = items.map((r, i) => `<div class="cmd-i ${i === cursor ? 'on' : ''}" role="option" id="cmd-i-${i}" aria-selected="${i === cursor}" data-i="${i}">
      <span class="ci" aria-hidden="true">${r.icon}</span>
      <div class="ct"><div class="c1">${esc(r.title)}</div>${r.sub ? `<div class="c2">${esc(r.sub)}</div>` : ''}</div>
      ${r.hint ? `<span class="cmd-hintkey">${r.hint.split(' ').map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span>` : `<span class="cty">${r.type || 'go'}</span>`}</div>`).join('')
    // The highlight is drawn with a class; aria-activedescendant is how a screen reader is told
    // which row that class is on, so Arrow-Down actually reads the next result out.
    input.setAttribute('aria-activedescendant', `cmd-i-${cursor}`)
  }
  // Bound ONCE: #cmd-list outlives every draw(), and binding inside it stacked a listener per
  // keystroke — so one click on "Toggle light / dark" after typing five letters toggled it five times.
  on($('#cmd-list', box), '[data-i]', (_e, t) => pick(+t.dataset.i))

  // Default view: the commands a shop reaches for most.
  const showDefault = () => {
    const me=window.__me||{},available=commandsFor(me).filter(c=>me.can_manage!==false||!c.manage)
    const pinned=workspaceLinks(me,me.update_access===true).map(n=>available.find(c=>c.href===n.href)).filter(Boolean)
    const relevant=[...pinned,...available.filter(c=>!pinned.includes(c))]
    items = relevant.slice(0, 6).map((c) => ({ ...c, title:commandTitle(c), isCmd:true }))
    cursor = 0; draw()
  }

  const pick = (i) => {
    const r = items[i]; if (!r) return
    closeSearch()
    if (r.isCmd) r.run(); else go(r.href)
  }

  let timer
  input.oninput = () => {
    clearTimeout(timer)
    const q = input.value.trim()
    if (!q) return showDefault()
    // Commands match instantly and locally; entities stream in from the server.
    const cmds = matchCommands(q, window.__me?.can_manage !== false, window.__me||{}).map((c) => ({ ...c, isCmd: true }))
    items = cmds; cursor = 0; draw()
    timer = setTimeout(async () => {
      const mine = ++seq
      try {
        const rows = await api.get(`/api/search?q=${encodeURIComponent(q)}`)
        if (mine !== seq || input.value.trim() !== q) return
        // A name somebody typed is nearly always a record. "dana" used to list DTF Resize, Screen
        // print capacity and New opportunity — scattered-letter matches — above the customer Dana.
        // Commands that actually contain what was typed still lead; the loose ones follow the records.
        items = [...cmds.filter((c) => c.strong), ...rows, ...cmds.filter((c) => !c.strong)]; cursor = 0; draw()
      } catch { /* keep the commands even if search fails */ }
    }, 120)
  }

  input.onkeydown = (e) => {
    if (e.key === 'Escape') return closeSearch()
    if (e.key === 'ArrowDown') { e.preventDefault(); cursor = Math.min(cursor + 1, items.length - 1); draw(); scrollTo() }
    if (e.key === 'ArrowUp') { e.preventDefault(); cursor = Math.max(cursor - 1, 0); draw(); scrollTo() }
    if (e.key === 'Enter') { e.preventDefault(); pick(cursor) }
  }
  const scrollTo = () => $('.cmd-i.on', box)?.scrollIntoView({ block: 'nearest' })

  showDefault()
  input.focus()
}

export function closeSearch() {
  const back = boxReturnFocus
  boxReturnFocus = null
  box?.remove(); box = null; items = []; cursor = 0
  back?.()
}

/** ⌘K / Ctrl-K anywhere. (`/` and other keys are handled by the keyboard system.) */
export function wireSearchHotkey() {
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box ? closeSearch() : openSearch() }
  })
}
