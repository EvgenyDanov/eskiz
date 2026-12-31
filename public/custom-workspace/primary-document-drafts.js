// Shared local draft-only panel for the restricted workspace and normal order
// documents tab. No client-entered amounts, date, parties, signatures or send.
const words={ru:{
 title:'Подготовка отгрузочных документов',hint:'Черновики данных по сохранённому счёту. Не первичные документы, не подтверждение отгрузки, не ЭДО.',
 incomplete:'Неполные данные. Для оформления потребуются фактические позиции и количество, дата передачи, необходимые реквизиты и подписи. НДС и его применимость здесь юридически не подтверждаются.',
 unavailable:'Нет проверенного источника. Нужен один прямой действующий счёт заказа в рублях, его сохранённая печатная форма и неизменившиеся деловые реквизиты организации или ИП. Уточните данные у ответственного за реквизиты.',
 upd1:'УПД · статус 1 (счёт-фактура и передача)',upd2:'УПД · статус 2 (передача)',torg12:'ТОРГ-12 · товары',act:'Акт работ / услуг',
 formType:'Вид черновика',disabled:'не подходит по единицам счёта',plan:'План по счёту, не отгрузка',source:'Счёт-источник',seller:'Поставщик',buyer:'Покупатель',inn:'ИНН',kpp:'КПП',quantity:'Количество по счёту',amount:'Сумма по счёту',price:'Цена по счёту',sum:'Всего по счёту',tax:'Налог по счёту',
 noTax:'В счёте указан режим без налога. Не подтверждает применимость освобождения от НДС.',reviewTax:'Ставка по счёту; необходима отдельная юридическая проверка.',
 inclusion:'Цена включает налог по счёту.',exclusive:'Налог прибавлен к цене по счёту.',
 confirm:'Проверил источник, реквизиты и вид черновика. Это только плановый рабочий лист; отгрузку не подтверждаю.',
 confirmGoods:'Проверил, что все позиции черновика относятся к товарам.',confirmServices:'Проверил, что все позиции черновика относятся к работам / услугам.',
 prepare:'Сохранить черновик',refresh:'Обновить',print:'Открыть черновик',saved:'Черновик сохранён. Документ не выставлен и не проведён.',
 drafts:'Сохранённые черновики',empty:'Черновиков пока нет.',stale:'Источник изменился. Предпросмотр заблокирован.',failed:'Не удалось получить или сохранить черновик. Обновите данные и проверьте список.',
 etrn:'ЭТрН — следующий этап: фактические сведения о перевозке и обмен через операторов ИС ЭПД. Здесь ЭТрН не оформляется.',
 loading:'Проверяем…',warning:'ЧЕРНОВИК · НЕ ДЛЯ УЧЁТА / ЭДО',paper:'Предпросмотр на русском, только для внутренней сверки.',company:'Организация',entrepreneur:'ИП'
},en:{
 title:'Prepare dispatch documents',hint:'Draft data from a saved invoice. Not accounting documents, evidence of transfer or electronic document exchange.',
 incomplete:'Incomplete data. Actual transferred items and quantities, transfer date, required details and signatures are needed for legal issuance. VAT applicability is not verified here.',
 unavailable:'No verified source. One active direct RUB invoice linked to this order, its saved invoice print form and unchanged business details for a company or sole proprietor are required. Ask the person responsible for business details.',
 upd1:'UPD · status 1 (tax invoice and transfer)',upd2:'UPD · status 2 (transfer only)',torg12:'TORG-12 · goods',act:'Work / service acceptance report',
 formType:'Draft type',disabled:'not applicable to invoice units',plan:'Invoice plan, not actual transfer',source:'Source invoice',seller:'Seller',buyer:'Buyer',inn:'Taxpayer ID (INN)',kpp:'Tax registration code (KPP)',quantity:'Invoice quantity',amount:'Invoice amount',price:'Invoice price',sum:'Invoice total',tax:'Invoice tax',
 noTax:'The saved invoice records no tax. This is not proof of VAT exemption.',reviewTax:'Rate from the invoice; separate legal verification is required.',
 inclusion:'Invoice price includes recorded tax.',exclusive:'Recorded tax is added to the invoice price.',
 confirm:'I have checked the source, business details and draft type. This is a planning worksheet only; I am not confirming transfer.',
 confirmGoods:'I checked that all planned lines concern goods.',confirmServices:'I checked that all planned lines concern work or services.',
 prepare:'Save draft',refresh:'Refresh',print:'Open draft preview',saved:'Draft saved. No document issued or posted.',
 drafts:'Saved drafts',empty:'No drafts yet.',stale:'Source changed. Preview is blocked.',failed:'Could not load or save the draft. Refresh and check the list.',
 etrn:'Electronic waybill (ETRN) is a future stage: actual transport details and exchange with an authorized EPD operator. No ETRN is issued here.',
 loading:'Checking…',warning:'DRAFT · NOT FOR ACCOUNTING / EDI',paper:'Preview is in Russian for internal checking only.',company:'Company',entrepreneur:'Sole proprietor'
}}
const kinds=['upd1','upd2','torg12','act'],unit={ru:{piece:'шт.',service:'усл.',hour:'ч',meter:'м',square_meter:'м²',kg:'кг',set:'компл.'},en:{piece:'pcs',service:'service',hour:'h',meter:'m',square_meter:'m²',kg:'kg',set:'set'}}
const E=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[x])
const requestId=()=>{const b=crypto.getRandomValues(new Uint8Array(16));b[6]=b[6]&15|64;b[8]=b[8]&63|128;const h=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-')}
const validId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x)
const noIssue=v=>v?.issued===false&&v?.posted===false&&v?.signed===false&&v?.electronic_document===false&&v?.actual_transfer===false
export async function mountPrimaryDocumentDrafts(root,{request,endpoint,current,language='ru',desk=false,expectedUid=null,onDenied=null}){
 if(!root||!current())return
 const lang=language==='en'?'en':'ru',T=k=>words[lang][k],H=k=>E(T(k)),alive=()=>current()&&root.isConnected
 const buttons=desk?'desk-button':'btn ghost',primary=desk?'desk-primary':'btn primary',locale=lang==='ru'?'ru-RU':'en-GB'
 const nf=new Intl.NumberFormat(locale,{style:'currency',currency:'RUB'}),count=new Intl.NumberFormat(locale,{maximumFractionDigits:3})
 const money=v=>Number.isSafeInteger(v)&&v>=0?E(nf.format(v/100)):'—'
 const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}/.test(v)?E(lang==='ru'?v.slice(0,10).split('-').reverse().join('.'):v.slice(0,10)):'—'
 const fmtStamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(v)?date(v)+' '+E(v.slice(11,16))+' UTC':'—'
 const head=()=>`<div class="${desk?'desk-heading':'ow-card-head'}"><h2>${H('title')}</h2><button class="${buttons}" data-primary-refresh type="button">${H('refresh')}</button></div><p class="${desk?'desk-note':'ow-muted'}">${H('hint')}</p>`
 let seq=0,data=null,busy=false
 const party=(k,p)=>`<div><b>${H(k)}</b> · ${H(p.type)}<br>${E(p.name)}<br><small>${H('inn')} ${E(p.inn)}${p.kpp?' / '+H('kpp')+' '+E(p.kpp):''}<br>${E(p.address)}</small></div>`
 const records=rows=>`<h3>${H('drafts')}</h3>${rows.length?rows.map(r=>`<article class="${desk?'desk-order-position':'ow-list-row'}"><div><b>${H(r.kind)}</b><p>${fmtStamp(r.created_at)}</p><small>${H(r.source_current?'warning':'stale')}</small></div>${r.source_current?`<a class="${buttons}" href="${E(endpoint+'/'+r.draft_uid+'/preview')}" target="_blank" rel="noopener noreferrer" data-primary-open="${E(r.draft_uid)}">${H('print')} ↗</a>`:''}</article>`).join(''):`<p>${H('empty')}</p>`}`
 const wired=()=>{const b=root.querySelector('[data-primary-refresh]');if(b)b.onclick=()=>{if(!busy)load()}}
 function fail(err){if(!alive())return;if([401,403,404].includes(err?.status)){root.hidden=true;if(typeof onDenied==='function')onDenied(err);return}root.hidden=false;root.innerHTML=head()+`<p role="alert">${H('failed')}</p>`;wired()}
 async function load(notice=''){
  const n=++seq;if(!alive())return
  root.hidden=false;root.innerHTML=head()+`<p role="status">${H('loading')}</p>`;wired()
  try{
   const r=await request(endpoint);if(!alive()||n!==seq)return
   if(!noIssue(r)||!validId(r.order_uid)||expectedUid&&r.order_uid!==expectedUid||!Array.isArray(r.rows)||r.rows.some(x=>!noIssue(x)||!validId(x.draft_uid)||!kinds.includes(x.kind)||typeof x.source_current!=='boolean')||
      r.source!==null&&(!r.source?.seller||!r.source?.buyer||r.source.currency!=='RUB'||!Array.isArray(r.source.rows)||!Array.isArray(r.source.possible)||r.source.possible.some(k=>!kinds.includes(k))||!(/^[a-f0-9]{64}$/.test(r.preview))))throw Error('Draft source mismatch')
   data=r;paint(notice)
  }catch(e){if(n===seq)fail(e)}
 }
 function paint(notice=''){
  const p=data.source,src=p?`<p role="status"><strong>${H('warning')}</strong></p><p>${H('source')}: <b>${E(p.source_invoice_number)}</b> · ${date(p.source_invoice_date)}</p>
    <div class="${desk?'desk-create-fields':'ow-grid'}">${party('seller',p.seller)}${party('buyer',p.buyer)}</div><h3>${H('plan')}</h3>
    ${p.rows.map(r=>`<article class="${desk?'desk-order-position':'ow-list-row'}"><div><b>${E(r.description)}</b><p>${H('quantity')}: ${E(count.format(r.planned_qty))} ${E(unit[lang][r.unit]||'—')}</p></div><div><small>${H('price')}: ${money(r.price_minor)}</small><p><strong>${H('amount')}: ${money(r.amount_minor)}</strong></p></div></article>`).join('')}
    <p><b>${H('sum')}: ${money(p.total_minor)}</b><br>${H('tax')}: ${money(p.tax_minor)} ${p.tax_mode==='none'?'':E(p.tax_rate)+'%'}</p><p class="${desk?'desk-note':'ow-muted'}">${H(p.tax_mode==='none'?'noTax':'reviewTax')} ${p.tax_mode==='included'?H('inclusion'):p.tax_mode==='exclusive'?H('exclusive'):''}</p>
    <form class="${desk?'desk-form':'ow-list'}" data-primary-form>
      <label>${H('formType')} <select name="kind" class="${desk?'':'input'}" required>${kinds.map(k=>`<option value="${k}"${p.possible.includes(k)?'':' disabled'}>${H(k)}${p.possible.includes(k)?'':' · '+H('disabled')}</option>`).join('')}</select></label>
      <p>${H('incomplete')}</p><label><input type="checkbox" name="confirmed" required> ${H('confirm')}</label><label data-primary-classification hidden><input type="checkbox" name="classification"> <span></span></label>
      <p role="alert" data-primary-error hidden></p><div class="${desk?'desk-form-actions':'ow-action-grid'}"><button class="${primary}" type="submit">${H('prepare')}</button></div>
    </form>`:`<p>${H('unavailable')}</p>`
  root.innerHTML=head()+(notice?`<p role="status">${E(notice)}</p>`:'')+src+`<p class="${desk?'desk-note':'ow-muted'}">${H('etrn')}</p>`+records(data.rows)+`<small>${H('paper')}</small>`
  wired();const form=root.querySelector('[data-primary-form]');if(!form)return
  const classification=form.querySelector('[data-primary-classification]'),c=form.elements.classification,error=form.querySelector('[data-primary-error]')
  const update=()=>{const k=form.elements.kind.value,required=k==='torg12'||k==='act';classification.hidden=!required;c.required=required;c.checked=false;classification.querySelector('span').textContent=required?T(k==='torg12'?'confirmGoods':'confirmServices'):''}
  form.elements.kind.onchange=update;update()
  let pending=null
  form.onsubmit=async ev=>{
   ev.preventDefault();if(!alive()||busy||!form.reportValidity())return
   const kind=form.elements.kind.value,classification=kind==='torg12'?'goods':kind==='act'?'services':'not_applicable'
   if(!p.possible.includes(kind)||!form.elements.confirmed.checked||classification!=='not_applicable'&&!c.checked)return
   const body=pending?.kind===kind?pending:{request_id:requestId(),preview:data.preview,kind,confirmed:true,classification}
   pending=body;busy=true;root.querySelectorAll('button,input,select').forEach(el=>el.disabled=true)
   try{const r=await request(endpoint,{method:'POST',body});if(!alive())return;if(!noIssue(r)||!noIssue(r.draft)||r.order_uid!==data.order_uid||r.draft.kind!==kind||!validId(r.draft.draft_uid))throw Error('Unconfirmed draft');await load(T('saved'))}
   catch(e){if(!alive())return;if([401,403,404].includes(e.status)){fail(e);return}error.textContent=T('failed');error.hidden=false;root.querySelectorAll('button,input,select').forEach(el=>el.disabled=false);if(e.status===409){pending=null;form.querySelector('[type=submit]').disabled=true}}
   finally{busy=false}
  }
 }
 await load()
}
