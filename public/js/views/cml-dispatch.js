import { taskLabel, departmentLabel, blockedReason } from './production.js'
import { t as px, th as pxh } from '../i18n.js'
import { api, $, esc, setPage, routeToken, routeIsCurrent, runRouter, shopLocale, shopNumber, fmtDate } from '../core.js'
import { grossDemand } from '../shared/cml-demand.js'

const stageLabels={new:['board.newStage','New'],art_approval:['board.approvalStage','Art Approval'],prepress:['board.prepressStage','Prepress'],production:['board.productionStage','Production'],qc:['board.qcStage','QC'],shipping:['board.shippingStage','Shipping'],complete:['board.completeStage','Complete']}
const stageLabel=(key,fallback)=>Object.hasOwn(stageLabels,key)?px(...stageLabels[key]):fallback
const decorationLabels={'Screen Print':'board.press','DTF Transfer':'board.dtf','DTF':'board.dtf','Embroidery':'board.embroidery','UV DTF':'board.uvdtf','Vinyl':'board.vinyl','Patch':'board.patch','Laser':'board.laser','Promo':'board.promo','Sublimation':'prod-extra.cml-dispatch.sublimation'}
const decorationLabel=value=>Object.hasOwn(decorationLabels,value)?px(decorationLabels[value],value):value
const fmt = n => shopNumber(n)
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? fmtDate(value) : px("prod-extra.cml-dispatch.no-date","No date")
const count = n=>fmt(Number(n)||0)
const jobLink=id=>'#/work-order/job/'+Number(id)
const taskLink=id=>'#/production/jobs/'+Number(id)
const kpi=(title,n,caption)=>`<div class="cml-kpi"><span>${title}</span><strong>${count(n)}</strong><small>${caption}</small></div>`

export async function cmlDispatchView() {
  const token=routeToken()
  const prior=$('#cml-dispatch-search')?.value || ''
  const oldDept=$('#cml-dispatch-department')?.value || ''
  const [board,queue]=await Promise.all([api.get('/api/board'),api.get('/api/production?department=&page_size=100')])
  if(!routeIsCurrent(token))return
  const jobs=board.columns.flatMap(c=>c.jobs).filter(j=>j.status==='active')
  const demand=grossDemand(jobs)
  const departments=[...new Set(queue.rows.map(r=>r.task.department))]
  setPage(px("prod-extra.cml-dispatch.title","Order overview"), `<button class="btn ghost" id="cml-refresh" type="button">${pxh("prod-extra.cml-dispatch.refresh","Refresh")}</button> <a class="btn" href="#/do/job">${pxh("prod-extra.cml-dispatch.new-job","+ New order")}</a>`, px("prod-extra.cml-dispatch.production","Production"))
  $('#view').innerHTML=`<section class="cml-dispatch">
    <header class="cml-hero"><div><h2>${pxh("prod-extra.cml-dispatch.orders","Orders and departments")}</h2><p>${pxh("prod-extra.cml-dispatch.order-intro","One order, one artwork and route. The combined blank requirements are shown separately.")}</p></div><a href="#/production" class="btn ghost">${pxh("prod-extra.cml-dispatch.full-queue","Full production queue →")}</a></header>
    <nav class="cml-jumps" aria-label="${pxh("prod-extra.cml-dispatch.jump-title","Order overview sections")}"><button class="btn ghost" type="button" data-cml-jump="cml-orders">${pxh("prod-extra.cml-dispatch.active-orders","Active orders")}</button><button class="btn ghost" type="button" data-cml-jump="cml-ops">${pxh("prod-extra.cml-dispatch.upcoming","Upcoming operations")}</button><button class="btn ghost" type="button" data-cml-jump="cml-demand">${pxh("prod-extra.cml-dispatch.planned-demand","Planned garment demand")}</button></nav><div class="cml-kpis">${kpi(pxh("prod-extra.cml-dispatch.open-orders","Open orders"),jobs.length,pxh("prod-extra.cml-dispatch.runs","Individual runs"))}${kpi(pxh("prod-extra.cml-dispatch.pieces-planned","Planned pieces"),jobs.reduce((a,j)=>a+(Number(j.pieces)||0),0),demand.unknown.length?pxh("prod-extra.cml-dispatch.unknown-quantity","Some quantities are missing"):pxh("prod-extra.cml-dispatch.all-active","Across all active orders"))}${kpi(pxh("prod-extra.cml-dispatch.ready","Ready to work"),queue.ready,pxh("prod-extra.cml-dispatch.available","Available operations"))}${kpi(pxh("prod-extra.cml-dispatch.waiting","Waiting"),queue.waiting,pxh("prod-extra.cml-dispatch.approval","Including approvals"))}</div>
    <section class="cml-box cml-order-box" id="cml-orders"><div class="cml-head"><div><h3>${pxh("prod-extra.cml-dispatch.active-orders","Active orders")}</h3><p>${pxh("prod-extra.cml-dispatch.active-description","Artwork, methods and due dates are kept separately.")}</p></div><label class="cml-search">${pxh("prod-extra.cml-dispatch.search-orders","Search orders")}<input class="input" id="cml-dispatch-search" value="${esc(prior)}" placeholder="${pxh("prod-extra.cml-dispatch.search-placeholder","Title, number, customer")}"></label></div><p id="cml-dispatch-count" class="cml-filter-count" role="status"></p><div id="cml-dispatch-jobs" class="cml-jobs"></div></section>
    <section class="cml-box cml-task-box" id="cml-ops"><div class="cml-head"><div><h3>${pxh("prod-extra.cml-dispatch.upcoming","Upcoming operations")}</h3><p>${pxh("prod-extra.cml-dispatch.queue-description","Ready and blocked tasks from the active queue. Showing up to 100 operations.")}</p></div><label>${pxh("prod-extra.cml-dispatch.department","Department")}<select class="input" id="cml-dispatch-department"><option value="">${pxh("prod-extra.cml-dispatch.all-departments","All departments")}</option>${departments.map(d=>`<option value="${esc(d)}" ${oldDept===d?'selected':''}>${esc(departmentLabel(d))}</option>`).join('')}</select></label></div><div id="cml-dispatch-tasks" class="cml-tasks"></div><a class="cml-full" href="#/production">${pxh("prod-extra.cml-dispatch.open-queue","Open full queue →")}</a></section>
    <section class="cml-box cml-demand-box" id="cml-demand"><div class="cml-head"><div><h3>${pxh("prod-extra.cml-dispatch.planned-demand","Planned garment demand")}</h3><p>${pxh("prod-extra.cml-dispatch.demand-description","Grouped by recorded article name. Not an inventory balance, reservation or production batch.")}</p></div></div>
      <div class="cml-demand">${demand.groups.map(g=>`<div class="cml-demand-row"><div><strong>${esc(g.article)}</strong><small>${pxh("prod-extra.cml-dispatch.orders-count","Orders: {count}",{count:g.jobs.length})}</small></div><div class="cml-size-list">${g.sizes.map(([s,n])=>`<span>${esc(s)} · ${fmt(n)}</span>`).join('')}</div><strong>${pxh("prod-extra.cml-dispatch.pieces","{count} pcs",{count:fmt(g.count)})}</strong></div>`).join('') || `<p>${pxh("prod-extra.cml-dispatch.no-count","No garment quantity data.")}</p>`}</div>
      ${demand.unknown.length?`<p class="cml-warning">${pxh("prod-extra.cml-dispatch.unknown-demand","Orders with no article or size breakdown: {count}. Not included in the corresponding group.",{count:demand.unknown.length})}</p>`:''}</section>
  </section>`
  function renderJobs(){
    const q=$('#cml-dispatch-search').value.trim().toLocaleLowerCase(shopLocale())
    const filtered=jobs.filter(j=>[j.title,j.job_number,j.contact_name,j.garment].some(s=>String(s||'').toLocaleLowerCase(shopLocale()).includes(q)))
    $('#cml-dispatch-count').textContent=px('prod-extra.cml-dispatch.match-count','Showing {visible} of {total} orders',{visible:fmt(filtered.length),total:fmt(jobs.length)})
    $('#cml-dispatch-jobs').innerHTML=filtered.map(j=>`<a class="cml-job" href="${jobLink(j.id)}"><div class="cml-job-identity"><span class="cml-order-number">${esc(j.job_number)}</span><h4>${esc(j.title)}</h4><p>${esc(j.contact_name||px("prod-extra.cml-dispatch.unknown-client","Customer not specified"))}</p></div><div class="cml-job-meta"><span class="cml-status">${esc(stageLabel(j.stage,j.stage))}</span><span>${esc(decorationLabel(j.decoration))}</span><strong>${j.pieces>0?pxh("prod-extra.cml-dispatch.pieces","{count} pcs",{count:count(j.pieces)}):pxh("prod-extra.cml-dispatch.check-count","Check quantity")}</strong><small>${pxh("prod-extra.cml-dispatch.due","Due: {date}",{date:date(j.due_date)})}${j.rush?pxh("prod-extra.cml-dispatch.rush"," · Rush"):''}</small></div></a>`).join('')||`<p class="cml-empty">${pxh("prod-extra.cml-dispatch.no-jobs","No matching orders.")}</p>`
  }
  function renderTasks(){
    const d=$('#cml-dispatch-department').value
    $('#cml-dispatch-tasks').innerHTML=queue.rows.filter(r=>!d||r.task.department===d).map(r=>`<a href="${taskLink(r.job_id)}" class="cml-task"><div><strong>${esc(taskLabel(r.task))}</strong><small>${esc(r.job_number)} · ${esc(r.title)}</small></div><span>${esc(departmentLabel(r.task.department))}</span><span class="${r.blocked?'cml-wait':'cml-ready'}" title="${esc(blockedReason(r.blocked||''))}">${r.blocked?pxh("prod-extra.cml-dispatch.wait","Waiting"):pxh("prod-extra.cml-dispatch.ready","Ready to work")}</span></a>`).join('')||`<p class="cml-empty">${pxh("prod-extra.cml-dispatch.no-tasks","No tasks in the selected department.")}</p>`
  }
  $('#cml-dispatch-search').addEventListener('input',renderJobs)
  $('#cml-dispatch-department').addEventListener('change',renderTasks)
  $('#cml-refresh').addEventListener('click',runRouter)
  for(const b of document.querySelectorAll('[data-cml-jump]'))b.onclick=()=>{const target=document.getElementById(b.dataset.cmlJump);if(target){target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'instant'})}}
  renderJobs();renderTasks()
}
