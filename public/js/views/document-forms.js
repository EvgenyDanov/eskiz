import { api, $, esc, setPage, toast, routeToken, routeIsCurrent } from '../core.js'
const e=esc
const field=(k,label,v,type='text',max=240)=>`<div class="field"><label for="dform-${k}">${label}</label><input id="dform-${k}" type="${type}" class="input" name="${k}" value="${e(v||'')}" maxlength="${max}"></div>`
const label={name:'Наименование поставщика',address:'Юридический адрес',inn:'ИНН',kpp:'КПП (для юр. лица)',bank:'Банк',bik:'БИК',bank_account:'Расчётный счёт',bank_corr:'Корреспондентский счёт',phone:'Телефон',email:'Электронная почта',director:'Руководитель / ИП',accountant:'Бухгалтер'}
const limits={name:240,address:1000,inn:12,kpp:9,bank:240,bik:9,bank_account:20,bank_corr:20,phone:80,email:240,director:240,accountant:240}
const flags={logo:'Логотип (если загружен)',address:'Юридические адреса',bank:'Банковские реквизиты',signatures:'Строки для подписей'}
const formValues=el=>Object.fromEntries(new FormData(el))
const select=(name,label,opts)=>`<div class="field"><label for="dform-${name}">${label}</label><select class="input" id="dform-${name}" name="${name}">${opts}</select></div>`
const opt=(value,label,on=false)=>`<option value="${e(value)}"${on?' selected':''}>${e(label)}</option>`
const frame=(title,body)=>`<section class="card" style="padding:20px;min-width:0"><h2 style="margin-top:0">${title}</h2>${body}</section>`
function templateOptions(v){
 return `<form id="template-form" class="stack">${field('name','Название шаблона',v.name,'text',120)}
 <div class="stack">${Object.entries(flags).map(([k,l])=>`<label><input name="${k}" type="checkbox" ${v[k]?'checked':''}> ${l}</label>`).join('')}<label><input type="checkbox" name="details" ${v.columns.includes('details')?'checked':''}> Столбец «Детали»</label></div>
 <div class="field"><label for="dform-note">Текст под итогом</label><textarea class="input" name="note" id="dform-note" maxlength="2000">${e(v.note)}</textarea><div class="dim">Допустимые переменные: {{invoice.number}}, {{invoice.date}}, {{invoice.due_date}}, {{seller.name}}, {{buyer.name}}, {{invoice.basis}}. Обычный текст, без HTML.</div></div>
 <button class="btn primary" type="submit">Сохранить новую версию</button></form>`
}
function sellerOptions(v){
 return `<form id="seller-form" class="stack">
 ${select('type','Тип поставщика',opt('company','Юридическое лицо',v.type==='company')+opt('entrepreneur','Индивидуальный предприниматель',v.type==='entrepreneur'))}
 <div class="cols" style="gap:12px">${Object.keys(label).map(k=>field(k,label[k],v[k],k==='email'?'email':'text',limits[k])).join('')}</div>
 ${select('tax_label','Как обозначать сохранённый налог',opt('tax','Налог (не уточнять вид)',v.tax_label!=='vat')+opt('vat','НДС (если налог в ваших документах — НДС)',v.tax_label==='vat'))}
 <div class="field"><label for="seller-logo">Логотип PNG/JPEG, до 250 КБ</label><input class="input" type="file" id="seller-logo" accept="image/png,image/jpeg">${v.logo_data?'<label><input type="checkbox" name="clear_logo"> Удалить логотип из новой версии</label>':''}</div>
 <button class="btn primary" type="submit">Сохранить реквизиты новой версией</button>
 <p class="dim">Проверяйте реквизиты перед выставлением. Форма печати не меняет налоги, оплаты и сумму счёта.</p></form>`
}
export async function documentFormsView(){
 const nav=routeToken(),d=await api.get('/api/document-forms')
 if(!routeIsCurrent(nav))return
 setPage('Шаблоны и реквизиты',`<a class="btn" href="#/invoices">К счетам</a>`)
 $('#view').innerHTML=`<p class="dim">Оформление счёта на оплату. Существующие формы сохраняются в первоначальном виде; все изменения — новые версии.</p><div class="cols" style="gap:16px">
 ${frame('Поставщики',`<div class="field"><label for="seller-choice">Выберите реквизиты</label><select class="input" id="seller-choice">${opt('','Новые реквизиты')} ${d.sellers.map(s=>opt(s.id,s.value.name+' · версия '+s.version)).join('')}</select></div><div id="seller-editor"></div>`)}
 ${frame('Печатные шаблоны',`<div class="field"><label for="template-choice">Выберите шаблон или создать копию</label><select class="input" id="template-choice">${opt('','Новый на основе счёта на оплату')} ${d.templates.map(s=>opt(s.id,s.value.name+(s.builtin?' · встроенный':' · версия '+s.version))).join('')}</select></div><div id="template-editor"></div>`)}
 </div>`
 const sellerPaint=()=>{
  const existing=d.sellers.find(x=>x.id===$('#seller-choice').value),v=existing?.value||{type:'company',tax_label:'tax'}
  $('#seller-editor').innerHTML=sellerOptions(v)
  $('#seller-form').onsubmit=async ev=>{
   ev.preventDefault();const button=ev.target.querySelector('button');button.disabled=true
   try{
    const vals=formValues(ev.target),input=Object.fromEntries(Object.keys(label).map(k=>[k,vals[k]||'']))
    input.type=vals.type;input.tax_label=vals.tax_label;input.logo_data=vals.clear_logo?'':v.logo_data||''
    const f=$('#seller-logo').files[0]
    if(f){if(f.size>250000||!['image/png','image/jpeg'].includes(f.type))throw Error('Логотип: PNG или JPEG до 250 КБ.');input.logo_data=await new Promise((ok,no)=>{const reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(f)})}
    await api.post('/api/document-forms/sellers',{...(existing?{id:existing.id}:{}),expected_version:existing?.version||0,value:input})
    toast('Реквизиты сохранены.');if(routeIsCurrent(nav))await documentFormsView()
   }catch(err){toast(err.message||'Не удалось сохранить.',true);button.disabled=false}
  }
 }
 const templatePaint=()=>{
  const existing=d.templates.find(x=>x.id===$('#template-choice').value),v=existing?.value||{...d.templates[0].value,name:'Мой счёт на оплату'}
  $('#template-editor').innerHTML=(existing?`<p><a class="btn" target="_blank" rel="noopener" href="/api/document-forms/templates/${existing.id}/${existing.version}/preview">Предпросмотр на примере</a></p>`:'')+templateOptions(existing?.builtin?{...v,name:'Мой счёт на оплату'}:v)
  $('#template-form').onsubmit=async ev=>{
   ev.preventDefault();const button=ev.target.querySelector('button');button.disabled=true
   try{
    const vals=formValues(ev.target),value={name:vals.name,note:vals.note,columns:['number','description',...(vals.details?['details']:[]),'qty','unit','price','amount'],...Object.fromEntries(Object.keys(flags).map(k=>[k,!!vals[k]]))}
    await api.post('/api/document-forms/templates',{...(existing&&!existing.builtin?{id:existing.id}:{}),expected_version:existing&&!existing.builtin?existing.version:0,value})
    toast('Версия шаблона сохранена.');if(routeIsCurrent(nav))await documentFormsView()
   }catch(err){toast(err.message,true);button.disabled=false}
  }
 }
 $('#seller-choice').onchange=sellerPaint;$('#template-choice').onchange=templatePaint
 sellerPaint();templatePaint()
}
export async function invoiceFormsView(id){
 const nav=routeToken()
 const [d,r]=await Promise.all([api.get('/api/document-forms'),api.get('/api/invoices/'+id+'/print-forms')])
 if(!routeIsCurrent(nav))return
 setPage('Печатные формы счёта',`<a class="btn" href="#/invoices/${id}">К счёту</a><a class="btn" href="#/document-forms">Шаблоны и реквизиты</a>`)
 const b=r.buyer
 const pairs=[['ИНН',b.inn],['КПП',b.kpp],['Адрес',b.address]].filter(x=>x[1]).map(x=>e(x[0])+': '+e(x[1])).join(' · ')
 $('#view').innerHTML=`<div class="stack">
 ${frame('Подготовить счёт на оплату',`<p><b>Покупатель:</b> ${e(b.name)} <span class="dim">${pairs}</span></p>${b.requisites_source!=='counterparty'?'<p class="dim">В карточке нет импортированных юридических реквизитов. Проверьте покупателя до сохранения.</p>':''}
 <p class="dim">Сумма и позиции берутся из счёта. Выбранные реквизиты, шаблон и данные покупателя сохраняются вместе с формой. ${r.currency_source==='configured_at_save'?'Для старого счёта валюта берётся из настроек организации на момент сохранения.':''}</p>
 ${!r.can_create?`<p role="status">${e(r.issue)}</p>`:!d.sellers.length?'<p>Сначала добавьте реквизиты поставщика.</p><a class="btn primary" href="#/document-forms">Добавить реквизиты</a>':`<form class="stack" id="new-print-form">
 ${select('seller','Поставщик',d.sellers.map(s=>opt(s.id,s.value.name+' · v'+s.version)).join(''))}
 ${select('template','Шаблон',d.templates.map(s=>opt(s.id,s.value.name+' · v'+s.version)).join(''))}
 <button class="btn primary" type="submit">Сохранить форму счёта</button></form>`}`)}
 ${frame('Сохранённые формы',r.forms.length?`<div style="overflow:auto"><table class="tbl"><thead><tr><th>Название / версия</th><th>Поставщик</th><th>Дата</th><th></th></tr></thead><tbody>${r.forms.map(f=>`<tr><td>${e(f.template)} · v${f.template_version}</td><td>${e(f.seller)} · v${f.seller_version}</td><td>${e(new Date(f.created_at).toLocaleString('ru-RU'))}</td><td><a class="btn" target="_blank" rel="noopener" href="/api/invoices/${id}/print-forms/${e(f.id)}/print">Открыть / печать / PDF</a></td></tr>`).join('')}</tbody></table></div>`:'<p class="dim">Печатных форм пока нет.</p>')}
 <p class="dim">Обычный PDF из карточки счёта остаётся доступен. Для новой русской формы используйте печать браузера или «Сохранить как PDF».</p></div>`
 const form=$('#new-print-form')
 if(form)form.onsubmit=async ev=>{
  ev.preventDefault();const button=ev.target.querySelector('button');button.disabled=true
  try{
   const v=formValues(form),s=d.sellers.find(x=>x.id===v.seller),t=d.templates.find(x=>x.id===v.template)
   await api.post('/api/invoices/'+id+'/print-forms',{seller_id:s.id,seller_version:s.version,template_id:t.id,template_version:t.version})
   toast('Форма сохранена.');if(routeIsCurrent(nav))await invoiceFormsView(id)
  }catch(err){toast(err.message,true);button.disabled=false}
 }
}
