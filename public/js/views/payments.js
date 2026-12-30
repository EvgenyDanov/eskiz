import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, $$, esc, setPage, toast, copyText, confirmModal } from '../core.js'
import { mountCollections } from '../shared/payment-collections.js'

let viewSequence = 0

export async function paymentsView() {
  const generation=++viewSequence, hash=location.hash, who=window.__me
  const current=()=>generation===viewSequence && location.hash===hash && window.__me===who
  setPage(settingT("settings-extra.payments.k745064d9e7f4","Payment connections"),("<a class=\"btn ghost\" href=\"#/setup\">"+settingH("settings-extra.payments.k0870818978e7","Back to setup")+"</a>"))
  let s, setup
  try { [{settings:s},setup]=await Promise.all([api.get('/api/settings'),api.get('/api/payments/setup').catch(e=>{if(e.status===403)return null;throw e})]) }
  catch(e) { if(!current())return; if(e.status===403) { $('#view').innerHTML=("<p>"+settingH("settings-extra.payments.ke3561215793b","An owner or manager connects payment accounts.")+"</p>");return } throw e }
  if(!current())return
  if(!setup) { $('#view').innerHTML=("<p>"+settingH("settings-extra.payments.ke3561215793b","An owner or manager connects payment accounts.")+"</p>");return }
  if(window.__EDITION==='lite') { $('#view').innerHTML=("<p>"+settingH("settings-extra.payments.k6d8b7618070a","This installation uses Stripe Connect.")+" <a href=\"#/settings?section=online\">"+settingH("settings-extra.payments.k2278709c9741","Manage its payment account in Settings.")+"</a></p><div id=\"payment-collections\"></div>");await mountCollections($('#payment-collections'));return }
  const secret=(key,label,hint)=>`<div class="field"><label for="pay-${key}">${label}</label><input class="input" type="password" autocomplete="new-password" name="${key}" id="pay-${key}" placeholder="${s[key+'_set'] ? 'Saved — leave blank to keep' : 'Paste credential'}"><small class="dim">${hint}</small></div>`
  const text=(key,label)=>`<div class="field"><label for="pay-${key}">${label}</label><input class="input" name="${key}" id="pay-${key}" value="${esc(s[key] || '')}"></div>`
  const callback=(id,url)=>url ? `<label for="${id}">${settingH("settings-extra.payments.kdc297ae9995b","Callback URL")}</label><input class="input" readonly id="${id}" value="${esc(url)}"><button class="btn ghost" type="button" data-copy="${id}">${settingH("settings-extra.payments.kb26d1037f1c2","Copy URL")}</button>${!url.startsWith('https://') ? ("<p class=\"setup-status\">"+settingH("settings-extra.payments.k39fda8cdc486","Local preview only. Payment callbacks need the public HTTPS address of your installation.")+"</p>") : ''}` : ("<p>"+settingH("settings-extra.payments.kf166b1f931bf","Set your public HTTPS address before enabling payment callbacks.")+"</p>")
  $('#view').innerHTML=`<div class="setup-workspace">
    <header class="setup-intro"><h1>${settingH("settings-extra.payments.kb92fda5debe4","Get paid into your account.")}</h1><p>${settingH("settings-extra.payments.kb6addb4dfb18","Choose a provider for invoice deposits, balances and gang-sheet checkout. You can always record cash, checks, bank transfers or payments taken elsewhere on an invoice. AI is never required.")}</p></header>
    <form id="payment-form">
    <section class="setup-section"><h2>${settingH("settings-extra.payments.kaa16405cf11c","1. Choose your payment provider")}</h2><div class="field"><label for="pay-provider">${settingH("settings-extra.payments.k689f430d1fb5","Online checkout")}</label><select class="input" name="payment_provider" id="pay-provider"><option value="off">${settingH("settings-extra.payments.kbbbcf58d20e0","Off — record payments manually")}</option><option value="stripe">Stripe</option><option value="authorize_net">Authorize.net</option></select></div><p class="setup-status">${setup.ready ? 'Credentials saved. Complete the callback setup and verify a test checkout before accepting real payments.' : settingT("tools-extra.payments.k4f89c35b503d","Online payment setup is incomplete or switched off.")}</p></section>
    <section class="setup-section" id="stripe-fields"><h2>${settingH("settings-extra.payments.k833b8e4cb5a6","2. Connect Stripe")}</h2><p>${settingH("settings-extra.payments.k858c78d13583","In your Stripe Dashboard, open Developers / Workbench → API keys. Use test mode while checking your setup.")}</p>${secret('stripe_secret',settingT("tools-extra.payments.kf47a99ebcf29","Secret key"),settingT("tools-extra.payments.ka5a172b32b9b","Starts with sk_test_ or sk_live_. The publishable key is not needed for hosted checkout."))}
      <h3>${settingH("settings-extra.payments.k3239927ae68c","Record payments when customers close the checkout tab")}</h3><p>${settingH("settings-extra.payments.k06bfbdfe35cf","In Workbench → Webhooks, add an event destination for your account using this callback. Select")} <code>checkout.session.completed</code>, <code>checkout.session.async_payment_succeeded</code>, <code>refund.created</code>, <code>refund.updated</code> ${settingH("settings-extra.payments.k6201111b83a0","and")} <code>refund.failed</code>${settingH("settings-extra.payments.kcfb048b6b360",". Copy that destination’s signing secret below.")}</p>${callback('stripe-callback',setup.stripe_webhook_url)}${secret('stripe_webhook_secret',settingT("tools-extra.payments.k48c7cde4072b","Webhook signing secret"),settingT("tools-extra.payments.k872b59553f03","Starts with whsec_. Use the destination from the same Stripe account and mode."))}<a href="https://docs.stripe.com/checkout/fulfillment" target="_blank" rel="noopener noreferrer">${settingH("settings-extra.payments.k0c8ec64221ab","Stripe callback instructions")}</a></section>
    <section class="setup-section" id="anet-fields"><h2>${settingH("settings-extra.payments.kd88a45aeea3d","2. Connect Authorize.net")}</h2><p>${settingH("settings-extra.payments.kb488a58bd2bf","In your merchant account, open Account → Settings → API Credentials & Keys. Card entry happens on Authorize.net’s hosted payment page.")}</p><div class="field"><label for="anet-mode">${settingH("settings-extra.payments.k3e5359c1cc0c","Account environment")}</label><select class="input" id="anet-mode" name="anet_environment"><option value="sandbox">${settingH("settings-extra.payments.kf4b1593d4012","Sandbox — no real money")}</option><option value="live">${settingH("settings-extra.payments.kc7c0128ff048","Live merchant account")}</option></select></div>${text('anet_login_id',settingT("tools-extra.payments.k69de2b11b811","API Login ID"))}${secret('anet_transaction_key',settingT("tools-extra.payments.k4504bdfbe718","Transaction Key"),settingT("tools-extra.payments.k6f8d36c6ffb2","Use credentials for the selected environment."))}${secret('anet_signature_key',settingT("tools-extra.payments.k901184b194e2","Signature Key"),settingT("tools-extra.payments.k0fc3b19b0cab","128 hexadecimal characters. Required to verify incoming payment callbacks."))}${text('anet_currency',settingT("tools-extra.payments.k55085656e42f","Merchant account currency"))}<p class="setup-status">Your shop currency is ${esc(setup.currency)}. The merchant account must use the same currency.</p>
      <h3>${settingH("settings-extra.payments.k743887808b24","Receive payment confirmation")}</h3><p>${settingH("settings-extra.payments.k3ed17ac51ba3","In Account → Webhooks, add this endpoint and set it Active. Select the payment events for Auth Capture, Capture, Prior Auth Capture, Fraud Approved, Refund and Void.")}</p>${callback('anet-callback',setup.authorize_webhook_url)}<div class="setup-actions"><button type="button" class="btn ghost" id="test-anet">${settingH("settings-extra.payments.kf3aabff39386","Save & test credentials")}</button><a href="https://developer.authorize.net/api/reference/features/webhooks.html" target="_blank" rel="noopener noreferrer">Authorize.net callback instructions</a></div><p id="anet-result" role="status"></p></section>
    <section class="setup-section"><div class="setup-actions"><button class="btn" type="submit">${settingH("settings-extra.payments.k51ecfd0132ef","Save payment settings")}</button><a class="btn ghost" href="#/invoices">${settingH("settings-extra.payments.k0c7ae4c14b2d","Open invoices")}</a></div><p id="pay-result" role="status"></p><p class="dim">${settingH("settings-extra.payments.kf9d962195307","Keys stay on this server and are never displayed again. Test checkouts appear below without changing invoice balances or production. Processor fees are charged by your payment provider.")}</p></section></form>
    <div id="payment-collections"></div>
    <section class="setup-section"><h2>${settingH("settings-extra.payments.kca48dd31da47","Refunds & voids")}</h2><p>${settingH("settings-extra.payments.k920ae6aa55f1","These entries reflect provider records. Recheck reads the latest state without moving money.")}</p>${setup.reversals.length ? setup.reversals.map(r=>`<div class="payment-attempt"><div><strong>${esc(r.provider==='stripe'?'Stripe':'Authorize.net')} · ${esc(r.kind)} ${(r.amount_cents/100).toFixed(2)}</strong><p><span data-reversal-state>${esc(r.status)}</span>${r.is_test?' · Test — balance unchanged':''}<br><small>${esc(r.provider_id)}</small>${r.invoice_id?` · <a href="#/invoices/${r.invoice_id}">Review invoice #${r.invoice_id}</a>`:''}</p></div><button class="btn ghost" data-reversal-provider="${esc(r.provider)}" data-reversal-id="${esc(r.provider_id)}">${settingH("settings-extra.payments.k42f95e19a2c3","Recheck refund / void")}</button></div>`).join('') : ("<p class=\"dim\">"+settingH("settings-extra.payments.k380518625631","No refunds or voids received yet.")+"</p>")}
    <details><summary>${settingH("settings-extra.payments.k568cd37d1baf","Refunds, voids & other providers")}</summary><p>${settingH("settings-extra.payments.ke62a1d83e766","Issue refunds and transaction voids in your processor’s dashboard. Signed callbacks import Stripe refunds and Authorize.net refunds/voids for checkouts recorded here. The invoice pauses for staff review. Recheck pending refunds below. Chargebacks and payments taken outside this app still require manual reconciliation. QuickBooks credit and refund documents must be recorded separately.")}</p><p>${settingH("settings-extra.payments.kcd1943968b05","Stripe and Authorize.net are the supported online checkout adapters. Other processors can be used outside the app and recorded manually. New adapters must verify the merchant, reference, currency, amount and payment state before posting to the invoice.")}</p><button class="btn ghost" id="remove-payment-keys">${settingH("settings-extra.payments.k2572084f98e8","Remove saved payment credentials")}</button></details></section>
  </div>`
  const paymentForm=$('#payment-form')
  mountCollections($('#payment-collections'))
  $('#pay-provider').value=s.payment_provider || 'stripe';$('#anet-mode').value=s.anet_environment || 'sandbox'
  const toggle=()=>{ $('#stripe-fields').hidden=$('#pay-provider').value!=='stripe';$('#anet-fields').hidden=$('#pay-provider').value!=='authorize_net' }
  $('#pay-provider').onchange=toggle;toggle()
  $$('[data-copy]').forEach(b=>b.onclick=()=>copyText($('#'+b.dataset.copy).value))
  const formCurrent=()=>current() && paymentForm.isConnected
  const saveButton=$('button[type=submit]',paymentForm),testButton=$('#test-anet',paymentForm)
  const saveResult=$('#pay-result',paymentForm),testResult=$('#anet-result',paymentForm)
  let saving=false
  const readValues=()=>{
    const values=Object.fromEntries(new FormData(paymentForm))
    Object.keys(values).forEach(k=>values[k]=String(values[k]).trim())
    if(values.stripe_secret && !/^sk_(test|live)_/.test(values.stripe_secret)) throw new Error('Use a Stripe secret key beginning sk_test_ or sk_live_.')
    if(values.stripe_webhook_secret && !values.stripe_webhook_secret.startsWith('whsec_')) throw new Error('Use the Stripe webhook signing secret beginning whsec_.')
    if(values.anet_signature_key && !/^[a-f0-9]{128}$/i.test(values.anet_signature_key)) throw new Error('The Authorize.net Signature Key must contain 128 hexadecimal characters.')
    values.anet_currency=values.anet_currency.toUpperCase()
    return values
  }
  const save=async(testCredentials=false)=>{
    if(saving || !formCurrent())return
    let values
    try {values=readValues()}catch(e){if(formCurrent())toast(e.message,true);return}
    const fields=[...paymentForm.querySelectorAll('input,select,button')].map(field=>[field,field.disabled])
    saving=true;fields.forEach(([field])=>{field.disabled=true})
    try {
      await api.put('/api/settings',values)
      if(!formCurrent())return
      $$('input[type=password]',paymentForm).forEach(i=>{if(i.value)i.placeholder='Saved — leave blank to keep';i.value=''})
      saveResult.textContent=settingT("settings-extra.payments.k84987d58afe3","Saved. Verify payment callbacks in your provider dashboard.")
      if(testCredentials) {
        const result=await api.post('/api/payments/test-authorize',{})
        if(formCurrent())testResult.textContent=`Credentials accepted by ${result.environment}. No charge was made. Next, test a checkout and its callback.`
      }
    } catch(error) {
      if(formCurrent()){if(testCredentials)testResult.textContent=error.message;else toast(error.message,true)}
    } finally {saving=false;if(formCurrent())fields.forEach(([field,disabled])=>{field.disabled=disabled})}
  }
  paymentForm.onsubmit=event=>{event.preventDefault();return save()}
  testButton.onclick=()=>save(true)
  // confirmModal takes a callback, not a promise: awaiting it resolved to undefined at once, the
  // early return fired, and the confirm button then called `undefined` ("onYes is not a function"),
  // so the disconnect was never sent.
  $('#remove-payment-keys').onclick=()=>{
    if(saving || !formCurrent())return
    confirmModal(settingT("settings-extra.payments.kc96a5f563dae","Remove payment credentials?"),settingT("settings-extra.payments.k039ff27c9cc5","This disconnects both providers and clears their saved keys. Resolve pending checkouts first: without the keys, their callbacks cannot be verified. Existing payment records stay in place."),async()=>{
      if(saving || !formCurrent())return
      saving=true
      try {await api.post('/api/settings/disconnect/payments',{});toast(settingT("settings-extra.payments.ke4825840424b","Payment credentials removed"));if(formCurrent())await paymentsView()}
      catch(e){if(formCurrent())toast(e.message,true)}finally{saving=false}
    },settingT("settings-extra.payments.k1b0700a35f06","Remove credentials"))
  }
  $$('[data-reversal-id]').forEach(button=>button.onclick=async()=>{
    if(button.disabled || !formCurrent())return
    button.disabled=true
    try {
      const result=await api.post(`/api/payments/reversals/${button.dataset.reversalProvider}/${encodeURIComponent(button.dataset.reversalId)}/recheck`,{})
      if(!formCurrent() || !button.isConnected)return
      const latest=await api.get('/api/payments/setup')
      if(!formCurrent() || !button.isConnected)return
      const row=latest.reversals.find(r=>r.provider===button.dataset.reversalProvider && r.provider_id===button.dataset.reversalId)
      const status=button.closest('.payment-attempt')?.querySelector('[data-reversal-state]')
      if(row && status)status.textContent=row.status
      toast(result.ignored?settingT("settings-extra.payments.k213dab76e0bb","No matching checkout found"):result.test?settingT("settings-extra.payments.k57031829b5ae","Test entry verified; balance unchanged"):settingT("settings-extra.payments.kfc0150ed7bbd","Provider state checked"))
    } catch(e){if(formCurrent())toast(e.message,true)}finally{if(formCurrent() && button.isConnected)button.disabled=false}
  })
}
