import {includedLineGross,includedTaxTotals} from '../shared/included-tax.js'
import {t,th} from '../i18n.js'
import {api,$,esc,go,setPage,today,money,toast,routeToken,routeIsCurrent,guardLeave,fmtDate,shopLocale,setShopFormat,confirmModal} from '../core.js'
import {computeTotals,lineAmount} from '../shared/pricing.js'
import {canCreateContact,inlineContactMarkup,mountInlineContact} from '../shared/inline-contact.js'
import {pricingServiceTransfer} from '../shared/pricing-transfer.js'
import {draftPricingMarkup,mountDraftPricing,draftPricingText as PT} from '../shared/pricing-draft-reference.js'

const T=(k,en,params)=>t('invoices.direct.'+k,en,params), H=(k,en,params)=>th('invoices.direct.'+k,en,params)
const UNITS={piece:'pc',service:'service',hour:'h',meter:'m',square_meter:'m²',kg:'kg',set:'set'}
export const invoiceUnitLabel=(unit)=>T('unit-'+unit,UNITS[unit]||unit)
const amount=(el,digits)=>{const s=el.value.trim().replace(',','.');return /^\d+(?:\.\d+)?$/.test(s)&&(s.split('.')[1]?.length||0)<=digits?Number(s):NaN}
const date=()=>today()
const newKey=()=>globalThis.crypto?.randomUUID?.()||'invoice-'+Date.now()+'-'+Math.random().toString(36).slice(2)
const box=(label,id,content)=>`<div class="field"><label for="${id}">${label}</label>${content}</div>`
const input=(id,attr='')=>`<input class="input" id="${id}" ${attr}>`
export function financeWorkflowStyles(){if(!document.getElementById('finance-workflow-css')){const link=document.createElement('link');link.id='finance-workflow-css';link.rel='stylesheet';link.href='/css/finance-workflow.css';document.head.append(link)}}
const button=(href,label)=>`<a class="btn ghost" href="${href}">${label}</a>`
const idOk=v=>Number.isSafeInteger(v)&&v>0
const linkedOrderAction=(linked,jobId)=>{
 if(idOk(linked?.invoice_id))return {url:`#/invoices/${linked.invoice_id}`,label:H('open-linked-invoice','Open existing invoice')}
 if(idOk(linked?.estimate_id))return {url:`#/estimates/${linked.estimate_id}`,label:H('open-linked-quote','Open existing quote')}
 return {url:`#/work-order/job/${jobId}`,label:H('open-linked-order','Open order')}
}

let activeInvoiceDraft=null
if(typeof window!=='undefined')window.addEventListener('beforeunload',event=>{
 if(activeInvoiceDraft?.alive()&&activeInvoiceDraft.hasWork()){event.preventDefault();event.returnValue=''}
})
export async function directInvoiceView(){
 financeWorkflowStyles()
 if(activeInvoiceDraft?.alive()&&activeInvoiceDraft.hash===location.hash)return
 const token=routeToken(),q=new URLSearchParams(location.hash.split('?')[1]||''),jobId=Number(q.get('job')||0)
 setPage(T('title','New invoice'),button('#/invoices',H('back','Back to invoices')),`<a href="#/invoices">${H('back','Back to invoices')}</a> /`)
 const cfg=await api.get('/api/settings');if(!routeIsCurrent(token))return
 if(!['owner','manager'].includes(cfg.role)){ $('#view').innerHTML=`<div class="card card-b">${H('manager','A manager must issue the invoice.')}</div>`;return }
 const proposalOrder=q.get('proposalOrder'),proposalUid=q.get('priceProposal'),pricePreload=cfg.role==='owner'&&/^[a-f0-9]{32}$/.test(proposalOrder||'')&&/^[a-f0-9]{32}$/.test(proposalUid||'')
 const {settings:s}=cfg;setShopFormat(s) // The direct form has fresh currency/locale; keep displayed totals and rounding in that denomination.
 const currency=s.currency||'USD', digits=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits
 const {contacts}=await api.get('/api/contacts');if(!routeIsCurrent(token))return
 let orders;try{orders=await api.get('/api/invoices/new/orders')}catch(e){if(routeIsCurrent(token))$('#view').innerHTML=`<div class="card card-b" role="alert">${H('manager','A manager must issue the invoice.')}</div>`;return}if(!routeIsCurrent(token))return
 let job=null,reviewError=null
 if(jobId)try{job=await api.get(`/api/invoices/new/order/${jobId}`)}catch(e){reviewError=e}
 if(!routeIsCurrent(token))return
 const orderOptions=(jobId&&!orders.some(j=>j.id===jobId)?[{id:jobId,job_number:job?.job_number||String(jobId),contact_name:job?.contact_name},...orders]:orders).map(j=>`<option value="${j.id}" ${j.id===jobId?'selected':''}>${esc([j.job_number,j.title,j.contact_name].filter(Boolean).join(' · '))}</option>`).join('')
 const selectors=`<section class="card card-b di-source" aria-labelledby="di-source-title"><div class="di-section-title"><h2 id="di-source-title">${H('source','Invoice source')}</h2><a class="btn ghost sm" href="#/do/invoice">${H('quote','From a quote')}</a></div>
 ${box(H('order','Existing order (optional)'),'di-order',`<select class="input" id="di-order" aria-describedby="di-source-help"><option value="0">${H('manual','New independent invoice')}</option>${orderOptions}</select>`)}
 <p class="dim di-note" id="di-source-help">${H('source-short','Select an order to use its confirmed items, or leave this as an independent invoice.')}</p></section>`
 if(reviewError || jobId&&!job){
  const linked=reviewError?.data||{},isLinked=reviewError?.status===409&&linked.code==='direct_invoice_order_linked',action=linkedOrderAction(isLinked?linked:null,jobId)
  $('#view').innerHTML=`<div class="di-page">${selectors}<section class="card card-b" role="alert"><strong>${isLinked?H('linked','This order already has a commercial document.'):H('review-order','Review the saved order positions before invoicing.')}</strong><p>${button(action.url,action.label)}</p></section></div>`
  $('#di-order').onchange=e=>go('/invoices/new'+(Number(e.target.value)?`?job=${Number(e.target.value)}`:''));return
 }
 const options=contacts.map(c=>`<option value="${c.id}" ${job?.contact_id===c.id?'selected':''}>${esc([c.name,c.company].filter(Boolean).join(' · '))}</option>`).join('')
 let initial=job?job.rows.map(r=>({description:r.description,source_description:r.description,detail:[r.sku,r.style,r.color,r.garment_color,r.decoration,Object.entries(r.sizes).map(([k,n])=>`${k}: ${n}`).join(' · ')].filter(Boolean).join(' · '),unit:'piece',qty:r.quantity,unit_price:''})): [{description:'',unit:'piece',qty:'1',unit_price:''}]
 let dirty=false,busy=false,pricingBusy=false,contactBusy=false,quickContact=null,submitted=null,linkedConflict=false,requestId=newKey()
 const canAddBuyer=!job&&canCreateContact(window.__me)
 const form=`<form id="di-form" class="di-page finance-create" novalidate><div class="di-main">
 ${selectors}
 <section class="card card-b di-details" aria-labelledby="di-details-title"><h2 id="di-details-title">${H('details','Invoice details')}</h2><div class="di-details-grid">
 ${box(H('buyer','Buyer'),'di-buyer',`<select class="input" id="di-buyer" required ${job?'disabled':''}><option value="">${H('pick-buyer','Choose customer')}</option>${options}</select>`+(canAddBuyer?inlineContactMarkup('di-new-buyer'):'') )}
 ${box(H('due','Payment due'),'di-due',input('di-due',`type="date" value="${date()}" required`)+(shopLocale()==='ru-RU'?'<small class="dim di-date-caption" id="di-date-preview"></small>':''))}
 ${box(H('reference','Reference / contract'),'di-basis',input('di-basis',`type="text" maxlength="300" value="${esc(job?.job_number||'')}"`))}
 </div></section>
 <section class="card card-b di-tax" aria-labelledby="di-tax-title"><h2 id="di-tax-title">${H('tax','Tax treatment')}</h2><div class="di-tax-grid">
 ${box(H('tax-mode','Choose how tax is calculated'),'di-mode',`<select class="input" id="di-mode" required aria-describedby="di-tax-note"><option value="">${H('choose','Choose explicitly')}</option><option value="none">${H('none','No tax')}</option><option value="exclusive">${H('exclusive','Tax added to unit prices')}</option><option value="included">${H('included','Tax included in unit prices')}</option></select>`)}
 <div id="di-tax-field" hidden>${box(H('rate','Tax rate (%)'),'di-rate',input('di-rate','type="text" inputmode="decimal" autocomplete="off" aria-describedby="di-tax-note"'))}</div></div><p class="dim di-note" id="di-tax-note">${H('tax-note','Tax is not inferred. Confirm the applicable treatment and rate. In included mode, the entered unit price already contains tax; it is not added again.')}</p></section>
 <section class="card card-b di-positions" aria-labelledby="di-positions-title"><div class="di-section-title"><h2 id="di-positions-title">${H('positions','Invoice positions')}</h2><span class="di-unit-badge">${esc(currency)}</span></div>${job?'<p class="dim di-note">'+H('exact','Order quantities are fixed. Confirm the invoice name and full price for every position.')+'</p>':''}${job&&pricePreload?`<div class="di-proposal"><p class="dim">${H('proposal-help','Copy a reviewed internal price proposal only after verifying the current order. Proposed prices are not commercially approved; tax and legal details must be reviewed separately.')}</p><button type="button" class="btn ghost" id="di-proposal-copy">${H('proposal-copy','Copy proposed prices')}</button><p id="di-proposal-status" role="status" hidden></p></div>`:''}${draftPricingMarkup('di-pricing-reference',{readOnly:!!job})}<div id="di-lines"></div>${job?'':`<div class="di-add-row"><button type="button" class="btn ghost" id="di-add">+ ${H('add','Add position')}</button></div>`}</section>
 </div><aside class="card card-b di-review" aria-labelledby="di-review-title"><h2 id="di-review-title">${H('review-title','Review and issue')}</h2>
 <dl class="di-reference"><div><dt>${H('seller','Organization (reference)')}</dt><dd id="di-seller">${esc(s.shop_name||'—')}</dd></div><div><dt>${H('currency-label','Currency')}</dt><dd>${esc(currency)}</dd></div></dl>
 <p class="dim di-note">${H('supplier-note','Choose the legal supplier and bank details when preparing the print form. This record is not a ready payment form.')} ${H('number-note','The invoice date and number are assigned on issue.')}</p>
 <div class="di-total-area"><h3>${H('totals','Total')}</h3><div class="totbox" id="di-total" role="status">—</div></div>
 <div id="di-readiness" class="di-readiness" aria-live="polite"></div><label class="di-confirm"><input id="di-confirm" type="checkbox"> <span>${H('verify','I confirm the buyer, positions, prices and tax. Issue this invoice without sending it or recording a payment.')}</span></label><p class="dim di-note">${H('issued','Issued prices and positions are immutable. If the invoice is wrong, use the existing credit or void workflow.')}</p>
 <div id="di-error" role="alert" tabindex="-1" hidden></div><div class="di-actions"><button type="submit" class="btn primary" id="di-save" disabled>${H('issue','Issue invoice')}</button>${button('#/invoices',H('cancel','Cancel'))}</div>
 </aside></form>`
 $('#view').innerHTML=form
 const root=$('#di-form'),lines=$('#di-lines'), mode=$('#di-mode'),rate=$('#di-rate'),save=$('#di-save'),verify=$('#di-confirm'),error=$('#di-error'),buyer=$('#di-buyer')
 const alive=()=>root.isConnected;activeInvoiceDraft={hash:location.hash,alive,hasWork:()=>dirty||busy||pricingBusy||contactBusy||quickContact?.hasWork()||!!submitted}
 const readRaw=()=>[...lines.querySelectorAll('.di-line')].map(r=>({description:r.querySelector('[data-desc]').value,unit:r.querySelector('[data-unit]').value,qty:r.querySelector('[data-qty]').value,unit_price:r.querySelector('[data-price]').value,tariff_source:r.dataset.pricingPretax||''}))
 const addRow=(r,i)=>`<article class="di-line" ${r.tariff_source?`data-pricing-pretax="${esc(r.tariff_source)}"`:''}><div class="field di-description"><label for="di-desc-${i}">${H('description','Description')}</label><input id="di-desc-${i}" class="input" data-desc required maxlength="300" value="${esc(r.description)}">${r.detail?`<p class="dim">${esc(r.source_description||'')} · ${esc(r.detail)}</p>`:''}</div><div class="field"><label for="di-unit-${i}">${H('unit','Unit')}</label><select class="input" id="di-unit-${i}" data-unit ${job?'disabled':''}>${Object.keys(UNITS).map(u=>`<option value="${u}" ${r.unit===u?'selected':''}>${esc(invoiceUnitLabel(u))}</option>`).join('')}</select></div><div class="field"><label for="di-qty-${i}">${H('qty','Quantity')}</label><input class="input" id="di-qty-${i}" inputmode="decimal" data-qty required value="${esc(r.qty)}" ${job?'readonly':''}></div><div class="field"><label for="di-price-${i}">${H('price','Unit price')}</label><input class="input" id="di-price-${i}" data-price required inputmode="decimal" autocomplete="off" value="${esc(r.unit_price)}"></div><div class="field"><span class="dim">${H('line-total','Amount')}</span><strong data-line-total class="di-static">—</strong></div>${job?'':`<button type="button" class="btn ghost" data-remove="${i}" aria-label="${H('remove','Remove position')}">×</button>`}</article>`
 const paint=(rows)=>{lines.innerHTML=rows.map(addRow).join('');lines.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{const r=readRaw();r.splice(Number(b.dataset.remove),1);paint(r.length?r:[{description:'',unit:'piece',qty:'1',unit_price:''}]);changed()})}
 const checkedFields=new WeakSet()
 const issue=(id,message)=>({id,message})
 const issues=[]
 function values(){
  issues.length=0
  const elements=[...lines.querySelectorAll('.di-line')]
  const items=elements.map(r=>({description:r.querySelector('[data-desc]').value.trim(),unit:r.querySelector('[data-unit]').value,qty:amount(r.querySelector('[data-qty]'),3),unit_price:amount(r.querySelector('[data-price]'),2),taxable:mode.value!=='none'}))
  const valid=it=>!!it.description && Number.isFinite(it.qty)&&it.qty>0&&it.qty<=100000&&(!['piece','set'].includes(it.unit)||Number.isInteger(it.qty))&&Number.isFinite(it.unit_price)&&it.unit_price>=0&&it.unit_price<=1e8
  const tax_rate=mode.value==='none'?0:amount(rate,2),c=contacts.find(c=>c.id===Number(buyer.value))
  if(digits!==2)issues.push(issue(null,T('check-currency','This form requires a currency with two decimal places.')))
  if(!c)issues.push(issue('di-buyer',T('check-buyer','Choose the buyer.')))
  if(!$('#di-due').value)issues.push(issue('di-due',T('check-date','Choose the payment deadline.')))
  items.forEach((it,i)=>{
   let line='—';try{if(valid(it))line=money(mode.value==='included'?includedLineGross(it):lineAmount(it,{}))}catch{}elements[i].querySelector('[data-line-total]').textContent=line
   const prefix=T('check-row','Position {number}:',{number:i+1})
   if(!it.description)issues.push(issue('di-desc-'+i,prefix+' '+T('check-name','enter a description.')))
   if(!Number.isFinite(it.qty)||it.qty<=0||it.qty>100000||(['piece','set'].includes(it.unit)&&!Number.isInteger(it.qty)))issues.push(issue('di-qty-'+i,prefix+' '+T('check-quantity','enter a positive quantity (whole pieces/sets, up to 100,000).')))
   if(!Number.isFinite(it.unit_price)||it.unit_price<0||it.unit_price>1e8)issues.push(issue('di-price-'+i,prefix+' '+T('check-price','enter a nonnegative price with up to two decimal places.')))
  })
  if(mode.value==='included'&&elements.some(el=>el.hasAttribute('data-pricing-pretax')))issues.push(issue('di-mode',PT('tax-after','Calculated service rows are before tax. Choose no tax or tax added on top, or remove those rows and enter prices manually.')))
  if(!mode.value)issues.push(issue('di-mode',T('check-mode','Choose how tax is calculated.')))
  else if(mode.value!=='none'&&c?.tax_exempt)issues.push(issue('di-mode',T('check-exempt','The buyer is marked tax-exempt. Check the buyer and tax treatment.')))
  else if(!Number.isFinite(tax_rate)||tax_rate<0||tax_rate>100||mode.value!=='none'&&tax_rate===0)issues.push(issue('di-rate',T('check-rate','Enter a positive tax rate, up to 100%.')))
  if(!items.length||issues.length)return null
  let total;try{total=mode.value==='included'?includedTaxTotals(items,tax_rate):computeTotals(items,tax_rate,{})}catch{issues.push(issue(null,T('check-total','Check the quantities, prices and tax; the total could not be calculated.')));return null}
  if(total.total<=0||total.total>1e9){issues.push(issue(null,T('check-amount','The invoice total must be positive and within the supported maximum.')));return null}
  return {items,tax_rate,total,contact_id:c.id}
 }
 function draw(){
  const datePreview=$('#di-date-preview');if(datePreview)datePreview.textContent=$('#di-due').value?fmtDate($('#di-due').value):''
  const included=mode.value==='included'
  $('#di-tax-field').hidden=!['exclusive','included'].includes(mode.value)
  lines.querySelectorAll('label[for^=di-price-]').forEach(label=>label.textContent=included?T('gross-price','Unit price incl. tax'):T('price','Unit price'))
  lines.querySelectorAll('[data-line-total]').forEach(el=>el.previousElementSibling.textContent=included?T('gross-amount','Amount incl. tax'):T('line-total','Amount'))
  const v=values();save.disabled=linkedConflict||busy||pricingBusy||contactBusy||quickContact?.isOpen()||!v||!verify.checked;quickContact?.sync(busy||pricingBusy||!!submitted);drawPricing();const transfer=$('#di-proposal-copy');if(transfer)transfer.disabled=busy||!!submitted
  $('#di-total').innerHTML=v?`<div><span>${included?H('net-subtotal','Total excluding tax'):H('subtotal','Subtotal')}</span><span>${money(v.total.subtotal)}</span></div><div><span>${included?H('included-tax','Tax included'):H('tax-amount','Tax amount')}</span><span>${money(v.total.tax)}</span></div><div class="g"><span>${H('total-due','Total due')}</span><strong>${money(v.total.total)}</strong></div>`:H('complete','Complete buyer, prices, quantities and tax to review totals.')
  // The disabled issue button now has an actionable explanation. Field errors are
  // shown after leaving the field (or deliberately jumping to it), not on every untouched input.
  root.querySelectorAll('input,select').forEach(el=>{
   if(el.closest('[data-draft-pricing],[data-inline-contact]'))return
   const problem=issues.find(x=>x.id===el.id)
   const old=el.parentElement.querySelector('[data-di-field-error]')
   const show=problem&&checkedFields.has(el)
   if(show){
    const note=old||document.createElement('small');note.dataset.diFieldError='';note.id=el.id+'-error';note.className='di-field-error';note.textContent=problem.message
    if(!old)el.insertAdjacentElement('afterend',note)
    el.setAttribute('aria-invalid','true');const described=(el.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean);if(!described.includes(note.id))described.push(note.id);el.setAttribute('aria-describedby',described.join(' '))
   }else if(old){old.remove();el.removeAttribute('aria-invalid');const described=(el.getAttribute('aria-describedby')||'').split(/\s+/).filter(id=>id&&id!==old.id);if(described.length)el.setAttribute('aria-describedby',described.join(' '));else el.removeAttribute('aria-describedby')}
  })
  const readiness=$('#di-readiness')
  const first=issues[0]
  const message=linkedConflict?T('linked-draft','Issuing is blocked because the order already has a linked document. Your draft is preserved.'):first?first.message:!verify.checked?T('check-confirm','Review the total and confirm the invoice above.'):T('check-ready','The invoice is ready to issue.')
  const action=first?.id?'<button class="btn ghost sm" type="button" data-di-go="'+esc(first.id)+'">'+H('check-go','Go to field')+'</button>':''
  const extra=issues.length>1?'<span class="dim">'+H('check-more','More fields need attention: {count}',{count:issues.length-1})+'</span>':''
  const html='<p>'+esc(message)+'</p>'+action+extra
  if(readiness.innerHTML!==html)readiness.innerHTML=html

 }

 function changed(keepPricingNotice=false){dirty=true;verify.checked=false;if(keepPricingNotice!==true)pricingNotice='';draw()}
 const pricingRoot=$('#di-pricing-reference'),pricingApply=pricingRoot?.querySelector('[data-draft-apply]'),pricingStatus=pricingRoot?.querySelector('[data-draft-transfer-status]')
 let quoteChoice=null,pricingNotice=''
 const quoteAlreadyAdded=key=>readRaw().some(r=>r.tariff_source===key)
 const describeService=(profile,kind,line,index,revision)=>{
  // Profile names/configuration may expose internal cost/rate strategy. The customer-facing
  // description says only the kind of service, group and calculation revision; manager
  // sees the exact named profile/version in the internal calculation panel.
  const tech=({screenprint:PT('kind-screen','Screen printing'),dtf:PT('kind-dtf','DTF'),custom:PT('kind-custom','Decoration')})[profile.config?.kind]||PT('kind-custom','Decoration')
  const params={tech,number:index+1,revision}
  if(kind==='setup')return PT('line-setup','Preparation: {tech}, group {number} (calculation v{revision})',params)
  if(kind==='material')return PT('line-material','Material surcharge: {tech}, group {number} (calculation v{revision})',params)
  if(kind==='application-minimum')return PT('line-app-minimum','Minimum application adjustment: {tech}, group {number} (calculation v{revision})',params)
  if(kind==='minimum')return PT('line-minimum','Minimum-order adjustment: {tech} (calculation v{revision})',params)
  return PT('line-run','Decoration service: {tech}, group {number} (calculation v{revision})',params)
 }
 const transferOf=(choice)=>pricingServiceTransfer(choice?.profile,choice?.result,{currency,digits,taxMode:mode.value,describe:(kind,line,index,rev)=>describeService(choice.profile,kind,line,index,rev)})
 const keyOf=r=>r.ok?[r.profile_id,r.revision,r.config_sha256,r.input_sha256].join(':'):''
 const draftRows=()=>{
  const existing=readRaw()
  // The untouched default placeholder is not an entered item. Every meaningful
  // existing row (including zero-valued/manual ones) remains unchanged.
  return existing.length===1&&existing[0].description===''&&existing[0].unit==='piece'&&existing[0].qty==='1'&&existing[0].unit_price===''&&!existing[0].tariff_source?[]:existing
 }
 const signature=()=>JSON.stringify([readRaw(),mode.value,rate.value,buyer.value,$('#di-basis').value,$('#di-due').value,verify.checked])
 const transferMessage=code=>({
  unpriced:PT('no-result','Calculate a configured profile first.'),
  currency:PT('currency','This calculation or document uses a different currency or accounting precision. Enter prices manually; no conversion is performed.'),
  tax:PT('tax-before','The tariff is before tax. Select “No tax” or “Tax added to unit prices” before adding the service lines.'),
  amount:PT('amount','The calculation cannot be represented exactly as invoice service rows. Review the breakdown and enter prices manually.'),
  identity:PT('identity','The calculation could not be verified against its exact profile and input. Recalculate before adding.'),
  already:PT('already','This exact calculation was already added to this draft. Edit or remove those rows manually.'),
  limit:PT('limit','The service rows would exceed the 50-position limit. Enter prices manually or review the draft.'),
 })[code]||PT('no-result','Calculate a configured profile first.')
 function drawPricing(){
  if(!pricingApply||!pricingStatus)return
  const prepared=transferOf(quoteChoice),code=!prepared.ok?prepared.code:quoteAlreadyAdded(keyOf(prepared))?'already':draftRows().length+prepared.rows.length>50?'limit':''
  pricingApply.disabled=busy||pricingBusy||contactBusy||!!quickContact?.isOpen()||!!submitted||!!code
  pricingStatus.textContent=pricingBusy?PT('checking','Checking the current profile and unchanged draft…'):pricingNotice||(code?transferMessage(code):PT('ready','Add the reviewed prices as separate service, setup and minimum-adjustment lines. Nothing is issued or sent.'))
 }
 paint(initial);draw()
 function updateBuyerOptions(rows,preferred){
  contacts.splice(0,contacts.length,...rows)
  buyer.replaceChildren(new Option(T('pick-buyer','Choose customer'),''))
  for(const c of contacts)buyer.add(new Option([c.name,c.company].filter(Boolean).join(' · '),String(c.id)))
  buyer.value=String(preferred||'')
 }
 if(canAddBuyer)quickContact=mountInlineContact($('#di-new-buyer'),{
  active:alive,canStart:()=>!busy&&!pricingBusy&&!submitted,
  onBusy:v=>{contactBusy=v;buyer.disabled=v||!!job;draw()},onToggle:()=>draw(),
  onCreated:c=>{updateBuyerOptions([...contacts.filter(x=>x.id!==c.id),c],c.id);changed();return buyer},
  onRefresh:rows=>{updateBuyerOptions(rows,buyer.value);changed();return buyer}
 })
 mountDraftPricing(pricingRoot,{current:alive,readOnly:!!job,initialQuantity:job&&job.rows.length===1?String(job.rows[0].quantity):'',onResult:choice=>{
  quoteChoice=choice;pricingNotice='';drawPricing()
 }})
 if(pricingApply)pricingApply.onclick=async()=>{
  if(pricingApply.disabled||busy||pricingBusy||contactBusy||quickContact?.isOpen()||submitted||!alive()||job)return
  const choice=quoteChoice,expected=transferOf(choice),key=keyOf(expected),before=signature()
  if(!expected.ok||quoteAlreadyAdded(key)||draftRows().length+expected.rows.length>50)return
  pricingBusy=true;pricingNotice='';draw()
  try{
   // The calculator preview is read-only. Recalculate against the exact saved
   // revision before copying; a changed/archived profile must not apply silently.
   const fresh=await api.post('/api/pricing/profiles/'+encodeURIComponent(choice.profile.id)+'/quote',choice.result.snapshot.input)
   if(!alive())return
   if(quoteChoice!==choice||signature()!==before||busy||contactBusy||quickContact?.isOpen()||submitted){pricingNotice=PT('changed','The calculation or draft changed. Nothing was added; review it and try again.');return}
   const exact=transferOf({profile:choice.profile,result:fresh})
   if(!exact.ok||keyOf(exact)!==key||exact.total_minor!==expected.total_minor||JSON.stringify(exact.rows)!==JSON.stringify(expected.rows))throw Error('Result mismatch')
   const rows=draftRows()
   if(rows.length+exact.rows.length>50)throw Error('Row limit')
   const newRows=exact.rows.map(row=>({...row,tariff_source:key}))
   paint([...rows,...newRows]);pricingNotice=PT('appended','Added {count} service rows from the reviewed profile “{name}”, revision {revision}. They are editable draft prices; no invoice was issued. Review tax and the final total.',{count:newRows.length,name:choice.profile.name,revision:exact.revision});changed(true)
   lines.lastElementChild?.querySelector('[data-desc]')?.focus()
  }catch(e){if(alive()&&quoteChoice===choice){quoteChoice=null;pricingNotice=PT('failed','The current calculation could not be verified. No draft price was changed. Refresh pricing rules, review the inputs and calculate again, or enter prices manually.')}}
  finally{pricingBusy=false;if(alive())draw()}
 }

 const copyButton=$('#di-proposal-copy'),copyStatus=$('#di-proposal-status')
 if(copyButton)copyButton.onclick=()=>{
  if(busy||pricingBusy||submitted||!alive())return
  const existing=[...lines.querySelectorAll('[data-price]')].map(e=>e.value)
  const confirmation=existing.some(v=>v.trim()!=='')?T('proposal-replace','Replace the unit prices already entered? Only prices are replaced. All other fields are kept and the final invoice confirmation is reset.'):T('proposal-confirm','Copy the proposed unit prices into this browser form? They are not approved prices, and this action does not issue or send an invoice.')
  confirmModal(T('proposal-copy','Copy proposed prices'),confirmation,async()=>{
   if(busy||pricingBusy||submitted||!alive()||!routeIsCurrent(token))return
   const fields=[...lines.querySelectorAll('[data-price]')]
   // Confirmation covered the exact current prices; never overwrite a later edit.
   if(fields.length!==existing.length||fields.some((el,i)=>el.value!==existing[i])){copyStatus.hidden=false;copyStatus.textContent=T('proposal-changed','Prices in the form changed. Review them and confirm the transfer again.');return}
   busy=true;draw();const locked=[...root.querySelectorAll('input,select,textarea,button')].filter(el=>!el.disabled);locked.forEach(el=>el.disabled=true)
   copyStatus.hidden=true
   try{
    const path='/api/custom-access/orders/'+proposalOrder+'/price-proposals/'+proposalUid+'/invoice-preload?'+new URLSearchParams({base:job.base}),r=await api.get(path)
    if(!alive()||!routeIsCurrent(token))return
    const sameSizes=(a,b)=>a&&b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k])
    if(r.order_uid!==proposalOrder||r.proposal_uid!==proposalUid||r.job_id!==job.job_id||r.job_number!==job.job_number||r.base!==job.base||r.currency!==currency||r.precision!==2||r.issued!==false||r.commercial_approval!==false||!Array.isArray(r.rows)||r.rows.length!==fields.length||r.rows.length!==job.rows.length||r.rows.some((p,i)=>p.index!==i||job.rows[i].index!==i||p.sku!==job.rows[i].sku||p.quantity!==job.rows[i].quantity||!sameSizes(p.sizes,job.rows[i].sizes)||!Number.isSafeInteger(p.unit_price_minor)||p.unit_price_minor<0||p.unit_price_minor>10000000000)||fields.some((el,i)=>el.value!==existing[i]))throw Error('Proposal mismatch')
    for(const [i,p] of r.rows.entries()){const n=p.unit_price_minor;fields[i].value=String(Math.floor(n/100))+(shopLocale()==='ru-RU'?',':'.')+String(n%100).padStart(2,'0')}
    changed();copyStatus.hidden=false;copyStatus.textContent=T('proposal-copied','Proposed prices copied. They are not approved; review buyer, descriptions, tax, payment deadline and legal details independently. No invoice was issued.')
   }catch(e){if(alive()){copyStatus.hidden=false;copyStatus.textContent=T('proposal-stale','Could not verify the current reviewed proposal and exact order lines. Entered prices were kept. Return to the order to review the latest proposal.') }}
   finally{busy=false;if(alive()){locked.forEach(el=>el.disabled=false);draw()}}
  },T('proposal-copy','Copy proposed prices'))
 }
 root.addEventListener('focusout',e=>{if(e.target.closest('[data-draft-pricing],[data-inline-contact]'))return;if(e.target.matches('input:not([type=checkbox]),select')&&e.target.id!=='di-order'){checkedFields.add(e.target);draw()}})
 root.addEventListener('click',e=>{const target=e.target.closest('[data-di-go]');if(!target)return;const field=document.getElementById(target.dataset.diGo);if(field&&root.contains(field)){checkedFields.add(field);draw();field.focus()}})
 root.addEventListener('input',e=>{if(e.target.closest('[data-draft-pricing],[data-inline-contact]'))return;if(e.target===verify){draw();return}if(e.target.id!=='di-order')changed()})
 root.addEventListener('change',e=>{if(e.target.closest('[data-draft-pricing],[data-inline-contact]'))return;if(e.target===verify){draw();return}if(e.target.id!=='di-order')changed()})
 $('#di-order').onchange=e=>{const target=Number(e.target.value);e.target.value=String(jobId);go('/invoices/new'+(target?`?job=${target}`:''))}
 $('#di-add')?.addEventListener('click',()=>{const r=readRaw();if(r.length>=50)return;paint([...r,{description:'',unit:'piece',qty:'1',unit_price:''}]);changed();lines.lastElementChild.querySelector('[data-desc]').focus()})
 guardLeave(to=>{
  if(String(to)===activeInvoiceDraft?.hash)return false
  if(busy||pricingBusy||contactBusy){toast(T('wait-save','Wait for the current invoice request.'),true);return false}
  if(!dirty&&!submitted&&!quickContact?.hasWork())return true
  confirmModal(T('leave','Discard the unsaved invoice?'),submitted?T('retry-same','The preceding request may have succeeded. Check the invoice list before issuing different terms.'):T('discard-detail','The draft is only in this browser. Leaving will discard the unsaved changes.'),()=>{dirty=false;submitted=null;activeInvoiceDraft=null;go(to)},T('discard','Leave page'))
  return false
 })
 root.onsubmit=async e=>{
  e.preventDefault();if(e.submitter?.closest('[data-draft-pricing],[data-inline-contact]'))return;const v=values();if(!v||linkedConflict||busy||pricingBusy||contactBusy||quickContact?.isOpen()||!verify.checked)return
  const payload={request_id:requestId,contact_id:v.contact_id,basis:$('#di-basis').value,due_date:$('#di-due').value,tax_mode:mode.value,tax_rate:v.tax_rate,currency,verified:true,...(job?{job_id:job.job_id,base:job.base,prices:v.items.map(i=>i.unit_price),descriptions:v.items.map(i=>i.description)}:{items:v.items.map(({taxable,...i})=>i)})}
  if(submitted&&JSON.stringify(payload)!==JSON.stringify(submitted)){error.hidden=false;error.textContent=T('retry-same','The preceding request may have succeeded. Check the invoice list before issuing different terms.');return}
  submitted=payload;busy=true;draw();error.hidden=true
  const locked=[...root.querySelectorAll('input,select,textarea,button')].filter(e=>!e.disabled);locked.forEach(e=>e.disabled=true)
  try{const r=await api.post('/api/invoices',payload);dirty=false;busy=false;submitted=null;if(alive()){activeInvoiceDraft=null;toast(T('created','Invoice issued. Nothing was sent.'));go('/invoices/'+r.id)}}
  catch(e){
   if(job&&e.status===409&&e.data?.code==='direct_invoice_order_linked'){
    linkedConflict=true;submitted=null;dirty=true
    if(alive()){
     const action=linkedOrderAction(e.data,job.job_id)
     error.hidden=false
     error.innerHTML=`<p>${H('linked-conflict','Another commercial document is already linked to this order. A second invoice was not issued. Your draft prices remain here; review the linked document before deciding what to do next.')}</p><div class="di-actions">${button(action.url,action.label)}${action.url!==`#/work-order/job/${job.job_id}`?button(`#/work-order/job/${job.job_id}`,H('open-linked-order','Open order')):''}</div>`
     error.focus()
    }
   }else{
    if(e.status>=400&&e.status<500&&e.status!==409)submitted=null
    if(alive()){error.hidden=false;error.textContent=T('failed','Could not issue invoice. Check required fields, tax and order status. Retry unchanged after a connection problem.')+(e.data?.code?` (${e.data.code})`:'')}
   }
  }
  finally{busy=false;if(alive()){locked.forEach(e=>e.disabled=false);draw()}}
 }
}
