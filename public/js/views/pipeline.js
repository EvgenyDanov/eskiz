import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as salesT, th as salesH } from '../i18n.js'
import { api, $, $$, esc, money, money0, relTime, initials, setPage, empty, toast, undoable, on, go, modal, closeModal, confirmModal, formData, routeToken, routeIsCurrent } from '../core.js'
import {canCreateContact,inlineContactMarkup,mountInlineContact} from '../shared/inline-contact.js'

/**
 * Sales pipeline — GHL's opportunities board, kept separate from production on purpose.
 * "Will they say yes?" is a different board from "will we finish it?", and merging them
 * loses the sales view. Opportunities auto-sync from estimate events, so it stays honest
 * without the shop maintaining a second list.
 */
// Theme tokens, so the stage dots follow the light theme instead of staying dark-palette neon.
const stageText=(k,fallback)=>({"lead":salesT("sales-extra.pipeline.lead","Lead"),"quoted":salesT("sales-extra.pipeline.quoted","Quoted"),"sent":salesT("sales-extra.pipeline.sent","Sent"),"negotiation":salesT("sales-extra.pipeline.negotiating","Negotiating"),"won":salesT("sales-extra.pipeline.won","Won"),"lost":salesT("sales-extra.pipeline.lost","Lost")})[k]||fallback
const STAGE_COLOR = { lead: 'var(--txt-3)', quoted: 'var(--violet)', sent: 'var(--blue)', negotiation: 'var(--amber)', won: 'var(--accent)', lost: 'var(--red)' }
// Mirrors lib/pipeline.mjs STAGES. The board's only way to change a stage was to DRAG a card, so a
// deal could never be marked Won or Lost without a mouse: no keyboard path, and after the touch
// fix in wireDnd() no finger path either. The stage was printed in the deal as dead text.
const STAGE_OPTIONS = [
  ['lead', 'Lead'], ['quoted', 'Quoted'], ['sent', 'Sent'],
  ['negotiation', 'Negotiating'], ['won', 'Won'], ['lost', 'Lost'],
]
let dragEndedAt = 0
let st = null

export async function pipelineView() {
  setPage(salesT("sales-extra.pipeline.pipeline","Pipeline"), `<button class="btn primary" id="new-opp">${salesH("sales-extra.pipeline.new-opportunity","+ New opportunity")}</button>`)
  const d = await api.get('/api/pipeline')

  $('#view').innerHTML = `
    <div class="kpis">
      <div class="kpi info"><div class="lbl">${salesH("sales-extra.pipeline.open-pipeline","Open pipeline")}</div><div class="val">${money0(d.stats.open_value)}</div><div class="sub">${salesH("display-labels.pipeline.open-count","Open deals: {count}",{count:d.stats.open_count})}</div></div>
      <div class="kpi"><div class="lbl">${salesH("sales-extra.pipeline.weighted","Weighted")}</div><div class="val">${money0(d.stats.weighted_value)}</div><div class="sub">${salesH("sales-extra.pipeline.by-stage-probability","By stage probability")}</div></div>
      <div class="kpi"><div class="lbl">${salesH("display-labels.pipeline.won","Won")}</div><div class="val">${money0(d.stats.won_value)}</div><div class="sub">${salesH("sales-extra.pipeline.closed-business","Closed business")}</div></div>
      <div class="kpi ${d.stats.win_rate != null && d.stats.win_rate < 50 ? 'warn' : ''}"><div class="lbl">${salesH("sales-extra.pipeline.win-rate","Win rate")}</div><div class="val">${d.stats.win_rate == null ? '—' : d.stats.win_rate + '%'}</div><div class="sub">${salesH("sales-extra.pipeline.won-decided","Won ÷ decided")}</div></div>
    </div>
    <div class="board" id="pipe">
      ${d.columns.map((c) => `<div class="col" data-stage="${c.key}">
        <div class="col-h"><div class="bar" style="background:${STAGE_COLOR[c.key]}"></div>
          <div class="nm">${esc(stageText(c.key,c.label))}</div>
          ${c.value ? `<span class="pcs">${money0(c.value)}</span>` : ''}
          <div class="ct">${c.opps.length}</div></div>
        <div class="col-b" data-drop="${c.key}">${c.opps.map(card).join('') || `<div class="col-empty">${salesH("sales-extra.pipeline.drop-a-deal-here","Drop a deal here")}</div>`}</div>
      </div>`).join('')}
    </div>`

  wireDnd()
  on($('#pipe'), '.jcard', (e, t) => { if (dragEndedAt && Date.now() - dragEndedAt < 250) return; openOpp(+t.dataset.id) })
  $('#new-opp').onclick = () => oppForm(null)
  if (new URLSearchParams(location.hash.split('?')[1] || '').get('new')) { history.replaceState(null, '', location.hash.split('?')[0]); oppForm(null) }
}

function card(o) {
  return `<div class="jcard" data-id="${o.id}">
    <div class="ti">${esc(o.title)}</div>
    <div class="cn"><div class="avatar" style="width:17px;height:17px;font-size:8px;border-radius:5px">${esc(initials(o.contact_name))}</div>${esc(o.contact_name || '—')}</div>
    <div class="ft"><strong style="font-size:13px">${money0(o.value)}</strong><div class="sp"></div>
      <span class="dim" style="font-size:10px">${enumHtml("opportunity-source",o.source,o.source)}</span></div>
    ${o.stage === 'won' ? `<div class="jassign" style="color:var(--accent)">${salesH("sales-extra.pipeline.won-alt","WON")}</div>` : o.stage === 'lost' ? `<div class="jassign" style="color:var(--red)">${o.lost_reason ? esc(o.lost_reason.slice(0, 18)) : salesT("sales-extra.pipeline.lost-alt","LOST")}</div>` : ''}
  </div>`
}

const recount = () => $$('#pipe .col').forEach((c) => c.querySelector('.ct').textContent = c.querySelectorAll('.jcard').length)
function columnAt(x) {
  const cols = $$('#pipe .col')
  return cols.find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right })
    || cols.reduce((b, c) => { const r = c.getBoundingClientRect(); const dd = Math.min(Math.abs(x - r.left), Math.abs(x - r.right)); return !b || dd < b.d ? { c, d: dd } : b }, null)?.c
}

function wireDnd() {
  $('#pipe').addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.jcard'); if (!card || e.button !== 0) return
    // Same rule as the job board: a finger scrolls the column, it does not drag a deal. Tapping the
    // card opens the deal, which is where a touch user changes its stage.
    if (e.pointerType === 'touch') return
    const r = card.getBoundingClientRect()
    st = { card, id: card.dataset.id, from: card.closest('.col'), x0: e.clientX, y0: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, w: r.width, moved: false, ghost: null, col: null }
  })
  if (wireDnd.bound) return
  wireDnd.bound = true
  window.addEventListener('pointermove', (e) => {
    if (!st) return
    if (!st.moved) { if (Math.hypot(e.clientX - st.x0, e.clientY - st.y0) < 5) return; st.moved = true
      const g = st.card.cloneNode(true); g.className = 'jcard ghost'; g.style.width = `${st.w}px`; document.body.appendChild(g); st.ghost = g; st.card.classList.add('drag'); document.body.classList.add('dragging') }
    e.preventDefault()
    st.ghost.style.left = `${e.clientX - st.ox}px`; st.ghost.style.top = `${e.clientY - st.oy}px`
    const col = columnAt(e.clientX); st.col = col
    $$('#pipe .col').forEach((c) => c.classList.toggle('over', c === col))
  })
  window.addEventListener('pointerup', async () => {
    if (!st) return
    const s = st; st = null
    s.ghost?.remove(); s.card.classList.remove('drag'); document.body.classList.remove('dragging'); $$('#pipe .col').forEach((c) => c.classList.remove('over'))
    if (!s.moved) return
    dragEndedAt = Date.now()
    const col = s.col; if (!col || col === s.from) return
    const stage = col.dataset.stage
    if (stage === 'lost') return promptLost(s.id) // capture why we lost it
    const fromCol = s.from
    const fromStage = fromCol.dataset.stage
    col.querySelector('.col-b').appendChild(s.card); recount()
    // Commit now, undo reverses — same fix as the job board. A deferred write was lost if the tab
    // closed inside the undo window, so a deal the pipeline showed advanced silently snapped back.
    api.patch(`/api/opportunities/${s.id}/stage`, { stage })
      .then(() => { if (stage === 'won') pipelineView() })
      .catch((e) => { toast(e.message, true); pipelineView() })
    undoable(salesT("sales-extra.pipeline.moved-to-stage","Moved to {stage}",{stage:col.querySelector(".nm").textContent}), {
      undo: async () => {
        // A move to Won already rebuilt the board, so the card and column held here are detached
        // nodes: moving them changed nothing on screen and the deal looked stuck in Won. Write
        // the reversal, then repaint from the server either way.
        if (fromCol.isConnected && s.card.isConnected) { fromCol.querySelector('.col-b').appendChild(s.card); recount() }
        try { await api.patch(`/api/opportunities/${s.id}/stage`, { stage: fromStage }) } catch (e) { toast(e.message, true) }
        pipelineView()
      },
    })
  })
}

function promptLost(id) {
  // The card is deliberately NOT moved into the Lost column here. It used to be moved first and
  // asked afterwards, so Cancel, Escape and a backdrop click all closed the dialog with no server
  // call and no repaint — leaving a live deal sitting in Lost on screen, and every later read of
  // that board (its own recount, the KPI row, the next drag's from-stage) working off a position
  // the server had never agreed to. The drop handler has not moved it either at this point, so the
  // card simply stays where it was until the shop actually answers.
  modal({
    title: salesT("sales-extra.pipeline.mark-as-lost","Mark as lost"), body: `<div class="field"><label>${salesH("sales-extra.pipeline.what-happened-optional","What happened? (optional)")}</label>
      <input class="input" name="lost_reason" placeholder="${salesH("sales-extra.pipeline.price-went-with-another-shop-ghosted","Price · went with another shop · ghosted…")}"></div>`,
    footer: `<button class="btn ghost" data-close>${salesH("sales-extra.pipeline.cancel","Cancel")}</button><button class="btn danger" id="go">${salesH("sales-extra.pipeline.mark-lost","Mark lost")}</button>`,
    onMount: (bg) => $('#go', bg).onclick = async () => {
      const btn = $('#go', bg)
      btn.disabled = true
      try {
        await api.patch(`/api/opportunities/${id}/stage`, { stage: 'lost', lost_reason: $('[name=lost_reason]', bg).value })
      } catch (e) { toast(e.message, true); btn.disabled = false; return }
      closeModal(); toast(salesT("sales-extra.pipeline.marked-lost","Marked lost")); pipelineView()
    },
  })
}

async function openOpp(id) {
  const d = await api.get('/api/pipeline')
  const o = d.columns.flatMap((c) => c.opps).find((x) => x.id === id)
  if (o) oppForm(o)
}

function oppForm(o) {
  const isNew = !o, token=routeToken()
  api.get('/api/contacts').then(({ contacts }) => {
    if(!routeIsCurrent(token))return
    const canAdd=isNew&&canCreateContact(window.__me)
    modal({
      title: isNew ? salesT("sales-extra.pipeline.new-opportunity-alt","New opportunity") : o.title,
      /* A brand-new shop has no contacts, and this select had no empty state and no placeholder.
       * It rendered with ZERO options, Create posted contact_id: '', and POST /api/opportunities
       * answered 400 customer_required — "Pick a customer to open a deal for." — which the dialog
       * offered no control to satisfy. The first thing a shop is invited to do on the Pipeline was
       * a dead end.
       *
       * The placeholder matters just as much once contacts exist: with no empty first option the
       * select silently pre-selects whichever contact sorts first, so a distracted click files the
       * deal against the wrong customer. board.js solves both, twenty lines away, and estimates.js
       * has a comment about precisely this hazard. */
      body: `<div class="field"><label for="opp-contact">${salesH('contacts.list.customer','Customer')}${isNew ? ' *' : ''}</label>
        <select class="input" id="opp-contact" name="contact_id" ${o ? 'disabled' : ''}>
          ${o ? '' : `<option value="">${salesH("sales-extra.pipeline.choose-a-customer","Choose a customer…")}</option>`}
          ${contacts.map((c) => `<option value="${c.id}" ${c.id === o?.contact_id ? 'selected' : ''}>${esc(c.name)}${c.company ? ` — ${esc(c.company)}` : ''}</option>`).join('')}</select>
        ${canAdd?inlineContactMarkup('opp-new-contact'):''}</div>
        <div class="grid2">
          <div class="field"><label>${salesH("sales-extra.pipeline.title","Title")}</label><input class="input" name="title" value="${esc(o?.title || '')}" placeholder="${salesH("sales-extra.pipeline.fall-spirit-wear","Fall spirit wear")}"></div>
          <div class="field"><label>${salesH("sales-extra.pipeline.value","Value ($)")}</label><input class="input" name="value" type="number" min="0" value="${esc(o?.value || '')}"></div>
        </div>
        <div class="field"><label>${salesH("sales-extra.pipeline.notes","Notes")}</label><textarea class="input" name="notes" placeholder="${salesH("sales-extra.pipeline.where-it-came-from-next-step","Where it came from, next step…")}">${esc(o?.notes || '')}</textarea></div>
        ${o ? `<div class="field"><label for="opp-stage">${salesH("sales-extra.pipeline.stage","Stage")}</label>
          <select class="input" id="opp-stage">${STAGE_OPTIONS.map(([k, l]) => `<option value="${k}" ${o.stage === k ? 'selected' : ''}>${esc(stageText(k,l))}</option>`).join('')}</select></div>
          <div class="field" id="opp-lost-wrap" style="display:${o.stage === 'lost' ? 'block' : 'none'}"><label for="opp-lost">${salesH("sales-extra.pipeline.what-happened-optional","What happened? (optional)")}</label>
          <input class="input" id="opp-lost" value="${esc(o.lost_reason || '')}" placeholder="${salesH("sales-extra.pipeline.price-went-with-another-shop-ghosted","Price · went with another shop · ghosted…")}"></div>
          ${o.estimate_id ? `<div class="dim" style="font-size:11.5px"><a href="#/estimates/${o.estimate_id}" style="color:var(--accent)">${salesH("sales-extra.pipeline.view-estimate","view estimate →")}</a></div>` : ''}` : ''}`,
      footer: `${o ? `<button class="btn danger" id="del" style="margin-right:auto">${salesH("sales-extra.pipeline.delete","Delete")}</button>` : ''}<button class="btn ghost" data-close>${salesH("sales-extra.pipeline.cancel","Cancel")}</button><button class="btn" id="save">${isNew ? salesT("sales-extra.pipeline.create","Create") : salesT("sales-extra.pipeline.save","Save")}</button>`,
      onMount: (bg) => {
        const selector=$('#opp-contact',bg),saveBtn=$('#save',bg)
        let contactBusy=false
        const update=(rows,selected)=>{contacts.splice(0,contacts.length,...rows);selector.replaceChildren(new Option(salesT('sales-extra.pipeline.choose-a-customer','Choose a customer…'),''));for(const c of contacts)selector.add(new Option([c.name,c.company].filter(Boolean).join(' — '),String(c.id)));selector.value=String(selected||'');selector.focus()}
        const quick=mountInlineContact($('#opp-new-contact',bg),{
          active:()=>bg.isConnected&&routeIsCurrent(token),
          canStart:()=>!saving,
          onBusy:v=>{contactBusy=v;selector.disabled=v||!!o;saveBtn.disabled=v||saving||quick.isOpen()},onToggle:v=>{saveBtn.disabled=v||saving||contactBusy},
          onCreated:c=>update([...contacts.filter(x=>x.id!==c.id),c],c.id),
          onRefresh:rows=>update(rows,selector.value)
        })
        // One save per press: a double-click made two deals, and on edit re-sent the stage change
        // that fires the won/lost automations.
        let saving = false
        $('#save', bg).onclick = async () => {
          if (saving||contactBusy||quick.isOpen()) return
          const data = formData(bg)
          if (isNew && !data.title) return toast(salesT("sales-extra.pipeline.give-it-a-title","Give it a title"), true)
          // Said here rather than by a 400 the dialog cannot act on.
          if (isNew && !data.contact_id) return toast(contacts.length ? salesT("sales-extra.pipeline.choose-a-customer-for-this-deal-first","Choose a customer for this deal first") : salesT("sales-extra.pipeline.add-a-customer-first","Add a customer first"), true)
          saving = true
          quick.sync(true);saveBtn.disabled = true
          try {
            if (isNew) await api.post('/api/opportunities', data)
            else {
              await api.put(`/api/opportunities/${o.id}`, data)
              // Stage moves through its own route (it fires the won/lost automations), so send it
              // only when it actually changed.
              const stage = $('#opp-stage', bg)?.value
              if (stage && stage !== o.stage) {
                await api.patch(`/api/opportunities/${o.id}/stage`, { stage, lost_reason: $('#opp-lost', bg)?.value || '' })
              }
            }
            closeModal(); toast(isNew ? salesT("sales-extra.pipeline.opportunity-created","Opportunity created") : salesT("sales-extra.pipeline.saved","Saved")); pipelineView()
          } catch (e) { toast(e.message, true) } finally { saving = false; if (saveBtn.isConnected){saveBtn.disabled = contactBusy||quick.isOpen();quick.sync(false)} }
        }
        const stageSel = $('#opp-stage', bg)
        if (stageSel) stageSel.onchange = () => { $('#opp-lost-wrap', bg).style.display = stageSel.value === 'lost' ? 'block' : 'none' }
        $('#del', bg)?.addEventListener('click', () => confirmModal(salesT("sales-extra.pipeline.delete-opportunity","Delete opportunity?"), `"${o.title}" will be removed.`, async () => {
          await api.del(`/api/opportunities/${o.id}`); closeModal(); toast(salesT("sales-extra.pipeline.deleted","Deleted")); pipelineView()
        }))
      },
    })
  })
}
