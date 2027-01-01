import { t as settingT, th as settingH } from '../i18n.js'
import { t as i18nText, th as i18nHtml } from '../i18n.js'
import { api, $, esc, money0, setPage, toast, go } from '../core.js'
import { importContacts, importOrders } from './contacts.js'
import { canPreviewConstructor,constructorPreviewMarkup,mountConstructorPreview } from './constructor-preview.js'
import { constructorIntakeMarkup,mountConstructorIntake } from './constructor-intake.js'

/**
 * Move in. Drop every file the old system gave you, all at once. Each is recognised from its own
 * headings, previewed by the same importers Settings has always used, and nothing is written until
 * the shop says so. Customers always go first so orders attach to the right people.
 */
const KNOWN = [
  ['skip', /^(deposit id|cardholder name|payment processor)$/, 'a payments export. Paid amounts already come in with your invoices, so it is not needed'],
  ['skip', /^(style number|case price|dozens price)$/, 'a products export. Load it under Products if you want your price list'],
]
export function guessKind(headers) {
  const h = headers.map((x) => String(x).replace(/^\uFEFF/, '').trim().toLowerCase().replace(/_/g, ' '))
  const has = (re) => h.some((x) => re.test(x))
  // An order file names an order and says something about it: an amount, a balance, a count or a status.
  const number = has(/^num$|^(invoice|order|quote|estimate|job|visual|txn|transaction)( ?(#|id|no\.?|num|number))$/), about = has(/total$|^amount( (paid|due|outstanding))?$|balance$|status$|^qty$|quantity$/)
  const lines = has(/^(customer|client|company|bill to)( name)?$/) && has(/^qty$|quantity$/) && has(/total$|price$|^amount$/)
  const shopify = has(/^financial status$/) && has(/^lineitem /), payments = KNOWN[0], products = KNOWN[1]
  if (has(payments[1])) return { kind: 'skip', why: payments[2] }
  if (shopify || (number && about) || lines) return { kind: 'orders' }
  if (has(products[1])) return { kind: 'skip', why: products[2] }
  return { kind: 'contacts' }
}
const moveText=(key,fallback,params)=>i18nText('release210.move-in.'+key,fallback,params)
const moveHtml=(key,fallback,params)=>i18nHtml('release210.move-in.'+key,fallback,params)
const firstLine = (text) => { let q = false, out = ''; for (const c of text) { if (c === '"') q = !q; if (!q && (c === '\n' || c === '\r')) break; out += c } return out }
const splitHeads = (line) => { const d = [',', ';', '\t'].map((x) => [line.split(x).length, x]).sort((a, b) => b[0] - a[0])[0][1]; return line.split(d).map((x) => x.replace(/^"|"$/g, '')) }

export async function moveInView() {
  setPage(i18nText('nav.move_in','Bring your data in'))
  const files = []
  const constructorAllowed=canPreviewConstructor(window.__me)
  const I=(k,f)=>i18nHtml('tools-extra.constructor-preview.import-'+k,f)
  $('#view').innerHTML = `<div class="mi mi-workspace">
    <div class="tdy-head"><h1>${I('title','Data import')}</h1><p class="tdy-date">${I('intro','Choose the source of your data. Preview each file before saving.')}</p></div>
    ${constructorAllowed?`<nav class="mi-jumps" aria-label="${I('navigation','Import sections')}"><button class="btn ghost" type="button" data-mi-jump="constructor-preview">${I('new-request','New constructor request')}</button><button class="btn ghost" type="button" data-mi-jump="constructor-intake">${I('queue','Incoming requests')}</button><button class="btn ghost" type="button" data-mi-jump="mi-csv">${I('csv','CSV import')}</button></nav><div class="mi-constructor-layout">${constructorPreviewMarkup()+constructorIntakeMarkup()}</div>`:''}
    <section class="mi-file mi-csv" id="mi-csv" aria-labelledby="mi-csv-title"><div class="cmp-heading"><h2 id="mi-csv-title">${I('csv','CSV import')}</h2></div><p class="cmp-desc">${I('csv-intro','Bring customers, orders and invoices from another system. This is separate from requests received from the constructor.')}</p>
    <label class="st-drop" id="mi-drop"><input type="file" id="mi-in" class="sr-only" accept=".csv,text/csv,text/plain" multiple>
      <strong>${i18nHtml("release210.move-in.drop","Drop your CSV files here")}</strong><p>${i18nHtml("release210.move-in.overview","Customers and invoices, together or one at a time. You see everything before it is saved, and your original files are never changed.")}</p><span class="btn">${i18nHtml("release210.move-in.choose","Choose files")}</span></label>
    <div class="mi-files" id="mi-files" aria-live="polite"></div>
    <div class="st-row" id="mi-go-row" style="margin-top:var(--sp-7)" hidden><button class="btn primary big" id="mi-go">${i18nHtml("release210.move-in.label1",i18nText("release210.move-in.import","Bring it all in"))}</button><span class="dim" id="mi-sum"></span></div>
    <div class="mi-map"><p class="cmp-muted">${I('map-intro','If the column names differ, specify the mapping manually.')}</p><div class="st-row"><button type="button" class="btn ghost" id="mi-c">${i18nHtml("release210.move-in.customers","Customers")}</button><button type="button" class="btn ghost" id="mi-o">${i18nHtml("release210.move-in.orders","Orders")}</button></div></div>
    <details class="mi-how"><summary>${i18nHtml("release210.move-in.label2","Getting your files out of Printavo")}</summary><ol>
      <li>${settingH("tools-extra.move-in.k53e71ae16caa","In Printavo, open")} <b>My Account</b>${settingH("tools-extra.move-in.kaae687415b64",", then")} <b>Import/Export Data</b>.</li>
      <li>${settingH("tools-extra.move-in.k3664895579f0","Export")} <b>${i18nHtml("release210.move-in.customers",i18nText("release210.move-in.customers","Customers"))}</b>${settingH("tools-extra.move-in.k49fd9a72f123",", then export")} <b>Quotes/Invoices</b> ${settingH("tools-extra.move-in.k2162e0c14b09","for as far back as you want.")}</li>
      <li>${i18nHtml("release210.move-in.drop-both","Drop both files above. Paid, part-paid and unpaid invoices keep their real balances.")}</li></ol>
      <p class="st-note">${settingH("tools-extra.move-in.kfafcbc75aaf1","Artwork, PDFs and message history are not in those files, so download any you want to keep. YoPrint, InkSoft, DecoNetwork, Square and plain spreadsheets work too. If a column is named something unusual, match it by hand:")}</p></details></section></div>`
  const reveal=id=>{const target=document.getElementById(id);if(!target)return;target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'instant'})}
  for(const button of document.querySelectorAll('[data-mi-jump]'))button.onclick=()=>reveal(button.dataset.miJump)
  if(constructorAllowed){const queue=mountConstructorIntake($('#constructor-intake'));mountConstructorPreview($('#constructor-preview'),{onSaved:queue.open,onConflict:queue.open});const intake=new URLSearchParams(location.hash.split('?')[1]||'').get('intake');if(intake){queue.open(intake);reveal('constructor-intake')}}
  $('#mi-c').onclick = () => importContacts(); $('#mi-o').onclick = () => importOrders()
  const drop = $('#mi-drop'), input = $('#mi-in')
  for (const e of ['dragover', 'dragenter']) drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add('over') })
  drop.addEventListener('dragleave', () => drop.classList.remove('over'))
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); add(ev.dataTransfer.files) })
  input.onchange = () => { const l = [...input.files]; input.value = ''; add(l) }

  const send = (f, preview) => { const fd = new FormData(); fd.append('preview', String(preview)); if (f.kind === 'orders') fd.append('status_policy', 'strict'); fd.append('file', f.file); return api.req('POST', `/api/import/${f.kind}`, fd) }
  async function add(list) {
    for (const file of [...list].slice(0, 10)) {
      // Constructor JSON/ZIP must never fall into the older CSV order import.
      if(/\.(?:json|zip)$/i.test(file.name)){toast(constructorAllowed?settingT('tools-extra.constructor-preview.separate','For constructor requests, extract the root manifest.json and use its separate preview above.'):settingT('tools-extra.constructor-preview.error-auth','Sign in as a manager or owner of the organisation.'),true);continue}
      const f = { file, state: 'reading' }; files.push(f); draw()
      try {
        const head = splitHeads(firstLine(await file.slice(0, 65536).text()))
        Object.assign(f, guessKind(head))
      } catch (e) { f.state = 'error'; f.error = e.message; draw(); continue }
      if (f.kind === 'skip') { f.state = 'skip'; draw() } else await look(f)
    }
  }
  async function look(f) {
    f.state = 'reading'; draw()
    try {
      f.preview = await send(f, true)
      f.count = f.kind === 'orders' ? f.preview.orders : f.preview.to_import
      f.state = f.preview.blocked ? 'blocked' : f.count ? 'ready' : 'empty'
    } catch (e) { f.state = 'error'; f.error = e.message }
    draw()
  }
  const facts = (list) => `<div class="mi-facts">${list.map(([n, l]) => `<div><b>${esc(n)}</b>${esc(l)}</div>`).join('')}</div>`
  function body(f) {
    if (f.state === 'reading') return `<p class="dim">${i18nHtml("release210.move-in.reading","Reading…")}</p>`
    if (f.state === 'skip') return `<p class="dim">${f.why===KNOWN[0][2]?moveHtml("skip-payments","Looks like a payments export. Paid amounts already come in with your invoices, so it is not needed."):f.why===KNOWN[1][2]?moveHtml("skip-products","Looks like a products export. Load it under Products if you want your price list."):moveHtml("skip-other","This file is not selected for import.")}</p>`
    if (f.state === 'error') return `<p class="bad">${esc(f.error)}</p>`
    if (f.state === 'done') return `<p>${esc(f.result)}</p>`
    const p = f.preview
    if (f.kind === 'contacts') return facts([[p.to_import, i18nText("release210.move-in.new-customers","new customers")], [p.duplicates, i18nText("release210.move-in.already","already here")], [p.skipped, i18nText("release210.move-in.inspect","need a look")]]) + (p.rejected?.length ? `<p class="st-note">${moveHtml("left-out","Left out:")} ${p.rejected.slice(0, 3).map((r) => moveHtml("rejected-row","row {row} ({reason})",{row:r.row,reason:r.reason})).join(', ')}</p>` : '')
    const s = p.payment_states || {}
    return facts([[p.orders,i18nText("release210.move-in.orders-n","orders")], [money0(p.totalValue || 0), i18nText("release210.move-in.history","of history")], [(s.unpaid || 0) + (s.partial || 0), i18nText("release210.move-in.owed","still owe you")], [s.quote || 0, i18nText("release210.move-in.quotes","open quotes")]])
      + (p.blocked ? `<p class="bad">${esc(p.blocked_reason)}</p><button class="btn ghost sm" data-map>${i18nHtml("release210.move-in.label3","Match the columns by hand")}</button>` : '') + (p.warnings?.length ? `<p class="st-note">${moveHtml("warnings","Rows to check: {count}. First one: {reason}",{count:p.warnings.length,reason:p.warnings[0].message})}</p>` : '')
  }
  function draw() {
    if (!$('#mi-files')) return
    $('#mi-files').innerHTML = files.map((f) => `<article class="mi-file"><h3>${esc(f.file.name)}</h3>${f.kind && f.kind !== 'skip' ? `<p class="dim">${f.kind === 'orders' ? i18nText("release210.move-in.orders-invoices","Orders and invoices") : i18nText("release210.move-in.customers","Customers")}</p>` : ''}${body(f)}${['reading', 'done'].includes(f.state) ? '' : `<p class="st-note">${moveHtml("not-right","Not right?")} ${['contacts', 'orders'].filter((k) => k !== f.kind).map((k) => `<button type="button" class="btn ghost sm" data-as="${k}" data-i="${files.indexOf(f)}">${k === 'orders' ? moveHtml("read-orders","Read it as orders") : moveHtml("read-customers","Read it as customers")}</button>`).join(' ')}</p>`}</article>`).join('')
    for (const b of document.querySelectorAll('#mi-files [data-map]')) b.onclick = () => importOrders()
    for (const b of document.querySelectorAll('#mi-files [data-as]')) b.onclick = () => { const f = files[+b.dataset.i]; f.kind = b.dataset.as; look(f) }
    const ready = files.filter((f) => f.state === 'ready')
    $('#mi-go-row').hidden = !ready.length
    $('#mi-sum').textContent = ready.length ? i18nText("release210.move-in.ready","Files ready: {count}",{count:ready.length}) : ''
  }
  $('#mi-go').onclick = async () => {
    const btn = $('#mi-go'); btn.disabled = true; btn.textContent = i18nText("release210.move-in.importing","Bringing it in…")
    const ready = files.filter((f) => f.state === 'ready').sort((a, b) => (a.kind === 'contacts' ? 0 : 1) - (b.kind === 'contacts' ? 0 : 1))
    let ok = 0
    for (const f of ready) {
      try {
        const r = await send(f, false)
        f.result = f.kind === 'contacts' ? [moveText("created-customers","Customers added: {count}.",{count:r.created}),...(r.duplicates?[moveText("existing-count","Already present: {count}.",{count:r.duplicates})]:[])].join(" ") : [moveText("created-orders","Orders added: {count}.",{count:r.imported}),...(r.skipped_duplicates?[moveText("existing-count","Already present: {count}.",{count:r.skipped_duplicates})]:[]),...(r.unpaid_invoices?[moveText("unpaid-count","Unpaid invoices: {count}.",{count:r.unpaid_invoices})]:[])].join(" ")
        f.state = 'done'; ok++
      } catch (e) { f.state = 'error'; f.error = e.message }
      draw()
    }
    btn.disabled = false; btn.textContent = i18nText("release210.move-in.import","Bring it all in")
    if (ok) { api.post('/api/onboarding/step', { key: 'import', status: 'done' }).catch(() => {}); toast(i18nText("release210.move-in.done","Your data is in")); window.dispatchEvent(new Event('psc:settings')) }
    if (ok && ok === ready.length && !document.querySelector('#mi-done')) { $('#mi-files').insertAdjacentHTML('afterend', `<p id="mi-done" style="margin-top:var(--sp-6)"><button class="btn">${i18nHtml("release210.move-in.see-customers","See your customers")}</button></p>`); $('#mi-done button').onclick = () => go('/contacts') }
  }
}
