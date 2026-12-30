import { t as settingT, th as settingH } from '../i18n.js'
import { api, $, $$, esc, money, setPage, toast, go, on, store } from '../core.js'

/**
 * Draft an order from an inquiry, with an optional browser-only artwork concept.
 * The server owns estimate delivery. A generic illustration must never be uploaded as
 * a customer proof, and missing customer artwork must never be invented silently.
 */

const SAMPLE = `From: Dana Wu <dana@example.org>
Subject: Team hoodies

Hey! Our robotics team needs hoodies for the regional competition.

48 total — 6 S, 14 M, 16 L, 8 XL, 4 2XL.
Gildan 18500 in navy. Two color front (our logo) and a one color back.

Competition is in about two weeks. What's the damage?

Thanks,
Dana`

const STEPS = [
  { key: 'read', ico: '✉', title: 'Read the email', phase: 1 },
  { key: 'customer', ico: '◉', title: 'Log the customer', phase: 1 },
  { key: 'estimate', ico: '▤', title: 'Draft the estimate', phase: 1 },
  { key: 'art', ico: '◈', title: 'Check the artwork', phase: 1 },
  { key: 'mockup', ico: '▧', title: 'Preview the artwork', phase: 1 },
  // Phase 2 — the one irreversible, customer-facing step. In Review mode it waits for a human.
  //
  // This used to be three: "Send & approve", "Collect the deposit", "Onto the floor" — and the
  // screen ticked all three green. Autopilot stopped marking the estimate approved, raising the
  // invoice and pushing the job to prepress in v1.10.0, because doing any of that fabricated a
  // customer's consent. The server was fixed; the screen went on saying it had happened. The
  // shop was shown "$3,240 quoted & approved" and "$0.00 deposit collected" over a database
  // holding a sent estimate, approved_at NULL, no invoice, no payment, and a job still at 'new'.
  { key: 'sent', ico: '✓', title: 'Send to the customer', phase: 2 },
]

let uploadedArt = null
// The record POST /api/autopilot already made, if it succeeded and a LATER step then threw.
// Phase 1 of that route writes the contact, the estimate number and the job number before any of
// the client-side steps below can fail, so a retry that re-POSTs mints a second numbered estimate
// and a second job for the same order — with nothing on the board saying they are the same, and no
// merge anywhere in the product. Held so the retry can resume instead.
let lastRun = null
/** Drop the held blob and its object URL. Called on every (re)render and before every new pick. */
function releaseArt() {
  if (uploadedArt) { try { URL.revokeObjectURL(uploadedArt) } catch { /* already released */ } }
  uploadedArt = null
}
let mode = store.get('psc-ap-mode') || 'review' // conservative default

export async function autopilotView() {
  setPage(settingT("tools-extra.autopilot.k0c62cfcf5c72","Autopilot"))
  // uploadedArt is module state, so it outlives the render — and "Run another" IS this function,
  // as is navigating away and coming back. It was only ever written, never cleared, while the drop
  // zone repainted to its neutral placeholder: the screen said no file was attached and run() still
  // preferred `uploadedArt` over synthArt(). The next customer's proof, mockup and job art therefore
  // carried the PREVIOUS customer's logo, uploaded under the new job's number, and the step list
  // reported "Pulled from the attachment" for an attachment that customer never sent.
  releaseArt()
  lastRun = null   // a fresh screen is a fresh order — never resume onto the last customer's job
  $('#view').innerHTML = `
    <div class="ap">
      <div class="ap-hero">
        <div class="ap-badge">${settingH("tools-extra.autopilot.k324cf6a092e0","◆ AUTOPILOT")}</div>
        <h1>${settingH("tools-extra.autopilot.k5540d2173ae2","From inquiry to estimate.")}</h1>
        <p>${settingH("tools-extra.autopilot.kc6b1f90fcb6a","Paste a customer email to draft an estimate and a job. Review it here, or let Full auto send the estimate. Customer approval, payment and production remain separate steps.")}</p>
      </div>

      <div class="ap-grid">
        <div class="card ap-input">
          <div class="card-h"><h3>${settingH("tools-extra.autopilot.k4e03a10ec1b2","Inbound email")}</h3><div class="spacer"></div>
            <button class="btn ghost sm" id="ap-sample">${settingH("tools-extra.autopilot.kcbb910556bb3","Use a sample")}</button></div>
          <div class="card-b">
            <div class="grid2">
              <div class="field"><label>${settingH("tools-extra.autopilot.k5360e262f9df","From (name)")}</label><input class="input" id="ap-name" placeholder="${settingH("tools-extra.autopilot.k63c2fc9972b8","Dana Wu")}"></div>
              <div class="field"><label>${settingH("tools-extra.autopilot.k969ccbd3cf63","Email")}</label><input class="input" id="ap-email" placeholder="dana@example.org"></div>
            </div>
            <div class="field"><label>${settingH("tools-extra.autopilot.k3f7b4597bf02","The message")}</label>
              <textarea class="input" id="ap-text" style="min-height:200px;font-size:13px" placeholder="${settingH("tools-extra.autopilot.k73c31d8feca6","Paste what the customer sent…")}"></textarea></div>
            <div class="field"><label>${settingH("tools-extra.autopilot.k8939332bde95","Artwork reference (optional)")}</label>
              <div class="drop" id="ap-drop" style="padding:14px">${settingH("tools-extra.autopilot.ke1031366ddbc","Drop a PNG or JPG for a local concept preview. Add the actual proof on the job.")}</div>
              <input type="file" id="ap-file" accept="image/*" hidden>
              <button type="button" class="btn ghost sm" id="ap-clear" hidden>${settingH("tools-extra.autopilot.kcbeda6a6baa8","Remove reference")}</button></div>
            <div class="field" style="margin-bottom:0"><label>${settingH("tools-extra.autopilot.ke25567389ab1","How far should it go?")}</label>
              <div class="ap-dial" id="ap-dial">
                <button type="button" data-mode="review" class="${mode === 'review' ? 'on' : ''}" aria-pressed="${mode === 'review'}">
                  <strong>${settingH("tools-extra.autopilot.ka6f703fd0ee8","Review first")}</strong><span>${settingH("tools-extra.autopilot.k0f9ad91dfae2","Drafts the estimate, then stops for you to review and send")}</span></button>
                <button type="button" data-mode="auto" class="${mode === 'auto' ? 'on' : ''}" aria-pressed="${mode === 'auto'}">
                  <strong>${settingH("tools-extra.autopilot.k2de3c03fea24","Full auto")}</strong><span>${settingH("tools-extra.autopilot.k2027507f7ebc","Sends the estimate for you — the customer approves, nothing is charged")}</span></button>
              </div>
            </div>
          </div>
        </div>

        <div class="card ap-runner">
          <div class="card-b" id="ap-stage">
            <div class="ap-empty">
              <div class="ap-orbit"><span>◆</span></div>
              <p>${settingH("tools-extra.autopilot.k182bf2ce919b","Ready when you are.")}</p>
              <button class="btn ap-go" id="ap-run">${settingH("tools-extra.autopilot.k5ce4fbe79e5b","Run autopilot →")}</button>
            </div>
          </div>
        </div>
      </div>
    </div>`

  $('#ap-sample').onclick = () => {
    $('#ap-text').value = SAMPLE.split('\n').slice(4).join('\n').trim()
    $('#ap-name').value = 'Dana Wu'; $('#ap-email').value = 'dana@example.org'
  }
  const fileEl = $('#ap-file'); const drop = $('#ap-drop')
  drop.onclick = () => fileEl.click()
  $('#ap-clear').onclick = () => {
    releaseArt(); fileEl.value = ''; $('#ap-clear').hidden = true
    drop.textContent = 'Drop a PNG or JPG for a local concept preview. Add the actual proof on the job.'
  }
  fileEl.onchange = (e) => { const f = e.target.files[0]; if (f) { releaseArt(); uploadedArt = URL.createObjectURL(f); drop.textContent = `✓ ${f.name}`; $('#ap-clear').hidden = false } }
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over') }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) { releaseArt(); uploadedArt = URL.createObjectURL(f); drop.textContent = `✓ ${f.name}`; $('#ap-clear').hidden = false } }
  on($('#ap-dial'), '[data-mode]', (_e, t) => {
    mode = t.dataset.mode; store.set('psc-ap-mode', mode)
    $$('#ap-dial button').forEach((b) => { const on = b.dataset.mode === mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) })
  })
  // () => run(), not `run`: an onclick handler is CALLED WITH THE EVENT, so binding the function
  // directly would pass a MouseEvent as `resume` and the run would skip the POST it exists to make.
  $('#ap-run').onclick = () => run()
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function run(resume = null) {
  const text = $('#ap-text').value.trim()
  if (text.length < 8) return toast(settingT("tools-extra.autopilot.k8bafbe5c7175","Paste the customer email first"), true)

  // Draw the pipeline skeleton, then light each node as it completes.
  $('#ap-stage').innerHTML = `<div class="ap-pipe">
    <div class="ap-spine"><div class="ap-spine-fill" id="ap-fill"></div></div>
    <div class="ap-steps" id="ap-steps">${STEPS.map((s, i) => `
      <div class="ap-step" data-k="${s.key}" id="ap-step-${s.key}">
        <div class="ap-node"><span class="ap-ico">${s.ico}</span><span class="ap-check">✓</span></div>
        <div class="ap-body"><div class="ap-title">${settingH("tools-extra.autopilot.step."+s.key,s.title)}</div><div class="ap-detail" id="ap-d-${s.key}"></div></div>
      </div>`).join('')}</div>
  </div>`

  const activate = (key) => { $(`#ap-step-${key}`)?.classList.add('active') }
  const complete = (key, detail) => {
    const el = $(`#ap-step-${key}`); if (!el) return
    el.classList.remove('active'); el.classList.add('done')
    if (detail) $(`#ap-d-${key}`).textContent = detail
    const idx = STEPS.findIndex((s) => s.key === key)
    $('#ap-fill').style.height = `${((idx + 1) / STEPS.length) * 100}%`
  }

  try {
    // Resume, if the server already booked this order and a later step threw. Re-POSTing was
    // measured to produce EST-1010/JOB-1009 and then EST-1011/JOB-1010 for one pasted email.
    // `resume` must look like a run result, not merely be truthy — this is the one place a stray
    // argument (a click event, say) would silently skip creating the estimate the screen reports.
    let r = resume && Array.isArray(resume.steps) ? resume : null
    if (!r) {
      activate('read'); await sleep(450)
      r = await api.post('/api/autopilot', { text, contact_name: $('#ap-name').value, contact_email: $('#ap-email').value, mode })
    }
    lastRun = r
    const detailOf = (k) => r.steps.find((s) => s.key === k)?.detail || ''

    // Phase 1 always runs — read, customer, draft estimate.
    for (const k of ['read', 'customer', 'estimate']) { activate(k); await sleep(400); complete(k, detailOf(k)) }

    // This fixed-size illustration uses this device only. It is not the catalog garment,
    // and never enters the approval queue. Missing artwork stays missing.
    activate('art'); await sleep(300)
    let mockUrl = null
    if (uploadedArt) {
      const artImg = await loadImg(uploadedArt)
      complete('art', 'Reference opened on this device')
      activate('mockup'); await sleep(300)
      const garment = garmentFor(r.order)
      mockUrl = renderMockup(artImg, garment.hex).toDataURL('image/png')
      complete('mockup', 'Generic concept only · no proof attached')
    } else {
      complete('art', 'No artwork supplied')
      complete('mockup', 'Skipped · upload the actual proof on the job')
    }

    if (r.mode === 'review') {
      await sleep(300)
      return reviewReveal(r, mockUrl) // stop here — the human decides
    }

    // Full auto — the server already fired phase 2; narrate exactly what it says it did.
    activate('sent'); await sleep(400); complete('sent', detailOf('sent'))
    await sleep(300)
    doneReveal(r, mockUrl)
  } catch (e) {
    /* run() replaced #ap-stage.innerHTML at the top, and the ONLY Run button in the product lives
     * in the block it replaced — so appending an error message here left the screen the product is
     * named for with no control on it at all. "Run another" exists only on the two success paths.
     * Clicking Autopilot in the sidebar sets the hash it is already on, which fires no hashchange
     * and repaints nothing, so the sole escape was F5 — and a reload re-runs autopilotView(), which
     * draws #ap-text empty and takes the pasted customer email with it. Often the shop's only copy.
     *
     * Every transient failure lands here: no AI key, a 429 from the model, the 502/503 restart
     * window httpMessage() exists for, a failed mockup upload. Put the button back, keep the
     * paste. */
    toast(e.message, true)
    $('#ap-stage').innerHTML = `<div class="ap-empty">
      <div class="ap-orbit"><span>◆</span></div>
      <p class="ap-err" role="alert">${esc(e.message)}</p>
      <button class="btn ap-go" id="ap-run">${lastRun ? 'Finish the preview →' : 'Try again →'}</button>
    </div>`
    // A failure BEFORE the server wrote anything re-runs the whole thing, which is right. A failure
    // after it re-enters at the art step against the estimate and job that already exist, so the
    // shop is never billed a second estimate number for one order — and in Full Auto, so the
    // customer is never emailed a second, differently-numbered estimate for the same job.
    $('#ap-run').onclick = () => run(lastRun) // #ap-text is in the other card and still holds the paste
  }
}

/** Review mode: the editable draft, waiting for a human to send it (or not). The manual gate. */
function reviewReveal(r, mockUrl) {
  $('#ap-stage').innerHTML = `<div class="ap-reveal">
    ${mockUrl ? `<div class="ap-mockup"><img src="${mockUrl}" alt="${settingH("tools-extra.autopilot.k23584a478160","Generic T-shirt concept using the supplied artwork; not the ordered garment")}"></div>
      <p class="ap-review-note">${settingH("tools-extra.autopilot.k95ad8aa1c80b","Generic T-shirt concept only. Garment, color and placement are approximate. This preview stays on this device and is not attached as a proof. Add the actual proof on the job.")}</p>` : ("<p class=\"ap-review-note\">"+settingH("tools-extra.autopilot.ke5c5a5df17a6","Artwork still needed. Open the job to upload the actual proof when it is ready.")+"</p>")}
    <div class="ap-review-h">${r.held_for_review?.length ? 'Held for your call' : 'Draft ready for your call'}</div>
    ${r.ai_note ? `<p class="ap-review-note ap-held">${esc(r.ai_note)}</p>` : ''}
    <div class="ap-stats">
      <div><span>${money(r.estimate.total)}</span><em>${settingH("tools-extra.autopilot.k6d1d4ca24e5f","quoted (not sent)")}</em></div>
      <div><span>${r.job.job_number}</span><em>${settingH("tools-extra.autopilot.k606f06a0d008","job drafted")}</em></div>
    </div>
    <p class="ap-review-note">${settingH("tools-extra.autopilot.k7be339ac5ef0","Nothing has gone to the customer and nothing's been charged. Edit anything, then send — or leave it as a draft.")}</p>
    ${r.held_for_review?.length ? `<p class="ap-review-note">${settingH("tools-extra.autopilot.kf8c09f0584f5","Full auto was on, so this would have been sent unread. It stopped here because the assistant and the email disagree on")} <strong>${esc(r.held_for_review.join(', '))}</strong>.</p>` : ''}
    <div class="ap-links">
      <button class="btn" id="ap-commit">${settingH("tools-extra.autopilot.k8781533f4c0c","Send it to the customer →")}</button>
      <a class="btn ghost" href="#/estimates/${r.estimate.id}/edit">${settingH("tools-extra.autopilot.k547a584b63ac","Edit the estimate")}</a>
      <a class="btn ghost" href="#/jobs/${r.job.id}">${settingH("tools-extra.autopilot.k3303aa8c09b2","Open the job")}</a>
      <button class="btn ghost" id="ap-again">${settingH("tools-extra.autopilot.k4fd68bdc81fc","Run another")}</button>
    </div>
    <p class="ap-foot">${settingH("tools-extra.autopilot.kbf3763383aaf","Customer")} <strong>${esc(r.contact.name)}</strong> ${settingH("tools-extra.autopilot.k7d09de3809e4","and estimate")} <strong>${esc(r.estimate.estimate_number)}</strong> ${settingH("tools-extra.autopilot.k448b9f982e31","exist as a")} <strong>${settingH("tools-extra.autopilot.k7743ce348d92","draft")}</strong>${settingH("tools-extra.autopilot.k7ff2e80ba212",". This is the conservative default — flip to Full auto to skip this gate once you trust it.")}</p>
  </div>`
  $('#ap-again').onclick = autopilotView
  $('#ap-commit').onclick = async () => {
    const btn = $('#ap-commit'); btn.disabled = true; btn.textContent = 'Sending…'
    try {
      const c = await api.post('/api/autopilot/commit', { estimate_id: r.estimate.id })
      doneReveal({ ...r, estimate: c.estimate, invoice: c.invoice, job: c.job || r.job, email_live: c.email_live }, mockUrl)
    } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = 'Send it to the customer →' }
  }
}

/**
 * What actually happened, read off the record rather than assumed.
 *
 * This screen used to report "quoted & approved", "$0.00 deposit collected" and "on the floor"
 * over a database holding a sent estimate with approved_at NULL, zero invoices, zero payments and
 * a job still at stage 'new' — because the server stopped doing those three things in v1.10.0
 * (they fabricated a consent the customer had never given) and the screen was never told. The
 * shop believed money had been collected on an order the customer had not yet answered.
 *
 * Every figure below is now conditional on the row it describes existing.
 */
function doneReveal(r, mockUrl) {
  const approved = r.estimate?.status === 'approved'
  const paid = Number(r.invoice?.amount_paid) || 0
  // With no email connected the estimate is marked sent but sits in the Outbox; the customer has
  // not received anything until the shop copies the link to them. `false` only — an older server
  // that does not report it keeps the old wording rather than a false alarm.
  const unsent = !approved && r.email_live === false
  $('#ap-stage').innerHTML = `<div class="ap-reveal">
    ${mockUrl ? `<div class="ap-mockup"><img src="${mockUrl}" alt="${settingH("tools-extra.autopilot.k23584a478160","Generic T-shirt concept using the supplied artwork; not the ordered garment")}"></div>
      <p class="ap-review-note">${settingH("tools-extra.autopilot.k95ad8aa1c80b","Generic T-shirt concept only. Garment, color and placement are approximate. This preview stays on this device and is not attached as a proof. Add the actual proof on the job.")}</p>` : ("<p class=\"ap-review-note\">"+settingH("tools-extra.autopilot.ke5c5a5df17a6","Artwork still needed. Open the job to upload the actual proof when it is ready.")+"</p>")}
    <div class="ap-done-h">${approved ? 'Estimate approved.' : unsent ? 'Marked sent. No email connected yet.' : 'Sent. Waiting on the customer.'}</div>
    ${unsent ? `<p class="ap-review-note">${settingH("tools-extra.autopilot.kf807aea1585f","Nothing was emailed. Copy the customer link from")} <a href="#/estimates/${r.estimate.id}">estimate ${esc(r.estimate.estimate_number)}</a> ${settingH("tools-extra.autopilot.k481842496261","to send it, or connect email in Setup & connections.")}</p>` : ''}
    <div class="ap-stats">
      <div><span>${money(r.estimate.total)}</span><em>quoted &amp; ${approved ? 'approved' : 'sent'}</em></div>
      ${r.invoice ? `<div><span>${money(paid)}</span><em>${paid > 0 ? 'collected' : 'invoiced, unpaid'}</em></div>` : ''}
      <div><span>${r.job.job_number}</span><em>${approved ? 'check production readiness' : 'drafted, not started'}</em></div>
    </div>
    <div class="ap-links">
      <a class="btn" href="#/jobs/${r.job.id}">${settingH("tools-extra.autopilot.k0824cf45e883","Open the job →")}</a>
      ${r.invoice ? `<a class="btn ghost" href="#/invoices/${r.invoice.id}">${settingH("tools-extra.autopilot.kb832002da297","Invoice")}</a>` : ''}
      <a class="btn ghost" href="#/conversations/${r.contact.id}">${settingH("tools-extra.autopilot.kccca18175753","Conversation")}</a>
      <button class="btn ghost" id="ap-again">${settingH("tools-extra.autopilot.k4fd68bdc81fc","Run another")}</button>
    </div>
    <p class="ap-foot">${settingH("tools-extra.autopilot.kbf3763383aaf","Customer")} <strong>${esc(r.contact.name)}</strong>${settingH("tools-extra.autopilot.kad1eebf0f211",", estimate")} <strong>${esc(r.estimate.estimate_number)}</strong>${r.invoice ? `, invoice <strong>${esc(r.invoice.invoice_number)}</strong>` : ''} and job <strong>${esc(r.job.job_number)}</strong> now exist.
      ${approved ? '' : 'The estimate still needs customer approval. Sending it does not collect a payment or approve artwork.'}</p>
  </div>`
  $('#ap-again').onclick = autopilotView
}

/* ---------- art + mockup ---------- */

/* ---------- garment swatches for the mockup ----------
 * These used to live in the separations module. Only the mockup needs them, so they moved here
 * when that tool was removed rather than keeping a shared file alive for two constants. */
const GARMENT_COLORS = [
  { name: 'White', hex: '#f4f4f4', dark: false },
  { name: 'Black', hex: '#151515', dark: true },
  { name: 'Navy', hex: '#1b2a44', dark: true },
  { name: 'Heather', hex: '#9aa0a6', dark: false },
  { name: 'Red', hex: '#7a1f24', dark: true },
  { name: 'Sand', hex: '#d8cbb0', dark: false },
]

function hexToRgb(hex) {
  const h = String(hex).replace('#', '')
  const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)]
}

// Map the parsed garment color onto a swatch the mockup can render (with a few synonyms).
const COLOR_MAP = { navy: 'Navy', royal: 'Navy', black: 'Black', charcoal: 'Black', forest: 'Navy',
  white: 'White', heather: 'Heather', gray: 'Heather', grey: 'Heather', sand: 'Sand', red: 'Red', maroon: 'Red' }
const garmentFor = (order) => {
  const name = COLOR_MAP[order.garment_color] || (order.dark_garment ? 'Black' : 'White')
  return GARMENT_COLORS.find((g) => g.name === name) || GARMENT_COLORS[0]
}

// Image.onerror hands back a ProgressEvent, not an Error, so `e.message` was undefined and both
// esc() and toast() render that as the empty string — the shop got an EMPTY red alert box with no
// clue what failed. The drop zone accepts any file (accept="image/*" is only on the hidden picker),
// and .ai / .eps / a CMYK .tif is the ordinary deliverable a print customer emails, so this is the
// commonest way to reach it. Reject with something a person can act on.
const loadImg = (src) => new Promise((res, rej) => {
  const i = new Image()
  i.crossOrigin = 'anonymous'
  i.onload = () => res(i)
  i.onerror = () => rej(new Error('That attachment could not be read as an image — attach a PNG or JPG, or leave it blank to continue without an artwork preview.'))
  i.src = src
})

/** Fixed-size browser illustration, visibly labelled even if saved or screenshotted. */
function renderMockup(artImg, garmentHex) {
  const W = 620, H = 640
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const x = c.getContext('2d')
  x.clearRect(0, 0, W, H)

  const shirt = new Path2D('M310,40 L215,80 L120,120 L60,210 L120,255 L165,225 L165,600 L455,600 L455,225 L500,255 L560,210 L500,120 L405,80 L310,40 Z')
  // fabric: base color + soft vertical light
  const g = x.createLinearGradient(0, 40, 0, 600)
  const [r, gg, b] = hexToRgb(garmentHex)
  const lighten = (v, a) => Math.min(255, v + a)
  g.addColorStop(0, `rgb(${lighten(r, 22)},${lighten(gg, 22)},${lighten(b, 22)})`)
  g.addColorStop(.5, garmentHex)
  g.addColorStop(1, `rgb(${Math.max(0, r - 18)},${Math.max(0, gg - 18)},${Math.max(0, b - 18)})`)
  x.save(); x.fillStyle = g; x.fill(shirt)
  // collar shadow
  x.clip(shirt)
  x.strokeStyle = 'rgba(0,0,0,.22)'; x.lineWidth = 10
  x.beginPath(); x.arc(310, 55, 58, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke()
  // subtle side shading for form
  const sh = x.createLinearGradient(120, 0, 500, 0)
  sh.addColorStop(0, 'rgba(0,0,0,.18)'); sh.addColorStop(.2, 'rgba(0,0,0,0)'); sh.addColorStop(.8, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.18)')
  x.fillStyle = sh; x.fill(shirt)
  x.restore()

  // art in the print area (chest)
  const boxW = 250, boxH = 250, bx = (W - boxW) / 2, by = 180
  const ar = artImg.width / artImg.height
  let dw = boxW, dh = boxW / ar
  if (dh > boxH) { dh = boxH; dw = boxH * ar }
  x.globalAlpha = 0.96
  x.drawImage(artImg, bx + (boxW - dw) / 2, by + (boxH - dh) / 2, dw, dh)
  x.globalAlpha = 1
  x.fillStyle = '#ffffff'; x.fillRect(0, H - 38, W, 38)
  x.fillStyle = '#111111'; x.font = 'bold 15px sans-serif'; x.textAlign = 'center'
  x.fillText('CONCEPT ONLY — generic garment, approximate color and placement', W / 2, H - 15, W - 20)
  return c
}

