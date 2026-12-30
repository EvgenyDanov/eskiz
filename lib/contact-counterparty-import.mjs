// XLSX import is intentionally independent of the historical CSV importer. No external
// delivery, automations, invoices, addresses/defaults, tax settings or stock are inferred.
import { createHash } from 'node:crypto'
import { readXlsxRows, XLSX_LIMITS } from './catalog-xlsx-package.mjs'
import { oneRecipient, oneDestination } from './notify.mjs'

const MAX_ROWS=500, MAX_CONTACTS=100000
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const sha=s=>createHash('sha256').update(s).digest('hex')
const norm=s=>String(s??'').normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase()
const hashIdentity=(kind,s)=>sha('moysklad-counterparty:'+kind+':'+norm(s))
const failure=(code,message,status=400)=>Object.assign(new Error(message),{code,status,expose:true})
const fail=(code,message,status)=>{throw failure(code,message,status)}
const MAX_FIELD=8192
const fieldValue=v=>String(v??'').replace(/\r\n?/g,'\n').trim()
const fields=Object.freeze({
 uuid:'UUID', group:'Группы', code:'Код', name:'Наименование', external_code:'Внешний код',
 legal_name:'Полное наименование', last_name:'Фамилия (для ИП и физ. лиц)', first_name:'Имя (для ИП и физ. лиц)', middle_name:'Отчество (для ИП и физ. лиц)',
 legal_address:'Юридический адрес', legal_address_comment:'Юридический адрес (Комментарий)',
 actual_address:'Фактический адрес', actual_address_comment:'Фактический адрес (Комментарий)',
 inn:'ИНН', kpp:'КПП', okpo:'ОКПО', phone:'Телефон', fax:'Факс', email:'E-mail',
 bik:'БИК', bank:'Банк', bank_location:'Местонахождение', bank_corr:'К/с', bank_account:'Р/с',
 discount_card:'Номер дисконтной карты', ogrn:'ОГРН', ogrnip:'ОГРНИП', certificate:'Номер свидетельства', certificate_date:'Дата свидетельства',
 type:'Тип контрагента', source_status:'Статус', archived:'Архивный', comment:'Комментарий', sex:'Пол', birthday:'Дата рождения',
 legal_fias:'Юридический адрес (Код ФИАС)', actual_fias:'Фактический адрес (Код ФИАС)', vk:'VK', tg:'TG',
})
const types=new Set(['Юридическое лицо. Россия','Индивидуальный предприниматель. Россия','Физическое лицо. Россия'])
const fieldsByHeader=new Map(Object.entries(fields).map(([k,v])=>[norm(v),k]))
const required=['uuid','name','type']
const add=(r,c,severity='error')=>{if(!r.issues.some(x=>x.code===c))r.issues.push({code:c,severity})}

export function parseCounterparties(buffer){
 if(!Buffer.isBuffer(buffer)||buffer.length===0)fail('counterparty_file','Choose an XLSX workbook.')
 const parsed=readXlsxRows(buffer),rows=parsed.rows
 const header=rows[0]
 if(!header||header.row!==1||header.formulas.length||header.errors.length)fail('counterparty_headers','Expected a header row in the first worksheet.')
 const map=new Map(), headers=new Set(), unsupported=[],unnamed=[]
 for(let index=0;index<parsed.columns;index++){
   const h=norm(header.values[index]);if(!h){unnamed.push(index);continue}
   if(h.length>160)fail('counterparty_headers','Workbook header is too long.')
   if(headers.has(h))fail('counterparty_headers','Duplicate workbook header.')
   headers.add(h)
   const key=fieldsByHeader.get(h)
   if(key)map.set(key,index)
   else unsupported.push(index)
 }
 if(required.some(k=>!map.has(k)))fail('counterparty_headers','Expected counterparty columns UUID, name and type.')
 const data=rows.slice(1).filter(r=>r.values.some(v=>fieldValue(v))||r.formulas.length||r.errors.length)
 if(data.length===0)fail('counterparty_empty','No counterparties found.')
 if(data.length>MAX_ROWS)fail('counterparty_limit','Up to 500 counterparties per import.',413)
 const list=[]
 for(const source of data){
   const details=Object.fromEntries(Object.keys(fields).map(k=>[k,fieldValue(source.values[map.get(k)])]))
   const r={row:source.row,details,issues:[]}
   if(source.formulas.length)add(r,'formula')
   if(source.errors.length)add(r,'excel_error')
   // Identifier strings are not display-formatted numbers. Do not repair lost leading
   // zeros or turn an Excel date/error into a tax, phone or bank identifier silently.
   const identityFields=['uuid','code','external_code','inn','kpp','okpo','ogrn','ogrnip','phone','bik','bank_corr','bank_account','discount_card','certificate','legal_fias','actual_fias']
   if(identityFields.some(k=>details[k]&&!['s','inlineStr','str'].includes(source.cell_types[map.get(k)])))add(r,'numeric_identity')

   if(unsupported.some(i=>fieldValue(source.values[i])))add(r,'unsupported_fields')
   if(unnamed.some(i=>fieldValue(source.values[i])))add(r,'missing_header')
   if(Object.values(details).some(v=>v.length>MAX_FIELD||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(v)))add(r,'invalid_text')
   if(!details.name||details.name.length>240||/[\r\n]/.test(details.name))add(r,'invalid_name')
   if(!uuid.test(details.uuid))add(r,'invalid_uuid')
   if(details.external_code.length>240||/[\r\n]/.test(details.external_code))add(r,'invalid_external')
   if(details.legal_name.length>240||/[\r\n]/.test(details.legal_name))add(r,'invalid_name')
   if(details.email&&(!oneRecipient(details.email)||details.email.length>320))add(r,'invalid_email')
   if(details.phone&&(!oneDestination(details.phone)||details.phone.length>80))add(r,'invalid_phone')
   if(!types.has(details.type))add(r,'unknown_type','warning')
   if(!details.inn)add(r,'missing_inn','warning')
   else if(!/^\d{10}$|^\d{12}$/.test(details.inn))add(r,'invalid_inn','warning')
   if(details.type==='Юридическое лицо. Россия'&&(!/^\d{10}$/.test(details.inn)||!details.kpp))add(r,'legal_type_mismatch','warning')
   if(details.kpp&&!/^\d{9}$/.test(details.kpp))add(r,'invalid_kpp','warning')
   if(['да','yes','true','1'].includes(norm(details.archived)))add(r,'archived')
   else if(details.archived&&!['нет','no','false','0'].includes(norm(details.archived)))add(r,'unknown_archive')
   r.uuid_hash=uuid.test(details.uuid)?hashIdentity('uuid',details.uuid):null
   r.external_hash=details.external_code?hashIdentity('external',details.external_code):null
   list.push(r)
 }
 // A repeated INN is deliberately ambiguous even across different KPP values. No merge,
 // arbitrary winner or conversion of source types. Treat any collision in the file alike.
 const duplicate=(key,code)=>{
   const counts=new Map()
   for(const r of list){const k=key(r);if(k)counts.set(k,(counts.get(k)||0)+1)}
   for(const r of list){const k=key(r);if(k&&counts.get(k)>1)add(r,code)}
 }
 duplicate(r=>r.uuid_hash,'file_uuid_duplicate')
 duplicate(r=>r.external_hash,'file_external_duplicate')
 const aliases=new Map()
 for(const r of list)for(const key of new Set([norm(r.details.name),norm(r.details.legal_name)].filter(Boolean))){if(!aliases.has(key))aliases.set(key,[]);aliases.get(key).push(r)}
 for(const same of aliases.values())if(same.length>1)for(const r of same)add(r,'file_name_duplicate')
 duplicate(r=>norm(r.details.inn),'file_inn_duplicate')
 duplicate(r=>norm(r.details.email),'file_email_duplicate')
 return {file_hash:sha(buffer),rows:list,columns:parsed.columns,limits:{rows:MAX_ROWS,file_bytes:XLSX_LIMITS.file_bytes}}
}

function evaluate(db,parsed,tenantKey){
 // Snapshot of the authorized tenant's book only. Bounded even on a very large shop.
 const existing=db.prepare(`SELECT c.id,c.name,c.company,c.email,d.inn,d.kpp,json_extract(d.details,'$.legal_name') legal_name
 FROM contacts c LEFT JOIN contact_counterparty_details d ON d.contact_id=c.id LIMIT ?`).all(MAX_CONTACTS+1)
 if(existing.length>MAX_CONTACTS)fail('counterparty_book_limit','Contact book exceeds the preview limit.',413)
 const names=new Map(),emails=new Map(),inns=new Map()
 const addKey=(m,v,id)=>{if(v){if(!m.has(v))m.set(v,new Set());m.get(v).add(id)}}
 for(const c of existing){addKey(names,norm(c.name),c.id);addKey(names,norm(c.company),c.id);addKey(names,norm(c.legal_name),c.id);addKey(emails,norm(c.email),c.id);addKey(inns,norm(c.inn),c.id)}
 const byUuid=db.prepare('SELECT contact_id FROM contact_counterparty_identity WHERE uuid_hash=?')
 const byExternal=db.prepare('SELECT contact_id FROM contact_counterparty_identity WHERE external_hash=?')
 const rows=parsed.rows.map(raw=>{
  const r={...raw,issues:raw.issues.map(x=>({...x}))},d=r.details
  const exact=r.uuid_hash?byUuid.get(r.uuid_hash):null,external=r.external_hash?byExternal.get(r.external_hash):null
  if(exact||external){
   if((exact&&exact.contact_id===null)||(external&&external.contact_id===null))add(r,'deleted_identity')
   else if(exact&&external&&exact.contact_id!==external.contact_id)add(r,'existing_identity_conflict')
   else add(r,'existing_identity')
  }
  if(names.has(norm(d.name))||(d.legal_name&&names.has(norm(d.legal_name))))add(r,'existing_name')
  if(d.inn&&inns.has(norm(d.inn)))add(r,'existing_inn')
  if(d.email&&emails.has(norm(d.email)))add(r,'existing_email')
  const existing=!!exact?.contact_id&&(!external||external.contact_id===exact.contact_id)
  return {...r,existing,ready:!r.issues.some(i=>i.severity==='error')}
 })
 // Do not limit the review hash to visible sample rows. Its domain includes tenant, exact file,
 // eligibility and warnings for EVERY row, so a newly conflicting contact invalidates review.
 const preview_hash=sha(JSON.stringify(['counterparty-v1',String(tenantKey),parsed.file_hash,rows.map(r=>[r.row,r.ready,r.existing,r.issues])]))
 return {rows,preview_hash,parsed}
}
export function previewCounterparties(db,parsed,tenantKey){
 const {rows,preview_hash}=evaluate(db,parsed,tenantKey)
 const publicRows=rows.map(({row,ready,existing,issues,details:d})=>({row,ready,existing,issues,name:d.name,legal_name:d.legal_name,type:d.type,inn:d.inn,kpp:d.kpp,uuid:d.uuid,code:d.code,external_code:d.external_code}))
 return {preview:true,preview_hash,total:rows.length,ready:rows.filter(r=>r.ready).length,blocked:rows.filter(r=>!r.ready).length,existing:rows.filter(r=>r.existing).length,blocked_other:rows.filter(r=>!r.ready&&!r.existing).length,
  warnings:rows.filter(r=>r.ready&&r.issues.some(i=>i.severity==='warning')).length,rows:publicRows,limits:parsed.limits}
}

export function importCounterparties(db,parsed,tenantKey,body={},actorId=null){
 const review=String(body.preview_hash||''),request=String(body.request_id||'')
 if(body.confirmed!=='true'||!['true','false'].includes(body.ack_warnings)||!uuid.test(request)||!/^[a-f0-9]{64}$/.test(review))fail('counterparty_confirmation','Review and explicitly confirm the import.')
 let selected
 try{selected=JSON.parse(String(body.selected||''))}catch{fail('counterparty_selection','Choose rows to import.')}
 if(!Array.isArray(selected)||selected.length<1||selected.length>MAX_ROWS||selected.some(n=>!Number.isSafeInteger(n)||n<2)||new Set(selected).size!==selected.length)
  fail('counterparty_selection','Choose unique rows to import.')
 selected.sort((a,b)=>a-b)
 const ack=body.ack_warnings==='true'
 const fingerprint=sha(JSON.stringify([String(tenantKey),parsed.file_hash,review,selected,ack]))
 db.exec('BEGIN IMMEDIATE')
 try{
  const receipt=db.prepare('SELECT fingerprint,created FROM contact_counterparty_import_receipts WHERE request_id=?').get(request)
  if(receipt){
   if(receipt.fingerprint!==fingerprint)fail('counterparty_request_conflict','This request already has a different import result.',409)
   db.exec('COMMIT')
   return {created:receipt.created,replayed:true}
  }
  const current=evaluate(db,parsed,tenantKey)
  if(current.preview_hash!==review)fail('counterparty_preview_changed','The preview has changed. Check the file and preview again.',409)
  const byRow=new Map(current.rows.map(r=>[r.row,r]))
  const chosen=selected.map(n=>byRow.get(n))
  if(chosen.some(r=>!r||!r.ready))fail('counterparty_selection','Only eligible reviewed rows can be imported.',409)
  if(!ack&&chosen.some(r=>r.issues.some(i=>i.severity==='warning')))fail('counterparty_warning_confirmation','Confirm the source-data warnings before importing.',409)
  const now=new Date().toISOString().replace('T',' ').slice(0,19)
  const addContact=db.prepare('INSERT INTO contacts(name,email,phone,company,created_at,updated_at) VALUES (?,?,?,?,?,?)')
  const addMetadata=db.prepare('INSERT INTO contact_counterparty_details(contact_id,inn,kpp,details,imported_at,actor_id) VALUES (?,?,?,?,?,?)')
  const addIdentity=db.prepare('INSERT INTO contact_counterparty_identity(uuid_hash,external_hash,contact_id) VALUES (?,?,?)')
  for(const r of chosen){
   const d=r.details,insert=addContact.run(d.name,d.email,d.phone,"",now,now)
   if(Number(insert.changes)!==1)throw new Error('Counterparty write did not create one contact.')
   const id=Number(insert.lastInsertRowid)
   if(Number(addMetadata.run(id,d.inn,d.kpp,JSON.stringify(d),now,actorId).changes)!==1||
      Number(addIdentity.run(r.uuid_hash,r.external_hash,id).changes)!==1)throw new Error('Counterparty metadata write did not create one record.')
  }
  if(Number(db.prepare('INSERT INTO contact_counterparty_import_receipts(request_id,fingerprint,created,created_at,actor_id) VALUES (?,?,?,?,?)').run(request,fingerprint,chosen.length,now,actorId).changes)!==1)
   throw new Error('Counterparty import receipt not saved.')
  db.exec('COMMIT')
  return {created:chosen.length,replayed:false}
 }catch(e){try{db.exec('ROLLBACK')}catch{};throw e}
}

export function getCounterpartyDetails(db,id){
 const found=db.prepare('SELECT details,imported_at FROM contact_counterparty_details WHERE contact_id=?').get(id)
 return found?{details:JSON.parse(found.details),imported_at:found.imported_at}:null
}
