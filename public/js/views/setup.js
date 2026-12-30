import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, esc, setPage, toast, copyText, routeToken, routeIsCurrent } from '../core.js'
import { importContacts, importOrders } from './contacts.js'
import { mountConnections } from './connections.js'
import { mountReadiness } from './setup-readiness.js'

// A map of the existing working setup paths, not another copy of their forms.
export async function setupView() {
  setPage(settingT("settings-extra.setup.kb856822f5fc1","Setup & connections"), ("<a class=\"btn ghost\" href=\"#/\">"+settingH("settings-extra.setup.kcc866d481c4a","Go to Today")+"</a>"))
  const view=$('#view'),token=routeToken()
  const denied=()=>{view.innerHTML=("<p class=\"dim\">"+settingH("settings-extra.setup.ke8afc01d8dd9","An owner or manager connects services. Your daily work is available from Today.")+"</p>")}
  if(window.__me?.can_manage!==true){denied();return}
  if(!document.getElementById('setup-readiness-css')){const link=document.createElement('link');link.rel='stylesheet';link.id='setup-readiness-css';link.href='/css/setup-readiness.css';document.head.append(link)}
  view.innerHTML=`<div id="sr-root"></div><details class="sr-optional"><summary>${settingH('settings-extra.readiness.optional','Optional integrations and detailed setup')}</summary><p class="dim">${settingH('settings-extra.readiness.optionalHelp','Email, external payments, AI and integrations are optional. Open these settings only when you need them.')}</p><div id="sr-legacy"></div></details>`
  const checklist=$('#sr-root',view),details=view.querySelector('.sr-optional'),legacy=$('#sr-legacy',view)
  let started=false
  details.addEventListener('toggle',async()=>{
    if(!details.open||started||!routeIsCurrent(token))return
    started=true;legacy.textContent=settingT('settings-extra.readiness.checking','Checking saved records…')
    try{await legacySetup(legacy,()=>routeIsCurrent(token)&&legacy.isConnected)}
    catch{if(legacy.isConnected&&routeIsCurrent(token)){legacy.textContent=settingT('settings-extra.readiness.unavailable','Could not check — open the section');started=false}}
  })
  await mountReadiness(checklist,{onForbidden:()=>{if(routeIsCurrent(token)&&checklist.isConnected)denied()}})
}

async function legacySetup(root,current){
  const [{ settings: s }, status, dev, sms] = await Promise.all([
    api.get('/api/settings'), api.get('/api/notify/status'), api.get('/api/developers').catch(e => { if(e.status===403) return null; throw e }), api.get('/api/sms-setup').catch(e => { if(e.status===403) return null; throw e }),
  ])
  if(!current())return
  if (!dev || !sms) {
    root.innerHTML = ("<p class=\"dim\">"+settingH("settings-extra.setup.k7dd2b6f3431e","Your access changed. An owner or manager connects services. Reload after your role is updated.")+"</p>")
    return
  }
  const row = (n, title, text, href, action, state='') => `<div class="setup-row"><span class="setup-number" aria-hidden="true">${n}</span><div><h3>${title}</h3><p>${text}</p>${state ? `<span class="setup-status">${esc(state)}</span>` : ''}</div><a class="btn ghost" href="${href}">${action}</a></div>`
  const aiOn = !!s.ai_provider
  root.innerHTML = `<div class="cx" id="cx"></div>
  <details class="setup-all"><summary class="fold-sum">${settingH("settings-extra.setup.kc9e09b505ddc","Every setup option, step by step")}</summary><div class="setup-workspace">
    <header class="setup-intro"><h1>${settingH("settings-extra.setup.k2065fbe98d39","Your shop. Your way of working.")}</h1><a class="btn ghost" href="#/branding">${settingH("settings-extra.setup.kf33eeff2a8ed","Make it yours · logo & colors")}</a><p>${settingH("settings-extra.setup.k3b2bb4a6e519","Start with the essentials and connect services as you need them. Quotes, invoices, pricing, production, and customer records work without AI.")}</p></header>
    <section class="setup-section"><h2>${settingH("settings-extra.setup.k4aa0aab57ef4","1. Make it yours")}</h2>
      ${row('01',settingT("settings-extra.setup.k7a4416810aeb","Shop details & pricing"),settingT("settings-extra.setup.k042a7bda9cc4","Put your name on documents. Review your currency, tax rate and costing before your first quote."),'#/welcome?step=basics',settingT("settings-extra.setup.k95c85892ed0e","Review basics"),s.shop_name || '')}
      ${row('02',settingT("settings-extra.setup.kc136b389b171","Bring your history"),settingT("settings-extra.setup.k1cdac11ca4b5","Import customer lists and order history from CSV exports. Preview the records before anything is written."),'#/welcome?step=import',settingT("settings-extra.setup.k077c4d48d6c9","Import data"))}
      <details><summary>${settingH("settings-extra.setup.k3e986eb7aa2d","Migration formats & checks")}</summary><p>${settingH("settings-extra.setup.k093fcc338240","Export customers and orders separately from Printavo, another CRM, or a spreadsheet. Keep the original files. Standard headers are recognized automatically; rename unfamiliar columns using the examples below.")}</p><pre>Customers: name,email,phone,company,notes,tags
Orders: customer,email,invoice #,date,status,product,qty,unit price,total</pre><p>${settingH("settings-extra.setup.kdf1e019123e3","Use YYYY-MM-DD dates. Review names, order numbers, totals, and payment states in a small sample first. Customer duplicates match by email; records without email need manual review. PDF invoices, artwork files, mailbox archives, and custom fields are not imported by this CSV tool.")}</p><div class="setup-actions"><button class="btn ghost" id="setup-customers">${settingH("settings-extra.setup.kcacafb615b74","Import customers")}</button><button class="btn ghost" id="setup-orders">${settingH("settings-extra.setup.kffd211a7f21e","Import order history")}</button><a class="btn ghost" href="/api/export/all.json" download>${settingH("settings-extra.setup.k1e8d21b29cba","Export shop backup")}</a></div></details>
    </section>
    <section class="setup-section"><h2>${settingH("settings-extra.setup.k0e5b25c65553","Suppliers & production")}</h2><div class="setup-actions"><a class="btn ghost" href="#/suppliers">${settingH("settings-extra.setup.ke8186b531908","Connect suppliers")}</a><a class="btn ghost" href="#/production/workflows">${settingH("settings-extra.setup.k6075fb5234c5","Workflow templates")}</a><a class="btn ghost" href="#/matrices">${settingH("settings-extra.setup.k18b9828b4001","Price matrices")}</a><a class="btn ghost" href="#/costing/settings">${settingH("settings-extra.setup.kc271b4a70c31","Shop costs & machines")}</a></div></section>
    <section class="setup-section"><h2>${settingH("settings-extra.setup.kf34317647b52","Shipping labels")}</h2><p>${settingH("settings-extra.setup.k9cbf6d18c959","Rate parcels and buy labels on your own EasyPost account, at your own carrier rates. Tracking is saved to the job. Optional — shipments can always be recorded by hand.")}</p><div class="setup-actions"><a class="btn ghost" href="#/shipping-labels">${settingH("settings-extra.setup.k4274a23f5b61","Set up shipping labels")}</a></div></section>
    <section class="setup-section"><h2>${settingH("settings-extra.setup.kd92ad346887a","2. Connect your communications")}</h2><p>${settingH("settings-extra.setup.k2afd29e1de69","Your team can send and reply manually. Connecting email or SMS does not require an AI account.")}</p>
      ${row('03',settingT("settings-extra.setup.kacf3c32d89c3","Email from your domain"),settingT("settings-extra.setup.k6d3f233c4c75","Connect your existing mailbox or email service. Send yourself a test before emailing customers."),'#/welcome?step=email',settingT("settings-extra.setup.kcecd0c56d299","Connect email"),status.shop_email ? settingT("settings-extra.setup.k91225c4a1188","Email credentials saved — verify delivery with a test") : settingT("settings-extra.setup.k0303e1824670","Not connected"))}
      <details><summary>${settingH("settings-extra.setup.k059fbf665769","Domain & incoming email")}</summary><p>${settingH("settings-extra.setup.keaa2843de136","Use a mailbox on your domain, such as quotes@yourshop.com. Your mail provider supplies the server and authentication settings. Follow its SPF, DKIM and DMARC instructions; DNS records are provider-specific.")}</p><p>${settingH("settings-extra.setup.k6ef9fa1ef25c","SMTP connects outgoing mail. Replies currently arrive in your existing mailbox; automatic mailbox sync into Conversations is not included yet.")}</p><a href="https://support.google.com/a/answer/176600" target="_blank" rel="noopener noreferrer">${settingH("settings-extra.setup.k9f08c8bc65c1","Google Workspace email setup")}</a></details>
      ${row('04',settingT("settings-extra.setup.k0851ac4bf13e","Text from your Twilio number"),settingT("settings-extra.setup.ke1647882c73a","Save your Account SID, Auth Token and SMS-capable number. Test outgoing delivery, then connect incoming texts below."),'#/welcome?step=sms',settingT("settings-extra.setup.k578db3bf7a55","Connect Twilio"),status.sms ? settingT("settings-extra.setup.k3cc39ac0e529","SMS credentials saved — test sending and receiving") : settingT("settings-extra.setup.k0303e1824670","Not connected"))}
      <details><summary>${settingH("settings-extra.setup.k5a53ebe02c68","Receive texts in Conversations")}</summary><p>${settingH("settings-extra.setup.k75716c65a431","In Twilio, open Phone Numbers → Manage → Active numbers → your number. Under Messaging, set “A message comes in” to Webhook, paste this URL, and choose HTTP POST. Save, then text your Twilio number from your own phone.")}</p>
      ${sms.url ? `<label for="sms-receive-url">${settingH("settings-extra.setup.ke3e7a5670ee7","Incoming SMS URL")}</label><input class="input" id="sms-receive-url" readonly value="${esc(sms.url)}"><div class="setup-actions"><button class="btn ghost" id="copy-sms-url">${settingH("settings-extra.setup.kb26d1037f1c2","Copy URL")}</button><a class="btn ghost" href="#/conversations">${settingH("settings-extra.setup.k9db2721fbcad","Open Conversations")}</a></div><p class="setup-status">${esc(sms.public_https ? settingT("settings-extra.setup.k22a1e5f288c7","Public HTTPS address configured. Incoming requests must have a valid Twilio signature.") : settingT("settings-extra.setup.kdfea3675d12a","This local preview cannot receive Twilio webhooks. Use a public HTTPS address when deployed."))}</p>` : `<p>${esc(sms.reason)}</p>`}
      <p class="setup-status">${settingH("settings-extra.setup.kd9f469cc60f7","Text content is supported. MMS attachments are identified but not downloaded. No automatic reply is sent. Complete any number or messaging registration Twilio requires for your destination countries.")}</p><a href="https://www.twilio.com/docs/messaging/guides/webhook-request" target="_blank" rel="noopener noreferrer">${settingH("settings-extra.setup.kf26eb6353909","Twilio webhook guide")}</a></details>
    </section>
    <section class="setup-section"><h2>${settingH("settings-extra.setup.k5fad46faaffc","3. Set up payments")}</h2>${row('05',settingT("settings-extra.setup.kf046f6c03541","Collect deposits & balances"),settingT("settings-extra.setup.k094fa09e1967","Connect Stripe or Authorize.net to your own merchant account. Other payment methods can always be recorded manually."),'#/payments',settingT("settings-extra.setup.kf1635e2cdac8","Set up payments"))}</section>
    <section class="setup-section"><h2>${settingH("settings-extra.setup.k1f73461407ea","4. Choose how much help you want")}</h2><p>${settingH("settings-extra.setup.k2353d83f4f54","AI is an optional assistant. You keep all of the normal screens and controls.")}</p>
      <div class="setup-row"><span class="setup-number">06</span><div><h3>${settingH("settings-extra.setup.ka3790905be98","Work manually")}</h3><p>${settingH("settings-extra.setup.kd4436b2cf8ee","Turn off the model and set assisted workflows to ask you first. Independently configured automation rules can be reviewed under More tools → Automations.")}</p><span class="setup-status">${aiOn ? settingT("settings-extra.setup.kb4df2b1ace02","An AI provider is selected") : settingT("settings-extra.setup.kff7d9df5f24d","AI is off")}</span></div><button class="btn ghost" id="setup-manual">${settingH("settings-extra.setup.k30a67f94e2da","Use manual controls")}</button></div>
      ${row('07',settingT("settings-extra.setup.k02ab8986fb41","Add an AI model"),settingT("settings-extra.setup.k383a34c6e208","Optional parsing and reply drafts using your own provider account. Test the connection in settings."),'#/settings?section=ai',settingT("settings-extra.setup.k377c481d3c31","AI settings"),aiOn ? settingT("settings-extra.setup.k6a37cca7b8ea","Provider selected — test to verify") : settingT("settings-extra.setup.kdc35bef0a1a6","Optional — off"))}
      <p><a class="btn ghost" href="#/autopilot">${settingH("settings-extra.setup.kad493ddb0789","Open Autopilot")}</a> <span class="dim">${settingH("settings-extra.setup.ke724fb060998","Draft estimates from a customer request, with Review and Auto controls.")}</span></p>
      ${row('08',settingT("settings-extra.setup.kaa665ddf2727","Connect Slack"),settingT("settings-extra.setup.k1ab87bf6b8c9","Create your Slack app from a ready-made setup file. The built-in /quote command creates draft estimates for review."),'#/settings?section=slack',settingT("settings-extra.setup.kaa665ddf2727","Connect Slack"),s.slack_bot_token_set && s.slack_signing_secret_set ? settingT("settings-extra.setup.kd3007d5d3a57","Credentials saved — test in Slack settings") : settingT("settings-extra.setup.k13abc4297069","Optional — not connected"))}
      <p><a class="btn ghost" href="#/slack-assistant">${settingH("settings-extra.setup.ka1dda33afa42","Set up Slack shop assistant")}</a></p>
      ${window.__me?.single_tenant ? '' : ("<p><a class=\"btn ghost\" href=\"#/agent-keys\">"+settingH("settings-extra.setup.k8fbd514c3b5b","Connect your own agent")+"</a> <span class=\"dim\">"+settingH("settings-extra.setup.k535ced4ac109","Separate keys, selected permissions and individual revocation.")+"</span></p>")}<details><summary>${settingH("settings-extra.setup.k13a16f02be70","Legacy shared API key")}</summary><p>${settingH("settings-extra.setup.kba59b0f8b2cb","Already use an agent in Slack? Give that agent your shop API endpoint and a ЭСКИЗ key. Your agent keeps its existing Slack and model connection. This is different from the optional model key above.")}</p>
      <pre id="agent-connection">API base: ${esc(location.origin)}/api/v1
Authentication: Authorization: Bearer YOUR_ESKIZ_KEY
Connection test: GET /me
Read: GET /customers, /estimates, /invoices, /jobs, /payments
Pagination: limit and offset; follow has_more
Writes: POST /customers, /estimates, /jobs/:id/stage</pre>
      <p>${settingH("settings-extra.setup.k9af7f3e59597","Start with read-only access. The key belongs to this shop and is shared by its existing integrations. Changing access affects all users of this key. Rotating it disconnects those integrations.")}</p>
      <label for="agent-access">${settingH("settings-extra.setup.k56da066d20d1","API key access")}</label><select class="input" id="agent-access"><option value="read" ${dev.api_access === 'read' ? 'selected' : ''}>${settingH("settings-extra.setup.k8ac767353080","Read only")}</option><option value="full" ${dev.api_access !== 'read' ? 'selected' : ''}>${settingH("settings-extra.setup.k822da963c0e7","Read and write")}</option></select>
      <div class="setup-actions"><button class="btn ghost" id="agent-access-save">${settingH("settings-extra.setup.k7577328bd6e0","Save API access")}</button>${!dev.api_key_set ? ("<button class=\"btn\" id=\"agent-create\">"+settingH("settings-extra.setup.ked1947bfa2c9","Create read-only key")+"</button>") : ("<a class=\"btn ghost\" href=\"#/developers\">"+settingH("settings-extra.setup.k8b27e4e9d6f4","Manage existing key")+"</a>")}<button class="btn ghost" id="agent-copy">${settingH("settings-extra.setup.ke004b183c48c","Copy connection guide")}</button><a class="btn ghost" href="/docs-api.html" target="_blank" rel="noopener noreferrer">${settingH("settings-extra.setup.kf9101a227e5b","API documentation")}</a></div><div id="agent-new-key" role="status"></div>
      <p class="setup-status">${settingH("settings-extra.setup.kdc56ac509e6a","Read-and-write keys can create customers and draft estimates and move jobs. Your external agent must implement its own Slack permissions and approval policy. This does not install an agent or connect it automatically.")}</p></details>
    </section>
    <section class="setup-section"><h2>${settingH("settings-extra.setup.kac93d883f59d","Ready for your first job")}</h2><p>${settingH("settings-extra.setup.ke50c243a64f2","Add a customer, make an estimate, review the price, and move the approved work into production.")}</p><div class="setup-actions"><a class="btn" href="#/do/estimate">${settingH("settings-extra.setup.k98f5032bcb3a","Make an estimate")}</a><a class="btn ghost" href="#/settings">${settingH("settings-extra.setup.k04d2e8f940a5","All settings")}</a><a class="btn ghost" href="#/board">${settingH("settings-extra.setup.kacc9c8800e8b","Job board")}</a></div></section>
  </div></details>`
  mountConnections($('#cx')).catch((e) => { const m = $('#cx'); if (m) m.innerHTML = `<p class="dim">${esc(e.message)}</p>` })
  $('#setup-customers').onclick = () => importContacts()
  $('#setup-orders').onclick = () => importOrders()
  if ($('#copy-sms-url')) $('#copy-sms-url').onclick = () => copyText(sms.url, settingT("settings-extra.setup.k0b5df2b7358a","Incoming SMS URL copied"))
  $('#agent-copy').onclick = () => copyText($('#agent-connection').textContent, settingT("settings-extra.setup.k462ca80e1c70","Connection guide copied"))
  $('#setup-manual').onclick = async () => {
    try { await api.put('/api/settings', { ai_provider:'', mode_intake:'manual', mode_estimates:'manual', mode_followups:'manual', mode_agent:'manual', mode_art:'manual' }); toast(settingT("settings-extra.setup.kee8099f90f35","AI off. Assisted workflows now ask you first.")); setupView() } catch(e) { toast(e.message,true) }
  }
  $('#agent-access-save').onclick = async () => {
    try { await api.put('/api/settings', { api_access:$('#agent-access').value }); toast(settingT("settings-extra.setup.k1d457ff08f90","API access saved")) } catch(e) { toast(e.message,true) }
  }
  if ($('#agent-create')) $('#agent-create').onclick = async () => {
    const b=$('#agent-create'); b.disabled=true
    try {
      const d=await api.post('/api/developers/key/create-readonly', {})
      $('#agent-access').value='read'
      $('#agent-new-key').innerHTML=`<p>${settingH("settings-extra.setup.kad41ea30e77c","Copy this key into your agent’s secret storage. It is shown once.")}</p><pre>${esc(d.api_key)}</pre>`
      b.textContent=settingT("settings-extra.setup.kd062ba128f2f","Key created")
    } catch(e) { b.disabled=false; toast(e.message,true) }
  }
}
