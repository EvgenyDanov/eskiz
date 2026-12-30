import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, $$, esc, money, setPage, toast, go, on, confirmModal, empty, copyText, fmtDate } from '../core.js'
import { customerPicker } from '../shared/customer-picker.js'

/**
 * Merch stores — an online team store the shop opens for one customer (lib/merch-stores.mjs).
 *
 * The shop picks who it is for, names it, sets a close date and the products with their price and
 * sizes, and gets one link to send the coach. Members order on their own; the shop watches the
 * orders arrive here and turns the lot into ONE estimate with the size runs already added up.
 */

// The sizes a team store usually offers, in the order a person reads them. The rest are one click away.
const COMMON = ['YS', 'YM', 'YL', 'S', 'M', 'L', 'XL', '2XL', '3XL']
const MORE = ['YXS', 'YXL', 'XS', '4XL', '5XL', '6XL', 'LT', 'XLT', '2XLT', '3XLT', '4XLT', 'OSFA']
const ALL_SIZES = [...COMMON, ...MORE]
const ORDER = ['YXS', 'YS', 'YM', 'YL', 'YXL', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', 'LT', 'XLT', '2XLT', '3XLT', '4XLT', 'OSFA']

const blankProduct = (name = '', price = '') => ({ name, price, description: '', image_url: '', sizes: ['S', 'M', 'L', 'XL', '2XL'], more: false })
let liveTimer = null
// Whether the shop's own card processor is connected — learned from the list, used by the new-store form.
let paymentsReady = false

/* ---------------- list ---------------- */

export async function storesView() {
  clearInterval(liveTimer)
  if (/[?&]new=1\b/.test(location.hash)) return newStoreForm()
  setPage(settingT("tools-extra.stores.k51bfe016cc39","Merch stores"), ("<button class=\"btn primary\" id=\"st-new\" type=\"button\">"+settingH("tools-extra.stores.k243c3ee10a69","+ New store")+"</button>"))
  $('#st-new').onclick = () => newStoreForm()
  const { stores, payments_ready } = await api.get('/api/stores')
  paymentsReady = !!payments_ready
  if (!stores.length) {
    $('#view').innerHTML = `<div class="st-hero">${empty('products', settingT("tools-extra.stores.kc53ac8524d37","Open a team store"), settingT("tools-extra.stores.k3e5569014905","Share one link with a team, a school or an office. Everyone picks their own item and size. When it closes you get one order with every size added up."),
      ("<button class=\"btn primary big\" id=\"st-first\" type=\"button\">"+settingH("tools-extra.stores.k304cb33cbe10","Open your first store")+"</button>"))}</div>`
    $('#st-first').onclick = () => newStoreForm()
    return
  }
  $('#view').innerHTML = `<div class="st-list" id="st-list">${stores.map((s) => `
    <a class="st-card" href="#/stores/${s.id}">
      <div class="st-card-top"><span class="st-name">${esc(s.name)}</span>${statusPill(s)}</div>
      <div class="st-for">${esc(s.contact?.name || settingT("settings-extra.stores.ka1116aad995e","Customer removed"))}${s.contact?.company ? ` · ${esc(s.contact.company)}` : ''}</div>
      <div class="st-stats">
        <span><strong>${s.order_count}</strong> order${s.order_count === 1 ? '' : 's'}</span>
        <span><strong>${money(s.order_total)}</strong></span>
        ${s.take_payment ? `<span>${money(s.payment.collected)} paid</span>` : ''}
        <span>${s.close_date ? `${s.is_open ? settingT("settings-extra.stores.k74c21a6312ed","Closes") : settingT("settings-extra.stores.kc21ead0614e7","Closed")} ${esc(fmtDate(s.close_date))}` : settingT("settings-extra.stores.kf84c74967ae3","No close date")}</span>
      </div>
    </a>`).join('')}</div>`
}

const statusPill = (s) => s.estimate_id ? ("<span class=\"pill blue\">"+settingH("tools-extra.stores.kb774599a9cd1","Estimated")+"</span>") : s.is_open ? ("<span class=\"pill green\">"+settingH("tools-extra.stores.ked077f3d8125","Open")+"</span>") : ("<span class=\"pill gray\">"+settingH("tools-extra.stores.kc21ead0614e7","Closed")+"</span>")

/* ---------------- new store ---------------- */

function newStoreForm() {
  clearInterval(liveTimer)
  const st = { contact: null, name: '', close_date: '', message: '', take_payment: false, products: [blankProduct('T-shirt')] }
  // Opened straight from a link (?new=1) the list has not told us yet.
  api.get('/api/stores').then((r) => { paymentsReady = !!r.payments_ready; const box = $('#st-paybox'); if (box) box.innerHTML = payChoice(st.take_payment) }).catch(() => {})
  setPage(settingT("tools-extra.stores.kc53ac8524d37","Open a team store"), '', ("<a href=\"#/stores\">"+settingH("tools-extra.stores.k51bfe016cc39","Merch stores")+"</a> /"))
  $('#view').innerHTML = `<div class="guide st-new">
    <div class="guide-card"><h2 class="guide-q">${settingH("tools-extra.stores.k52eab265ce2c","Who is the store for?")}</h2>
      <p class="guide-hint">${settingH("tools-extra.stores.k517b3861d61b","The team, school or company you will bill when the store closes.")}</p>
      <div id="st-who"></div></div>
    <div id="st-rest"></div></div>`
  const pick = (c) => { st.contact = c; drawWho(); drawRest() }
  const drawWho = () => {
    const who = $('#st-who')
    if (!st.contact) { customerPicker(who, pick).catch((e) => toast(e.message, true)); return }
    who.innerHTML = `<div class="guide-who">${settingH("tools-extra.stores.kca15ebc05a3c","For")} <strong>${esc(st.contact.name)}</strong>${st.contact.company ? ` · ${esc(st.contact.company)}` : ''} <button type="button" class="linkbtn" id="st-change">${settingH("tools-extra.stores.kc0bf75bd78bf","Change")}</button></div>`
    $('#st-change').onclick = () => { st.contact = null; drawWho(); $('#st-rest').innerHTML = '' }
  }
  const drawRest = () => {
    const rest = $('#st-rest')
    rest.innerHTML = `<form class="guide-card st-form" id="st-form" novalidate>
      <h2 class="guide-q">${settingH("tools-extra.stores.kab2b425a51d3","Name it and set a close date")}</h2>
      <div class="grid2">
        <div class="field"><label for="st-name">${settingH("tools-extra.stores.k582b8d26da30","Store name *")}</label><input class="input" id="st-name" maxlength="120" placeholder="e.g. Eagles Soccer Spring Gear" value="${esc(st.name || `${st.contact.company || st.contact.name} store`)}"></div>
        <div class="field"><label for="st-close">${settingH("tools-extra.stores.kd8a8604d1ff9","Orders close on")}</label><input class="input" id="st-close" type="date" value="${esc(st.close_date)}"></div>
      </div>
      <div class="field"><label for="st-msg">${settingH("tools-extra.stores.k4047eab4520d","Message to members")}</label><textarea class="input" id="st-msg" rows="2" maxlength="2000" placeholder="${settingH("tools-extra.stores.k5f3c1a08fe65","Order by Friday. Shirts handed out at practice.")}">${esc(st.message)}</textarea></div>
      <h2 class="guide-q">${settingH("tools-extra.stores.kafd5d4a9a644","What can they order?")}</h2>
      <p class="guide-hint">${settingH("tools-extra.stores.keb0c295e177f","Set one price per item. Tick the sizes they can pick.")}</p>
      <div id="st-products" class="st-products"></div>
      <button type="button" class="btn ghost" id="st-add">${settingH("tools-extra.stores.kc4ef837b7a11","+ Add another item")}</button>
      <h2 class="guide-q">${settingH("tools-extra.stores.kafc1ed20232c","How do members pay?")}</h2>
      <div id="st-paybox">${payChoice(st.take_payment)}</div>
      <div class="guide-row"><span class="spacer"></span><button class="btn primary big" type="submit" id="st-create">${settingH("tools-extra.stores.k461d52e38af0","Open the store →")}</button></div>
    </form>`
    drawProducts()
    const form = $('#st-form')
    // Bound on the form, which this function creates afresh — #st-products is redrawn in place.
    on(form, '[data-size]', (_e, b) => { const on1 = !b.classList.contains('on'); b.classList.toggle('on', on1); b.setAttribute('aria-pressed', String(on1)) })
    on(form, '[data-more]', (_e, b) => { readProducts(); st.products[+b.dataset.more].more = true; drawProducts() })
    on(form, '[data-del]', (_e, b) => { readProducts(); st.products.splice(+b.dataset.del, 1); drawProducts() })
    const sync = () => { st.name = $('#st-name').value; st.close_date = $('#st-close').value; st.message = $('#st-msg').value; st.take_payment = !!$('#st-takepay')?.checked }
    form.addEventListener('input', sync)
    $('#st-add').onclick = () => { readProducts(); st.products.push(blankProduct()); drawProducts(); $$('.st-prod .st-pname').at(-1)?.focus() }
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      sync(); readProducts()
      if (!st.name.trim()) { toast(settingT("tools-extra.stores.k13f347ee4475","Give the store a name"), true); $('#st-name').focus(); return }
      const btn = $('#st-create'); btn.disabled = true
      try {
        const s = await api.post('/api/stores', {
          contact_id: st.contact.id, name: st.name, close_date: st.close_date || null, message: st.message,
          ...(st.take_payment ? { take_payment: true } : {}),
          products: st.products.map((p) => ({ name: p.name, price: p.price === '' ? NaN : Number(p.price), description: p.description, image_url: p.image_url, sizes: p.sizes })),
        })
        toast(settingT("tools-extra.stores.k12ba22012552","Store is open — copy the link and send it"))
        go(`/stores/${s.id}`)
      } catch (err) { toast(err.message, true); btn.disabled = false }
    })
  }
  const readProducts = () => {
    for (const row of $$('.st-prod')) {
      const p = st.products[+row.dataset.i]
      if (!p) continue
      p.name = $('.st-pname', row).value
      p.price = $('.st-pprice', row).value
      p.description = $('.st-pdesc', row).value
      p.image_url = $('.st-pimg', row).value.trim()
      p.sizes = ORDER.filter((s) => $$('.choice.on', row).some((b) => b.dataset.size === s))
    }
  }
  const drawProducts = () => {
    const box = $('#st-products')
    box.innerHTML = st.products.map((p, i) => `<div class="st-prod" data-i="${i}">
      <div class="st-prod-h"><span class="st-num">${i + 1}</span>
        <input class="input st-pname" aria-label="${settingH("tools-extra.stores.k70d5f430ca1e","Item name")}" maxlength="120" placeholder="${settingH("tools-extra.stores.k3380d6e491bb","Item name (e.g. Team hoodie)")}" value="${esc(p.name)}">
        <label class="st-price-in"><span class="sr-only">${settingH("tools-extra.stores.k9549286bf128","Price per piece")}</span><input class="input st-pprice" type="number" min="0" step="0.01" inputmode="decimal" placeholder="${settingH("tools-extra.stores.k93c91c851e7a","Price")}" value="${esc(p.price)}"></label>
        ${st.products.length > 1 ? `<button type="button" class="st-del" data-del="${i}" aria-label="Remove ${esc(p.name || 'item')}">×</button>` : ''}
      </div>
      <div class="choice-row st-sizes">${(p.more ? ALL_SIZES : COMMON.concat(MORE.filter((s) => p.sizes.includes(s)))).map((s) => `<button type="button" class="choice${p.sizes.includes(s) ? ' on' : ''}" data-size="${s}" aria-pressed="${p.sizes.includes(s)}">${s}</button>`).join('')}
        ${p.more ? '' : `<button type="button" class="linkbtn" data-more="${i}">${settingH("tools-extra.stores.k8c37d38e63ff","More sizes")}</button>`}</div>
      <details class="st-extra"${p.description || p.image_url ? ' open' : ''}><summary>${settingH("tools-extra.stores.kce2608deecc1","Description and picture (optional)")}</summary>
        <div class="grid2"><input class="input st-pdesc" maxlength="500" placeholder="${settingH("tools-extra.stores.k1db0ede87b36","Gildan 5000, navy, 1-color front")}" value="${esc(p.description)}" aria-label="${settingH("tools-extra.stores.k526e0087cc3f","Description")}">
        <input class="input st-pimg" type="url" placeholder="${settingH("tools-extra.stores.k9e205e1a1100","Picture link (https://…)")}" value="${esc(p.image_url)}" aria-label="${settingH("tools-extra.stores.kfd15f0e2cff5","Picture link")}"></div></details>
    </div>`).join('')
  }
  drawWho()
  // A link from the customer's page (?contact=<id>) skips the picker.
  const cid = Number((/[?&]contact=(\d+)/.exec(location.hash) || [])[1])
  if (cid) api.get(`/api/contacts/${cid}`).then((c) => c?.id && pick(c)).catch(() => {})
}

// The one choice about money. Offered only when the shop's own processor can take a card.
function payChoice(on) {
  if (!paymentsReady) return `<p class="guide-hint">${settingH("tools-extra.stores.k982b58d5f7d7","Members order now and you collect payment yourself. To let them pay by card when they order,")} <a href="#/payments">${settingH("tools-extra.stores.kb208757e5054","connect Stripe or Authorize.net")}</a> ${settingH("tools-extra.stores.k0eac7d776c90","first.")}</p>`
  return `<label class="st-paytoggle"><input type="checkbox" id="st-takepay"${on ? ' checked' : ''}> <span><strong>${settingH("tools-extra.stores.k442926b4f769","Take payment when members order")}</strong><br><span class="dim">${settingH("tools-extra.stores.k80ba82c1fade","Each member pays by card at checkout, straight into your own payment account. Sales tax for this customer is added. Leave it off to collect payment yourself.")}</span></span></label>`
}

/* ---------------- detail ---------------- */

export async function storeDetailView(id) {
  clearInterval(liveTimer)
  const here = location.hash
  const s = await api.get(`/api/stores/${id}`)
  draw(s)
  // Orders arrive while the shop watches: refresh quietly every 20s while this screen is open.
  liveTimer = setInterval(async () => {
    if (location.hash !== here || !$('#st-detail')) { clearInterval(liveTimer); return }
    try { const fresh = await api.get(`/api/stores/${id}`); if (fresh.order_count !== s.order_count || fresh.status !== s.status || fresh.payment?.collected !== s.payment?.collected || fresh.payment?.needs_review !== s.payment?.needs_review) { Object.assign(s, fresh); draw(s) } } catch { /* next tick */ }
  }, 20000)
}

function draw(s) {
  const sum = s.summary
  const sizes = ORDER.filter((z) => sum.products.some((p) => p.sizes[z])).concat([...new Set(sum.products.flatMap((p) => Object.keys(p.sizes)))].filter((z) => !ORDER.includes(z)))
  const canEstimate = !s.estimate_id && s.order_count > 0
  const showPay = s.take_payment || s.payment.paid_orders > 0 || s.payment.needs_review > 0
  const payPill = (o) => o.refunded_amount > 0 ? `<span class="pill red">Refunded ${money(o.refunded_amount)}</span>` : o.paid ? `<span class="pill green">Paid ${money(o.paid_amount)}</span>` : ("<span class=\"pill gray\">"+settingH("tools-extra.stores.k1e6a78758a9e","Not paid")+"</span>")
  setPage(s.name, `${s.estimate_id ? `<a class="btn primary" href="#/estimates/${s.estimate_id}">${settingH("tools-extra.stores.k7dc2f7925e42","Open estimate")}</a>` : `<button class="btn primary" id="st-est" type="button"${canEstimate ? '' : ' disabled title="Nobody has ordered yet"'}>${settingH("tools-extra.stores.ke6b600842c80","Turn into estimate")}</button>`}
    ${s.is_open ? ("<button class=\"btn ghost\" id=\"st-close\" type=\"button\">"+settingH("tools-extra.stores.k5ed634fe641d","Close store")+"</button>") : s.estimate_id ? '' : ("<button class=\"btn ghost\" id=\"st-reopen\" type=\"button\">"+settingH("tools-extra.stores.ka886d1dc4f12","Reopen")+"</button>")}
    <button class="btn danger" id="st-delete" type="button">${settingH("tools-extra.stores.ke2d0a54968ea","Delete")}</button>`, ("<a href=\"#/stores\">"+settingH("tools-extra.stores.k51bfe016cc39","Merch stores")+"</a> /"))

  $('#view').innerHTML = `<div class="st-detail" id="st-detail">
    <div class="st-share card">
      <div class="st-share-t"><div><div class="st-share-h">${statusPill(s)} <span>${s.is_open ? 'Send this link to the team' : 'This store is closed to new orders'}</span></div>
        <div class="st-for">${settingH("tools-extra.stores.kca15ebc05a3c","For")} <a href="#/contacts/${s.contact_id}">${esc(s.contact?.name || settingT("settings-extra.stores.ka1116aad995e","Customer removed"))}</a>${s.close_date ? ` · ${s.is_open ? 'closes' : 'closed'} ${esc(fmtDate(s.close_date))}` : ''}</div></div></div>
      <div class="copy-row st-copy"><input class="input" id="st-url" readonly value="${esc(s.share_url)}" aria-label="${settingH("tools-extra.stores.kc764a48cfeda","Store link")}">
        <button class="btn primary" type="button" id="st-copy">${settingH("tools-extra.stores.kdbf362d4f210","Copy link")}</button>
        <a class="btn ghost" href="${esc(s.share_url)}" target="_blank" rel="noopener">${settingH("tools-extra.stores.ked077f3d8125","Open")}</a></div>
      ${s.message ? `<p class="st-message">${esc(s.message)}</p>` : ''}
      ${s.payments_ready || s.take_payment ? `<label class="st-paytoggle"><input type="checkbox" id="st-takepay"${s.take_payment ? ' checked' : ''}${s.estimate_id ? ' disabled' : ''}> <span><strong>${settingH("tools-extra.stores.k442926b4f769","Take payment when members order")}</strong><br><span class="dim">${s.take_payment && !s.payments_ready ? ("Your payment account is not connected right now, so members are not being charged. <a href=\"#/payments\">"+settingH("tools-extra.stores.k619301be0439","Reconnect it")+"</a>.") : `Members pay by card at checkout, into your own payment account${s.tax_rate > 0 ? `, with ${s.tax_rate}% sales tax added` : ''}.`}</span></span></label>` : ''}
    </div>
    ${s.payment.needs_review ? `<div class="banner warn st-review" role="alert"><strong>${s.payment.needs_review} order${s.payment.needs_review === 1 ? ' needs' : 's need'} a payment check.</strong> ${settingH("tools-extra.stores.kda6a8530e0ec","A refund or an unexpected payment was recorded. See the note on the order below before making the estimate.")}</div>` : ''}
    <div class="kpis st-kpis">
      <div class="kpi"><div class="lbl">${settingH("tools-extra.stores.kb7e8acdd522e","Orders")}</div><div class="val">${sum.orders}</div><div class="sub">${settingH("tools-extra.stores.k590fc616a0f1","people ordered")}</div></div>
      <div class="kpi"><div class="lbl">${settingH("tools-extra.stores.kdd05d0e247c8","Pieces")}</div><div class="val">${sum.units}</div><div class="sub">${settingH("tools-extra.stores.k21d415382eaf","to print")}</div></div>
      <div class="kpi info"><div class="lbl">${settingH("tools-extra.stores.ka77ebed29b3b","Store total")}</div><div class="val">${money(sum.total)}</div><div class="sub">${settingH("tools-extra.stores.k0a0bff34cf4c","at store prices")}</div></div>
      ${s.take_payment || s.payment.paid_orders ? `<div class="kpi"><div class="lbl">${settingH("tools-extra.stores.k1533d367e933","Collected")}</div><div class="val">${money(s.payment.collected)}</div><div class="sub">${s.payment.paid_orders} of ${sum.orders} paid</div></div>
      <div class="kpi${s.payment.outstanding > 0 ? ' warn' : ''}"><div class="lbl">${settingH("tools-extra.stores.k5b6897e0c1e0","Still to pay")}</div><div class="val">${money(s.payment.outstanding)}</div><div class="sub">${settingH("tools-extra.stores.kbbd2d98452e4","from unpaid orders")}</div></div>`
      : `<div class="kpi"><div class="lbl">${settingH("tools-extra.stores.kfb8e7a1a3cb7","Items")}</div><div class="val">${s.products.length}</div><div class="sub">${settingH("tools-extra.stores.k9a4ba7e4807e","on offer")}</div></div>`}
    </div>
    <div class="card st-sec"><div class="card-h"><h3>${settingH("tools-extra.stores.k22d76819e61e","What to print")}</h3><span class="spacer"></span><span class="dim">${settingH("tools-extra.stores.k0447a4f75776","Every order added up")}</span></div>
      ${sum.products.length ? `<div class="st-scroll"><table class="tbl st-matrix"><thead><tr><th>${settingH("tools-extra.stores.k652bcc3a4784","Item")}</th>${sizes.map((z) => `<th class="num">${esc(z)}</th>`).join('')}<th class="num">${settingH("tools-extra.stores.kdd05d0e247c8","Pieces")}</th><th class="num">${settingH("tools-extra.stores.kc9b3c38247f7","Total")}</th></tr></thead><tbody>
        ${sum.products.map((p) => `<tr><td><strong>${esc(p.name)}</strong><div class="dim">${money(p.price)} each</div></td>${sizes.map((z) => `<td class="num">${p.sizes[z] || '<span class="dim">–</span>'}</td>`).join('')}<td class="num"><strong>${p.units}</strong></td><td class="num">${money(p.total)}</td></tr>`).join('')}
      </tbody></table></div>` : ("<div class=\"card-b dim\">"+settingH("tools-extra.stores.k0e586cf45ef6","Nothing yet. Orders show up here the moment someone places one.")+"</div>")}
    </div>
    <div class="card st-sec"><div class="card-h"><h3>${settingH("tools-extra.stores.kb7e8acdd522e","Orders")}</h3><span class="spacer"></span><span class="dim">${s.is_open ? 'Updates on its own' : ''}</span></div>
      ${s.orders.length ? `<div class="st-scroll"><table class="tbl st-orders"><thead><tr><th>${settingH("tools-extra.stores.kc17b94b8c939","Who")}</th><th>${settingH("tools-extra.stores.k007877479e21","Ordered")}</th><th class="num">${settingH("tools-extra.stores.kc9b3c38247f7","Total")}</th>${showPay ? ("<th>"+settingH("tools-extra.stores.k7048f38b33f1","Payment")+"</th>") : ''}<th>${settingH("tools-extra.stores.kcf9c7aa24a26","When")}</th><th></th></tr></thead><tbody>
        ${s.orders.map((o) => `<tr><td><strong>${esc(o.name)}</strong><div class="dim">${esc(o.email)}</div>${o.note ? `<div class="st-note">${esc(o.note)}</div>` : ''}</td>
          <td>${o.items.map((i) => `<span class="st-line">${esc(i.name)} · ${esc(i.size)} × ${i.qty}</span>`).join('')}</td>
          <td class="num">${money(o.tax != null ? o.due : o.total)}${o.tax > 0 ? `<div class="dim">incl. ${money(o.tax)} tax</div>` : ''}</td>
          ${showPay ? `<td>${payPill(o)}${o.pay_review ? `<div class="st-note">${esc(o.pay_review)}</div>` : ''}${!o.paid && s.is_open && s.take_payment && o.pay_url ? `<div><button class="linkbtn" type="button" data-paylink="${esc(o.pay_url)}">${settingH("tools-extra.stores.kd9fa93bf5175","Copy pay link")}</button></div>` : ''}</td>` : ''}
          <td class="dim">${esc(fmtDate(o.created_at))}</td>
          <td class="num">${s.estimate_id || o.paid ? '' : `<button class="btn ghost sm" type="button" data-rm="${o.id}" aria-label="Remove ${esc(o.name)}'s order">${settingH("tools-extra.stores.kc3812fc4acb8","Remove")}</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="card-b">${empty('orders', settingT("tools-extra.stores.k104b6eb41be3","No orders yet"), settingT("tools-extra.stores.kc19bdf76363f","Copy the link above and send it to the coach or organiser. Members order on their phone — no account needed."))}</div>`}
    </div></div>`

  $('#st-copy').onclick = () => copyText(s.share_url, 'Store link copied')
  const reload = () => storeDetailView(s.id)
  const takepay = $('#st-takepay')
  if (takepay) takepay.onchange = async () => {
    takepay.disabled = true
    try { await api.put(`/api/stores/${s.id}`, { take_payment: takepay.checked }); toast(takepay.checked ? 'Members now pay when they order' : 'Members order without paying'); reload() }
    catch (e) { toast(e.message, true); takepay.checked = !takepay.checked; takepay.disabled = false }
  }
  on($('#st-detail'), '[data-paylink]', (_e, b) => copyText(b.dataset.paylink, 'Pay link copied — send it to the member'))
  const est = $('#st-est')
  if (est) est.onclick = () => confirmModal(settingT("tools-extra.stores.kb75ff1502c41","Turn into estimate?"), `This makes one draft estimate for ${s.contact?.name || 'the customer'} with ${sum.units} pieces across ${sum.products.length} item${sum.products.length === 1 ? '' : 's'}, and closes the store to new orders.${s.payment.paid_orders ? ` The ${money(s.payment.collected)} members already paid is posted to the invoice when you convert the estimate.` : ''}`, async () => {
    try { const r = await api.post(`/api/stores/${s.id}/estimate`, {}); toast(`Estimate ${r.estimate_number} created`); go(`/estimates/${r.estimate_id}`) } catch (e) { toast(e.message, true) }
  }, settingT("tools-extra.stores.k4094ae64d3c1","Make the estimate"))
  const close = $('#st-close')
  if (close) close.onclick = () => confirmModal(settingT("tools-extra.stores.kedd1b8bf775e","Close this store?"), settingT("tools-extra.stores.k1211bb39ffcd","Members will see “This store is closed” and cannot order any more. You can reopen it later."), async () => {
    try { await api.post(`/api/stores/${s.id}/close`, {}); toast(settingT("tools-extra.stores.k78464a2a4760","Store closed")); reload() } catch (e) { toast(e.message, true) }
  }, settingT("tools-extra.stores.k5ed634fe641d","Close store"))
  const reopen = $('#st-reopen')
  if (reopen) reopen.onclick = async () => {
    try {
      const today = new Date().toISOString().slice(0, 10)
      await api.put(`/api/stores/${s.id}`, { status: 'open', ...(s.close_date && s.close_date < today ? { close_date: null } : {}) })
      toast(settingT("tools-extra.stores.k58cd61386f0d","Store reopened")); reload()
    } catch (e) { toast(e.message, true) }
  }
  $('#st-delete').onclick = () => confirmModal(settingT("tools-extra.stores.ke3e5b326c9df","Delete this store?"), `The link stops working and its ${s.order_count} order${s.order_count === 1 ? '' : 's'} are deleted. An estimate already made from it is kept.`, async () => {
    try { await api.del(`/api/stores/${s.id}`); toast(settingT("tools-extra.stores.kd2ade60782c6","Store deleted")); go('/stores') } catch (e) { toast(e.message, true) }
  })
  on($('#st-detail'), '[data-rm]', (_e, b) => confirmModal(settingT("tools-extra.stores.kb1916319bf46","Remove this order?"), settingT("tools-extra.stores.kfe57f64c5e3f","It comes off the totals. The person is not told."), async () => {
    try { await api.del(`/api/stores/${s.id}/orders/${b.dataset.rm}`); toast(settingT("tools-extra.stores.kfc236fa5ad03","Order removed")); reload() } catch (e) { toast(e.message, true) }
  }, settingT("tools-extra.stores.kc3812fc4acb8","Remove")))
}
