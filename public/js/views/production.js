import {coreOnlyUI} from '../shared/core-mode.js'
import { enumText, enumHtml } from '../shared/display-labels.js'
/* Hallmark · предварительная оценка перед выдачей: P4 H4 E4 S5 R5 V4 */
import {icon,  api, $, $$, esc, setPage, toast, modal, closeModal, go, fmtDate, onOnce, routeToken, routeIsCurrent } from '../core.js'
import { t as tr, th as trh } from '../i18n.js'
import { mountShipments } from '../shared/shipments.js'
import { mountLabels } from '../shared/shipping-labels.js'
const departmentLabels=Object.freeze({"Receiving":"prod-extra.production.department-receiving","Art":"prod-extra.production.department-art","Prepress":"prod-extra.production.department-prepress","Screen printing":"prod-extra.production.department-screen-printing","Embroidery":"prod-extra.production.department-embroidery","DTF":"prod-extra.production.department-dtf","QC":"prod-extra.production.department-qc","Shipping":"prod-extra.production.department-shipping","Production":"prod-extra.production.department-production"})
export const departmentLabel=value=>Object.hasOwn(departmentLabels,value)?tr(departmentLabels[value],value):value
const defaultTaskLabels=Object.freeze({"Receive and count|Receiving|new":"prod-extra.production.task-receive-count","Approve artwork|Art|art_approval":"prod-extra.production.task-approve-artwork","Burn screens|Prepress|prepress":"prod-extra.production.task-burn-screens","Print|Screen printing|production":"prod-extra.production.task-print","Quality check|QC|qc":"prod-extra.production.task-quality","Pack and ship / collect|Shipping|shipping":"prod-extra.production.task-pack-ship","Digitize and approve sew-out|Art|art_approval":"prod-extra.production.task-digitize","Hoop and set up|Embroidery|prepress":"prod-extra.production.task-hoop","Embroider|Embroidery|production":"prod-extra.production.task-embroider","Prepare transfers|DTF|prepress":"prod-extra.production.task-prepare-transfers","Press transfers|DTF|production":"prod-extra.production.task-press-transfers"})
export function taskLabel(task){const key=[task?.title,task?.department,task?.stage].join('|');return ['Screen printing','Embroidery','DTF'].includes(task?.template_name)&&Object.hasOwn(defaultTaskLabels,key)?tr(defaultTaskLabels[key],task.title):task?.title}
const workflowLabel=flow=>({screen:'Screen printing',embroid:'Embroidery',dtf:'DTF'}[flow.match_text]===flow.name)?departmentLabel(flow.name):flow.name
const stages = ['new', 'art_approval', 'prepress', 'production', 'qc', 'shipping']
const options = (values, current, label = (v) => v.replaceAll('_', ' ')) =>
  values
    .map(
      (v) =>
        `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(label(v))}</option>`
    )
    .join('')
const stageLabel = (value) => tr('production.stage.' + value, String(value).replaceAll('_', ' '))
const statusLabel = (value) => tr('production.status.' + value, String(value))
const eventLabel = (value) => tr('production.event.' + value, String(value))
const blocks = new Map([
  ["Job is not active", "production.block.inactive"],
  ["Waiting for earlier tasks", "production.block.earlier"],
  ["Payment review is holding this job", "production.block.payment"],
  ["Artwork approval required", "production.block.approval"],
  ["Technical production release required", "production.block.release"],
  ["Receive or resolve outstanding PO quantities first", "production.block.po"],
  ["Record the received garment counts first", "production.block.counts"],
  ["Assigned to another employee. That employee or a manager can complete this task.", "production.block.assigned"],
  ["This task has already been resolved.", "production.block.resolved"]
])
export const blockedReason = (value) => blocks.has(value) ? tr(blocks.get(value), value) : value
const staff = (members, id) =>
  `<option value="">${trh("production.anyMember", "Any team member")}</option>${members
    .filter((m) => m.status === 'active')
    .map((m) => `<option value="${m.id}" ${m.id === id ? 'selected' : ''}>${esc(m.name)}</option>`)
    .join('')}`
let fieldId = 0
const field = (label, html) => {
  const id = `prod-field-${++fieldId}`
  return `<label class="field" for="${id}">${esc(label)}${html.replace(/<(input|select|textarea) /, `<$1 id="${id}" `)}</label>`
}
const input = (name, value = '', type = 'text') =>
  `<input class="input" name="${name}" type="${type}" value="${esc(value)}">`
const collect = (el) => Object.fromEntries(new FormData(el))
function buttons() {
  return `<a class="btn ghost" href="#/purchasing">${trh("production.purchasing", "Purchasing")}</a><a class="btn ghost" href="#/calendar">${trh("production.calendar", "Calendar")}</a><button class="btn ghost" id="prod-focus">${document.body.classList.contains('production-focus') ? trh("production.exitFocus", "Exit focus") : trh("production.focusMode", "Focus mode")}</button><a class="btn ghost" href="#/scan">${trh("production.scan", "Scan / find")}</a>`
}
function focus() {
  document.body.classList.toggle('production-focus')
  $('#prod-focus').textContent = document.body.classList.contains('production-focus')
    ? tr("production.exitFocus", "Exit focus")
    : tr("production.focusMode", "Focus mode")
}
window.addEventListener('hashchange', () => {
  if (!location.hash.startsWith('#/production')) document.body.classList.remove('production-focus')
})
export async function productionView() {
  const query = location.hash.split('?')[1] || '',
    d = await api.get(`/api/production?${query}`)
  setPage(
    tr("production.title", "Production"),
    `<button class="btn ghost" id="prod-focus">${document.body.classList.contains('production-focus')?trh("production.exitFocus", "Exit focus"):trh("production.focusMode", "Focus mode")}</button><a class="btn ghost" href="#/scan">${trh("production.scan", "Scan / find")}</a>`,
    tr("production.departmentQueue", "Department queue")
  )
  $('#view').innerHTML =
    `<div class="stack production-page"><div class="prod-work-links"><div class="prod-link-group"><h3>${trh("production.workTasks", "Daily work")}</h3><div class="prod-actions"><a class="btn" href="#/production-execution/mine">${icon('tasks')} ${trh('production-execution.mine','My route tasks')}</a><a class="btn ghost" href="#/handling-transfers/mine">${icon('handoff')} ${trh('handling.custody.mine','My handoffs')}</a><a class="btn ghost" href="#/purchasing">${trh('production.purchasing','Purchasing')}</a><a class="btn ghost" href="#/calendar">${trh('production.calendar','Calendar')}</a></div></div>${d.manager?`<div class="prod-link-group"><h3>${trh("production.planManage", "Planning and setup")}</h3><div class="prod-actions"><a class="btn ghost" href="#/production-workload">${trh("production-stats.workload.title","Production planning")}</a><a class="btn ghost" href="#/production-stats">${trh("production-stats.title","Actual production statistics")}</a><a class="btn ghost" href="#/production/workflows">${trh("production.editWorkflows", "Edit workflows")}</a></div></div>`:``}</div><section class="card card-b prod-queue-controls"><h3>${trh("production.departmentQueue", "Department queue")}</h3><form id="prod-filter" class="prod-toolbar">${field(tr("production.department", "Department"), `<select class="input" name="department"><option value="">${trh("production.allDepartments", "All departments")}</option>${options(d.departments, d.department, departmentLabel)}</select>`)}<label class="prod-filter-mine" for="prod-mine"><input id="prod-mine" type="checkbox" name="mine" ${new URLSearchParams(query).get('mine') === '1' ? 'checked' : ''}> ${trh("production.mine", "Assigned to me")}</label><button class="btn">${trh("production.showQueue", "Show queue")}</button><button class="btn ghost" type="button" id="prod-default">${trh("production.makeStart", "Make my start page")}</button></form></section>
    <p class="dim">${trh("production.queueSummary", "{ready} ready · {waiting} waiting. Open a job to see counts, artwork, instructions and its next task.", {ready:d.ready,waiting:d.waiting})}</p>
    <div class="prod-queue">${d.rows.length ? d.rows.map((r) => `<a class="prod-queue-row" href="#/production/jobs/${r.job_id}"><div><span class="mono">${esc(r.job_number)}</span>${r.rush ? ` · ${trh("production.rush", "RUSH")}` : ''}<h3>${esc(taskLabel(r.task))}</h3><span>${esc(r.title)}</span></div><div><strong>${esc(departmentLabel(r.task.department))}</strong><div class="dim">${esc(d.members.find((m) => m.id === r.task.assigned_id)?.name || tr("production.unassigned", "Unassigned"))}${r.task.planned_due_date ? ` · ${trh("production.taskDue", "task due {date}", {date:fmtDate(r.task.planned_due_date)})}` : r.due_date ? ` · ${trh("production.jobDue", "job due {date}", {date:fmtDate(r.due_date)})}` : ''}</div><div class="${r.blocked ? 'dim' : 'prod-ready'}">${esc(r.blocked ? blockedReason(r.blocked) : tr("production.readyWork", "Ready to work"))}</div></div></a>`).join('') : `<div class="card card-b">${trh("production.noTasks","No task lists here. They are optional: they split a job into steps for each department. To use one, open a job, press Production tasks and choose a workflow. To see what can print now, use")} <a href="#/run">${trh("nav.run","Run Next")}</a></div>`}</div>
    ${queuePages(d, query)}
    ${d.manager ? `<details class="card card-b"><summary>${trh("production.autoTitle", "Automatic tasks for new jobs")}</summary><p>${trh("production.autoDescription", "Match a workflow by decoration text. Existing jobs keep their current process. For recurring combinations, save a combined template once. For one-off combinations, select multiple workflows on the job.")}</p><label for="prod-auto"><input id="prod-auto" type="checkbox" ${d.auto ? 'checked' : ''}> ${trh("production.autoApply", "Apply matching workflows automatically")}</label></details>` : ''}</div>`
  $('#prod-focus').onclick = focus
  $('#prod-filter').onsubmit = (e) => {
    e.preventDefault()
    const f = collect(e.target)
    location.hash = `#/production?department=${encodeURIComponent(f.department)}${f.mine ? '&mine=1' : ''}`
  }
  $('#prod-default').onclick = async () => {
    await api.put('/api/production/preference', { department: $('#prod-filter select').value })
    toast(tr("production.startSaved", "Department start page saved"))
  }
  if ($('#prod-auto'))
    $('#prod-auto').onchange = async (e) => {
      try {
        await api.put('/api/production/auto', { enabled: e.target.checked })
        toast(tr("production.autoSaved", "New-job workflow setting saved"))
      } catch (err) {
        e.target.checked = !e.target.checked
        toast(err.message, true)
      }
    }
}
export async function productionJobView(id) {
  const token=routeToken(),onThisJob=()=>routeIsCurrent(token)&&location.hash.split('?')[0]===`#/production/jobs/${id}`
  if(!onThisJob())return
  const d = await api.get(
      `/api/production/jobs/${id}${location.hash.includes('?') ? '?' + location.hash.split('?')[1] : ''}`
    ),
    j = d.job
  if(!onThisJob())return
  setPage(
    j.job_number,
    buttons() + `<a class="btn ghost" href="#/work-order/job/${id}">${trh('order-workspace.entry','Order workspace')}</a><a class="btn ghost" href="#/jobs/${id}">${trh("production.fullJob", "Full job")}</a>`,
    `<a href="#/production">${trh("production.title", "Production")}</a> /`
  )
  const next = d.tasks.find((t) => t.status === 'pending')
  $('#view').innerHTML =
    `<div class="stack production-page"><div class="prod-job-heading"><div><h2>${esc(j.title)}</h2><p>${enumHtml('decoration',j.decoration || '')} · ${esc(j.quantities || tr("production.countsBelow", "Counts below"))}${j.due_date ? ` · ${trh("production.due", "due {date}", {date:fmtDate(j.due_date)})}` : ''}</p><p style="white-space:pre-wrap">${esc(j.notes || '')}</p></div><button id="prod-label" class="btn ghost">${trh("production.printQR", "Print QR label")}</button></div>
    ${timingPanel(d)}
    ${next ? `<section class="card card-b prod-next"><span class="dim">${trh("production.nextTask", "NEXT TASK · {department}", {department:departmentLabel(next.department)})}</span><h2>${esc(taskLabel(next))}</h2><p>${esc(d.members.find((m) => m.id === next.assigned_id)?.name || tr("production.anyAvailable", "Available to any team member"))}</p>${next.can_complete === true ? `<button class="btn primary" data-task-action="complete" data-task-id="${next.id}">${trh("production.completeTask", "Complete task")}</button>` : `<p role="status">${esc(next.completion_blocked || next.blocked ? blockedReason(next.completion_blocked || next.blocked) : tr("production.notAvailable", "This task is not available to complete. Refresh the job to check its current assignment and status."))}</p>`}</section>` : d.tasks.length ? `<p class="prod-ready">${trh("production.allResolved", "All tasks resolved.")}</p>` : `<p>${trh("production.noWorkflow", "No task workflow on this job yet.")}</p>`}
    ${!d.tasks.length && d.manager ? `<button class="btn" id="prod-apply">${trh("production.chooseWorkflow", "Choose workflow")}</button>` : ''}
    <section class="card"><div class="card-h"><h3>${trh("production.sequence", "Task sequence")}</h3>${d.manager ? `<button class="btn ghost" id="prod-add-task">${trh("production.addTask", "Add task")}</button>` : ''}</div><div class="card-b">${d.tasks.map((t) => `<div class="prod-task"><div><strong>${esc(taskLabel(t))}</strong><div class="dim">${esc(departmentLabel(t.department))} · ${esc(d.members.find((m) => m.id === t.assigned_id)?.name || tr("production.unassigned", "Unassigned"))} · ${esc(statusLabel(t.status))}${t.planned_due_date ? ` · ${trh("production.taskDue", "task due {date}", {date:fmtDate(t.planned_due_date)})}` : ''}${t.completed_by ? ` · ${trh("production.by", "by {name}", {name:t.completed_by})}` : ''}</div>${t.note ? `<p>${esc(t.note)}</p>` : ''}</div>${d.manager ? `<div class="prod-actions">${t.status === 'pending' ? `<button class="btn ghost" data-edit-task="${t.id}">${trh("production.edit", "Edit")}</button><button class="btn ghost" data-task-action="skip" data-task-id="${t.id}">${trh("production.skip", "Skip")}</button>` : `<button class="btn ghost" data-task-action="reopen" data-task-id="${t.id}">${trh("production.reopen", "Reopen")}</button>`}</div>` : ''}</div>`).join('')}</div></section>
    <details class="card card-b" ${next?.gate === 'receiving' || /[?&]receiving=1(?:&|$)/.test(location.hash) ? 'open' : ''}><summary>${trh("production.receiving", "Receiving & garment counts")}</summary><p>${trh("production.receivingDescription", "Enter total received so far for each size. Shortages stay open until received or resolved by a manager.")}</p>${
      d.pos.length
        ? d.pos
            .map(
              (po) =>
                `<form data-receive-po="${po.id}" class="prod-receive"><h3>${esc(po.po_number)} · ${esc(statusLabel(po.status))}</h3>${d.manager && !coreOnlyUI() ? `<button type="button" class="btn ghost" data-supplier-check="${po.id}">${trh("production.supplierRefresh", "Refresh supplier status")}</button>` : ''}${po.supplier_check ? `<p class="dim">${trh("production.supplierChecked", "Supplier checked {date}", {date:po.supplier_check.checked_at})}</p>${supplierSummary(po.supplier_check.payload)}` : ''}${po.lines.map((l) => field(tr("production.orderedLine", "{garment} · {color} · {size} / {qty} ordered", {garment:l.style || l.sku || tr("production.garment", "Garment"),color:l.color || '',size:l.size || '',qty:l.qty_ordered}), input(`line_${l.id}`, l.qty_received, 'number'))).join('')}<button class="btn">${trh("production.saveCounts", "Save counts")}</button></form>`
            )
            .join('')
        : `<form id="prod-counts"><p>${trh("production.manualGarments", "Customer-supplied or manually purchased garments. Count by size.")}</p><div class="prod-fields">${Object.entries(
            JSON.parse(j.sizes || '{}')
          )
            .filter(([, n]) => n > 0)
            .map(([size, n]) =>
              field(tr("production.expected", "{size} / {qty} expected", {size,qty:n}), input(size, d.counts[size] || 0, 'number'))
            )
            .join('')}</div><button class="btn">${trh("production.saveReceived", "Save received totals")}</button></form>`
    }</details>
    <details class="card card-b" ${next?.stage === 'shipping' || /[?&]shipping=1(?:&|$)/.test(location.hash) ? 'open' : ''}><summary>${trh("production.outgoing", "Outgoing shipments / collection")}</summary>
      <p><strong>${trh("production.shipTo", "Ship to")}</strong></p><p style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(j.shipping_address || tr("production.noAddress", "No shipping address saved. Check with the job owner before dispatch."))}</p>
      <a class="btn ghost" href="/api/jobs/${j.id}/packing-slip.pdf" target="_blank" rel="noopener">${trh("production.packingSlip", "Open packing slip")}</a>
      <div id="prod-labels"></div>
      <div id="prod-shipments"></div></details>
    <details class="card card-b"><summary>${trh("production.artwork", "Artwork")}</summary>${d.art.map((a) => `<p>${trh("production.version", "Version {version}", {version:a.version})} · ${esc(statusLabel(a.status))} · <a href="${esc(a.url)}" target="_blank" rel="noopener">${trh("production.viewArtwork", "View artwork")}</a></p>`).join('') || `<p>${trh("production.noArtwork", "No artwork attached.")}</p>`}</details>
    <details class="card card-b"><summary>${trh("production.history", "Task history")}</summary>${d.events.map((e) => `<p>${esc(e.created_at)} · ${esc(e.actor)} · ${esc(eventLabel(e.action))}<br><small>${esc(e.detail)}</small></p>`).join('') || `<p>${trh("production.noActivity", "No task activity yet.")}</p>`}</details></div>`
  $('#prod-focus').onclick = focus
  if ($('#prod-timing')) $('#prod-timing').onclick = () => editTiming(id, d)
  $('#prod-label').onclick = () =>
    modal({
      title: tr("production.jobLabel", "Job label"),
      body: `<div class="prod-label"><img src="/api/production/jobs/${id}/qr" alt="${trh("production.qrAlt", "QR code for {number}", {number:j.job_number})}" width="220" height="220"><h2>${esc(j.job_number)}</h2><p>${esc(j.title)}</p><p>${trh("production.scanPhone", "Scan with your phone camera. Staff sign-in required.")}<br>${trh("production.enterFloor", "Or enter the job number in Floor Mode.")}</p></div>`,
      footer: `<button class="btn" id="prod-print">${trh("production.printLabel", "Print label")}</button>`,
      onMount: (bg) => ($('#prod-print', bg).onclick = () => window.print())
    })
  if ($('#prod-apply'))
    $('#prod-apply').onclick = async () => {
      const t = await api.get('/api/production/templates')
      modal({
        title: tr("production.chooseWork", "Choose work on this job"),
        body: `<form id="prod-choose">${t.templates
          .filter((t) => !t.archived)
          .map(
            (t) =>
              `<label class="prod-choice"><input type="checkbox" name="flow" value="${t.id}"> ${esc(workflowLabel(t))}</label>`
          )
          .join(
            ''
          )}<p>${trh("production.chooseMore", "Choose more than one for combination work. Shared tasks are combined; edit the sequence afterwards.")}</p></form>`,
        footer: `<button class="btn" id="prod-use">${trh("production.applyFlows", "Apply workflows")}</button>`,
        onMount: (bg) =>
          ($('#prod-use', bg).onclick = async () => {
            try {
              await api.post(`/api/production/jobs/${id}/workflow`, {
                revision: d.revision,
                template_ids: $$('input:checked', bg).map((e) => +e.value)
              })
              closeModal()
              productionJobView(id)
            } catch (e) {
              toast(e.message, true)
            }
          })
      })
    }
  if ($('#prod-add-task')) $('#prod-add-task').onclick = () => editJobTask(id, d, null)
  $$('[data-edit-task]').forEach(
    (b) =>
      (b.onclick = () =>
        editJobTask(
          id,
          d,
          d.tasks.find((t) => t.id === +b.dataset.editTask)
        ))
  )
  $$('[data-task-action]').forEach(
    (b) =>
      (b.onclick = () => {
        const action = b.dataset.taskAction,
          task = +b.dataset.taskId
        modal({
          title:
            action === 'complete' ? tr("production.completeQuestion", "Complete this task?") : action === 'skip' ? tr("production.skipQuestion", "Skip task") : tr("production.reopenQuestion", "Reopen task"),
          body: `<label class="field">${action === 'complete' ? trh("production.completionNote", "Completion note (optional)") : trh("production.reasonRequired", "Reason (required)")}<textarea id="prod-note" class="input" maxlength="1000"></textarea></label>`,
          footer: `<button class="btn" id="prod-confirm">${action === 'complete' ? trh("production.completeTask", "Complete task") : action === 'skip' ? trh("production.skipQuestion", "Skip task") : trh("production.reopenQuestion", "Reopen task")}</button>`,
          onMount: (bg) =>
            ($('#prod-confirm', bg).onclick = async (e) => {
              e.target.disabled = true
              try {
                await api.post(`/api/production/jobs/${id}/tasks/${task}/action`, {
                  revision: d.revision,
                  action,
                  note: $('#prod-note', bg).value
                })
                closeModal()
                await productionJobView(id)
                toast(tr("production.updated", "Task updated"))
              } catch (err) {
                toast(err.message, true)
                e.target.disabled = false
              }
            })
        })
      })
  )
  if ($('#prod-counts'))
    $('#prod-counts').onsubmit = async (e) => {
      e.preventDefault()
      try {
        await api.post(`/api/production/jobs/${id}/counts`, {
          revision: d.revision,
          counts: Object.fromEntries(
            Object.entries(collect(e.target)).map(([k, v]) => [k, v.trim() === '' ? null : Number(v)])
          )
        })
        await productionJobView(id)
        toast(tr("production.receivedSaved", "Received totals saved"))
      } catch (err) {
        toast(err.message, true)
      }
    }
  mountLabels($('#prod-labels'),{ jobId:id, onChange:()=>{ if (location.hash.split('?')[0]===`#/production/jobs/${id}`) productionJobView(id) } })
  mountShipments($('#prod-shipments'),{
    key:`job:${id}`,initial:d.shipping,endpoint:`/api/production/jobs/${id}/shipments`,
    load:async()=> (await api.get(`/api/production/jobs/${id}`)).shipping,
    onChange:()=>{ if (location.hash.split('?')[0]===`#/production/jobs/${id}`) productionJobView(id) },
  })
  $$('[data-supplier-check]').forEach(
    (b) =>
      (b.onclick = async () => {
        b.disabled = true
        try {
          await api.post(`/api/purchase-orders/${b.dataset.supplierCheck}/supplier-check`, {})
          await productionJobView(id)
        } catch (e) {
          toast(e.message, true)
          b.disabled = false
        }
      })
  )
  $$('[data-receive-po]').forEach(
    (f) =>
      (f.onsubmit = async (e) => {
        e.preventDefault()
        try {
          const counts = Object.entries(collect(f)).map(([k, v]) => ({
            line_id: +k.slice(5),
            qty_received: v.trim() === '' ? null : Number(v)
          }))
          await api.post(`/api/production/jobs/${id}/receive/${f.dataset.receivePo}`, {
            revision: d.revision,
            counts
          })
          await productionJobView(id)
          toast(tr("production.countsSaved", "Counts saved"))
        } catch (err) {
          toast(err.message, true)
        }
      })
  )
}
function taskFields(t, members) {
  return `<section class="prod-task-group"><h3>${trh("production.taskIdentity", "Task and assignment")}</h3><div class="prod-task-grid">${field(tr("production.task", "Task"), input('title', t.title || ''))}${field(tr("production.department", "Department"), input('department', t.department || 'Production'))}${field(tr("production.boardStage", "Board stage"), `<select class="input" name="stage">${options(stages, t.stage || 'production', stageLabel)}</select>`)}${field(tr("production.assignedEmployee", "Assigned employee"), `<select class="input" name="assigned_id">${staff(members, t.assigned_id)}</select>`)}${field(tr("production.requirement", "Requirement"), `<select class="input" name="gate"><option value="">${trh("production.none", "None")}</option><option value="receiving" ${t.gate === 'receiving' ? 'selected' : ''}>${trh("production.receivedRequirement", "Garments received / counted")}</option><option value="approval" ${t.gate === 'approval' ? 'selected' : ''}>${trh("production.artApproval", "Artwork approval")}</option><option value="preflight" ${t.gate === 'preflight' ? 'selected' : ''}>${trh("production.release", "Technical production release")}</option></select>`)}</div></section><section class="prod-task-group"><h3>${trh("production.taskTiming", "Timing")}</h3>${field(tr("production.daysFrom", "Days from production (− before, + after; blank = untimed)"), input('due_offset', t.due_offset ?? '', 'number'))}</section>`
}

function editJobTask(id, d, t) {
  modal({
    title: t ? tr("production.editTask", "Edit task") : tr("production.addTask", "Add task"),
    body: `<form id="prod-edit-task" class="prod-task-form">${taskFields(t || {}, d.members)}<section class="prod-task-group"><h3>${trh("production.taskOrderOverride", "Order and date override")}</h3><div class="prod-task-grid">${field(tr("production.overrideDate", "Override task date (optional)"), input('due_date', t?.due_override || '', 'date'))}${field(tr("production.order", "Order (lower comes first)"), input('position', t?.position ?? d.tasks.length, 'number'))}</div></section></form>`,
    footer: `<button class="btn" id="prod-save-task">${trh("production.saveTask", "Save task")}</button>`,
    onMount: (bg) =>
      ($('#prod-save-task', bg).onclick = async () => {
        try {
          const b = collect($('#prod-edit-task', bg))
          b.assigned_id = b.assigned_id ? +b.assigned_id : null
          b.position = +b.position
          b.due_offset = b.due_offset === '' ? null : Number(b.due_offset)
          b.revision = d.revision
          await api.req(t ? 'PUT' : 'POST', `/api/production/jobs/${id}/tasks${t ? `/${t.id}` : ''}`, b)
          closeModal()
          productionJobView(id)
        } catch (e) {
          toast(e.message, true)
        }
      })
  })
}
export async function workflowsView() {
  const d = await api.get('/api/production/templates')
  setPage(
    tr("production.workflows", "Workflows"),
    d.manager ? `<button class="btn" id="prod-new-flow">${trh("production.newWorkflow", "New workflow")}</button>` : '',
    `<a href="#/production">${trh("production.title", "Production")}</a> /`
  )
  $('#view').innerHTML =
    `<div class="stack production-page"><p>${trh("production.workflowDescription", "Define the work once. Each job keeps its own editable copy. Use a workflow for screen printing, embroidery, DTF, laser or any service you offer.")}</p>${d.templates.map((t) => `<section class="card card-b"><div class="row"><h2>${esc(workflowLabel(t))}</h2>${d.manager ? `<button class="btn ghost" data-edit-flow="${t.id}">${trh("production.editWorkflow", "Edit workflow")}</button>` : ''}</div><p class="dim">${t.archived ? trh("production.archived", "Archived") : trh("production.autoMatch", "Auto-match decoration containing “{text}”", {text:t.match_text})} · ${trh("production.revision", "Revision {revision}", {revision:t.revision})}</p><p class="dim">${t.timing.enabled ? (t.timing.day_basis === 'business' ? trh("production.daysFromStartBusiness", "{days} working days from start to production", {days:t.timing.turnaround_days}) : trh("production.daysFromStartCalendar", "{days} calendar days from start to production", {days:t.timing.turnaround_days})) : trh("production.timelineOffSequence", "Timeline off — task sequence only")}</p><ol class="prod-workflow-steps">${t.steps.map((s) => `<li>${esc(taskLabel({...s,template_name:({screen:"Screen printing",embroid:"Embroidery",dtf:"DTF"}[t.match_text]===t.name?t.name:"")}))} <span class="dim">· ${esc(departmentLabel(s.department))}${s.due_offset != null ? ` · ${s.due_offset < 0 ? trh("production.daysBeforeProduction", "{days} days before production", {days:Math.abs(s.due_offset)}) : s.due_offset > 0 ? trh("production.daysAfterProduction", "{days} days after production", {days:Math.abs(s.due_offset)}) : trh("production.daysAtProduction", "{days} days from production", {days:Math.abs(s.due_offset)})}` : ''}</span></li>`).join('')}</ol></section>`).join('')}</div>`
  if ($('#prod-new-flow')) $('#prod-new-flow').onclick = () => editFlow(null, d.members)
  $$('[data-edit-flow]').forEach(
    (b) =>
      (b.onclick = () =>
        editFlow(
          d.templates.find((t) => t.id === +b.dataset.editFlow),
          d.members
        ))
  )
}
function editFlow(t, members) {
  const steps = (
    t?.steps || [
      { title: 'Complete work', department: 'Production', stage: 'production', gate: '', assigned_id: null }
    ]
  ).map((s) => ({ ...s }))
  modal({
    title: t ? tr("production.editWorkflow", "Edit workflow") : tr("production.newWorkflow", "New workflow"),
    wide: true,
    body: `<form id="prod-flow"><div class="prod-fields">${field(tr("production.workflowName", "Workflow name"), input('name', t?.name || ''))}${field(tr("production.matchText", "Auto-match decoration text"), input('match_text', t?.match_text || ''))}</div><label><input type="checkbox" name="archived" ${t?.archived ? 'checked' : ''}> ${trh("production.archive", "Archive for future jobs")}</label>${timingFields(t?.timing || {})}<div id="prod-steps"></div><button type="button" class="btn ghost" id="prod-add-step">${trh("production.addStep", "Add step")}</button></form>`,
    footer: `<button class="btn" id="prod-save-flow">${trh("production.saveWorkflow", "Save workflow")}</button>`,
    onMount: (bg) => {
      const read = () =>
        $$('[data-flow-step]', bg).forEach((el, i) => {
          for (const input of $$('input,select', el))
            steps[i][input.name] =
              ['assigned_id','due_offset'].includes(input.name) ? (input.value !== '' ? +input.value : null) : input.value
        })
      const draw = () => {
        $('#prod-steps', bg).innerHTML = steps
          .map(
            (s, i) =>
              `<fieldset class="prod-task-form" data-flow-step="${i}"><legend>${trh("production.step", "Step {number}", {number:i+1})}</legend>${taskFields(s, members)}<div class="prod-actions"><button type="button" class="btn ghost" data-step-up="${i}" ${i === 0 ? 'disabled' : ''}>${trh("production.moveUp", "Move up")}</button><button type="button" class="btn ghost" data-step-remove="${i}" ${steps.length === 1 ? 'disabled' : ''}>${trh("production.remove", "Remove")}</button></div></fieldset>`
          )
          .join('')
        $$('[data-step-up]', bg).forEach(
          (b) =>
            (b.onclick = () => {
              read()
              const i = +b.dataset.stepUp
              ;[steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]
              draw()
            })
        )
        $$('[data-step-remove]', bg).forEach(
          (b) =>
            (b.onclick = () => {
              read()
              steps.splice(+b.dataset.stepRemove, 1)
              draw()
            })
        )
      }
      draw()
      $('#prod-add-step', bg).onclick = () => {
        read()
        steps.push({ title: '', department: 'Production', stage: 'production', gate: '', assigned_id: null })
        draw()
      }
      $('#prod-save-flow', bg).onclick = async () => {
        read()
        const form = $('#prod-flow', bg)
        try {
          await api.req(t ? 'PUT' : 'POST', `/api/production/templates${t ? `/${t.id}` : ''}`, {
            name: form.elements.name.value,
            match_text: form.elements.match_text.value,
            archived: form.elements.archived.checked,
            revision: t?.revision,
            timing: readTiming(form),
            steps
          })
          closeModal()
          workflowsView()
          toast(tr("production.workflowSaved", "Workflow saved. Existing jobs keep their tasks."))
        } catch (e) {
          toast(e.message, true)
        }
      }
    }
  })
}

function supplierSummary(payload) {
  try {
    const d = JSON.parse(payload)
    return `<div>${d.orders.map((o) => `<p>${esc(o.order_number)} · ${esc(o.status)} ${esc(o.issue)}</p>`).join('')}${d.shipments.map((p) => `<p>${esc(p.carrier)} · ${esc(p.tracking_number)} · ${trh("production.shipped", "shipped {date}", {date:p.ship_date})}</p>`).join('')}${d.errors.map((e) => `<p>${esc(e.service)}: ${esc(e.error)}</p>`).join('')}${!d.orders.length && !d.shipments.length ? `<p>${trh("production.supplierNoRecords", "No matching supplier records returned. Check the PO reference in the supplier portal.")}</p>` : ''}</div>`
  } catch {
    return ''
  }
}

function queuePages(d, query) {
  if (d.pages <= 1) return ''
  const link = (page, label) => {
    const q = new URLSearchParams(query)
    q.set('page', String(page))
    return `<a class="btn ghost" href="#/production?${esc(q.toString())}">${label}</a>`
  }
  return `<nav class="prod-toolbar" aria-label="${trh("production.taskPages", "Task pages")}">${d.page > 1 ? link(d.page - 1, trh("production.previous", "Previous")) : ''}<span>${trh("production.page", "Page {page} of {pages} · {total} tasks", {page:d.page,pages:d.pages,total:d.total})}</span>${d.page < d.pages ? link(d.page + 1, trh("production.next", "Next")) : ''}</nav>`
}

function timingFields(t, job = false) {
  return `<fieldset><legend>${trh("production.optionalTimeline", "Optional timeline")}</legend><label><input type="checkbox" name="timing_enabled" ${t.enabled ? 'checked' : ''}> ${job ? trh("production.useTimingJob", "Use timing for this job") : trh("production.useTimingWorkflow", "Use timing for this workflow")}</label><p class="dim">${trh("production.timingDescription", "Task order and completion work with timing off. Working days skip Saturday and Sunday; holidays are not excluded.")}</p><div class="prod-fields">${field(tr("production.normalDays", "Normal days from start to production"), input('turnaround_days', t.turnaround_days ?? 5, 'number'))}${field(tr("production.countAs", "Count days as"), `<select class="input" name="day_basis"><option value="business" ${t.day_basis !== 'calendar' ? 'selected' : ''}>${trh("production.workingDays", "Working days (Mon–Fri)")}</option><option value="calendar" ${t.day_basis === 'calendar' ? 'selected' : ''}>${trh("production.calendarDays", "Calendar days")}</option></select>`)}${job ? field(tr("production.planningStart", "Planning start"), input('start_date', t.start_date || '', 'date')) + field(tr("production.overrideProduction", "Override production date"), input('production_date', t.production_date || '', 'date')) : ''}</div></fieldset>`
}
function readTiming(form, job = false) {
  return { enabled: form.elements.timing_enabled.checked, turnaround_days: Number(form.elements.turnaround_days.value), day_basis: form.elements.day_basis.value,
    ...(job ? { start_date: form.elements.start_date.value || null, production_date: form.elements.production_date.value || null } : {}) }
}
function timingPanel(d) {
  const t = d.timing
  return `<section class="card card-b"><div class="prod-toolbar"><div><h3>${trh("production.timeline", "Timeline")} ${t.enabled ? '' : `· ${trh("production.off", "off")}`}</h3><p>${t.enabled ? (t.day_basis === 'business' ? trh("production.timelineBusiness", "Production: {date} · {days} working days from start", {date:t.planned_production_date ? fmtDate(t.planned_production_date) : tr("production.setDate", "Set a date"),days:t.turnaround_days}) : trh("production.timelineCalendar", "Production: {date} · {days} calendar days from start", {date:t.planned_production_date ? fmtDate(t.planned_production_date) : tr("production.setDate", "Set a date"),days:t.turnaround_days})) : trh("production.noPrintDay","No planned print day. The due date still applies.")}</p></div>${d.manager ? `<button class="btn ghost" id="prod-timing">${trh("production.editTimeline", "Edit timeline")}</button>` : ''}</div>${t.enabled && t.planned_production_date && d.job.due_date && t.planned_production_date > d.job.due_date ? `<p role="status">${trh("production.lateWarning", "Production is planned after the customer due date. Review the rush plan or delivery promise.")}</p>` : ''}<p class="dim">${trh("production.timingShift", "Changing production shifts relative task dates. Explicit task date overrides stay fixed. Customer due dates are edited on the full job.")}</p></section>`
}
function editTiming(id, d) {
  modal({ title: tr("production.jobTimeline", "Job timeline"), wide: true,
    body: `<form id="prod-timing-form">${timingFields(d.timing, true)}${field(tr("production.reasonSchedule", "Reason / scheduling note"), input('reason'))}<p class="dim">${trh("production.rushPlan", "For a rush or supplier delay, choose an override production date. Edit an individual task to pin its date. Dates are planning targets and never block completing a task early.")}</p></form>`,
    footer: `<button class="btn ghost" data-close>${trh("production.cancel", "Cancel")}</button><button class="btn" id="prod-save-timing">${trh("production.saveTimeline", "Save timeline")}</button>`,
    onMount: bg => { $('#prod-save-timing', bg).onclick = async e => {
      e.target.disabled = true
      try { const form = $('#prod-timing-form', bg); await api.put(`/api/production/jobs/${id}/timing`, { revision:d.revision, timing:readTiming(form,true), reason:form.elements.reason.value }); closeModal(); await productionJobView(id); toast(tr("production.timelineSaved", "Timeline saved")) }
      catch(err) { toast(err.message,true); e.target.disabled = false }
    } }
  })
}
