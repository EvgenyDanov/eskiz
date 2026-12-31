import { t as px, th as pxh } from '../i18n.js'
import { api, esc, money0, setPage, shopLocale, shopNumber, fmtTime, shopTimezone, acceptRoute } from '../core.js'
import { departmentLabel } from './production.js'
import {syncThemeColor} from '../shop-branding.js'
import { minorText } from '../shared/inventory-quantity.js'

/**
 * Shop TV — a full-screen wallboard for the screen over the presses (or the booth monitor).
 *
 * It paints over the whole app as a fixed layer rather than inside #view, so the sidebar, topbar
 * and trial bar never show on the wall, and it tears itself down on the next navigation. Data is
 * GET /api/tv, refreshed every 20s and immediately on the realtime 'board'/'production' events
 * (app.js calls window.__pscTvRefresh). Each refresh diffs against the last snapshot so a job that
 * moved columns glows for a few seconds: on a wall, motion is what tells you something happened.
 */

const stageLabels={new:['board.newStage','New'],art_approval:['board.approvalStage','Art Approval'],prepress:['board.prepressStage','Prepress'],production:['board.productionStage','Production'],qc:['board.qcStage','QC'],shipping:['board.shippingStage','Shipping'],complete:['board.completeStage','Complete']}
const stageLabel=(key,fallback)=>Object.hasOwn(stageLabels,key)?px(...stageLabels[key]):fallback
const decorationLabels={'Screen Print':'board.press','DTF Transfer':'board.dtf','DTF':'board.dtf','Embroidery':'board.embroidery','UV DTF':'board.uvdtf','Vinyl':'board.vinyl','Patch':'board.patch','Laser':'board.laser','Promo':'board.promo','Sublimation':'prod-extra.cml-dispatch.sublimation'}
const decorationLabel=value=>Object.hasOwn(decorationLabels,value)?px(decorationLabels[value],value):value
const POLL_MS = 20000
const CYCLE_MS = 10000
let state = null // One wallboard instance, including its scope and independent request sequence.
const T=(k,f,p)=>px('prod-extra.tv.'+k,f,p), H=(k,f,p)=>pxh('prod-extra.tv.'+k,f,p)
const sourceLabel=d=>d.source==='route'?T('route-source','Route operations'):T('legacy-source','Order tasks')
const scopeName=d=>typeof d.display_name==='string'?d.display_name+' ('+d.label+')':departmentLabel(d.label)
const scopeOption=d=>T('scope-option','{name} · {source}',{name:scopeName(d),source:sourceLabel(d)})
const scopedStageLabels={ready:['ready','Ready to start'],waiting:['waiting','Waiting'],running:['running','In progress']}
const scopeFromHash=()=>{const p=new URLSearchParams(location.hash.split('?')[1]||''), values=p.getAll('department');return values.length>1||values.length===1&&!values[0]?'!invalid-scope':values[0]||''}
const snapshotURL=s=>'/api/tv'+(s.department?'?department='+encodeURIComponent(s.department):s.hideMoney?'?money=0':'')
const validDepartment=d=>d&&typeof d.id==='string'&&d.id.length>0&&typeof d.label==='string'&&['legacy','route'].includes(d.source)

const dueText = (j, today) => {
  if (!j.due_date) return { cls: '', txt: px("prod-extra.tv.no-date","No date") }
  if (j.late > 0) return { cls: 'late', txt: px("prod-extra.tv.days-late","{count}d late",{count:j.late}) }
  if (j.due_date === today) return { cls: 'today', txt: px("prod-extra.tv.due-today","Due today") }
  if (j.late === -1) return { cls: 'soon', txt: px("prod-extra.tv.tomorrow","Tomorrow") }
  const d = new Date(`${j.due_date}T12:00:00Z`)
  return { cls: j.late >= -3 ? 'soon' : '', txt: d.toLocaleDateString(shopLocale(), { weekday: 'short', month: 'short', day: 'numeric', timeZone:'UTC' }) }
}

const card = (j, today, moved, scoped=false) => {
  const due = dueText(j, today)
  const q=j.task_units, quantity=scoped&&q&&Number.isSafeInteger(q.quantity_minor)&&Number.isSafeInteger(q.completed_minor)&&Number.isInteger(q.precision)&&q.precision>=0&&q.precision<=3 ? T('task-quantity','{done} / {total} {unit}',{done:minorText(q.completed_minor,q.precision,shopLocale().startsWith('ru')?',':'.'),total:minorText(q.quantity_minor,q.precision,shopLocale().startsWith('ru')?',':'.'),unit:px('inventory.'+q.unit,q.unit)}) : ''
  return `<div class="tv-card${j.rush ? ' rush' : ''}${j.late > 0 ? ' is-late' : ''}${moved ? ' moved' : ''}" data-id="${esc(j.id)}">
    <div class="tv-card-top"><span class="tv-num">${esc(j.job_number || '')}</span>${j.rush ? ("<span class=\"tv-rush\">" + pxh("prod-extra.tv.rush","RUSH") + "</span>") : ''}<span class="tv-due ${due.cls}">${esc(due.txt)}</span></div>
    <div class="tv-title">${esc(j.title || px("prod-extra.tv.untitled-job","Untitled job"))}</div>
    <div class="tv-meta"><span>${esc(scoped?'':j.customer || '')}</span>${scoped&&quantity?'<span class="tv-pcs">'+esc(quantity)+'</span>':!scoped&&j.pieces ? `<span class="tv-pcs">${pxh("prod-extra.tv.pieces","{count} pcs",{count:shopNumber(j.pieces)})}</span>` : ''}</div>
    ${scoped&&j.held===true?'<div class="tv-tags"><span class="tv-held">'+H('held','On hold')+'</span></div>':''}
    ${!scoped&&(j.decoration || j.assigned_to) ? `<div class="tv-tags">${j.decoration ? `<span>${esc(decorationLabel(j.decoration))}</span>` : ''}${j.assigned_to ? `<span class="who">${esc(j.assigned_to)}</span>` : ''}</div>` : ''}
  </div>`
}

/** Inline SVG sparkline — fourteen days of payments, last point emphasised. */
const spark = (pts) => {
  const w = 220, h = 54, max = Math.max(1, ...pts.map((p) => p.amount))
  const xy = pts.map((p, i) => [Math.round(i * (w / (pts.length - 1)) * 10) / 10, Math.round((h - 6 - (p.amount / max) * (h - 12)) * 10) / 10])
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ')
  const [lx, ly] = xy[xy.length - 1]
  return `<svg class="tv-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${line} L${w} ${h} L0 ${h} Z" class="area"/><path d="${line}" class="ln"/><circle cx="${lx}" cy="${ly}" r="3.5" class="pt"/></svg>`
}

const stat = (label, value, cls = '', sub = '') =>
  `<div class="tv-stat ${cls}"><div class="tv-stat-v">${value}</div><div class="tv-stat-l">${label}</div>${sub ? `<div class="tv-stat-s">${sub}</div>` : ''}</div>`

function paint(current,d) {
  const root = current.root
  if (!root) return
  const prev = current.prev
  const next = new Map()
  for (const c of d.columns) for (const j of c.jobs) next.set(j.id, j.stage)
  // A job "moved" when it was on the wall before in a different column. The first paint has no
  // history, so nothing glows on load.
  const moved = (j) => prev.size > 0 && prev.has(j.id) && prev.get(j.id) !== j.stage
  current.prev = next

  const s = d.stats, n = (v) => shopNumber(Number(v || 0))
  const scoped=!!current.department
  const money = scoped ? null : d.money
  root.querySelector('.tv-stats').innerHTML = scoped ? [
    stat(H('active-tasks','Open tasks'),n(s.active_tasks)),
    stat(H('ready','Ready to start'),n(s.ready),'good'),
    stat(H('running','In progress'),n(s.running),'violet'),
    stat(H('waiting','Waiting'),n(s.waiting),s.waiting?'warn':''),
    ...(s.completed_week==null?[]:[stat(H('completed-tasks-week','Tasks completed in 7 days'),n(s.completed_week))]),
    ...(s.due_today==null?[]:[stat(H('tasks-due-today','Tasks due today'),n(s.due_today),s.due_today?'warn':'')]),
    ...(s.overdue==null?[]:[stat(H('tasks-overdue','Overdue tasks'),n(s.overdue),s.overdue?'bad':'good')]),
  ].join('') : [
    stat(pxh("prod-extra.tv.pieces-on-the-floor","Pieces on the floor"), n(s.pieces_on_floor), '', pxh("prod-extra.tv.jobs","{count} jobs",{count:n(s.active_jobs)})),
    stat(pxh("prod-extra.tv.due-today","Due today"), n(s.due_today), s.due_today ? 'warn' : ''),
    stat(pxh("prod-extra.tv.late","Late"), n(s.overdue), s.overdue ? 'bad' : 'good', s.overdue ? pxh("prod-extra.tv.past-date","past promise date") : pxh("prod-extra.tv.no-late","nothing late")),
    stat(pxh("prod-extra.tv.proofs-out","Proofs out"), n(s.proofs_out), s.proofs_out ? 'violet' : ''),
    stat(pxh("prod-extra.tv.on-track","On track · 7 days"), s.on_track_pct == null ? '—' : `${s.on_track_pct}%`, s.on_track_pct == null ? '' : s.on_track_pct >= 90 ? 'good' : s.on_track_pct >= 70 ? 'warn' : 'bad'),
    stat(pxh("prod-extra.tv.shipped-this-week","Shipped this week"), n(s.shipped_week), '', s.pieces_completed_week ? pxh("prod-extra.tv.pieces-done","{count} pcs done",{count:n(s.pieces_completed_week)}) : ''),
    money ? `<div class="tv-stat money"><div class="tv-stat-v">${money0(money.revenue_mtd)}</div><div class="tv-stat-l">${pxh("prod-extra.tv.collected-this-month","Collected this month")}</div><div class="tv-stat-s">${pxh("prod-extra.tv.money-today","{money} today",{money:money0(money.revenue_today)})}</div>${spark(money.daily)}</div>` : '',
  ].join('')

  // Updating the snapshot must not jump an operator back to the first card.
  const priorLanes=new Map([...root.querySelectorAll('.tv-lane')].map(l=>[l.dataset.stage,{top:l.querySelector('.tv-lane-b').scrollTop,focused:l.querySelector('.tv-lane-b')===document.activeElement}]))
  root.querySelector('.tv-lanes').innerHTML = d.columns.map((c) => `<section class="tv-lane" data-stage="${esc(c.key)}">
      <header><span class="tv-lane-nm">${esc(scoped&&Object.hasOwn(scopedStageLabels,c.key)?T(...scopedStageLabels[c.key]):stageLabel(c.key,c.label))}</span><span class="tv-lane-ct">${c.count}</span>${!scoped&&c.pieces ? `<span class="tv-lane-pcs">${pxh("prod-extra.tv.pieces","{count} pcs",{count:n(c.pieces)})}</span>` : ''}${c.late ? `<span class="tv-lane-late">${pxh("prod-extra.tv.lane-late","{count} late",{count:c.late})}</span>` : ''}</header>
      <div class="tv-lane-b" tabindex="0" role="region" aria-label="${esc(scoped&&Object.hasOwn(scopedStageLabels,c.key)?T(...scopedStageLabels[c.key]):stageLabel(c.key,c.label))}">${c.jobs.length ? c.jobs.map((j) => card(j, d.today, moved(j), scoped)).join('') : ("<div class=\"tv-empty\">" + pxh("prod-extra.tv.clear","Clear") + "</div>")}
      ${c.more ? `<div class="tv-more">${pxh("prod-extra.tv.more","+{count} more",{count:c.more})}</div>` : ''}</div>
    </section>`).join('')
  for(const lane of root.querySelectorAll('.tv-lane')){
    const prior=priorLanes.get(lane.dataset.stage), body=lane.querySelector('.tv-lane-b')
    if(prior){body.scrollTop=prior.top;if(prior.focused)body.focus({preventScroll:true})}
  }

  const items = scoped ? '<span class="tv-tick">'+H('scope-task-only','Showing only tasks available in this department')+'</span>' : d.recent.length ? d.recent.map((a) => `<span class="tv-tick tv-t-${esc(a.type)}">${esc(a.description)}</span>`).join('') : ("<span class=\"tv-tick\">" + pxh("prod-extra.tv.waiting-for-the-first-move-of-the-day","Waiting for the first move of the day") + "</span>")
  // Doubled so the marquee loops seamlessly; the duration scales with length so it reads at the same pace.
  const tick = root.querySelector('.tv-ticker-track')
  tick.innerHTML = items + items
  tick.style.animationDuration = `${Math.max(30, d.recent?.length * 7 || 0)}s`
  root.classList.toggle('department',scoped)
  root.querySelector('.tv-scope-note').textContent = scoped&&d.visibility==='assigned_execution_tasks' ? T('assigned-only','Only route tasks assigned to you') : scoped ? sourceLabel(d.department) : ''
  current.hasSnapshot = true
  setStatus(current,'')
  root.querySelector('.tv-updated').textContent = px("prod-extra.tv.updated","Updated {time}",{time:fmtTime()})
  root.classList.remove('loading')
}

function setStatus(current,text) {
  current.root.querySelector('.tv-status').textContent=text
  current.root.querySelector('.tv-status').hidden=!text
}
function clearSnapshot(current) {
  current.prev=new Map()
  current.hasSnapshot=false
  for(const name of ['.tv-stats','.tv-lanes','.tv-ticker-track','.tv-updated','.tv-scope-note'])current.root.querySelector(name).textContent=''
}
function paintScope(current,department=null){
  const choice=department||current.departments.find(d=>d.id===current.department)
  current.root.querySelector('.tv-scope-title').textContent=current.department
    ? choice?T('scope-title','Department: {name}',{name:scopeName(choice)}):T('scope-requested','Selected department')
    :T('all-production','All production')
  current.root.classList.toggle('department',!!current.department)
}
function renderOptions(current) {
  const select=current.root.querySelector('[data-department]')
  const options=[['',T('all-production','All production')],...current.departments.map(d=>[d.id,scopeOption(d)])]
  if(current.department&&!options.some(([id])=>id===current.department))options.push([current.department,T('scope-unavailable','Selected department unavailable')])
  const fingerprint=JSON.stringify(options)
  if(current.optionsFingerprint!==fingerprint) {
    select.replaceChildren(...options.map(([id,label])=>new Option(label,id)))
    current.optionsFingerprint=fingerprint
  }
  select.value=current.department
  select.disabled=false
  paintScope(current)
}
async function refreshDepartments(current) {
  if(state!==current||current.optionsPending)return
  current.optionsPending=true
  try {
    const d=await api.get('/api/tv/departments')
    if(state!==current)return
    if(!Array.isArray(d?.departments)||!d.departments.every(validDepartment)||new Set(d.departments.map(dept=>dept.id)).size!==d.departments.length)throw Error('Invalid department list')
    current.departments=d.departments
    current.root.querySelector('[data-department]').removeAttribute('aria-invalid')
    current.root.querySelector('[data-department]').removeAttribute('title')
    renderOptions(current)
  } catch {
    if(state!==current)return
    current.root.querySelector('[data-department]').setAttribute('aria-invalid','true')
    current.root.querySelector('[data-department]').setAttribute('title',T('department-list-error','Department list could not be updated'))
    // General mode remains usable if the list alone is temporarily unavailable.
    renderOptions(current)
  } finally {current.optionsPending=false}
}
async function refresh(current=state) {
  if(!current||state!==current)return
  const sequence=current.generation
  if(current.pending===sequence){current.queued=true;return}
  current.pending=sequence
  try {
    const d=await api.get(snapshotURL(current))
    if(state!==current||current.generation!==sequence)return
    // Do not display a global response or a different department on a scoped screen,
    // even during an older server rollout or after a stale response.
    if(current.department ? d?.mode!=='department'||d.department?.id!==current.department||!validDepartment(d.department) : d?.mode==='department')throw Object.assign(Error('Invalid TV scope'),{status:404})
    if(current.department)paintScope(current,d.department)
    paint(current,d)
    current.root.classList.remove('stale')
    current.root.querySelector('.tv-live-label').textContent=T('live','LIVE')
  } catch(e) {
    if(state!==current||current.generation!==sequence)return
    // Lost/revoked access or a removed department invalidates old cards too.
    if([400,401,403,404,422].includes(e?.status))clearSnapshot(current)
    current.root.classList.remove('loading')
    current.root.classList.add('stale')
    current.root.querySelector('.tv-live-label').textContent=T('not-live','NOT LIVE')
    setStatus(current,current.hasSnapshot?T('stale-data','Connection interrupted. Showing last updated data.'):current.department&&[400,403,404].includes(e?.status)?T('scope-unavailable-help','Department unavailable. Choose another department or all production.'):T('snapshot-error','Could not update the board. Retrying…'))
  } finally {
    if(state===current&&current.generation===sequence){
      current.pending=null
      if(current.queued){current.queued=false;void refresh(current)}
    }
  }
}
function updateScreenURL(current){
  const p=new URLSearchParams()
  if(current.department)p.set('department',current.department)
  if(current.hideMoney)p.set('money','0')
  if(current.cycle)p.set('cycle','1')
  const h='#/tv'+(p.size?'?'+p.toString():'')
  history.replaceState(history.state,'',h)
  acceptRoute(h)
}
function updateCycleButton(current){
  const b=current.root.querySelector('[data-cycle]')
  b.setAttribute('aria-pressed',String(current.cycle))
  b.textContent=current.cycle?T('cycle-on','Cards cycling'):T('cycle-off','Cycle cards')
}
function advanceCards(current){
  if(state!==current||!current.cycle||!current.hasSnapshot||!current.root.classList.contains('idle')||current.root.classList.contains('stale')||matchMedia('(max-width: 760px)').matches||document.hidden)return
  for(const body of current.root.querySelectorAll('.tv-lane-b')){
    if(body===document.activeElement)continue
    const end=Math.max(0,body.scrollHeight-body.clientHeight)
    if(end<2)continue
    // Leave one row of context where possible. No animated motion on reduced-motion displays.
    body.scrollTop=body.scrollTop>=end-2?0:Math.min(end,body.scrollTop+Math.max(1,body.clientHeight*0.8))
  }
}
function toggleCycle(current){
  if(state!==current)return
  current.cycle=!current.cycle
  updateCycleButton(current)
  updateScreenURL(current)
}
function selectDepartment(current,department){
  if(current!==state||current.department===department)return
  // Only choices provided by the server can be selected here, plus the general screen.
  if(department&&!current.departments.some(d=>d.id===department)){renderOptions(current);return}
  current.department=department
  current.generation++
  current.queued=false
  // Replace the filter in this screen's URL, retaining the fullscreen element.
  updateScreenURL(current)
  clearSnapshot(current)
  current.root.classList.add('loading')
  current.root.classList.remove('stale')
  current.root.querySelector('.tv-live-label').textContent=T('updating','UPDATING')
  renderOptions(current)
  setStatus(current,T('loading-scope','Updating board…'))
  void refresh(current)
}

function tick() {
  const root = state?.root
  if (!root) return
  const d = new Date()
  root.querySelector('.tv-time').textContent = fmtTime(d)
  root.querySelector('.tv-date').textContent = d.toLocaleDateString(shopLocale(), { weekday: 'long', month: 'long', day: 'numeric', timeZone:shopTimezone() })
}

function teardown() {
  if (!state) return
  clearInterval(state.timer); clearInterval(state.clock); clearInterval(state.cycleTimer); clearTimeout(state.idle)
  removeEventListener('hashchange', state.onHash)
  removeEventListener('keydown', state.onKey)
  removeEventListener('mousemove', state.onMove)
  removeEventListener('pointerdown', state.onMove)
  removeEventListener('focusin', state.onMove)
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
  document.documentElement.setAttribute('data-theme', state.theme)
  syncThemeColor()
  document.body.classList.remove('tv-on')
  state.root?.remove()
  state = null
  delete window.__pscTvRefresh
}

export async function tvView() {
  teardown()
  setPage(px("prod-extra.tv.shop-tv","Shop TV"))
  document.getElementById('view').innerHTML = ("<div class=\"dim\">" + pxh("prod-extra.tv.shop-tv-is-on-screen-press-esc-to-leave","Shop TV is on screen. Press Esc to leave.") + "</div>")
  const shop = document.getElementById('shop-name')?.textContent || ''
  const logo = document.getElementById('brand-logo')
  const source = document.querySelector('.business-credit a.source-link')

  const root = document.createElement('div')
  root.className = 'tv loading'
  root.setAttribute('role', 'region')
  root.setAttribute('aria-label', px("prod-extra.tv.wallboard","Shop TV wallboard"))
  root.innerHTML = `
    <header class="tv-head">
      <div class="tv-brand">${logo && !logo.hidden && logo.src ? `<img src="${esc(logo.src)}" alt="">` : '<span class="tv-mark"></span>'}<span class="tv-brand-text"><span class="tv-shop-name">${esc(shop)}</span><span class="tv-scope-title"></span><span class="tv-scope-note"></span></span><span class="tv-live"><i></i><span class="tv-live-label">${H('updating','UPDATING')}</span></span></div>
      <div class="tv-clock"><div class="tv-time"></div><div class="tv-date"></div></div>
      <div class="tv-ctl"><select class="tv-btn tv-select" data-department aria-label="${H('select-department','Choose department')}" disabled><option>${H('loading-departments','Loading departments…')}</option></select><button type="button" class="tv-btn tv-cycle" data-cycle aria-pressed="false" title="${H('cycle-help','Cycle the cards shown on the board; pause when using the controls')}">${H('cycle-off','Cycle cards')}</button><button type="button" class="tv-btn" data-fs>${pxh("prod-extra.tv.full-screen","Full screen")}</button><button type="button" class="tv-btn" data-exit>${pxh("prod-extra.tv.exit","Exit")} <kbd>Esc</kbd></button></div>
    </header>
    <div class="tv-stats"></div>
    <div class="tv-content"><div class="tv-lanes"></div><div class="tv-status" role="status" hidden></div></div>
    <footer class="tv-foot"><div class="tv-ticker"><div class="tv-ticker-track"></div></div>
      <span class="tv-updated"></span>${source ? `<a class="tv-src" href="${esc(source.href)}" target="_blank" rel="noopener">${pxh("prod-extra.tv.source-license","Source · AGPL-3.0")}</a>` : ''}</footer>`
  document.body.appendChild(root)
  document.body.classList.add('tv-on')

  const current=state = { root, prev: new Map(), theme: document.documentElement.getAttribute('data-theme') || 'dark', department:scopeFromHash(), hideMoney:new URLSearchParams(location.hash.split('?')[1]||'').get('money')==='0', cycle:new URLSearchParams(location.hash.split('?')[1]||'').get('cycle')==='1', departments:[],generation:0,pending:null,queued:false,hasSnapshot:false }
  paintScope(current)
  setStatus(current,T('loading-scope','Updating board…'))
  root.querySelector('[data-department]').onchange=e=>selectDepartment(current,e.target.value)
  root.querySelector('[data-cycle]').onclick=e=>{toggleCycle(current);if(e.detail>0)e.currentTarget.blur();current.onMove()}
  root.addEventListener('wheel',()=>current.onMove(),{passive:true})
  updateCycleButton(current)
  // A wall screen reads best dark whatever the desk theme is; the desk theme comes back on exit.
  document.documentElement.setAttribute('data-theme', 'dark')
  syncThemeColor()
  const exit = () => {
    // Never use an opaque history length to send a directly opened screen off-site.
    const previous=globalThis.navigation?.entries?.()[globalThis.navigation?.currentEntry?.index-1]
    try {const url=new URL(previous?.url);if(url.origin===location.origin&&url.pathname===location.pathname&&url.hash&&!url.hash.startsWith('#/tv')){history.back();return}}catch{}
    location.hash='#/board'
  }
  root.querySelector('[data-exit]').onclick = exit
  root.querySelector('[data-fs]').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.())?.catch?.(() => {})
  state.onHash = () => { if ((location.hash || '').split('?')[0] !== '#/tv') teardown() }
  state.onKey = (e) => { state?.onMove(); if (e.target?.closest?.('select,input,textarea')) return; if (e.key === 'Escape' && !document.fullscreenElement) exit(); if (e.key === 'f' && !e.metaKey && !e.ctrlKey) root.querySelector('[data-fs]').click() }
  // Controls fade out after a few seconds without the mouse, so the wall shows only the floor.
  state.onMove = () => { if(state!==current)return; root.classList.remove('idle'); clearTimeout(current.idle); current.idle = setTimeout(() => {if(state===current&&!root.querySelector('.tv-ctl').contains(document.activeElement))root.classList.add('idle')}, 3500) }
  addEventListener('hashchange', state.onHash)
  addEventListener('keydown', state.onKey)
  addEventListener('mousemove', state.onMove)
  addEventListener('pointerdown', state.onMove)
  addEventListener('focusin', state.onMove)
  state.onMove()
  window.__pscTvRefresh = () => refresh(current)
  tick()
  state.clock = setInterval(tick, 15000)
  state.timer = setInterval(() => {void refreshDepartments(current);void refresh(current)}, POLL_MS)
  state.cycleTimer=setInterval(()=>advanceCards(current),CYCLE_MS)
  await Promise.all([refreshDepartments(current),refresh(current)])
}
