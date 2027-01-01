import {lockModalSave} from '../shared/modal-save-lock.js'
import {mountContactChannels} from './contact-channels.js'
import { importCounterpartiesXlsx, counterpartyCard } from './contact-counterparty.js'
import { t as salesT, th as salesH } from '../i18n.js'
import { t as tr, th as htr, tp as ptr, tph as phtr } from '../i18n.js'
import {icon,  api, $, $$, esc, money, money0, fmtDate, relTime, pill, setPage, empty, modal, closeModal, confirmModal, formData, toast, go, initials, on , onOnce, onceClick, copyText, moreMenu, routeToken, routeIsCurrent } from '../core.js'
import { billingFields, bindBillingFields } from '../shared/billing-recipients.js'
import { enumHtml } from '../shared/display-labels.js'

// The field ids and source headings are part of the import contract, not display labels.
const importFieldNames = Object.freeze({
  name: 'Full name',
  first: 'First name',
  last: 'Last name',
  email: 'Email',
  phone: 'Phone',
  company: 'Company',
  notes: 'Notes',
  tags: 'Tags',
  billing_address: 'Billing address',
  billing_address_line2: 'Billing address, line 2',
  billing_city: 'Billing city',
  billing_region: 'Billing region',
  billing_postal_code: 'Billing postal code',
  billing_country: 'Billing country',
  shipping_address: 'Shipping address',
  shipping_address_line2: 'Shipping address, line 2',
  shipping_city: 'Shipping city',
  shipping_region: 'Shipping region',
  shipping_postal_code: 'Shipping postal code',
  shipping_country: 'Shipping country',
  tax_exempt: 'Tax exempt',
  tax_exempt_id: 'Tax exemption certificate number',
  payment_term: 'Payment terms',
  customer_name: 'Customer name',
  customer_email: 'Customer email',
  order_number: 'Order / invoice number',
  date: 'Order date',
  status: 'Order / payment status',
  garment: 'Product / item',
  quantity: 'Quantity',
  unit_price: 'Unit price',
  total: 'Total',
  subtotal: 'Subtotal',
  tax: 'Tax',
  amount_paid: 'Amount paid',
  balance: 'Balance due',
  decoration: 'Decoration method',
  due_date: 'Delivery deadline',
  payment_due_date: 'Payment due date',
  po_number: 'Purchase order number',
  title: 'Order title',
})
const importFieldLabel = field => Object.hasOwn(importFieldNames,field) ? tr('contacts.import.field-'+field.replaceAll('_','-'),importFieldNames[field]) : String(field).replaceAll('_',' ')
const importPresetLabel = (preset,short=false) => {
  const names={generic:['Generic CSV','Generic CSV'],printavo:['Printavo customer export','Printavo export'],yoprint:['YoPrint customer export','YoPrint export']}
  return Object.hasOwn(names,preset.id) ? tr('contacts.import.preset-'+preset.id+(short?'-short':''),names[preset.id][short?1:0]) : (short?preset.short||preset.label:preset.label)
}

// A single mapping editor shared by both import dialogs. No data leaves this shop.
function mappingEditor(bg, prefix, kind) {
  let mapping = null
  const box = document.createElement('div')
  $('#' + prefix + '-out', bg).before(box)
  return {
    reset() { mapping = null; box.replaceChildren() },
    append(fd) { if (mapping) fd.append('mapping', JSON.stringify(mapping)) },
    async prepare(fd) {
      if (mapping) return
      const probe = new FormData()
      for (const [key, value] of fd) probe.append(key, value)
      probe.set('mapping_only', 'true')
      const info = await api.req('POST', '/api/import/' + kind, probe)
      mapping = { ...info.mapping }
      const presets = info.presets || []
      const detected = presets.find(p => p.id === info.preset)
      const label = importFieldLabel
      const stale = () => {
        $('#' + prefix + '-go', bg).disabled = true
        $('#' + prefix + '-out', bg).textContent = tr("contacts.import.preview-mapping", "Preview the updated column mapping before importing.")
      }
      const presetPicker = presets.length > 1 ? `<div class="field"><label for="${prefix}-preset">${htr("contacts.export.format", "Export format")}</label><select class="input" id="${prefix}-preset">${presets.map(p => `<option value="${esc(p.id)}" ${p.id === info.preset ? 'selected' : ''}>${esc(importPresetLabel(p))}</option>`).join('')}</select></div>` : ''
      const detectedNote = detected && detected.id !== 'generic' ? `<p class="dim" id="${prefix}-detected"><strong>${htr("contacts.import.detected", "Detected: {format}", {format:importPresetLabel(detected,true)})}</strong> ${htr("contacts.import.preset-note", "— columns were pre-selected for that format. Every choice below is still editable.")}</p>` : ''
      box.innerHTML = `<details open style="margin-top:12px"><summary>${htr("contacts.import.match-columns", "Match your columns")}</summary><p class="dim">${htr("contacts.import.match-help", "Choose where each field comes from. Changes require another preview. Size columns on orders are detected automatically.")}</p>${detectedNote}${presetPicker}<div class="grid2">${info.fields.map((field, i) => `<div class="field"><label for="${prefix}-map-${i}">${esc(label(field))}</label><select class="input" id="${prefix}-map-${i}"><option value="">${htr("contacts.import.skip-field", "Do not import")}</option>${info.headers.map((h, n) => `<option value="${n + 1}" ${mapping[field] === h ? 'selected' : ''}>${esc(h)}${info.examples[h] ? ' — ' + esc(info.examples[h]) : ''}</option>`).join('')}</select></div>`).join('')}</div></details>`
      info.fields.forEach((field, i) => {
        $('#' + prefix + '-map-' + i, bg).onchange = e => {
          mapping[field] = e.target.value ? info.headers[Number(e.target.value) - 1] : null
          stale()
        }
      })
      const picker = $('#' + prefix + '-preset', bg)
      if (picker) picker.onchange = e => {
        const chosen = presets.find(p => p.id === e.target.value)
        if (!chosen) return
        mapping = { ...chosen.mapping }
        info.fields.forEach((field, i) => {
          const n = info.headers.indexOf(mapping[field])
          $('#' + prefix + '-map-' + i, bg).value = n >= 0 ? String(n + 1) : ''
        })
        stale()
      }
    },
    reviewed() { const details = box.querySelector('details'); if (details) details.open = false },
    lock(value) { box.querySelectorAll('select').forEach(el => { el.disabled = value }) }
  }
}


// Keep only UI filter preferences in this browser session and for this exact account object.
const contactListStates = new WeakMap()
const defaultContactState = () => ({q:'',included:new Set(),excluded:new Set(),tagMode:'all',expanded:false,sort:'name',dir:'asc',shown:50,tagQuery:''})
const contactPageSize = 50
const columns = {name:c=>c.name, contact:c=>c.email||c.phone||'', tags:c=>c.tags.join(', '), orders:c=>Number(c.job_count)||0, lifetime:c=>Number(c.lifetime_value)||0, balance:c=>Number(c.balance)||0}
function contactSortTh(key,label,state,numeric=false) {
  const active=state.sort===key
  return `<th scope="col" ${numeric?'class="num"':''} ${active?`aria-sort="${state.dir==='asc'?'ascending':'descending'}"`:''}><button type="button" class="th-sort" data-contact-sort="${key}">${esc(label)}<span aria-hidden="true" class="th-sort-dir"> ${active?(state.dir==='asc'?'▲':'▼'):'↕'}</span></button></th>`
}
function contactListStyle(){
  if(!document.getElementById?.('contact-list-css') && document.createElement && document.head) {
    const link=document.createElement('link');link.id='contact-list-css';link.rel='stylesheet';link.href='/css/contact-list.css';document.head.append(link)
  }
}
export async function contactsView() {
  contactListStyle()
  const account=window.__me, route=location.hash.split('?')[0], nav=routeToken()
  const manage=account?.can_manage!==false
  const state=account&&contactListStates.has(account)?contactListStates.get(account):defaultContactState()
  if(account&&typeof account==='object')contactListStates.set(account,state)
  const {included,excluded}=state
  const imports=manage?`<details class="more-menu"><summary class="btn ghost" aria-label="${htr("contacts.import.menu","Import")}">${htr("contacts.import.menu","Import")} <span aria-hidden="true">▾</span></summary><div class="more-menu-list" role="group"><button class="btn ghost" id="import-cp-xlsx">${htr("contacts.counterparty.button","Import counterparties (XLSX)")}</button><button class="btn ghost" id="import-c">${htr("contacts.import.csv","Import CSV")}</button><button class="btn ghost" id="import-o">${htr("contacts.import.history","Import order history")}</button></div></details>`:''
  setPage(tr("contacts.title", "Customers"), `<button class="btn" id="new-c">${htr("contacts.new.button", "+ New customer")}</button>${imports}`)
  let sequence=0, listRoot, rows=[], availableTags=[], ready=false, loadedQuery=''
  const exportLink=()=>$('#export-customers')
  const sameView=()=>listRoot?.isConnected&&window.__me===account&&location.hash.split('?')[0]===route&&routeIsCurrent(nav)
  const disableExport=()=>{ const link=exportLink(); if(link){link.removeAttribute('href');link.setAttribute('aria-disabled','true');link.tabIndex=-1} }
  const filtersActive=()=>!!(state.q||included.size||excluded.size)
  const byTag=(tag)=>included.has(tag)
  const renderTags=()=>{
    const label=state.tagQuery.trim().toLowerCase()
    const activeTags=[...included,...excluded]
    const matching=[...new Set([...availableTags,...activeTags])].filter(tag=>activeTags.includes(tag)||tag.toLowerCase().includes(label))
    const wasTag=document.activeElement?.dataset?.tag
    $('#tags').innerHTML=['',...matching].map(tag=>`<button type="button" class="${(tag?byTag(tag):!included.size&&!excluded.size)?'on':''}" data-tag="${esc(tag)}" aria-pressed="${tag?byTag(tag):!included.size&&!excluded.size}">${tag?esc(tag):htr("contacts.filter.all-label","All")}</button>`).join('')
    $('#excluded-tags').innerHTML=[...excluded].map(tag=>`<button class="btn ghost sm" type="button" data-excluded="${esc(tag)}" aria-label="${htr("contacts.filter.stop-exclude","Stop excluding {tag}",{tag})}">${htr("contacts.filter.excluded","Exclude: {tag} ×",{tag})}</button>`).join('')
    $('#exclude-tag').innerHTML=`<option value="">${htr("contacts.filter.exclude-choice","Choose a tag to exclude")}</option>`+availableTags.filter(tag=>!excluded.has(tag)).map(tag=>`<option value="${esc(tag)}">${esc(tag)}</option>`).join('')
    if(wasTag!==undefined)$(`#tags [data-tag="${CSS.escape(wasTag)}"]`)?.focus?.()
  }
  const paint=()=>{
    if(!sameView()||!ready)return
    const sort=columns[state.sort],sign=state.dir==='asc'?1:-1
    const sorted=rows.map((c,i)=>[c,i,sort(c)]).sort((a,b)=>{
      const x=a[2],y=b[2],cmp=typeof x==='number'&&typeof y==='number'?x-y:String(x??'').localeCompare(String(y??''),undefined,{numeric:true,sensitivity:'base'})
      return cmp?cmp*sign:a[1]-b[1]
    }).map(entry=>entry[0])
    const visible=sorted.slice(0,state.shown), wasSort=document.activeElement?.dataset?.contactSort
    const wasMore=document.activeElement?.id==='contact-more'
    rootBody(visible.length?`<table class="tbl stack contact-table">
      <thead><tr>${contactSortTh('name',tr("contacts.list.customer","Customer"),state)}${contactSortTh('contact',tr("contacts.list.contact","Contact"),state)}${contactSortTh('tags',tr("contacts.list.tags","Tags"),state)}${contactSortTh('orders',tr("contacts.list.orders","Orders"),state,true)}${contactSortTh('lifetime',tr("contacts.list.lifetime","Lifetime"),state,true)}${contactSortTh('balance',tr("contacts.list.balance","Balance"),state,true)}</tr></thead>
      <tbody>${visible.map(c=>`<tr class="click" data-id="${Number(c.id)}">
        <td data-label="${htr("contacts.list.customer","Customer")}"><div class="row"><div class="avatar" aria-hidden="true">${esc(initials(c.name))}</div><div class="contact-identity">
          <a class="contact-name" href="#/contacts/${Number(c.id)}">${esc(c.name)} ${icon('chevron-right','ico ico-inline')}</a>
          <div class="dim contact-company">${esc(c.company||'—')}</div></div></div></td>
        <td data-label="${htr("contacts.list.contact","Contact")}"><div class="contact-email">${esc(c.email||'—')}</div><div class="dim contact-phone">${esc(c.phone||'')}</div></td>
        <td data-label="${htr("contacts.list.tags","Tags")}"><div class="contact-row-tags">${c.tags.map(t=>`<span class="tag">${esc(t)}</span>`).join(' ')||'<span class="dim">—</span>'}</div></td>
        <td class="num" data-label="${htr("contacts.list.orders","Orders")}">${c.job_count}</td>
        <td class="num" data-label="${htr("contacts.list.lifetime","Lifetime")}"><strong>${money0(c.lifetime_value)}</strong></td>
        <td class="num" data-label="${htr("contacts.list.balance","Balance")}">${c.balance>0?`<span style="color:var(--amber);font-weight:600">${money0(c.balance)}</span>`:'<span class="dim">—</span>'}</td>
      </tr>`).join('')}</tbody></table><div class="contact-list-foot" tabindex="-1"><span role="status">${htr("contacts.list.showing","Showing {shown} of {total}",{shown:visible.length,total:rows.length})}</span>${visible.length<rows.length?`<button type="button" class="btn ghost" id="contact-more">${htr("contacts.list.more","Show {count} more",{count:Math.min(contactPageSize,rows.length-visible.length)})}</button>`:''}</div>`
      :empty('◉',tr("contacts.empty.title","No customers found"),filtersActive()?tr("contacts.empty.filtered","Try a different search or clear the tag filter."):tr("contacts.empty.initial","Add your first customer to get started."),filtersActive()?`<button class="btn ghost" type="button" id="contact-empty-reset">${htr("contacts.filter.reset","Reset all filters")}</button>`:`<a class="btn" href="#/contacts?new=1">${htr("contacts.empty.add","Add a customer")}</a>`))
    if(wasSort)$('[data-contact-sort="'+wasSort+'"]')?.focus?.()
    if(wasMore)($('#contact-more')||$('.contact-list-foot'))?.focus?.()
    // Select on mobile duplicates the sortable headings hidden by the stacked-row presentation.
    const sortPicker=$('#contact-sort-picker')
    if(sortPicker)sortPicker.value=state.sort+':'+state.dir
  }
  const rootBody=html=>{listRoot.innerHTML=html}
  const updateSummary=(value)=>{
    $('#customer-filter-status').textContent=value
    $('#contact-reset').disabled=!filtersActive()
    $('#contact-tag-count').textContent=included.size+excluded.size?tr("contacts.filter.active","{count} tags selected",{count:included.size+excluded.size}):tr("contacts.filter.none","No tag filters")
    $('#contact-active-tags').textContent=[included.size?tr("contacts.filter.includedSummary","Include ({mode}): {tags}",{mode:state.tagMode==='all'?tr("contacts.filter.all","All selected tags"):tr("contacts.filter.any","Any selected tag"),tags:[...included].join(', ')}):'',excluded.size?tr("contacts.filter.excludedSummary","Exclude: {tags}",{tags:[...excluded].join(', ')}):''].filter(Boolean).join(' · ')
  }
  const render=async(q=state.q)=>{
    const request=++sequence, active=()=>sameView()&&request===sequence
    if(!active())return
    state.q=q;state.tagMode=$('#tag-mode').value
    const query=new URLSearchParams({q,tag_mode:state.tagMode})
    for(const tag of included)query.append('tag',tag)
    for(const tag of excluded)query.append('exclude_tag',tag)
    disableExport();ready=false;listRoot.setAttribute('aria-busy','true')
    updateSummary(tr("contacts.loading","Loading customers…"))
    rootBody(`<div class="contact-list-loading" role="status">${htr("contacts.loading","Loading customers…")}</div>`)
    let d
    try{d=await api.get('/api/contacts?'+query)}
    catch(e){if(active()){listRoot.setAttribute('aria-busy','false');rootBody(`<div class="contact-list-loading" role="alert"><p>${htr("contacts.load-error","Could not load customers: {error}. Change a filter or search to retry.",{error:e.message})}</p><button class="btn ghost" type="button" id="contact-retry">${htr("contacts.filter.retry","Retry")}</button></div>`);updateSummary(tr("contacts.filter.unavailable","Results unavailable"))};return}
    if(!active())return
    rows=d.contacts;availableTags=d.tags;loadedQuery=query.toString();ready=true;listRoot.setAttribute('aria-busy','false')
    renderTags();paint()
    updateSummary(ptr("contacts.filter.count",rows.length,{one:"{count} customer",other:"{count} customers"}))
    const link=exportLink()
    if(link&&rows.length){link.href='/api/export/contacts.csv?'+loadedQuery;link.setAttribute('aria-disabled','false');link.tabIndex=0}
  }
  const sortOptions=Object.entries({name:tr("contacts.list.customer","Customer"),contact:tr("contacts.list.contact","Contact"),tags:tr("contacts.list.tags","Tags"),orders:tr("contacts.list.orders","Orders"),lifetime:tr("contacts.list.lifetime","Lifetime"),balance:tr("contacts.list.balance","Balance")}).flatMap(([k,label])=>['asc','desc'].map(dir=>`<option value="${k}:${dir}" ${k===state.sort&&dir===state.dir?'selected':''}>${esc(label)} · ${htr("contacts.list."+dir,dir==='asc'?'Ascending':'Descending')}</option>`)).join('')
  $('#view').innerHTML=`<section class="contact-list-page"><div class="card contact-toolbar"><div class="contact-tools-main">
    <label class="contact-search-label" for="q"><span>${htr("contacts.search.label","Search customers")}</span><input class="input" id="q" type="search" value="${esc(state.q)}" maxlength="200" placeholder="${htr("contacts.search.placeholder","Search name, company, email or phone")}" autocomplete="off"></label>
    <div class="contact-tool-actions"><button class="btn ghost" id="contact-reset" type="button" ${filtersActive()?'':'disabled'}>${htr("contacts.filter.reset","Reset all filters")}</button>${manage?`<a class="btn ghost" id="export-customers" aria-disabled="true" tabindex="-1" target="_blank" rel="noopener" download="eskiz-contacts.csv">${htr("contacts.export.matching","Export matching CSV")}</a>`:''}</div></div>
    <div class="contact-tools-status"><span id="customer-filter-status" role="status" aria-live="polite"></span><label class="contact-sort-mobile" for="contact-sort-picker">${htr("contacts.list.sort","Sort by")} <select class="input" id="contact-sort-picker">${sortOptions}</select></label></div>
    <details id="tag-filter" ${state.expanded?'open':''}><summary class="contact-filter-summary"><strong>${htr("contacts.filter.title","Filter")}</strong> <span class="dim" id="contact-tag-count"></span><span class="dim contact-active-tags" id="contact-active-tags"></span></summary>
    <div class="contact-filter-body"><label class="contact-tag-search" for="contact-tag-search">${htr("contacts.filter.findTag","Find a tag")}<input class="input" id="contact-tag-search" type="search" autocomplete="off" value="${esc(state.tagQuery)}"></label>
    <div class="tabs contact-tags" id="tags" role="group" aria-label="${htr("contacts.filter.by-tag","Filter customers by tag")}"></div>
    <div class="contact-filter-selects"><label for="tag-mode">${htr("contacts.filter.match","Included tags must match")}<select class="input" id="tag-mode"><option value="all" ${state.tagMode==='all'?'selected':''}>${htr("contacts.filter.all","All selected tags")}</option><option value="any" ${state.tagMode==='any'?'selected':''}>${htr("contacts.filter.any","Any selected tag")}</option></select></label>
    <label for="exclude-tag">${htr("contacts.filter.exclude","Exclude customers tagged")}<select class="input" id="exclude-tag"><option value="">${htr("contacts.filter.exclude-choice","Choose a tag to exclude")}</option></select></label>
    <button class="btn ghost" id="clear-tags" type="button">${htr("contacts.filter.clear","Clear tags")}</button></div><div class="wrap-row" id="excluded-tags"></div></div></details></div><div class="card contact-results" id="list"></div></section>`
  listRoot=$('#list')
  let timer
  const filterNow=()=>{clearTimeout(timer);state.shown=contactPageSize;return render($('#q').value)}
  const reset=()=>{included.clear();excluded.clear();state.tagQuery='';state.expanded=false;$('#tag-filter').open=false;$('#contact-tag-search').value='';$('#q').value='';$('#tag-mode').value='all';$('#q').focus?.();return filterNow()}
  on(listRoot,'[data-id]',(e,t)=>{if(!e.target.closest('a,button'))go(`/contacts/${t.dataset.id}`)})
  on(listRoot,'[data-contact-sort]',(_e,t)=>{const key=t.dataset.contactSort;if(!Object.hasOwn(columns,key))return;state.dir=state.sort===key?(state.dir==='asc'?'desc':'asc'):['orders','lifetime','balance'].includes(key)?'desc':'asc';state.sort=key;state.shown=contactPageSize;paint()})
  on(listRoot,'#contact-more',()=>{state.shown+=contactPageSize;paint()})
  on(listRoot,'#contact-empty-reset',reset)
  on(listRoot,'#contact-retry',filterNow)
  on($('#tags'),'[data-tag]',(_e,t)=>{
    const tag=t.dataset.tag
    if(!tag){included.clear();excluded.clear()}
    else{if(!included.has(tag)&&included.size>=20){updateSummary(tr("contacts.filter.max-included","Choose at most 20 included tags."));return};excluded.delete(tag);included.has(tag)?included.delete(tag):included.add(tag)}
    return filterNow()
  })
  $('#tag-mode').onchange=filterNow
  $('#exclude-tag').onchange=e=>{const tag=e.target.value;if(tag){if(excluded.size>=20){updateSummary(tr("contacts.filter.max-excluded","Choose at most 20 excluded tags."));e.target.value='';return};included.delete(tag);excluded.add(tag);return filterNow()}}
  on($('#excluded-tags'),'[data-excluded]',(_e,button)=>{excluded.delete(button.dataset.excluded);filterNow();$('#exclude-tag').focus?.()})
  $('#clear-tags').onclick=()=>{included.clear();excluded.clear();return filterNow()}
  $('#contact-reset').onclick=reset
  $('#contact-tag-search').oninput=e=>{state.tagQuery=e.target.value;renderTags()}
  $('#tag-filter').ontoggle=e=>{state.expanded=e.target.open}
  $('#contact-sort-picker').onchange=e=>{const [key,dir]=e.target.value.split(':');if(Object.hasOwn(columns,key)&&['asc','desc'].includes(dir)){state.sort=key;state.dir=dir;state.shown=contactPageSize;paint()}}
  if(exportLink())exportLink().onclick=e=>{if(!sameView()||!ready||exportLink().getAttribute('aria-disabled')==='true')e.preventDefault()}
  $('#q').oninput=e=>{++sequence;disableExport();ready=false;state.q=e.target.value;listRoot.setAttribute('aria-busy','true');rootBody(`<div class="contact-list-loading" role="status">${htr("contacts.loading","Loading customers…")}</div>`);updateSummary(tr("contacts.loading","Loading customers…"));clearTimeout(timer);timer=setTimeout(filterNow,180)}
  $('#new-c').onclick=()=>contactForm(null,saved=>{if(sameView()){filterNow();offerNext(saved)}})
  if($('#import-c'))$('#import-c').onclick=()=>importContacts(()=>{if(sameView())filterNow()})
  if($('#import-cp-xlsx'))$('#import-cp-xlsx').onclick=()=>importCounterpartiesXlsx(()=>{if(sameView())filterNow()})
  if($('#import-o'))$('#import-o').onclick=()=>importOrders(()=>{if(sameView())filterNow()})
  if(new URLSearchParams(location.hash.split('?')[1]||'').get('new')){history.replaceState(null,'',route);contactForm(null,saved=>{if(sameView()){filterNow();offerNext(saved)}})}
  await render(state.q)
}

/** Import a customer list from a CSV export of the shop's old tool — preview first, then import. */
export function importContacts(after) {
  modal({
    title: tr("contacts.import.contacts-title", "Import customers from CSV"),
    wide: true,
    body: `<p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:12px">${htr("contacts.import.contacts-help", "Export your customers from Printavo, shopVOX, DecoNetwork, QuickBooks, or a spreadsheet, then drop the CSV here. Review the suggested column matches or choose your own. Existing email addresses are skipped; rows without email cannot be matched to existing customers.")}</p>
      <label class="csv-drop" id="csv-drop"><input type="file" id="csv-file" accept=".csv,text/csv,text/plain" hidden>
        <div id="csv-drop-txt">${htr("contacts.import.choose-csv", "Choose a CSV file — or paste rows below")}</div></label>
      <div class="field" style="margin-top:10px"><label>${htr("contacts.import.paste", "…or paste CSV rows")}</label>
        <textarea class="input" id="csv-text" style="min-height:90px;font-family:ui-monospace,Menlo,monospace;font-size:12px" placeholder="${salesH("sales-extra.contacts.name-email-phone-company-10-jamie-rivera-jamie-example-edu-714-555-0142-lakeside-high-school","name,email,phone,company&#10;Jamie Rivera,jamie@example.edu,(714) 555-0142,Lakeside High School")}"></textarea></div>
      <div id="csv-out" style="margin-top:12px"></div>`,
    footer: `<button class="btn ghost" data-close>${htr("contacts.cancel", "Cancel")}</button><button class="btn ghost" id="csv-preview">${htr("contacts.preview", "Preview")}</button><button class="btn" id="csv-go" disabled>${htr("contacts.import.action", "Import")}</button>`,
    onMount: (bg) => {
      const fileInput = $('#csv-file', bg)
      const mapper = mappingEditor(bg, 'csv', 'contacts')
      let busy = false
      $('#csv-text', bg).oninput = () => { mapper.reset(); fileInput.value = ''; $('#csv-go', bg).disabled = true; $('#csv-out', bg).textContent = tr("contacts.import.preview-rows", "Preview the updated rows before importing.") }
      const send = async (preview) => {
        const out = $('#csv-out', bg)
        if (busy) return
        $('#csv-go', bg).disabled = true
        const fd = new FormData()
        fd.append('preview', preview ? 'true' : 'false')
        if (fileInput.files[0]) fd.append('file', fileInput.files[0])
        else if ($('#csv-text', bg).value.trim()) fd.append('text', $('#csv-text', bg).value)
        else { out.innerHTML = `<span class="dim" style="color:var(--amber)">${htr("contacts.import.need-file", "Choose a file or paste some rows first.")}</span>`; return }
        out.innerHTML = `<span class="dim">${htr("contacts.import.reading", "Reading…")}</span>`
        try {
          busy = true; fileInput.disabled = true; $('#csv-text', bg).disabled = true
          await mapper.prepare(fd); mapper.lock(true); mapper.append(fd)
          const r = await api.req('POST', '/api/import/contacts', fd)
          if (r.preview) {
            mapper.reviewed()
            const cols = Object.entries(r.columns).filter(([, v]) => v).map(([k]) => k)
            out.innerHTML = `<div class="card-b" style="border:1px solid var(--line);border-radius:8px">
              <div style="font-size:13px"><strong style="color:var(--accent)">${phtr("contacts.import.ready", r.to_import, {one:"{count} new customer ready to import", other:"{count} new customers ready to import"})}</strong>
                ${r.duplicates ? ` · <span class="dim">${htr("contacts.import.duplicates", "{count} already on file", {count:r.duplicates})}</span>` : ''}${r.skipped_no_name ? ` · <span class="dim">${htr("contacts.import.skipped-name", "{count} without a name skipped", {count:r.skipped_no_name})}</span>` : ''}${r.rejected?.length ? ` · <span class="dim">${htr("contacts.import.rejected","{count} rejected",{count:r.skipped-(r.skipped_no_name||0)})}</span>` : ''}</div>
              ${r.rejected?.length ? `<div class="dim" style="font-size:11.5px;margin-top:5px">${r.rejected.slice(0,5).map(x=>htr("contacts.import.row","Row {row}{name}: {reason}",{row:x.row,name:x.name?' ('+x.name+')':'',reason:x.reason})).join('<br>')}</div>` : ''}
              <div class="dim" style="font-size:11.5px;margin-top:5px">${htr("contacts.import.columns", "Detected columns: {columns}", {columns:cols.map(importFieldLabel).join(', ') || tr("contacts.import.no-columns", "none")})}</div>
              ${r.sample.length ? `<table class="tbl" style="margin-top:8px"><tbody>${r.sample.map((c) => `<tr><td style="font-weight:600">${esc(c.name)}</td><td class="dim" style="font-size:12px">${esc(c.email || '—')}</td><td class="dim" style="font-size:12px">${esc(c.company || '')}</td></tr>`).join('')}</tbody></table>` : ''}</div>`
            $('#csv-go', bg).disabled = r.to_import === 0
          } else {
            out.innerHTML = `<div style="color:var(--accent);font-size:13px">${phtr("contacts.import.created", r.created, {one:"Imported {count} customer.", other:"Imported {count} customers."})}${r.duplicates ? " " + htr("contacts.import.existing", "{count} were already on file.", {count:r.duplicates}) : ""}</div>`
            toast(ptr("contacts.import.created", r.created, {one:"Imported {count} customer.", other:"Imported {count} customers."}) + (r.skipped ? " · " + tr("contacts.import.skipped-count", "{count} rows skipped", {count:r.skipped}) : ""))
            if (r.skipped) {
              out.innerHTML += `<p class="dim">${htr("contacts.import.skipped-help", "Skipped rows: {count}. Review the source file for missing names or rejected values.", {count:r.skipped})}</p><button class="btn ghost" id="csv-done">${htr("contacts.done", "Done")}</button>`
              $('#csv-done', bg).onclick = () => { closeModal(); after?.() }
            } else setTimeout(() => { closeModal(); after?.() }, 900)
          }
        } catch (e) { out.innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>` } finally { busy = false; mapper.lock(false); fileInput.disabled = false; $('#csv-text', bg).disabled = false }
      }
      $('#csv-drop', bg).onclick = () => fileInput.click()
      fileInput.onchange = () => { mapper.reset(); if (fileInput.files[0]) { $('#csv-drop-txt', bg).textContent = `${fileInput.files[0].name}`; send(true) } }
      $('#csv-preview', bg).onclick = () => send(true)
      $('#csv-go', bg).onclick = () => send(false)
    },
  })
}

/**
 * Import full ORDER HISTORY (Printavo "Quotes/Invoices" export, YoPrint, InkSoft, Deco order
 * summaries). Writes real history — estimates, paid invoices, completed jobs, all backdated —
 * so Reorder Radar, lifetime value, A/R aging and "same as last time" work on day one.
 * This is the switching-cost inverter: their old tool held the history hostage; we ingest it.
 */
export function importOrders(after) {
  modal({
    title: tr("contacts.import.history-title", "Import order history from CSV"),
    wide: true,
    body: `<p class="dim" style="font-size:12.5px;line-height:1.6;margin-bottom:12px">${htr("contacts.import.history-start", "Drop your old system's")} <strong>${htr("contacts.import.history-type", "orders / invoices export")}</strong> ${htr("contacts.import.history-help", "(Printavo: Reports → Export → Quotes/Invoices; also works with YoPrint, InkSoft and DecoNetwork order summaries). Review explicit payment states before importing: paid, unpaid, or quote. Unknown, completed-only, and partial-payment statuses pause the import for review. Historical jobs are treated as completed; migrate active production separately. Reorder Radar and \"same as last time\" light up immediately. Re-running the same export is safe — orders already on file are skipped, whether or not your export has an order-number column.")}</p>
      <label class="csv-drop" id="ocsv-drop"><input type="file" id="ocsv-file" accept=".csv,text/csv,text/plain" hidden>
        <div id="ocsv-drop-txt">${htr("contacts.import.choose-orders", "Choose the orders CSV — or paste rows below")}</div></label>
      <div class="field" style="margin-top:10px"><label>${htr("contacts.import.paste", "…or paste CSV rows")}</label>
        <textarea class="input" id="ocsv-text" style="min-height:90px;font-family:ui-monospace,Menlo,monospace;font-size:12px" placeholder="${salesH("sales-extra.contacts.customer-email-invoice-date-status-total-10-lakeside-high-school-jamie-example-edu-inv-2041-2025-09","customer,email,invoice #,date,status,total&#10;Lakeside High School,jamie@example.edu,INV-2041,2025-09-14,paid,1284.00")}"></textarea></div>
      <div id="ocsv-out" style="margin-top:12px"></div>`,
    footer: `<button class="btn ghost" data-close>${htr("contacts.cancel", "Cancel")}</button><button class="btn ghost" id="ocsv-preview">${htr("contacts.preview", "Preview")}</button><button class="btn" id="ocsv-go" disabled>${htr("contacts.import.history-action", "Import history")}</button>`,
    onMount: (bg) => {
      const fileInput = $('#ocsv-file', bg)
      const mapper = mappingEditor(bg, 'ocsv', 'orders')
      let busy = false
      $('#ocsv-text', bg).oninput = () => { mapper.reset(); fileInput.value = ''; $('#ocsv-go', bg).disabled = true; $('#ocsv-out', bg).textContent = tr("contacts.import.preview-rows", "Preview the updated rows before importing.") }
      const send = async (preview) => {
        const out = $('#ocsv-out', bg)
        if (busy) return
        $('#ocsv-go', bg).disabled = true
        const fd = new FormData()
        fd.append('preview', preview ? 'true' : 'false')
        fd.append('status_policy', 'strict')
        if (fileInput.files[0]) fd.append('file', fileInput.files[0])
        else if ($('#ocsv-text', bg).value.trim()) fd.append('text', $('#ocsv-text', bg).value)
        else { out.innerHTML = `<span class="dim" style="color:var(--amber)">${htr("contacts.import.need-file", "Choose a file or paste some rows first.")}</span>`; return }
        out.innerHTML = `<span class="dim">${htr("contacts.import.reading", "Reading…")}</span>`
        try {
          busy = true; fileInput.disabled = true; $('#ocsv-text', bg).disabled = true
          await mapper.prepare(fd); mapper.lock(true); mapper.append(fd)
          const r = await api.req('POST', '/api/import/orders', fd)
          if (r.preview) {
            if (r.orders > 0 && !r.blocked) mapper.reviewed()
            out.innerHTML = `<div class="card-b" style="border:1px solid var(--line);border-radius:8px">
              <div style="font-size:13px"><strong style="color:var(--accent)">${phtr("contacts.import.orders-count", r.orders, {one:"{count} order", other:"{count} orders"})}</strong> · ${phtr("contacts.import.customers-count", r.customers, {one:"{count} customer", other:"{count} customers"})} · ${htr("contacts.import.history-value", "{value} of history", {value:money0(r.totalValue)})}</div>
              ${r.payment_states ? `<p class="dim">${htr("contacts.import.payment-states", "{paid} paid · {unpaid} unpaid · {quotes} quotes · {review} need review", {paid:r.payment_states.paid || 0,unpaid:r.payment_states.unpaid || 0,quotes:r.payment_states.quote || 0,review:r.payment_states.needs_review || 0})}</p>` : ''}
              ${r.blocked ? `<p style="color:var(--amber)">${htr("contacts.import.paused", "Import paused: use an explicit paid, unpaid, or quote status. Completed production does not prove payment. Partial payments need balance reconciliation before importing.")}</p>` : ''}
              ${r.warnings?.length ? `<div class="dim" style="font-size:11.5px;margin-top:5px">${htr("contacts.import.warnings", "Rows needing attention: {count}. {warning}", {count:r.warnings.length,warning:r.warnings[0].message})}${r.warnings.length > 1 ? ` (${htr("contacts.import.warning-more", "+{count} more", {count:r.warnings.length-1})})` : ''}</div>` : ''}
              ${r.sample?.length ? `<table class="tbl" style="margin-top:8px"><tbody>${r.sample.map((o) => `<tr><td style="font-weight:600">${esc(o.customer_name || o.customer_email || '?')}</td><td class="dim" style="font-size:12px">${esc(o.order_number || '')}</td><td class="dim" style="font-size:12px">${esc(o.date || '')}</td><td class="num">${money0(o.total || 0)}</td></tr>`).join('')}</tbody></table>` : ''}</div>`
            $('#ocsv-go', bg).disabled = r.orders === 0 || r.blocked
          } else {
            // Say when a total did not match its own lines. The difference is written as a named
            // line on the document rather than left as a gap between subtotal and total, and the
            // shop is the only one who knows whether it was shipping, a rush fee or old tax.
            out.innerHTML = `<div style="color:var(--accent);font-size:13px">${phtr("contacts.import.order-complete", r.imported, {one:"Imported {count} order", other:"Imported {count} orders"})} (${htr("contacts.import.new-customers", "{count} new customers", {count:r.new_customers})}${r.open_quotes ? ", " + htr("contacts.import.open-quotes", "{count} open quotes", {count:r.open_quotes}) : ""}${r.unpaid_invoices ? ", " + htr("contacts.import.unpaid-invoices", "{count} unpaid invoices", {count:r.unpaid_invoices}) : ""}${r.skipped_duplicates ? ", " + htr("contacts.import.skipped-duplicates", "{count} duplicates skipped", {count:r.skipped_duplicates}) : ""}).</div>`
              + (r.totals_reconciled ? `<div class="dim" style="font-size:11.5px;margin-top:5px">${htr("contacts.import.reconciled", "{count} orders had totals that did not match their lines. The difference is on each document as \"Other charges\" or \"Discount\", so all totals reconcile.", {count:r.totals_reconciled})}</div>` : '')
            toast(tr("contacts.import.history-complete", "Imported {count} orders with history", {count:r.imported}))
            setTimeout(() => { closeModal(); after?.() }, 1200)
          }
        } catch (e) { out.innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>` } finally { busy = false; mapper.lock(false); fileInput.disabled = false; $('#ocsv-text', bg).disabled = false }
      }
      $('#ocsv-drop', bg).onclick = () => fileInput.click()
      fileInput.onchange = () => { mapper.reset(); if (fileInput.files[0]) { $('#ocsv-drop-txt', bg).textContent = `${fileInput.files[0].name}`; send(true) } }
      $('#ocsv-preview', bg).onclick = () => send(true)
      $('#ocsv-go', bg).onclick = () => send(false)
    },
  })
}

/** A customer was just added by hand. The next thing is nearly always a quote for them. */
function offerNext(saved) {
  if (!saved?.id) return
  const first = String(saved.name || '').split(' ')[0] || tr("contacts.next.unnamed", "them")
  modal({
    title: tr("contacts.next.saved", "{name} is saved", {name:saved.name}),
    body: `<p class="muted" style="margin:0">${htr("contacts.next.question", "What would you like to do next?")}</p>`,
    footer: `<button class="btn ghost" data-close>${htr("contacts.done", "Done")}</button><a class="btn ghost" href="#/contacts/${saved.id}" data-close>${htr("contacts.next.open", "Open their page")}</a><a class="btn" href="#/do/estimate?contact=${saved.id}" data-close>${htr("contacts.next.estimate", "Make an estimate for {name}", {name:first})}</a>`,
  })
}

export function contactForm(c, after) {
  contactListStyle()
  const token=routeToken(),account=window.__me
  modal({
    title: c ? tr("contacts.form.edit-title", "Edit customer") : tr("contacts.form.new-title", "New customer"),wide:true,
    body: `<form id="contact-edit-form" class="contact-edit-form" novalidate>
      <p class="contact-edit-error" role="alert" hidden></p>
      <section class="contact-edit-section"><h4>${htr("contacts.workflow.identity","Customer and contact details")}</h4>
        <p class="dim">${htr("contacts.workflow.nameHelp","Only the name is required. Add the company and ways to contact the customer if known.")}</p>
        <div class="grid2">
          <div class="field"><label for="customer-name">${htr("contacts.form.name", "Name *")}</label><input id="customer-name" class="input" name="name" autocomplete="name" required value="${esc(c?.name || '')}"></div>
          <div class="field"><label for="customer-company">${htr("contacts.form.company", "Company")}</label><input id="customer-company" class="input" name="company" autocomplete="organization" value="${esc(c?.company || '')}"></div>
          <div class="field"><label for="customer-phone">${htr("contacts.form.phone", "Phone")}</label><input id="customer-phone" class="input" type="tel" name="phone" autocomplete="tel" value="${esc(c?.phone || '')}"></div>
          <div class="field"><label for="customer-email">${htr("contacts.form.email", "Email")}</label><input id="customer-email" class="input" name="email" type="email" autocomplete="email" value="${esc(c?.email || '')}"></div>
        </div>
      </section>
      <section class="contact-edit-section"><h4>${htr("contacts.workflow.notes","Notes and categories")}</h4>
        <div class="field"><label for="customer-tags">${htr("contacts.form.tags", "Tags (comma separated)")}</label><input id="customer-tags" class="input" name="tags" value="${esc((c?.tags || []).join(', '))}" placeholder="${htr("contacts.workflow.tagsExample","Regular customer, wholesale")}" aria-describedby="customer-tag-help"><small class="dim" id="customer-tag-help">${htr("contacts.workflow.tagsHelp","Use tags to find similar customers in the directory.")}</small></div>
        <div class="field"><label for="customer-notes">${htr("contacts.form.notes", "Notes")}</label><textarea id="customer-notes" class="input" name="notes" rows="3" placeholder="${htr("contacts.form.note-place", "Sizing preferences, PO requirements, who signs off…")}">${esc(c?.notes || '')}</textarea></div>
      </section>
      <details class="contact-edit-section contact-edit-details" id="customer-addresses"${c?.billing_address || c?.shipping_address ? ' open' : ''}>
        <summary>${htr("contacts.workflow.addresses","Billing and delivery addresses")}</summary>
        <div class="grid2">
          <div class="field"><label for="customer-billing-address">${htr("contacts.form.billing", "Billing address")}</label><textarea class="input" id="customer-billing-address" name="billing_address" rows="3" maxlength="600" placeholder="${htr("contacts.form.address-place", "Street address\nCity, state, postal code\nCountry")}" aria-describedby="customer-address-help">${esc(c?.billing_address || '')}</textarea></div>
          <div class="field"><label for="customer-shipping-address">${htr("contacts.form.shipping", "Shipping address")}</label><textarea class="input" id="customer-shipping-address" name="shipping_address" rows="3" maxlength="600" placeholder="${htr("contacts.form.shipping-blank", "Leave blank to use the billing address")}" aria-describedby="customer-address-help">${esc(c?.shipping_address || '')}</textarea></div>
        </div>
        <p class="dim" id="customer-address-help">${htr("contacts.form.address-help", "Up to 8 lines per address. These defaults apply to new documents; existing orders keep their saved addresses.")}</p>
      </details>
      <details class="contact-edit-section contact-edit-details" id="customer-more">
        <summary>${htr("contacts.workflow.payment","Payment, tax and invoice recipients")}</summary>
        <div class="field"><label for="customer-payment-term">${htr("contacts.form.default-payment", "Default payment terms for new invoices")}</label>
          <select class="input" id="customer-payment-term" name="payment_term" aria-describedby="customer-term-help">${[
            ['due_on_receipt', tr("contacts.form.term-receipt", "Due on receipt")], ['net_15', tr("contacts.form.term-15", "Net 15")], ['net_30', tr("contacts.form.term-30", "Net 30")], ['net_45', tr("contacts.form.term-45", "Net 45")],
          ].map(([value,label])=>`<option value="${value}" ${value === (c?.payment_term || 'net_15') ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>
          <small class="dim" id="customer-term-help">${htr("contacts.form.term-help", "Applied when a quote becomes an invoice. Existing invoice due dates stay as saved.")}</small></div>
        <div class="field contact-edit-check">
          <label for="tax-exempt"><input type="checkbox" name="tax_exempt" id="tax-exempt" ${c?.tax_exempt ? 'checked' : ''} aria-describedby="customer-tax-help"><span>${htr("contacts.workflow.taxExempt", "Do not charge tax on new estimates for this customer")}</span></label>
          <small class="dim" id="customer-tax-help">${htr("contacts.form.tax-help", "Every new estimate for this customer is created untaxed.")}</small>
        </div>
        <div class="field" id="exempt-id-wrap" ${c?.tax_exempt ? '' : 'hidden'}>
          <label for="customer-tax-id">${htr("contacts.form.certificate", "Resale / exemption certificate #")}</label>
          <input id="customer-tax-id" class="input" name="tax_exempt_id" value="${esc(c?.tax_exempt_id || '')}" placeholder="${htr("contacts.form.certificate-place", "Optional — kept on file for your records")}">
        </div>
        ${billingFields(c || {})}<p class="dim">${htr("contacts.form.billing-help", "Billing defaults apply to new quotes and invoices. Existing documents keep their saved delivery contacts.")}</p>
      </details></form>`,
    footer: `<button class="btn ghost" data-close>${htr("contacts.cancel", "Cancel")}</button><button type="submit" form="contact-edit-form" class="btn" id="save">${c ? htr("contacts.save", "Save") : htr("contacts.form.create", "Create customer")}</button>`,
    onMount: (bg) => {
      bg.classList.add('contact-editor-modal')
      bindBillingFields(bg)
      const form=$('#contact-edit-form',bg),box=$('#tax-exempt',bg),save=$('#save',bg),error=form.querySelector('[role=alert]')
      const current=()=>bg.isConnected&&routeIsCurrent(token)&&window.__me===account
      box.onchange = () => { $('#exempt-id-wrap', bg).hidden = !box.checked }
      let pending=false
      const fail=(field,msg)=>{
        error.textContent=msg;error.hidden=false
        if(field){for(let d=field.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;field.setAttribute('aria-invalid','true');const inline=document.createElement('span');inline.className='contact-inline-error';inline.id=field.id+'-error';document.getElementById(inline.id)?.remove();inline.textContent=msg;field.after(inline);field.dataset.contactErrorId=inline.id;field.setAttribute('aria-describedby',[...new Set((field.getAttribute('aria-describedby')||'').split(' ').filter(Boolean).concat(inline.id))].join(' '));field.focus()}
        else error.scrollIntoView({block:'nearest'})
      }
      form.addEventListener('input',e=>{error.hidden=true;const el=e.target;el.removeAttribute('aria-invalid');if(el.dataset.contactErrorId){document.getElementById(el.dataset.contactErrorId)?.remove();const references=(el.getAttribute('aria-describedby')||'').split(' ').filter(x=>x&&x!==el.dataset.contactErrorId);delete el.dataset.contactErrorId;if(references.length)el.setAttribute('aria-describedby',references.join(' '));else el.removeAttribute('aria-describedby')}})
      form.onsubmit=async e=>{
        e.preventDefault();if(!current()||pending)return
        const d=formData(form)
        if (!d.name?.trim()) return fail(form.elements.name,tr("contacts.form.name-required", "Name is required"))
        if(!form.elements.email.checkValidity()&&(!c||d.email!==c.email))return fail(form.elements.email,tr("contacts.workflow.emailInvalid","Check the email address."))
        if(form.elements.billing_mode.value==='custom'&&!form.elements.billing_email.checkValidity()&&(!c||d.billing_email!==c.billing_email||d.billing_mode!==c.billing_mode))return fail(form.elements.billing_email,tr("contacts.workflow.emailInvalid","Check the email address."))
        d.tags = d.tags.split(',').map(s=>s.trim()).filter(Boolean)
        d.tax_exempt = box.checked ? 1 : 0
        pending=true;error.hidden=true
        const unlock=lockModalSave(bg,form,save,tr('contacts.saving','Saving…'))
        try{
          const saved = c ? await api.put(`/api/contacts/${c.id}`, d) : await api.post('/api/contacts', d)
          if(!current())return
          closeModal();toast(c ? tr("contacts.form.saved", "Customer saved") : tr("contacts.form.created", "Customer created"));after?.(saved)
        }catch(e){unlock();if(current())fail(null,e.message)}
        finally{unlock();pending=false}
      }
    },
  })
}

export async function contactDetailView(id) {
  contactListStyle()
  const token=routeToken()
  const d = await api.get(`/api/contacts/${id}`)
  const c = d.contact
  const imported = window.__me?.can_manage === false ? null : await api.get(`/api/contacts/${id}/counterparty`).then(x => x.counterparty).catch(() => null)
  if(!routeIsCurrent(token))return
  // One primary (a new estimate for them), the everyday two beside it, the rest under More — and
  // Delete no longer sits a thumb-width from the button people press all day.
  const item = 'style="justify-content:flex-start;text-align:left"'
  setPage(c.name, `<button class="btn ghost" id="edit">${icon('edit')} ${htr("contacts.edit", "Edit")}</button>${d.jobs.length || d.estimates.length ? `<button class="btn ghost" id="same-again">${htr("contacts.detail.reorder", "↻ Same as last time")}</button>` : ''}<button class="btn" id="new-est">${htr("contacts.detail.new-estimate", "+ New estimate")}</button>${moreMenu(`<button class="btn ghost" id="portal-copy" ${item} title="${htr("contacts.detail.portal-title", "Copy this customer's portal link: every estimate, proof, invoice and job in one place")}">${htr("contacts.detail.portal-copy", "Copy portal link")}</button><a class="btn ghost" id="portal-open" target="_blank" rel="noopener" aria-disabled="true" ${item}>${htr("contacts.detail.open-portal", "Open portal ↗")}</a><a class="btn ghost" href="/api/contacts/${id}/statement.pdf" target="_blank" ${item}>${htr("contacts.detail.statement", "Statement (PDF)")}</a>${window.__me?.can_manage===false?'':`<button class="btn ghost" id="del-contact" style="justify-content:flex-start;text-align:left;color:var(--red)">${htr("contacts.detail.delete", "Delete customer")}</button>`}`)}`,
    `<a href="#/contacts">${htr("contacts.title", "Customers")}</a> /`)

  const docRow = (rows, kind) => rows.length ? `<table class="tbl"><tbody>${rows.map((r) => `
    <tr class="click" data-go="/${kind}s/${r.id}">
      <td><div class="mono">${esc(r[`${kind}_number`])}</div><div class="dim" style="font-size:11.5px">${fmtDate(r.created_at)}</div></td>
      <td>${pill(r.status)}</td>
      <td class="num"><strong>${money(kind === 'estimate' ? r.total : r.amount_due)}</strong></td>
    </tr>`).join('')}</tbody></table>` : `<div class="card-b dim">${kind==='estimate' ? htr("contacts.detail.no-estimates", "No estimates yet.") : htr("contacts.detail.no-invoices", "No invoices yet.")}</div>`

  $('#view').innerHTML = `<a class="btn ghost contact-back-mobile" id="contact-back" href="#/contacts">← ${htr("contacts.detail.back","Back to customers")}</a><div class="cols contact-workspace">
    <div class="stack contact-personal">
      <div class="card contact-person"><div class="card-b">
        <div class="row" style="gap:14px;margin-bottom:16px">
          <div class="avatar lg">${esc(initials(c.name))}</div>
          <div style="flex:1">
            <div style="font-size:19px;font-weight:700;letter-spacing:-.3px">${esc(c.name)}</div>
            <div class="muted">${esc(c.company || tr("contacts.detail.no-company", "No company"))}</div>
            <div style="margin-top:7px" class="wrap-row">${c.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
          </div>
        </div>
        <div class="grid2" style="gap:10px">
          <div><div class="lbl dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px">${htr("contacts.form.email", "Email")}</div>
            <div>${c.email ? `<a href="mailto:${esc(c.email)}" style="color:var(--accent)">${esc(c.email)}</a>` : '<span class="dim">—</span>'}</div></div>
          <div><div class="lbl dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px">${htr("contacts.form.phone", "Phone")}</div>
            <div>${c.phone ? `<a href="tel:${esc(c.phone)}" style="color:var(--accent)">${esc(c.phone)}</a>` : '<span class="dim">—</span>'}</div></div>
        </div>
        ${c.billing_address || c.shipping_address ? `<div class="grid2" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)"><div><strong>${htr("contacts.form.billing", "Billing address")}</strong><div style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(c.billing_address || tr("contacts.detail.not-set", "Not set"))}</div></div><div><strong>${htr("contacts.form.shipping", "Shipping address")}</strong><div style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(c.shipping_address || c.billing_address || tr("contacts.detail.not-set", "Not set"))}</div>${!c.shipping_address && c.billing_address ? `<small class="dim">${htr("contacts.detail.billing-same", "Same as billing")}</small>` : ''}</div></div>` : ''}
        ${c.notes ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line)">
          <div class="dim" style="font-size:10px;text-transform:uppercase;letter-spacing:.6px;margin-bottom:5px">${htr("contacts.form.notes", "Notes")}</div>
          <div class="muted" style="font-size:13px;white-space:pre-wrap">${esc(c.notes)}</div></div>` : ''}
      </div></div>

      <section class="card" id="contact-channels"></section>
      ${counterpartyCard(imported)}
    </div>
    <div class="stack contact-business">
      <div class="kpis" style="margin:0">
        <div class="kpi"><div class="lbl">${htr("contacts.list.lifetime", "Lifetime")}</div><div class="val">${money0(d.stats.lifetime)}</div></div>
        <div class="kpi ${d.stats.balance > 0 ? 'warn' : ''}"><div class="lbl">${htr("contacts.list.balance", "Balance")}</div><div class="val">${money0(d.stats.balance)}</div></div>
        <div class="kpi info"><div class="lbl">${htr("contacts.list.orders", "Orders")}</div><div class="val">${d.stats.orders}</div></div>
      </div>

      <div class="card"><div class="card-h"><h3>${htr("contacts.detail.jobs", "Jobs")}</h3></div>
        ${d.jobs.length ? `<table class="tbl"><tbody>${d.jobs.map((j) => `
          <tr class="click" data-go="/jobs/${j.id}">
            <td><div style="font-weight:600">${esc(j.title)}</div><div class="mono">${esc(j.job_number)}</div></td>
            <td><span class="tag">${enumHtml('job-stage',j.stage)}</span></td>
            <td class="num dim" style="font-size:12px">${fmtDate(j.due_date)}</td>
          </tr>`).join('')}</tbody></table>` : `<div class="card-b dim">${htr("contacts.detail.no-jobs", "No jobs yet.")}</div>`}
      </div>

      <div class="card"><div class="card-h"><h3>${htr("contacts.detail.estimates", "Estimates")}</h3></div>${docRow(d.estimates, 'estimate')}</div>
      <div class="card"><div class="card-h"><h3>${htr("contacts.detail.invoices", "Invoices")}</h3></div>${docRow(d.invoices, 'invoice')}</div>
    </div>
    <div class="card contact-activity">
      <div class="card-h"><h3>${htr("contacts.detail.activity", "Activity")}</h3></div>
      <div class="card-b">
        <label class="contact-note-label" for="note">${htr("contacts.detail.note-label", "Add a note to this customer")}</label><div class="row" style="margin-bottom:14px">
          <input class="input" id="note" aria-label="${htr("contacts.detail.note-label", "Add a note to this customer")}" placeholder="${htr("contacts.detail.note-place", "Log a call, a note…")}">
          <button class="btn ghost sm" id="add-note">${htr("contacts.detail.add", "Add")}</button>
        </div>
        ${d.activities.length ? `<div class="tl">${d.activities.map((a) => `
          <div class="tl-i ${['stage', 'note'].includes(a.type) ? 'gray' : ''}">
            <div class="tx">${esc(a.description)}</div><div class="dt">${relTime(a.created_at)}</div>
          </div>`).join('')}</div>` : `<div class="dim">${htr("contacts.detail.no-activity", "No activity yet.")}</div>`}
      </div>
    </div>
  </div>`

  mountContactChannels($('#contact-channels'),c.id,{editable:window.__me?.can_manage===true})
  onOnce($('#view'), '[data-go]', (_e, t) => go(t.dataset.go))
  $('#edit').onclick = () => contactForm(c, () => contactDetailView(id))
  /* One link for everything this customer holds — estimates, proofs, invoices, jobs — instead of a
   * separate /p/ link per document. Fetched once per view so Copy and Open hand out the same URL;
   * a failure leaves Open inert and Copy says why rather than copying nothing. */
  const portalOpen=$('#portal-open'),portalCopy=$('#portal-copy'),portalAccount=window.__me
  const portalCurrent=()=>routeIsCurrent(token)&&window.__me===portalAccount&&portalOpen?.isConnected&&portalCopy?.isConnected
  const portalLink=api.get(`/api/contacts/${id}/portal-link`).then(r=>r.url)
  portalLink.then(url=>{if(portalCurrent()){portalOpen.href=url;portalOpen.removeAttribute('aria-disabled')}},()=>{})
  portalCopy.onclick=async()=>{
    try{const url=await portalLink;if(portalCurrent())await copyText(url,tr("contacts.detail.link-copied","Customer portal link copied"))}
    catch(e){if(portalCurrent())toast(e.message,true)}
  }
  $('#new-est').onclick = () => go(`/do/estimate?contact=${id}`)
  /* DELETE /api/contacts/:id has been fully built and carefully guarded since v10 — it refuses a
   * customer with a live invoice, with a recorded payment, or with a purchase order still out, and
   * each refusal is a 409 written in words a shop owner can act on. No screen had ever called it,
   * so the cases the route exists for — a typo, a duplicate, a spam lead — could be created here
   * and removed only with an API key or sqlite3, and those three refusals had never been read by
   * anyone.
   *
   * The catch is not optional: without it a 409 throws uncaught inside confirmModal and the dialog
   * just sits there, which is the dead end the route's own wording exists to avoid. */
  if ($('#del-contact')) $('#del-contact').onclick = () => confirmModal(tr("contacts.detail.delete-title", "Delete {name}?", {name:c.name}),
    tr("contacts.detail.delete-help", "Their quotes, jobs, proofs and history are deleted with them. A customer who has been invoiced or has paid cannot be deleted — you will be told what is in the way."),
    async () => {
      try {
        await api.del(`/api/contacts/${id}`)
        toast(tr("contacts.detail.deleted", "{name} deleted", {name:c.name}))
        go('/contacts')
      } catch (ex) { toast(ex.message, true) }
    }, tr("contacts.delete", "Delete"))
  const again = $('#same-again')
  if (again) again.onclick = async () => {
    again.disabled = true
    try {
      const r = await api.post(`/api/contacts/${id}/reorder`)
      toast(tr("contacts.detail.drafted", "Drafted from {source}", {source:r.from}))
      go(`/estimates/${r.estimate_id}/edit`)
    } catch (e) { toast(e.message, true); again.disabled = false }
  }
  // One note per press. A held or doubled Enter posted the same note two or three times: there
  // was no in-flight flag, and the box was only cleared by the repaint that followed the POST.
  let noteBusy = false
  const addNote = async () => {
    const box = $('#note')
    const text = box.value.trim()
    if (!text || noteBusy) return
    noteBusy = true
    box.value = ''
    try { await api.post(`/api/contacts/${id}/note`, { text }); contactDetailView(id) }
    catch (e) { box.value = text; toast(e.message, true) }
    finally { noteBusy = false }
  }
  $('#add-note').onclick = addNote
  $('#note').onkeydown = (e) => { if (e.key === 'Enter' && !e.repeat && !e.isComposing) addNote() }
}
