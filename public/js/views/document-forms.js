import { api, $, esc, setPage, toast, routeToken, routeIsCurrent, confirmModal, guardLeave, go } from '../core.js'
import {t,th} from '../i18n.js'
let activeDocFormsDraft=null
if(typeof window!=='undefined')window.addEventListener('beforeunload',event=>{if(activeDocFormsDraft?.root.isConnected&&activeDocFormsDraft.pending()){event.preventDefault();event.returnValue=''}})
const e=esc,D=(key,fallback,params)=>t('invoices.documentForms.'+key,fallback,params),H=(key,fallback,params)=>th('invoices.documentForms.'+key,fallback,params)
const id=(prefix,k)=>'dform-'+prefix+'-'+k
const field=(k,label,v,type='text',max=240,prefix='seller',attrs='')=>`<div class="field"><label for="${id(prefix,k)}">${label}</label>${type==='textarea'?`<textarea id="${id(prefix,k)}" class="input" name="${k}" maxlength="${max}" rows="3">${e(v||'')}</textarea>`:`<input id="${id(prefix,k)}" type="${type}" class="input" name="${k}" value="${e(v||'')}" maxlength="${max}" ${attrs}>`}</div>`
const label={name:'Supplier name',address:'Registered address',inn:'INN (tax ID)',kpp:'KPP (companies)',bank:'Bank',bik:'BIK (bank code)',bank_account:'Settlement account',bank_corr:'Correspondent account',phone:'Phone',email:'Email',director:'Director / sole proprietor',accountant:'Accountant'}
const limits={name:240,address:1000,inn:12,kpp:9,bank:240,bik:9,bank_account:20,bank_corr:20,phone:80,email:240,director:240,accountant:240}
const flags={logo:'Logo (if uploaded)',address:'Registered addresses',bank:'Bank details',signatures:'Signature lines'}
const layoutName=v=>v==='modern'?D('modern','Modern'):D('classic','Classic')
const formValues=el=>Object.fromEntries(new FormData(el))
const select=(name,label,opts,prefix='print')=>`<div class="field"><label for="${id(prefix,name)}">${label}</label><select class="input" id="${id(prefix,name)}" name="${name}">${opts}</select></div>`
const opt=(value,label,on=false)=>`<option value="${e(value)}"${on?' selected':''}>${e(label)}</option>`
const frame=(title,body)=>`<section class="card docf-panel"><h2>${title}</h2>${body}</section>`
const group=(key,title,body)=>`<fieldset class="docf-group" aria-labelledby="docf-group-${key}"><legend id="docf-group-${key}">${title}</legend>${body}</fieldset>`
function templateOptions(v){
 return `<form id="template-form" class="stack docf-form">
 ${group('appearance',H('appearance','Appearance'),`<div class="docf-grid">${field('name',H('templateName','Template name'),v.name,'text',120,'template')}${select('layout',H('layout','Layout'),opt('modern',layoutName('modern'),v.layout==='modern')+opt('classic',layoutName('classic'),v.layout!=='modern'),'template')}</div><p class="dim">${H('appearanceHelp','Modern highlights the total and uses a clear A4 layout; Classic retains the earlier invoice style.')}</p>`)}
 ${group('content',H('content','Document contents'),`<div class="docf-checks">${Object.entries(flags).map(([k,l])=>`<label class="docf-check"><input name="${k}" type="checkbox" ${v[k]?'checked':''}> ${H('flag.'+k,l)}</label>`).join('')}<label class="docf-check"><input type="checkbox" name="details" ${v.columns.includes('details')?'checked':''}> ${H('detailsColumn','Details column')}</label></div>`)}
 ${group('payment',H('payment','Payment QR'),`<label class="docf-check"><input type="checkbox" name="payment_qr" ${v.payment_qr===true?'checked':''} ${v.layout!=='modern'?'disabled':''}> ${H('paymentQr','Bank-details payment QR')}</label><p class="dim">${H('paymentHelp','Only available for a new invoice with recorded RUB currency and verified fields. This is not SBP: the bank determines support for ST00012. A modern template with QR must show bank details.')}</p>`)}
 ${group('note',H('noteTitle','Additional text'),`<div class="field"><label for="dform-template-note">${H('note','Text below the total')}</label><textarea class="input" name="note" id="dform-template-note" maxlength="2000">${e(v.note)}</textarea><div class="dim">${H('noteHelp','Available variables (plain text, no HTML):')} {{invoice.number}}, {{invoice.date}}, {{invoice.due_date}}, {{seller.name}}, {{buyer.name}}, {{invoice.basis}}.</div></div>`)}
 <div class="docf-save"><p class="dim">${H('versionHelp','Saving creates a new version. Existing saved documents remain unchanged.')}</p><button class="btn primary" type="submit">${H('saveTemplate','Save new template version')}</button></div></form>`
}
function sellerOptions(v){
 const sellerField=k=>field(k,H('seller.'+k,label[k]),v[k],k==='address'?'textarea':k==='email'?'email':k==='phone'?'tel':'text',limits[k],'seller',['inn','kpp','bik','bank_account','bank_corr'].includes(k)?'inputmode="numeric" autocomplete="off"':'')
 return `<form id="seller-form" class="stack docf-form">
 ${group('organization',H('organization','Organization and tax identifiers'),`<div class="docf-grid">${select('type',H('supplierType','Supplier type'),opt('company',D('company','Legal entity'),v.type==='company')+opt('entrepreneur',D('entrepreneur','Individual entrepreneur'),v.type==='entrepreneur'),'seller')}${sellerField('name')}${sellerField('inn')}${sellerField('kpp')}<div class="docf-span">${sellerField('address')}</div></div>`)}
 ${group('bank',H('bankGroup','Bank details'),`<div class="docf-grid">${sellerField('bank')}${sellerField('bik')}${sellerField('bank_account')}${sellerField('bank_corr')}</div>`)}
 ${group('contacts',H('contactsGroup','Contacts and signatories'),`<div class="docf-grid">${sellerField('phone')}${sellerField('email')}${sellerField('director')}${sellerField('accountant')}</div>`)}
 ${group('printing',H('printing','Presentation on the document'),`${select('tax_label',H('taxLabel','How to label recorded tax'),opt('tax',D('tax','Tax (unspecified type)'),v.tax_label!=='vat')+opt('vat',D('vat','VAT (when the recorded tax is VAT)'),v.tax_label==='vat'),'seller')}
 <div class="field"><span class="docf-field-label">${H('logo','Logo PNG/JPEG, up to 250 KB')}</span><input type="file" id="seller-logo" aria-label="${H('logo','Logo PNG/JPEG, up to 250 KB')}" accept="image/png,image/jpeg" hidden><div class="docf-actions"><button type="button" class="btn ghost" id="seller-logo-pick">${H('pickFile','Choose file')}</button><span class="dim" id="seller-logo-name">${v.logo_data?H('logoSaved','Logo saved'):H('noFile','No file selected')}</span></div>${v.logo_data?`<label class="docf-check"><input type="checkbox" name="clear_logo"> ${H('removeLogo','Remove logo in the new version')}</label>`:''}</div>`)}
 <div class="docf-save"><p class="dim">${H('sellerHelp','Check the details before issue. The print form does not change taxes, payments or invoice total.')}</p><button class="btn primary" type="submit">${H('saveSeller','Save new supplier details version')}</button></div></form>`
}
export async function documentFormsView(selection={}){
 const nav=routeToken(),d=await api.get('/api/document-forms')
 if(!routeIsCurrent(nav))return
 setPage(D('title','Templates and company details'),`<a class="btn" href="#/invoices">${H('backInvoices','Back to invoices')}</a>`)
 $('#view').innerHTML=`<section class="docf-workspace"><p class="dim">${H('intro','Set up the payment invoice. Existing forms retain their original content; edits create a new version.')}</p>
 <nav class="docf-tabs" role="tablist" aria-label="${H('sections','Document settings sections')}">
 ${[['seller',H('suppliers','Supplier details')],['template',H('templates','Print templates')]].map(([k,l],i)=>`<button role="tab" type="button" data-docf-tab="${k}" id="docf-tab-${k}" aria-controls="docf-panel-${k}" aria-selected="${i===0}" tabindex="${i===0?0:-1}">${l}</button>`).join('')}</nav>
 <section role="tabpanel" id="docf-panel-seller" aria-labelledby="docf-tab-seller" class="card docf-panel"><div class="docf-selector"><div class="field"><label for="seller-choice">${H('chooseSupplier','Choose supplier details')}</label><select class="input" id="seller-choice"></select></div><p class="dim">${H('supplierSelectionHelp','Choose a saved profile or enter new details. Saving never rewrites an existing invoice.')}</p></div><div id="seller-editor"></div></section>
 <section role="tabpanel" id="docf-panel-template" aria-labelledby="docf-tab-template" class="card docf-panel" hidden><div class="docf-selector"><div class="field"><label for="template-choice">${H('chooseTemplate','Choose template or create a copy')}</label><select class="input" id="template-choice"></select></div><p class="dim">${H('templateSelectionHelp','Built-in templates can be copied. Saved customer documents do not change.')}</p></div><div id="template-editor"></div></section>
 ${frame(H('otherDocuments','Other built-in documents'),`<p class="dim">${H('otherDocumentsHelp','These forms remain available in their own sections. The custom version editor currently supports payment invoices.')}</p><div class="docf-actions"><a class="btn ghost" href="#/estimates">${H('quotesLink','Quotes — from a commercial quote')}</a><a class="btn ghost" href="#/board">${H('ordersLink','Orders — production documents')}</a></div>`)}</section>`
 const root=$('#view').querySelector('.docf-workspace'),sellerChoice=$('#seller-choice'),templateChoice=$('#template-choice')
 let supplierDirty=false,templateDirty=false,supplierSaving=false,templateSaving=false,active='seller',selectedSeller='',selectedTemplate=''
 activeDocFormsDraft={root,pending:()=>supplierDirty||templateDirty||supplierSaving||templateSaving}
 function chooseTab(key,focus=false){
  if(!['seller','template'].includes(key)||!root.isConnected)return
  active=key
  for(const tab of root.querySelectorAll('[data-docf-tab]')){const on=tab.dataset.docfTab===key;tab.setAttribute('aria-selected',String(on));tab.tabIndex=on?0:-1;root.querySelector('#docf-panel-'+tab.dataset.docfTab).hidden=!on;if(on&&focus)tab.focus()}
 }
 for(const tab of root.querySelectorAll('[data-docf-tab]')){
  tab.onclick=()=>chooseTab(tab.dataset.docfTab)
  tab.onkeydown=ev=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(ev.key))return;ev.preventDefault();chooseTab(ev.key==='Home'?'seller':ev.key==='End'?'template':active==='seller'?'template':'seller',true)}
 }
 const versionText=v=>D('version','version {n}',{n:v})
 const sellerSelect=(selected='')=>{sellerChoice.innerHTML=opt('',D('newSupplier','New supplier details'))+d.sellers.map(s=>opt(s.id,s.value.name+' · '+versionText(s.version))).join('');sellerChoice.value=selected}
 const templateSelect=(selected='')=>{templateChoice.innerHTML=opt('',D('newTemplate','New from payment invoice'))+d.templates.map(s=>opt(s.id,s.value.name+' · '+layoutName(s.value.layout)+' · '+(s.builtin?D('builtin','built-in'):versionText(s.version)))).join('');templateChoice.value=selected}
 const updateList=(list,saved)=>{const i=list.findIndex(x=>x.id===saved.id);if(i<0)list.push(saved);else list[i]=saved}
 const sellerPaint=()=>{
  selectedSeller=sellerChoice.value;supplierDirty=false
  const existing=d.sellers.find(x=>x.id===selectedSeller),v=existing?.value||{type:'company',tax_label:'tax'}
  $('#seller-editor').innerHTML=sellerOptions(v)
  const form=$('#seller-form')
  form.addEventListener('input',()=>{supplierDirty=true});form.addEventListener('change',()=>{supplierDirty=true})
  $('#seller-logo-pick').onclick=()=>$('#seller-logo').click()
  $('#seller-logo').onchange=()=>{$('#seller-logo-name').textContent=$('#seller-logo').files[0]?.name||D('noFile','No file selected');supplierDirty=true}
  form.onsubmit=async ev=>{
   ev.preventDefault();if(supplierSaving)return;const button=ev.target.querySelector('button[type=submit]');button.disabled=true;supplierSaving=true;sellerChoice.disabled=true;form.inert=true
   try{
    const vals=formValues(ev.target),input=Object.fromEntries(Object.keys(label).map(k=>[k,vals[k]||'']))
    input.type=vals.type;input.tax_label=vals.tax_label;input.logo_data=vals.clear_logo?'':v.logo_data||''
    const f=$('#seller-logo').files[0]
    if(f){if(f.size>250000||!['image/png','image/jpeg'].includes(f.type))throw Error(D('badLogo','Logo must be PNG or JPEG up to 250 KB.'));input.logo_data=await new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(f)})}
    const saved=await api.post('/api/document-forms/sellers',{...(existing?{id:existing.id}:{}),expected_version:existing?.version||0,value:input})
    if(root.isConnected){updateList(d.sellers,saved);sellerSelect(saved.id);sellerPaint();toast(D('supplierSaved','Supplier details saved.'))}
   }catch(err){if(root.isConnected)toast(err.message||D('saveFailed','Could not save.'),true)}
   finally{supplierSaving=false;form.inert=false;if(root.isConnected){button.disabled=false;sellerChoice.disabled=false}}
  }
 }
 const templatePaint=()=>{
  selectedTemplate=templateChoice.value;templateDirty=false
  const existing=d.templates.find(x=>x.id===selectedTemplate),v=existing?.value||{...d.templates[0].value,name:D('myInvoice','My payment invoice')},sample=existing||d.templates[0]
  $('#template-editor').innerHTML=`<div class="docf-actions docf-previews"><a class="btn ghost" target="_blank" rel="noopener" href="/api/document-forms/templates/${sample.id}/${sample.version}/preview">${H('preview','Preview saved template')}</a>${sample.builtin?`<a class="btn ghost" target="_blank" rel="noopener" href="/api/document-forms/templates/ru-invoice/1/preview">${H('classicSample','Classic sample')}</a>`:''}</div>`+templateOptions(existing?.builtin?{...v,name:D('myInvoice','My payment invoice')}:v)
  const tf=$('#template-form'),qr=tf.querySelector('[name=payment_qr]'),layout=tf.querySelector('[name=layout]'),bank=tf.querySelector('[name=bank]')
  const syncQr=()=>{qr.disabled=layout.value!=='modern'||!bank.checked;if(qr.disabled)qr.checked=false};layout.onchange=syncQr;bank.onchange=syncQr;syncQr()
  tf.addEventListener('input',()=>{templateDirty=true});tf.addEventListener('change',()=>{templateDirty=true})
  tf.onsubmit=async ev=>{
   ev.preventDefault();if(templateSaving)return;const button=ev.target.querySelector('button[type=submit]');button.disabled=true;templateSaving=true;templateChoice.disabled=true;tf.inert=true
   try{
    const vals=formValues(ev.target),value={name:vals.name,note:vals.note,layout:vals.layout,payment_qr:!!vals.payment_qr,columns:['number','description',...(vals.details?['details']:[]),'qty','unit','price','amount'],...Object.fromEntries(Object.keys(flags).map(k=>[k,!!vals[k]]))}
    const saved=await api.post('/api/document-forms/templates',{...(existing&&!existing.builtin?{id:existing.id}:{}),expected_version:existing&&!existing.builtin?existing.version:0,value})
    if(root.isConnected){updateList(d.templates,saved);templateSelect(saved.id);templatePaint();toast(D('templateSaved','Template version saved.'))}
   }catch(err){if(root.isConnected)toast(err.message,true)}
   finally{templateSaving=false;tf.inert=false;if(root.isConnected){button.disabled=false;templateChoice.disabled=false}}
  }
 }
 const switchRecord=(select,prior,dirty,paint)=>{
  const next=select.value
  if(!dirty){paint();return}
  select.value=prior
  confirmModal(D('discardTitle','Discard unsaved changes?'),D('discardRecord','Changing the selected record will discard this form draft.'),()=>{if(root.isConnected){select.value=next;paint()}},D('discard','Discard'))
 }
 sellerChoice.onchange=()=>switchRecord(sellerChoice,selectedSeller,supplierDirty,sellerPaint)
 templateChoice.onchange=()=>switchRecord(templateChoice,selectedTemplate,templateDirty,templatePaint)
 sellerSelect(selection.seller);templateSelect(selection.template);sellerPaint();templatePaint();chooseTab(selection.tab==='template'?'template':'seller')
 guardLeave(to=>{
  if(!root.isConnected||!supplierDirty&&!templateDirty&&!supplierSaving&&!templateSaving)return true
  if(supplierSaving||templateSaving){toast(D('saving','Wait for the current save to finish.'),true);return false}
  confirmModal(D('discardTitle','Discard unsaved changes?'),D('discardPage','Leaving this page will discard your unsaved changes.'),()=>{supplierDirty=false;templateDirty=false;go(to)},D('discard','Discard'))
  return false
 })
}
export async function invoiceFormsView(id){
 const nav=routeToken()
 const [d,r]=await Promise.all([api.get('/api/document-forms'),api.get('/api/invoices/'+id+'/print-forms')])
 if(!routeIsCurrent(nav))return
 setPage('Печатные формы счёта',`<a class="btn" href="#/invoices/${id}">К счёту</a><a class="btn" href="#/document-forms">Шаблоны и реквизиты</a>`)
 const b=r.buyer
 const issuers=r.issuer?[{id:r.issuer.id,version:r.issuer.version,value:{name:r.issuer.name}}]:d.sellers
 const pairs=[['ИНН',b.inn],['КПП',b.kpp],['Адрес',b.address]].filter(x=>x[1]).map(x=>e(x[0])+': '+e(x[1])).join(' · ')
 $('#view').innerHTML=`<div class="stack">
 ${frame('Подготовить счёт на оплату',`<p><b>Покупатель:</b> ${e(b.name)} <span class="dim">${pairs}</span></p>${b.requisites_source!=='counterparty'?'<p class="dim">В карточке нет импортированных юридических реквизитов. Проверьте покупателя до сохранения.</p>':''}
 <p class="dim">Сумма и позиции берутся из счёта. Первая сохранённая форма закрепляет реквизиты поставщика, покупателя и позиции за этим счётом. В следующих формах можно менять только шаблон. ${r.currency_source==='configured_at_save'?'Для старого счёта валюта берётся из настроек организации на момент сохранения.':''}</p>
 ${!r.can_create?`<p role="status">${e(r.issue)}</p>`:!issuers.length?'<p>Сначала добавьте реквизиты поставщика.</p><a class="btn primary" href="#/document-forms">Добавить реквизиты</a>':`<form class="stack" id="new-print-form" style="margin-top:16px"><div class="grid2">
 ${select('seller','Поставщик',issuers.map(s=>opt(s.id,s.value.name+' · v'+s.version)).join(''))}
 ${select('template','Шаблон',d.templates.map(s=>opt(s.id,s.value.name+' · '+layoutName(s.value.layout)+' · v'+s.version)).join(''))}</div>
 <div id="payment-qr-check" role="status" class="dim" style="min-height:20px">Проверяем возможность QR оплаты…</div><div><button class="btn primary" type="submit">Сохранить форму счёта</button></div></form>`}`)}
 ${frame('Сохранённые формы',r.forms.length?`<div style="overflow:auto"><table class="tbl"><thead><tr><th>Название / версия</th><th>Поставщик</th><th>Дата</th><th></th></tr></thead><tbody>${r.forms.map(f=>`<tr><td>${e(f.template)} · ${layoutName(f.layout)} · v${f.template_version}${f.payment_qr?`<div class="dim">${f.payment_qr.status==='ready'?'QR для оплаты по реквизитам':e(f.payment_qr.reason||'Без QR')}</div>`:''}</td><td>${e(f.seller)} · v${f.seller_version}</td><td>${e(new Date(f.created_at).toLocaleString('ru-RU'))}</td><td><a class="btn" target="_blank" rel="noopener" href="/api/invoices/${id}/print-forms/${e(f.id)}/print">Открыть / печать / PDF</a></td></tr>`).join('')}</tbody></table></div>`:'<p class="dim">Печатных форм пока нет.</p>')}
 <p class="dim">Обычный PDF из карточки счёта остаётся доступен. Для новой русской формы используйте печать браузера или «Сохранить как PDF».</p></div>`
 const form=$('#new-print-form')
 if(form){
  const status=$('#payment-qr-check');let qrCheckSeq=0
  const checkQr=async()=>{const mine=++qrCheckSeq;status.textContent='Проверяем возможность QR оплаты…';const v=formValues(form),s=issuers.find(x=>x.id===v.seller),t=d.templates.find(x=>x.id===v.template);try{const q=new URLSearchParams({seller_id:s.id,seller_version:String(s.version),template_id:t.id,template_version:String(t.version)}),r=await api.get('/api/invoices/'+id+'/print-forms/qr-check?'+q);if(!routeIsCurrent(nav)||mine!==qrCheckSeq)return;status.textContent=r.status==='ready'?'QR для оплаты будет добавлен. Проверьте назначение: '+r.purpose+' Поддержка ST00012 зависит от банка.':(r.reason||'QR оплаты недоступен.');status.classList.toggle('dim',r.status!=='ready')}catch(err){if(routeIsCurrent(nav)&&mine===qrCheckSeq)status.textContent='Не удалось проверить QR. При сохранении форма будет проверена повторно.'}}
  form.querySelector('[name=seller]').onchange=checkQr;form.querySelector('[name=template]').onchange=checkQr;checkQr()
  form.onsubmit=async ev=>{
  ev.preventDefault();const button=ev.target.querySelector('button[type=submit]');button.disabled=true
  try{
   const v=formValues(form),s=issuers.find(x=>x.id===v.seller),t=d.templates.find(x=>x.id===v.template)
   const saved=await api.post('/api/invoices/'+id+'/print-forms',{seller_id:s.id,seller_version:s.version,template_id:t.id,template_version:t.version})
   toast(saved.payment_qr?.status==='ready'?'Форма и QR оплаты сохранены.':saved.payment_qr?.status==='unavailable'?'Форма сохранена без QR оплаты.':'Форма сохранена.');if(routeIsCurrent(nav))await invoiceFormsView(id)
  }catch(err){toast(err.message,true);button.disabled=false}
 }
 }
}
