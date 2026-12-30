import { t as settingT, th as settingH, getLanguage, localizeErrorMessage } from '../i18n.js'
/* Setup & connections → Shipping labels: the shop's own label account, where parcels ship from,
 * and who may spend postage. The key is write-only: the server never sends it back. */
import { parcelEditor } from '../shared/shipping-parcel.js'
import { api, esc, $, setPage, toast, confirmModal, shopLocale } from '../core.js'

const field = (label, id, value = '', extra = '') => `<label class="field" for="${id}">${esc(label)}<input class="input" id="${id}" value="${esc(value)}" ${extra}></label>`

export async function shippingLabelsSetupView() {
  setPage(settingT("tools-extra.shipping-labels.kf34317647b52","Shipping labels"), '', ("<a href=\"#/setup\">"+settingH("tools-extra.shipping-labels.kb856822f5fc1","Setup & connections")+"</a>"))
  let s
  try { s = await api.get('/api/shipping/labels/setup') } catch (e) { $('#view').innerHTML = `<div class="card card-b"><p role="alert">${esc(localizeErrorMessage(e.message))}</p></div>`; return }
  if (!s.manager) { $('#view').innerHTML = ("<div class=\"card card-b\"><p>"+settingH("tools-extra.shipping-labels.kaf9dcdd53b3a","Only a manager can set up shipping labels.")+"</p></div>"); return }
  const f = s.ship_from, d = s.parcel_default
  const units=parcelEditor(shopLocale(),getLanguage()), display=units.fields(d)
  const mode = s.key_mode === 'test' ? ("<span class=\"tag label-test\">"+settingH("tools-extra.shipping-labels.k47ef94bc1aee","TEST key")+"</span> "+settingH("shared-extra.shipping-labels.setup-test-note","Labels are samples and cost nothing.")) : s.key_mode === 'production' ? ("<span class=\"tag green\">"+settingH("tools-extra.shipping-labels.k41fa756994bf","Live key")+"</span> "+settingH("shared-extra.shipping-labels.setup-live-note","Labels cost real postage.")) : ''
  $('#view').innerHTML = `<div class="label-setup">
    <div class="card card-b">
      <h2>${settingH("tools-extra.shipping-labels.k7bc9e81e20f1","Your label account")}</h2>
      <p class="dim">${settingH("tools-extra.shipping-labels.kd1572215027d","Labels are bought on your own")} <a href="${esc(s.signup_url)}" target="_blank" rel="noopener noreferrer">EasyPost</a> ${settingH("tools-extra.shipping-labels.k4d687d21841c","account at your own rates, across USPS, UPS, FedEx and the other carriers you enable there. ЭСКИЗ adds nothing to the price. Start with EasyPost’s")} <strong>${settingH("tools-extra.shipping-labels.k9f86d081884c","test")}</strong> ${settingH("tools-extra.shipping-labels.k01dbecf1025e","key: it makes sample labels and cannot spend money.")}</p>
      <p role="status">${s.connected ? `${settingH("shared-extra.shipping-labels.setup-connected","Connected.")} ${mode}` : settingT("tools-extra.shipping-labels.k3b3d2796168b","Not connected.")}</p>
      ${field(s.connected ? settingT("tools-extra.shipping-labels.k16fb322aa7bf","Replace API key (leave blank to keep the saved one)") : settingT("tools-extra.shipping-labels.k19215462f6d8","EasyPost API key"), 'label-key', '', 'type="password" autocomplete="off" spellcheck="false" placeholder="EZTK… or EZAK…"')}
      <div class="shipment-actions">
        <button class="btn ghost" type="button" id="label-test" ${s.connected ? '' : 'disabled'}>${settingH("tools-extra.shipping-labels.k5bcf311b19d8","Test connection")}</button>
        ${s.connected ? ("<button class=\"btn ghost\" type=\"button\" id=\"label-disconnect\">"+settingH("tools-extra.shipping-labels.kacfc5be785a9","Disconnect")+"</button>") : ''}
        <span class="dim" id="label-test-note" role="status"></span>
      </div>
    </div>
    <div class="card card-b">
      <h2>${settingH("tools-extra.shipping-labels.k17015d424ae5","Ship from")}</h2>
      <p class="dim">${settingH("tools-extra.shipping-labels.kc5b83cb4f88a","The return address printed on every label, and where carriers price from.")}</p>
      <div class="shipment-fields">
        ${field(settingT("tools-extra.shipping-labels.kde4743c87973","Company"), 'lf-company', f.company, 'maxlength="80"')}${field(settingT("tools-extra.shipping-labels.k4b2024bac18a","Contact name (optional)"), 'lf-name', f.name, 'maxlength="80"')}
        ${field(settingT("tools-extra.shipping-labels.k8a386dd14cb9","Street address"), 'lf-street1', f.street1, 'maxlength="100"')}${field(settingT("tools-extra.shipping-labels.kf00b4c211200","Suite, unit (optional)"), 'lf-street2', f.street2, 'maxlength="100"')}
        ${field(settingT("tools-extra.shipping-labels.kfc33f73246f4","City"), 'lf-city', f.city, 'maxlength="60"')}${field(settingT("tools-extra.shipping-labels.ka3b50c476732","State"), 'lf-state', f.state, 'maxlength="2" placeholder="TX"')}
        ${field(settingT("tools-extra.shipping-labels.kff50f32f2d66","ZIP / postal code"), 'lf-zip', f.zip, 'maxlength="12"')}${field(settingT("tools-extra.shipping-labels.k701d021d08c5","Country"), 'lf-country', f.country || 'US', 'maxlength="2"')}
        ${field(settingT("tools-extra.shipping-labels.k63dceb8800b2","Phone"), 'lf-phone', f.phone, 'maxlength="30"')}${field(settingT("tools-extra.shipping-labels.k6eea8608c452","Email (optional)"), 'lf-email', f.email, 'maxlength="120"')}
      </div>
    </div>
    <div class="card card-b">
      <h2>${settingH("tools-extra.shipping-labels.kd4d2469c945a","Usual box")}</h2>
      <p class="dim">${settingH("tools-extra.shipping-labels.kd56154051ccf","Prefills the box when you create a label. The last box you rated is remembered too.")}</p>
      <div class="label-box">
        ${units.metric ? ['weight_kg','length','width','height'].map(k=>{const label=k==='weight_kg'?'weight':k, english={weight:'Weight ({unit})',length:'Length ({unit})',width:'Width ({unit})',height:'Height ({unit})'}[label]; return field(settingT('shared-extra.shipping-labels.metric-'+label,english,{unit:units.unit(label==='weight'?'weight':'length')}),'lp-'+k,display[k],'inputmode="decimal"')}).join('') : `        ${field(settingT("tools-extra.shipping-labels.k59e3643880a9","Weight (lb)"), 'lp-weight_lb', d.weight_lb || '', 'inputmode="decimal"')}${field(settingT("tools-extra.shipping-labels.k7daee164462c","oz"), 'lp-weight_oz', d.weight_oz || '', 'inputmode="decimal"')}
        ${field(settingT("tools-extra.shipping-labels.kf26d04c2fcf2","Length (in)"), 'lp-length', d.length || '', 'inputmode="decimal"')}${field(settingT("tools-extra.shipping-labels.k3019947b6daf","Width"), 'lp-width', d.width || '', 'inputmode="decimal"')}${field(settingT("tools-extra.shipping-labels.kbfe2eca40179","Height"), 'lp-height', d.height || '', 'inputmode="decimal"')}
`}
      </div>
      <label class="label-check"><input type="checkbox" id="label-staff" ${s.staff_can_buy ? 'checked' : ''}> ${settingH("tools-extra.shipping-labels.k11b8104d2325","Staff can buy labels on shipping tasks assigned to them. Managers always can.")}</label>
    </div>
    <div class="shipment-actions"><button class="btn" type="button" id="label-save">${settingH("tools-extra.shipping-labels.k9061497cd4e5","Save shipping label settings")}</button><a class="btn ghost" href="#/setup">${settingH("tools-extra.shipping-labels.k0870818978e7","Back to setup")}</a></div>
    <p class="dim">${settingH("tools-extra.shipping-labels.k7aa2748fe316","Buying a label saves its tracking number to the job’s shipments. It does not move the job, mark it shipped or email the customer — those stay your call. See docs/SHIPPING.md.")}</p>
  </div>`
  const v = (id) => $(`#${id}`).value.trim()
  $('#label-save').onclick = async () => {
    const btn = $('#label-save'); btn.disabled = true
    try {
      const from = Object.fromEntries(['company', 'name', 'street1', 'street2', 'city', 'state', 'zip', 'country', 'phone', 'email'].map((k) => [k, v(`lf-${k}`)]))
      await api.put('/api/shipping/labels/setup', {
        api_key: v('label-key'),
        // A key can be saved on its own first; the address is checked once any of it is filled in.
        ...(from.street1 || from.city || from.zip ? { ship_from: from } : {}),
        parcel_default: units.read(Object.fromEntries(units.keys.map(k=>[k,v(`lp-${k}`)])),d),
        staff_can_buy: $('#label-staff').checked,
      })
      toast(settingT("tools-extra.shipping-labels.k0651356d2e6f","Shipping label settings saved"))
      shippingLabelsSetupView()
    } catch (e) { toast(e.message, true); btn.disabled = false }
  }
  $('#label-test').onclick = async () => {
    const btn = $('#label-test'), note = $('#label-test-note'); btn.disabled = true; note.textContent = 'Checking…'
    try { const r = await api.post('/api/shipping/labels/setup/test', {}); note.textContent = localizeErrorMessage(r.message) } catch (e) { note.textContent = localizeErrorMessage(e.message) } finally { btn.disabled = false }
  }
  if ($('#label-disconnect')) $('#label-disconnect').onclick = () => confirmModal(settingT("tools-extra.shipping-labels.kff632ba0c9bc","Disconnect shipping labels?"),
    settingT("tools-extra.shipping-labels.k452aa7bc4028","This removes the saved API key. Labels you already bought stay on their jobs; you will not be able to buy, track or void labels until you connect again."),
    async () => { try { await api.post('/api/shipping/labels/setup/disconnect', {}); toast(settingT("tools-extra.shipping-labels.k7c8feb490d78","Shipping labels disconnected")); shippingLabelsSetupView() } catch (e) { toast(e.message, true) } }, settingT("tools-extra.shipping-labels.kacfc5be785a9","Disconnect"))
}
