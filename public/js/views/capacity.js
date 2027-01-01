import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as px, th as pxh } from '../i18n.js'
const reasonMessages={"This job is no longer active.":"prod-extra.capacity.reason-0","The workflow has no production task to review.":"prod-extra.capacity.reason-1","Review the workflow task stages and completion status.":"prod-extra.capacity.reason-2","The workflow records production as finished or skipped.":"prod-extra.capacity.reason-3","Multiple production steps need a manual remaining-time review.":"prod-extra.capacity.reason-4","This job is past production on the board.":"prod-extra.capacity.reason-5","Set or review the current production stage.":"prod-extra.capacity.reason-6","Review the saved garment-line method information.":"prod-extra.capacity.reason-7","Choose an explicit screenprinting method, or schedule this work manually.":"prod-extra.capacity.reason-8","Pending screenprinting work.":"prod-extra.capacity.reason-9","This run exceeds the five-year model horizon. Review smaller runs.":"prod-extra.capacity.reason-10","Add a valid piece count before estimating press time.":"prod-extra.capacity.reason-11","This date checker models screenprinting only. Review other or unspecified methods manually.":"prod-extra.capacity.reason-12","Enter a piece count to check.":"prod-extra.capacity.reason-13","That is more press time than the shop has in the next five years — split it into smaller runs, or raise the capacity settings.":"prod-extra.capacity.reason-14"}
function reasonText(raw){if(Object.hasOwn(reasonMessages,raw))return px(reasonMessages[raw],raw);let m;if((m=/^Outside the screenprinting model: (.+)\. Review this work manually\.$/.exec(raw||'')))return px("prod-extra.capacity.reason-method","Outside the screenprinting model: {methods}. Review this work manually.",{methods:m[1].split(",").map(label=>enumText("decoration",label.trim(),label.trim())).join(", ")});if((m=/^(\d+) active jobs? need a manual capacity review\. Resolve the quantities, methods or workflow steps before using a print-date estimate\.$/.exec(raw||'')))return px("prod-extra.capacity.reason-review","{count} active jobs need a manual capacity review. Resolve the quantities, methods or workflow steps before using a print-date estimate.",{count:m[1]});return raw}
import { api, $, $$, esc, setPage, empty, on, go, fmtDate, today, toast, onOnce, localDay, announce, shopLocale } from '../core.js'

// This page estimates screenprinting presswork. It does not commit a production or shipping date.
let viewRequest = 0
let promiseTimer

const hrs = (m) => px("prod-extra.capacity.hours","{hours}h",{hours:new Intl.NumberFormat(shopLocale(),{maximumFractionDigits:1}).format(Math.round(m/60*10)/10)})
const dow = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(shopLocale(), { weekday: 'short', timeZone:'UTC' })
const dnum = (d) => new Date(`${d}T12:00:00`).getDate()

export async function capacityView() {
  const request = ++viewRequest
  clearTimeout(promiseTimer)
  setPage(px("prod-extra.capacity.capacity","Capacity"), '', ("<span class=\"dim\">" + pxh("prod-extra.capacity.shop","Shop") + "</span>"))
  $('#view').innerHTML = ("<div id=\"capacity-loading\" class=\"dim\" role=\"status\">" + pxh("prod-extra.capacity.reading-the-press-schedule","Reading the press schedule…") + "</div>")
  const loading = $('#capacity-loading')
  try {
    const d = await api.get('/api/capacity')
    if (request !== viewRequest || !loading.isConnected) return
    render(d)
  } catch (error) {
    if (request !== viewRequest || !loading.isConnected) return
    loading.innerHTML = `<p role="alert">${esc(error.message)}</p><button class="btn" id="capacity-retry">${pxh("prod-extra.capacity.try-again","Try again")}</button>`
    $('#capacity-retry').onclick = capacityView
  }
}

function render(d, draft = {}) {
  clearTimeout(promiseTimer)
  const complete = d.scope_complete === true
  const modeled = d.modeled_count ?? 0
  const unresolved = d.unresolved || []
  const cap = d.capacity
  const maxLoad = Math.max(cap.minutes, ...d.timeline.map((t) => t.load), 1)
  const bar = (t) => {
    const h = Math.round((t.load / maxLoad) * 100)
    const full = t.pct >= 100
    const cls = full ? 'full' : t.pct >= 70 ? 'busy' : t.load > 0 ? 'open' : 'free'
    return `<div class="cap-day" title="${fmtDate(t.date)} — ${hrs(t.load)} of ${hrs(t.capacity)} booked (${t.pct}%)">
      <div class="cap-track"><div class="cap-fill ${cls}" style="height:${Math.max(t.load > 0 ? 6 : 0, h)}%"></div>
        <div class="cap-cap" style="bottom:${Math.round((cap.minutes / maxLoad) * 100)}%"></div></div>
      <div class="cap-d">${dow(t.date)}</div><div class="cap-n">${dnum(t.date)}</div>
    </div>`
  }

  $('#view').innerHTML = `
    <div id="capacity-page">
    <p class="dim">${pxh("prod-extra.capacity.explanation","Screenprinting presswork only. Dates estimate the last piece off the press; allow separate time for materials, artwork, QC, packing and delivery. Weekdays use {zone}, without holidays or downtime.",{zone:d.calendar_timezone || px('prod-extra.capacity.server-calendar','the server’s local calendar')})}</p>
    ${!complete ? `<div class="card card-b" role="status"><strong>${unresolved.length===1?pxh("prod-extra.capacity.review-jobs-one","{count} active job need review",{count:unresolved.length || d.unresolved_count || px('prod-extra.capacity.some','Some')}):pxh("prod-extra.capacity.review-jobs-many","{count} active jobs need review",{count:unresolved.length || d.unresolved_count || px('prod-extra.capacity.some','Some')})}</strong><p>${pxh("prod-extra.capacity.the-load-below-is-partial-review-excluded-methods-quantities-or-work","The load below is partial. Review excluded methods, quantities or workflow steps before using a print-date estimate.")}</p></div>` : ''}
    <div class="kpis">
      <div class="kpi ${d.backlogDays >= 5 ? 'warn' : ''}"><div class="lbl">${pxh("prod-extra.capacity.modeled-work-through","Modeled work through")}</div>
        <div class="val" style="font-size:20px">${d.bookedThrough ? fmtDate(d.bookedThrough) : '—'}</div>
        <div class="sub">${d.backlogDays===1?pxh("prod-extra.capacity.queued-days-one","{count} working day queued",{count:d.backlogDays}):pxh("prod-extra.capacity.queued-days-many","{count} working days queued",{count:d.backlogDays})}</div></div>
      <div class="kpi info"><div class="lbl">${pxh("prod-extra.capacity.unallocated-model-hours","Unallocated model hours")}</div><div class="val">${pxh("prod-extra.capacity.hours","{hours}h",{hours:new Intl.NumberFormat(shopLocale()).format(d.freeHoursThisWeek)})}</div>
        <div class="sub">${complete ? px("prod-extra.capacity.next-days","next five working days · presswork only") : px("prod-extra.capacity.partial-queue","partial queue · capacity not confirmed")}</div></div>
      <div class="kpi"><div class="lbl">${pxh("prod-extra.capacity.modeled-presswork","Modeled presswork")}</div><div class="val">${pxh("prod-extra.capacity.hours","{hours}h",{hours:new Intl.NumberFormat(shopLocale()).format(d.bookedHours)})}</div>
        <div class="sub">${modeled===1?pxh("prod-extra.capacity.modeled-jobs-one","{count} modeled job",{count:modeled}):pxh("prod-extra.capacity.modeled-jobs-many","{count} modeled jobs",{count:modeled})}</div></div>
      <div class="kpi ${d.atRiskCount ? 'bad' : ''}"><div class="lbl">${pxh("prod-extra.capacity.past-their-production-date","Past their production date")}</div><div class="val">${d.atRiskCount}</div>
        <div class="sub">${d.atRiskCount ? px("prod-extra.capacity.dates-review","modeled jobs only — review dates below") : complete ? px("prod-extra.capacity.no-overruns","no modeled date overruns") : px("prod-extra.capacity.unresolved-not-included","unresolved work is not included")}</div></div>
    </div>

    <div class="cols" style="align-items:start">
      <div class="stack">
        <div class="card promise">
          <div class="card-h"><h3>${pxh("prod-extra.capacity.check-a-screenprint-run","Check a screenprint run")}</h3><div class="spacer"></div>
            <span class="dim" style="font-size:11.5px">${pxh("prod-extra.capacity.estimated-print-finish-not-a-shipping-promise","Estimated print finish, not a shipping promise")}</span></div>
          <div class="card-b">
            <div class="promise-grid">
              <label>${pxh("prod-extra.capacity.pieces","Pieces")}<input type="number" id="pq" min="1" value="${esc(draft.pieces || 144)}" inputmode="numeric"></label>
              <label>${pxh("prod-extra.capacity.colors-screens","Colors / screens")}<input type="number" id="pc" min="1" max="12" value="${esc(draft.colors || 3)}" inputmode="numeric"></label>
              <label>${pxh("prod-extra.capacity.print-by","Print by")}<input type="date" id="pd" value="${esc(draft.due ?? nextFriday())}"></label>
            </div>
            <div id="promise-out" class="promise-out" role="status" aria-live="polite" aria-atomic="true"></div>
          </div>
        </div>

        <div class="card">
          <div class="card-h"><h3>${pxh("prod-extra.capacity.modeled-press-load-two-weeks","Modeled press load · two weeks")}</h3><div class="spacer"></div>
            <span class="dim" style="font-size:11.5px">${pxh("prod-extra.capacity.day-capacity","{hours}/day capacity",{hours:hrs(cap.minutes)})}</span></div>
          <div class="card-b"><div class="cap-strip">${d.timeline.map(bar).join('')}</div>
            <div class="cap-legend">
              <span><i class="sw free"></i>${pxh("prod-extra.capacity.open","Open")}</span><span><i class="sw open"></i>${pxh("prod-extra.capacity.booked","Booked")}</span>
              <span><i class="sw busy"></i>${pxh("prod-extra.capacity.nearly-full","Nearly full")}</span><span><i class="sw full"></i>${pxh("prod-extra.capacity.solid","Solid")}</span>
              <span class="dim">${pxh("prod-extra.capacity.capacity-line","— capacity line")}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="stack">
        <div class="card model">
          <div class="card-h"><h3>${pxh("prod-extra.capacity.screenprinting-model","Screenprinting model")}</h3><div class="spacer"></div>
            ${d.can_manage === true ? ("<button class=\"btn ghost sm\" id=\"model-toggle\" aria-controls=\"model-edit\" aria-expanded=\"false\">" + pxh("prod-extra.capacity.adjust","Adjust") + "</button>") : ''}</div>
          <div class="card-b">
            <div class="model-formula">
              ${pxh("prod-extra.capacity.stations-formula","{count} presses",{count:cap.stations})} ×
              ${pxh("prod-extra.capacity.hours","{hours}h",{hours:cap.hours})} ×
              ${pxh("prod-extra.capacity.utilization-formula","{percent}% real print time",{percent:cap.utilizationPct})} =
              <strong style="color:var(--accent)">${pxh("prod-extra.capacity.daily-hours","{hours}/day",{hours:hrs(cap.minutes)})}</strong>
            </div>
            <p class="dim" style="font-size:11.5px;margin-top:8px;line-height:1.55">${pxh("prod-extra.capacity.set-these-assumptions-from-your-shop-s-measured-throughput-one-job-u","Set these assumptions from your shop’s measured throughput. One job uses at most one press at a time; separate jobs can use parallel presses. This model does not measure live machine or employee availability.")}</p>
            ${d.can_manage === true ? `<div id="model-edit" hidden>
              <div class="model-grid">
                <label>${pxh("prod-extra.capacity.presses-stations","Presses / stations")}<input type="number" id="ms" min="1" max="20" value="${cap.stations}"></label>
                <label>${pxh("prod-extra.capacity.working-hours-day","Working hours / day")}<input type="number" id="mh" min="1" max="24" step="0.5" value="${cap.hours}"></label>
                <label>${pxh("prod-extra.capacity.real-print-time","Real print time %")}<input type="number" id="mu" min="5" max="100" value="${cap.utilizationPct}"></label>
              </div>
              <button class="btn sm" id="model-save" style="margin-top:10px">${pxh("prod-extra.capacity.save-recompute","Save & recompute")}</button>
              <div id="model-error" role="alert"></div>
            </div>` : ("<p class=\"dim\">" + pxh("prod-extra.capacity.an-owner-or-manager-can-adjust-these-assumptions","An owner or manager can adjust these assumptions.") + "</p>")}
          </div>
        </div>

        ${unresolved.length ? `<div class="card"><div class="card-h"><h3>${pxh("prod-extra.capacity.needs-a-manual-review","Needs a manual review")}</h3></div><div class="card-b"><ul class="cap-review-list">${unresolved.map(job => `<li><a href="#/jobs/${encodeURIComponent(job.id)}">${esc(job.job_number || job.title || 'Job')}</a>: ${esc(reasonText(job.reason))}</li>`).join('')}</ul></div></div>` : ''}
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-h"><h3>${pxh("prod-extra.capacity.active-jobs-and-model-coverage","Active jobs and model coverage")}</h3><div class="spacer"></div>
        <a class="btn ghost sm" href="#/board">${pxh("prod-extra.capacity.open-board","Open board")}</a></div>
      ${d.jobs.length ? `<table class="tbl stack">
        <thead><tr><th>${pxh("prod-extra.capacity.job","Job")}</th><th class="num">${pxh("prod-extra.capacity.press-time","Press time")}</th><th>${pxh("prod-extra.capacity.production-due","Production due")}</th><th>${pxh("prod-extra.capacity.estimated-print-finish","Estimated print finish")}</th><th class="num">${pxh("prod-extra.capacity.status","Status")}</th></tr></thead>
        <tbody>${[...d.jobs].sort(byDue).map(jobRow).join('')}</tbody></table>
        <div class="card-b" style="border-top:1px solid var(--line);font-size:11.5px">
          <span class="dim">${pxh("prod-extra.capacity.sooner-due-modeled-jobs-claim-the-press-first-finishing-or-skipping","Sooner-due modeled jobs claim the press first. Finishing or skipping production removes its load; QC and shipping do not reserve the press again. Custom workflows with unresolved production steps require manual review. The calendar remains your independent plan.")}</span></div>`
        : empty('capacity', px("prod-extra.capacity.no-active-jobs","No active jobs"), px("prod-extra.capacity.jobs-with-known-screenprinting-work-appear-in-this-model","Jobs with known screenprinting work appear in this model."))}
    </div></div>`

  wire(d)
}

const byDue = (a, b) => (a.due || '9999') < (b.due || '9999') ? -1 : (a.due || '9999') > (b.due || '9999') ? 1 : 0

function jobRow(j) {
  const late = j.daysLate > 0
  const unresolved = j.scope_state === 'unresolved'
  const finished = j.scope_state === 'finished'
  const status = unresolved ? ("<span class=\"pill amber\">" + pxh("prod-extra.capacity.needs-review","needs review") + "</span>")
    : finished ? ("<span class=\"pill gray\">" + pxh("prod-extra.capacity.presswork-finished","presswork finished") + "</span>")
      : late ? `<span class="pill red">${pxh("prod-extra.capacity.past-due","{count}d past due",{count:j.daysLate})}</span>` : ("<span class=\"pill gray\">" + pxh("prod-extra.capacity.modeled","modeled") + "</span>")
  return `<tr class="click" data-job="${j.id}">
    <td data-label="Job"><div style="font-weight:600">${esc(j.title || 'Untitled')}</div>
      <div class="mono">${esc(j.job_number || '')}${j.rush ? (" · <span style=\"color:var(--red)\">" + pxh("prod-extra.capacity.rush","RUSH") + "</span>") : ''}${j.contact_name ? ' · ' + esc(j.contact_name) : ''}</div></td>
    <td data-label="Press time" class="num">${unresolved || finished ? '<span class="dim">—</span>' : hrs(j.minutes)}</td>
    <td data-label="Production due">${j.due ? fmtDate(j.due) : '<span class="dim">—</span>'}</td>
    <td data-label="Estimated print finish">${j.projectedFinish ? `<strong style="color:${late ? 'var(--amber)' : 'var(--txt)'}">${fmtDate(j.projectedFinish)}</strong>` : '<span class="dim">—</span>'}</td>
    <td data-label="Model status" class="num">${status}${j.reason ? `<div class="dim" style="font-size:11.5px;margin-top:4px">${esc(reasonText(j.reason))}</div>` : ''}</td>
  </tr>`
}

function wire(d) {
  onOnce($('#view'), '[data-job]', (_e, el) => go(`/jobs/${el.dataset.job}`))
  const page = $('#capacity-page')
  const out = $('#promise-out')
  const quantity = $('#pq'), colorCount = $('#pc'), wanted = $('#pd')
  let request = 0, saving = false
  const active = () => page.isConnected
  const runPromise = () => {
    if (!active()) return
    const current = ++request
    const pieces = Number(quantity.value) || 0
    const colors = Number(colorCount.value) || 1
    const due = wanted.value || ''
    if (pieces <= 0) { out.innerHTML = ("<div class=\"dim\" style=\"font-size:12.5px\">" + pxh("prod-extra.capacity.enter-a-piece-count","Enter a piece count.") + "</div>"); return }
    out.innerHTML = ("<div class=\"dim\">" + pxh("prod-extra.capacity.checking-the-screenprinting-model","Checking the screenprinting model…") + "</div>")
    api.post('/api/capacity/promise', { pieces, colors, due_date: due, decoration: 'Screen Print' }).then((r) => {
      if (!active() || current !== request) return
      if (!r.earliestFinish) {
        const why = reasonText(r.reason) || px("prod-extra.capacity.not-place","The scheduler could not place this run.")
        const head = r.beyondHorizon ? px("prod-extra.capacity.not-schedulable","Not schedulable") : px("prod-extra.capacity.cannot-check-yet","Cannot check yet")
        out.innerHTML = `<div class="promise-verdict no"><div class="pv-main">${esc(head)}</div><div class="pv-note">${esc(why)}</div></div>`
        announce(`${head}. ${why}`)
        return
      }
      if (r.scope_complete !== true || r.feasible === null) {
        out.innerHTML = ("<div class=\"dim\">" + pxh("prod-extra.capacity.capacity-coverage-is-incomplete-refresh-and-review-the-active-jobs-b","Capacity coverage is incomplete. Refresh and review the active jobs before estimating a print date.") + "</div>")
        return
      }
      const finishStr = fmtDate(r.earliestFinish)
      const cushion = Number(r.slackDays) || 0
      let verdict, cls, note
      if (!due) { verdict = px("prod-extra.capacity.promise-finish","Estimated print finish: {date}",{date:finishStr}); cls = 'ok'; note = `${r.hours}h of press time · ${r.workingDaysOut} working day${r.workingDaysOut === 1 ? '' : 's'} out` }
      else if (r.feasible) { verdict = px("prod-extra.capacity.promise-fit","Print model fits by {date}",{date:finishStr}); cls = 'ok'; note = cushion > 0 ? `${cushion} working day${cushion === 1 ? '' : 's'} before ${fmtDate(due)}` : `lands on ${fmtDate(due)} — no model slack` }
      else { verdict = px("prod-extra.capacity.promise-exceeds","Print model exceeds {date}",{date:fmtDate(due)}); cls = 'no'; note = `estimated print finish is ${finishStr} — ${Math.abs(cushion)} working day${Math.abs(cushion) === 1 ? '' : 's'} after the requested date. Review the production plan.` }
      note += ' '+px("prod-extra.capacity.prerequisites","Allow separate time for prerequisites, QC and delivery.")
      out.innerHTML = `<div class="promise-verdict ${cls}"><div class="pv-main">${esc(verdict)}</div><div class="pv-note">${esc(note)}</div></div>`
      announce(`${verdict}. ${note}`)
    }).catch((e) => { if (active() && current === request) out.innerHTML = `<div class="dim">${esc(e.message)}</div>` })
  }
  ;['#pq', '#pc', '#pd'].forEach((sel) => on($(sel).closest('.promise-grid'), sel, () => {
    ++request // Invalidate on input, before the debounce can start a replacement request.
    clearTimeout(promiseTimer)
    if (!active()) return
    out.innerHTML = ("<div class=\"dim\">" + pxh("prod-extra.capacity.waiting-for-your-changes","Waiting for your changes…") + "</div>")
    promiseTimer = setTimeout(runPromise, 250)
  }, 'input'))
  runPromise()

  const toggle = $('#model-toggle'), save = $('#model-save')
  if (toggle) toggle.onclick = () => { if (!active()) return; const edit = $('#model-edit'); edit.hidden = !edit.hidden; toggle.setAttribute('aria-expanded', String(!edit.hidden)) }
  if (save) save.onclick = async () => {
    if (!active() || saving) return
    const inputs = [$('#ms'), $('#mh'), $('#mu')]
    if (inputs.some(input => input.reportValidity && !input.reportValidity())) return
    const body = { capacity_stations: inputs[0].value, capacity_hours_per_day: inputs[1].value, utilization_pct: inputs[2].value }
    const error = $('#model-error')
    saving = true; save.disabled = true; save.textContent = px("prod-extra.capacity.saving","Saving…"); error.textContent = ''
    inputs.forEach(input => { input.disabled = true })
    try {
      const result = await api.put('/api/capacity/settings', body)
      if (!active()) return
      render(result, { pieces: quantity.value, colors: colorCount.value, due: wanted.value }); toast(px("prod-extra.capacity.capacity-updated","Capacity updated"))
      $('#model-toggle')?.focus()
    } catch (e) { if (active()) error.textContent = e.message }
    finally { saving = false; if (active()) { save.disabled = false; save.textContent = px("prod-extra.capacity.save-recompute","Save & recompute"); inputs.forEach(input => { input.disabled = false }) } }
  }
}

/** A sensible default target for the promise tool — the coming Friday. */
function nextFriday() {
  const d = new Date(`${today()}T12:00:00`)
  d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7 || 7))
  return localDay(d)
}
