import { t as salesT, th as salesH } from '../i18n.js'
import { api, $, esc, setPage, toast, go, localDay } from '../core.js'
import { customerPicker } from '../shared/customer-picker.js'

/**
 * Start a job — for work that never needed a quote: the walk-in, the reorder agreed on the phone,
 * the shop's own merch. The Job Board's "+ New job" form asks for everything at once; this asks who
 * it's for, then what it is and when it's due, and drops the job straight onto the board.
 */
export async function doJobView() {
  setPage(salesT("sales-extra.do-job.start-a-job","Start a job"), '', `<a href="#/">${salesH("sales-extra.do-job.home","Home")}</a> /`)
  $('#view').innerHTML = `<div class="guide">
    <ol class="guide-steps" aria-label="${salesH("sales-extra.do-job.steps","Steps")}"><li class="on" aria-current="step" id="dj-s1"><span class="gs-n">1</span>${salesH("sales-extra.do-job.who-is-it-for","Who is it for?")}</li><li id="dj-s2"><span class="gs-n">2</span>${salesH("sales-extra.do-job.what-and-when","What and when?")}</li></ol>
    <section class="guide-card" style="max-width:760px" id="dj-body"></section>
  </div>`
  const body = $('#dj-body')
  const ask = (c) => {
    $('#dj-s1').className = 'done'; $('#dj-s1').removeAttribute('aria-current'); $('#dj-s1 .gs-n').textContent = '✓'
    $('#dj-s2').className = 'on'; $('#dj-s2').setAttribute('aria-current', 'step')
    const due = new Date(); due.setDate(due.getDate() + 14)
    body.innerHTML = `<form id="dj-form" novalidate>
      <div class="guide-who">${salesH('sales-extra.do-job.for','For')} <strong>${esc(c.name)}</strong> <button type="button" class="linkbtn" id="dj-change">${salesH("sales-extra.do-job.change","Change")}</button></div>
      <h2 class="guide-q">${salesH("sales-extra.do-job.what-is-it","What is it?")}</h2>
      <div class="field"><label for="dj-title" class="sr-only">${salesH("sales-extra.do-job.job-name","Job name")}</label><input class="input" id="dj-title" autocomplete="off" placeholder="${salesH("sales-extra.do-job.24-staff-tees-front-logo","24 staff tees, front logo")}"></div>
      <div class="grid2">
        <div class="field"><label for="dj-garment">${salesH("sales-extra.do-job.item-optional","Item (optional)")}</label><input class="input" id="dj-garment" autocomplete="off" placeholder="${salesH("sales-extra.do-job.gildan-5000-black","Gildan 5000 Black")}"></div>
        <div class="field"><label for="dj-due">${salesH("sales-extra.do-job.due-date","Due date")}</label><input class="input" id="dj-due" type="date" value="${localDay(due)}"></div>
      </div>
      <div class="field"><label for="dj-notes">${salesH("sales-extra.do-job.notes-for-the-shop-optional","Notes for the shop (optional)")}</label><textarea class="input" id="dj-notes" rows="3" placeholder="${salesH("sales-extra.do-job.sizes-ink-colors-where-it-prints","Sizes, ink colors, where it prints…")}"></textarea></div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn big" type="submit" id="dj-go">${salesH("sales-extra.do-job.put-it-on-the-board","Put it on the board →")}</button>${window.__me?.can_manage===true?`<button class="btn primary big" type="submit" id="dj-fill">${salesH("board.createAndFill","Create order and fill items")}</button>`:''}</div>
    </form>`
    $('#dj-change').onclick = () => doJobView()
    $('#dj-title').focus()
    $('#dj-form').addEventListener('submit', async (e) => {
      e.preventDefault()
      const title = $('#dj-title').value.trim()
      if (!title) { toast(salesT("sales-extra.do-job.give-the-job-a-short-name","Give the job a short name"), true); $('#dj-title').focus(); return }
      const btn = $('#dj-go'),fill=$('#dj-fill'); if(btn.disabled)return
      const guided=e.submitter===fill&&!!fill;btn.disabled=true;if(fill)fill.disabled=true
      try {
        const job = await api.post('/api/jobs', { contact_id: c.id, title, garment: $('#dj-garment').value.trim(), due_date: $('#dj-due').value || null, notes: $('#dj-notes').value.trim() })
        toast(salesT('board.jobCreated','Job {v0} created',{v0:job.job_number}))
        go(guided?`/work-order/job/${job.id}?tab=items&fill=1`:`/jobs/${job.id}`)
      } catch (err) { toast(err.message, true); btn.disabled = false; if(fill)fill.disabled=false; btn.textContent = salesT("sales-extra.do-job.put-it-on-the-board","Put it on the board →") }
    })
  }
  body.innerHTML = `<h2 class="guide-q">${salesH("sales-extra.do-job.who-is-this-job-for","Who is this job for?")}</h2><p class="guide-hint">${salesH("sales-extra.do-job.start-typing-their-name-new-customer-add-them-right-here","Start typing their name. New customer? Add them right here.")}</p><div id="dj-picker"></div>`
  await customerPicker($('#dj-picker'), ask)
}
