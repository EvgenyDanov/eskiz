import { unitsFor } from '/js/shared/units.js'
import { nest, priceSheet, round2 } from '/js/shared/gangnest.js'
import { moneyFormatter } from '/js/shared/format.js'

/**
 * The embeddable DTF gang-sheet builder — this runs on the SHOP's website (in an iframe),
 * for the shop's own customers. Upload designs, size them, watch them nest onto the roll live,
 * see the price, and check out through the shop's own Stripe. Deliberately dead-simple.
 */

const tr=(en,ru)=>document.documentElement.lang==='ru'?ru:en
// The shop's currency, once /api/embed/config has said what it is; dollars until then.
let money = moneyFormatter({}).money
const PPI = 22 // canvas pixels per inch for the preview

let cfg = { shop: tr("Print Shop","Печатное производство"), dtf: { sheetWidth: 22, pricePerInch: 0.95, minCharge: 10 }, checkout: 'quote' }
const units = () => unitsFor({locale:cfg.locale,language:document.documentElement.lang})
const designs = [] // { url, img, wIn, qty, name }
// Which shop this widget belongs to (its embed key), read from the iframe URL.
const SHOP = new URLSearchParams(location.search).get('shop') || ''
const shopQ = SHOP ? `?shop=${encodeURIComponent(SHOP)}` : ''

/**
 * This runs on the SHOP'S OWN WEBSITE and never loads core.js, so it carries its own honest
 * reader. `r.json()` on nginx's 502 during a deploy raised `Unexpected token '<'` — shown to the
 * shop's customer, mid-checkout — and in an alert(), which the browser discarded, so the
 * customer saw nothing at all. See gsError() below.
 */
function httpMsg(status) {
  if (status === 502 || status === 503 || status === 504) return tr("The shop’s server is restarting — try that again in a moment.","Сервер перезапускается — повторите попытку через некоторое время.")
  if (status === 429) return tr("Too many requests just now — wait a moment and try again.","Слишком много запросов. Подождите и повторите попытку.")
  if (!status) return tr("No connection to the shop’s server.","Нет соединения с сервером.")
  return tr(`Something went wrong (${status}).`,`Ошибка (${status}).`)
}
// The API retains its English error contract. Translate its known validation messages here,
// including dimensional limits using the same view units as the inputs.
function displayEmbedError(message) {
  const msg=String(message || '')
  if(msg.startsWith('A design size looks off')) return tr(`A design size looks off — width and height must be between 0 and ${units().show(120)}.`,`Проверьте размеры принта: ширина и высота должны быть больше 0 и не превышать ${units().show(120)}.`)
  if(msg.startsWith('A design is wider than the ')) return tr(`A design is wider than the ${units().show(cfg.dtf.sheetWidth)} roll. Reduce its width.`,`Принт шире рулона (${units().show(cfg.dtf.sheetWidth)}). Уменьшите ширину.`)
  const ru={
    'Add at least one design':'Добавьте хотя бы один принт',
    'That is more designs than a single sheet holds.':'Слишком много принтов для одной раскладки.',
    'A design quantity looks off — it must be between 1 and 5000.':'Проверьте количество принтов: от 1 до 5000.',
    'That is more than 5,000 transfers in one order. Split it into smaller orders, or contact the shop for a bulk quote.':'В одном заказе не более 5000 принтов. Разделите заказ или запросите расчёт большого тиража.',
    'That email address does not look right. Check it and try again.':'Проверьте адрес электронной почты и повторите попытку.',
    'Unknown shop':'Организация не найдена',
    'Something went wrong.':'Произошла ошибка.',
    'Too many orders from this connection. Try again shortly.':'Слишком много заказов. Подождите и повторите попытку.',
    'Name and email are required':'Укажите имя и электронную почту',
    'Please enter your name and email':'Укажите имя и электронную почту'
  }
  return tr(msg,Object.hasOwn(ru,msg)?ru[msg]:msg)
}
async function readJson(r) {
  const text = await r.text()
  try { return text ? JSON.parse(text) : {} } catch { return null }
}

async function boot() {
  // A customer coming back from Stripe has already paid — show them that first. Confirming the
  // payment must never depend on the config request, or a transient config failure tells someone
  // who was just charged that the builder is unavailable.
  const p = new URLSearchParams(location.search)
  if (p.get('paid')) return done('paid')
  if (p.get('canceled')) history.replaceState(null, '', location.pathname)
  // An unknown / missing shop key answers 404 with a JSON error body, which would overwrite the
  // defaults and leave render() throwing into an empty iframe on the shop's own site.
  try {
    const r = await fetch(`/api/embed/config${shopQ}`)
    const d = await readJson(r)
    if (!r.ok || !d?.dtf) throw new Error(d?.error || httpMsg(r.status))
    cfg = d
    money = moneyFormatter(d).money
  } catch (e) {
    document.getElementById('gs-root').innerHTML = `<div class="gs"><div class="gs-done"><h2>${tr("Builder unavailable","Конструктор недоступен")}</h2><p>${esc(displayEmbedError(e.message))}</p></div></div>`
    return
  }
  render()
}

function render() {
  const root = document.getElementById('gs-root')
  root.innerHTML = `
    <div class="gs">
      <div class="gs-head">
        <div><div class="gs-title">${tr("DTF Gang Sheet Builder","Раскладка принтов DTF")}</div><div class="gs-sub">${esc(cfg.shop)} · ${units().show(cfg.dtf.sheetWidth)} ${tr("roll","ширина рулона")}</div></div>
        <div class="gs-price" id="gs-price"></div>
      </div>
      <div class="gs-body">
        <div class="gs-left">
          <div class="gs-drop" id="gs-drop" role="button" tabindex="0" aria-label="${tr("Add designs — choose image files","Добавьте принты — выберите файлы")}">
            <div class="gs-drop-ic" aria-hidden="true">⬆</div>
            <div><strong>${tr("Drop your designs here","Перетащите принты сюда")}</strong><span>${tr("or click to upload — PNG with transparency works best","или нажмите для загрузки — лучше использовать PNG с прозрачным фоном")}</span></div>
          </div>
          <input type="file" id="gs-file" accept="image/*" multiple hidden>
          <div class="gs-list" id="gs-list"></div>
        </div>
        <div class="gs-right">
          <div class="gs-sheet-wrap"><div class="gs-sheet-lbl" id="gs-sheet-lbl"></div>
            <canvas id="gs-canvas"></canvas></div>
        </div>
      </div>
      <div class="gs-foot" id="gs-foot"></div>
    </div>`

  const drop = document.getElementById('gs-drop')
  const file = document.getElementById('gs-file')
  drop.onclick = () => file.click()
  // An empty builder had ZERO focusable elements: one hidden <input type=file> behind a <div>
  // with an onclick. This file never loads core.js, so upgradeClickableRows() cannot reach it —
  // the three things it grants (role, tabindex, Enter/Space) are written out by hand.
  drop.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); file.click() }
  }
  file.onchange = (e) => addFiles(e.target.files)
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over') }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files) }
  draw()
}

function addFiles(files) {
  ;[...files].filter((f) => f.type.startsWith('image/')).forEach((f) => {
    const img = new Image()
    img.onload = () => { designs.push({ url: img.src, img, wIn: Math.min(11, round2(Math.max(2, img.width / 150))), qty: 1, name: f.name }); draw(); list() }
    img.src = URL.createObjectURL(f)
  })
}

function list() {
  document.getElementById('gs-list').innerHTML = designs.map((d, i) => `
    <div class="gs-item">
      <div class="gs-thumb"><img src="${d.url}" alt=""></div>
      <div class="gs-item-b">
        <div class="gs-item-n">${esc(d.name || tr("design","принт"))}</div>
        <div class="gs-item-ctl">
          <label>${tr("Width ","Ширина ")}<input type="number" min="${units().input(1)}" max="${units().input(cfg.dtf.sheetWidth)}" step="${units().input(0.5)}" value="${units().input(d.wIn)}" data-w="${i}">${units().unit()}</label>
          <label>${tr("Qty ","Количество ")}<input type="number" min="1" max="200" value="${d.qty}" data-q="${i}"></label>
          <button class="gs-del" data-del="${i}" aria-label="${tr("Remove","Удалить")} ${esc(d.name || tr("design","принт"))}">✕</button>
        </div>
      </div>
    </div>`).join('')
  document.querySelectorAll('[data-w]').forEach((el) => el.oninput = () => { designs[+el.dataset.w].wIn = Math.max(0.5, Math.min(cfg.dtf.sheetWidth, Number(units().read(el.value,'length',designs[+el.dataset.w].wIn)) || 1)); draw() })
  document.querySelectorAll('[data-q]').forEach((el) => el.oninput = () => { designs[+el.dataset.q].qty = Math.max(1, +el.value || 1); draw() })
  document.querySelectorAll('[data-del]').forEach((el) => el.onclick = () => { designs.splice(+el.dataset.del, 1); draw(); list() })
}

function computed() {
  const items = designs.map((d) => ({ w: d.wIn, h: round2(d.wIn * (d.img.height / d.img.width)), qty: d.qty, i: designs.indexOf(d) }))
  const n = nest(items, { sheetWidth: cfg.dtf.sheetWidth })
  const price = priceSheet(n.usedHeight, cfg.dtf)
  return { items, n, price }
}

function draw() {
  const { n, price } = computed()
  const c = document.getElementById('gs-canvas'); if (!c) return
  const W = cfg.dtf.sheetWidth * PPI
  const H = Math.max(6, n.usedHeight) * PPI
  c.width = W; c.height = H
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#eef1f5'; ctx.fillRect(0, 0, W, H)
  // roll edge guides
  ctx.strokeStyle = '#c8d0da'; ctx.setLineDash([4, 4]); ctx.strokeRect(0.5, 0.5, W - 1, H - 1); ctx.setLineDash([])
  for (const p of n.placements) {
    const d = designs[p.i]
    if (d) ctx.drawImage(d.img, p.x * PPI, p.y * PPI, p.w * PPI, p.h * PPI)
  }
  document.getElementById('gs-sheet-lbl').textContent = n.count ? tr(`${n.count} on sheet · ${units().show(Math.ceil(n.usedHeight))} used`,`${n.count} на листе · ${units().show(Math.ceil(n.usedHeight))} использовано`) : tr("Your sheet preview","Предпросмотр раскладки")
  document.getElementById('gs-price').innerHTML = designs.length
    ? `<span class="gs-price-n">${money(price.subtotal)}</span><span class="gs-price-s">${units().show(price.inches)} · ${units().show(cfg.dtf.sheetWidth)} ${tr("roll","ширина рулона")}</span>` : ''
  foot(price)
}

function foot(price) {
  const foot = document.getElementById('gs-foot')
  if (!designs.length) { foot.innerHTML = tr("<div class=\"gs-hint\">Add designs to build your sheet.</div>","<div class=\"gs-hint\">Добавьте принты для создания раскладки.</div>"); return }
  foot.innerHTML = `
    <div class="gs-fields">
      <input class="gs-in" id="gs-name" placeholder="${tr("Your name","Ваше имя")}" aria-label="${tr("Your name","Ваше имя")}">
      <input class="gs-in" id="gs-email" type="email" placeholder="${tr("Email for your proof &amp; receipt","Почта для макета и квитанции")}" aria-label="${tr("Email for your proof and receipt","Почта для макета и квитанции")}">
    </div>
    <button class="gs-cta" id="gs-checkout">${cfg.checkout === 'stripe' ? tr(`Check out — ${money(price.subtotal)}`,`Оплатить — ${money(price.subtotal)}`) : tr(`Request this sheet — ${money(price.subtotal)}`,`Заказать раскладку — ${money(price.subtotal)}`)}</button>
    <div class="gs-secure">${cfg.checkout === 'stripe' ? tr("🔒 Secure checkout by Stripe","🔒 Безопасная оплата через Stripe") : tr("The shop will confirm and send a payment link","Организация подтвердит заказ и пришлёт ссылку для оплаты")}</div>`
  document.getElementById('gs-checkout').onclick = checkout
}

async function checkout() {
  const { items, price } = computed()
  document.getElementById('gs-err')?.remove()   // a stale refusal must not sit under a new attempt
  const btn = document.getElementById('gs-checkout'); btn.disabled = true; btn.textContent = tr("Working…","Обработка…")
  try {
    const r = await fetch(`/api/embed/gangsheet/order${shopQ}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shop: SHOP, name: document.getElementById('gs-name').value, email: document.getElementById('gs-email').value,
        items: items.map((it) => ({ w: it.w, h: it.h, qty: it.qty })), total: price.subtotal }) })
    const d = await readJson(r)
    if (!r.ok) throw new Error(d?.error || httpMsg(r.status))
    if (d.mode === 'stripe' && d.checkout_url) { location.href = d.checkout_url; return }
    done('quote', d)
  } catch (e) { btn.disabled = false; btn.textContent = tr("Try again","Повторить"); gsError(e.message) }
}

/**
 * Say why, where the customer is looking.
 *
 * alert() is not a channel here. Chrome and Edge ignore it outright from a cross-origin subframe,
 * and an <iframe> on the shop's own website is the ONLY way this file is ever loaded — the
 * snippet the Settings screen hands the shop builds one. So every checkout refusal the server
 * gave ("Add at least one design", a declined card, a 500) was thrown away by the browser and
 * the customer saw a button that said "Try again" and nothing else.
 *
 * foot() rebuilds #gs-foot on every draw(), which removes this node — correct: adding or
 * resizing a design invalidates the old refusal.
 */
function gsError(msg) {
  const foot = document.getElementById('gs-foot')
  if (!foot) return
  let box = document.getElementById('gs-err')
  if (!box) {
    box = document.createElement('div')
    box.id = 'gs-err'
    box.className = 'gs-err'
    box.setAttribute('role', 'alert')
    foot.appendChild(box)
  }
  box.textContent = displayEmbedError(msg)
}

function done(kind, d) {
  document.getElementById('gs-root').innerHTML = `<div class="gs"><div class="gs-done">
    <div class="gs-done-ic">✓</div>
    <h2>${kind === 'paid' ? tr("Payment received!","Платёж получен!") : tr("Sheet submitted!","Раскладка отправлена!")}</h2>
    <p>${kind === 'paid' ? tr("Your gang sheet is paid and in production. You’ll get a proof by email.","Раскладка оплачена и передана в производство. Мы отправим макет на электронную почту.")
      : tr(`Thanks! ${esc(cfg.shop)} has your sheet${d?.estimate ? ` (${esc(d.estimate)})` : ''} and will confirm and send a payment link shortly.`,`Спасибо! ${esc(cfg.shop)} получила раскладку${d?.estimate ? ` (${esc(d.estimate)})` : ''} и скоро пришлёт подтверждение и ссылку для оплаты.`)}</p>
    <button class="gs-cta" onclick="location.href=location.pathname">${tr("Build another sheet","Создать ещё одну раскладку")}</button>
  </div></div>`
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

boot()
