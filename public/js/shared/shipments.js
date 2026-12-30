/* Hallmark · pre-emit critique: P4 H4 E4 S5 R5 V4 · component: shipment ledger · design-system: design.md */
import { t, th, localizeErrorMessage } from '../i18n.js'
import { api, esc, fmtDate, fmtTime } from '../core.js'

const kinds = { parcel:'Parcel',pickup:'Customer pickup',local_delivery:'Local delivery',legacy_unspecified:'Legacy record — method unconfirmed' }
let owner, states = new Map(), sequence = 0
const emptyDraft = () => ({kind:'parcel',carrier:'',tracking_number:'',note:'',dispatched_on:'',reason:''})
const field = (label,name,value='',extra='') => `<label class="field">${esc(label)}<input class="input" name="${name}" value="${esc(value)}" ${extra}></label>`
const kindLabel = kind => t('shared-extra.shipments.kind-'+kind,kinds[kind] || 'Shipment')
const dateLabel = value => [fmtDate(value),fmtTime(value)].filter(Boolean).join(' ')
const summary = r => `${kindLabel(r.kind)} · ${r.carrier || t("shared-extra.shipments.method-missing","Method not recorded")} · ${r.tracking_number || t("shared-extra.shipments.no-reference","No reference")}`
function requestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes=globalThis.crypto.getRandomValues(new Uint8Array(24))
    return 'shipment-'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
  }
  throw new Error(t("shared-extra.shipments.secure","This browser cannot create a secure save reference. Use a current browser over HTTPS or localhost; your draft is kept."))
}

export function shipmentRows(data) {
  return data.records.length ? `<div class="shipment-list">${data.records.map(r => `<article class="shipment-row">
    <div class="shipment-heading"><strong>${esc(summary(r))}</strong><span class="tag ${r.status === 'void' ? '' : r.dispatched_on ? 'green' : ''}">${r.status === 'void' ? t("shared-extra.shipments.voided","Voided") : r.dispatched_on ? t("shared-extra.shipments.dispatched","Dispatch recorded") : t("shared-extra.shipments.reference","Reference recorded")}</span></div>
    <p class="dim">${r.job_id ? th("shared-extra.shipments.job","Job #{id}",{id:r.job_id}) : th("shared-extra.shipments.order-record","Order-level record — no job assigned")}${r.created_at ? ` · ${th("shared-extra.shipments.recorded","recorded {date}",{date:dateLabel(r.created_at)})}` : ` · ${th("shared-extra.shipments.unknown-date-text","original date unknown")}`}${r.created_by ? ` ${th("shared-extra.shipments.by","by {name}",{name:r.created_by})}` : ''}${r.dispatched_on ? ` · ${th("shared-extra.shipments.dispatched-on","dispatched / collected {date}",{date:fmtDate(r.dispatched_on)})}` : ''}</p>
    ${r.note ? `<p>${esc(r.note)}</p>` : ''}${r.kind === 'legacy_unspecified' ? `<p class="dim">${th("shared-extra.shipments.legacy","Imported from the previous tracking records. Matching entries may describe the same parcel; review them before counting shipments.")}</p>` : ''}
    ${r.shipping_address ? `<details><summary>${th("shared-extra.shipments.address","Dispatch address")}</summary><p class="shipment-address">${esc(r.shipping_address)}</p></details>` : ''}
    ${r.history?.length ? `<details><summary>${th("shared-extra.shipments.history","Record history ({count})",{count:r.history.length})}</summary>${r.history.map(h => `<p>${esc(dateLabel(h.created_at))} · ${esc(h.actor)} · ${esc(['create','record','correct','void','import'].includes(h.action)?t('shared-extra.shipments.action-'+h.action,h.action):h.action)}${h.reason ? ' · '+esc(h.reason) : ''}${h.before ? `<br>${th("shared-extra.shipments.before","Before:")} ${esc(summary(h.before))}` : ''}<br>${th("shared-extra.shipments.after","After:")} ${esc(summary(h.after))}${h.after.status === 'void' ? ` · ${th("shared-extra.shipments.voided-small","voided")}` : ''}</p>`).join('')}</details>` : ''}
    ${r.can_correct && r.status !== 'void' ? `<button class="btn ghost" type="button" data-correct-shipment="${r.id}">${th("shared-extra.shipments.correct","Correct record")}</button>` : ''}
  </article>`).join('')}</div>` : `<p class="dim">${th("shared-extra.shipments.empty","No shipment recorded. Add each parcel, pickup or local delivery below.")}</p>`
}

// Drafts and ambiguous retries stay with their order/job for this signed-in browser session.
// A reload can lose unsent drafts; committed records and request receipts stay on the server.
export async function mountShipments(element, options) {
  if (!element) return
  if (owner !== window.__me) { owner=window.__me; states=new Map() }
  const who=owner, mount=++sequence
  let state=states.get(options.key)
  if (!state) { state={drafts:new Map(),mode:'new',pending:null,busy:false,message:'',error:false,data:null}; states.set(options.key,state) }
  state.mount=mount
  const current=()=>element.isConnected && owner===who && state.mount===mount
  const draft=()=>({...emptyDraft(),...state.drafts.get(state.mode)})
  const capture=()=>{
    const form=element.querySelector('[data-shipment-form]')
    if (!form || state.pending) return
    state.drafts.set(state.mode,Object.fromEntries(new FormData(form)))
  }
  const refresh=async()=>{
    capture()
    const request=state.loadSeq=(state.loadSeq || 0)+1
    try {
      const data=await options.load()
      if (!current() || request!==state.loadSeq) return
      capture()
      state.data=data; render()
    } catch(e) {
      if (!current() || request!==state.loadSeq) return
      state.message=e.message;state.error=true
      if (state.data) render()
      else element.innerHTML='<p role="alert">'+esc(localizeErrorMessage(e.message))+`</p><button class="btn ghost" type="button" data-retry-load>${th("shared-extra.shipments.retry-load","Retry loading")}</button>`
      const retry=element.querySelector('[data-retry-load]'); if (retry) retry.onclick=refresh
    }
  }
  state.notify=(reset=false)=>{ if (current()) { if(reset) render(); return refresh() } }
  function render() {
    if (!current()) return
    const data=state.data, d=draft(), editing=state.mode==='new' ? null : data.records.find(r=>String(r.id)===state.mode)
    const scopes=data.scopes || [], editable=scopes.filter(s=>s.can_record)
    const selected=scopes.find(s=>s.scope===d.scope) || (editable.length===1 ? editable[0] : null)
    const showForm=!!editing || editable.length>0 || !!state.pending
    const disabled=state.busy || !!state.pending
    element.innerHTML=`<div class="shipment-panel">${shipmentRows(data)}
      <p class="dim">${th("shared-extra.shipments.tracking-help","Recording tracking does not move the order, complete tasks or confirm delivery. Use the carrier’s service for delivery updates.")}</p>
      ${showForm ? `<form data-shipment-form>
        <h3>${editing ? t("shared-extra.shipments.correct-heading","Correct shipment record") : t("shared-extra.shipments.add","Add shipment or pickup")}</h3>
        <fieldset ${disabled?'disabled':''}><div class="shipment-fields">
        ${!editing ? `<label class="field">${th("shared-extra.shipments.job-field","Production job")}<select class="input" name="scope" required ${editable.length===1?`aria-label="${th("shared-extra.shipments.job-field","Production job")}"`:''}><option value="">${th("shared-extra.shipments.choose-job","Choose a job")}</option>${scopes.map(s=>`<option value="${esc(s.scope)}" ${selected?.scope===s.scope?'selected':''} ${s.can_record?'':'disabled'}>${esc(s.title)}${s.can_record?'':' — '+esc(localizeErrorMessage(s.blocked))}</option>`).join('')}</select></label>` : ''}
        <label class="field">${th("shared-extra.shipments.delivery","Delivery method")}<select class="input" name="kind">${Object.entries(kinds).filter(([k])=>k!=='legacy_unspecified'||d.kind===k).map(([k,v])=>`<option value="${k}" ${d.kind===k?'selected':''}>${esc(kindLabel(k))}</option>`).join('')}</select></label>
        ${field(t("shared-extra.shipments.carrier","Carrier / pickup method"),'carrier',d.carrier,'maxlength="60"')}${field(t("shared-extra.shipments.tracking","Tracking / collection reference"),'tracking_number',d.tracking_number,`maxlength="100" ${d.void?'':'required'}`)}
        ${field(t("shared-extra.shipments.date","Dispatch / collection date (optional)"),'dispatched_on',d.dispatched_on,'type="date"')}${field(t("shared-extra.shipments.note","Note (optional)"),'note',d.note,'maxlength="1000"')}
        ${editing ? field(t("shared-extra.shipments.reason","Reason for correction"),'reason',d.reason,'maxlength="500" required')+`<label class="shipment-void"><input type="checkbox" name="void" ${d.void?'checked':''}> ${th("shared-extra.shipments.void-help","Void this record; retain its history")}</label>` : ''}
        </div></fieldset>
        <p class="shipment-feedback ${state.error?'shipment-error':''}" role="${state.error?'alert':'status'}">${esc(state.error?localizeErrorMessage(state.message):state.message)}</p>
        <div class="shipment-actions"><button class="btn" type="submit" ${state.busy?'disabled':''}>${state.busy?t("shared-extra.shipments.saving","Saving…"):state.pending?t("shared-extra.shipments.retry","Retry same save"):editing?t("shared-extra.shipments.save-correction","Save correction"):t("shared-extra.shipments.save","Record shipment")}</button>
        ${!state.pending ? `<button class="btn ghost" type="button" data-refresh-shipping>${th("shared-extra.shipments.refresh","Refresh records")}</button>` : ''}
        ${editing&&!state.pending?`<button class="btn ghost" type="button" data-new-shipment>${th("shared-extra.shipments.new","Back to new shipment")}</button>`:''}</div>
      </form>` : `<p role="status">${esc(scopes.map(s=>localizeErrorMessage(s.blocked)).filter(Boolean).join(' ') || t("shared-extra.shipments.unavailable","No shipping task is available to you."))}</p><button class="btn ghost" type="button" data-refresh-shipping>${th("shared-extra.shipments.refresh","Refresh records")}</button>`}
    </div>`
    const form=element.querySelector('[data-shipment-form]')
    if (form) {
      form.oninput=capture
      form.onchange=event=>{capture();if(event.target?.name==='void') {render();element.querySelector('[name="void"]')?.focus()}}
      form.onsubmit=submit
    }
    element.querySelector('[data-refresh-shipping]')?.addEventListener('click',refresh)
    element.querySelector('[data-new-shipment]')?.addEventListener('click',()=>{capture();state.mode='new';state.message='';render()})
    for (const button of element.querySelectorAll('[data-correct-shipment]')) {
      button.disabled=disabled
      button.onclick=()=>{
        capture(); const r=data.records.find(r=>String(r.id)===button.dataset.correctShipment)
        state.mode=String(r.id)
        if (!state.drafts.has(state.mode)) state.drafts.set(state.mode,{...emptyDraft(),...r,reason:''})
        state.message=t("shared-extra.shipments.previous","The previous entry stays in history.");state.error=false;render()
        element.querySelector('[name="reason"]')?.focus()
      }
    }
  }
  async function submit(event) {
    event.preventDefault()
    if (state.busy || !current()) return
    capture()
    if (!state.pending) {
      const d=draft(), record=state.mode==='new'?null:state.data.records.find(r=>String(r.id)===state.mode)
      const scope=state.data.scopes.find(s=>s.scope===(record?.scope || d.scope))
      // A legacy order-level record may have no editable job scope. Managers correct it in place.
      if (!record && !scope?.can_record) { state.message=t("shared-extra.shipments.choose-available","Choose an available production job.");state.error=true;render();return }
      let token
      try { token=requestId() } catch(e) {state.message=e.message;state.error=true;render();return}
      const body={kind:d.kind,carrier:d.carrier||'',tracking_number:d.tracking_number||'',note:d.note||'',dispatched_on:d.dispatched_on||'',
        request_id:token,shipping_revision:record?.shipping_revision ?? scope.shipping_revision,
        production_revision:scope?.production_revision ?? null,job_id:scope?.job_id ?? null }
      if (record) { body.record_revision=record.revision;body.reason=d.reason||'' }
      state.pending={url:record?`/api/shipping/${record.id}/${d.void?'void':'correct'}`:options.endpoint,body,mode:state.mode}
    }
    state.busy=true;state.message=t("shared-extra.shipments.saving-record","Saving shipment record…");state.error=false;render()
    try {
      await api.post(state.pending.url,state.pending.body)
      const completed=state.pending.mode
      state.pending=null;state.busy=false;state.drafts.delete(completed);state.mode='new';state.message=t("shared-extra.shipments.saved","Shipment record saved.");state.error=false
      await state.notify?.(true)
      if (current()) options.onChange?.()
    } catch(e) {
      state.busy=false;state.error=true
      if (e.status>=400 && e.status<500) { state.pending=null;state.message=localizeErrorMessage(e.message)+' '+t("shared-extra.shipments.draft"," Your draft is kept. Refresh records before retrying.") }
      else state.message=t("shared-extra.shipments.unknown","Save outcome unknown. Retry the same save to check its recorded result. ")+' '+localizeErrorMessage(e.message)
      if (current()) render()
      else state.notify?.()
    }
  }
  element.innerHTML=`<p role="status">${th("shared-extra.shipments.loading","Loading shipment records…")}</p>`
  if (options.initial) { state.data=options.initial;render() }
  else await refresh()
}
