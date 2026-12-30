import { api, $, esc, setPage, routeToken, routeIsCurrent, runRouter } from '../core.js'
import { grossDemand } from '../shared/cml-demand.js'

const stages = {new:'Новый заказ',art_approval:'Согласование',prepress:'Подготовка',production:'Производство',qc:'Контроль качества',shipping:'Комплектация',complete:'Завершён'}
const methods = {'Screen Print':'Шелкография','DTF':'ДТФ','Embroidery':'Вышивка','Sublimation':'Сублимация'}
const fmt = n => new Intl.NumberFormat('ru-RU').format(n)
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('.') : 'Без срока'
const count = n=>fmt(Number(n)||0)
const jobLink=id=>'#/jobs/'+Number(id)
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
  setPage('Диспетчерская', '<button class="btn ghost" id="cml-refresh" type="button">Обновить</button> <a class="btn" href="#/do/job">+ Новый заказ</a>', 'Производство')
  $('#view').innerHTML=`<section class="cml-dispatch">
    <header class="cml-hero"><div><p class="cml-overline">УПРАВЛЕНИЕ ПРОИЗВОДСТВОМ</p><h2>Заказы и цеха</h2><p>Один заказ — один макет и маршрут. Общая потребность в заготовках видна отдельно.</p></div><a href="#/production" class="btn ghost">Полная очередь производства →</a></header>
    <div class="cml-kpis">${kpi('Открытых заказов',jobs.length,'Индивидуальные тиражи')}${kpi('План изделий',jobs.reduce((a,j)=>a+(Number(j.pieces)||0),0),demand.unknown.length?'Есть позиции без количества':'По всем активным заказам')}${kpi('Готово к работе',queue.ready,'Доступные операции')}${kpi('Ожидают',queue.waiting,'В том числе согласования')}</div>
    <section class="cml-box"><div class="cml-head"><div><h3>Активные заказы</h3><p>Макеты, технологии и сроки сохраняются отдельно.</p></div><label class="cml-search">Поиск заказов<input class="input" id="cml-dispatch-search" value="${esc(prior)}" placeholder="Название, номер, клиент"></label></div><div id="cml-dispatch-jobs" class="cml-jobs"></div></section>
    <section class="cml-box"><div class="cml-head"><div><h3>Плановая потребность в изделиях</h3><p>Группировка по совпадающему указанному наименованию, не складской остаток, не резерв и не производственная партия.</p></div></div>
      <div class="cml-demand">${demand.groups.map(g=>`<div class="cml-demand-row"><div><strong>${esc(g.article)}</strong><small>${g.jobs.length} заказ(а)</small></div><div class="cml-size-list">${g.sizes.map(([s,n])=>`<span>${esc(s)} · ${fmt(n)}</span>`).join('')}</div><strong>${fmt(g.count)} шт.</strong></div>`).join('') || '<p>Нет данных о количестве изделий.</p>'}</div>
      ${demand.unknown.length?`<p class="cml-warning">У ${demand.unknown.length} заказ(ов) не указана база или разбивка размеров. Они не добавлены в соответствующую группу.</p>`:''}</section>
    <section class="cml-box"><div class="cml-head"><div><h3>Ближайшие операции</h3><p>Готовые и заблокированные задачи из действующей очереди. Показано до 100 операций.</p></div><label>Цех<select class="input" id="cml-dispatch-department"><option value="">Все цеха</option>${departments.map(d=>`<option value="${esc(d)}" ${oldDept===d?'selected':''}>${esc(d)}</option>`).join('')}</select></label></div><div id="cml-dispatch-tasks" class="cml-tasks"></div><a class="cml-full" href="#/production">Открыть полную очередь →</a></section>
  </section>`
  function renderJobs(){
    const q=$('#cml-dispatch-search').value.trim().toLocaleLowerCase('ru')
    const filtered=jobs.filter(j=>[j.title,j.job_number,j.contact_name,j.garment].some(s=>String(s||'').toLocaleLowerCase('ru').includes(q)))
    $('#cml-dispatch-jobs').innerHTML=filtered.map(j=>`<a class="cml-job" href="${jobLink(j.id)}"><div class="cml-job-top"><span class="cml-order-number">${esc(j.job_number)}</span><span class="cml-status">${esc(stages[j.stage]||j.stage)}</span></div><h4>${esc(j.title)}</h4><p>${esc(j.contact_name||'Клиент не указан')}</p><div class="cml-job-meta"><span>${esc(methods[j.decoration]||j.decoration)}</span><strong>${j.pieces>0?count(j.pieces)+' шт.':'Уточнить количество'}</strong></div><small>Срок: ${esc(date(j.due_date))}${j.rush?' · Срочный':''}</small></a>`).join('')||'<p class="cml-empty">Заказы не найдены.</p>'
  }
  function renderTasks(){
    const d=$('#cml-dispatch-department').value
    $('#cml-dispatch-tasks').innerHTML=queue.rows.filter(r=>!d||r.task.department===d).map(r=>`<a href="${taskLink(r.job_id)}" class="cml-task"><div><strong>${esc(r.task.title)}</strong><small>${esc(r.job_number)} · ${esc(r.title)}</small></div><span>${esc(r.task.department)}</span><span class="${r.blocked?'cml-wait':'cml-ready'}" title="${esc(r.blocked||'')}">${r.blocked?'Ожидает':'Готово к работе'}</span></a>`).join('')||'<p class="cml-empty">Нет операций в выбранном цехе.</p>'
  }
  $('#cml-dispatch-search').addEventListener('input',renderJobs)
  $('#cml-dispatch-department').addEventListener('change',renderTasks)
  $('#cml-refresh').addEventListener('click',runRouter)
  renderJobs();renderTasks()
}
