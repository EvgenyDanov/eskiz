import { t as settingT, th as settingH } from '../i18n.js'
/* Hallmark · pre-emit critique: P4 H4 E4 S5 R5 V4 */
import { api, $, esc, money, setPage, toast } from '../core.js'
export async function suppliersView() {
  const d = await api.get('/api/suppliers/promo')
  setPage(
    settingT("tools-extra.suppliers.kca2ba913b4ec","Supplier connections"),
    ("<a class=\"btn ghost\" href=\"#/matrices\">"+settingH("tools-extra.suppliers.k18b9828b4001","Price matrices")+"</a>"),
    ("<a href=\"#/setup\">"+settingH("tools-extra.suppliers.k7013af4c42fe","Setup")+"</a> /")
  )
  $('#view').innerHTML =
    `<div class="stack production-page"><p>${settingH("tools-extra.suppliers.k023e56223d19","Connect your distributor account, check blank pricing, and refresh shipment information on a job’s purchase orders. Supplier shipments and your receiving counts are separate: a shipped box is not counted until your team receives it.")}</p>${['ss', 'sanmar'].map((k) => `<section class="card card-b"><h2>${esc(d.services[k].label)}</h2><p>${d.credentials[k] ? settingT("settings-extra.suppliers.k46c9696d7bda","Credentials saved. Verify access with a product lookup.") : settingT("settings-extra.suppliers.k3b3d2796168b","Not connected.")}</p><form data-supplier="${k}"><div class="prod-fields">${k === 'ss' ? ("<label class=\"field\">"+settingH("tools-extra.suppliers.kf7573b7f5db0","Account number")+"<input name=\"ss_account\" class=\"input\" autocomplete=\"off\"></label><label class=\"field\">"+settingH("tools-extra.suppliers.k16f0ee47f993","API key")+"<input name=\"ss_api_key\" class=\"input\" type=\"password\" autocomplete=\"new-password\"></label>") : ("<label class=\"field\">"+settingH("tools-extra.suppliers.k12b5686653d0","SanMar web username")+"<input name=\"sanmar_user\" class=\"input\" autocomplete=\"off\"></label><label class=\"field\">"+settingH("tools-extra.suppliers.k7ae5916e0698","SanMar password")+"<input name=\"sanmar_pass\" class=\"input\" type=\"password\" autocomplete=\"new-password\"></label>")}</div><button class="btn">${settingH("tools-extra.suppliers.kdf24ef128adf","Save connection")}</button><p class="dim">${settingH("tools-extra.suppliers.kc4dea7f720eb","Blank fields keep existing credentials.")}</p></form>${k === 'sanmar' ? ("<p>"+settingH("tools-extra.suppliers.k7373a2d6cf99","Ask SanMar to enable Web Services / PromoStandards access for your account. Electronic PO submission requires separate onboarding and supplier testing. SanMar POs currently use the manual portal handoff.")+"</p><a href=\"https://www.sanmar.com/resources/electronicintegration/integrationofferings\" target=\"_blank\" rel=\"noopener\">"+settingH("tools-extra.suppliers.k57635bf59af2","SanMar integration instructions")+"</a>") : ("<p>"+settingH("tools-extra.suppliers.kc8858a655bf2","Your S&S account API key is available in My Account. Existing REST catalog and ordering remain available; this lookup and PO status use PromoStandards.")+"</p><a href=\"https://promostandards.ssactivewear.com/\" target=\"_blank\" rel=\"noopener\">"+settingH("tools-extra.suppliers.k732ba4352e42","S&S services and credentials")+"</a>")}</section>`).join('')}<section class="card card-b"><h2>${settingH("tools-extra.suppliers.k3e33f9c3a41a","Check blank prices")}</h2><form id="supplier-price"><div class="prod-fields"><label class="field">${settingH("tools-extra.suppliers.k72e2f03367f7","Supplier")}<select class="input" name="provider"><option value="ss">S&S Activewear</option><option value="sanmar">SanMar</option></select></label><label class="field">${settingH("tools-extra.suppliers.k3e0a8a41b3fb","Supplier product ID / style")}<input class="input" name="product_id" maxlength="64" placeholder="e.g. PC61 at SanMar"></label></div><button class="btn">${settingH("tools-extra.suppliers.kb470fa215809","Look up net prices")}</button></form><div id="supplier-result" aria-live="polite"></div><p class="dim">${settingH("tools-extra.suppliers.kfe6f702ceb5a","Net USD blank costs at FOB 1. Quantity breaks are supplier costs, separate from your customer-facing decoration matrices.")}</p></section></div>`
  for (const f of document.querySelectorAll('[data-supplier]'))
    f.onsubmit = async (e) => {
      e.preventDefault()
      const b = Object.fromEntries([...new FormData(f)].filter(([, v]) => v.trim()))
      try {
        await api.put('/api/settings', b)
        f.reset()
        toast(settingT("tools-extra.suppliers.ke9c74631c508","Credentials saved. Run a lookup to verify access."))
      } catch (err) {
        toast(err.message, true)
      }
    }
  $('#supplier-price').onsubmit = async (e) => {
    e.preventDefault()
    const out = $('#supplier-result')
    out.textContent = settingT("settings-extra.suppliers.ka98820466baf","Checking supplier…")
    try {
      const r = await api.post('/api/suppliers/promo/pricing', Object.fromEntries(new FormData(e.target)))
      out.innerHTML = `<div style="overflow:auto"><table class="tbl"><thead><tr><th>${settingH("tools-extra.suppliers.k25963afe9380","Supplier part")}</th><th>${settingH("tools-extra.suppliers.kac9761943236","Color / size")}</th><th>${settingH("tools-extra.suppliers.kc2149721d5a6","Quantity breaks · USD")}</th></tr></thead><tbody>${r.parts.map((p) => `<tr><td>${esc(p.partId)}</td><td>${esc(p.color || '—')} / ${esc(p.size || '—')}</td><td>${p.breaks.map((b) => `${b.minQty}+: ${Number(b.price).toFixed(4)}`).join(' · ')}</td></tr>`).join('')}</tbody></table></div>${r.parts.length ? '' : ("<p>"+settingH("tools-extra.suppliers.k406e4040c275","No pricing returned for that product. Check the supplier’s product ID and account access.")+"</p>")}`
    } catch (err) {
      out.textContent = err.message
    }
  }
}
