// Tenant-local printed payment invoices. No template execution, external assets or accounting writes.
import { randomUUID, createHash } from 'node:crypto'
import { getDb, getSettings, getUpcharges, tx, lineQty, lineAmount, currencyDigits } from './db.mjs'
import { includedTaxTotals } from '../public/js/shared/included-tax.js'
import { round2 } from '../public/js/shared/pricing.js'
import { renderModernInvoice } from './invoice-print-modern.mjs'
import { checkPaymentQr,currentPaymentSnapshot } from './invoice-payment-qr.mjs'
import { getCounterpartyDetails } from './contact-counterparty-import.mjs'

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status,code:'document_form'})}
const idPattern=/^[a-f0-9-]{36}$/
const positiveId=x=>/^[1-9]\d{0,14}$/.test(String(x))?+x:fail('Некорректный номер счёта.')
const key=(x,allowBuiltin=false)=>typeof x==='string'&&(idPattern.test(x)||(allowBuiltin&&x==='ru-invoice'))?x:fail('Некорректный идентификатор.')
const revision=x=>Number.isSafeInteger(x)&&x>=0&&x<2147483647?x:fail('Некорректная версия.')
const strict=(obj,fields)=>{if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!fields.includes(k)))fail('Неизвестные параметры печатной формы.')}
const string=(v,max=240)=>{if(v===undefined)return '';if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v))fail('Некорректное текстовое поле.');return v.trim()}
const date=()=>new Date().toISOString()
const actor=req=>Number.isSafeInteger(req.member?.id)?req.member.id:null
const sellerFields={name:240,address:1000,inn:12,kpp:9,bank:240,bik:9,bank_account:20,bank_corr:20,phone:80,email:240,director:240,accountant:240}
const bools=['logo','address','bank','signatures']
const mandatory=['number','description','qty','unit','price','amount']
const optional=['details']
const units={piece:'шт.',service:'усл.',hour:'ч',meter:'м',square_meter:'м²',kg:'кг',set:'компл.'}
const variables=['invoice.number','invoice.date','invoice.due_date','seller.name','buyer.name','invoice.basis']
const builtin=Object.freeze({name:'Счёт на оплату',kind:'payment_invoice',logo:true,address:true,bank:true,signatures:true,columns:[...mandatory],note:'Основание: {{invoice.basis}}'})
const formatDate=v=>String(v||'').match(/^\d{4}-\d{2}-\d{2}/)?.[0].split('-').reverse().join('.')||'—'
function pattern(v,re,name,required=true){if((required||v)&&!re.test(v))fail('Проверьте поле «'+name+'».')}
function safeLogo(v){
 if(!v)return ''
 if(typeof v!=='string'||v.length>350000||!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(v))fail('Логотип: PNG или JPEG до 250 КБ.')
 const [head,b64]=v.split(','),b=Buffer.from(b64,'base64')
 if(b.length>250000||b.length<16||b.toString('base64')!==b64)fail('Некорректный файл логотипа.')
 let w=0,h=0
 if(head.includes('png')){
  if(b.length<33||!b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||b.readUInt32BE(8)!==13||b.subarray(12,16).toString()!=='IHDR')fail('Некорректный PNG.')
  w=b.readUInt32BE(16);h=b.readUInt32BE(20)
 }else{
  if(!(b[0]===255&&b[1]===216&&b.at(-2)===255&&b.at(-1)===217))fail('Некорректный JPEG.')
  for(let n=2;n+4<b.length;){
   if(b[n++]!==255)break
   while(b[n]===255)n++
   const mark=b[n++];if(mark===218||mark===217)break
   if(n+2>b.length)break
   const len=b.readUInt16BE(n);if(len<2||n+len>b.length)break
   if([192,193,194].includes(mark)&&len>=8){h=b.readUInt16BE(n+3);w=b.readUInt16BE(n+5);break}
   n+=len
  }
 }
 if(!w||!h||w>2048||h>2048||w*h>2000000)fail('Логотип слишком большой: до 2048 пикселей и 2 Мп.')
 return v
}
function validateSeller(input){
 strict(input,[...Object.keys(sellerFields),'type','tax_label','logo_data'])
 const s=Object.fromEntries(Object.entries(sellerFields).map(([k,n])=>[k,string(input[k],n)]))
 s.type=input.type;if(!['company','entrepreneur'].includes(s.type))fail('Выберите юридическое лицо или ИП.')
 s.tax_label=input.tax_label;if(!['tax','vat'].includes(s.tax_label))fail('Выберите обозначение налога.')
 if(!s.name||!s.address||!s.bank)fail('Укажите наименование, адрес и банк.')
 pattern(s.inn,s.type==='company'?/^\d{10}$/:/^\d{12}$/,'ИНН')
 pattern(s.kpp,/^\d{9}$/,'КПП',s.type==='company')
 if(s.type==='entrepreneur'&&s.kpp)fail('Для ИП оставьте КПП пустым.')
 pattern(s.bik,/^\d{9}$/,'БИК');pattern(s.bank_account,/^\d{20}$/,'Расчётный счёт');pattern(s.bank_corr,/^\d{20}$/,'Корреспондентский счёт')
 s.logo_data=safeLogo(input.logo_data)
 return s
}
function validateTemplate(input){
 strict(input,['name','note','columns','layout','payment_qr',...bools])
 if(input.payment_qr!==undefined&&typeof input.payment_qr!=='boolean'||input.payment_qr===true&&input.layout!=='modern')fail('QR оплаты доступен только в современном шаблоне.')
 if(input.layout!==undefined&&!['classic','modern'].includes(input.layout))fail('Неизвестный вид печатной формы.')
 const name=string(input.name,120),note=string(input.note,2000)
 if(!name)fail('Укажите название шаблона.')
 for(const match of note.matchAll(/\{\{([^{}]*)\}\}/g))if(!variables.includes(match[1]))fail('Неизвестная переменная: '+match[1])
 if(/[{}]/.test(note.replace(/\{\{[^{}]*\}\}/g,'')))fail('Используйте переменные в двойных фигурных скобках.')
 const columns=input.columns
 if(!Array.isArray(columns)||columns.length!==new Set(columns).size||!mandatory.every(k=>columns.includes(k))||columns.some(k=>![...mandatory,...optional].includes(k)))fail('Основные столбцы счёта должны сохраняться.')
 const flags=Object.fromEntries(bools.map(k=>[k,typeof input[k]==='boolean'?input[k]:fail('Некорректный переключатель.')]))
 return {name,kind:'payment_invoice',...flags,columns,note,...(input.layout!==undefined?{layout:input.layout}:{}),...(input.payment_qr!==undefined?{payment_qr:input.payment_qr}:{})}
}
const tableFor={seller:'document_seller_versions',template:'document_template_versions'}
const colFor={seller:'profile_id',template:'template_id'}
function latest(kind){
 let table=tableFor[kind],col=colFor[kind]
 return getDb().prepare(`SELECT t.${col} id,t.version,t.snapshot,t.created_at FROM ${table} t WHERE version=(SELECT MAX(version) FROM ${table} WHERE ${col}=t.${col}) ORDER BY created_at DESC LIMIT 200`).all().map(row=>({...row,value:JSON.parse(row.snapshot),snapshot:undefined}))
}
const builtInClassic={id:'ru-invoice',version:1,value:builtin,builtin:true}
const builtInRow={id:'ru-invoice',version:2,value:Object.freeze({...builtin,layout:'modern',payment_qr:true,note:'Назначение платежа: оплата по счёту № {{invoice.number}} от {{invoice.date}}.'}),builtin:true}
function getVersion(kind,id,v){
 if(kind==='template'&&id==='ru-invoice'){if(v===1)return builtInClassic;if(v===2)return builtInRow;fail('Версия не найдена.',404)}
 const row=getDb().prepare(`SELECT snapshot,created_at FROM ${tableFor[kind]} WHERE ${colFor[kind]}=? AND version=?`).get(id,v)
 if(!row)fail('Версия не найдена.',404)
 return {id,version:v,value:JSON.parse(row.snapshot),created_at:row.created_at}
}
function saveVersion(kind,req){
 const b=req.body
 strict(b,['id','expected_version','value'])
 const id=b.id?key(b.id):randomUUID(),expected=revision(b.expected_version),value=(kind==='seller'?validateSeller:validateTemplate)(b.value)
 return tx(()=>{
  const db=getDb(),table=tableFor[kind],col=colFor[kind],v=db.prepare(`SELECT MAX(version) v FROM ${table} WHERE ${col}=?`).get(id).v||0
  if(v!==expected||(!v&&b.id))fail('Данные уже изменились. Обновите страницу.',409)
  const n=db.prepare(`SELECT COUNT(DISTINCT ${col}) n FROM ${table}`).get().n
  if(!v&&n>=200)fail('Лимит записей достигнут.')
  if(kind==='seller')db.prepare(`INSERT INTO ${table}(profile_id,version,snapshot,created_at,actor_id) VALUES(?,?,?,?,?)`).run(id,v+1,JSON.stringify(value),date(),actor(req))
  else db.prepare(`INSERT INTO ${table}(template_id,version,form_type,snapshot,created_at,actor_id) VALUES(?,?,'payment_invoice',?,?,?)`).run(id,v+1,JSON.stringify(value),date(),actor(req))
  return {id,version:v+1,value}
 })
}
function invoiceRow(id){
 const i=getDb().prepare('SELECT * FROM invoices WHERE id=?').get(id);if(!i)fail('Счёт не найден.',404);return i
}
function buyerFor(i){
 const c=getDb().prepare('SELECT * FROM contacts WHERE id=?').get(i.contact_id)
 if(!c)fail('Не найден контрагент счёта.',409)
 const d=getCounterpartyDetails(getDb(),c.id)?.details||{}
 // Only the exact invoice contact. Imported legal requisites prevail; no name/email search.
 return {contact_id:c.id,name:String(d.legal_name||c.company||c.name||''),address:String(d.legal_address||''),inn:String(d.inn||''),kpp:String(d.kpp||''),email:String(d.email||c.email||''),phone:String(d.phone||c.phone||''),requisites_source:d.legal_name||d.inn?'counterparty':'contact'}
}
function sourceFor(i){
 if(i.status==='void'||i.status==='paid'||i.amount_paid>0||i.payment_review||i.credit_base)fail('Счёт оплачен (в том числе частично), отменён, на проверке или изменён корректировкой. Новая форма для оплаты недоступна.',409)
 let source,items,direct=false
 if(i.direct_commercial){
   try{source=JSON.parse(i.direct_commercial)}catch{fail('Источник суммы не читается.',409)}
   if(!(source.version===1&&source.tax_mode!=='included'||source.version===2&&source.tax_mode==='included'))fail('Неизвестная версия источника счёта.',409)
   items=source.items;direct=true
 }else{
   if(!i.estimate_id)fail('У счёта нет подтверждённого источника позиций.',409)
   source=getDb().prepare('SELECT * FROM estimates WHERE id=? AND contact_id=?').get(i.estimate_id,i.contact_id)
   if(!source)fail('Не найден исходный расчёт счёта.',409)
   try{items=JSON.parse(source.items)}catch{fail('Позиции счёта не читаются.',409)}
 }
 if(!Array.isArray(items)||!items.length||items.length>400)fail('Исходные позиции отсутствуют или превышают лимит.',409)
 // Legacy invoices had no independent currency. Snapshot records current configured currency,
 // and refuses a different direct invoice currency instead of silently re-denominating.
 const currency=String(source.currency||getSettings().currency||'')
 if(!/^[A-Z]{3}$/.test(currency))fail('Не определена валюта счёта.',409)
 const digits=currencyDigits(currency),scale=10**digits
 const minor=v=>{if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1e10)fail('Некорректная сумма.',409);return Math.round(v*scale)}
 const inclusive=direct&&source.version===2&&source.tax_mode==='included'
 let checked
 if(inclusive){
   try{checked=includedTaxTotals(items,source.tax_rate)}catch{fail('Данные о включённом НДС не совпадают с сохранёнными позициями.',409)}
   if(digits!==2||['subtotal','tax','total'].some(k=>source[k]!==checked[k])||items.some((it,n)=>['gross_amount','net_amount','tax_amount'].some(k=>it[k]!==checked.lines[n][k])))fail('Данные о включённом НДС не совпадают с сохранёнными позициями.',409)
 }
 const rows=items.map(it=>{
   let qty=direct?it.qty:lineQty(it), amount=inclusive?it.gross_amount:direct?round2(qty*it.unit_price):lineAmount(it,getUpcharges())
   if(!Number.isFinite(qty)||qty<=0||typeof it.unit_price!=='number'||!Number.isFinite(it.unit_price))fail('Позиция не содержит цены или количества.',409)
   return {description:string(it.description||'',1000),details:string(it.detail||'',2000),qty,unit:string(units[it.unit]||it.unit||'шт.',30),price:it.unit_price,amount,extra:!inclusive&&minor(amount)!==minor(qty*it.unit_price),...(inclusive?{net_amount:it.net_amount,tax_amount:it.tax_amount}:{})}
 })
 const {subtotal,tax,total}=source
 if(minor(tax)<0||minor(total)<=0||source.tax_rate!=null&&(!Number.isFinite(source.tax_rate)||source.tax_rate<0||source.tax_rate>100))fail('Некорректные данные о налоге.',409)
 if(rows.reduce((n,r)=>n+minor(r.amount),0)!==minor(inclusive?total:subtotal)||minor(subtotal)+minor(tax)!==minor(total)||minor(total)!==minor(i.amount_due))fail('Позиции или налог не совпадают с сохранённой суммой счёта. Проверьте исходные данные.',409)
 return {rows,subtotal,tax,total,tax_rate:typeof source.tax_rate==='number'?source.tax_rate:null,tax_mode:source.tax_mode||'recorded',currency,basis:direct?(source.basis||source.job_number||''):(source.estimate_number||''),currency_source:direct?'recorded':'configured_at_save'}
}
function firstSnapshot(i){
 const row=getDb().prepare('SELECT snapshot FROM invoice_print_forms WHERE invoice_id=? ORDER BY created_at,id LIMIT 1').get(i.id)
 return row?JSON.parse(row.snapshot):null
}
function candidateForm(i,b){
 strict(b,['seller_id','seller_version','template_id','template_version'])
 const seller=getVersion('seller',key(b.seller_id),revision(b.seller_version))
 const template=getVersion('template',key(b.template_id,true),revision(b.template_version))
 const commercial=sourceFor(i),buyer=buyerFor(i)
 if(!buyer.name)fail('Укажите покупателя.',409)
 const previous=firstSnapshot(i)
 // Same immutable seller/buyer/commercial identity for every subsequent layout.
 if(previous&&(seller.id!==previous.seller.id||seller.version!==previous.seller.version))fail('Для этого счёта уже закреплены реквизиты поставщика. Для изменения реквизитов оформите новый счёт.',409)
 return {format:1,invoice:previous?.invoice||{id:i.id,number:i.invoice_number,date:i.created_at,due_date:i.due_date,...commercial},buyer:previous?.buyer||buyer,seller:previous?.seller||seller,template}
}
const qrPublicInfo=q=>({status:q.status,...(q.reason?{reason:q.reason}:{}),...(q.status==='ready'?{purpose:q.purpose,amount_minor:q.amount_minor}:{})})
function prepareForm(i,input){
 const snapshot=candidateForm(i,input)
 // Older saved templates/snapshots without this opt-in remain byte-for-byte unchanged.
 if(snapshot.template.value.layout==='modern'&&snapshot.template.value.payment_qr===true)snapshot.payment_qr=checkPaymentQr(snapshot,i)
 const encoded=JSON.stringify(snapshot),fingerprint=createHash('sha256').update(encoded).digest('hex')
 return {snapshot,encoded,fingerprint}
}
function savePreparedForm(i,prepared,actorId){
 const {snapshot,encoded,fingerprint}=prepared,db=getDb()
 const qrInfo=snapshot.payment_qr?{payment_qr:qrPublicInfo(snapshot.payment_qr)}:{}
 const existing=db.prepare('SELECT id,created_at FROM invoice_print_forms WHERE invoice_id=? AND fingerprint=?').get(i.id,fingerprint)
 if(existing)return {...existing,duplicate:true,...qrInfo}
 if(db.prepare('SELECT COUNT(*) n FROM invoice_print_forms WHERE invoice_id=?').get(i.id).n>=100)fail('Лимит сохранённых форм счёта достигнут.')
 const id=randomUUID(),created_at=date()
 db.prepare('INSERT INTO invoice_print_forms(id,invoice_id,created_at,actor_id,fingerprint,snapshot) VALUES(?,?,?,?,?,?)').run(id,i.id,created_at,actorId,fingerprint,encoded)
 return {id,created_at,...qrInfo}
}
function createForm(req){
 return tx(()=>{
  const i=invoiceRow(positiveId(req.params.id))
  return savePreparedForm(i,prepareForm(i,req.body),actor(req))
 })
}
// Internal helpers for a narrow scoped route. They are NOT HTTP endpoints;
// callers must authorize the exact invoice and owner-approved current versions.
export function invoicePrintChoices(){
 const name=x=>String(x??'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,240)
 const publicChoice=x=>({id:x.id,version:x.version,name:name(x.value.name)})
 return {sellers:latest('seller').map(publicChoice),templates:[builtInRow,...latest('template')].map(publicChoice)}
}
export function currentInvoicePrintSelection(input){
 const seller=getVersion('seller',key(input.seller_id),revision(input.seller_version))
 const template=getVersion('template',key(input.template_id,true),revision(input.template_version))
 const db=getDb()
 if(db.prepare('SELECT MAX(version) v FROM document_seller_versions WHERE profile_id=?').get(seller.id).v!==seller.version||
  (template.id==='ru-invoice'?builtInRow.version:db.prepare('SELECT MAX(version) v FROM document_template_versions WHERE template_id=?').get(template.id).v)!==template.version)fail('Версия реквизитов или шаблона изменилась.',409)
 return {seller,template}
}
export function prepareScopedInvoicePrint(id,input){
 const i=invoiceRow(id),selected=currentInvoicePrintSelection(input),prepared=prepareForm(i,input),s=prepared.snapshot
 // Ordinary historical forms remain available to their ordinary operators.
 // Restricted issuance/printing never changes or reuses stale legal/payment facts.
 const expectedInvoice={id:i.id,number:i.invoice_number,date:i.created_at,due_date:i.due_date,...sourceFor(i)}
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
 if(!same(s.invoice,expectedInvoice)||!same(s.buyer,buyerFor(i))||
  !same(s.seller,selected.seller)||!same(s.template,selected.template))fail('Сохранённая форма не совпадает с текущими реквизитами.',409)
 const existing=getDb().prepare('SELECT id,created_at,fingerprint,snapshot FROM invoice_print_forms WHERE invoice_id=? AND fingerprint=?').get(i.id,prepared.fingerprint)
 if(existing&&(existing.snapshot!==prepared.encoded||existing.fingerprint!==prepared.fingerprint))fail('Нарушена целостность печатной формы.',409)
 return {i,prepared,existing}
}
export function saveScopedInvoicePrint(id,input,actorId,fingerprint){
 const {i,prepared}=prepareScopedInvoicePrint(id,input)
 if(prepared.fingerprint!==fingerprint)fail('Печатная форма изменилась.',409)
 return savePreparedForm(i,prepared,actorId)
}
export function renderScopedInvoicePrint(id,input,formId){
 const {prepared,existing}=prepareScopedInvoicePrint(id,input)
 if(!existing||existing.id!==formId)fail('Форма не найдена.',404)
 // Buyer channel permissions and seller profile selection are separate. The
 // exact canonical snapshot remains unchanged for the ordinary finance reader;
 // only unnecessary phone/e-mail of the buyer are suppressed in scoped output.
 const s={...prepared.snapshot,buyer:{...prepared.snapshot.buyer,phone:'',email:''}}
 return printHtml(s,{voided:false})
}
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[x])
const joinRows=parts=>parts.filter(([_,v])=>v).map(([k,v])=>'<b>'+esc(k)+':</b> '+esc(v)).join(' &nbsp; ')
function printClassic(s,{demo=false,voided=false}={}){
 const i=s.invoice,t=s.template.value,p=s.seller.value,b=s.buyer
 const nf=new Intl.NumberFormat('ru-RU',{style:'currency',currency:i.currency,currencyDisplay:'symbol'}),mf=x=>esc(nf.format(x))
 const vars={'invoice.number':i.number,'invoice.date':formatDate(i.date),'invoice.due_date':formatDate(i.due_date),'seller.name':p.name,'buyer.name':b.name,'invoice.basis':i.basis||'—'}
 const note=t.note.replace(/\{\{([^{}]*)\}\}/g,(_,x)=>vars[x]||'—')
 const included=i.tax_mode==='included',label=i.tax_mode==='included'?(p.tax_label==='vat'?'НДС':'налогом'):''
 const cols={number:'№',description:'Наименование товара, работы, услуги',qty:'Кол-во',unit:'Ед.',price:included?'Цена с '+label:'Цена',amount:included?'Сумма с '+label:'Сумма',details:'Детали'}
 const cell=(r,k,n)=>k==='number'?n+1:k==='price'?mf(r.price):k==='amount'?mf(r.amount):k==='qty'?esc(new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3}).format(r.qty)):esc(r[k])
 const taxLabel=p.tax_label==='vat'?'НДС':'Налог'
 const taxCaption=i.tax===0?(p.tax_label==='vat'&&i.tax_mode==='none'?'Без НДС':taxLabel+' по счёту'):((included?'В том числе ':'')+taxLabel+(i.tax_rate===null?'':' '+esc(i.tax_rate)+'%'))
 return `<!doctype html><html lang="ru"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Счёт на оплату № ${esc(i.number)}</title><style>
 @page {size:A4;margin:14mm} *{box-sizing:border-box} body{margin:0;background:#e8ebf0;color:#171c25;font:14px/1.45 Arial,sans-serif;overflow-wrap:anywhere} .page{background:#fff;margin:20px auto;padding:32px;max-width:900px;box-shadow:0 6px 20px #0001} h1{font-size:24px;border-bottom:2px solid #252b34;padding-bottom:12px} h2{font-size:15px;margin-top:22px} p{margin:6px 0}.mono{font-variant-numeric:tabular-nums} .bank{border:1px solid #707070;padding:14px;margin:12px 0}.logo{max-width:140px;max-height:70px} table{width:100%;border-collapse:collapse;font-size:12px} th,td{border:1px solid #7d858d;padding:7px;text-align:left} th{background:#f2f4f6} tr{break-inside:avoid} thead{display:table-header-group}.totals{text-align:right;margin:16px 0;font-weight:600}.total{font-size:18px}.note{white-space:pre-wrap}.signature{margin-top:24px;border-bottom:1px solid #bbb;padding-bottom:10px}.warn{background:#fff0c4;padding:10px;border:1px solid #966513}.toolbar{max-width:900px;margin:15px auto;color:#26313e}.extra{display:block;font-size:10px;color:#444}@media print{body{background:#fff}.page{margin:0;padding:0;box-shadow:none}.toolbar{display:none}} @media(max-width:600px){.page{margin:0;padding:12px}.toolbar{padding:10px}th,td{padding:3px}}
 </style></head><body><aside class="toolbar">Печать / сохранение PDF: Ctrl+P (или меню браузера). Это самостоятельная сохранённая форма, не счёт-фактура.</aside><main class="page">
 ${demo?'<p class="warn">ДЕМО · Вымышленные реквизиты. Не для оплаты.</p>':''}${voided?'<p class="warn">Историческая форма · Не оплачивать: состояние счёта изменилось.</p>':''}
 ${t.logo&&p.logo_data?'<img class="logo" alt="Логотип поставщика" src="'+esc(p.logo_data)+'">':''}
 ${t.bank?`<section class="bank mono"><h2>Банковские реквизиты поставщика</h2><p>${joinRows([['Получатель',p.name],['ИНН',p.inn],['КПП',p.kpp]])}</p><p>${joinRows([['Банк',p.bank],['БИК',p.bik]])}</p><p>${joinRows([['Расчётный счёт',p.bank_account],['Корр. счёт',p.bank_corr]])}</p></section>`:''}
 <h1>Счёт на оплату № ${esc(i.number)} от ${formatDate(i.date)}</h1>
 <p><b>Поставщик:</b> ${esc(p.name)} &nbsp; ${joinRows([['ИНН',p.inn],['КПП',p.kpp],['Адрес',t.address?p.address:'']])}</p>
 <p>${joinRows([['Тел.',p.phone],['Эл. почта',p.email]])}</p>
 <p><b>Покупатель:</b> ${esc(b.name)} &nbsp; ${joinRows([['ИНН',b.inn],['КПП',b.kpp],['Адрес',t.address?b.address:'']])}</p>
 ${i.due_date?'<p><b>Оплатить до:</b> '+formatDate(i.due_date)+'</p>':''}
 <table><thead><tr>${t.columns.map(k=>'<th>'+cols[k]+'</th>').join('')}</tr></thead><tbody>${i.rows.map((r,n)=>'<tr>'+t.columns.map(k=>'<td>'+cell(r,k,n)+(k==='price'&&r.extra?'<span class="extra">С учётом доплат в сумме</span>':'')+'</td>').join('')+'</tr>').join('')}</tbody></table>
 <div class="totals"><p>Итого без налога: ${mf(i.subtotal)}</p><p>${taxCaption}: ${mf(i.tax)}</p><p class="total">Всего к оплате: ${mf(i.total)}</p></div>
 ${note?'<p class="note">'+esc(note)+'</p>':''}
 ${t.signatures?'<div class="signature">Руководитель / ИП &nbsp; __________________ &nbsp; '+esc(p.director||'')+'</div><div class="signature">Бухгалтер &nbsp; __________________ &nbsp; '+esc(p.accountant||'')+'</div>':''}
 </main></body></html>`
}
function printHtml(s,opts){
 const modern=s.template.value.layout==='modern'
 return {markup:modern?renderModernInvoice(s,opts):printClassic(s,opts),modern}
}
function synthetic(t){
 if(t.layout==='modern')return {invoice:{number:'ПРИМЕР-001',date:'2027-01-15',due_date:'2027-01-25',basis:'Демонстрационный заказ',rows:[
   {description:'Футболка классическая, белая',details:'Пример размера и цвета',qty:30,unit:'шт.',price:460,amount:13800},
   {description:'Нанесение логотипа методом ДТФ',qty:50,unit:'усл.',price:180,amount:9000},
   {description:'Индивидуальная упаковка изделия',qty:60,unit:'шт.',price:35,amount:2100},
   {description:'Подготовка макета к производству',qty:2,unit:'усл.',price:900.50,amount:1801},
   {description:'Подготовка контрольного образца',qty:1,unit:'усл.',price:800.15,amount:800.15}],subtotal:27501.15,tax:5500.23,total:33001.38,currency:'RUB',tax_mode:'exclusive',tax_rate:20},
  seller:{value:{name:'ООО «Демонстрационная фабрика»',address:'г. Пример, ул. Тестовая, д. 1',inn:'0000000000',kpp:'000000000',bank:'Пример банка',bik:'000000000',bank_account:'00000000000000000000',bank_corr:'00000000000000000000',tax_label:'vat',director:'Пример И. И.',accountant:'Пример А. А.'}},
  buyer:{name:'ООО «Покупатель — пример»',address:'г. Пример, ул. Образцовая, д. 2',inn:'0000000000',kpp:'000000000'},template:{value:t}}

 return {invoice:{number:'ПРИМЕР-001',date:'2026-01-15',due_date:'2026-01-25',basis:'Пример заказа',rows:[{description:'Футболка, нанесение логотипа',details:'Пример',qty:25,unit:'шт.',price:400,amount:10000}],subtotal:10000,tax:0,total:10000,currency:'RUB',tax_mode:'none',tax_rate:0},seller:{value:{name:'ООО «Демонстрация»',address:'Пример адреса',inn:'0000000000',kpp:'000000000',bank:'Пример банка',bik:'000000000',bank_account:'00000000000000000000',bank_corr:'00000000000000000000',tax_label:'vat'}},buyer:{name:'Демонстрационный покупатель'},template:{value:t}}
}
function formsList(i){
 return getDb().prepare('SELECT id,created_at,snapshot FROM invoice_print_forms WHERE invoice_id=? ORDER BY created_at DESC,id').all(i.id).map(r=>{
  const s=JSON.parse(r.snapshot)
  return {id:r.id,created_at:r.created_at,template:s.template.value.name,template_version:s.template.version,layout:s.template.value.layout||'classic',seller:s.seller.value.name,seller_version:s.seller.version,total:s.invoice.total,currency:s.invoice.currency,...(s.payment_qr?{payment_qr:s.payment_qr.status==='ready'&&!currentPaymentSnapshot(s,i)?{status:'unavailable',reason:'Состояние счёта изменилось; QR скрыт в открываемой форме.'}:qrPublicInfo(s.payment_qr)}:{})}
 })
}
export function registerDocumentFormRoutes(app,{requireRole}){
 const manager=requireRole('manager'),noStore=(_req,res,next)=>{res.set('Cache-Control','private, no-store');next()}
 const h=fn=>(req,res,next)=>{try{res.json(fn(req))}catch(e){if(e.status)return res.status(e.status).json({error:e.message,code:e.code});next(e)}}
 const html=fn=>(req,res,next)=>{try{const result=fn(req);res.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'self'; form-action 'none'"+(result.modern?"; script-src 'self'":''));res.type('html').send(result.markup)}catch(e){if(e.status)return res.status(e.status).type('text').send(e.message);next(e)}}
 app.get('/api/document-forms',manager,noStore,h(()=>({templates:[builtInRow,...latest('template')],sellers:latest('seller'),variables,columns:[...mandatory,...optional]})))
 app.post('/api/document-forms/sellers',manager,noStore,h(req=>saveVersion('seller',req)))
 app.post('/api/document-forms/templates',manager,noStore,h(req=>saveVersion('template',req)))
 app.get('/api/document-forms/templates/:id/:version/preview',manager,noStore,html(req=>printHtml(synthetic(getVersion('template',key(req.params.id,true),revision(+req.params.version)).value),{demo:true})))
 app.get('/api/invoices/:id/print-forms',manager,noStore,h(req=>{
  const i=invoiceRow(positiveId(req.params.id));let source,issue
  try{source=sourceFor(i)}catch(e){if(!e.status)throw e;issue=e.message}
  const first=firstSnapshot(i)
  return {forms:formsList(i),can_create:!!source,issue,buyer:first?.buyer||buyerFor(i),currency_source:first?.invoice.currency_source||source?.currency_source,issuer:first?{id:first.seller.id,version:first.seller.version,name:first.seller.value.name}:null}
 }))
 app.get('/api/invoices/:id/print-forms/qr-check',manager,noStore,h(req=>{
  const i=invoiceRow(positiveId(req.params.id)),q=req.query
  strict(q,['seller_id','seller_version','template_id','template_version'])
  const v=x=>typeof x==='string'&&/^[1-9]\d{0,8}$/.test(x)?+x:fail('Некорректная версия.')
  const snapshot=candidateForm(i,{seller_id:q.seller_id,seller_version:v(q.seller_version),template_id:q.template_id,template_version:v(q.template_version)})
  return qrPublicInfo(checkPaymentQr(snapshot,i))
 }))
 app.post('/api/invoices/:id/print-forms',manager,noStore,h(createForm))
 app.get('/api/invoices/:id/print-forms/:form/print',manager,noStore,html(req=>{
  const i=invoiceRow(positiveId(req.params.id)),row=getDb().prepare('SELECT snapshot FROM invoice_print_forms WHERE id=? AND invoice_id=?').get(key(req.params.form),i.id)
  if(!row)fail('Форма не найдена.',404)
  const s=JSON.parse(row.snapshot)
  return printHtml(s,{voided:i.status==='void'||!!i.payment_review||!!i.credit_base||i.amount_due!==s.invoice.total||i.status==='paid'||i.amount_paid>0||s.payment_qr?.status==='ready'&&!currentPaymentSnapshot(s,i)})
 }))
}
