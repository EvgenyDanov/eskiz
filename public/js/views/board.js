import { api, store, $, $$, el, esc, icon, money, fmtDate, relTime, pill, setPage, empty, toast, undoable, go, on, modal, closeModal, confirmModal, formData, dueClass, dueLabel, daysOut, initials, onceClick, routeToken, routeIsCurrent } from '../core.js'
import { SIZES, sizeSummary, sizeKeys } from '../shared/pricing.js'
import { contactForm } from './contacts.js'
import { mountArtProduction } from '../art-production.js'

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
  return list.map((d) => `<option ${d === (cur || 'Screen Print') ? 'selected' : ''}>${esc(d)}</option>`).join('')
}

const boardState = { filter: 'all', assignee: 'all' }

export async function boardView() {
  setPage('Job Board', `<a class="btn ghost" href="#/calendar">Calendar</a><button class="btn primary" id="new-job">+ New job</button>`)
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
  const d = await api.get(`/api/board?filter=${boardState.filter}&assignee=${encodeURIComponent(boardState.assignee)}`)
  // Пользователь покинул доску во время запроса (обновление и клик по меню). Перерисовка
  // теперь перекрыла бы следующий экран и дала ошибку на #new-job.
  if (!routeIsCurrent(nav)) return

  const chip = (k, label, n) => `<button type="button" data-f="${k}" class="${boardState.filter === k ? 'on' : ''}" aria-pressed="${boardState.filter === k}">${label}${n != null ? ` <span>${n}</span>` : ''}</button>`

  $('#view').innerHTML = `<div class="boardbar">
      <div class="tabs" id="bfilter" role="group" aria-label="Filter the board">
        ${chip('all', 'All', d.counts.all)}${chip('week', 'This week')}${chip('rush', 'Rush', d.counts.rush)}
        ${chip('late', 'Late', d.counts.late)}${chip('unpaid', 'Unpaid', d.counts.unpaid)}
      </div>
      <select class="input" id="bassign" aria-label="Show jobs assigned to" style="max-width:170px">
        <option value="all">Everyone</option>
        ${d.assignees.map((a) => `<option ${a === boardState.assignee ? 'selected' : ''}>${esc(a)}</option>`).join('')}
      </select>
      <div class="sp"></div>
      <span class="dim" style="font-size:12px">${d.columns.reduce((t, c) => t + c.pieces, 0)} pieces on the floor</span>
    </div>
    <div class="board" id="board">
    ${d.columns.map((c) => `<div class="col" data-stage="${c.key}">
      <div class="col-h"><div class="bar" style="background:${STAGE_COLOR[c.key]}"></div>
        <div class="nm">${esc(c.label)}</div>
        ${c.pieces ? `<span class="pcs" title="${c.pieces} pieces in this stage">${c.pieces >= 1000 ? `${(c.pieces / 1000).toFixed(1)}k` : c.pieces} pc</span>` : ''}
        <div class="ct">${c.jobs.length}</div></div>
      <div class="col-b" data-drop="${c.key}">${c.jobs.map(card).join('') || '<div class="col-empty">Drop a job here</div>'}</div>
    </div>`).join('')}
  </div>`

  on($('#bfilter'), '[data-f]', (_e, t) => { boardState.filter = t.dataset.f; boardView() })
  $('#bassign').onchange = (e) => { boardState.assignee = e.target.value; boardView() }
  if (keep) { const back = $(keep); if (back) { back.focus?.(); back.scrollIntoView?.({ block: 'nearest' }) } }

  wireDnd()
  on($('#board'), '.jcard', (e, t) => {
    if (dragEndedAt && Date.now() - dragEndedAt < 250) return // Перетаскивание, а не клик.
    if (!e.target.closest('[data-nodrag]')) go(`/jobs/${t.dataset.id}`)
  })
  $('#new-job').onclick = () => jobForm(null, boardView)
  if (new URLSearchParams(location.hash.split('?')[1] || '').get('new')) { history.replaceState(null, '', location.hash.split('?')[0]); jobForm(null, boardView) }
}

function card(j) {
  const late = daysOut(j.due_date) < 0
  const artPill = j.art_status === 'sent' ? '<span class="pill amber">proof sent</span>'
    : j.art_status === 'approved' ? '<span class="pill green">art ok</span>'
    : j.art_status === 'rejected' ? '<span class="pill red">changes</span>'
    : j.art_count ? '<span class="pill gray">art</span>' : ''
  return `<div class="jcard ${j.rush ? 'rush' : ''}" data-id="${j.id}">
    ${j.rush ? '<div class="rushb">RUSH</div>' : ''}
    <div class="jn">${esc(j.job_number)}</div>
    <div class="ti">${esc(j.title)}</div>
    <div class="cn">${esc(j.contact_name || '—')}</div>
    ${j.pieces ? `<div class="jpc"><strong>${j.pieces}</strong> pc${j.garment ? ` · ${esc(String(j.garment).split('—')[0].trim())}` : ''}</div>` : ''}
    <div class="ft">
      <span class="due ${dueClass(j.due_date)}">${late ? `${icon('alert', 'ico ico-inline')} ` : ''}${esc(dueLabel(j.due_date))}</span>
      <div class="sp"></div>
      ${artPill}
      ${j.invoice_status === 'paid' ? '<span class="pill green">paid</span>' : j.invoice_status === 'partial' ? '<span class="pill blue">part</span>' : j.invoice_status ? '<span class="pill gray">unpaid</span>' : ''}
      ${j.assigned_to ? `<span class="jassign">${esc(j.assigned_to)}</span>` : ''}
    </div>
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
    if (!card || e.button !== 0) return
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
      .then(() => { if (stage === 'complete') boardView() })
      .catch((err) => { toast(err.message, true); boardView() })
    undoable(`Moved to ${col.querySelector('.nm').textContent}`, {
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
  else if (!n && body && !hint) body.insertAdjacentHTML('beforeend', '<div class="col-empty">Drop a job here</div>')
})

/* ---------- Форма заказа ---------- */

export async function jobForm(job, after) {
  const { contacts } = await api.get('/api/contacts')
  // В заказе поставщику закупается конкретная модель одежды. У созданного прямо на доске заказа
  // не было поля модели, поэтому закупочный заказ не получал SKU и себестоимость и не мог
  // быть отправлен. datalist использует собственный каталог мастерской. Артикул модели
  // должен оставаться до первого длинного тире: его читает costFor().
  const { garments = [] } = await api.get('/api/products').catch(() => ({ garments: [] }))
  modal({
    title: job ? `Edit ${job.job_number}` : 'New job',
    body: `<div class="field"><label>Customer *</label>${job || contacts.length
        ? `<select class="input" name="contact_id" ${job ? 'disabled' : ''}>
            ${job ? '' : '<option value="">Choose a customer…</option>'}
            ${contacts.map((c) => `<option value="${c.id}" ${c.id === job?.contact_id ? 'selected' : ''}>${esc(c.name)}${c.company ? ` — ${esc(c.company)}` : ''}</option>`).join('')}</select>`
        : `<div class="dim" style="font-size:13px">No customers yet — every job belongs to one.</div>
          <button class="btn ghost sm" id="add-contact" style="margin-top:7px">+ Add your first customer</button>`}</div>
      <div class="field"><label>Job title *</label><input class="input" name="title" value="${esc(job?.title || '')}" placeholder="200 tees — 2 color front"></div>
      <div class="grid2">
        <div class="field"><label>Decoration</label><select class="input" name="decoration">
          ${decoOptions(job?.decoration)}</select></div>
        <div class="field"><label>Quantities</label><input class="input" name="quantities" value="${esc(job?.quantities || '')}" placeholder="24 S / 60 M / 80 L / 36 XL"></div>
      </div>
      <div class="field"><label>Garment</label>
        <input class="input" name="garment" list="garment-styles" value="${esc(job?.garment || '')}"
               placeholder="Gildan 5000 Heavy Cotton Tee — Black">
        <datalist id="garment-styles">${garments.map((g) => `<option value="${esc([g.brand, g.style, g.name].filter(Boolean).join(' '))}">`).join('')}</datalist>
        <div class="dim" style="font-size:11.5px;margin-top:4px">What the purchase order buys. Keep the style number first.</div></div>
      <div class="grid2">
        <div class="field"><label>Due date</label><input class="input" name="due_date" type="date" value="${esc(job?.due_date || '')}"></div>
        <div class="field"><label>Assigned to</label><input class="input" name="assigned_to" value="${esc(job?.assigned_to || '')}" placeholder="Press 1 / Marco"></div>
      </div>
      <div class="field"><label for="job-shipping-address">Shipping address</label><textarea class="input" id="job-shipping-address" name="shipping_address" rows="4" maxlength="600">${esc(job?.shipping_address || '')}</textarea>
        <div class="dim" style="font-size:12px;margin-top:4px">Up to 8 lines. Prints on the packing slip. Saved for this job; invoice addresses are edited separately.</div></div>
      <div class="field"><label>Notes</label><textarea class="input" name="notes" placeholder="Ink colors, placement, packing…">${esc(job?.notes || '')}</textarea></div>
      <label class="row" style="gap:7px;cursor:pointer"><input type="checkbox" name="rush" ${job?.rush ? 'checked' : ''}> <span style="font-size:13px">Rush job</span></label>`,
    footer: `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="save">${job ? 'Save' : 'Create job'}</button>`,
    onMount: (bg) => {
      if (!job) $('[name="contact_id"]', bg)?.addEventListener('change', event => {
        const contact = contacts.find(c => c.id === +event.target.value)
        $('#job-shipping-address', bg).value = contact?.shipping_address || contact?.billing_address || ''
      })
      // Форма клиента закрывает этот диалог; после её сохранения повторно открываем форму
      // заказа, которая загрузит контакты, включая только что созданного клиента.
      $('#add-contact', bg)?.addEventListener('click', () => contactForm(null, () => jobForm(job, after)))
      onceClick($('#save', bg), job ? 'Saving…' : 'Creating…', async () => {
        const d = formData(bg)
        if (!d.title?.trim()) return toast('Job title is required', true)
        if (!job && !d.contact_id) return toast(contacts.length ? 'Choose a customer for this job first' : 'Add a customer first', true)
        if (job) d.contact_id = job.contact_id
        try {
          const saved = job ? await api.put(`/api/jobs/${job.id}`, d) : await api.post('/api/jobs', d)
          closeModal()
          toast(job ? 'Job saved' : `Job ${saved.job_number} created`)
          after?.(saved)
        } catch (e) {
          // Общие 24 S / 60 M невозможно восстановить по двум моделям, а предположение отнесло бы
          // количество не к той одежде в реальном заказе поставщику. Сервер отклоняет такую запись и
          // возвращает разбивку по моделям. Совет редактировать предложение не работает после
          // выставления счёта, а это обычная ситуация. Поэтому этот экран действительно позволяет
          // исправить данные, а не отправляет пользователя в недоступную форму.
          if (e.data?.code === 'multi_garment_quantities') return splitForm(job, e.data.lines || [], d, after)
          toast(e.message, true)
        }
      })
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
        value="${esc(l.garment || l.description || '')}" placeholder="Gildan 5000 Heavy Cotton"
        style="width:190px;padding:5px;font-size:12.5px"></td>
      ${cols.map((sz) => `<td style="padding:4px"><input class="input" data-line="${i}" data-size="${esc(sz)}" type="number" min="0" step="1"
        style="width:64px;padding:5px;text-align:center" value="${Number(l.sizes?.[sz]) > 0 ? Number(l.sizes[sz]) : ''}"></td>`).join('')}</tr>`
  modal({
    title: `Size split — ${job?.job_number || 'job'}`,
    body: `<div class="dim" style="font-size:12.5px;margin-bottom:9px">
        This order covers ${lines.length} garments, so one combined grid cannot say which pieces belong to which style.
        Set each garment's own counts — this is what the purchase order buys and what the work ticket prints.</div>
      <div style="overflow:auto"><table style="width:100%;border-collapse:collapse">
        <thead><tr><th style="text-align:left;padding:6px 8px;font-size:11.5px" class="dim">Garment</th>
          ${cols.map((sz) => `<th class="dim" style="padding:6px 4px;font-size:11.5px">${esc(sz)}</th>`).join('')}</tr></thead>
        <tbody>${lines.map(rowOf).join('')}</tbody></table></div>
      <div class="dim" style="font-size:12px;margin-top:9px" id="split-total"></div>`,
    footer: `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="split-save">Save split</button>`,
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
      const paint = () => { $('#split-total', bg).textContent = `${total()} pieces across ${lines.length} garments` }
      $$('input[data-line]', bg).forEach((inp) => inp.addEventListener('input', paint))
      paint()
      $('#split-save', bg).onclick = async () => {
        const line_sizes = read()
        if (!total()) return toast('Every garment came to zero pieces — a job has to make something', true)
        try {
          // rest несёт остальные поля формы (название, срок, заметки), чтобы исходное изменение не
          // потерялось. quantities исключаем, потому что его заменяет разбивка.
          const { quantities, ...keep } = rest || {}
          const saved = await api.put(`/api/jobs/${job.id}`, { ...keep, line_sizes })
          closeModal()
          toast('Size split saved')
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
  const sched = !sc.gated ? `<div class="schednote"><span class="dim">Fixed due date — not gated on art approval.</span></div>`
    : sc.projected ? `<div class="schednote ${slip > 0 ? 'risk' : ''}">
        <div><strong>${j.turnaround_days} working days from art approval</strong></div>
        <div class="dim">Proof isn't approved yet. Approve today and it lands <strong style="color:var(--amber)">${fmtDate(sc.due)}</strong>${slip > 0
          ? ` — <span style="color:var(--red)">${slip} working day${slip === 1 ? '' : 's'} past the promised ${fmtDate(j.due_date)}</span>` : ''}.</div>
      </div>`
    : !sc.approvedOn
      // Заказ перешёл дальше согласования макета без единой версии. Отсутствуют согласование и его
      // дата; прежде это отображалось как Art approved — рядом с 0 versions.
      ? `<div class="schednote"><div><strong>No approved proof on this job</strong></div>
        <div class="dim">${j.art?.length ? 'The proof has not been approved yet.' : 'No proof has been uploaded.'} ${sc.due ? `Due ${fmtDate(sc.due)}.` : ''}</div></div>`
      : `<div class="schednote ok"><div><strong>Art approved ${fmtDate(sc.approvedOn)}</strong></div>
        <div class="dim">${j.turnaround_days} working days from approval → due ${fmtDate(sc.due)}.</div></div>`

  setPage(j.title, `<a class="btn ghost" href="#/production/jobs/${id}">Production tasks</a>${window.__me?.can_manage===false?'':`<a class="btn ghost" href="#/costing/jobs/${id}">Job margin</a>`}<button class="btn ghost" id="edit">Edit</button><button class="btn" id="upload-btn">+ Upload art</button>`,
    `<a href="#/board">Board</a> /`)

  $('#view').innerHTML = `<div class="cols">
    <div class="stack">
      <div class="card"><div class="card-b">
        <div class="row" style="margin-bottom:14px">
          <div><div class="mono">${esc(j.job_number)}</div>
            <div style="font-size:19px;font-weight:700;letter-spacing:-.3px;margin:2px 0 4px">${esc(j.title)}</div>
            <a class="muted" href="#/contacts/${j.contact_id}" style="font-size:13px">${esc(j.contact_name || '')}${j.company ? ` · ${esc(j.company)}` : ''} →</a></div>
          <div class="sp"></div>
          ${j.rush ? '<span class="pill red">RUSH</span>' : ''}
        </div>
        <div class="field" style="margin:0"><label>Stage</label>
          <select class="input" id="stage">${STAGES.map(([k, l]) => `<option value="${k}" ${j.stage === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${sched}
      </div></div>

      <div class="card"><div class="card-h"><h3>Art & Proofs</h3><div class="spacer"></div>
        <span class="dim" style="font-size:12px">${j.art.length} version${j.art.length === 1 ? '' : 's'}</span><a class="btn ghost sm" href="#/jobs/${id}/mockup">Create mockup</a></div>
        <div class="card-b" id="art-list">
          <div class="drop" id="drop">Drop a new customer proof here or click to upload — PNG, JPG, WebP, SVG or PDF. A new version requires a new approval. Keep machine files in Prepared production files.</div>
          <input type="file" id="file" hidden accept="image/png,image/jpeg,image/webp,image/svg+xml,application/pdf">
          ${j.art.length ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px;margin-top:14px">
            ${j.art.map((a) => `<div class="card" style="background:var(--panel-2)">
              ${(a.mime || '').startsWith('image/') ? `<img class="art-thumb" src="${esc(a.url || `/uploads/${a.filename}`)}" alt="v${a.version}">`
                : `<div class="art-thumb" style="display:grid;place-items:center;font-size:26px">◈</div>`}
              <div style="padding:10px">
                <div class="row"><strong style="font-size:12.5px">v${a.version}</strong><div class="sp"></div>${pill(a.status)}${a.id!==j.art[0]?.id?'<span class="tag">Superseded</span>':''}</div>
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
                  ${a.id===j.art[0]?.id && (a.status === 'draft' || a.status === 'rejected') ? `<button class="btn sm" data-send="${a.id}">${a.status === 'rejected' ? 'Send it again' : 'Send for approval'}</button>` : ''}
                  ${a.status !== 'draft' ? `<a class="btn ghost sm" href="${esc(a.share_url)}" target="_blank">Proof link</a>` : ''}
                  ${a.id===j.art[0]?.id && a.status === 'sent' ? `<button class="btn ghost sm" data-decide="${a.id}" data-v="${a.version}">Approved by phone</button>` : ''}
                  <a class="btn ghost sm" href="${esc(a.url || `/uploads/${a.filename}`)}" target="_blank">Open</a>
                  <button class="btn ghost sm" data-delart="${a.id}" data-v="${a.version}" data-st="${a.status}">Delete</button>
                </div>
              </div></div>`).join('')}</div>` : ''}
        </div>
      </div>

      <details id="job-advanced"${store.get('psc-job-advanced') === '1' ? ' open' : ''}>
        <summary class="fold-sum fold-bar">Advanced: production files &amp; technical review</summary>
        <div style="margin-top:var(--sp-5)">
      <section id="art-production" class="card" aria-label="Production files and review"><div class="card-h"><h3>Production files & review</h3></div><div class="card-b" role="status">Loading file review…</div></section>
        </div>
      </details>

      <div class="card"><div class="card-h"><h3>Job Details</h3><div class="spacer"></div>
        <button class="btn ghost sm" id="print-ticket">Work ticket</button></div><div class="card-b">
        <div class="grid2" style="gap:14px">
          ${[['Decoration', j.decoration], ['Garment', j.garment], ['Due date', fmtDate(j.due_date)], ['Assigned to', j.assigned_to || '—']]
            .map(([k, v]) => `<div><div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px">${k}</div><div>${esc(v || '—')}</div></div>`).join('')}
        </div>
        ${sizes.length ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">Size breakdown — ${total} pieces</div>
          <div class="sizebar">${sizes.map(([s, n]) => `<div class="sizebox"><span>${esc(s)}</span><strong>${n}</strong></div>`).join('')}
            <div class="sizebox tot"><span>TOTAL</span><strong>${total}</strong></div></div>
        </div>` : ''}
        ${sep ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;margin-bottom:7px">Screens &amp; inks — ${sep.screens} screen${sep.screens === 1 ? '' : 's'} · ${esc(sep.mode === 'process' ? 'sim process' : 'spot color')}</div>
          <div class="wrap-row">${(sep.inks || []).map((ink) => `<span class="inkchip"><span class="sw" style="background:${esc(ink.hex)}"></span>${esc(ink.name)}</span>`).join('')}
            ${sep.dark ? '<span class="inkchip"><span class="sw" style="background:#f5f5f5"></span>underbase</span>' : ''}</div>
        </div>` : ''}
        ${j.notes ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;margin-bottom:4px">Notes</div>
          <div class="muted" style="font-size:13px;white-space:pre-wrap">${esc(j.notes)}</div></div>` : ''}
      </div></div>
    </div>

    <div class="stack">
      ${j.invoice_number ? `<div class="card"><div class="card-h"><h3>Money</h3></div><div class="card-b">
        <div class="row" style="justify-content:space-between;margin-bottom:7px">
          <a href="#/invoices/${j.invoice_id}" class="mono" style="color:var(--accent)">${esc(j.invoice_number)} →</a>${pill(j.invoice_status)}</div>
        <div class="row" style="justify-content:space-between"><span class="dim" style="font-size:12.5px">Total</span><strong>${money(j.amount_due)}</strong></div>
        <div class="row" style="justify-content:space-between"><span class="dim" style="font-size:12.5px">Balance</span>
          <strong style="color:${j.amount_due - j.amount_paid > 0 ? 'var(--amber)' : 'var(--accent)'}">${money(j.amount_due - j.amount_paid)}</strong></div>
        ${j.estimate_number ? `<a href="#/estimates/${j.estimate_id}" class="dim" style="font-size:12px;display:block;margin-top:9px">From ${esc(j.estimate_number)} →</a>` : ''}
      </div></div>` : ''}

      ${roi && roi.revenue ? (() => {
        const vc = { good: 'var(--accent)', warn: 'var(--amber)', bad: 'var(--red)' }[roi.verdict.level] || 'var(--txt-2)'
        const row = (k, v, sub) => `<div class="row" style="justify-content:space-between;margin-bottom:6px"><span class="dim" style="font-size:12.5px">${k}${sub ? ` <span style="opacity:.6">${sub}</span>` : ''}</span><span>${v}</span></div>`
        return `<div class="card"><div class="card-h"><h3>Profitability</h3><div class="spacer"></div>
          <span class="pill" style="background:${vc}22;color:${vc}">${esc(roi.verdict.label)}</span></div>
          <div class="card-b">
            <div class="row" style="align-items:baseline;gap:10px;margin-bottom:12px">
              <div style="font-size:26px;font-weight:800;letter-spacing:-.5px;color:${vc}">${money(roi.profit)}</div>
              <div class="dim" style="font-size:13px">profit · <strong style="color:${vc}">${roi.margin}%</strong> margin</div>
            </div>
            ${row('Revenue', money(roi.revenue))}
            ${row('Blanks', '−' + money(roi.breakdown.garment), ({ live: 'live distributor cost', yours: 'your price', catalog: 'catalog estimate', approximate: 'approximate — blank not in your catalog', default: 'estimated — blank not in your catalog' })[roi.blank_basis] || (roi.blank_matched ? 'catalog estimate' : 'estimated'))}
            ${row('Labor', '−' + money(roi.breakdown.labor), 'real press time')}
            ${roi.breakdown.screens ? row('Screens', '−' + money(roi.breakdown.screens)) : ''}
            <div style="border-top:1px solid var(--line);margin:8px 0 8px"></div>
            ${row('<strong>Profit</strong>', `<strong style="color:${vc}">${money(roi.profit)}</strong>`)}
            ${roi.value_per_hour ? `<div class="dim" style="font-size:11.5px;margin-top:8px">Earns <strong style="color:var(--txt-2)">${money(roi.value_per_hour)}/productive hour</strong> on the press.</div>` : ''}
            <a class="btn ghost sm" href="#/roi" style="margin-top:12px;width:100%">See all jobs →</a>
          </div></div>`
      })() : ''}

      <div class="card"><div class="card-h"><h3>Blank garments</h3></div>
        <div class="card-b">
          <div class="stack" style="gap:8px">
            <button class="btn ghost sm" id="po-order" style="width:100%">Review purchase order</button>
            <a class="dim" href="/api/jobs/${id}/po?download=1" style="font-size:12px;text-align:center">Download the order as a data file (JSON)</a>
          </div>
        </div></div>

      <div class="card" id="po-recv-card" style="display:none"><div class="card-h"><h3>Blanks &amp; Receiving</h3></div>
        <div class="card-b" id="po-recv-body"></div></div>

      <div class="card"><div class="card-h"><h3>History</h3></div><div class="card-b">
        ${j.activities.length ? `<div class="tl">${j.activities.map((a) => `<div class="tl-i ${a.type === 'stage' ? 'gray' : ''}">
          <div class="tx">${esc(a.description)}</div><div class="dt">${relTime(a.created_at)}</div></div>`).join('')}</div>`
          : '<div class="dim">No history yet.</div>'}
      </div></div>

      <div class="card"><div class="card-b"><button class="btn danger sm" id="del" style="width:100%">Delete job</button></div></div>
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
      return ['No approved proof yet', (j.art || []).length
        ? 'The customer has not approved the proof on this job. If they approved by phone or email, use “Approved by phone” on the proof first so it is on record. Move it to the press anyway?'
        : 'Nothing has been uploaded for the customer to approve. Move it to the press anyway?', 'Move it anyway']
    if (stage === 'complete' && j.stage !== 'complete' && owed > 0)
      return ['This job is not paid yet', `${money(owed)} is still owed on its invoice. Mark the job complete anyway? The invoice stays open either way.`, 'Mark complete']
    return null
  }
  // Выбор уже изменился до запуска обработчика. При отказе это хуже тихого бездействия: до
  // конца сеанса отображается стадия, которую сервер не принял. Перерисовка намеренно
  // вынесена за пределы catch, чтобы вернуть фактическое значение.
  $('#stage').onchange = (e) => {
    const stage = e.target.value
    const move = async () => {
      try { await api.patch(`/api/jobs/${id}/stage`, { stage }); toast('Stage updated') }
      catch (err) { toast(err.message, true) }
      jobDetailView(id)
    }
    const ask = stageGuard(stage)
    if (!ask) return move()
    e.target.value = j.stage // Стадия не меняется до ответа пользователя.
    confirmModal(ask[0], ask[1], move, ask[2])
  }
  $('#edit').onclick = () => jobForm(j, () => jobDetailView(id))

  const doUpload = async (file) => {
    if (!file) return
    const fd = new FormData()
    fd.append('file', file)
    try {
      await api.post(`/api/jobs/${id}/art`, fd)
      toast(`Uploaded ${file.name}`)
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
      toast('Proof emailed to customer')
      jobDetailView(id)
    } catch (e) { toast(e.message, true); t.disabled = false }
  })
  /*
   * Альтернативный выход из отклонения: клиент согласовал макет по телефону или ответом на письмо, а не кнопкой страницы. Так происходит примерно половина
   * согласований. Без этой возможности решение, принятое другим способом, не фиксировалось, заказ бесконечно оставался в art_approval. Маршрут уже существовал.
   */
  on($('#art-list'), '[data-decide]', (_e, t) => confirmModal(`Record approval of v${t.dataset.v}?`,
    'Use this when the customer approved by phone or email instead of clicking Approve on the proof page. The job releases to prepress and the approval is logged against you.',
    async () => {
      try {
        await api.post(`/api/art/${t.dataset.decide}/decide`, { decision: 'approved', by: 'recorded by the shop' })
        toast('Approval recorded')
        jobDetailView(id)
      } catch (e) { toast(e.message, true) }
    }, 'Record approval'))
  // Удаление макета из заказа. Прежде ошибочно загруженный к другому заказу макет нельзя было
  // убрать: страница и исходный файл продолжали открываться по отправленной ссылке, а
  // единственный маршрут удаления намеренно не позволял удалять макеты заказа.
  on($('#art-list'), '[data-delart]', (_e, t) => {
    const approved = t.dataset.st === 'approved'
    confirmModal(`Delete proof v${t.dataset.v}?`, approved
      ? 'This version was APPROVED by the customer. Deleting it revokes the link they were sent and removes the file; the approval stays in the job\'s activity log.'
      : 'The link the customer was sent stops working and the file is removed. This cannot be undone.',
      async () => {
        try {
          await api.del(`/api/jobs/${id}/art/${t.dataset.delart}`)
          toast('Proof deleted — the customer\'s link no longer works')
          jobDetailView(id)
        } catch (e) { toast(e.message, true) }
      })
  })
  $('#del').onclick = () => confirmModal('Delete job?', `${j.job_number} and its art versions will be removed.`, async () => {
    await api.del(`/api/jobs/${id}`)
    toast('Job deleted')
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
    title: `Purchase order — ${esc(jobNumber || po.job || '')}`,
    wide: true,
    body: `${warn}
      <p class="dim" style="font-size:12.5px;margin-bottom:10px">${recorded
        ? `Supplier confirmation recorded${confirmation ? ` by ${esc(confirmation.recorded_by)} — ${esc(confirmation.supplier)}, reference ${esc(confirmation.reference)}` : ` — ${esc(po.purchase_order.order_id)}`}. Nothing new will be ordered.`
        : uncertain ? 'Placement has not been verified in this software. Check the supplier order history first so you do not order the same garments twice. Record the existing supplier confirmation below.'
        : esc(po.submission_note)}</p>
      ${po.purchase_order ? '<p class="dim" style="font-size:12px">These are the quantities on the saved PO. Later edits to the job do not change this record.</p>' : ''}
      <table class="tbl"><thead><tr><th>SKU / Style</th><th>Color</th><th>Size</th><th class="num">Qty</th><th class="num">Cost</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="dim">No sized lines on this job.</td></tr>'}</tbody></table>
      <div class="row" style="justify-content:space-between;margin-top:12px;font-size:13px">
        <span class="dim">${po.total_units} units${po.color ? ` · ${esc(po.color)}` : ''}</span>
        <strong>${po.est_cost ? money(po.est_cost) + ' est.' : ''}</strong></div>
      ${recorded ? '' : `<div class="grid2" style="margin-top:16px"><div class="field"><label for="po-supplier">Supplier</label><input class="input" id="po-supplier" maxlength="100" value="${esc(po.supplier || '')}" placeholder="Supplier name"></div><div class="field"><label for="po-reference">Supplier order / confirmation reference</label><input class="input" id="po-reference" maxlength="120" placeholder="From the supplier confirmation"></div></div><label style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" id="po-confirmed" style="width:auto"><span>I checked the supplier confirmation and it matches these garments, colors, sizes and quantities.</span></label><p class="dim" style="font-size:12px;margin-top:8px">Recording this acknowledgement does not place an order or receive any garments.</p>`}
      <div id="po-note" class="dim" role="status" style="font-size:12px;margin-top:10px"></div>`,
    footer: `<button class="btn ghost" data-close>Close</button><a class="btn ghost" href="/api/jobs/${id}/po?download=1">Download PO</a>${recorded || !po.lines?.length ? '' : '<button class="btn" id="po-confirm">Record supplier confirmation</button>'}`,
    onMount: (bg) => {
      const btn = $('#po-confirm', bg); if (!btn) return
      btn.onclick = async () => {
        if (!$('#po-confirmed',bg).checked) { $('#po-note',bg).textContent='Check the supplier confirmation and acknowledge the quantities first.'; return }
        btn.disabled = true; btn.textContent = 'Recording…'
        try {
          await api.post(`/api/jobs/${id}/po/manual`, {confirmed:true,supplier:$('#po-supplier',bg).value,reference:$('#po-reference',bg).value,review_key:po.review_key})
          toast('Supplier confirmation recorded'); closeModal(); jobDetailView(id)
        } catch (e) { $('#po-note',bg).textContent=e.message; toast(e.message,true); btn.disabled=false; btn.textContent='Record supplier confirmation' }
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
  if (po.placement_state === 'unverified_legacy') return '<span class="pill amber">Placement unverified</span>'
  if (po.placement_state === 'unknown' || po.placement_state === 'submitting') return '<span class="pill amber">Check supplier outcome</span>'
  if (po.status === 'manual_required' || po.status === 'draft') return '<span class="pill amber">Awaiting supplier confirmation</span>'
  const map = { received: 'green', partial: 'amber', submitted: '', placed_manually: '', draft: '' }
  const label = po.status === 'placed_manually' ? 'placed by hand' : po.status
  return `<span class="pill ${map[po.status] || ''}">${esc(label)}</span>`
}

function renderReceiving(jobId, pos) {
  const body = document.getElementById('po-recv-body'); if (!body) return
  body.innerHTML = pos.map((po) => {
    const shortLines = po.lines.filter((l) => l.short > 0)
    return `<div class="po-recv" data-po="${po.id}" style="border:1px solid var(--line);border-radius:8px;padding:11px;margin-bottom:10px">
      <div class="row" style="justify-content:space-between;align-items:center">
        <div><strong style="font-size:12.5px">${esc(po.po_number || 'PO')}</strong> ${poStatusPill(po)}</div>
        <div class="dim" style="font-size:12px">${po.received}/${po.ordered} received${po.short > 0 ? ` · <span style="color:var(--amber)">${po.short} short</span>` : ''}</div>
      </div>
      ${shortLines.length ? `<div class="dim" style="font-size:11.5px;margin-top:5px">Short: ${shortLines.map((l) => `${l.short} ${esc(l.size)}`).join(', ')}</div>` : ''}
      ${po.status === 'closed'
        // У closed прежде не было ни одной кнопки, а Short-close находится в девяти
        // пикселях от Receive: случайный клик обычен, как и поставщик, который
        // через неделю отправляет отменённый остаток. Повторное открытие
        // возвращает заказ в предыдущее состояние, как сделал бы /receive, но
        // в интерфейсе до этого не было доступа к нему.
        ? `<div class="dim" style="font-size:11.5px;margin-top:7px">${icon('check', 'ico ico-inline')} Short-closed — ${po.short} never arrived</div>
           <button class="btn ghost sm" data-reopenpo="${po.id}" style="margin-top:7px">Reopen order</button>`
        : po.fully_received
          // Полная приёмка раньше была необратимой веткой. Диалог подставляет весь
          // ожидаемый остаток, один клик регистрирует его полностью. Затем не было кнопки
          // повторного открытия, Short-close возвращал 409 po_fully_received,
          // повторная отправка — already:true, DELETE отсутствует. Сервер всегда
          // поддерживал исправление; добавляем доступный элемент.
          ? `<div class="dim" style="font-size:11.5px;margin-top:7px">${icon('check', 'ico ico-inline')} Fully received</div>
             <button class="btn ghost sm" data-recv="${po.id}" style="margin-top:7px">Correct receipt</button>`
          // Досрочное закрытие нужно, если поставщик отменил остаток. Раньше для снятия задолженности
          // приходилось регистрировать заготовки, которые никогда не поступали.
          : `<button class="btn ghost sm" data-recv="${po.id}" style="margin-top:9px">Receive blanks</button>
             <button class="btn ghost sm" data-closepo="${po.id}" style="margin-top:9px">Short-close</button>`}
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
        toast('Order reopened — you can receive the balance or short-close it again')
        jobDetailView(jobId)
      } catch (e) { b.disabled = false; toast(e.message, true) }
    })
  })
  body.querySelectorAll('[data-closepo]').forEach((b) => {
    b.addEventListener('click', () => confirmModal('Short-close this order?',
      'The outstanding pieces are recorded as never arriving. The order stays on the job so the shortage is still visible, and the job can then be closed or deleted.',
      async () => {
        try {
          await api.post(`/api/purchase-orders/${b.dataset.closepo}/close`, {})
          toast('Order short-closed')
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
    <td><input class="input" type="number" min="-${l.qty_received}" max="${l.short}" value="${l.short}" data-line="${l.id}" aria-label="Received, ${esc([l.style, l.color].filter(Boolean).join(' ') || l.sku || 'line')} size ${esc(l.size)}" style="width:70px;text-align:right"></td>
  </tr>`).join('')
  modal({
    title: po.fully_received ? `Correct receipt — ${esc(po.po_number || '')}` : `Receive blanks — ${esc(po.po_number || '')}`,
    wide: true,
    body: `<p class="dim" style="font-size:12.5px;margin-bottom:10px">Enter how many of each size actually arrived. Defaults to the outstanding count; lower it when a box comes up short. <strong>To undo a receipt entered by mistake, enter a negative number</strong> — −40 takes 40 back off what is recorded as received.</p>
      <table class="tbl"><thead><tr><th>Blank</th><th>Size</th><th class="num">Ordered</th><th class="num">Received</th><th class="num">Short</th><th>Receiving now</th></tr></thead>
        <tbody>${rows}</tbody></table>
      <div id="recv-note" class="dim" style="font-size:12px;margin-top:10px"></div>`,
    footer: `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="recv-save">Receive</button>`,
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
        if (!receipts.length) { $('#recv-note', bg).textContent = 'Enter at least one quantity, or a negative number to take back a receipt.'; return }
        const post = async (confirm) => {
          const updated = await api.post(`/api/purchase-orders/${po.id}/receive`, confirm ? { receipts, confirm: true } : { receipts })
          toast(updated.fully_received ? 'All blanks received' : `Received — ${updated.received}/${updated.ordered}${updated.short ? `, ${updated.short} still short` : ''}`)
          closeModal(); loadReceiving(jobId)
        }
        save.disabled = true
        const label = save.textContent
        save.textContent = 'Receiving…'
        try {
          await post(false)
        } catch (e) {
          // Сервер отклоняет одинаковую приёмку в течение двух минут вместо тихого удвоения. Это повод
          // уточнить, а не тупик: спрашиваем и регистрируем при подтверждении. Код читаем из
          // разобранного тела ответа, как при подтверждении повторного платежа.
          if (e.data?.code === 'duplicate_receipt') {
            save.disabled = false; save.textContent = label
            confirmModal('Record this delivery again?', e.message,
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
