import {coreOnlyUI} from '../shared/core-mode.js'
import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, esc, money, setPage, on, toast, empty, confirmModal, onOnce, onceClick, fmtDate, copyText } from '../core.js'

/**
 * Books — receivables, saved collection-review flags and the QuickBooks reconciliation queue.
 */
let viewRequest = 0

export async function booksView() {
  const request = ++viewRequest, route = location.hash, identity = window.__me
  setPage(settingT("settings-extra.books.k9da7f76bc81d","Books"), '', ("<span class=\"dim\">"+settingH("settings-extra.books.k5ccc2e8715d7","Money")+"</span>"))
  $('#view').innerHTML = ("<div id=\"books-loading\" class=\"dim\" role=\"status\">"+settingH("settings-extra.books.k37f29dec989f","Adding it up…")+"</div>")
  const loading = $('#books-loading')
  const current = () => request === viewRequest && loading.isConnected && route === location.hash && identity === window.__me
  /* The A/R aging report is open to every role — /api/reports/ar-aging carries no requireRole —
   * and "Books & A/R" is in every role's sidebar. /api/qbo/queue is manager-only, and this
   * Promise.all was unguarded, so for a STAFF account the 403 rejected the whole thing and the
   * page they were sent to showed an error instead of the receivables report they can read.
   * The QuickBooks half degrades to a line that says who can see it; the report renders. */
  try {
    const [aging, qbo, qs] = await Promise.all([
      api.get('/api/reports/ar-aging'),
      coreOnlyUI()?Promise.resolve({}):api.get('/api/qbo/queue').catch((e) => ({ forbidden: e?.status === 403, error: e?.message || 'unavailable' })),
      coreOnlyUI()?Promise.resolve(null):api.get('/api/qbo/status').catch(() => null),
    ])
    if (current()) render(aging, qbo, qs)
  } catch (error) {
    if (!current()) return
    loading.innerHTML = `<p role="alert">${esc(error.message)}</p><button class="btn" id="books-retry">${settingH("settings-extra.books.kd8b8392e2c54","Try again")}</button>`
    $('#books-retry').onclick = booksView
  }
}

function render(aging, qbo, qs) {
  const t = aging.totals
  const review = aging.collection_review
  const invoiceRow = i => `<div class="card card-b" style="margin-top:10px;overflow-wrap:anywhere">
    <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
      <a href="#/invoices/${i.id}"><strong>${esc(i.number)}</strong></a>
      <strong>${i.balance > 0 ? settingH('settings-extra.books.amountDue','{amount} due',{amount:money(i.balance)}) : i.balance < 0 ? settingH('settings-extra.books.creditBalance','Credit balance {amount}',{amount:money(-i.balance)}) : settingT("settings-extra.books.kdd91e5e33ee6","No balance due")}</strong>
    </div>
    <p class="dim">${esc(i.company || i.contact_name)} · ${i.due_date ? settingH('settings-extra.books.dueDate','Due {date}',{date:i.due_date}) : settingT("settings-extra.books.k51d8a4e24fbe","No due date saved; aging uses invoice date")}</p>
    <p>Net invoice ${money(i.amount_due)} · Recorded payments ${money(i.amount_paid)} · Active credits ${money(i.credit_total)}</p>
    ${i.payment_review ? `<p><span class="pill amber">${settingH("settings-extra.books.ka697806d7cf0","Review before collecting")}</span> ${esc(i.payment_review)}</p>` : ''}
  </div>`
  const kpi = (label, v, danger) => `<div class="kpi${danger && v > 0 ? ' bad' : ''}"><div class="lbl">${esc(label)}</div><div class="val${danger && v > 0 ? ' bad' : ''}">${money(v)}</div></div>`
  const custRow = (c) => `
    <tr>
      <td><a href="#/contacts/${c.contact_id}">${esc(c.company || c.name)}</a></td>
      <td class="r">${c.current ? money(c.current) : '<span class="dim">—</span>'}</td>
      <td class="r">${c.d30 ? money(c.d30) : '<span class="dim">—</span>'}</td>
      <td class="r">${c.d60 ? money(c.d60) : '<span class="dim">—</span>'}</td>
      <td class="r${c.d90 + c.d90p > 0 ? ' bad' : ''}">${c.d90 + c.d90p ? money(c.d90 + c.d90p) : '<span class="dim">—</span>'}</td>
      <td class="r"><strong>${money(c.total)}</strong></td>
      <td class="r"><a class="btn ghost sm" href="/api/contacts/${c.contact_id}/statement.pdf" target="_blank">${settingH("settings-extra.books.k6171b2a46120","Statement")}</a></td>
    </tr>`

  // What the status column says, in words a bookkeeper uses. `manual` is a row only a person can
  // finish (a credit memo, a refund); it is parked at once instead of being retried six times.
  const QBO_STATE = { ok: [settingT("settings-extra.books.k5da22fe4f7ac","Synced"), 'green'], pending: [settingT("settings-extra.books.k6e293a8c009e","Waiting"), 'amber'], retrying: [settingT("settings-extra.books.k654cc92fd463","Will retry"), 'amber'], syncing: [settingT("settings-extra.books.kb8ed5279e897","Sending…"), 'amber'],
    failed: [settingT("settings-extra.books.k031a8f0f659d","Failed"), 'red'], manual: [settingT("settings-extra.books.k539340f98e28","Enter by hand"), 'red'], dismissed: [settingT("settings-extra.books.kc4164f01d92f","Done by hand"), ''] }
  const qboRow = (r) => { const [label, tone] = QBO_STATE[r.status] || [r.status, 'amber']; return `
    <tr>
      <td data-label="Invoice">${r.invoice_number ? `<a href="#/invoices/${r.entity_id}">${esc(r.invoice_number)}</a>` : `#${esc(r.entity_id)}`}<div class="dim t-2xs">${esc(r.contact_name || '')}</div></td>
      <td class="r" data-label="Amount">${money(r.amount_due || 0)}</td>
      <td data-label="Status"><span class="pill ${tone}">${esc(label)}</span></td>
      <td class="dim qbo-detail" data-label="Detail">${esc(r.error || (r.qbo_id ? `In QuickBooks as #${r.qbo_id}` : ''))}</td>
      <td class="r">${r.status === 'dismissed'
        ? `<button class="btn ghost sm" data-qbo-requeue="${r.id}">${settingH("settings-extra.books.k948ef4f2ca47","Send to QuickBooks")}</button>`
        : r.status === 'manual' ? `<button class="btn sm" data-qbo-dismiss="${r.id}">${settingH("settings-extra.books.k95acc4a22bde","Mark done")}</button> <button class="btn ghost sm" data-qbo-retry="${r.id}">${settingH("settings-extra.books.k942087cc2d41","Retry")}</button>`
        : r.status !== 'ok' ? `<button class="btn sm" data-qbo-retry="${r.id}">${settingH("settings-extra.books.k942087cc2d41","Retry")}</button> <button class="btn ghost sm" data-qbo-dismiss="${r.id}">${settingH("settings-extra.books.k48845bff334a","Dismiss")}</button>` : ''}</td>
    </tr>` }

  const owner = !!qs?.can_configure
  const today = new Date().toISOString().slice(0, 10)
  // Setup: the shop's own Intuit app, like every other connection here. Shown until connected,
  // and again (collapsed) afterwards so the keys or environment can be changed.
  const qboSetup = (open) => !qs ? '' : `
    <details class="qbo-setup"${open ? ' open' : ''}>
      <summary class="fold-sum">${qs.connected ? settingT("settings-extra.books.k1bad427a3bef","App keys and options") : settingT("settings-extra.books.k937f84efa751","Set up the connection")}</summary>
      ${owner ? `
      <p class="dim">${settingH("settings-extra.books.ka9c958153d4b","QuickBooks connects through an Intuit app that belongs to your shop. Create one free at")} <strong>developer.intuit.com → My Hub → App dashboard</strong> ${settingH("settings-extra.books.k9f352cfdc86c","(scope: Accounting), then paste its two keys below.")}</p>
      <div class="field"><label class="lbl" for="qbo-redirect">${settingH("settings-extra.books.kdb16016ff2a2","Redirect URI to add in your Intuit app (Keys & credentials → Redirect URIs)")}</label>
      <div class="row qbo-copy"><input class="input" id="qbo-redirect" readonly value="${esc(qs.redirect_uri)}"><button class="btn ghost sm" type="button" id="qbo-copy">${settingH("settings-extra.books.ke21f935f11d7","Copy")}</button></div></div>
      <div class="qbo-grid">
        <div class="field"><label class="lbl" for="qbo-client-id">Client ID</label><input class="input" id="qbo-client-id" autocomplete="off" spellcheck="false" value="${esc(qs.client_id)}"></div>
        <div class="field"><label class="lbl" for="qbo-client-secret">Client Secret</label><input class="input" id="qbo-client-secret" type="password" autocomplete="new-password" placeholder="${qs.client_secret_set ? settingT("settings-extra.books.k8cf20a5f25e7","Saved — leave blank to keep it") : ''}"></div>
        <div class="field"><label class="lbl" for="qbo-env">${settingH("settings-extra.books.k27da54dbcdf4","Keys are for")}</label><select class="input" id="qbo-env"><option value="production"${qs.environment === 'production' ? ' selected' : ''}>${settingH("settings-extra.books.kde6bd03afd4b","Production (your real books)")}</option><option value="sandbox"${qs.environment === 'sandbox' ? ' selected' : ''}>${settingH("settings-extra.books.k6c3035e3a124","Sandbox (Intuit test company)")}</option></select></div>
        <div class="field"><label class="lbl" for="qbo-tax">${settingH("settings-extra.books.k2d3121072b6f","Sales tax goes to")}</label><select class="input" id="qbo-tax"><option value="liability"${qs.tax_mode === 'liability' ? ' selected' : ''}>${esc(qs.tax_account)} (a liability)</option><option value="income_line"${qs.tax_mode === 'income_line' ? ' selected' : ''}>${settingH("settings-extra.books.k486e0842ddb6","A plain invoice line (counts as income)")}</option></select></div>
      </div>
      <label class="row qbo-auto"><input type="checkbox" id="qbo-autosync"${qs.autosync ? ' checked' : ''}> ${settingH("settings-extra.books.k6d6759e009fb","Send invoices and payments automatically as they happen")}</label>
      <div class="row qbo-actions">
        <button class="btn${qs.connected ? ' ghost' : qs.client_id && qs.client_secret_set ? ' ghost' : ''}" type="button" id="qbo-save">${settingH("settings-extra.books.k1509f561f241","Save")}</button>
        ${qs.connected ? '' : `<button class="btn${qs.client_id && qs.client_secret_set ? '' : ' ghost'}" type="button" id="qbo-connect"${qs.client_id && qs.client_secret_set ? '' : ' disabled'}>${settingH("settings-extra.books.k1cc096bc310c","Connect QuickBooks")}</button>`}
      </div>
      <p class="dim t-2xs">${settingH("display-labels.books.tax-item",'Sales tax is posted through an item named "{name}", created in QuickBooks on the first taxed invoice. Your keys stay on this server and are never shown again.',{name:qs.tax_item})}</p>`
      : ("<p class=\"dim\">"+settingH("settings-extra.books.kf0b4a7893d48","Only the shop owner can connect QuickBooks or change its keys.")+"</p>")}
    </details>`

  const qboXero = !qs ? '' : `
    <details class="qbo-setup" id="xero-export">
      <summary class="fold-sum">${settingH("settings-extra.books.kfb95c1185706","Export for Xero")}</summary>
      <p class="dim">${settingH("settings-extra.books.k74c1c954077a","A file, not a connection: invoices in Xero’s own import layout. In Xero, go to Invoices → Import; they arrive as drafts for you to approve. Voided and imported-history invoices are left out.")}</p>
      <div class="qbo-grid">
        <div class="field"><label class="lbl" for="xero-from">${settingH("settings-extra.books.k218197693424","From")}</label><input class="input" type="date" id="xero-from" value="${today.slice(0, 8)}01"></div>
        <div class="field"><label class="lbl" for="xero-to">${settingH("settings-extra.books.kf4b06ef6d3c8","To")}</label><input class="input" type="date" id="xero-to" value="${today}"></div>
        <div class="field"><label class="lbl" for="xero-account">${settingH("settings-extra.books.k60e559f61a8f","Sales account code")}</label><input class="input" id="xero-account" value="200" maxlength="20"></div>
        <div class="field"><label class="lbl" for="xero-tax">${settingH("settings-extra.books.k8b06cd6c9115","Tax rate name in Xero")}</label><input class="input" id="xero-tax" value="Tax on Sales" maxlength="60"></div>
      </div>
      <div class="row qbo-actions"><button class="btn ghost" type="button" id="xero-download">${settingH("settings-extra.books.ka4023b89022f","Download CSV")}</button></div>
    </details>`

  const qboBody = !qbo.counts
    ? `<p class="dim">${qbo.forbidden
        ? settingT("settings-extra.books.k28bb5b66395d","The QuickBooks queue is visible to managers and owners. The receivables report above is yours to use.")
        : `The QuickBooks queue could not be loaded — ${esc(qbo.error || 'unavailable')}.`}</p>`
    : !qbo.connected
    ? `<p>${settingH("settings-extra.books.kd19813e3b916","Not connected. Once connected, every invoice and payment is sent to QuickBooks as it happens, and this card shows what went and what did not.")}</p>
       ${qbo.counts.open ? `<p class="bad">${qbo.counts.open} invoice${qbo.counts.open === 1 ? ' is' : 's are'} waiting — connect QuickBooks and ${qbo.counts.open === 1 ? 'it' : 'they'} will go through.</p>` : ''}
       ${qboSetup(true)}
       <p class="dim t-2xs">${settingH("settings-extra.books.k882532fe5b2f","Prefer a file?")} <a href="/api/export/quickbooks.iif">${settingH("settings-extra.books.kff40f40b1b7d","Download an IIF export")}</a> ${settingH("settings-extra.books.kaa52108194c2","that imports into QuickBooks Desktop.")}</p>`
    : `${qs?.needs_reconnect ? `<div class="qbo-alert" role="alert"><strong>${settingH("settings-extra.books.k2293fe6b43ed","QuickBooks needs to be reconnected.")}</strong> The sign-in expired or was revoked, so nothing is being sent. Everything waiting stays queued. ${owner ? ("<button class=\"btn sm\" type=\"button\" id=\"qbo-connect\">"+settingH("settings-extra.books.ka3ab8db6a369","Reconnect QuickBooks")+"</button>") : settingT("settings-extra.books.k101820cee941","Ask the shop owner to reconnect.")}</div>` : ''}
       <p class="qbo-who"><strong>${esc(qs?.company_name || settingT("settings-extra.books.k623c13ff4767","QuickBooks company"))}</strong>${qs?.environment === 'sandbox' ? (" <span class=\"pill amber\">"+settingH("settings-extra.books.k67fc62497e85","Sandbox")+"</span>") : ''}
         <span class="dim">· ${qs?.last_sync_at ? `last sent ${esc(fmtDate(qs.last_sync_at))}` : 'nothing sent yet'} · automatic sending ${qbo.autosync ? 'on' : 'off'}</span></p>
       <div class="row qbo-counts">
         <span><strong>${qbo.counts.ok}</strong> ${settingH("settings-extra.books.k490eaa1b7c04","synced")}</span><span><strong>${qbo.counts.open}</strong> ${settingH("settings-extra.books.k80cfa3e7f28d","waiting")}</span>
         <span${qbo.counts.failed ? ' class="bad"' : ''}><strong>${qbo.counts.failed}</strong> ${settingH("settings-extra.books.k5d28a90f4498","failed")}</span>
         <span${qbo.counts.manual ? ' class="bad"' : ''}><strong>${qbo.counts.manual || 0}</strong> ${settingH("settings-extra.books.k3b15b9984a6e","to enter by hand")}</span>
         <span class="qbo-push"><button class="btn${qs?.needs_reconnect ? ' ghost' : ''} sm" type="button" id="qbo-sync-now">${settingH("settings-extra.books.k885e8f48bd70","Sync now")}</button>
         ${qbo.counts.failed ? ("<button class=\"btn ghost sm\" type=\"button\" id=\"qbo-retry-failed\">"+settingH("settings-extra.books.k3f777aa4a1cb","Retry all failed")+"</button>") : ''}</span>
       </div>
       ${qbo.rows.length ? `<div class="qbo-log" role="region" aria-label="${settingH("settings-extra.books.k4c17d1afb033","QuickBooks sync log")}" tabindex="0"><table class="tbl stack">
         <thead><tr><th>${settingH("settings-extra.books.kb832002da297","Invoice")}</th><th class="r">${settingH("settings-extra.books.k49e96d7cdf58","Amount")}</th><th>${settingH("settings-extra.books.k920e413c7d41","Status")}</th><th>${settingH("settings-extra.books.kfb5f27d5457c","Detail")}</th><th></th></tr></thead>
         <tbody>${qbo.rows.map(qboRow).join('')}</tbody>
       </table></div>` : ("<p class=\"dim\">"+settingH("settings-extra.books.kf09c94301b5d","Nothing sent yet — the next invoice or payment will appear here.")+"</p>")}
       ${qboSetup(false)}
       <div class="row qbo-actions">
         <button class="btn ghost sm" type="button" id="qbo-disconnect">${settingH("settings-extra.books.kb2d7bbb68468","Disconnect QuickBooks")}</button>
         <span class="dim t-2xs">${settingH("settings-extra.books.k4c29a77956bf","Removes the saved keys and tokens. Nothing already in QuickBooks is touched.")}</span>
       </div>`

  $('#view').innerHTML = `
    <div id="books-page">
    <div class="kpis">
      ${kpi(settingT("settings-extra.books.ke0d1b68224bf","Current"), t.current)} ${kpi(settingT("settings-extra.books.k8e01ea7c121b","1–30 days"), t.d30)} ${kpi('31–60', t.d60, true)} ${kpi('61–90', t.d90, true)} ${kpi('90+', t.d90p, true)}
      ${kpi(settingT("settings-extra.books.kd8d21ce107de","Total receivable"), t.due)}
    </div>

    ${review ? `<section class="card card-b" aria-labelledby="collection-review-title">
      <h2 id="collection-review-title">${settingH("settings-extra.books.k41810772d6ff","Collection review")}</h2>
      <p><strong>${money(review.due)}</strong> ${settingH("settings-extra.books.ka6f823f227bd","of receivables are on invoices marked for review.")} <strong>${money(review.unpaused_due)}</strong> ${settingH("settings-extra.books.kda88b7e2da28","have no saved review flag.")}</p>
      <p class="dim">${settingH("settings-extra.books.kca6eccc0f051","The full receivable remains in the aging report. A missing review flag is not a confirmation that a payment request is safe. Credits are already included in net invoice amounts; they do not record a cash refund.")}</p>
      ${review.count ? `<details open><summary>${settingH("display-labels.books.review-count","Review before collecting: {count} invoices",{count:review.count})}</summary>
        ${review.no_balance_count ? `<p>${review.no_balance_count} flagged invoice${review.no_balance_count === 1 ? ' has' : 's have'} no positive balance.${review.overpaid ? ` Their credit balances total ${money(review.overpaid)} and are not subtracted from other receivables.` : ''}</p>` : ''}
        ${review.invoices.map(invoiceRow).join('')}</details>` : ("<p>"+settingH("settings-extra.books.k9e5cd49acbaf","No invoices currently have a saved payment-review flag.")+"</p>")}
    </section>` : ''}

    <div class="card">
      <div class="card-h"><h3>${settingH("settings-extra.books.kfbaefd6c33be","Who owes you, and how late")} <span class="dim" style="font-weight:400;font-size:12px">${settingH("display-labels.common.as-of","As of {date}",{date:fmtDate(aging.as_of)})}</span></h3></div>
      ${aging.customers.length ? `<div style="overflow-x:auto" role="region" aria-label="${settingH("settings-extra.books.k79b2896531bc","Receivables aging by customer")}" tabindex="0"><table class="tbl">
        <tr><th>${settingH("settings-extra.books.kbf3763383aaf","Customer")}</th><th class="r">${settingH("settings-extra.books.ke0d1b68224bf","Current")}</th><th class="r">1–30</th><th class="r">31–60</th><th class="r">61+</th><th class="r">${settingH("settings-extra.books.kc9b3c38247f7","Total")}</th><th></th></tr>
        ${aging.customers.map(custRow).join('')}
      </table></div>
      <div class="card-b"><h3>${settingH("settings-extra.books.kfc799c7371bf","Invoice details")}</h3>${aging.customers.map(c => `<details style="margin-top:12px"><summary>${esc(c.company || c.name)} · ${settingH("display-labels.common.invoice-count","Invoices: {count}",{count:c.invoices.length})} · ${money(c.total)}</summary>${c.invoices.map(invoiceRow).join('')}</details>`).join('')}</div>` : empty('check', settingT("settings-extra.books.k9b14b64a288e","No positive balances"), review?.count ? settingT("settings-extra.books.k245e0f48cab4","Review the flagged invoices above before closing the books.") : settingT("settings-extra.books.keafe08116068","No non-void invoices have a positive balance."))}
    </div>

    ${coreOnlyUI()?'':`<div class="card card-b" id="qbo-card">
      <h2>QuickBooks Online <span class="pill">${settingH("settings-extra.books.k703390318bd5","Beta")}</span> <span class="dim qbo-oneway">${settingH("settings-extra.books.kb3975385888c","One-way: ЭСКИЗ → QuickBooks")}</span></h2>
      ${coreOnlyUI()?'':qboBody}
      ${qbo.counts ? qboXero : ''}
    </div>`}
    </div>`

  // The only way to take QuickBooks back out. Its keys and tokens are all secrets, so blanking
  // them on the settings form was a deliberate no-op and there was no route that cleared them —
  // a shop whose bookkeeper left could not disconnect the books from any screen.
  if ($('#qbo-disconnect')) $('#qbo-disconnect').onclick = () => confirmModal(settingT("settings-extra.books.k916fa1c1d748","Disconnect QuickBooks?"),
    settingT("settings-extra.books.k05550c8b21bc","The saved app keys and tokens are removed from this shop. Invoices already synced stay in QuickBooks, and anything waiting will queue until you connect again."),
    async () => {
      try { await api.post('/api/settings/disconnect/quickbooks', {}); toast(settingT("settings-extra.books.kfc1fe7b040c3","QuickBooks disconnected")); booksView() }
      catch (e) { toast(e.message, true) }
    }, settingT("settings-extra.books.kacfc5be785a9","Disconnect"))

  // Back from Intuit's consent page: say so once, then drop the marker so a refresh does not repeat it.
  if (/[?&]qbo=connected\b/.test(location.hash)) {
    toast(settingT("settings-extra.books.kf8f3830617cc","QuickBooks connected"))
    if (typeof history !== 'undefined') history.replaceState(null, '', '#/books')
  }
  if ($('#qbo-copy')) $('#qbo-copy').onclick = () => copyText($('#qbo-redirect').value, settingT("settings-extra.books.k82b7d4b07e07","Redirect URI copied"))
  if ($('#qbo-save')) onceClick($('#qbo-save'), settingT("settings-extra.books.k23e39291d613","Saving…"), async () => {
    const body = { environment: $('#qbo-env').value, tax_mode: $('#qbo-tax').value, autosync: $('#qbo-autosync').checked }
    if ($('#qbo-client-id').value.trim()) body.client_id = $('#qbo-client-id').value.trim()
    if ($('#qbo-client-secret').value.trim()) body.client_secret = $('#qbo-client-secret').value.trim()
    try {
      const r = await api.put('/api/qbo/credentials', body)
      toast(r.needs_reconnect ? settingT("settings-extra.books.kd6a4db00334a","Saved — reconnect QuickBooks to use the new keys") : settingT("settings-extra.books.kb5c120b316c2","Saved"))
      booksView()
    } catch (e) { toast(e.message, true) }
  })
  // Connect and Reconnect are the same door: Intuit's consent page, then back here.
  if ($('#qbo-connect')) onceClick($('#qbo-connect'), settingT("settings-extra.books.k478eec9af45b","Opening QuickBooks…"), async () => {
    try { const r = await api.get('/api/qbo/connect'); location.href = r.url }
    catch (e) { toast(e.message, true) }
  })
  if ($('#qbo-sync-now')) onceClick($('#qbo-sync-now'), settingT("settings-extra.books.kb8ed5279e897","Sending…"), async () => {
    try {
      const r = await api.post('/api/qbo/sync-now', {})
      toast(r.needs_reconnect ? settingT("settings-extra.books.k77584e04e85b","QuickBooks needs to be reconnected") : r.synced ? `${r.synced} sent to QuickBooks${r.waiting ? `, ${r.waiting} still waiting` : ''}` : r.waiting ? `${r.waiting} could not be sent — see the reasons below` : settingT("settings-extra.books.k606da2112fe7","Nothing was waiting"), !!r.needs_reconnect)
      booksView()
    } catch (e) { toast(e.message, true) }
  })
  if ($('#qbo-retry-failed')) onceClick($('#qbo-retry-failed'), settingT("settings-extra.books.k37255b74c579","Queuing…"), async () => {
    try { const r = await api.post('/api/qbo/queue/retry-failed', {}); toast(`${r.requeued} back on the queue — press Sync now to send them`); booksView() }
    catch (e) { toast(e.message, true) }
  })
  if ($('#xero-download')) $('#xero-download').onclick = () => {
    const q = new URLSearchParams({ from: $('#xero-from').value, to: $('#xero-to').value, account: $('#xero-account').value.trim() || '200', tax: $('#xero-tax').value.trim() || 'Tax on Sales' })
    location.href = `/api/xero/invoices.csv?${q}`
  }

  onOnce($('#view'), '[data-qbo-retry]', async (e) => {
    const btn = e.target.closest('[data-qbo-retry]')
    btn.disabled = true; btn.textContent = settingT("settings-extra.books.ka16c8b1c9595","Retrying…")
    try { await api.post(`/api/qbo/queue/${btn.dataset.qboRetry}/retry`); toast(settingT("settings-extra.books.k557da09d1144","Synced to QuickBooks")); booksView() }
    catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = settingT("settings-extra.books.k942087cc2d41","Retry") }
  })
  onOnce($('#view'), '[data-qbo-dismiss]', async (e) => {
    const btn = e.target.closest('[data-qbo-dismiss]')
    try { await api.post(`/api/qbo/queue/${btn.dataset.qboDismiss}/dismiss`); booksView() }
    catch (err) { toast(err.message, true) }
  })
  // Dismiss used to be a one-way door: a dismissed row rendered no buttons, the sweep only ever
  // claims 'pending'/'retrying', and enqueueQbo needs another payment on an already-paid invoice.
  // One mis-click marked collected money as dealt-with for good, escapable only with sqlite3.
  onOnce($('#view'), '[data-qbo-requeue]', async (e) => {
    const btn = e.target.closest('[data-qbo-requeue]')
    btn.disabled = true
    try { await api.post(`/api/qbo/queue/${btn.dataset.qboRequeue}/requeue`); toast(settingT("settings-extra.books.ka70876f8ed56","Queued — it will go on the next sweep")); booksView() }
    catch (err) { toast(err.message, true); btn.disabled = false }
  })
}
