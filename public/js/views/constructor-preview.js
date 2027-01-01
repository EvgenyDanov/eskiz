import {api,esc,shopLocale,shopNumber,$} from '../core.js'
import {t,th} from '../i18n.js'

const T=(k,f,v)=>t('tools-extra.constructor-preview.'+k,f,v)
const H=(k,f,v)=>th('tools-extra.constructor-preview.'+k,f,v)
const MAX_FILE=4*1024*1024
const SOURCE=/^[a-z0-9][a-z0-9_-]{0,63}$/
const HEX=/^#[0-9a-f]{6}$/i
const numeric=n=>typeof n==='number'&&Number.isFinite(n)
const num=n=>numeric(n)?shopNumber(n):T('unspecified','Not recorded')
const rub=n=>{
  if(!numeric(n))return T('unknown-price','Not calculated')
  try{return new Intl.NumberFormat(shopLocale(),{style:'currency',currency:'RUB'}).format(n)}
  catch{return num(n)+' RUB'}
}
const stat=(label,value)=>`<div><b>${esc(value)}</b>${esc(label)}</div>`
const meta=(label,value)=>`<div><dt>${esc(label)}</dt><dd>${esc(value||T('unspecified','Not recorded'))}</dd></div>`
const color=(value)=>typeof value==='string'&&HEX.test(value)
  ? `<span class="cmp-color"><i aria-hidden="true" style="background:${esc(value)}"></i>${esc(value)}</span>`
  : H('unspecified','Not recorded')
const priceStates={
  source_reported_total:['price-reported','Reported amount'],
  source_print_only:['price-print','Only printing is priced'],
  source_blank_only:['price-blank','Only product is priced'],
  source_quote_required:['price-request','Price requires calculation']
}
const list=a=>Array.isArray(a)?a:[]
const safe=s=>typeof s==='string'?s:''
const notRecorded=()=>T('unspecified','Not recorded')
const roles=me=>me?.can_manage===true&&me?.single_tenant!==true
export const canPreviewConstructor=roles

export function constructorPreviewMarkup(){
  return `<section class="mi-file constructor-preview" id="constructor-preview" aria-labelledby="cmp-heading">
    <div class="cmp-heading"><h2 id="cmp-heading">${H('title','Constructor request')}</h2><span class="cmp-pill">${H('read-only','Preview only')}</span></div>
    <p class="cmp-desc">${H('intro','Inspect a request from the merchandise constructor without importing it into Eskiz.')}</p>
    <details class="cmp-details cmp-extract"><summary>${H('extractHelp','Where to get the file')}</summary><ol class="cmp-steps"><li>${H('step-one','Download the multi-item request archive from the constructor.')}</li><li>${H('step-two','Extract its root manifest.json (not originals/manifest.json).')}</li></ol></details>
    <aside class="cmp-notice">${H('safety','No order, customer, quote, payment or stock movement will be created. The original source documents are not downloaded or changed.')}</aside>
    <form id="cmp-form" novalidate>
      <div class="cmp-fields">
        <div class="field"><label for="cmp-source">${H('source','Source installation code')}</label>
          <input class="input" type="text" id="cmp-source" list="cmp-source-examples" aria-describedby="cmp-source-help" autocomplete="off" maxlength="64" placeholder="labs-custom-merch-ru">
          <datalist id="cmp-source-examples"><option value="labs-custom-merch-ru" label="labs.custom-merch.ru"></option><option value="maker-repost32-ru" label="maker.repost32.ru"></option></datalist>
          <p class="st-note" id="cmp-source-help">${H('source-help','Choose a distinct, consistent code for each installation. Latin lowercase letters, digits, hyphens and underscores; the code does not verify the origin.')}</p></div>
        <div class="field"><label for="cmp-file">${H('file','Manifest file (JSON, up to 4 MiB)')}</label>
          <div class="cmp-file-picker"><input type="file" class="sr-only" id="cmp-file" accept=".json,application/json" aria-describedby="cmp-file-meta"><label class="btn ghost" for="cmp-file">${H('chooseFile','Choose JSON file')}</label><p class="st-note" id="cmp-file-meta">${H('no-file','No file selected.')}</p></div></div>
      </div>
      <div class="st-row"><button type="submit" class="btn primary" id="cmp-preview" disabled>${H('preview','Preview request')}</button><button type="button" class="btn ghost" id="cmp-clear">${H('clear','Clear')}</button></div>
      <p class="cmp-message" id="cmp-message" role="status" aria-live="polite"></p>
    </form>
    <div class="cmp-result" id="cmp-result" aria-live="polite" hidden></div>
  </section>`
}

const renderRows=items=>list(items).map(i=>{
  const appearance=i.appearance||{},supplier=i.supplier_color,price=i.source_price||{},sourceDoc=i.source_document||{}
  const state=Object.hasOwn(priceStates,price.state)?T(...priceStates[price.state]):notRecorded()
  const sizes=i.size_quantities===null? `<p class="cmp-muted">${H('no-size-breakdown','No size breakdown in the manifest.')}</p>`
    : `<ul class="cmp-size-list">${list(i.size_quantities).map(r=>`<li>${esc(safe(r?.size))}<b>${esc(num(r?.quantity))}</b></li>`).join('')}</ul>`
  const amount=price.source_total_rub===null
    ? numeric(price.known_part_rub)&&price.known_part_rub>0?`${H('known-part','Known part')}: <b>${esc(rub(price.known_part_rub))}</b>`:H('unknown-price','Not calculated')
    : `<b>${esc(rub(price.source_total_rub))}</b>`
  return `<article class="cmp-item"><div class="cmp-item-heading"><div><span class="cmp-muted">${H('position','Position {n}',{n:num(i.position)})}</span><h4>${esc(safe(i.product_name)||notRecorded())}</h4>
    ${i.option_label?`<p class="cmp-muted">${esc(safe(i.option_label))}</p>`:''}</div><strong>${H('quantity-value','{count} pcs',{count:num(i.quantity)})}</strong></div>
    <dl class="cmp-meta">
      ${meta(T('technique','Application'),safe(i.technique_label))}
      ${meta(T('selected-size','Selected size'),safe(i.selected_size))}
      <div><dt>${H('body-color','Body colour')}</dt><dd>${color(appearance.body_hex)}</dd></div>
      ${appearance.display_swatch?`<div><dt>${H('display-color','Menu swatch (display only)')}</dt><dd>${color(appearance.display_swatch.hex)}${appearance.display_swatch.name?` · ${esc(safe(appearance.display_swatch.name))}`:''}</dd></div>`:''}
      ${supplier?`<div><dt>${H('supplier-code','Supplier colour article')}</dt><dd>${esc(safe(supplier.code)||notRecorded())}${supplier.name?` · ${esc(safe(supplier.name))}`:''}${supplier.supplier?` · ${esc(safe(supplier.supplier))}`:''}</dd></div>`:''}
      ${appearance.colorway_name?meta(T('colorway','Colour variant'),safe(appearance.colorway_name)):''}
    </dl>
    ${appearance.has_detail_visual===true?`<p class="cmp-muted">${H('detail-visual','The source has separate part appearance settings. Review the original file for the full details.')}</p>`:''}
    <h5>${H('size-breakdown','Size breakdown')}</h5>${sizes}
    <div class="cmp-price"><div><span class="cmp-muted">${H('source-price','Source price only')}</span><strong>${esc(state)}</strong></div><div>${amount}</div></div>
    ${price.includes_print===true?`<p class="cmp-muted">${H('includes-print','Printing is included in the product amount.')}</p>`:''}
    ${numeric(price.problems_count)&&price.problems_count>0||numeric(price.warnings_count)&&price.warnings_count>0?`<p class="cmp-warning">${H('review-count','Source messages: problems {problems}, warnings {warnings}. Review the original materials.',{problems:num(price.problems_count),warnings:num(price.warnings_count)})}</p>`:''}
    <details class="cmp-details"><summary>${H('source-refs','Source references')}</summary><dl class="cmp-meta">
      ${meta(T('line-id','Position ID'),safe(i.source_line_id))}
      ${meta(T('project-id','Project ID'),safe(i.source_project_id))}
      ${meta(T('product-id','Product ID / version'),safe(i.source_product_id)+' / '+num(i.source_product_version))}
      ${meta(T('source-document','Document in source archive (unverified)'),safe(sourceDoc.archive_relative_reference))}
      ${meta(T('pages','Pages'),numeric(sourceDoc.pages?.from)&&numeric(sourceDoc.pages?.to)?num(sourceDoc.pages.from)+'–'+num(sourceDoc.pages.to):notRecorded())}
    </dl></details></article>`
}).join('')

export function renderConstructorPreview(result,sourceLabel){
  const valid=result?.read_only===true&&result?.can_import===false
    &&result?.source_contract==='custom-merch-multi-order-manifest-v1'
    &&result?.source?.instance_label===sourceLabel&&result?.source?.authenticity_verified===false
    &&result?.source?.duplicate_checked===false&&result?.summary?.eskiz_price===null
    &&Array.isArray(result?.items)&&result.items.length>=1&&result.items.length<=10
  if(!valid)throw new Error('invalid_constructor_preview')
  const s=result.summary,source=result.source
  return `<div class="cmp-summary"><div class="cmp-heading"><h3>${H('request','Source request № {number}',{number:num(source.order_id)})}</h3><span class="cmp-pill">${H('not-imported','Not imported')}</span></div>
    <p class="cmp-muted">${H('source-label','Source code')}: <b>${esc(safe(source.instance_label))}</b></p>
    <div class="mi-facts">${stat(T('positions','Positions'),num(s.positions))}${stat(T('quantity','Total quantity'),num(s.quantity))} ${stat(T('source-total','Reported source total'),rub(s.source_reported_total_rub))}${s.source_reported_total_rub===null?stat(T('known-part','Known part'),rub(s.source_known_part_rub))+stat(T('unpriced','Positions without a full calculated price'),num(s.source_unpriced_positions)):''}</div>
    ${s.source_reported_total_rub===null?`<p class="cmp-warning">${H('partial','The total is incomplete: the known amount must not be used as the full price.')}</p>`:''}
    <p class="cmp-muted">${H('commercial-warning','These are reference amounts in Russian rubles, not an Eskiz quotation. Review source authenticity, customer and product mapping, terms and price before any future import.')}</p>
    <details class="cmp-details"><summary>${H('fingerprint','File fingerprint and identity')}</summary><dl class="cmp-meta">
      ${meta('SHA-256',safe(source.sha256))}${meta(T('draft-id','Source draft ID'),safe(source.draft_id))}
      ${meta(T('candidate-id','Candidate request identity'),safe(source.identity_candidate))}
    </dl><p class="cmp-muted">${H('unverified','The fingerprint is not a signature. Origin and duplicates have not been verified.')}</p></details>
    </div>
    <div class="cmp-items">${renderRows(result.items)}</div>`
}

function errorMessage(e){
  const code=e?.data?.code
  if(code==='constructor_manifest_unsupported')return T('error-format','This is not a supported root manifest.json. Extract the manifest from the multi-item archive.')
  if(code==='constructor_manifest_limit'||e?.status===413)return T('error-limit','The manifest exceeds preview limits (up to 4 MiB or supported content limits).')
  if(code==='constructor_manifest_busy'||e?.status===429)return T('error-busy','The preview is busy. Wait a few seconds and try again.')
  if(code==='constructor_manifest_auth_required'||[401,403].includes(e?.status))return T('error-auth','Sign in as a manager or owner of the organisation.')
  if(code==='constructor_manifest_invalid'){
    const i=safe(e?.data?.field).match(/^items\[(\d{1,2})\]/)
    return i?T('error-position','Position {n} has inconsistent or unsupported data. Check the original file.',{n:num(Number(i[1])+1)}):T('error-invalid','The manifest contains invalid or inconsistent data. Use the original file.')
  }
  if(code==='constructor_manifest_file')return T('error-file','Choose a single JSON manifest file.')
  if(e?.status===404)return T('error-unavailable','Preview is unavailable in this version of Eskiz.')
  return T('error-generic','Could not preview the manifest. Check the connection and try again.')
}

export function mountConstructorPreview(root,{onSaved=()=>{},onConflict=()=>{}}={}){
  if(!root)return
  const form=$('#cmp-form',root),source=$('#cmp-source',root),file=$('#cmp-file',root),run=$('#cmp-preview',root),clear=$('#cmp-clear',root)
  const meta=$('#cmp-file-meta',root),message=$('#cmp-message',root),result=$('#cmp-result',root)
  let busy=false,generation=0
  const chosen=()=>file.files?.[0]
  const validSource=()=>SOURCE.test(source.value.trim())
  const validFile=()=>!!chosen()&&/\.json$/i.test(chosen().name)&&chosen().size>0&&chosen().size<=MAX_FILE
  const setMessage=(value='',error=false)=>{message.textContent=value;message.classList.toggle('bad',error)}
  const invalidate=()=>{
    generation++;result.hidden=true;result.replaceChildren()
    const f=chosen()
    meta.textContent=f?T('file-info','{name} · {size} {unit}',{name:f.name,size:new Intl.NumberFormat(shopLocale(),{maximumFractionDigits:2}).format(f.size/(f.size<1048576?1024:1048576)),unit:f.size<1048576?T('kib','KiB'):T('mib','MiB')}):T('no-file','No file selected.')
    const issue=source.value.trim()&&!validSource()?T('error-source','Use a distinct lowercase code for the source: letters, digits, hyphens and underscores.') : f&&!validFile()?f.size>MAX_FILE?T('error-limit','The manifest exceeds preview limits (up to 4 MiB or supported content limits).'):T('error-file','Choose a single JSON manifest file.'): ''
    setMessage(issue,!!issue)
    source.setAttribute('aria-invalid',String(!!source.value.trim()&&!validSource()))
    file.setAttribute('aria-invalid',String(!!f&&!validFile()))
    run.disabled=busy||!validSource()||!validFile()
  }
  source.addEventListener('input',invalidate)
  source.addEventListener('change',invalidate)
  file.addEventListener('change',invalidate)
  clear.onclick=()=>{source.value='';file.value='';invalidate();source.focus()}
  form.addEventListener('submit',async e=>{
    e.preventDefault()
    if(busy||!validSource()||!validFile())return
    const label=source.value.trim(),f=chosen(),seq=++generation
    busy=true;run.disabled=true;run.textContent=T('reading','Checking file…');result.hidden=true;result.replaceChildren();setMessage('')
    const data=new FormData();data.append('file',f)
    const current=()=>root.isConnected&&generation===seq
    try{
      const payload=await api.req('POST','/api/integrations/constructor/'+encodeURIComponent(label)+'/manifest-preview',data)
      if(!current())return
      result.innerHTML=renderConstructorPreview(payload,label)
      result.insertAdjacentHTML('beforeend',`<section class="cmp-save"><p class="cmp-muted">${H('intake-save-help','Save the reviewed file in the incoming queue for later processing. This creates neither an order nor an approval.')}</p><button class="btn primary" type="button" id="cmp-queue-save">${H('intake-save','Save request for processing')}</button><p class="cmp-message" role="status" id="cmp-save-message" aria-live="polite"></p></section>`)
      result.hidden=false
      setMessage(T('ready','Preview ready. Nothing has been imported.'))
      const saveButton=$('#cmp-queue-save',root),saveMessage=$('#cmp-save-message',root)
      saveButton.onclick=async()=>{
        if(busy||!current()||!validSource()||!validFile())return
        const expected=payload.source?.sha256
        if(typeof expected!=='string'||!/^[a-f0-9]{64}$/.test(expected))return
        busy=true;run.disabled=true;source.disabled=true;file.disabled=true;clear.disabled=true;saveButton.disabled=true
        saveMessage.textContent=T('intake-saving-request','Saving incoming request…');saveMessage.classList.remove('bad')
        let saved=false
        try{
          const body=new FormData();body.append('file',f);body.append('expected_sha256',expected);body.append('confirm','true')
          const response=await api.req('POST','/api/integrations/constructor/'+encodeURIComponent(label)+'/intake',body)
          if(!current())return
          const record=response?.request
          if(!(response?.actual_order_created===false&&record?.eskiz_order_id===null||response?.replayed===true&&response.actual_order_created===true&&record?.state==='linked')||record?.source_label!==label||
            record?.source_order_id!==payload.source.order_id||record?.source_sha256!==expected||
            typeof record?.uid!=='string'||!/^[a-f0-9-]{36}$/i.test(record.uid))throw new Error('invalid_intake_response')
          saved=true
          saveMessage.textContent=record.state==='linked'?T('intake-linked-replay','Already linked to an order. No duplicate was created.'):response.replayed===true?T('intake-already','This exact file is already saved. No duplicate or order was created.'):T('intake-saved','Saved as an incoming request. No order has been created.')
          onSaved(record.uid)
        }catch(error){
          if(!current())return
          const code=error?.data?.code
          const existing=error?.data?.details?.existing_uid
          saveMessage.classList.add('bad')
          if(code==='constructor_intake_conflict'){
            saveMessage.textContent=T('intake-conflict','A different file is already recorded for this source and request number. The original is unchanged; review it before continuing.')
            if(typeof existing==='string'&&/^[a-f0-9-]{36}$/i.test(existing))onConflict(existing)
          }else if(code==='constructor_intake_source_changed')saveMessage.textContent=T('intake-source-changed','The file no longer matches the preview. Preview it again before saving.')
          else if(code==='constructor_intake_capacity')saveMessage.textContent=T('intake-capacity','The incoming queue is full. Existing originals have not been deleted.')
          else saveMessage.textContent=errorMessage(error)
        }finally{
          busy=false
          if(root.isConnected){source.disabled=file.disabled=clear.disabled=false;run.disabled=!validSource()||!validFile();if(saveButton.isConnected)saveButton.disabled=saved}
        }
      }
    }catch(error){if(current())setMessage(errorMessage(error),true)}
    finally{
      busy=false
      if(root.isConnected){run.disabled=!validSource()||!validFile();run.textContent=T('preview','Preview request')}
    }
  })
}
