import { enumText, enumHtml } from '../shared/display-labels.js'
import { gateText } from './run-next.js'
import { t as tr, th as trh, tp as trp, tph as trph } from '../i18n.js'
import { api, store, $, $$, el, esc, icon, money, fmtDate, relTime, pill, setPage, empty, toast, undoable, go, on, modal, closeModal, confirmModal, formData, dueClass, dueLabel, daysOut, initials, onceClick, routeToken, routeIsCurrent } from '../core.js'
import { SIZES, sizeSummary, sizeKeys } from '../shared/pricing.js'
import { changedJobFields } from '../shared/job-edit-delta.js'
import {openJobLineEditor} from './job-line-editor.js'
import { mountArtProduction } from '../art-production.js'
import { statusOptions, statusChip, statusValue, stageOfChoice, saveJobStatus } from '../shared/job-status.js'

// Переменные темы, а не шестнадцатеричные цвета тёмной палитры: светлая тема переопределяет каждую из них.
const STAGE_COLOR = { new: 'var(--txt-3)', art_approval: 'var(--amber)', prepress: 'var(--violet)', production: 'var(--blue)', qc: 'var(--accent)', shipping: 'var(--accent)', complete: 'var(--line-2)' }
const DECORATIONS = ['Screen Print', 'DTF Transfer', 'Embroidery', 'UV DTF', 'Vinyl', 'Patch', 'Laser', 'Promo']

/**
 * Варианты технологии нанесения с обязательным включением текущего
 * сохранённого значения заказа. jobs.decoration не ограничивается восемью
 * вариантами: при преобразовании предложения с собственной матрицей
 * записывается её название, а estimates.js намеренно очищает поле
 * технологии строки, поскольку назначение указано в заголовках матрицы.
 * Заказ кружек содержит Mug Printing. Прежний список из восьми вариантов
 * заставлял браузер выбрать первый, Screen Print; formData() отправлял
 * его, PUT /api/jobs/:id принимал. Даже изменение только срока
 * переписывало технологию, а производственный лист, лист комплектации,
 * накладная и Floor Mode предписывали шелкографию там, где её нет, без
 * предупреждения и отмены, с потерей исходного значения. misc.js
 * уже использует этот подход для произвольной модели ИИ:
 * добавляем сохранённое значение как самостоятельный выбранный
 * вариант, не считая список исчерпывающим.
 */
const decoOptions = (cur) => {
  const list = cur && !DECORATIONS.includes(cur) ? [cur, ...DECORATIONS] : DECORATIONS
  return list.map((d) => `<option value="${esc(d)}" ${d === (cur || 'Screen Print') ? 'selected' : ''}>${esc(decorationLabel(d))}</option>`).join('')
}

const stageLabels = {"new": ["board.newStage","New"],"art_approval": ["board.approvalStage","Art Approval"],"prepress": ["board.prepressStage","Prepress"],"production": ["board.productionStage","Production"],"qc": ["board.qcStage","QC"],"shipping": ["board.shippingStage","Shipping"],"complete": ["board.completeStage","Complete"]}
const decorationLabels = {"Screen Print": "board.press","DTF Transfer": "board.dtf","Embroidery": "board.embroidery","UV DTF": "board.uvdtf","Vinyl": "board.vinyl","Patch": "board.patch","Laser": "board.laser","Promo": "board.promo","Sublimation":"board.sublimation","Технология требует проверки":"board.techniqueReview","Смешанные технологии":"board.techniqueMixed"}
const stageLabel = (key, fallback) => stageLabels[key] ? tr(...stageLabels[key]) : fallback
const decorationLabel = (value) => decorationLabels[value] ? tr(decorationLabels[value], value) : value

const boardState = { filter: 'all', assignee: 'all', status: '', q: '', mode: 'board' }
let boardVisit=0
const normalize=text=>String(text??'').normalize('NFKC').toLowerCase().replace(/ё/g,'е')
export function boardMatches(job,q) {
  const tokens=normalize(q).trim().split(/\s+/).filter(Boolean)
  const text=[job.job_number,job.title,job.contact_name,job.company,job.assigned_to,job.garment].map(normalize).join(' ')
  return tokens.every(token=>text.includes(token))
}
const filteredColumns=(columns,q)=>columns.map(c=>{const jobs=c.jobs.filter(j=>boardMatches(j,q));return {...c,jobs,pieces:jobs.reduce((sum,j)=>sum+j.pieces,0)}})


export async function boardView() {
  // Late mutation completions and realtime events must not navigate away from another view.
  if(location.hash.split('?')[0]!=='#/board')return
  const request=++boardVisit
  setPage(tr("board.jobBoard","Job Board"), `<a class="btn ghost" href="#/job-statuses">${trh("board.statuses","Statuses")}</a><a class="btn ghost" href="#/calendar">${trh("board.calendar","Calendar")}</a><a class="btn primary" id="new-job" href="#/do/job">${trh("board.newJobButton","+ New job")}</a>`)
  // Производственная доска — общий экран. Событие board в реальном времени
  // (handleRealtime в app.js), изменение фильтра или исполнителя повторно
  // запускают функцию. Рендер заменяет innerHTML у #view, уничтожая элемент
  // с фокусом. Пользователь клавиатуры возвращался в начало документа при
  // каждом перемещении карточки коллегой, даже после выбора
  // исполнителя. Идентификаторы для восстановления фокуса уже есть: id
  // элемента, data-id заказа или data-f фильтра.
  const a = document.activeElement
  const keep = a && $('#view')?.contains(a)
    ? (a.id ? `#${a.id}` : a.dataset?.id ? `.jcard[data-id="${a.dataset.id}"]` : a.dataset?.f ? `[data-f="${a.dataset.f}"]` : null)
    : null
  // runRouter() рисует загрузочный каркас при входе; обновление в реальном времени оставляет #board на экране.
  const nav = routeToken()
  let d
  try{d=await api.get(`/api/board?filter=${boardState.filter}&assignee=${encodeURIComponent(boardState.assignee)}&status=${encodeURIComponent(boardState.status)}`)}
  catch(e){if(routeIsCurrent(nav)&&request===boardVisit){$('#view').innerHTML=`<section class="card card-b"><p role="alert">${trh('board.loadFailed','Could not load the board. Try refreshing.')}</p><button class="btn ghost" id="board-retry" type="button">${trh('board.retry','Retry')}</button></section>`;$('#board-retry').onclick=boardView}return}
  // Пользователь покинул доску во время запроса (обновление и клик по меню). Перерисовка
  // теперь перекрыла бы следующий экран и дала ошибку на #new-job.
  if (!routeIsCurrent(nav)||request!==boardVisit) return
  // Somebody deleted the status this board was filtered on: an empty board with nothing selected
  // reads as "all the jobs are gone". Fall back to everything.
  const statuses = d.statuses || []
  if (boardState.status && !statuses.some((s) => String(s.id) === boardState.status)) { boardState.status = ''; return boardView() }

  const chip = (k, label, n) => `<button type="button" data-f="${k}" class="${boardState.filter === k ? 'on' : ''}" aria-pressed="${boardState.filter === k}">${label}${n != null ? ` <span>${n}</span>` : ''}</button>`

  const activeFilters=()=>boardState.filter!=='all'||boardState.assignee!=='all'||!!boardState.status||!!boardState.q.trim()
  const renderResults=()=>{
    const columns=filteredColumns(d.columns,boardState.q)
    const total=columns.reduce((n,c)=>n+c.jobs.length,0),pieces=columns.reduce((n,c)=>n+c.pieces,0)
    $('#board-results-count').textContent=tr('board.results','Orders: {count} · Pieces: {pieces}',{count:total,pieces})
    $('#board-reset').disabled=!activeFilters()
    $('#board-result').innerHTML=boardState.mode==='list'
      ? (total?`<div class="card"><table class="tbl stack"><thead><tr><th>${trh('board.listOrder','Order')}</th><th>${trh('board.listCustomer','Customer')}</th><th>${trh('board.listStage','Stage')}</th><th>${trh('board.listDue','Due date')}</th><th>${trh('board.listPieces','Pieces')}</th></tr></thead><tbody>${columns.flatMap(c=>c.jobs.map(j=>`<tr><td data-label="${trh('board.listOrder','Order')}"><a class="board-row-link" href="#/work-order/job/${j.id}">${esc(j.title)}</a><div class="board-row-meta"><span class="mono">${esc(j.job_number)}</span><a class="dim board-detail-link" href="#/jobs/${j.id}">${trh('board.openJob','Job details')}</a></div></td><td data-label="${trh('board.listCustomer','Customer')}">${esc(j.contact_name||'—')}</td><td data-label="${trh('board.listStage','Stage')}"><span class="tag">${esc(stageLabel(c.key,c.label))}</span></td><td data-label="${trh('board.listDue','Due date')}"><span class="due ${dueClass(j.due_date)}">${esc(dueLabel(j.due_date))}</span></td><td data-label="${trh('board.listPieces','Pieces')}">${j.pieces}</td></tr>`)).join('')}</tbody></table></div>`:empty('board',tr('board.noMatches','No matching orders'),tr('board.tryReset','Clear filters or create an order.')))
      : `<nav class="col-jump" id="col-jump" aria-label="${trh('board.columns','Board columns')}">${columns.map((c,i)=>`<button type="button" data-jump="${c.key}"${i?'':' aria-current="true"'}>${esc(stageLabel(c.key,c.label))}<b>${c.jobs.length}</b></button>`).join('')}</nav><div class="board" id="board">${columns.map(c=>`<div class="col" data-stage="${c.key}"><div class="col-h"><div class="bar" style="background:${STAGE_COLOR[c.key]}"></div><div class="nm">${esc(stageLabel(c.key,c.label))}</div><span class="pcs" ${c.pieces?'':'hidden'}>${c.pieces} ${trh('board.unitShort','pc')}</span><div class="ct">${c.jobs.length}</div></div><div class="col-b" data-drop="${c.key}">${c.jobs.map(j=>card(j,d.stages.map(s=>({...s,label:stageLabel(s.key,s.label)})),statuses)).join('')||`<div class="col-empty">${activeFilters()?trh('board.noMatches','No matching orders'):trh('board.dropJob','Drop a job here')}</div>`}</div></div>`).join('')}</div>`
    if(boardState.mode==='board'){
      wireColumnJump()
      wireDnd()
      on($('#board'), '.jcard', (e, t) => {
        if (dragEndedAt && Date.now() - dragEndedAt < 250) return
        if (!e.target.closest('[data-nodrag]')) go(`/jobs/${t.dataset.id}`)
      })
      on($('#board'), '[data-move]', async (_e,t)=>{
        try{await saveJobStatus({id:t.dataset.move,stage:t.dataset.stage},t.value);toast(tr('board.status-updated','Status updated'))}
        catch(err){toast(err.message,true)}
        boardView()
      },'change')
    }
  }
  $('#view').innerHTML=`<div class="board-daily-controls">
    <div class="board-search-row">
      <label class="board-search-label" for="board-search">${trh('board.searchLabel','Find an order')}<input class="input" type="search" id="board-search" autocomplete="off" maxlength="160" placeholder="${trh('board.searchHint','Order number, customer or title')}" value="${esc(boardState.q)}"></label>
      <div class="tabs board-mode" role="group" aria-label="${trh('board.viewMode','View')}">${['board','list'].map(k=>`<button type="button" data-mode="${k}" class="${boardState.mode===k?'on':''}" aria-pressed="${boardState.mode===k}">${k==='board'?trh('board.modeBoard','Board'):trh('board.modeList','List')}</button>`).join('')}</div>
    </div>
    <div class="boardbar">
      <div class="tabs" id="bfilter" role="group" aria-label="${trh('board.filterBoard','Filter the board')}">
        ${chip('all', trh('board.all','All'), d.counts.all)}${chip('week',trh('board.week','This week'))}${chip('rush',trh('board.rush','Rush'),d.counts.rush)}${chip('late',trh('board.late','Late'),d.counts.late)}${chip('unpaid',trh('board.unpaid','Unpaid'),d.counts.unpaid)}
      </div>
      <select class="input" id="bassign" aria-label="${trh('board.assigneeFilter','Show jobs assigned to')}"><option value="all">${trh('board.everyone','Everyone')}</option>${d.assignees.map(a=>`<option ${a===boardState.assignee?'selected':''}>${esc(a)}</option>`).join('')}</select>
      ${statuses.length?`<select class="input" id="bstatus" aria-label="${trh('board.status-filter','Show jobs with status')}"><option value="">${trh('board.any-status','Any status')}</option>${statuses.map(s=>`<option value="${s.id}" ${String(s.id)===boardState.status?'selected':''}>${esc(s.name)}</option>`).join('')}</select>`:''}
      <button class="btn ghost" type="button" id="board-reset">${trh('board.reset','Clear filters')}</button>
      <span class="dim" role="status" id="board-results-count" aria-live="polite"></span>
    </div>
  </div><div id="board-result" class="board-result"></div>`
  on($('#bfilter'),'[data-f]',(_e,t)=>{boardState.filter=t.dataset.f;boardView()})
  $('#bassign').onchange=e=>{boardState.assignee=e.target.value;boardView()}
  if($('#bstatus'))$('#bstatus').onchange=e=>{boardState.status=e.target.value;boardView()}
  $('#board-search').oninput=e=>{boardState.q=e.target.value;renderResults()}
  on($('.board-mode'),'[data-mode]',(_e,b)=>{boardState.mode=b.dataset.mode;for(const x of $$('.board-mode button')){const on=x.dataset.mode===boardState.mode;x.classList.toggle('on',on);x.setAttribute('aria-pressed',String(on))}renderResults()})
  $('#board-reset').onclick=()=>{Object.assign(boardState,{q:'',filter:'all',assignee:'all',status:''});boardView()}
  renderResults()
  if(keep){const back=$(keep);if(back){back.focus?.();back.scrollIntoView?.({block:'nearest'})}}
}

/** Phone: name the columns across the top, and keep the lit one in step with the one on screen. */
let jumpTo = null
function wireColumnJump() {
  const nav = $('#col-jump'), board = $('#board')
  if (!nav || !board) return
  const cols = [...board.children]
  const light = (key) => { for (const b of nav.children) b.toggleAttribute('aria-current', false); const b = [...nav.children].find((x) => x.dataset.jump === key); if (b) { b.setAttribute('aria-current', 'true'); nav.scrollTo?.({ left: b.offsetLeft - 60 }) } }
  on(nav, '[data-jump]', (_e, t) => { jumpTo = t.dataset.jump; board.scrollTo({ left: cols.find((c) => c.dataset.stage === jumpTo).offsetLeft - board.offsetLeft }); light(jumpTo) })
  board.addEventListener('scroll', () => {
    if (!nav.offsetParent) return
    const x = board.scrollLeft + board.clientWidth / 2
    const at = cols.find((c) => { const l = c.offsetLeft - board.offsetLeft; return x >= l && x < l + c.offsetWidth })
    if (at && at.dataset.stage !== jumpTo) { jumpTo = at.dataset.stage; light(jumpTo) }
  }, { passive: true })
  // A realtime repaint rebuilds the board; put a phone back on the column it was reading.
  if (jumpTo && nav.offsetParent) { const c = cols.find((x) => x.dataset.stage === jumpTo); if (c) { board.scrollLeft = c.offsetLeft - board.offsetLeft; light(jumpTo) } }
}

function card(j, stages = [], statuses = []) {
  const late = daysOut(j.due_date) < 0
  const artPill = j.art_status === 'sent' ? ("<span class=\"pill amber\">" + trh("board.proofSent","proof sent") + "</span>")
    : j.art_status === 'approved' ? ("<span class=\"pill green\">" + trh("board.artOk","art ok") + "</span>")
    : j.art_status === 'rejected' ? ("<span class=\"pill red\">" + trh("board.changes","changes") + "</span>")
    : j.art_count ? ("<span class=\"pill gray\">" + trh("board.art","art") + "</span>") : ''
  return `<div class="jcard ${j.rush ? 'rush' : ''}" data-id="${j.id}" data-pieces="${j.pieces||0}">
    ${j.rush ? ("<div class=\"rushb\">" + trh("board.rushBadge","RUSH") + "</div>") : ''}
    <div class="jn">${esc(j.job_number)}</div>
    <div class="ti"><a data-nodrag class="board-title-link" href="#/jobs/${j.id}">${esc(j.title)}</a></div>
    <div class="cn">${esc(j.contact_name || '—')}</div>
    ${j.pieces ? `<div class="jpc"><strong>${j.pieces}</strong> ${trh("board.unitShort","pc")}${j.garment ? ` · ${esc(String(j.garment).split('—')[0].trim())}` : ''}</div>` : ''}
    <div class="ft">
      <span class="due ${dueClass(j.due_date)}">${late ? `${icon('alert', 'ico ico-inline')} ` : ''}${esc(dueLabel(j.due_date))}</span>
      <div class="sp"></div>
      ${artPill}
      ${j.invoice_status === 'paid' ? ("<span class=\"pill green\">" + trh("board.paid","paid") + "</span>") : j.invoice_status === 'partial' ? ("<span class=\"pill blue\">" + trh("board.deposit-paid","deposit paid") + "</span>") : j.invoice_status ? ("<span class=\"pill gray\">" + trh("board.unpaidBadge","unpaid") + "</span>") : ''}
      ${j.assigned_to ? `<span class="jassign">${esc(j.assigned_to)}</span>` : ''}
    </div>
    <a class="btn ghost sm" data-nodrag href="#/work-order/job/${j.id}" aria-label="${trh('order-workspace.entry','Order workspace')} · ${esc(j.job_number)}" style="margin-top:7px;display:inline-flex">${trh('order-workspace.entry','Order workspace')}</a>
    ${stages.length ? `<label class="jmove${statuses.length ? '' : ' touch-only'}" data-nodrag>${j.shop_status ? statusChip(j.shop_status) : `<span class="jmove-none">${statuses.length ? trh("board.set-status","Set status") : trh("board.move-status","Move")}</span>`}
      <select data-move="${j.id}" data-stage="${esc(j.stage)}" aria-label="${trh("board.status-of","Status of {job}",{job:j.job_number})}">${statusOptions(stages, statuses, j)}</select></label>` : ''}
  </div>`
}

let dragEndedAt = 0

/**
 * Столбцы идут горизонтально; цель сброса — столбец, в горизонтальном диапазоне которого находится
 * указатель. elementFromPoint не нужен, поскольку под курсором плавающая копия карточки. Высота
 * столбца тоже не ограничивает сброс: ниже короткого столбца он всё равно сработает.
 */
function columnAt(x) {
  const cols = $$('.col')
  const hit = cols.find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right })
  if (hit) return hit
  // За пределами доски выбираем ближайший столбец.
  return cols.reduce((best, c) => {
    const r = c.getBoundingClientRect()
    const d = Math.min(Math.abs(x - r.left), Math.abs(x - r.right))
    return !best || d < best.d ? { c, d } : best
  }, null)?.c
}

/**
 * Перетаскивание через pointer-события, не HTML5 dragstart/drop: этот механизм
 * поддерживает сенсорный ввод, при котором нативный DnD не срабатывает. При
 * минимальном движении указателя остаётся обычный клик.
 */
let st = null

function wireDnd() {
  $('#board').addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.jcard')
    if (!card || e.button !== 0 || e.target.closest('[data-nodrag]')) return
    // Палец прокручивает, а не перемещает карточку. columnAt() выбирает столбец только по clientX, поэтому
    // горизонтальный свайп по доске из семи столбцов прежде переводил заказ на другую стадию просто
    // при просмотре. Касание карточки открывает заказ, где доступен выбор стадии.
    if (e.pointerType === 'touch') return
    const r = card.getBoundingClientRect()
    st = { card, id: card.dataset.id, from: card.closest('.col'), x0: e.clientX, y0: e.clientY,
      ox: e.clientX - r.left, oy: e.clientY - r.top, w: r.width, moved: false, ghost: null, col: null }
  })

  // #board заменяется при каждом рендере, window — нет. Обработчики move/up
  // привязываем один раз, иначе каждый повторный вход добавляет копию.
  if (wireDnd.bound) return
  wireDnd.bound = true

  window.addEventListener('pointermove', (e) => {
    if (!st) return
    if (!st.moved) {
      if (Math.hypot(e.clientX - st.x0, e.clientY - st.y0) < 5) return // Допускаем небольшое дрожание при клике.
      st.moved = true
      const g = st.card.cloneNode(true)
      g.className = 'jcard ghost'
      g.style.width = `${st.w}px`
      document.body.appendChild(g)
      st.ghost = g
      st.card.classList.add('drag')
      document.body.classList.add('dragging')
    }
    e.preventDefault()
    st.ghost.style.left = `${e.clientX - st.ox}px`
    st.ghost.style.top = `${e.clientY - st.oy}px`
    const col = columnAt(e.clientX)
    st.col = col
    $$('.col').forEach((c) => c.classList.toggle('over', c === col))
  })

  window.addEventListener('pointerup', async () => {
    if (!st) return
    const s = st
    st = null
    s.ghost?.remove()
    s.card.classList.remove('drag')
    document.body.classList.remove('dragging')
    $$('.col').forEach((c) => c.classList.remove('over'))
    if (!s.moved) return
    dragEndedAt = Date.now()
    const col = s.col
    // При обновлении в реальном времени во время удержания карточки заменяются все её исходные
    // узлы. Сравнение узлов считало сброс в тот же столбец перемещением, посылало пустой
    // PATCH и добавляло копию карточки. На экране уже актуальная серверная доска,
    // поэтому прерываем перетаскивание. Сравниваем стадии, а не элементы.
    if (!s.card.isConnected || !s.from.isConnected) return
    if (!col || col.dataset.stage === s.from.dataset.stage) return
    const stage = col.dataset.stage
    const fromCol = s.from
    const fromStage = fromCol.dataset.stage
    col.querySelector('.col-b').appendChild(s.card)
    recount()
    // Отправляем перемещение на сервер сразу, не через шестисекундный таймер. Раньше запись
    // откладывалась на окно отмены и полностью терялась, если за эти секунды закрыть вкладку, ноутбук
    // или открыть ссылку из письма. Доска сообщала о переходе в производство, после повторной
    // загрузки заказ возвращался в допечатную подготовку. Отмена теперь отправляет обратное
    // перемещение, сервер всегда хранит последнее показанное оператору состояние.
    api.patch(`/api/jobs/${s.id}/stage`, { stage })
      .then(() => { boardView() })
      .catch((err) => { toast(err.message, true); boardView() })
    undoable(tr("board.moved","Moved to {v0}",{v0:col.querySelector('.nm').textContent}), {
      undo: async () => {
        const live = fromCol.isConnected && s.card.isConnected
        if (live) { fromCol.querySelector('.col-b').appendChild(s.card); recount() }
        try { await api.patch(`/api/jobs/${s.id}/stage`, { stage: fromStage }); if (!live) boardView() } catch (err) { toast(err.message, true); boardView() }
      },
    })
  })
}

/*
 * После перетаскивания или отмены столбцы редактируются на месте, поэтому вместе с карточками нужно пересчитать количество и обновить заглушку пустой колонки. Прежде столбец без последнего заказа становился пустым, а получивший заказ сохранял приглашение сбросить сюда карточку.
 */
export const recount = () => $$('.col').forEach((c) => {
  const n = c.querySelectorAll('.jcard').length
  c.querySelector('.ct').textContent = n
  const body = c.querySelector('.col-b'), hint = body?.querySelector('.col-empty')
  if (n && hint) hint.remove()
  else if (!n && body && !hint) body.insertAdjacentHTML('beforeend', ("<div class=\"col-empty\">" + trh("board.dropJob","Drop a job here") + "</div>"))
})

/* ---------- Форма заказа ---------- */

export async function jobForm(job, after) {
  if(!job)return go("/do/job")
  const nav = routeToken()
  const { contacts } = await api.get('/api/contacts')
  // В заказе поставщику закупается конкретная модель одежды. У созданного прямо на доске заказа
  // не было поля модели, поэтому закупочный заказ не получал SKU и себестоимость и не мог
  // быть отправлен. datalist использует собственный каталог мастерской. Артикул модели
  // должен оставаться до первого длинного тире: его читает costFor().
  const { garments = [] } = await api.get('/api/products').catch(() => ({ garments: [] }))
  if (!routeIsCurrent(nav)) return
  const guidedNew=!job&&window.__me?.can_manage===true
  const legacyFields=`<div class="grid2">
        <div class="field"><label for="job-decoration">${trh("board.decoration","Decoration")}</label><select class="input" id="job-decoration" name="decoration">
          ${decoOptions(job?.decoration)}</select></div>
        <div class="field"><label for="job-quantities">${trh("board.quantityLong","Quantities")}</label><input class="input" id="job-quantities" name="quantities" value="${esc(job?.quantities || '')}" placeholder="${trh("board.quantityExample","24 S / 60 M / 80 L / 36 XL")}"></div>
      </div>
      <div class="field"><label for="job-garment">${trh("board.garment","Garment")}</label>
        <input class="input" id="job-garment" name="garment" list="garment-styles" value="${esc(job?.garment || '')}"
               placeholder="${trh("board.garmentExample","Gildan 5000 Heavy Cotton Tee — Black")}">
        <datalist id="garment-styles">${garments.map((g) => `<option value="${esc([g.brand, g.style, g.name].filter(Boolean).join(' '))}">`).join('')}</datalist>
        <div class="dim" style="font-size:11.5px;margin-top:4px">${trh("board.garmentHint","What the purchase order buys. Keep the style number first.")}</div></div>`
  modal({
    title: job ? tr("board.editJob","Edit {v0}",{v0:job.job_number}) : tr("board.newJob","New job"),
    body: `<div class="field"><label for="job-customer">${trh("board.customerRequired","Customer *")}</label>
      <select class="input" id="job-customer" name="contact_id" ${job ? 'disabled' : ''}>
        ${job ? '' : ("<option value=\"\">" + trh("board.customerChoose","Choose a customer…") + "</option>")}
        ${contacts.map((c) => `<option value="${c.id}" ${c.id === job?.contact_id ? 'selected' : ''}>${esc(c.name)}${c.company ? ` — ${esc(c.company)}` : ''}</option>`).join('')}</select>
      ${!job?`<details id="job-new-customer" class="card card-b" style="margin-top:8px" ${contacts.length?'':'open'}>
        <summary style="cursor:pointer;font-weight:600">${trh("board.addNewCustomer","Add a new customer")}</summary>
        <p class="dim" style="font-size:12px;margin:9px 0">${trh("board.customerInlineHint","Save a customer here without losing your order details. Their other details can be edited later.")}</p>
        <div class="grid2"><div class="field"><label for="job-customer-name">${trh("contacts.form.name","Name *")}</label><input class="input" id="job-customer-name" autocomplete="off"></div>
        <div class="field"><label for="job-customer-company">${trh("contacts.form.company","Company")}</label><input class="input" id="job-customer-company" autocomplete="off"></div>
        <div class="field"><label for="job-customer-email">${trh("contacts.form.email","Email")}</label><input class="input" id="job-customer-email" type="email" autocomplete="off"></div>
        <div class="field"><label for="job-customer-phone">${trh("contacts.form.phone","Phone")}</label><input class="input" id="job-customer-phone" type="tel" autocomplete="off"></div></div>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn" id="add-contact">${trh("board.saveNewCustomer","Save and select customer")}</button><button type="button" class="btn ghost" id="cancel-new-customer">${trh("board.cancel","Cancel")}</button></div>
        <p id="job-customer-message" class="dim" role="status" aria-live="polite"></p>
        </details>`:''}</div>
      <div class="field"><label for="job-title">${trh("board.jobTitleRequired","Job title *")}</label><input class="input" id="job-title" name="title" value="${esc(job?.title || '')}" placeholder="${trh("board.jobPlaceholder","200 tees — 2 color front")}"></div>
      ${guidedNew?`<details class="card job-legacy-fields" id="job-legacy-fields"><summary><span>${trh("board.legacyFields","Optional product details")}</span><small id="job-legacy-summary"></small></summary><p class="dim job-legacy-hint">${trh("board.legacyFieldsHint","The exact variants and sizes are entered in the item editor. These optional general values are saved even when this section is collapsed.")}</p>${legacyFields}</details>`:legacyFields}
      <div class="grid2">
        <div class="field"><label for="job-due-date">${trh("board.dueDate","Due date")}</label><input class="input" id="job-due-date" name="due_date" type="date" value="${esc(job?.due_date || '')}"></div>
        <div class="field"><label for="job-assigned-to">${trh("board.assignedTo","Assigned to")}</label><input class="input" id="job-assigned-to" name="assigned_to" value="${esc(job?.assigned_to || '')}" placeholder="${trh("board.assigneePlaceholder","Press 1 / Marco")}"></div>
      </div>
      <div class="field"><label for="job-shipping-address">${trh("board.shippingAddress","Shipping address")}</label><textarea class="input" id="job-shipping-address" name="shipping_address" rows="4" maxlength="600">${esc(job?.shipping_address || '')}</textarea>
        <div class="dim" style="font-size:12px;margin-top:4px">${trh("board.shippingHint","Up to 8 lines. Prints on the packing slip. Saved for this job; invoice addresses are edited separately.")}</div></div>
      <div class="field"><label for="job-notes">${trh("board.notes","Notes")}</label><textarea class="input" id="job-notes" name="notes" placeholder="${trh("board.notesPlaceholder","Ink colors, placement, packing…")}">${esc(job?.notes || '')}</textarea></div>
      <label class="row" style="gap:7px;cursor:pointer"><input type="checkbox" name="rush" ${job?.rush ? 'checked' : ''}> <span style="font-size:13px">${trh("board.rushJob","Rush job")}</span></label>`,
    footer: `<button class="btn ghost" data-close>${trh("board.cancel","Cancel")}</button><button class="btn ${guidedNew?'ghost':''}" id="save">${job ? trh("board.save","Save") : guidedNew?trh("board.createWithoutEditor","Create & fill later"):trh("board.createJob","Create job")}</button>${guidedNew?`<button class="btn primary" id="save-and-fill">${trh("board.createAndFill","Create order and fill items")}</button>`:''}`,
    onMount: (bg) => {
      // Board realtime refreshes may increment the route token without closing the modal.
      // Keep the draft and accept results while this specific modal and URL are still live.
      const hash=location.hash, live=()=>bg.isConnected&&location.hash===hash
      if(guidedNew){
        bg.querySelector('.modal')?.classList.add('job-create-simple')
        const fold=$('#job-legacy-fields',bg),summary=$('#job-legacy-summary',bg),decoration=$('#job-decoration',bg),quantities=$('#job-quantities',bg),garment=$('#job-garment',bg)
        const update=()=>{summary.textContent=tr('board.legacyFieldsSaved','Saved with the order: {decoration} · quantity: {quantity} · model: {model}',{decoration:decoration.selectedOptions[0]?.textContent||'',quantity:quantities.value.trim()||tr('board.legacyNotSet','not entered'),model:garment.value.trim()||tr('board.legacyNotSet','not entered')})}
        fold.addEventListener('input',update);fold.addEventListener('change',update);update()
      }
      if (!job) {
        const select = $('#job-customer', bg), shipping = $('#job-shipping-address', bg)
        let defaultAddress = ''
        select.addEventListener('change', () => {
          const contact = contacts.find(c => c.id === +select.value)
          const address = contact?.shipping_address || contact?.billing_address || ''
          // Keep the address if the manager already typed a separate delivery destination.
          if (!shipping.value || shipping.value === defaultAddress) shipping.value = address
          defaultAddress = address
        })
        const details = $('#job-new-customer', bg), add = $('#add-contact', bg), cancel = $('#cancel-new-customer', bg), save = $('#save', bg)
        const fields = ['name','company','email','phone'].map(k => $('#job-customer-'+k, bg))
        const msg = $('#job-customer-message', bg)
        cancel.onclick = () => { details.open = false; select.focus() }
        onceClick(add, tr("contacts.creating","Creating…"), async () => {
          if (save.disabled || $('#save-and-fill',bg)?.disabled) return
          const payload = Object.fromEntries(fields.map(f => [f.id.slice('job-customer-'.length),f.value.trim()]))
          if (!payload.name) { msg.textContent = tr("contacts.form.name-required","Name is required"); fields[0].focus(); return }
          save.disabled = true; const fill=$('#save-and-fill',bg); if(fill)fill.disabled=true; cancel.disabled = true; fields.forEach(f=>f.disabled=true); msg.textContent=''
          try {
            const saved = await api.post('/api/contacts',payload)
            if (!live()) return
            contacts.push(saved)
            const option = document.createElement('option')
            option.value = String(saved.id); option.textContent = saved.name+(saved.company?' — '+saved.company:'')
            select.add(option); select.value = String(saved.id); select.dispatchEvent(new Event('change'))
            fields.forEach(f=>f.value=''); details.open=false; select.focus()
            toast(tr("contacts.form.created","Customer created"))
          } catch(e) { if(live()) msg.textContent=e.message }
          finally { save.disabled=false; if(fill)fill.disabled=false; cancel.disabled=false; fields.forEach(f=>f.disabled=false) }
        })
      }
      let saving=false
      const saveJob=async guided=>{
        if(saving)return
        if (!job && $('#job-new-customer', bg).open && ['name','company','email','phone'].some(k=>$('#job-customer-'+k,bg).value.trim())) {
          return toast(tr('board.finishNewCustomer','Save the new customer or cancel customer creation first.'), true)
        }
        const d = formData(bg)
        if (!d.title?.trim()) return toast(tr("board.titleNeeded","Job title is required"), true)
        if (!job && !d.contact_id) return toast(contacts.length ? tr("board.chooseCustomer","Choose a customer for this job first") : tr("board.addCustomer","Add a customer first"), true)
        const payload = job ? changedJobFields(job, d) : d
        if (job && !Object.keys(payload).length) {
          closeModal()
          toast(tr('board.noChanges','No changes to save'))
          after?.()
          return
        }
        saving=true;const buttons=[$('#save',bg),$('#save-and-fill',bg),$('#add-contact',bg)].filter(Boolean);buttons.forEach(b=>b.disabled=true)
        try {
          const saved = job ? await api.put(`/api/jobs/${job.id}`, payload) : await api.post('/api/jobs', payload)
          if (!live()) return
          closeModal()
          toast(job ? tr("board.jobSaved","Job saved") : tr("board.jobCreated","Job {v0} created",{v0:saved.job_number}))
          after?.(saved,guided)
        } catch (e) {
          if (!live()) return
          // Общие 24 S / 60 M невозможно восстановить по двум моделям, а предположение отнесло бы
          // количество не к той одежде в реальном заказе поставщику. Сервер отклоняет такую запись и
          // возвращает разбивку по моделям. Совет редактировать предложение не работает после
          // выставления счёта, а это обычная ситуация. Поэтому этот экран действительно позволяет
          // исправить данные, а не отправляет пользователя в недоступную форму.
          if (e.data?.code === 'multi_garment_quantities') return splitForm(job, e.data.lines || [], payload, after)
          if(job&&e.data?.code==='line_metadata_review'&&window.__me?.can_manage===true)return openJobLineEditor(job.id,{rest:payload,after})
          toast(e.message, true)
        } finally { saving=false;buttons.forEach(b=>b.disabled=false) }
      }
      onceClick($('#save',bg),job?tr('board.saveBusy','Saving…'):tr('board.createBusy','Creating…'),()=>saveJob(false))
      onceClick($('#save-and-fill',bg),tr('board.createBusy','Creating…'),()=>saveJob(true))
    },
  })
}

/**
 * Исправление размерной разбивки каждой модели непосредственно в заказе. Это
 * единственный путь для уже выставленного и частично оплаченного заказа:
 * предложение недоступно после выставления, счёт позволяет менять только
 * срок, отмена не может затронуть зарегистрированные оплаты. Здесь
 * меняются фактические данные для печати и закупки.
 */
function splitForm(job, lines, rest, after) {
  if(job&&window.__me?.can_manage===true)return openJobLineEditor(job.id,{rest,after})
  // Все размеры, используемые любой моделью заказа, чтобы можно было переносить изделия между
  // размерами, плюс стандартный ряд для добавления ещё не рассчитанного размера. Объединяем
  // размеры каждой строки через sizeKeys (сохраняет неизвестные SIZES) с обычными
  // столбцами, чтобы 6XL и удлинённые размеры оставались в сетке и итогах.
  const onLines = [...new Set(lines.flatMap((l) => sizeKeys(l.sizes)))]
  const cols = [...SIZES.filter((s) => onLines.includes(s) || ['S', 'M', 'L', 'XL', '2XL'].includes(s)),
    ...onLines.filter((s) => !SIZES.includes(s))]
  // Модель одежды — поле ввода, не подпись. Это единственный экран отправки
  // исправленной строки и единственное место указания точной модели в заказе
  // из двух видов одежды, которую оплатит закупка. Клиенту в
  // предложении достаточно Tee, поставщику нужен Gildan 5000.
  const rowOf = (l, i) => `<tr><td style="padding:4px 8px"><input class="input" data-garment="${i}"
        value="${esc(l.garment || l.description || '')}" placeholder="${trh("board.garmentModel","Gildan 5000 Heavy Cotton")}"
        style="width:190px;padding:5px;font-size:12.5px"></td>
      ${cols.map((sz) => `<td style="padding:4px"><input class="input" data-line="${i}" data-size="${esc(sz)}" type="number" min="0" step="1"
        style="width:64px;padding:5px;text-align:center" value="${Number(l.sizes?.[sz]) > 0 ? Number(l.sizes[sz]) : ''}"></td>`).join('')}</tr>`
  modal({
    title: tr("board.splitTitle","Size split — {v0}",{v0:job?.job_number || 'job'}),
    body: `<div class="dim" style="font-size:12.5px;margin-bottom:9px">
        This order covers ${lines.length} garments, so one combined grid cannot say which pieces belong to which style.
        Set each garment's own counts — this is what the purchase order buys and what the work ticket prints.</div>
      <div style="overflow:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr><th style="text-align:left;padding:6px 8px;font-size:11.5px" class="dim">${trh("board.garment","Garment")}</th>
          ${cols.map((sz) => `<th class="dim" style="padding:6px 4px;font-size:11.5px">${esc(sz)}</th>`).join('')}</tr></thead>
        <tbody>${lines.map(rowOf).join('')}</tbody></table></div>
      <div class="dim" style="font-size:12px;margin-top:9px" id="split-total"></div>`,
    footer: `<button class="btn ghost" data-close>${trh("board.cancel","Cancel")}</button><button class="btn" id="split-save">${trh("board.saveSplit","Save split")}</button>`,
    onMount: (bg) => {
      const read = () => lines.map((l, i) => {
        const style = $(`[data-garment="${i}"]`, bg)?.value?.trim() || l.garment || l.description || ''
        return {
          description: style,
          garment: style,
          sizes: Object.fromEntries($$(`[data-line="${i}"]`, bg)
            .map((inp) => [inp.dataset.size, Math.trunc(Number(inp.value) || 0)])
            .filter(([, n]) => n > 0)),
        }
      })
      const total = () => read().reduce((t, l) => t + Object.values(l.sizes).reduce((a, n) => a + n, 0), 0)
      const paint = () => { $('#split-total', bg).textContent = tr("board.splitTotal","{v0} pieces across {v1} garments",{v0:total(),v1:lines.length}) }
      $$('input[data-line]', bg).forEach((inp) => inp.addEventListener('input', paint))
      paint()
      $('#split-save', bg).onclick = async () => {
        const line_sizes = read()
        if (!total()) return toast(tr("board.zeroGarments","Every garment came to zero pieces — a job has to make something"), true)
        try {
          // rest несёт остальные поля формы (название, срок, заметки), чтобы исходное изменение не
          // потерялось. quantities исключаем, потому что его заменяет разбивка.
          const { quantities, ...keep } = rest || {}
          const saved = await api.put(`/api/jobs/${job.id}`, { ...keep, line_sizes })
          closeModal()
          toast(tr("board.splitSaved","Size split saved"))
          after?.(saved)
        } catch (e) { toast(e.message, true) }
      }
    },
  })
}

/* ---------- Подробности заказа ---------- */

export async function jobDetailView(id) {
  const nav = routeToken()
  const [j, roi] = await Promise.all([api.get(`/api/jobs/${id}`), api.get(`/api/roi/${id}`).catch(() => null)])
  if (!routeIsCurrent(nav)) return
  const STAGES = [['new', 'New'], ['art_approval', 'Art Approval'], ['prepress', 'Prepress'], ['production', 'Production'], ['qc', 'QC'], ['shipping', 'Shipping'], ['complete', 'Complete']]
  const statuses = j.statuses || [], next = j.next_step
  const grid = (() => { try { return JSON.parse(j.sizes || '{}') } catch { return {} } })()
  const sizes = sizeKeys(grid).map((s) => [s, grid[s]])
  const total = sizes.reduce((s, [, n]) => s + n, 0)
  // Формы и краски сохранены у заказов, поделённых до удаления прежнего инструмента. Только чтение: данные
  // по-прежнему участвуют в планировании загрузки и себестоимости, поэтому оставляем их видимыми.
  const sep = (() => { try { return j.separation ? JSON.parse(j.separation) : null } catch { return null } })()

  // Объясняем срок, а не просто отображаем дату. Расчётная дата позже
  // обещанной клиенту — самая полезная информация на странице.
  const sc = j.schedule || {}
  const slip = sc.slip || 0
  const sched = !sc.gated ? `<div class="schednote"><span class="dim">${trh("board.fixedDue","Fixed due date — not gated on art approval.")}</span></div>`
    : sc.projected ? `<div class="schednote ${slip > 0 ? 'risk' : ''}">
        <div><strong>${trph("board.turnaroundFromArt",j.turnaround_days,{"one":"{count} working day from art approval","other":"{count} working days from art approval"})}</strong></div>
        <div class="dim">${trh("board.projectedApproval","Proof isn't approved yet. Approve today and it lands on {date}",{date:fmtDate(sc.due)})}${slip > 0
          ? ` — <span style="color:var(--red)">${trph("board.scheduleSlip",slip,{"one":"{count} working day past the promised {date}","other":"{count} working days past the promised {date}"},{date:fmtDate(j.due_date)})}</span>` : ''}.</div>
      </div>`
    : !sc.approvedOn
      // Заказ перешёл дальше согласования макета без единой версии. Отсутствуют согласование и его
      // дата; прежде это отображалось как Art approved — рядом с 0 versions.
      ? `<div class="schednote"><div><strong>${trh("board.noApprovedProof","No approved proof on this job")}</strong></div>
        <div class="dim">${j.art?.length ? trh("board.noProofApproved","The proof has not been approved yet.") : trh("board.noProof","No proof has been uploaded.")} ${sc.due ? trh("board.dueOn","Due {v0}.",{v0:fmtDate(sc.due)}) : ''}</div></div>`
      : `<div class="schednote ok"><div><strong>${trh("board.approvedDate","Art approved {date}",{date:fmtDate(sc.approvedOn)})}</strong></div>
        <div class="dim">${trph("board.approvedTurnaround",j.turnaround_days,{"one":"{count} working day from approval → due {date}.","other":"{count} working days from approval → due {date}."},{date:fmtDate(sc.due)})}</div></div>`

  setPage(j.title, `<a class="btn ghost" href="#/work-order/job/${id}">${trh('order-workspace.entry','Order workspace')}</a><a class="btn ghost" href="#/production/jobs/${id}">${trh("board.productionTasks","Production tasks")}</a>${window.__me?.can_manage===false?'':`<a class="btn ghost" href="#/costing/jobs/${id}">${trh("board.jobMargin","Job margin")}</a>`}<button class="btn ghost" id="edit">${trh("board.edit","Edit")}</button><button class="btn" id="upload-btn">${trh("board.uploadArt","+ Upload art")}</button>`,
    `<a href="#/board">${trh("board.board","Board")}</a> /`)

  $('#view').innerHTML = `${next ? `<div class="next-step ${next.state}"><span>${trh("prod-extra.board.next","Next")}</span><strong>${esc(gateText(next.label))}</strong>
      ${next.fix ? `<a class="btn" id="next-do" href="${esc(next.href)}">${esc(gateText(next.fix))}</a>` : ''}</div>` : ''}<div class="cols">
    <div class="stack">
      <div class="card"><div class="card-b">
        <div class="row" style="margin-bottom:14px">
          <div><div class="mono">${esc(j.job_number)}</div>
            <div style="font-size:19px;font-weight:700;letter-spacing:-.3px;margin:2px 0 4px">${esc(j.title)}</div>
            <a class="muted" href="#/contacts/${j.contact_id}" style="font-size:13px">${esc(j.contact_name || '')}${j.company ? ` · ${esc(j.company)}` : ''} →</a></div>
          <div class="sp"></div>
          ${j.rush ? ("<span class=\"pill red\">" + trh("board.rushBadge","RUSH") + "</span>") : ''}
        </div>
        <div class="field" style="margin:0"><label for="stage">${trh("board.statuses","Status")}</label>
          <select class="input" id="stage">${statusOptions(STAGES.map(([key, label]) => ({ key, label:stageLabel(key,label) })), statuses, j)}</select>
          ${window.__me?.can_manage === false ? '' : `<a class="dim" href="#/job-statuses" style="font-size:12px;display:inline-block;margin-top:6px">${statuses.length ? trh("board.edit-statuses","Edit your statuses") : trh("board.add-statuses","Add your own statuses")} →</a>`}</div>
        ${sched}
      </div></div>

      <div class="card"><div class="card-h"><h3>${trh("board.artProofs","Art & Proofs")}</h3><div class="spacer"></div>
        <span class="dim" style="font-size:12px">${trph("board.versions",j.art.length,{"one":"{count} version","other":"{count} versions"})}</span><a class="btn ghost sm" href="#/jobs/${id}/mockup">${trh("board.mockupCreate","Create mockup")}</a></div>
        <div class="card-b" id="art-list">
          <div class="drop" id="drop">${trh("board.dropProof","Drop a new customer proof here or click to upload — PNG, JPG, WebP, SVG or PDF. A new version requires a new approval. Keep machine files in Prepared production files.")}</div>
          <input type="file" id="file" hidden accept="image/png,image/jpeg,image/webp,image/svg+xml,application/pdf">
          ${j.art.length ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px;margin-top:14px">
            ${j.art.map((a) => `<div class="card" style="background:var(--panel-2)">
              ${(a.mime || '').startsWith('image/') ? `<img class="art-thumb" src="${esc(a.url || `/uploads/${a.filename}`)}" alt="v${a.version}">`
                : `<div class="art-thumb" style="display:grid;place-items:center;font-size:26px">◈</div>`}
              <div style="padding:10px">
                <div class="row"><strong style="font-size:12.5px">v${a.version}</strong><div class="sp"></div>${pill(a.status)}${a.id!==j.art[0]?.id?("<span class=\"tag\">" + trh("board.superseded","Superseded") + "</span>"):''}</div>
                <div class="dim" style="font-size:11px;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.original_name || '')}</div>
                ${a.notes ? `<div class="muted" style="font-size:11.5px;margin-top:5px;font-style:italic">"${esc(a.notes)}"</div>` : ''}
                <div class="wrap-row" style="margin-top:8px">
                  ${/*
                        * Отклонённый макет раньше становился тупиком. После Request changes оставались лишь
                        * открытие и удаление: отправка зависела от draft, ссылка — от sent. Обычно загружается
                        * исправленная v2, но клиент может подтвердить v1 по телефону или ошибиться при
                        * отклонении на мобильном. Нельзя было повторно показать макет ни на одном экране.
                        * Сервер всегда разрешал оба действия, мешали только эти условия.
                        */''}
                  ${a.id===j.art[0]?.id && (a.status === 'draft' || a.status === 'rejected') ? `<button class="btn sm" data-send="${a.id}">${a.status === 'rejected' ? trh("board.sendAgain","Send it again") : trh("board.sendApproval","Send for approval")}</button>` : ''}
                  ${a.status !== 'draft' ? `<a class="btn ghost sm" href="${esc(a.share_url)}" target="_blank">${trh("board.proofLink","Proof link")}</a>` : ''}
                  ${a.id===j.art[0]?.id && a.status === 'sent' ? `<button class="btn ghost sm" data-decide="${a.id}" data-v="${a.version}">${trh("board.approvedByPhone","Approved by phone")}</button>` : ''}
                  <a class="btn ghost sm" href="${esc(a.url || `/uploads/${a.filename}`)}" target="_blank">${trh("board.open","Open")}</a>
                  <button class="btn ghost sm" data-delart="${a.id}" data-v="${a.version}" data-st="${a.status}">${trh("board.delete","Delete")}</button>
                </div>
              </div></div>`).join('')}</div>` : ''}
        </div>
      </div>

      <details id="job-advanced"${store.get('psc-job-advanced') === '1' ? ' open' : ''}>
        <summary class="fold-sum fold-bar">${trh("board.advanced","Advanced: production files & technical review")}</summary>
        <div style="margin-top:var(--sp-5)">
      <section id="art-production" class="card" aria-label="${trh("board.filesReviewAria","Production files and review")}"><div class="card-h"><h3>${trh("board.filesReview","Production files & review")}</h3></div><div class="card-b" role="status">${trh("board.reviewLoading","Loading file review…")}</div></section>
        </div>
      </details>

      <div class="card"><div class="card-h"><h3>${trh("board.jobDetails","Job Details")}</h3><div class="spacer"></div>
        <button class="btn ghost sm" id="print-ticket">${trh("board.workTicket","Work ticket")}</button></div><div class="card-b">
        <div class="grid2" style="gap:14px">
          ${[[trh("board.decoration","Decoration"), decorationLabel(j.decoration)], [trh("board.garment","Garment"), j.garment], [trh("board.dueDate","Due date"), fmtDate(j.due_date)], [trh("board.assignedTo","Assigned to"), j.assigned_to || '—']]
            .map(([k, v]) => `<div><div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px">${k}</div><div>${esc(v || '—')}</div></div>`).join('')}
        </div>
        ${sizes.length ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">${trph("board.sizeBreakdown",total,{"one":"Size breakdown — {count} piece","other":"Size breakdown — {count} pieces"})}</div>
          <div class="sizebar">${sizes.map(([s, n]) => `<div class="sizebox"><span>${esc(s)}</span><strong>${n}</strong></div>`).join('')}
            <div class="sizebox tot"><span>${trh("board.totalUpper","TOTAL")}</span><strong>${total}</strong></div></div>
        </div>` : ''}
        ${sep ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">${trph("board.screensCount",sep.screens,{"one":"Screens & inks — {count} screen","other":"Screens & inks — {count} screens"})} · ${esc(sep.mode === 'process' ? tr("board.simProcess","sim process") : tr("board.spotColor","spot color"))}</div>
          <div class="wrap-row">${(sep.inks || []).map((ink) => `<span class="inkchip"><span class="sw" style="background:${esc(ink.hex)}"></span>${esc(ink.name)}</span>`).join('')}
            ${sep.dark ? ("<span class=\"inkchip\"><span class=\"sw\" style=\"background:#f5f5f5\"></span>" + trh("board.underbase","underbase") + "</span>") : ''}</div>
        </div>` : ''}
        ${j.notes ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;margin-bottom:4px">${trh("board.notes","Notes")}</div>
          <div class="muted" style="font-size:13px;white-space:pre-wrap">${esc(j.notes)}</div></div>` : ''}
      </div></div>
    </div>

    <div class="stack">
      ${j.invoice_number ? `<div class="card"><div class="card-h"><h3>${trh("board.money","Money")}</h3></div><div class="card-b">
        <div class="row" style="justify-content:space-between;margin-bottom:7px">
          <a href="#/invoices/${j.invoice_id}" class="mono" style="color:var(--accent)">${esc(j.invoice_number)} →</a>${pill(j.invoice_status)}</div>
        <div class="row" style="justify-content:space-between"><span class="dim" style="font-size:12.5px">${trh("board.total","Total")}</span><strong>${money(j.amount_due)}</strong></div>
        <div class="row" style="justify-content:space-between"><span class="dim" style="font-size:12.5px">${trh("board.balance","Balance")}</span>
          <strong style="color:${j.amount_due - j.amount_paid > 0 ? 'var(--amber)' : 'var(--accent)'}">${money(j.amount_due - j.amount_paid)}</strong></div>
        ${j.estimate_number ? `<a href="#/estimates/${j.estimate_id}" class="dim" style="font-size:12px;display:block;margin-top:9px">${trh("board.fromEstimate","From {number}",{number:j.estimate_number})} →</a>` : ''}
      </div></div>` : ''}

      ${roi && roi.revenue ? (() => {
        const vc = { good: 'var(--accent)', warn: 'var(--amber)', bad: 'var(--red)' }[roi.verdict.level] || 'var(--txt-2)'
        const row = (k, v, sub) => `<div class="row" style="justify-content:space-between;margin-bottom:6px"><span class="dim" style="font-size:12.5px">${k}${sub ? ` <span style="opacity:.6">${sub}</span>` : ''}</span><span>${v}</span></div>`
        return `<div class="card"><div class="card-h"><h3>${trh("board.profitability","Profitability")}</h3><div class="spacer"></div>
          <span class="pill" style="background:${vc}22;color:${vc}">${enumHtml("margin",roi.verdict.label,roi.verdict.label)}</span></div>
          <div class="card-b">
            <div class="row" style="align-items:baseline;gap:10px;margin-bottom:12px">
              <div style="font-size:26px;font-weight:800;letter-spacing:-.5px;color:${vc}">${money(roi.profit)}</div>
              <div class="dim" style="font-size:13px">${trh("board.profitSmall","profit ·")} <strong style="color:${vc}">${roi.margin}%</strong> ${trh("board.margin","margin")}</div>
            </div>
            ${row(trh("board.revenue","Revenue"), money(roi.revenue))}
            ${row(trh("board.blanks","Blanks"), '−' + money(roi.breakdown.garment), ({ quoted:trh("board.quoted","from the quote"), live: trh("board.liveCost","live distributor cost"), yours: trh("board.yourPrice","your price"), catalog: trh("board.catalogEstimate","catalog estimate"), approximate: trh("board.approximateCost","approximate — blank not in your catalog"), default: trh("board.estimatedCost","estimated — blank not in your catalog") })[roi.blank_basis] || (roi.blank_matched ? trh("board.catalogEstimate","catalog estimate") : 'estimated'))}
            ${row(trh("board.labor","Labor"), '−' + money(roi.breakdown.labor), trh("board.pressTime","real press time"))}
            ${roi.breakdown.screens ? row(trh("board.screens","Screens"), '−' + money(roi.breakdown.screens)) : ''}
            <div style="border-top:1px solid var(--line);margin:8px 0 8px"></div>
            ${row(("<strong>" + trh("board.profit","Profit") + "</strong>"), `<strong style="color:${vc}">${money(roi.profit)}</strong>`)}
            ${roi.value_per_hour ? `<div class="dim" style="font-size:11.5px;margin-top:8px">${trh("board.pressEarnings","Earns {amount} per productive hour on the press.",{amount:money(roi.value_per_hour)})}</div>` : ''}
            <a class="btn ghost sm" href="#/roi" style="margin-top:12px;width:100%">${trh("board.seeJobs","See all jobs →")}</a>
          </div></div>`
      })() : ''}

      <div class="card"><div class="card-h"><h3>${trh("board.blankGarments","Blank garments")}</h3></div>
        <div class="card-b">
          <div class="stack" style="gap:8px">
            <button class="btn ghost sm" id="po-order" style="width:100%">${trh("board.reviewPO","Review purchase order")}</button>
            <a class="dim" href="/api/jobs/${id}/po?download=1" style="font-size:12px;text-align:center">${trh("board.downloadPOJson","Download the order as a data file (JSON)")}</a>
          </div>
        </div></div>

      <div class="card" id="po-recv-card" style="display:none"><div class="card-h"><h3>${trh("board.receivingBlanks","Blanks & Receiving")}</h3></div>
        <div class="card-b" id="po-recv-body"></div></div>

      <div class="card"><div class="card-h"><h3>${trh("board.history","History")}</h3></div><div class="card-b">
        ${j.activities.length ? `<div class="tl">${j.activities.map((a) => `<div class="tl-i ${a.type === 'stage' ? 'gray' : ''}">
          <div class="tx">${esc(a.description)}</div><div class="dt">${relTime(a.created_at)}</div></div>`).join('')}</div>`
          : ("<div class=\"dim\">" + trh("board.noHistory","No history yet.") + "</div>")}
      </div></div>

      <div class="card"><div class="card-b"><button class="btn danger sm" id="del" style="width:100%">${trh("board.deleteJob","Delete job")}</button></div></div>
    </div>
  </div>`

  mountArtProduction($('#art-production'), id, j)
  // Запоминаем настройку в браузере: мастерская, работающая с этими файлами, оставляет их открытыми, большинство их не открывает.
  $('#job-advanced')?.addEventListener('toggle', (ev) => store.set('psc-job-advanced', ev.target.open ? '1' : '0'))
  $('#po-order')?.addEventListener('click', () => openPO(id, j.job_number))
  loadReceiving(id)
  $('#print-ticket').onclick = () => window.open(j.ticket_url || `/p/ticket/${id}`, '_blank')
  // Два действия, о которых мастерская может пожалеть: запуск печати без согласования клиента и закрытие
  // заказа с задолженностью. Оба допустимы при телефонном согласовании или оплате с отсрочкой, но не
  // должны происходить при случайном выборе. Одно подтверждение, продолжение в один клик.
  const stageGuard = (stage) => {
    const order = STAGES.map(([k]) => k), was = order.indexOf(j.stage), to = order.indexOf(stage)
    const approved = (j.art || []).some((a) => a.status === 'approved') || !!sc.approvedOn
    const owed = j.invoice_id ? Math.round(((Number(j.amount_due) || 0) - (Number(j.amount_paid) || 0)) * 100) / 100 : 0
    if (to >= order.indexOf('production') && was < order.indexOf('production') && !approved)
      return [tr("board.noApproved","No approved proof yet"), (j.art || []).length
        ? tr("board.approveWarning","The customer has not approved the proof on this job. If they approved by phone or email, use “Approved by phone” on the proof first so it is on record. Move it to the press anyway?")
        : tr("board.noUploadWarning","Nothing has been uploaded for the customer to approve. Move it to the press anyway?"), tr("board.moveAnyway","Move it anyway")]
    if (stage === 'complete' && j.stage !== 'complete' && owed > 0)
      return [tr("board.jobNotPaid","This job is not paid yet"), tr("board.unpaidCompleteWarning","{v0} is still owed on its invoice. Mark the job complete anyway? The invoice stays open either way.",{v0:money(owed)}), tr("board.markComplete","Mark complete")]
    return null
  }
  // Выбор уже изменился до запуска обработчика. При отказе это хуже тихого бездействия: до
  // конца сеанса отображается стадия, которую сервер не принял. Перерисовка намеренно
  // вынесена за пределы catch, чтобы вернуть фактическое значение.
  $('#stage').onchange = (e) => {
    const choice = e.target.value, stage = stageOfChoice(choice, statuses, j.stage)
    const move = async () => {
      try { await saveJobStatus({ id, stage: j.stage }, choice); toast(tr("board.status-updated","Status updated")) }
      catch (err) { toast(err.message, true) }
      jobDetailView(id)
    }
    const ask = stageGuard(stage)
    if (!ask) return move()
    e.target.value = statusValue(j) // nothing has moved until they answer
    confirmModal(ask[0], ask[1], move, ask[2])
  }
  $('#edit').onclick = () => jobForm(j, () => jobDetailView(id))
  // Half of these fixes live on this very page, where a link back to it would do nothing at all.
  if ($('#next-do') && next.href === `#/jobs/${j.id}`) $('#next-do').onclick = (e) => {
    e.preventDefault()
    if (next.key === 'count') return $('#edit').click()
    if (next.key === 'blanks') return openPO(id, j.job_number)
    if (next.key === 'release') { const adv = $('#job-advanced'); adv.open = true; return adv.scrollIntoView({ block: 'start' }) }
    $('#art-list').scrollIntoView({ block: 'center' }); $('#art-list [data-send], #art-list [data-decide]')?.focus({ preventScroll: true })
  }

  const doUpload = async (file) => {
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    try {
      await api.post(`/api/jobs/${id}/art`, fd)
      toast(tr("board.uploaded","Uploaded {v0}",{v0:file.name}))
      jobDetailView(id)
    } catch (e) { toast(e.message, true) }
  }
  $('#file').onchange = (e) => doUpload(e.target.files[0])
  $('#upload-btn').onclick = () => $('#file').click()
  const drop = $('#drop')
  drop.onclick = () => $('#file').click()
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over') }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); doUpload(e.dataTransfer.files[0]) }

  // #art-list создаётся заново при каждом рендере, #view остаётся. Привязка к нему добавляла
  // слушателя при каждом рендере и дублировала письмо согласования клиенту.
  on($('#art-list'), '[data-send]', async (_e, t) => {
    t.disabled = true
    try {
      await api.post(`/api/art/${t.dataset.send}/send`)
      toast(tr("board.proofEmailed","Proof emailed to customer"))
      jobDetailView(id)
    } catch (e) { toast(e.message, true); t.disabled = false }
  })
  /*
   * Альтернативный выход из отклонения: клиент согласовал макет по телефону или ответом на письмо, а не кнопкой страницы. Так происходит примерно половина
   * согласований. Без этой возможности решение, принятое другим способом, не фиксировалось, заказ бесконечно оставался в art_approval. Маршрут уже существовал.
   */
  on($('#art-list'), '[data-decide]', (_e, t) => confirmModal(tr("board.recordVersion","Record approval of v{v0}?",{v0:t.dataset.v}),
    tr("board.phoneApprovalHint","Use this when the customer approved by phone or email instead of clicking Approve on the proof page. The job releases to prepress and the approval is logged against you."),
    async () => {
      try {
        await api.post(`/api/art/${t.dataset.decide}/decide`, { decision: 'approved', by: 'recorded by the shop' })
        toast(tr("board.approvalRecorded","Approval recorded"))
        jobDetailView(id)
      } catch (e) { toast(e.message, true) }
    }, tr("board.recordApproval","Record approval")))
  // Удаление макета из заказа. Прежде ошибочно загруженный к другому заказу макет нельзя было
  // убрать: страница и исходный файл продолжали открываться по отправленной ссылке, а
  // единственный маршрут удаления намеренно не позволял удалять макеты заказа.
  on($('#art-list'), '[data-delart]', (_e, t) => {
    const approved = t.dataset.st === 'approved'
    confirmModal(tr("board.deleteVersion","Delete proof v{v0}?",{v0:t.dataset.v}), approved
      ? tr("board.approvedDeleteWarning","This version was APPROVED by the customer. Deleting it revokes the link they were sent and removes the file; the approval stays in the job's activity log.")
      : tr("board.deleteProofWarning","The link the customer was sent stops working and the file is removed. This cannot be undone."),
      async () => {
        try {
          await api.del(`/api/jobs/${id}/art/${t.dataset.delart}`)
          toast(tr("board.proofDeleted","Proof deleted — the customer's link no longer works"))
          jobDetailView(id)
        } catch (e) { toast(e.message, true) }
      })
  })
  $('#del').onclick = () => confirmModal(tr("board.deleteJobQuestion","Delete job?"), tr("board.deleteJobDetail","{v0} and its art versions will be removed.",{v0:j.job_number}), async () => {
    await api.del(`/api/jobs/${id}`)
    toast(tr("board.jobDeleted","Job deleted"))
    go('/board')
  })
}

/**
 * Проверяем заказ поставщику и регистрируем заказ, уже подтверждённый им. Каталог пока не содержит точных
 * доступных для заказа идентификаторов размера и цвета; экран сам товары не заказывает.
 */
async function openPO(id, jobNumber) {
  let po
  try { po = await api.get(`/api/jobs/${id}/po`) } catch (e) { return toast(e.message, true) }
  const rows = (po.lines || []).map((l) => `<tr>
    <td>${esc(l.sku || l.style || '—')}</td><td>${esc(l.color || '—')}</td><td>${esc(l.size)}</td>
    <td class="num">${l.qty}</td><td class="num muted">${l.unit_cost != null ? money(l.unit_cost) : '—'}</td></tr>`).join('')
  const recorded = ['confirmed_manual','confirmed_supplier'].includes(po.placement_state)
  const confirmation = po.purchase_order?.manual_confirmation
  const uncertain = ['unknown','unverified_legacy','submitting'].includes(po.placement_state)
  const warn = (po.warnings || []).length
    ? `<div class="card-b" style="border:1px solid rgba(247,185,85,.4);border-radius:8px;background:rgba(247,185,85,.08);font-size:12px;margin-bottom:12px">⚠ ${po.warnings.map(esc).join('<br>⚠ ')}</div>` : ''
  modal({
    title: tr("board.purchaseOrderTitle","Purchase order — {v0}",{v0:jobNumber || po.job || ''}),
    wide: true,
    body: `${warn}
      <p class="dim" style="font-size:12.5px;margin-bottom:10px">${recorded
        ? `Supplier confirmation recorded${confirmation ? ` by ${esc(confirmation.recorded_by)} — ${esc(confirmation.supplier)}, reference ${esc(confirmation.reference)}` : ` — ${esc(po.purchase_order.order_id)}`}. Nothing new will be ordered.`
        : uncertain ? trh("board.placementWarning","Placement has not been verified in this software. Check the supplier order history first so you do not order the same garments twice. Record the existing supplier confirmation below.")
        : esc(po.submission_note)}</p>
      ${po.purchase_order ? ("<p class=\"dim\" style=\"font-size:12px\">" + trh("board.savedPOQuantity","These are the quantities on the saved PO. Later edits to the job do not change this record.") + "</p>") : ''}
      <table class="tbl"><thead><tr><th>${trh("board.skuStyle","SKU / Style")}</th><th>${trh("board.color","Color")}</th><th>${trh("board.size","Size")}</th><th class="num">${trh("board.quantity","Qty")}</th><th class="num">${trh("board.cost","Cost")}</th></tr></thead>
        <tbody>${rows || ("<tr><td colspan=\"5\" class=\"dim\">" + trh("board.noSizedLines","No sized lines on this job.") + "</td></tr>")}</tbody></table>
      <div class="row" style="justify-content:space-between;margin-top:12px;font-size:13px">
        <span class="dim">${trh("board.poUnits","{count} units",{count:po.total_units})}${po.color ? ` · ${esc(po.color)}` : ''}</span>
        <strong>${po.est_cost ? money(po.est_cost) + ' est.' : ''}</strong></div>
      ${recorded ? '' : `<div class="grid2" style="margin-top:16px"><div class="field"><label for="po-supplier">${trh("board.supplier","Supplier")}</label><input class="input" id="po-supplier" maxlength="100" value="${esc(po.supplier || '')}" placeholder="${trh("board.supplierName","Supplier name")}"></div><div class="field"><label for="po-reference">${trh("board.supplierReference","Supplier order / confirmation reference")}</label><input class="input" id="po-reference" maxlength="120" placeholder="${trh("board.supplierConfirmation","From the supplier confirmation")}"></div></div><label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="po-confirmed" style="width:auto"><span>${trh("board.supplierCheck","I checked the supplier confirmation and it matches these garments, colors, sizes and quantities.")}</span></label><p class="dim" style="font-size:12px;margin-top:8px">${trh("board.ackHint","Recording this acknowledgement does not place an order or receive any garments.")}</p>`}
      <div id="po-note" class="dim" role="status" style="font-size:12px;margin-top:10px"></div>`,
    footer: `<button class="btn ghost" data-close>${trh("board.close","Close")}</button><a class="btn ghost" href="/api/jobs/${id}/po?download=1">${trh("board.downloadPO","Download PO")}</a>${recorded || !po.lines?.length ? '' : ("<button class=\"btn\" id=\"po-confirm\">" + trh("board.recordSupplier","Record supplier confirmation") + "</button>")}`,
    onMount: (bg) => {
      const btn = $('#po-confirm', bg); if (!btn) return
      btn.onclick = async () => {
        if (!$('#po-confirmed',bg).checked) { $('#po-note',bg).textContent=tr("board.checkSupplierFirst","Check the supplier confirmation and acknowledge the quantities first."); return }
        btn.disabled = true; btn.textContent = tr("board.recording","Recording…")
        try {
          await api.post(`/api/jobs/${id}/po/manual`, {confirmed:true,supplier:$('#po-supplier',bg).value,reference:$('#po-reference',bg).value,review_key:po.review_key})
          toast(tr("board.supplierRecorded","Supplier confirmation recorded")); closeModal(); jobDetailView(id)
        } catch (e) { $('#po-note',bg).textContent=e.message; toast(e.message,true); btn.disabled=false; btn.textContent=tr("board.recordSupplier","Record supplier confirmation") }
      }
    },
  })
}


/* ---------- Приёмка заготовок ---------- */

async function loadReceiving(jobId) {
  const card = document.getElementById('po-recv-card'); if (!card) return
  let data
  try { data = await api.get(`/api/jobs/${jobId}/purchase-orders`) } catch { return }
  const pos = data.purchase_orders || []
  if (!pos.length) { card.style.display = 'none'; return }
  card.style.display = ''
  renderReceiving(jobId, pos)
}

function poStatusPill(po) {
  if (po.placement_state === 'unverified_legacy') return ("<span class=\"pill amber\">" + trh("board.placementUnknown","Placement unverified") + "</span>")
  if (po.placement_state === 'unknown' || po.placement_state === 'submitting') return ("<span class=\"pill amber\">" + trh("board.checkSupplier","Check supplier outcome") + "</span>")
  if (po.status === 'manual_required' || po.status === 'draft') return ("<span class=\"pill amber\">" + trh("board.awaitSupplier","Awaiting supplier confirmation") + "</span>")
  const map = { received: 'green', partial: 'amber', submitted: '', placed_manually: '', draft: '' }
  const label = po.status === 'placed_manually' ? tr("board.placedByHand","placed by hand") : po.status
  return `<span class="pill ${map[po.status] || ''}">${esc(label)}</span>`
}

function renderReceiving(jobId, pos) {
  const body = document.getElementById('po-recv-body'); if (!body) return
  body.innerHTML = pos.map((po) => {
    const shortLines = po.lines.filter((l) => l.short > 0)
    return `<div class="po-recv" data-po="${po.id}" style="border:1px solid var(--line);border-radius:8px;padding:11px;margin-bottom:10px">
      <div class="row" style="justify-content:space-between;align-items:center">
        <div><strong style="font-size:12.5px">${esc(po.po_number || 'PO')}</strong> ${poStatusPill(po)}</div>
        <div class="dim" style="font-size:12px">${trh("board.receivedRatio","Received {received}/{ordered}",{received:po.received,ordered:po.ordered})}${po.short > 0 ? ` · <span style="color:var(--amber)">${trh("board.shortCount","Short: {count}",{count:po.short})}</span>` : ''}</div>
      </div>
      ${shortLines.length ? `<div class="dim" style="font-size:11.5px;margin-top:5px">${trh("board.shortPrefix","Short:")} ${shortLines.map((l) => `${l.short} ${esc(l.size)}`).join(', ')}</div>` : ''}
      ${po.status === 'closed'
        // У closed прежде не было ни одной кнопки, а Short-close находится в девяти
        // пикселях от Receive: случайный клик обычен, как и поставщик, который
        // через неделю отправляет отменённый остаток. Повторное открытие
        // возвращает заказ в предыдущее состояние, как сделал бы /receive, но
        // в интерфейсе до этого не было доступа к нему.
        ? `<div class="dim" style="font-size:11.5px;margin-top:7px">${icon('check', 'ico ico-inline')} ${trh("board.shortClosedCount","Short-closed — {count} never arrived",{count:po.short})}</div>
           <button class="btn ghost sm" data-reopenpo="${po.id}" style="margin-top:7px">${trh("board.reopenOrder","Reopen order")}</button>`
        : po.fully_received
          // Полная приёмка раньше была необратимой веткой. Диалог подставляет весь
          // ожидаемый остаток, один клик регистрирует его полностью. Затем не было кнопки
          // повторного открытия, Short-close возвращал 409 po_fully_received,
          // повторная отправка — already:true, DELETE отсутствует. Сервер всегда
          // поддерживал исправление; добавляем доступный элемент.
          ? `<div class="dim" style="font-size:11.5px;margin-top:7px">${icon('check', 'ico ico-inline')} ${trh("board.fullyReceived","Fully received")}</div>
             <button class="btn ghost sm" data-recv="${po.id}" style="margin-top:7px">${trh("board.correctReceipt","Correct receipt")}</button>`
          // Досрочное закрытие нужно, если поставщик отменил остаток. Раньше для снятия задолженности
          // приходилось регистрировать заготовки, которые никогда не поступали.
          : `<button class="btn ghost sm" data-recv="${po.id}" style="margin-top:9px">${trh("board.receiveBlanks","Receive blanks")}</button>
             <button class="btn ghost sm" data-closepo="${po.id}" style="margin-top:9px">${trh("board.shortClose","Short-close")}</button>`}
    </div>`
  }).join('')
  body.querySelectorAll('[data-recv]').forEach((b) => {
    b.addEventListener('click', () => { const po = pos.find((x) => String(x.id) === b.dataset.recv); if (po) openReceive(jobId, po) })
  })
  body.querySelectorAll('[data-reopenpo]').forEach((b) => {
    b.addEventListener('click', async () => {
      if (b.disabled) return
      b.disabled = true
      try {
        await api.post(`/api/purchase-orders/${b.dataset.reopenpo}/reopen`, {})
        toast(tr("board.reopened","Order reopened — you can receive the balance or short-close it again"))
        jobDetailView(jobId)
      } catch (e) { b.disabled = false; toast(e.message, true) }
    })
  })
  body.querySelectorAll('[data-closepo]').forEach((b) => {
    b.addEventListener('click', () => confirmModal(tr("board.shortCloseQuestion","Short-close this order?"),
      tr("board.shortCloseHint","The outstanding pieces are recorded as never arriving. The order stays on the job so the shortage is still visible, and the job can then be closed or deleted."),
      async () => {
        try {
          await api.post(`/api/purchase-orders/${b.dataset.closepo}/close`, {})
          toast(tr("board.shortClosed","Order short-closed"))
          jobDetailView(jobId)
        } catch (e) { toast(e.message, true) }
      }))
  })
}

/** Сетка приёмки по размеру: вводим фактически прибывшее количество каждого размера. */
function openReceive(jobId, po) {
  const rows = po.lines.map((l) => `<tr>
    <td>${esc([l.style, l.color].filter(Boolean).join(' ') || l.sku || '—')}</td>
    <td>${esc(l.size)}</td>
    <td class="num">${l.qty_ordered}</td>
    <td class="num">${l.qty_received}</td>
    <td class="num" style="color:${l.short > 0 ? 'var(--amber)' : 'var(--txt-3)'}">${l.short}</td>
    <td><input class="input" type="number" min="-${l.qty_received}" max="${l.short}" value="${l.short}" data-line="${l.id}" aria-label="${trh("board.receivedAria","Received, {model} size {size}",{model:[l.style,l.color].filter(Boolean).join(' ')||l.sku||'—',size:l.size})}" style="width:70px;text-align:right"></td>
  </tr>`).join('')
  modal({
    title: po.fully_received ? tr("board.correctReceiptTitle","Correct receipt — {v0}",{v0:po.po_number || ''}) : tr("board.receiveTitle","Receive blanks — {v0}",{v0:po.po_number || ''}),
    wide: true,
    body: `<p class="dim" style="font-size:12.5px;margin-bottom:10px">${trh("board.receiveHint","Enter how many of each size actually arrived. Defaults to the outstanding count; lower it when a box comes up short.")} <strong>${trh("board.undoReceipt","To undo a receipt entered by mistake, enter a negative number")}</strong> ${trh("board.undoReceiptExample","— −40 takes 40 back off what is recorded as received.")}</p>
      <table class="tbl"><thead><tr><th>${trh("board.blank","Blank")}</th><th>${trh("board.size","Size")}</th><th class="num">${trh("board.ordered","Ordered")}</th><th class="num">${trh("board.received","Received")}</th><th class="num">${trh("board.short","Short")}</th><th>${trh("board.receivingNow","Receiving now")}</th></tr></thead>
        <tbody>${rows}</tbody></table>
      <div id="recv-note" class="dim" style="font-size:12px;margin-top:10px"></div>`,
    footer: `<button class="btn ghost" data-close>${trh("board.cancel","Cancel")}</button><button class="btn" id="recv-save">${trh("board.receive","Receive")}</button>`,
    onMount: (bg) => {
      const save = $('#recv-save', bg)
      save.onclick = async () => {
        // Обработчик отправки закупочного заказа выше блокирует кнопку по той же причине, а этот
        // прежде не блокировал. Двойной клик отправлял доставку дважды; приёмка суммируется,
        // и повторная операция незаметно закрывала реальную недостачу.
        if (save.disabled) return
        const receipts = [...bg.querySelectorAll('input[data-line]')]
          .map((i) => ({ line_id: Number(i.dataset.line), qty: Number(i.value) || 0 }))
          // Проверка > 0 отбрасывала каждую корректировку при отправке. Отрицательное значение в поле превращалось в
          // пустой массив receipts, и мастерская получала требование ввести хотя бы одно количество.
          .filter((r) => r.qty !== 0)
        if (!receipts.length) { $('#recv-note', bg).textContent = tr("board.receiptQuantityRequired","Enter at least one quantity, or a negative number to take back a receipt."); return }
        const post = async (confirm) => {
          const updated = await api.post(`/api/purchase-orders/${po.id}/receive`, confirm ? { receipts, confirm: true } : { receipts })
          toast(updated.fully_received ? tr("board.allReceived","All blanks received") : `Received — ${updated.received}/${updated.ordered}${updated.short ? tr("board.remainingShort",", {v0} still short",{v0:updated.short}) : ''}`)
          closeModal(); loadReceiving(jobId)
        }
        save.disabled = true
        const label = save.textContent
        save.textContent = tr("board.receiving","Receiving…")
        try {
          await post(false)
        } catch (e) {
          // Сервер отклоняет одинаковую приёмку в течение двух минут вместо тихого удвоения. Это повод
          // уточнить, а не тупик: спрашиваем и регистрируем при подтверждении. Код читаем из
          // разобранного тела ответа, как при подтверждении повторного платежа.
          if (e.data?.code === 'duplicate_receipt') {
            save.disabled = false; save.textContent = label
            confirmModal(tr("board.receiptAgain","Record this delivery again?"), e.message,
              async () => { try { await post(true) } catch (e2) { toast(e2.message, true) } })
            return
          }
          $('#recv-note', bg).textContent = e.message
        } finally {
          if (save.isConnected) { save.disabled = false; save.textContent = label }
        }
      }
    },
  })
}
