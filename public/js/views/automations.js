import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, $$, el, esc, relTime, setPage, empty, toast, on, modal, closeModal, confirmModal } from '../core.js'

/**
 * Automations — GHL's model, print-shop triggers, never metered.
 *
 * The run log is the point. Shops distrust automation because they can't see what it did
 * to their customers; every fire is logged with what it sent and to whom.
 */
let cfg = null

export async function automationsView() {
  setPage(settingT("tools-extra.automations.kad1fb9ec0cb3","Automations"), `<button class="btn ghost" id="run-tick">${settingH("tools-extra.automations.kcac1cc1588a3","Run timed rules now")}</button><button class="btn primary" id="new-auto">${settingH("tools-extra.automations.k64edbb22f657","+ New automation")}</button>`)
  const d = await api.get('/api/automations')
  cfg = d

  const trigLabel = k => enumText('automation-trigger',k,d.triggers.find(t=>t.key===k)?.label || k)
  const actLabel = k => enumText('automation-action',k,d.actions.find(a=>a.key===k)?.label || k)

  // #view persists across renders, so delegations live on #au-body — rebuilt each pass,
  // which is what stops the delete/toggle handlers stacking and firing N times on the Nth click.
  $('#view').innerHTML = `
    <div id="au-body">
    <div class="kpis">
      <div class="kpi"><div class="lbl">${settingH("tools-extra.automations.kad33c06b8494","Active rules")}</div><div class="val">${d.stats.enabled}</div>
        <div class="sub">${settingH("tools-extra.automations.k0981854933a5","Switched on now")}</div></div>
      <div class="kpi info"><div class="lbl">${settingH("tools-extra.automations.ke49310cc3301","Ran this week")}</div><div class="val">${d.stats.runs_7d}</div>
        <div class="sub">${settingH("tools-extra.automations.kcf37cb26f84c","Work you didn't do by hand")}</div></div>
      <div class="kpi"><div class="lbl">${settingH("tools-extra.automations.k1c3ed41f30d3","Total fires")}</div><div class="val">${d.stats.total_runs}</div>
        <div class="sub">${settingH("tools-extra.automations.kc53e8c4fa46d","Since setup")}</div></div>
      <div class="kpi ${d.stats.pending ? 'info' : ''}"><div class="lbl">${settingH("tools-extra.automations.k14709a6e8a2d","In a sequence")}</div><div class="val">${d.stats.pending || 0}</div>
        <div class="sub">${d.stats.parked ? `${d.stats.parked} stopped` : settingT("settings-extra.automations.k1db0cd40048a","Waiting mid-drip")}</div></div>
    </div>

    ${(d.pending || []).length ? `<div class="card" style="margin-bottom:14px">
      <div class="card-h"><h3>${settingH("tools-extra.automations.k14709a6e8a2d","In a sequence")}</h3><div class="spacer"></div>
        <span class="dim" style="font-size:12px">${settingH("tools-extra.automations.kf0caec712807","who is mid-drip, and what is holding them up")}</span></div>
      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>${settingH("tools-extra.automations.kbf3763383aaf","Customer")}</th><th>${settingH("tools-extra.automations.k62845f31a2fe","Rule")}</th><th>${settingH("tools-extra.automations.k298a9207a732","Next step")}</th><th>${settingH("tools-extra.automations.k920e413c7d41","Status")}</th><th class="num"></th></tr></thead>
        <tbody>${d.pending.map((p) => {
          const rule = d.automations.find((a) => a.id === p.automation_id)
          const stopped = !!p.status
          const why = p.status === 'orphaned' ? (p.note || settingT("settings-extra.automations.kf88c8106c134","the record it was about is gone"))
            : p.status === 'failed' ? (p.note || settingT("settings-extra.automations.ke41a7a628e86","the step kept failing"))
              : p.note || (rule && !rule.enabled ? settingT("settings-extra.automations.kff7309e941e3","the rule is switched off") : '')
          const recipientDocument=Number.isSafeInteger(p.invoice_id)?`/invoices/${p.invoice_id}`:Number.isSafeInteger(p.estimate_id)?`/estimates/${p.estimate_id}`:null
          return `<tr data-pending="${p.id}">
            <td style="font-weight:600">${esc(p.label || '—')}</td>
            <td>${esc(p.automation_name || '')}</td>
            <td class="dim" style="font-size:12px">${stopped ? '—' : relTime(p.due_at)}</td>
            <td>${stopped || why
              ? `<span class="pill ${stopped ? 'red' : 'gray'}" title="${esc(why)}">${enumHtml('automation-status',p.status || 'paused')}</span>`
              : ("<span class=\"pill gray\">"+settingH("tools-extra.automations.k80cfa3e7f28d","waiting")+"</span>")}${why ? `<div class="dim" style="font-size:11px;margin-top:2px">${esc(why)}</div>` : ''}</td>
            <td class="num">${p.status==='recipient_review' && recipientDocument?`<a class="btn ghost sm" href="#${recipientDocument}">${settingH("tools-extra.automations.k8612007e996d","Review document")}</a> `:''}${stopped && p.status!=='recipient_review' ? `<button class="btn ghost sm" data-resume="${p.id}">${settingH("tools-extra.automations.kd640c7421da0","Resume")}</button> ` : ''}<button class="btn ghost sm" data-cancel-seq="${p.id}">${settingH("tools-extra.automations.k19766ed6ccb2","Cancel")}</button></td>
          </tr>`
        }).join('')}</tbody></table></div>
    </div>` : ''}

    <div class="cols">
      <div class="card">
        <div class="card-h"><h3>${settingH("tools-extra.automations.k4228aeb07c41","Rules")}</h3><div class="spacer"></div><span class="dim" style="font-size:12px">${settingH("display-labels.auto.total","Total: {count}",{count:d.automations.length})}</span></div>
        ${d.automations.length ? `<div>${d.automations.map((a) => `
          <div class="autorow ${a.enabled ? '' : 'off'}" data-edit="${a.id}">
            <label class="tog" data-nodrag>
              <input type="checkbox" data-toggle="${a.id}" aria-label="${settingH("display-labels.auto.enable","Enable {name}",{name:a.name})}" ${a.enabled ? 'checked' : ''}><span></span>
            </label>
            <div class="au-main">
              <div class="au-name">${esc(a.name)}</div>
              <div class="au-flow">
                <span class="au-when">${esc(trigLabel(a.trigger))}${a.params?.days ? ` · ${esc(String(a.params.days))}d` : ''}${a.params?.stage ? ` · ${esc(enumText('job-stage',a.params.stage))}` : ''}${a.params?.status_id ? ` · ${esc(d.triggers.find((t) => t.key === a.trigger)?.param?.labels?.[a.params.status_id] || settingT("settings-extra.automations.k605eb2d20de6","deleted status"))}` : ''}</span>
                ${a.needs_setup ? ("<span class=\"au-if\" title=\""+settingH("tools-extra.automations.kd145e6e543a6","This rule names no stage, so it cannot run. Open it and choose one.")+"\">"+settingH("tools-extra.automations.kdd706573e74d","needs setup")+"</span>") : ''}
                ${(a.conditions || []).length ? `<span class="au-if">if ${a.conditions.map((c) => `${enumHtml('automation-condition',c.key)} ${esc(String(c.value))}`).join(' & ')}</span>` : ''}
                <span class="au-arrow">→</span>
                ${(a.actions || []).map((x) => x.key === 'wait'
                  ? `<span class="au-wait">${settingH("display-labels.auto.wait-days","Wait {count} d",{count:x.config?.days||1})}</span>`
                  : `<span class="au-do">${esc(actLabel(x.key))}</span>`).join('')}
              </div>
            </div>
            <div class="au-meta">
              ${a.run_count ? `<div class="au-count">${a.run_count}×</div><div class="dim" style="font-size:10px">${relTime(a.last_run_at)}</div>` : ("<div class=\"dim\" style=\"font-size:10.5px\">"+settingH("tools-extra.automations.kde5f9d00b872","never run")+"</div>")}
            </div>
            <button class="del" data-del="${a.id}" data-nodrag title="${settingH("tools-extra.automations.ke2d0a54968ea","Delete")}" aria-label="${settingH("display-labels.auto.delete","Delete the automation {name}",{name:a.name})}">&times;</button>
          </div>`).join('')}</div>`
          : empty('automations', settingT("tools-extra.automations.kb777509a8aea","No automations yet"), settingT("tools-extra.automations.k96a618acd956","Rules run themselves so you stop chasing people by hand."))}
      </div>

      <div class="card">
        <div class="card-h"><h3>${settingH("tools-extra.automations.k969fc3f07d71","What they did")}</h3>${d.failed_runs ? `<span class="pill red">${settingH("display-labels.auto.failed-count","Failed: {count}",{count:d.failed_runs})}</span>` : ''}<div class="spacer"></div><a class="btn ghost sm" href="#/outbox">${settingH("tools-extra.automations.k49668afa9237","Outbox")}</a></div>
        <div class="card-b" style="max-height:520px;overflow-y:auto">
          ${d.runs.length ? `<div class="tl">${d.runs.map((r) => `
            <div class="tl-i ${r.status === 'ran' ? '' : 'gray'}">
              <div class="tx" style="font-size:12.5px">
                <strong>${esc(r.automation_name || '')}</strong>
                ${r.status === 'ran' ? '' : `<span class="pill ${r.status === 'error' ? 'red' : 'gray'}">${enumHtml('automation-status',r.status)}</span>`}
              </div>
              <div class="dim" style="font-size:11.5px;margin-top:2px">${esc(r.entity_label || '')} — ${esc(r.detail || '')}</div>
              <div class="dt">${relTime(r.created_at)}${r.status === 'error' || /: skipped/.test(r.detail || '') ? ` · <button class="btn ghost sm" data-retry-run="${r.id}">${settingH("tools-extra.automations.kd8b8392e2c54","Try again")}</button>` : ''}</div>
            </div>`).join('')}</div>`
            : ("<div class=\"dim\">"+settingH("tools-extra.automations.kbefc61d9af39","Nothing has fired yet. Hit “Run timed rules now” to see them work.")+"</div>")}
        </div>
      </div>
    </div>
    </div>`

  on($('#au-body'), '[data-toggle]', async (e, t) => {
    e.stopPropagation()
    // The checkbox has ALREADY flipped before this runs. A failure that only toasted would leave
    // it showing Off on a rule that is still on and still texting customers, so the re-render is
    // outside the catch: either way the checkbox goes back to what the server says.
    try {
      await api.put(`/api/automations/${t.dataset.toggle}`, { enabled: t.checked })
      toast(t.checked ? settingT("settings-extra.automations.kdd30e80cecfb","Automation on") : settingT("settings-extra.automations.k79112a7f368d","Automation paused"))
    } catch (err) { toast(err.message, true) }
    automationsView()
  }, 'change')

  on($('#au-body'), '[data-del]', (e, t) => {
    e.stopPropagation()
    const a = d.automations.find((x) => x.id === +t.dataset.del)
    confirmModal(settingT("tools-extra.automations.ke68e23dc04b0","Delete automation?"), `“${a.name}” will stop running.`, async () => {
      await api.del(`/api/automations/${t.dataset.del}`)
      toast(settingT("tools-extra.automations.kca8e1bb2621a","Automation deleted"))
      automationsView()
    })
  })

  on($('#au-body'), '[data-edit]', (e, t) => {
    if (e.target.closest('[data-nodrag]')) return
    autoForm(d.automations.find((x) => x.id === +t.dataset.edit))
  })

  on($('#au-body'), '[data-retry-run]', async (e, t) => {
    e.stopPropagation()
    try {
      const out = await api.post(`/api/automations/runs/${t.dataset.retryRun}/retry`)
      // Naming the step matters: a retry no longer re-runs the whole rule, and an owner who is
      // about to press this on a chase that already emailed the customer deserves to be told so.
      toast(`Queued — it picks up at step ${(out?.resume_at || 0) + 1} on the next sweep`)
    }
    catch (err) { toast(err.message, true) }
    automationsView()
  })

  on($('#au-body'), '[data-resume]', async (e, t) => {
    e.stopPropagation()
    try {
      const out = await api.post(`/api/automations/pending/${t.dataset.resume}/resume`)
      toast(`Sequence resumed — picking up at step ${(out?.resume_at || 0) + 1}`)
    }
    catch (err) { toast(err.message, true) }
    automationsView()
  })

  on($('#au-body'), '[data-cancel-seq]', (e, t) => {
    e.stopPropagation()
    const p = (d.pending || []).find((x) => x.id === +t.dataset.cancelSeq)
    confirmModal(settingT("tools-extra.automations.k34786ed7c846","Cancel this sequence?"), `${p?.label || settingT("settings-extra.automations.ka810692f2fbf","This customer")} will get no more steps of “${p?.automation_name || settingT("settings-extra.automations.k05a4d598fdd5","this rule")}”.`, async () => {
      await api.del(`/api/automations/pending/${t.dataset.cancelSeq}`)
      toast(settingT("tools-extra.automations.k8b1fbc31cf4c","Sequence cancelled"))
      automationsView()
    }, settingT("tools-extra.automations.kfd69465a6cab","Cancel sequence"))
  })

  $('#new-auto').onclick = () => autoForm(null)
  if (new URLSearchParams(location.hash.split('?')[1] || '').get('new')) { history.replaceState(null, '', location.hash.split('?')[0]); autoForm(null) }
  $('#run-tick').onclick = async () => {
    const r = await api.post('/api/automations/tick')
    toast(r.fired.length ? `${r.fired.length} automation${r.fired.length === 1 ? '' : 's'} fired` : 'Nothing was due — already handled')
    automationsView()
  }
}

/* ---------- builder ---------- */

function autoForm(a) {
  const isNew = !a
  const state = {
    name: a?.name || '',
    trigger: a?.trigger || 'estimate.stale',
    params: { ...(a?.params || {}) },
    conditions: [...(a?.conditions || [])],
    actions: a?.actions?.length ? JSON.parse(JSON.stringify(a.actions)) : [{ key: 'email.customer', config: { subject: '', body: '' } }],
  }

  const bg = modal({
    title: isNew ? settingT("settings-extra.automations.kdb87a63d537e","New automation") : settingT("settings-extra.automations.kb16f31c12b91","Edit automation"),
    wide: true,
    body: `<div class="field"><label>${settingH("tools-extra.automations.kdcd1d5223f73","Name")}</label>
        <input class="input" id="a-name" value="${esc(state.name)}" placeholder="${settingH("tools-extra.automations.k67383558ea15","Chase a quote after 3 quiet days")}"></div>
      <div class="autobuild">
        <div class="ab-step"><div class="ab-badge when">${settingH("tools-extra.automations.kcd474e127f4f","WHEN")}</div><div id="ab-trigger" style="flex:1"></div></div>
        <div class="ab-step"><div class="ab-badge if">${settingH("tools-extra.automations.k7020fd7aaf16","IF")}</div><div id="ab-conds" style="flex:1"></div></div>
        <div class="ab-step"><div class="ab-badge then">${settingH("tools-extra.automations.k365578f9527e","THEN")}</div><div id="ab-actions" style="flex:1"></div></div>
      </div>
      <div class="dim" style="font-size:11.5px;margin-top:12px">${settingH("tools-extra.automations.ke1c97fd10751","Tokens:")} <code>{{first_name}} {{contact_name}} {{shop_name}} {{estimate_number}} {{invoice_number}} {{job_number}} {{job_title}} {{total}} {{due_date}} {{version}} {{days}} {{stage}} {{status}}</code></div>`,
    footer: `<button class="btn ghost" data-close>${settingH("tools-extra.automations.k19766ed6ccb2","Cancel")}</button><button class="btn" id="a-save">${isNew ? settingT("settings-extra.automations.k779471949aa3","Create automation") : settingT("settings-extra.automations.k1509f561f241","Save")}</button>`,
    onMount: (root) => {
      const drawTrigger = () => {
        const t = cfg.triggers.find((x) => x.key === state.trigger)
        // Render what is STORED, not what the browser happens to select first. The stage dropdown
        // showed 'new' on an untouched rule while state.params went to the server empty — and a
        // stage rule with no stage used to match every stage change, so one job crossing the
        // board mailed the customer once per column, on every job in the shop.
        if (t?.param && state.params[t.param.key] == null) state.params[t.param.key] = t.param.default
        $('#ab-trigger', root).innerHTML = `
          <select class="input" id="a-trig" aria-label="${settingH("tools-extra.automations.k6a46bd57b5c0","When this happens")}">${cfg.triggers.map((x) => `<option value="${x.key}" ${x.key === state.trigger ? 'selected' : ''}>${enumHtml("automation-trigger",x.key,x.label)}${x.timed ? " "+settingH("display-labels.auto.timed","(timed)"):""}</option>`).join('')}</select>
          ${t?.param ? `<div class="row" style="margin-top:7px;gap:7px">
            <span class="dim" style="font-size:12px">${enumHtml("automation-param",t.key+":"+t.param.key,t.param.label)}</span>
            ${t.param.options
              ? `<select class="input" id="a-param" aria-label="${enumHtml("automation-param",t.key+":"+t.param.key,t.param.label)}" style="max-width:170px">${t.param.options
                  .map((s) => `<option value="${esc(s)}" ${String(state.params[t.param.key]) === String(s) ? 'selected' : ''}>${t.param.key === "stage" ? enumHtml("job-stage",s) : esc(t.param.labels?.[s] || String(s))}</option>`).join('')}</select>`
              : `<input class="input" id="a-param" type="number" min="0" aria-label="${enumHtml("automation-param",t.key+":"+t.param.key,t.param.label)}" style="max-width:90px" value="${esc(state.params[t.param.key] ?? t.param.default)}">`}
          </div>` : ''}
          ${t?.timed ? ("<div class=\"dim\" style=\"font-size:11px;margin-top:6px\">"+settingH("tools-extra.automations.kbe10b94cabe1","Checked every 5 minutes.")+"</div>") : ''}`
        $('#a-trig', root).onchange = (e) => { state.trigger = e.target.value; state.params = {}; drawTrigger() }
        const p = $('#a-param', root)
        if (p) p.oninput = p.onchange = (e) => { state.params[t.param.key] = t.param.options ? e.target.value : Number(e.target.value) }
      }

      /* The catalogue has declared `kind` on every condition since it was written and nothing
         read it: every value was a plain text box. 'Job is a rush' therefore wanted the exact
         lowercase string "true", and a new condition is born with ''. */
      const defaultFor = (def) => (def?.kind === 'bool' ? 'true' : '')
      const condInput = (def, c, i) => (def?.kind === 'bool'
        ? `<label class="sr-only" for="cv-${i}">${enumHtml("automation-condition",def.key,def.label)}</label>
           <select class="input" id="cv-${i}" data-cv="${i}" style="max-width:130px">
             <option value="true" ${String(c.value ?? 'true') !== 'false' ? 'selected' : ''}>${settingH("tools-extra.automations.k85a39ab345d6","Yes")}</option>
             <option value="false" ${String(c.value) === 'false' ? 'selected' : ''}>${settingH("tools-extra.automations.k1ea442a134b2","No")}</option></select>`
        : `<label class="sr-only" for="cv-${i}">${def ? enumHtml("automation-condition",def.key,def.label) : settingH("settings-extra.automations.k8e37953d23da","Value")}</label>
           <input class="input" id="cv-${i}" data-cv="${i}" type="${def?.kind === 'number' ? 'number' : 'text'}" value="${esc(c.value ?? '')}" style="max-width:130px">`)

      const drawConds = () => {
        $('#ab-conds', root).innerHTML = `${state.conditions.map((c, i) => `<div class="row" style="gap:7px;margin-bottom:6px">
            <select class="input" data-ck="${i}" aria-label="${settingH("display-labels.auto.condition-number","Condition {number}",{number:i+1})}" style="max-width:180px">${cfg.conditions.map((x) => `<option value="${x.key}" ${x.key === c.key ? 'selected' : ''}>${enumHtml("automation-condition",x.key,x.label)}</option>`).join('')}</select>
            ${condInput(cfg.conditions.find((x) => x.key === c.key), c, i)}
            <button class="del" data-rmc="${i}" aria-label="${settingH("display-labels.auto.remove-condition","Remove condition {number}",{number:i+1})}">&times;</button></div>`).join('')}
          <button class="btn ghost sm" id="add-cond">${settingH("tools-extra.automations.k1993824499e5","+ Add condition")}</button>
          ${state.conditions.length ? '' : ("<span class=\"dim\" style=\"font-size:11.5px;margin-left:8px\">"+settingH("tools-extra.automations.k429600ec35d8","Always runs")+"</span>")}`
        // Born with its kind's own default, not always ''. A 'Job is a rush' condition added with a
        // blank value used to mean the opposite of what its label says.
        $('#add-cond', root).onclick = () => { state.conditions.push({ key: 'total_over', value: defaultFor(cfg.conditions.find((x) => x.key === 'total_over')) }); drawConds() }
        on($('#ab-conds', root), '[data-ck]', (_e, t) => {
          const c = state.conditions[+t.dataset.ck]
          c.key = t.value
          // Switching to a different kind of question needs a value that kind can hold: a number
          // box carrying the word "true" is a condition that silently never matches.
          c.value = defaultFor(cfg.conditions.find((x) => x.key === t.value))
          drawConds()
        }, 'change')
        const takeCond = (_e, t) => { state.conditions[+t.dataset.cv].value = t.value }
        on($('#ab-conds', root), '[data-cv]', takeCond, 'input')
        on($('#ab-conds', root), '[data-cv]', takeCond, 'change')   // a <select> fires change, not input
        on($('#ab-conds', root), '[data-rmc]', (_e, t) => { state.conditions.splice(+t.dataset.rmc, 1); drawConds() })
      }

      const drawActions = () => {
        $('#ab-actions', root).innerHTML = `${state.actions.map((act, i) => {
          const def = cfg.actions.find((x) => x.key === act.key) || cfg.actions[0]
          return `<div class="ab-act">
            <div class="row" style="gap:7px">
              <select class="input" data-ak="${i}" aria-label="${settingH("display-labels.auto.action-number","Action {number}",{number:i+1})}" style="max-width:210px">${cfg.actions.map((x) => `<option value="${x.key}" ${x.key === act.key ? 'selected' : ''}>${enumHtml("automation-action",x.key,x.label)}</option>`).join('')}</select>
              <div class="sp"></div>
              ${state.actions.length > 1 ? `<button class="del" data-rma="${i}" aria-label="${settingH("display-labels.auto.remove-action","Remove action {number}",{number:i+1})}">&times;</button>` : ''}
            </div>
            ${def.fields.map((f) => (f.options
              /* A field whose value must be one of a fixed set is a select, never a text box.
                 "Move the job to a stage" was a blank input labelled Stage, so an owner typed
                 what the board shows them — `Production` — and wrote a stage no column matches. */
              ? `<label class="sr-only" for="af-${i}-${f.key}">${enumHtml("automation-field",def.key+":"+f.key,f.label)}</label>
                 <select class="input" id="af-${i}-${f.key}" data-af="${i}:${f.key}" style="margin-top:6px;max-width:210px">${f.options
                   .map((o) => `<option value="${o}" ${act.config?.[f.key] === o ? 'selected' : ''}>${f.key==="stage" ? enumHtml("job-stage",o) : esc(o)}</option>`).join('')}</select>`
              : f.long
                ? `<textarea class="input" data-af="${i}:${f.key}" placeholder="${enumHtml("automation-field",def.key+":"+f.key,f.label)}" aria-label="${enumHtml("automation-field",def.key+":"+f.key,f.label)}" style="margin-top:6px;min-height:70px">${esc(act.config?.[f.key] || '')}</textarea>`
                : `<input class="input" data-af="${i}:${f.key}" placeholder="${enumHtml("automation-field",def.key+":"+f.key,f.label)}" aria-label="${enumHtml("automation-field",def.key+":"+f.key,f.label)}" value="${esc(act.config?.[f.key] || '')}" style="margin-top:6px">`)).join('')}
          </div>`
        }).join('')}
        <button class="btn ghost sm" id="add-act">${settingH("tools-extra.automations.k36afc1e47bb3","+ Add action")}</button>`
        $('#add-act', root).onclick = () => { state.actions.push({ key: 'notify.staff', config: {} }); drawActions() }
        on($('#ab-actions', root), '[data-ak]', (_e, t) => {
          const i = +t.dataset.ak
          // Seed a select-backed field from its first option, so what the screen SHOWS is what
          // gets stored. Rendering a dropdown while sending up an empty config is the same defect
          // the trigger's stage param already carries a comment about.
          const def2 = cfg.actions.find((x) => x.key === t.value)
          const config = {}
          for (const f of def2?.fields || []) if (f.options?.length) config[f.key] = f.options[0]
          state.actions[i] = { key: t.value, config }
          drawActions()
        }, 'change')
        const takeField = (_e, t) => {
          const [i, k] = t.dataset.af.split(':')
          state.actions[+i].config = { ...state.actions[+i].config, [k]: t.value }
        }
        on($('#ab-actions', root), '[data-af]', takeField, 'input')
        on($('#ab-actions', root), '[data-af]', takeField, 'change')   // a <select> fires change, not input
        on($('#ab-actions', root), '[data-rma]', (_e, t) => { state.actions.splice(+t.dataset.rma, 1); drawActions() })
      }

      drawTrigger(); drawConds(); drawActions()

      $('#a-save', root).onclick = async () => {
        state.name = $('#a-name', root).value.trim()
        if (!state.name) return toast(settingT("tools-extra.automations.k9f8e1fe39a5b","Give it a name"), true)
        try {
          if (isNew) await api.post('/api/automations', state)
          else await api.put(`/api/automations/${a.id}`, state)
          closeModal()
          toast(isNew ? settingT("display-labels.auto.created","Automation created") : settingT("display-labels.auto.saved","Automation saved"))
          automationsView()
        } catch (e) { toast(e.message, true) }
      }
    },
  })
  return bg
}
