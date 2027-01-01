import {mountIssuedUpd} from '../../custom-workspace/issued-upd.js'
import {mountPaykeeperLinks} from '../../custom-workspace/paykeeper-links.js'
import {mountPrimaryDocumentDrafts} from '../../custom-workspace/primary-document-drafts.js'
import {mountOwnerPriceProposals} from './order-price-proposals.js'
import {mountOrderResponsibility} from './company-order-access.js'
import {mountContactChannels} from './contact-channels.js'
import {openOrderEstimateDraft,draftT} from './order-estimate-draft.js'
import {orderHandlingPlaceholder,mountOrderHandling} from './order-handling-units.js'
import {icon,  api, $, esc, fmtDate, fmtTime, shopLocale, shopNumber, setPage, routeToken, routeIsCurrent, announce } from '../core.js'
import { t, th } from '../i18n.js'
import { specRevisionsPlaceholder, mountSpecRevisions } from './spec-revisions.js'
import { orderIdentityPlaceholder, mountOrderIdentity } from './order-identity.js'
import { orderTrackingPlaceholder, mountOrderTracking } from './order-tracking.js'
import {pickupProofPlaceholder,mountPickupProof} from './pickup-proof.js'
import {openJobLineEditor,jobLineT} from './job-line-editor.js'
import {actualItems,shouldReviewExact,collectOrderEvidence,chooseOrderNext,renderEnhancedNext} from './order-next.js'

// Order view over existing records. Reviewed creation and editing use canonical endpoints,
// not independent local pricing, allocation or status records.
const T = (key, fallback, vars) => t('order-workspace.' + key, fallback, vars)
const H = (key, fallback, vars) => th('order-workspace.' + key, fallback, vars)
const tabs = [
  ['overview', 'Overview'], ['items', 'Items & artwork'], ['revisions', 'Specification versions'], ['production', 'Production'],
  ['purchasing', 'Supply'], ['finance', 'Finance'], ['documents', 'Documents & history'],
]
const stageKeys = Object.freeze({new:['board.newStage','New'],art_approval:['board.approvalStage','Art approval'],prepress:['board.prepressStage','Prepress'],production:['board.productionStage','Production'],qc:['board.qcStage','Quality control'],shipping:['board.shippingStage','Shipping'],complete:['board.completeStage','Complete']})
const methodKeys = Object.freeze({'Screen Print':'board.press','Screen printing':'board.press','DTF':'board.dtf','DTF Transfer':'board.dtf','Embroidery':'board.embroidery','UV DTF':'board.uvdtf','Vinyl':'board.vinyl','Patch':'board.patch','Laser':'board.laser','Promo':'board.promo'})
const statusKeys = Object.freeze({active:'Active',draft:'Draft',sent:'Sent',approved:'Approved',rejected:'Changes requested',pending:'Pending',done:'Done',skipped:'Skipped',paid:'Paid',partial:'Partial',unpaid:'Unpaid',void:'Voided',overdue:'Overdue',cancelled:'Cancelled',complete:'Complete',completed:'Complete',placed:'Placed',ordered:'Ordered',received:'Received',closed:'Closed',shipped:'Shipped',dispatched:'Dispatched',delivered:'Delivered',collection:'Collection',pickup:'Pickup',revoked:'Revoked',released:'Released',recorded:'Recorded',not_released:'Not released',declined:'Declined',accepted:'Accepted',open:'Open',in_progress:'In progress',short_closed:'Short-closed',partially_received:'Partially received',ready:'Ready'})
const value = x => x === null || x === undefined || x === '' ? T('unknown','Not recorded') : String(x)
const idNum = x => typeof x === 'number' && Number.isSafeInteger(x) && x > 0 ? x : typeof x === 'string' && /^[1-9]\d*$/.test(x) && Number.isSafeInteger(Number(x)) ? Number(x) : null
const arr = x => Array.isArray(x) ? x : []
const num = x => typeof x === 'number' && Number.isFinite(x) ? x : null
const count = x => num(x) === null ? T('unknown','Not recorded') : shopNumber(x)
const date = x => x ? fmtDate(x) : T('unknown','Not recorded')
const stage = x => Object.hasOwn(stageKeys,x) ? t(...stageKeys[x]) : value(x)
const method = x => Object.hasOwn(methodKeys,x) ? t(methodKeys[x],x) : value(x)
const status = x => Object.hasOwn(statusKeys,x) ? T('status.'+x,statusKeys[x]) : value(x)
const color = x => ['approved','done','complete','completed','paid','received','released','delivered'].includes(x) ? 'good' : ['rejected','overdue','revoked','cancelled','void'].includes(x) ? 'bad' : ['sent','pending','partial','unpaid','ordered','placed'].includes(x) ? 'warn' : 'neutral'
const pill = (text,tone='neutral') => `<span class="ow-pill ow-${tone}">${esc(text)}</span>`
const empty = text => `<div class="ow-empty">${esc(text)}</div>`
const card = (title, body, actions='') => `<section class="ow-card"><div class="ow-card-head"><h3>${esc(title)}</h3>${actions ? `<div class="ow-actions">${actions}</div>` : ''}</div>${body}</section>`
const info = (label,text) => `<div class="ow-info"><dt>${esc(label)}</dt><dd>${esc(text)}</dd></div>`
const heading = (title,description) => `<div class="ow-panel-heading"><h2>${esc(title)}</h2><p>${esc(description)}</p></div>`
const metric = (label, text, hint='') => `<div class="ow-metric"><span>${esc(label)}</span><strong>${esc(text)}</strong>${hint ? `<small>${esc(hint)}</small>` : ''}</div>`
const link = (href,label,major=false) => href ? `<a class="btn ${major?'':'ghost'} ow-link" href="${esc(href)}">${esc(label)} ${icon('arrow-up-right')}</a>` : ''
const recordLink = (prefix,id) => idNum(id) ? `#/${prefix}/${idNum(id)}` : ''
// Never accept a raw href from a record: only allow the exact same-origin link for the known id.
const permittedLink = (candidate,expected) => typeof candidate === 'string' && candidate === expected ? expected : ''
function moneyText(amount,currency) {
  if (num(amount) === null || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return T('unknown','Not recorded')
  try { return new Intl.NumberFormat(shopLocale(),{style:'currency',currency}).format(amount) } catch { return T('unknown','Not recorded') }
}
function countLabel(array, explicitCount) { return num(explicitCount) !== null ? count(explicitCount) : Array.isArray(array) ? count(array.length) : T('unknown','Not recorded') }
function selectedProof(artwork) {
  const proofs=arr(artwork?.proofs)
  // The endpoint may return a bounded newest-first list; choose the largest recorded version.
  return [...proofs].sort((a,b)=>(num(b.version)??0)-(num(a.version)??0))[0] || null
}
const arrayHasExact=d=>arr(d.items).some(i=>i.source==='job_lines'&&idNum(i.catalog_variant_id))
function taskProgress(tasks) {
  if (!tasks?.enrolled || num(tasks.total) === null || tasks.total <= 0) return null
  const done=tasks.by_status&&typeof tasks.by_status==='object'?num(tasks.by_status.done??0):null, skipped=tasks.by_status&&typeof tasks.by_status==='object'?num(tasks.by_status.skipped??0):null
  if (done===null || skipped===null || done<0 || skipped<0 || done+skipped>tasks.total) return null
  return {total:tasks.total,done,skipped,resolved:done+skipped}
}
function workspaceLinks(d) {
  const c=d.capabilities||{}, job=idNum(d.job?.id), estimate=idNum(d.estimate?.id), contact=idNum(d.contact?.id), l=d.links||{}
  return {
    job:job&&c.sales===true ? permittedLink(l.job,recordLink('jobs',job)) : '',
    estimate:estimate&&c.sales===true ? permittedLink(l.estimate,recordLink('estimates',estimate)) : '',
    production:job&&c.production===true ? permittedLink(l.production,recordLink('production/jobs',job)) : '',
    mockup:job&&c.sales===true&&permittedLink(l.artwork,recordLink('jobs',job)) ? recordLink('jobs',job)+'/mockup' : '',
    receiving:job&&c.purchasing===true&&permittedLink(l.purchasing,'#/purchasing')&&permittedLink(l.production,recordLink('production/jobs',job)) ? recordLink('production/jobs',job)+'?receiving=1' : '',
    shipping:job&&c.production===true&&permittedLink(l.production,recordLink('production/jobs',job)) ? recordLink('production/jobs',job)+'?shipping=1' : '',
    contact:contact&&c.sales===true ? permittedLink(l.contact,recordLink('contacts',contact)) : '',
    costing:job&&c.finance===true&&permittedLink(l.job,recordLink('jobs',job)) ? recordLink('costing/jobs',job) : '',
    manifest:'',
    packingSlip:job&&c.documents===true ? permittedLink(l.packing_slip,`/api/jobs/${job}/packing-slip.pdf`) || permittedLink(l.packing_slip,`/api/jobs/${job}/packing-slip`) : '',
  }
}
function linkedOrders(d) {
  if (d.capabilities?.sales!==true&&d.capabilities?.production!==true) return ''
  const jobs=arr(d.linked_jobs).filter(j=>idNum(j.id))
  if (!jobs.length) return d.kind==='estimate' ? empty(T('noLinkedJobs','No production jobs linked to this estimate yet.')) : ''
  return `<div class="ow-list">${jobs.map(j=>`<div class="ow-list-row"><div><strong>${esc(value(j.job_number))}</strong><p>${esc(value(j.title))}</p></div>${pill(stage(j.stage))}${link(recordLink('work-order/job',j.id),T('openWorkspace','Open workspace'))}</div>`).join('')}</div>`
}
// A suggested screen, not an inferred permission to release production or approve a specification.
function nextAction(d,L) {
  const c=d.capabilities||{},j=d.job,e=d.estimate
  const tab=(name)=>recordLink('work-order/'+d.kind,d.id)+'?tab='+name
  let href='', label='', hint=''
  if(j&&j.status==='active'&&c.sales===true&&['new','art_approval','prepress'].includes(j.stage)&&L.job&&!actualItems(d)){
    href=tab('items');label=T('next.items','Fill order items');hint=T('next.itemsHint','No actual production item quantity is recorded. Enter or review the items; a referenced estimate is not a production plan.')
  } else if(j&&c.sales===true&&['new','art_approval','prepress'].includes(j.stage)&&L.job) {
    href=tab('revisions');label=T('nextSpec','Open specification versions')
    hint=T('nextSpecHint','Review the specification and record a version when the order details are ready. Recording a draft does not approve the order.')
  } else if(j?.stage==='complete'&&c.documents===true) {
    href=tab('documents');label=T('nextDocuments','View documents and history')
    hint=T('nextDocumentsHint','Review recorded shipments and order history.')
  } else if(j?.stage==='shipping'&&L.shipping) {
    href=L.shipping;label=T('openShipping','Open shipping')
    hint=T('nextShippingHint','Review the current shipment and delivery information.')
  } else if(L.production) {
    href=L.production;label=T('openProduction','Open production')
    hint=T('nextProductionHint','Check the production route, tasks and readiness before making changes.')
  } else if(e&&L.estimate) {
    href=L.estimate;label=T('openEstimate','Open estimate')
    hint=T('nextEstimateHint','Review the estimate and its current status before continuing.')
  } else if(L.job) {
    href=L.job;label=T('nextEdit','Open order details')
    hint=T('nextReviewHint','Review the recorded order details.')
  }
  return `<section class="ow-card ow-next-card" data-ow-next><div class="ow-next-copy"><h3>${H('nextActions','Suggested next step')}</h3><p class="ow-muted">${href?esc(hint):H('nextUnavailable','No next action is available from this workspace.')}</p></div>${href?`<div class="ow-action-grid ow-next">${link(href,label,true)}</div>`:''}</section>`
}
const fold=(key,title,body,hint='')=>body?`<details class="ow-secondary" data-ow-fold="${key}"><summary><span class="ow-secondary-title">${esc(title)}</span><span class="ow-secondary-state" data-ow-fold-state aria-live="polite">${esc(hint||T('checkingDetails','Checking records…'))}</span></summary><div class="ow-secondary-body">${body}</div></details>`:''
function overview(d,L) {
  const c=d.capabilities||{}, j=d.job, e=c.sales===true?d.estimate:null, art=c.production===true||c.sales===true?d.artwork:null, proof=selectedProof(art), tasks=c.production===true?d.tasks:null, po=c.purchasing===true?d.purchasing:null
  const pieces=num(j?.pieces), progress=taskProgress(tasks)
  return `<h2 class="sr-only">${H('overview','Overview')}</h2>
    ${nextAction(d,L)}
    ${d.constructor_source&&/^[0-9a-f-]{36}$/i.test(d.constructor_source.intake_uid)?card(T('constructorSource','Constructor source'),`<p>${esc(d.constructor_source.source_label)} · № ${esc(String(d.constructor_source.source_order_id))}</p><a class="btn ghost" href="#/move-in?intake=${encodeURIComponent(d.constructor_source.intake_uid)}">${H('constructorOpen','Open immutable request')}</a>`):''}
    <section class="ow-state-summary" aria-labelledby="ow-state-title"><h3 id="ow-state-title">${H('orderState','Order status at a glance')}</h3><div class="ow-metrics ow-summary-metrics">
      ${c.finance===true&&d.finance?metric(T('estimateTotal','Estimate total'),moneyText(d.finance.estimate_total,d.finance.currency)):''}
      ${metric(T('pieces','Pieces'),pieces===null?T('unknown','Not recorded'):count(pieces),T('recordedQuantity','Recorded order quantity'))}
      ${metric(T('artApproval','Artwork approval'),art?proof?status(proof.status):T('noProof','No proof yet'):T('unknown','Not recorded'))}
      ${arrayHasExact(d)&&!tasks?.enrolled?'':metric(T('templateTasks','Template tasks'),progress?T('resolvedCount','{resolved} / {total} resolved',{resolved:count(progress.resolved),total:count(progress.total)}):tasks?.enrolled===false?T('templateNotEnrolled','No task template assigned'):T('unknown','Not recorded'))}
      ${c.purchasing===true?metric(T('receiving','Receiving'),po?.total===0?T('noPurchase','No purchases recorded'):po?T('receivedCount','{received} / {ordered} received',{received:count(po.received),ordered:count(po.ordered)}):T('unknown','Not recorded'),T('recordedReceiving','Recorded quantities, not live stock')):''}
    </div></section>
    ${d.kind==='job'&&c.finance===true?'<section class="ow-card" data-legacy-paykeeper hidden style="display:none"></section>':''}
    ${fold('details',T('orderDetails','Order details'),`<dl class="ow-details">${info(T('method','Decoration method'),method(j?.decoration))}${info(T('garment','Garment'),value(j?.garment))}${info(T('quantities','Quantity breakdown'),value(j?.quantities))}${info(T('status','Status'),j?status(j.status):e?status(e.status):T('unknown','Not recorded'))}${info(T('estimate','Estimate'),e?value(e.estimate_number):T('unknown','Not recorded'))}</dl>`,[j?.decoration?method(j.decoration):'',j?.quantities].filter(Boolean).join(' · ')||T('showDetails','Show details'))}
    ${fold('handling',t('handling.orderUnits','Order containers'),orderHandlingPlaceholder(d))}
    ${fold('tracking',t('order-workspace.tracking.title','Client order status'),orderTrackingPlaceholder(d))}
    ${fold('pickup',t('pickup-proof.title','Verified customer collection'),pickupProofPlaceholder(d))}
    ${d.kind==='estimate'?card(T('linkedJobs','Linked production jobs'),linkedOrders(d)):''}`
}
function items(d,L) {
  const c=d.capabilities||{}, data=arr(d.items), art=d.artwork
  const sizes = line => line?.sizes&&typeof line.sizes==='object'&&!Array.isArray(line.sizes)?Object.entries(line.sizes).filter(([,n])=>num(n)!==null).map(([s,n])=>`${s}: ${count(n)}`).join(' · '):''
  const rows=data.map(i=>`<div class="ow-list-row ow-item"><div><strong>${esc(value(i.description||i.garment))}</strong>${i.garment&&i.garment!==i.description?`<p>${esc(i.garment)}</p>`:''}${sizes(i)?`<p class="ow-size-list">${esc(sizes(i))}</p>`:''}${i.sku||i.color||i.garment_color||i.decoration||i.style?`<p>${[i.sku?'SKU: '+i.sku:'',i.style,i.color,i.garment_color&&i.garment_color!==i.color?i.garment_color:'',i.decoration?method(i.decoration):''].filter(Boolean).map(esc).join(' · ')}</p>`:''}${i.detail?`<p>${esc(i.detail)}</p>`:''}<small>${esc(i.source==='job_lines'?T('fromJob','Job record'):i.source==='job_legacy'?T('legacyItem','Legacy job record'):i.source==='estimate_reference'?T('estimateReference','Estimate reference only — not a production plan'):i.source==='estimate'?T('fromEstimate','Estimate record'):value(i.source))}</small></div><div class="ow-row-total"><span>${H('quantity','Quantity')}</span><strong>${esc(count(i.qty))}</strong></div></div>`).join('')
  const proofRows=arr(art?.proofs).map(p=>`<div class="ow-list-row"><div><strong>${H('proofVersion','Proof v{version}',{version:value(p.version)})}</strong><p>${esc(value(p.original_name))}</p><small>${esc(date(p.created_at))}</small></div>${pill(status(p.status),color(p.status))}</div>`).join('')
  const fileRows=arr(art?.files).map(f=>`<div class="ow-list-row"><div><strong>${esc(value(f.original_name))}</strong><p>${esc(f.role==='source'?T('original','Original artwork'):f.role==='production'?T('productionFile','Production file'):value(f.role))}${f.mime?' · '+esc(f.mime):''}</p></div><small>${esc(date(f.created_at))}</small></div>`).join('')
  return `${heading(T('items','Items & artwork'),T('itemsIntro','Item lines come from the linked record. Artwork approval is separate from the staff technical review.'))}
    ${card(T('itemLines','Item lines'),rows?`${data.some(i=>i.source==='estimate_reference')?`<p class="ow-notice">${H('referenceNotice','These are linked estimate lines only. The production quantity and item breakdown have not been recorded on this job.')}</p>`:''}<div class="ow-list">${rows}</div>`:empty(T('noItems','No item lines recorded.')),d.kind==='job'&&c.sales===true?`<button class="btn primary" type="button" id="ow-edit-lines">${esc(jobLineT('edit'))}</button>${data.some(i=>i.source==='job_lines')?` <button type="button" class="btn ghost" data-ow-review-spec>${H('reviewSpecNext','Next: prepare specification')}</button>`:''}`:'')}
    ${art&&(c.production===true||c.sales===true)?`<div class="ow-grid">${card(T('proofs','Customer proofs'),proofRows?`<div class="ow-list">${proofRows}</div>`:empty(T('noProof','No proof yet')),link(L.mockup,T('openMockup','Prepare mockup')))}${c.production===true?card(T('technicalReview','Technical review'),`<p class="ow-muted">${H('releaseNote','A recorded release is not a current readiness check. Open production to verify the latest proof and files.')}</p><dl class="ow-details">${info(T('releaseRecord','Release record'),art.release?status(art.release.status):T('unknown','Not recorded'))}${info(T('reviewDate','Review date'),art.release?date(art.release.created_at):T('unknown','Not recorded'))}</dl>${fileRows?`<div class="ow-list">${fileRows}</div>`:empty(T('noFiles','No production/source files recorded.'))}`,link(L.production,T('reviewFiles','Review files'))+link(L.manifest,T('manifest','Production manifest'))):''}</div>`:empty(T('openJobForArt','Open a linked production job to inspect its artwork and technical files.'))}
    ${d.kind==='estimate'?card(T('linkedJobs','Linked production jobs'),linkedOrders(d)):''}`
}
function production(d,L) {
  const a=d.tasks, progress=taskProgress(a), list=arr(a?.rows)
  const rows=list.map(task=>`<div class="ow-list-row"><div><strong>${esc(value(task.title))}</strong><p>${esc(value(task.department))} · ${esc(stage(task.stage))}</p></div>${pill(status(task.status),color(task.status))}</div>`).join('')
  return `${heading(T('production','Production'),T('productionIntro','The live production route and recorded task states. Completion and skipping are recorded separately.'))}
    ${card(T('templateTasks','Template tasks'),a?.enrolled?`<div class="ow-progress-row"><strong>${progress?H('resolvedCount','{resolved} / {total} resolved',{resolved:count(progress.resolved),total:count(progress.total)}):H('unknown','Not recorded')}</strong>${progress?`<progress value="${progress.resolved}" max="${progress.total}" aria-label="${H('taskProgress','Production tasks')}"></progress><p class="ow-muted">${H('doneSkipped','Done: {done} · Skipped: {skipped}',{done:count(progress.done),skipped:count(progress.skipped)})}</p>`:''}</div>${rows?`<div class="ow-list">${rows}</div>${num(a.total)!==null&&list.length<a.total?`<p class="ow-muted">${H('shownRows','Showing {shown} of {total} records.',{shown:count(list.length),total:count(a.total)})}</p>`:''}`:empty(T('noTasks','No task rows recorded.'))}`:empty(a?.enrolled===false?T('templateNotEnrolledHint','No task template is assigned. Existing material and execution routes are separate; review the order requirements below.'):T('openLinkedJob','Open a linked production job for these records.')),link(L.production,T('openProduction','Open production'),true))}
    ${d.kind==='job'&&idNum(d.job?.id)?card(t('production-demands.title','Production demands'),`<p class="ow-muted">${esc(t('production-demands.intro','Demand is separate from stock movements and production execution.'))}</p>`,link('#/production-demands/job/'+idNum(d.job.id),t('production-demands.job','Job demands'),true)):''}
    ${d.kind==='estimate'?card(T('linkedJobs','Linked production jobs'),linkedOrders(d)):''}`
}
function purchasing(d,L) {
  const po=d.purchasing, list=arr(po?.rows)
  const body=list.map(o=>`<div class="ow-list-row"><div><strong>${esc(value(o.po_number))}</strong><p>${esc(value(o.supplier))}</p></div>${pill(status(o.status),color(o.status))}<div class="ow-row-total"><span>${H('receivedOrdered','Received / ordered')}</span><strong>${esc(count(o.received))} / ${esc(count(o.ordered))}</strong></div></div>`).join('')
  return `${heading(T('purchasing','Supply'),T('purchasingIntro','Recorded purchase orders and receiving counts; these are not a live warehouse balance, reservation or supplier promise.'))}
    ${card(T('purchaseOrders','Purchase orders'),po?`<div class="ow-metrics">${metric(T('purchaseOrders','Purchase orders'),count(po.total))}${metric(T('ordered','Ordered'),count(po.ordered))}${metric(T('received','Received'),count(po.received))}</div><p class="ow-muted">${H('purchaseTotals','Quantities exclude cancelled purchase orders and may include unconfirmed orders.')}</p>${body?`<div class="ow-list">${body}</div>`:empty(T('noPO','No purchase orders recorded.'))}`:empty(T('openLinkedJob','Open a linked production job for these records.')),link(L.receiving,T('openReceiving','Record receiving'),true))}
    ${d.kind==='estimate'?card(T('linkedJobs','Linked production jobs'),linkedOrders(d)):''}`
}
function finance(d,L) {
  // This guard is deliberately independent of the selected tab. No amounts, invoice IDs or contact
  // links can be rendered if a server response marks finance unavailable, even if fields are present.
  if(d.capabilities?.finance!==true)return ''
  const f=d.finance, invoices=arr(f?.invoices)
  const rows=invoices.map(i=>`<div class="ow-list-row"><div><strong>${esc(value(i.invoice_number))}</strong><p>${H('due','Due')}: ${esc(date(i.due_date))}</p></div>${pill(status(i.status),color(i.status))}<div class="ow-row-total"><span>${H('invoiceTotal','Invoice total')}</span><strong>${esc(moneyText(i.amount_due,f?.currency))}</strong><small>${H('netReceived','Net received')}: ${esc(moneyText(i.amount_paid,f?.currency))}</small>${i.status!=='void'&&num(i.amount_due)!==null&&num(i.amount_paid)!==null?`<small>${H('remaining','Remaining')}: ${esc(moneyText(i.amount_due-i.amount_paid,f?.currency))}</small>`:''}</div>${link(recordLink('invoices',i.id),T('openInvoice','Open invoice'))}</div>`).join('')
  return `${heading(T('finance','Finance'),T('financeIntro','Amounts are the saved estimate and invoice figures. View the original documents before changing prices or recording payment.'))}
   ${d.kind==='job'?'<section class="ow-card" data-owner-price-root hidden></section>':''}
   ${card(T('estimate','Estimate'),`<div class="ow-metrics">${metric(T('estimateTotal','Estimate total'),moneyText(f?.estimate_total,f?.currency))}${metric(T('invoiceCount','Invoices'),f?countLabel(invoices):T('unknown','Not recorded'))}</div>`,(d.kind==='job'&&d.job?.status==='active'&&!d.estimate&&!invoices.length&&arrayHasExact(d)?`<button type="button" class="btn primary" data-ow-estimate-draft>${esc(draftT('title','Prepare draft estimate'))}</button>`:link(L.estimate,T('openEstimate','Open estimate')))+(d.kind==='job'&&d.job?.status==='active'&&!d.estimate&&!invoices.length&&arr(d.items).length&&arr(d.items).every(i=>i.source==='job_lines')?`<a class="btn" href="#/invoices/new?job=${d.job.id}">${esc(T('directInvoice','New invoice'))}</a>`:'')+link(L.costing,T('openCosting','Job costing')))}
   ${card(T('invoices','Invoices'),rows?`<div class="ow-list">${rows}</div>`:empty(f?T('noInvoices','No linked invoices recorded.'):T('unknown','Not recorded')))}`
}
// The API supplies a bounded history in record order. Retain every entry and
// its source, including mirrored production/shipment entries; do not infer
// missing timestamps, completion or a new event from presentation.
function historyTimeline(history) {
  const groups=[]
  const shipmentActions=new Set(['record','correct','void'])
  for(const e of history) {
    const day=date(e.created_at), time=e.created_at?fmtTime(e.created_at):''
    let group=groups.at(-1)
    if(!group||group.day!==day){group={day,rows:[]};groups.push(group)}
    const action=value(e.action), shipmentAction=e.source==='shipment'?action:e.source==='production'&&action.startsWith('shipment.')?action.slice(9):''
    const title=shipmentActions.has(shipmentAction)
      ? t('shared-extra.shipments.action-'+shipmentAction,action)
      : e.source==='production'?t('production.event.'+action,action):action
    const source=e.source==='production'?T('production','Production'):e.source==='shipment'?T('shipmentEvent','Shipment'):e.source?value(e.source):''
    const glyph=e.source==='production'?'factory':e.source==='shipment'?'package':'activity'
    group.rows.push(`<li class="ow-history-event"><span class="ow-history-icon">${icon(glyph)}</span><div class="ow-history-copy"><strong>${esc(title)}</strong><p>${esc(value(e.actor))}${source?' · '+esc(source):''}</p></div>${time?`<span class="ow-history-time">${esc(time)}</span>`:''}</li>`)
  }
  return groups.map(g=>`<section class="ow-history-day"><h4 class="ow-history-date">${esc(g.day)}</h4><ol class="ow-history-list">${g.rows.join('')}</ol></section>`).join('')
}
function documents(d,L) {
  const history=arr(d.events), shipments=arr(d.shipments)
  const shipRows=shipments.map(s=>`<div class="ow-list-row"><div><strong>${esc(value(s.carrier||s.kind))}</strong><p>${esc(value(s.tracking_number))}</p></div>${pill(status(s.status),color(s.status))}<small>${esc(date(s.dispatched_on||s.created_at))}</small></div>`).join('')
  return `${heading(T('documents','Documents & history'),T('documentsIntro','Open the existing files or inspect recorded shipments and order events. Historical entries are retained as recorded.'))}
    <div class="ow-documents-layout"><div class="ow-documents-primary">
      ${d.kind==='job'?'<section class="ow-card" data-legacy-upd hidden style="display:none"></section><section class="ow-card" data-legacy-primary-drafts hidden></section>':''}
      ${L.packingSlip||L.manifest?card(T('documents','Documents & history'),`<div class="ow-action-grid">${link(L.manifest,T('manifest','Production manifest'))}${link(L.packingSlip,T('packingSlip','Packing slip'))}</div>`):''}
      ${card(T('shipments','Shipments'),shipRows?`<div class="ow-list">${shipRows}</div>`:empty(T('noShipments','No shipment records.')),link(L.shipping,T('openShipping','Open shipping')))}
    </div><div class="ow-documents-history">${card(T('history','History'),history.length?`<div class="ow-history">${historyTimeline(history)}</div>`:empty(T('noHistory','No history records returned.')))}</div></div>`
}
function visibleTabs(d) {
  const c=d.capabilities||{}
  return tabs.filter(([key])=>key==='overview'||key==='items'||key==='revisions'&&(d.kind==='job'&&c.production===true||d.kind==='estimate'&&c.sales===true)||key==='production'&&c.production===true||key==='purchasing'&&c.purchasing===true||key==='finance'&&c.finance===true||key==='documents'&&c.documents===true)
}
export function renderOrderWorkspace(d, requested='overview') {
  const c=d.capabilities||{}, j=d.job||null, e=c.sales===true?d.estimate:null, L=workspaceLinks(d), available=visibleTabs(d), active=available.some(([k])=>k===requested)?requested:'overview'
  const number=j?.job_number||e?.estimate_number||T('unknown','Not recorded'), title=j?.title||T('estimateWorkspace','Estimate workspace'), progress=c.production===true?taskProgress(d.tasks):null
  const name=d.contact?.name, company=d.contact?.company
  const customer=[name,company].filter(Boolean).join(' · ') || T('unknown','Not recorded')
  const views={overview,items,revisions:specRevisionsPlaceholder,production,purchasing,finance,documents}
  const warns=arr(d.warnings)
  return `<section class="ow" aria-label="${H('workspace','Order workspace')}">
    <header class="ow-hero"><div class="ow-identity"><div class="ow-overline">${H('workspace','Order workspace')}${j?.job_number?'':` · <span class="mono">${esc(number)}</span>`}</div><h2>${esc(title)}</h2><div class="ow-hero-status">${pill(j?stage(j.stage):status(e?.status))}${j?.rush?pill(T('rush','Rush'),'warn'):''}${progress?pill(T('resolvedCount','{resolved} / {total} resolved',{resolved:count(progress.resolved),total:count(progress.total)}),progress.resolved===progress.total?'good':'neutral'):''}</div>
      <dl class="ow-hero-details">${info(T('customer','Customer'),customer)}${info(T('due','Due'),date(j?.due_date))}${info(T('responsible','Responsible'),value(j?.assigned_to))}${info(T('status','Status'),j?status(j.status):status(e?.status))}</dl>
      <div class="ow-hero-actions">${link(L.job,T('nextEdit','Open order details'))}${L.job?link(L.estimate,T('openEstimate','Open estimate')):''}${link(L.contact,T('openContact','Open customer'))}</div>
      ${L.contact?'<section class="cc-order" data-order-contact-channels></section>':''}
    </div>${j?.job_number?`<div class="ow-hero-right">${orderIdentityPlaceholder(d)}</div>`:''}</header>
    ${warns.length?`<aside class="ow-notice" role="status">${H('partial','Some related records are missing, unavailable or limited. Open the original screens for the full details.')}</aside>`:''}
    <nav class="ow-tabs" role="tablist" aria-label="${H('sections','Workspace sections')}">${available.map(([k,label])=>`<button type="button" class="ow-tab" id="ow-tab-${k}" role="tab" data-ow-tab="${k}" aria-controls="ow-panel-${k}" aria-selected="${k===active}" tabindex="${k===active?'0':'-1'}">${H(k,label)}</button>`).join('')}</nav>
    ${available.map(([key])=>`<div class="ow-panel" role="tabpanel" id="ow-panel-${key}" aria-labelledby="ow-tab-${key}" tabindex="0"${key===active?'':' hidden'}>${views[key](d,L)}</div>`).join('')}
  </section>`
}
function loadStyles(){if(document.getElementById('order-workspace-style'))return;const el=document.createElement('link');el.id='order-workspace-style';el.rel='stylesheet';el.href='/css/order-workspace.css';document.head.appendChild(el)}
let visit=0
export async function orderWorkspaceView(kind,rawId,initialTab) {
  if(!['job','estimate'].includes(kind)||!idNum(rawId)){setPage(T('workspace','Order workspace'));$('#view').innerHTML=`<div class="card card-b ow-loading" role="alert">${H('noAccess','This record does not exist or you do not have access.')}</div>`;return}
  const params=new URLSearchParams(location.hash.split('?')[1]||'')
  const fill=!initialTab&&params.get('fill')==='1'&&kind==='job'&&window.__me?.can_manage===true
  if(params.has('fill')){params.delete('fill');history.replaceState(null,'',location.hash.split('?')[0]+(params.size?'?'+params:''))}
  const id=idNum(rawId), request=++visit, token=routeToken();let hash=location.hash
  const requested=initialTab||params.get('tab')||'overview'
  const current=()=>request===visit&&routeIsCurrent(token)&&location.hash===hash
  loadStyles()
  setPage(T('workspace','Order workspace'),`<button class="btn ghost" id="ow-refresh" type="button">${H('refresh','Refresh')}</button>`,kind==='job'?`<a href="#/board">${H('board','Job board')}</a> /`:`<a href="#/orders">${H('orders','Orders')}</a> /`)
  $('#view').innerHTML=`<div class="card card-b ow-loading" role="status">${H('loading','Loading order workspace…')}</div>`
  let selected=requested
  $('#ow-refresh').disabled=true
  try{
    const d=await api.get(`/api/order-workspace/${kind}/${id}`)
    if(!current())return
    if(d?.kind!==kind||idNum(d?.id)!==id)throw new Error('Invalid workspace identity')
    $('#view').innerHTML=renderOrderWorkspace(d,selected)
    const available=visibleTabs(d).map(([k])=>k);selected=available.includes(selected)?selected:'overview'
    // Keep a copied/reloaded address on the panel the user actually sees. This is local UI
    // state, not a second navigation: replace the current hash without restarting its mounts.
    const reflectTab=key=>{
      if(!current())return
      const p=new URLSearchParams(location.hash.split('?')[1]||'')
      if(key==='overview')p.delete('tab');else p.set('tab',key)
      p.delete('focus') // A tab click is not an explicit focus deep link.
      const next=location.hash.split('?')[0]+(p.size?'?'+p:'')
      if(next!==hash){history.replaceState(null,'',next);hash=location.hash}
    }
    if(requested!==selected||initialTab&&initialTab!==(params.get('tab')||'overview'))reflectTab(selected)
    const root=$('#view').querySelector('.ow');if(d.capabilities?.sales===true&&d.contact?.id){const channelRoot=root.querySelector('[data-order-contact-channels]');if(channelRoot)mountContactChannels(channelRoot,d.contact.id,{compact:true,current})}const buttons=[...root.querySelectorAll('[data-ow-tab]')];mountOrderResponsibility(root.querySelector('.ow-hero-actions'),d,current)
    const revealTab=()=>{const nav=root.querySelector('.ow-tabs'),button=buttons.find(b=>b.dataset.owTab===selected);if(!nav||!button)return;const box=nav.getBoundingClientRect(),item=button.getBoundingClientRect();if(item.left<box.left)nav.scrollLeft+=item.left-box.left-5;else if(item.right>box.right)nav.scrollLeft+=item.right-box.right+5}
    revealTab();requestAnimationFrame(()=>{if(current())revealTab()})
    let revisionsMounted=false,trackingMounted=false,nextMounted=false,nextEvidence=null,trackState=null,nextSeq=0,refreshIdentity=()=>{}
    const enhanced=shouldReviewExact(d)
    const redrawNext=()=>{if(current()&&enhanced&&nextEvidence)renderEnhancedNext(root.querySelector('[data-ow-next]'),chooseOrderNext(d,nextEvidence,trackState))}
    const mountNext=()=>{if(nextMounted||!enhanced||selected!=='overview')return;nextMounted=true;nextEvidence=null;const n=++nextSeq,fresh=()=>current()&&n===nextSeq;renderEnhancedNext(root.querySelector('[data-ow-next]'),null);collectOrderEvidence(d,path=>api.get(path),fresh).then(e=>{if(fresh()&&e){nextEvidence=e;redrawNext()}}).catch(()=>{if(fresh()){nextEvidence={spec:{error:500}};redrawNext()}})}
    const mountRevisions=()=>{if(!revisionsMounted&&selected==='revisions'){const panel=root.querySelector('#ow-panel-revisions');if(panel){revisionsMounted=true;mountSpecRevisions(panel,d,current)}}}
    const seenFolds=new Set()
    const updateFold=(key,label,{open=false,error=false}={})=>{
      if(!current())return
      const section=root.querySelector('[data-ow-fold="'+key+'"]'),state=section?.querySelector('[data-ow-fold-state]')
      if(!section||!state)return
      state.textContent=label;section.classList.toggle('ow-secondary-error',error)
      if(open&&!seenFolds.has(key))section.open=true
      seenFolds.add(key)
    }
    const mountTracking=()=>{if(!trackingMounted&&selected==='overview'){const panel=root.querySelector('#ow-panel-overview');if(panel){
      trackingMounted=true
      const focus=new URLSearchParams(location.hash.split('?')[1]||'').get('focus'),focusTracking=focus==='tracking',focusPickup=focus==='pickup'
      if(focusTracking||focusPickup){const details=panel.querySelector('[data-ow-fold="'+(focusPickup?'pickup':'tracking')+'"]');if(details)details.open=true}
      mountOrderTracking(panel,d,current,state=>{
        const before=trackState;trackState=state;redrawNext()
        if(before&&JSON.stringify(before)!==JSON.stringify(state)||before&&state===null)refreshIdentity()
        const label=state?t('order-workspace.tracking.state.'+state.state,state.state):T('secondaryUnavailable','Unable to check')
        updateFold('tracking',label+(state?.origin_unavailable?' · '+T('trackingOriginWarning','Public address required'):''),{open:!state||state.origin_unavailable,error:!state||state.origin_unavailable===true})
      }).then(()=>{if(current()&&focusTracking&&selected==='overview'){const target=panel.querySelector('[data-order-tracking]');target?.scrollIntoView({block:'start'});target?.focus({preventScroll:true})}})
      mountPickupProof(panel,d,current,state=>updateFold('pickup',state?[state.label,state.reason].filter(Boolean).join(' · '):T('secondaryUnavailable','Unable to check'),{open:!state||state.eligible,error:!state})).then(()=>{if(current()&&focusPickup&&selected==='overview'){const target=panel.querySelector('[data-ow-fold="pickup"]');target?.scrollIntoView({block:'start'});target?.querySelector('summary')?.focus({preventScroll:true})}})
      mountOrderHandling(panel,d,current,state=>updateFold('handling',state&&Number.isSafeInteger(state.total)?t('handling.orderUnitsTotal','Recorded containers: {n}',{n:shopNumber(state.total)}):T('secondaryUnavailable','Unable to check'),{open:!state||state.total>0,error:!state})).then(()=>{if(!seenFolds.has('handling'))updateFold('handling',T('showDetails','Show details'),{open:true})})
    }}}
    let pricesMounted=false;const mountPrices=()=>{if(pricesMounted||selected!=='finance')return;pricesMounted=true;mountOwnerPriceProposals(root.querySelector('[data-owner-price-root]'),d,current)}
    let paykeeperMounted=false;const mountPaykeeper=()=>{if(paykeeperMounted||selected!=='overview'||d.kind!=='job'||!Number.isSafeInteger(d.job?.id)||!['owner','manager'].includes(window.__me?.role)||window.__me?.can_edit_profile!==true)return;const box=root.querySelector('[data-legacy-paykeeper]');if(!box)return;paykeeperMounted=true;mountPaykeeperLinks(box,{request:(path,args={})=>args.method==='POST'?api.post(path,args.body):api.get(path),endpoint:'/api/jobs/'+d.job.id+'/paykeeper',current,language:document.documentElement.lang})}
    let updMounted=false;const mountUpd=()=>{if(updMounted||selected!=='documents'||d.kind!=='job'||!Number.isSafeInteger(d.job?.id)||!['owner','manager'].includes(window.__me?.role)||window.__me?.can_edit_profile!==true)return;const box=root.querySelector('[data-legacy-upd]');if(!box)return;updMounted=true;mountIssuedUpd(box,{request:(path,args={})=>args.method==='POST'?api.post(path,args.body):api.get(path),endpoint:'/api/primary-documents/jobs/'+d.job.id+'/upd',current,language:document.documentElement.lang}).then(()=>{if(current()&&selected==='documents'&&new URLSearchParams(location.hash.split('?')[1]||'').get('focus')==='upd'&&!box.hidden){box.tabIndex=-1;box.scrollIntoView({block:'start'});box.focus({preventScroll:true})}})}
    let primaryMounted=false;const mountPrimary=()=>{if(primaryMounted||selected!=='documents'||d.kind!=='job'||!Number.isSafeInteger(d.job?.id)||!['owner','manager'].includes(window.__me?.role)||window.__me?.can_edit_profile!==true)return;primaryMounted=true;mountPrimaryDocumentDrafts(root.querySelector('[data-legacy-primary-drafts]'),{request:(path,args={})=>args.method==='POST'?api.post(path,args.body):api.get(path),endpoint:'/api/primary-documents/jobs/'+d.job.id,current,language:document.documentElement.lang})}
    const choose=(key,focus=false)=>{if(!current()||!available.includes(key))return;if(key==='overview'&&selected!==key){nextMounted=false;nextSeq++}selected=key;reflectTab(key);for(const b of buttons){const on=b.dataset.owTab===key;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;root.querySelector('#ow-panel-'+b.dataset.owTab).hidden=!on;if(on&&focus)b.focus({preventScroll:true})} revealTab();mountRevisions();mountTracking();mountNext();mountPrices();mountPrimary();mountUpd();mountPaykeeper() }
    for(const b of buttons){b.addEventListener('click',()=>choose(b.dataset.owTab));b.addEventListener('keydown',e=>{const i=available.indexOf(b.dataset.owTab);let n;if(e.key==='ArrowRight')n=(i+1)%available.length;else if(e.key==='ArrowLeft')n=(i+available.length-1)%available.length;else if(e.key==='Home')n=0;else if(e.key==='End')n=available.length-1;else return;e.preventDefault();choose(available[n],true)})}
    refreshIdentity=mountOrderIdentity(root,d,current,()=>{choose('overview');const fold=root.querySelector('[data-ow-fold="tracking"]');if(fold){fold.open=true;fold.scrollIntoView({block:'start'});fold.querySelector('summary')?.focus({preventScroll:true})}})
    mountRevisions();mountTracking();mountNext();mountPrices();mountPrimary();mountUpd();mountPaykeeper()
    const editLines=root.querySelector('#ow-edit-lines');if(editLines)editLines.onclick=()=>openJobLineEditor(id,{after:()=>{if(current())orderWorkspaceView(kind,id,'items')}})
    root.querySelector('[data-ow-estimate-draft]')?.addEventListener('click',()=>openOrderEstimateDraft(id,{after:()=>{if(current())orderWorkspaceView(kind,id,'finance')}}))
    root.querySelector('[data-ow-review-spec]')?.addEventListener('click',()=>choose('revisions',true))
    if(fill&&editLines){choose('items');await openJobLineEditor(id,{guided:true,after:()=>{if(current())orderWorkspaceView(kind,id,'items')}})}
    if(initialTab)announce(T('refreshed','Order updated.'))
  }catch(error){if(!current())return;$('#view').innerHTML=`<div class="card card-b ow-loading" role="alert"><h3>${H('unavailable','Order workspace unavailable')}</h3><p>${[403,404].includes(error?.status)?H('noAccess','This record does not exist or you do not have access.'):H('loadFailed','Could not load the order. Try refreshing.')}</p></div>`}
  finally{if(current()){const b=$('#ow-refresh');if(b){b.disabled=false;b.onclick=()=>orderWorkspaceView(kind,id,selected)}}}
}
