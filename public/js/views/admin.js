import {coreOnlyUI} from '../shared/core-mode.js'
import { t as settingT, th as settingH, localizeErrorMessage, getLanguage } from '../i18n.js'
import { api, $, esc, money, fmtDate, setPage, on, modal, closeModal, confirmModal, toast, go, empty, routeToken, routeIsCurrent } from '../core.js'
import { t, th } from '../i18n.js'
import { isUpdateOperator } from './updates.js'

/**
 * Platform Control Room — the admin's cockpit over every shop on this deployment. Only reachable by
 * the deployment's admin (PSC_ADMIN_EMAIL); the API gates every call the same way. Lets the admin
 * spin up a client's shop, sign in to set it up for them, suspend/reactivate, and remove accounts.
 */
let adminRequest=0
export async function adminView() {
  const token=routeToken(), request=++adminRequest
  const current=()=>routeIsCurrent(token)&&request===adminRequest
  const actions=`<button class="btn primary" id="ad-new">${th('updates.admin_new_shop','+ New client shop')}</button>`
  setPage(t('nav.control_room','Control Room'),actions)
  let data
  try { data = await api.get('/api/admin/shops') } catch (e) {
    if(!current())return
    // A shop owner who types #/admin, or a deployment with no PSC_ADMIN_EMAIL, lands here. Say what
    // the screen is and why it is closed, with a way out, instead of a bare line of grey text.
    setPage(t('nav.control_room','Control Room'))
    const denied = e.status === 401 || e.status === 403 || /admin/i.test(e.message || '')
    $('#view').innerHTML = `<div class="card">${denied
      ? empty('admin', settingT("settings-extra.admin.kf9f39f102b63","Control Room is for the deployment admin"), settingT("settings-extra.admin.k85d7c643cc90","This screen manages every shop on this server. It opens for the account set as PSC_ADMIN_EMAIL when the server starts."), ("<a class=\"btn ghost\" href=\"#/\">"+settingH("settings-extra.admin.k83173007758c","Back to Today")+"</a>"))
      : empty('alert', settingT("settings-extra.admin.k4c7e7afcdb7d","Control Room did not load"), localizeErrorMessage(e.message) || at('server_unavailable','The server did not answer.'), ("<button class=\"btn\" type=\"button\" id=\"ad-retry\">"+settingH("settings-extra.admin.kd8b8392e2c54","Try again")+"</button>"))}</div>`
    $('#ad-retry')?.addEventListener('click', () => adminView())
    return
  }
  if(!current())return
  if(isUpdateOperator(window.__me)) setPage(t('nav.control_room','Control Room'),`<a class="btn ghost" href="#/admin/updates">${th('updates.title','System updates')}</a>${actions}`)
  let usage
  try { usage = await api.get('/api/admin/usage') } catch { usage = {available:false} }
  if(!current())return
  const shops = (data.shops || []).map(s => ({...s, usage:usage.shops?.find(u=>u.id===s.id)}))
  const active = shops.filter((s) => s.status !== 'suspended').length
  const suspended = shops.length - active
  const revenue = shops.reduce((a, s) => a + (Number(s.revenue) || 0), 0)

  const drafts = new Map(Array.from(document.querySelectorAll('#ad-rows select[data-ad-kind]'), el=>[el.dataset.adKind, {value:el.value, original:el.dataset.original}]).filter(([,d])=>d.value!==d.original))
  $('#view').innerHTML = `
    <div class="admin-workspace">
      <div class="admin-kpis">
        ${kpi(shops.length, at('accounts','Organizations'))}
        ${kpi(active, at('enabled','Active organizations'))}
        ${kpi(suspended, at('suspended','Suspended organizations'))}
        ${kpi(money(revenue), at('collected','Collected across organizations'))}
      </div>
      <section class="card admin-usage" aria-labelledby="ad-usage-title"><div class="card-b">
        <h2 id="ad-usage-title">${settingH("settings-extra.admin.k19b38d6b8efe","Customer usage")}</h2>
        ${usage.available ? `<dl class="admin-usage-kpis">
          ${metric(ah('active7','Active in 7 days'), usage.customers_active7)}
          ${metric(ah('active30','Active in 30 days'), usage.customers_active30)}
          ${metric(ah('confirmed','Confirmed customers'), usage.customer_shops)}
          ${metric(ah('unreviewed','Not classified'), usage.unreviewed)}
        </dl><details class="admin-method"><summary>${ah('method','How activity is counted')}</summary>
          <div class="admin-method-copy"><p>${ah('started','Measurement started: {date} UTC.',{date:utcDate(usage.started_at)})}</p><p>${ah('method_text','Counts successful browser changes to customers, estimates, invoices, jobs and opportunities after a fresh member sign-in. Excludes support sign-ins, API integrations, reads and marked synthetic checks. Older sessions show uncertain activity until the next sign-in. Browser signals are not proof of a human.')}</p><p>${ah('method_caution','Review account classifications before interpreting adoption. Zero does not mean no use before measurement began. Windows include today and the previous 6 or 29 UTC dates.')}</p></div>
        </details>` : `<p role="status">${settingH("settings-extra.admin.k5eed86b748ab","Usage measurement unavailable. No adoption count can be reported.")}</p>`}
      </div></section>
      <section aria-labelledby="ad-list-title"><h2 class="admin-list-title" id="ad-list-title">${ah('accounts','Organizations')}</h2>
        <div id="ad-rows" class="admin-rows">${shops.length ? shops.map(row).join('') : `<div class="card card-b dim">${settingH("settings-extra.admin.k79028331f18b","No client shops yet — add your first one.")}</div>`}</div>
      </section>
    </div>`
  // Preserve other unsaved classifications on a successful refresh. Never silently
  // reapply a value after a concurrent change to its saved classification.
  for(const el of document.querySelectorAll('#ad-rows select[data-ad-kind]')){
    const draft=drafts.get(el.dataset.adKind)
    if(draft && draft.original===el.dataset.original && [...el.options].some(o=>o.value===draft.value))el.value=draft.value
    syncKindButton(el)
    el.addEventListener('change',()=>syncKindButton(el))
  }

  $('#ad-new').onclick = () => newShopModal()

  on($('#ad-rows'), '[data-act]', async (e, t) => {
    const id = +t.dataset.id; const act = t.dataset.act; const name = t.dataset.name || at('this_shop','this organization')
    if (act === 'classification') {
      const card=t.closest('.admin-shop'), select=card?.querySelector('select[data-ad-kind]')
      if(!select || select.disabled || t.disabled || select.value===select.dataset.original)return
      const kind=select.value, notice=card.querySelector('.admin-kind-notice')
      select.disabled=true; t.disabled=true; t.setAttribute('aria-busy','true'); notice.classList.remove('admin-error'); notice.textContent=at('saving','Saving…')
      try {
        await api.post(`/api/admin/shops/${id}/classification`,{kind})
        select.dataset.original=kind
        if(card.isConnected && current())await adminView()
      } catch(ex) {
        if(card.isConnected){notice.textContent=localizeErrorMessage(ex.message) || at('save_failed','Classification was not saved.');notice.classList.add('admin-error')}
      } finally {
        if(card.isConnected){select.disabled=false;t.removeAttribute('aria-busy');syncKindButton(select)}
      }
    } else if (act === 'hosting') {
      await hostingReviewModal(id,name)
    } else if (act === 'signin') {
      confirmModal(at('signin_title','Sign in as {name}?',{name}), settingT("settings-extra.admin.k267a81c04ed2","Your admin session will switch to their shop. Sign back in to your own account afterward."), async () => {
        try { await api.post(`/api/admin/shops/${id}/signin`, {}); location.href = '/' } catch (ex) { toast(ex.message, true) }
      }, settingT("settings-extra.admin.k4e48cf503df9","Sign in as shop"))
    } else if (act === 'suspend' || act === 'activate') {
      if(t.disabled)return
      t.disabled=true
      try { await api.post(`/api/admin/shops/${id}/status`, { status: act === 'suspend' ? 'suspended' : 'active' }); if(current())await adminView() }
      catch (ex) { toast(ex.message, true) }
      finally { if(t.isConnected)t.disabled=false }
    } else if (act === 'delete') {
      deleteShopModal(id, name)
    }
  })
}

function deleteShopModal(tenantId, name) {
  const rows = $('#ad-rows')
  modal({
    title: at('delete_title','Delete {name}?',{name}),
    body: `<p>${settingH("settings-extra.admin.kfd537826c2cc","This permanently removes the shop's accounts, jobs, invoices and customers. This can't be undone.")}</p>
      <p>${settingH("settings-extra.admin.k0d66d44530a8","Recorded hosting subscriptions must have ended in Stripe before deletion can proceed. Hosting payment records are retained for reconciliation.")}</p>
      <p id="shop-delete-status" class="dim" role="status" aria-live="polite"></p>
      <p id="shop-delete-error" role="alert"></p>`,
    footer: ("<button class=\"btn ghost\" data-close>"+settingH("settings-extra.admin.k19766ed6ccb2","Cancel")+"</button><button class=\"btn danger\" id=\"shop-delete-go\">"+settingH("settings-extra.admin.k02ed7780e558","Verify and delete")+"</button>"),
    onMount: bg => {
      const button = $('#shop-delete-go', bg)
      let pending = false
      button.onclick = async () => {
        if (pending) return
        pending = true; button.disabled = true; button.textContent = at('checking_delete','Checking before deletion…')
        $('#shop-delete-error', bg).textContent = ''
        $('#shop-delete-status', bg).textContent = at('checking_delete_hint','Checking hosting before removal. Closing does not cancel the request.')
        try {
          const r = await api.del(`/api/admin/shops/${tenantId}`)
          // A delayed deletion must not close another dialog or replace a screen the admin opened.
          if (!bg.isConnected) return
          closeModal()
          if (r && r.dataRemoved === false) toast(r.warning || at('data_on_disk','The organization was removed but its data is still on disk.'), true)
          else toast(settingT("settings-extra.admin.k40c20fb238e3","Shop deleted"))
          if (rows?.isConnected) await adminView()
        } catch (error) {
          if (bg.isConnected) $('#shop-delete-error', bg).textContent = localizeErrorMessage(error.message)
        } finally {
          pending = false
          if (bg.isConnected) {
            button.disabled = false; button.textContent = at('retry_delete','Verify and delete')
            $('#shop-delete-status', bg).textContent = ''
          }
        }
      }
    },
  })
}

function at(key, fallback, params) {return settingT('settings-extra.admin.'+key,fallback,params)}
function ah(key, fallback, params) {return settingH('settings-extra.admin.'+key,fallback,params)}
const utcDate = value => {
  const d = new Date(value)
  if(!value || !Number.isFinite(d.getTime()))return '—'
  return new Intl.DateTimeFormat(getLanguage()==='ru'?'ru-RU':'en-GB',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(d)
}
const kpi = (value,label) => `<div class="card admin-kpi"><div class="card-b"><strong>${esc(value)}</strong><span class="dim">${esc(label)}</span></div></div>`
const metric = (label,value) => `<div><dt>${label}</dt><dd>${esc(value ?? '—')}</dd></div>`
const accountKinds = [
  ['unreviewed','Not classified'],['customer','Confirmed customer'],['demo','Demo'],['test','Test'],['internal','Internal']
]
const syncKindButton = select => {
  const button=select.closest('.admin-shop')?.querySelector('[data-act=classification]')
  if(button)button.disabled=select.disabled||select.value===select.dataset.original
}
function row(s) {
  const suspended = s.status === 'suspended'
  const statusPill = suspended
    ? ("<span class=\"pill red\">"+settingH("settings-extra.admin.ke392a3891c07","Suspended")+"</span>")
    : ("<span class=\"pill green\">"+settingH("settings-extra.admin.k92c1cdfdf4cb","Enabled")+"</span>")
  const original=accountKinds.some(([k])=>k===s.usage?.kind)?s.usage.kind:'unreviewed'
  const id=esc(s.id), title=esc(s.shop_name || '—')
  return `<article class="card admin-shop" aria-labelledby="ad-name-${id}">
    <div class="admin-shop-head"><div class="admin-shop-identity">
      <div class="admin-shop-title"><h3 id="ad-name-${id}">${title}</h3>${statusPill}</div>
      <div class="dim admin-slug">${ah('identifier','Identifier:')} ${esc(s.slug)}</div>
      <div class="admin-owner"><span class="dim">${settingH("settings-extra.admin.k4b1b8aa3608a","Owner")}</span><strong>${esc(s.owner_name || '—')}</strong><span class="dim">${esc(s.owner_email || '')}</span></div>
    </div>
    <dl class="admin-shop-metrics">
      ${metric(settingH("settings-extra.admin.kb80355750958","Invoices"),s.invoices)}
      ${metric(settingH("settings-extra.admin.kaabe76f1f4ec","Customers"),s.customers)}
      ${metric(settingH("settings-extra.admin.k1533d367e933","Collected"),money(s.revenue))}
      ${metric(settingH("settings-extra.admin.k0d39602dc3a2","Last login"),s.last_login ? fmtDate(s.last_login) : at('never','Never'))}
    </dl></div>
    <div class="admin-shop-footer"><div class="admin-activity">
      <h4>${ah('activity','Activity')}</h4>
      ${s.usage ? `<dl class="admin-activity-metrics">${metric(ah('work_days7','Days worked · 7 days'),s.usage.days7)}${metric(ah('work_days30','Days worked · 30 days'),s.usage.days30)}${metric(ah('uncertain','Uncertain actions'),s.usage.uncertain_actions30)}</dl>` : `<span class="dim">${ah('measurement_unavailable','Measurement unavailable')}</span>`}
    </div><div class="admin-classification field">
      <label for="ad-kind-${id}">${settingH("settings-extra.admin.kdac7998fba76","Account type")}</label>
      <div class="admin-kind-control"><select class="input" id="ad-kind-${id}" data-ad-kind="${id}" data-original="${original}" aria-describedby="ad-kind-note-${id}" ${s.usage?'':'disabled'}>${accountKinds.map(([k,label])=>`<option value="${k}" ${original===k?'selected':''}>${ah('kind.'+k,label)}</option>`).join('')}</select>
      <button class="btn ghost" type="button" data-act="classification" data-id="${id}" disabled>${ah('save','Save')}</button></div>
      <span class="admin-kind-notice dim" id="ad-kind-note-${id}" role="status" aria-live="polite">${s.usage?ah('kind_hint','Used for activity statistics.'):ah('measurement_unavailable','Measurement unavailable')}</span>
    </div>
    <div class="admin-actions" role="group" aria-label="${ah('actions','Organization actions')}">
      ${coreOnlyUI()?'':`<button class="btn ghost" type="button" data-act="hosting" data-id="${id}" data-name="${title}">${settingH("settings-extra.admin.kb4ec9bba800b","Hosting")}</button>`}
      <button class="btn ghost" type="button" data-act="signin" data-id="${id}" data-name="${title}">${settingH("settings-extra.admin.kbfd402b2f6f3","Sign in")}</button>
      <button class="btn ghost" type="button" data-act="${suspended ? 'activate' : 'suspend'}" data-id="${id}" data-name="${title}">${suspended ? ah('reactivate','Reactivate') : ah('suspend','Suspend')}</button>
      <button class="btn danger" type="button" data-act="delete" data-id="${id}" data-name="${title}">${settingH("settings-extra.admin.ke2d0a54968ea","Delete")}</button>
    </div></div>
  </article>`
}

let hostingReviewRequest=0
async function hostingReviewModal(tenantId,name) {
  const request=++hostingReviewRequest, rows=$('#ad-rows')
  let data
  try { data=await api.get(`/api/admin/shops/${tenantId}/hosting`) }
  catch(error) { if(request===hostingReviewRequest && rows?.isConnected && !$('#modal-root')?.children.length) toast(error.message,true);return }
  // Another dialog or navigation may have happened during the request. Never replace its draft.
  if(request!==hostingReviewRequest || !rows?.isConnected || $('#modal-root')?.children.length) return
  const issues=data.anomalies || []
  const verifications=data.pending_verifications || []
  modal({
    title:at('hosting_title','Hosting — {name}',{name}),
    body:`<p>${settingH("settings-extra.admin.kea320b358837","Subscription:")} <strong>${esc(data.state?.status ? at('hosting_state.'+data.state.status,data.state.status) : at('none','None'))}</strong></p>
      ${data.intent ? `<p>${settingH("settings-extra.admin.ke1214d1bd1f7","Latest checkout:")} <strong>${esc(at('hosting_state.'+data.intent.state,data.intent.state))}</strong>${data.intent.session_id ? `<br><code class="hosting-session-id">${esc(data.intent.session_id)}</code>` : ''}</p>` : ("<p>"+settingH("settings-extra.admin.k30c716978b34","No current checkout.")+"</p>")}
      ${verifications.length ? `<p>${settingH("settings-extra.admin.k13f93328626f","A received hosting payment still needs verification. Check its current state in Stripe before starting another checkout or deleting the shop.")}</p>
        ${verifications.map(item=>`<section class="card hosting-recovery"><div class="card-b">
          <p><strong>${settingH("settings-extra.admin.k09af463c4fc5","Payment awaiting verification")}</strong></p>
          <p>${settingH("settings-extra.admin.k99e71f48c48f","Checkout")}<br><code>${esc(item.session_id)}</code></p>
          ${item.subscription_id ? `<p>${settingH("settings-extra.admin.k4999c6c6c7ba","Subscription")}<br><code>${esc(item.subscription_id)}</code></p>` : ''}
          <button type="button" class="btn ghost" data-hosting-check="${esc(item.id)}">${settingH("settings-extra.admin.k1b4c88a8bf59","Check payment")}</button>
        </div></section>`).join('')}` : ''}
      ${issues.length ? `<p>${settingH("settings-extra.admin.k4bf1ef387dff","Review each payment in the connected Stripe account. This action verifies its current state and records your review. Refunds and subscription changes must be handled in Stripe first.")}</p>
        ${issues.map(issue=>`<section class="card hosting-recovery"><div class="card-b">
          <p><strong>${settingH("settings-extra.admin.kbf30331cfa89","Payment needs review")}</strong><br>${esc(String(issue.code || '').replaceAll('_',' '))}</p>
          ${issue.session_id ? `<p>${settingH("settings-extra.admin.k99e71f48c48f","Checkout")}<br><code>${esc(issue.session_id)}</code></p>` : ''}
          ${issue.subscription_id ? `<p>${settingH("settings-extra.admin.k4999c6c6c7ba","Subscription")}<br><code>${esc(issue.subscription_id)}</code></p>` : ''}
          <div class="field"><label for="hosting-note-${issue.id}">${settingH("settings-extra.admin.k8d448815f6de","What did you check?")}</label><textarea class="input" id="hosting-note-${issue.id}" maxlength="1000" rows="3"></textarea></div>
          <button type="button" class="btn ghost" data-hosting-resolve="${esc(issue.id)}">${settingH("settings-extra.admin.k1a95fe857346","Verify and close review")}</button>
        </div></section>`).join('')}` : verifications.length ? '' : ("<p>"+settingH("settings-extra.admin.k45824c236b19","No unresolved payment reviews.")+"</p>")}
      ${data.resolved_anomalies?.length ? `<details class="hosting-recovery-details"><summary>${settingH("settings-extra.admin.k6fbb4059499c","Recent completed reviews")}</summary>
        ${data.resolved_anomalies.map(review=>`<div class="hosting-recovery"><strong>${esc(Number.isSafeInteger(review.resolved_at) && review.resolved_at > 0 && review.resolved_at <= 8640000000000000 ? fmtDate(new Date(review.resolved_at).toISOString()) : at('date_unavailable','Date unavailable'))}</strong><p>${esc(review.resolution_note || '')}</p></div>`).join('')}
      </details>` : ''}
      <p class="dim" id="hosting-review-error" role="alert"></p>`,
    footer:("<button class=\"btn ghost\" data-close>"+settingH("settings-extra.admin.k7d9eb7acb13e","Close")+"</button>"),
    onMount:bg=>{
      let pending=false
      on(bg,'[data-hosting-resolve],[data-hosting-check]',async(_event,button)=>{
        if(pending) return
        const verificationId=button.dataset.hostingCheck,anomalyId=button.dataset.hostingResolve
        const note=verificationId ? '' : $(`#hosting-note-${anomalyId}`,bg).value.trim()
        if(!verificationId && !note) { $('#hosting-review-error',bg).textContent=at('hosting_note_required','Enter what you checked in Stripe.');return }
        pending=true;button.disabled=true
        $('#hosting-review-error',bg).textContent=''
        try {
          if(verificationId) await api.post('/api/admin/hosting-verification/reconcile',{tenant_id:tenantId,verification_id:verificationId})
          else await api.post('/api/admin/hosting-checkout/resolve',{tenant_id:tenantId,anomaly_id:anomalyId,note})
          if(!bg.isConnected) return
          closeModal();toast(verificationId ? at('payment_checked','Payment checked. Review the current hosting details.') : at('review_saved','Payment review verified and recorded.'));await hostingReviewModal(tenantId,name)
        } catch(error) { if(bg.isConnected) $('#hosting-review-error',bg).textContent=error.message }
        finally { pending=false;button.disabled=false }
      })
    },
  })
}

function newShopModal() {
  modal({
    title: settingT("settings-extra.admin.k923f69b03ac0","New client shop"),
    body: `<div class="dim" style="font-size:13px;margin-bottom:14px">${settingH("settings-extra.admin.k0159cc35b5cd","Spin up a shop for a client. You'll get a one-time password to hand them — or sign in as the shop yourself to set it up.")}</div>
      <div class="field"><label for="ns-shop">${settingH("settings-extra.admin.kdf56949c683c","Shop name *")}</label><input class="input" id="ns-shop" placeholder="${settingH("settings-extra.admin.kb8aa5e3c8264","Milo's Prints")}"></div>
      <div class="grid2" style="margin-top:10px">
        <div class="field"><label for="ns-name">${settingH("settings-extra.admin.k0c19629c3116","Owner name")}</label><input class="input" id="ns-name" placeholder="${settingH("settings-extra.admin.kee0b7b1854e2","Milo")}"></div>
        <div class="field"><label for="ns-email">${settingH("settings-extra.admin.k4afbdea60669","Owner email *")}</label><input class="input" id="ns-email" type="email" placeholder="milo@example.com"></div>
      </div>
      <div class="field" style="margin-top:10px"><label for="ns-pw">${settingH("settings-extra.admin.k44e501f31b6f","Temp password (optional — auto-generated if blank)")}</label><input class="input" id="ns-pw" autocomplete="new-password" placeholder="${settingH("settings-extra.admin.k35f2dd8318ce","leave blank to auto-generate")}"></div>
      <div class="dim" id="ns-err" role="alert" style="color:var(--red);font-size:12px;display:none;margin-top:8px"></div>`,
    footer: `<button class="btn ghost" data-close>${settingH("settings-extra.admin.k19766ed6ccb2","Cancel")}</button><button class="btn" id="ns-go">${settingH("settings-extra.admin.k0774ef1780d4","Create shop")}</button>`,
    onMount: (bg) => {
      const err = (m) => { if(!bg.isConnected)return;const e = $('#ns-err', bg); e.textContent = localizeErrorMessage(m); e.style.display = '' }
      let pending=false
      // The response contains a one-time credential. Keep the dialog in place
      // while we wait rather than discarding it on backdrop/escape or a double tap.
      const blockPendingClose = e => {
        if(bg.isConnected && pending && ((e.type==='keydown' && e.key==='Escape') ||
          (e.type==='mousedown' && e.target===bg) ||
          (e.type==='click' && e.target.closest?.('[data-close]')))) {
          e.preventDefault();e.stopImmediatePropagation()
        }
      }
      for(const name of ['mousedown','click'])bg.addEventListener(name,blockPendingClose,true)
      $('#ns-go', bg).onclick = async () => {
        if(pending)return
        const button=$('#ns-go',bg)
        const shop_name = $('#ns-shop', bg).value.trim(), owner_email = $('#ns-email', bg).value.trim()
        if (!shop_name || !owner_email) return err(at('required','Organization name and owner email are required.'))
        try {
          pending=true;document.addEventListener('keydown',blockPendingClose,true);button.disabled=true;button.setAttribute('aria-busy','true');button.textContent=at('creating','Creating…');for(const close of bg.querySelectorAll('[data-close]'))close.disabled=true
          const r = await api.post('/api/admin/shops', { shop_name, owner_name: $('#ns-name', bg).value.trim(), owner_email, password: $('#ns-pw', bg).value.trim() })
          if(!bg.isConnected){toast(at('created_elsewhere','Organization created. The temporary password is no longer displayed.'));return}
          closeModal()
          modal({
            title: settingT("settings-extra.admin.k9268d9ba48b1","Shop created ✓"),
            body: `<div style="line-height:1.7"><strong>${esc(r.shop.shop_name)}</strong> ${settingH("settings-extra.admin.k6f9f7fa76341","is ready. Hand these to your client:")}<div class="card" style="margin-top:12px"><div class="card-b" style="font-size:13px">
              <div>${settingH("settings-extra.admin.k7aaf5e044b57","Sign-in:")} <strong>${location.origin}/login</strong></div>
              <div>${settingH("settings-extra.admin.k17507dcf8457","Email:")} <strong>${esc(r.shop.owner_email)}</strong></div>
              <div>${settingH("settings-extra.admin.k9fcaabdee8a3","Temp password:")} <strong>${esc(r.password)}</strong></div>
            </div></div><div class="dim" style="font-size:12px;margin-top:8px">${settingH("settings-extra.admin.ke427d0594da9","Save the password now — it isn't shown again.")}</div></div>`,
            footer: `<button class="btn" data-close>${settingH("settings-extra.admin.k11a6767d5674","Done")}</button>`,
            onMount: () => {}, wide: false,
          })
          adminView()
        } catch (e) { err(e.message || at('create_failed','Could not create the organization.')) }
        finally {pending=false;document.removeEventListener('keydown',blockPendingClose,true);if(bg.isConnected){button.disabled=false;button.removeAttribute('aria-busy');button.textContent=settingT('settings-extra.admin.k0774ef1780d4','Create shop');for(const close of bg.querySelectorAll('[data-close]'))close.disabled=false}}
      }
    },
  })
}
