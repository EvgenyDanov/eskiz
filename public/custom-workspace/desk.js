/** Restricted desk. This module deliberately has no imports from the main SPA.
 * The server capability projection is the only source of displayed work areas. */
const CATALOG=Object.freeze([
 {id:'sales.orders.read',key:'orders',scopes:['own','department','all'],ru:'Заказы',en:'Orders'},
 {id:'production.tasks.work',key:'my-tasks',scopes:['own'],ru:'Мои задачи',en:'My tasks'},
 {id:'warehouse.cells.read',key:'cells',scopes:['all'],ru:'Ячейки склада',en:'Storage bins'},
 {id:'production.tasks.read',key:'tasks',scopes:['department','all'],ru:'Задания производства',en:'Production tasks'}
])
function grantedSections(grants){
 if(!Array.isArray(grants))return []
 return CATALOG.flatMap(c=>{const grant=grants.find(g=>g?.id===c.id&&c.scopes.includes(g.scope));return grant?[{...c,scope:grant.scope}]:[]})
}
// Visual projection only. Unknown or revoked capabilities never produce a section;
// saved hiding does not widen or restrict server operation authorization.
export function deskLayout(grants,layout=null){
 const known=grantedSections(grants),byId=new Map(known.map(s=>[s.id,s])),order=[]
 for(const id of Array.isArray(layout?.order)?layout.order:[])if(byId.has(id)&&!order.includes(id))order.push(id)
 for(const s of known)if(!order.includes(s.id))order.push(s.id)
 const hidden=Array.isArray(layout?.hidden)?order.filter(id=>layout.hidden.includes(id)):[]
 const sections=order.map(id=>({...byId.get(id),hidden:hidden.includes(id)})),visible=sections.filter(s=>!s.hidden)
 const start=layout?.start==='profile'||visible.some(s=>s.id===layout?.start)?layout.start:(visible[0]?.id||'profile')
 return {sections,visible,start,startKey:start==='profile'?'profile':visible.find(s=>s.id===start)?.key||'profile'}
}
export function deskSections(grants,layout=null){return deskLayout(grants,layout).visible.map(({hidden,...s})=>s)}
export const scopeLabel=(scope,lang='ru')=>scope==='own'?(lang==='ru'?'Только назначенные мне':'Assigned to me'):scope==='department'?(lang==='ru'?'Назначенные отделы':'Assigned departments'):scope==='all'?(lang==='ru'?'Все доступные записи':'All permitted records'):(lang==='ru'?'Нет доступа':'No access')
const words={
 ru:{brand:'ЭСКИЗ',desk:'Рабочее место',profile:'Мой профиль',logout:'Выйти',readonly:'Только просмотр',role:'Роль',empty:'Нет доступных записей.',noAreas:'Ваша роль пока не даёт доступа к рабочим разделам. Обратитесь к администратору.',loading:'Загружаем…',failed:'Не удалось загрузить данные. Попробуйте ещё раз.',changed:'Доступ изменился. Войдите заново или обратитесь к администратору.',retry:'Обновить',back:'К списку',next:'Далее',previous:'Назад',page:'Страница',total:'Записей',warehouse:'Склад',bin:'Ячейка',name:'Название',address:'Адрес',open:'Открыть',stock:'Содержимое ячейки',item:'Номенклатура',sku:'Артикул',qty:'Количество',reserved:'В резерве',available:'Доступно',task:'Задание',department:'Отдел',order:'Заказ',required:'Нужно выполнить',done:'Выполнено',cells:'Ячейки склада',tasks:'Задания производства',unit:'Ед.',phone:'Рабочий телефон',contactEmail:'Контактная почта',about:'О себе',email:'Логин',save:'Сохранить',saved:'Сохранено',password:'Сменить пароль',currentPassword:'Текущий пароль',newPassword:'Новый пароль',repeat:'Повторите пароль',passwordHint:'Пароль должен содержать не менее 8 символов. Другие сеансы будут завершены.',passwordError:'Проверьте текущий и новый пароли.',match:'Пароли не совпадают.',language:'Язык',theme:'Тема',system:'Как на устройстве',light:'Светлая',dark:'Тёмная',signIn:'Войти',profileIntro:'Здесь можно изменить только свои личные данные и пароль. Роль и права назначает владелец.',preferences:'Внешний вид',noAccess:'Доступ к этой записи не предоставлен.'},
 en:{brand:'ESKIZ',desk:'Workspace',profile:'My profile',logout:'Sign out',readonly:'Read only',role:'Role',empty:'No accessible records.',noAreas:'Your role does not currently grant access to work areas. Contact your administrator.',loading:'Loading…',failed:'Could not load data. Try again.',changed:'Your access changed. Sign in again or contact your administrator.',retry:'Refresh',back:'Back to list',next:'Next',previous:'Previous',page:'Page',total:'Records',warehouse:'Warehouse',bin:'Bin',name:'Name',address:'Address',open:'Open',stock:'Bin contents',item:'Item',sku:'SKU',qty:'Quantity',reserved:'Reserved',available:'Available',task:'Task',department:'Department',order:'Order',required:'Required',done:'Completed',cells:'Storage bins',tasks:'Production tasks',unit:'Unit',phone:'Work phone',contactEmail:'Contact email',about:'About me',email:'Sign-in email',save:'Save',saved:'Saved',password:'Change password',currentPassword:'Current password',newPassword:'New password',repeat:'Repeat password',passwordHint:'Use at least 8 characters. Other sessions will be signed out.',passwordError:'Check your current and new passwords.',match:'Passwords do not match.',language:'Language',theme:'Theme',system:'Follow device',light:'Light',dark:'Dark',signIn:'Sign in',profileIntro:'Change only your own personal information and password. Your owner sets roles and access.',preferences:'Appearance',noAccess:'You do not have access to this record.'}
}
Object.assign(words.ru,{'my-tasks':'Мои задачи',workIntro:'Здесь только задания, назначенные вам. Вы можете начать работу, поставить паузу и записать фактический выпуск.',candidate:'Можно начать',blocked:'Ожидает предыдущую операцию',running:'В работе',held:'Приостановлено руководителем',complete:'Выполнено',unavailable:'Требуется проверка руководителя',remaining:'Осталось',planned:'Плановый интервал',start:'Начать',pause:'Пауза',finish:'Записать выпуск',quantity:'Количество годных единиц',reportHelp:'Укажите фактически выполненное количество. Частичный выпуск не завершает всё задание.',badQuantity:'Введите положительное количество в пределах доступного выпуска.',actionUnknown:'Результат действия не подтверждён. Проверьте обновлённое состояние перед повтором.',savedWork:'Состояние задания сохранено.',noTasks:'Нет назначенных заданий на этой странице.',heldHelp:'Уточните состояние задания у руководителя.'})
Object.assign(words.en,{'my-tasks':'My tasks',workIntro:'Only tasks assigned to you. Start work, pause and report actual output.',candidate:'Ready to start',blocked:'Waiting for prior operation',running:'In progress',held:'Held by manager',complete:'Complete',unavailable:'Manager review required',remaining:'Remaining',planned:'Planned window',start:'Start',pause:'Pause',finish:'Report output',quantity:'Good units',reportHelp:'Enter actual completed quantity. Partial output does not complete the entire task.',badQuantity:'Enter a positive quantity within the available output.',actionUnknown:'The result is not confirmed. Check the refreshed state before trying again.',savedWork:'Task state saved.',noTasks:'No assigned tasks on this page.',heldHelp:'Ask your manager to review the task.'})
Object.assign(words.ru,{hiddenAreas:'Рабочие разделы скрыты настройками интерфейса роли. Личный профиль всегда доступен.',orders:'Заказы',orderDetails:'Карточка заказа',orderTitle:'Заказ',orderStatus:'Статус',orderStage:'Этап',dueDate:'Срок',positions:'Позиции',position:'Позиция',size:'Размер',pieces:'шт.',orderSearch:'Номер заказа',search:'Найти',clear:'Сбросить',limitedPositions:'Показана только доступная часть позиций.',orderNoData:'Не указано',orderUnknown:'Неизвестный статус',orderActive:'В работе',orderCancelled:'Отменён',orderComplete:'Завершён',orderNew:'Новый',orderArt:'Согласование макета',orderPrepress:'Подготовка',orderProduction:'Производство',orderQC:'Контроль качества',orderShipping:'Выдача / доставка',orderDraft:'Черновик',orderArchived:'В архиве'})
Object.assign(words.en,{hiddenAreas:'Work sections are hidden by the role’s workspace settings. Your profile remains available.',orders:'Orders',orderDetails:'Order details',orderTitle:'Order',orderStatus:'Status',orderStage:'Stage',dueDate:'Due date',positions:'Items',position:'Item',size:'Size',pieces:'pcs',orderSearch:'Order number',search:'Search',clear:'Clear',limitedPositions:'Only the available portion of items is shown.',orderNoData:'Not recorded',orderUnknown:'Unknown status',orderActive:'Active',orderCancelled:'Cancelled',orderComplete:'Complete',orderNew:'New',orderArt:'Art approval',orderPrepress:'Prepress',orderProduction:'Production',orderQC:'Quality control',orderShipping:'Pickup / shipping',orderDraft:'Draft',orderArchived:'Archived'})
export const salesOrderUid=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)
const stageKeys={new:'orderNew',art_approval:'orderArt',prepress:'orderPrepress',production:'orderProduction',qc:'orderQC',shipping:'orderShipping',complete:'orderComplete'}
const statusKeys={active:'orderActive',cancelled:'orderCancelled',complete:'orderComplete',completed:'orderComplete',draft:'orderDraft',archived:'orderArchived'}
export function salesOrderState(value,field,lang='ru'){const list=field==='stage'?stageKeys:statusKeys;return words[lang]?.[Object.hasOwn(list,value)?list[value]:'orderUnknown']||words.ru.orderUnknown}
export function salesOrderDate(value,lang='ru'){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return words[lang]?.orderNoData||words.ru.orderNoData;const d=new Date(value+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)return words[lang]?.orderNoData||words.ru.orderNoData;return new Intl.DateTimeFormat(lang==='en'?'en-GB':'ru-RU',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'UTC'}).format(d)}
const unitNames={ru:{piece:'шт.',kg:'кг',g:'г',m:'м',cm:'см',mm:'мм',l:'л',ml:'мл',m2:'м²',cm2:'см²',pack:'уп.',roll:'рул.',set:'компл.'},en:{piece:'pcs',kg:'kg',g:'g',m:'m',cm:'cm',mm:'mm',l:'L',ml:'ml',m2:'m²',cm2:'cm²',pack:'pack',roll:'roll',set:'set'}}
const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const uid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)
const A=v=>Array.isArray(v)?v:[]
export function parseOutput(value,precision,max){
 if(!Number.isInteger(precision)||precision<0||precision>3||!Number.isSafeInteger(max)||max<1)return null
 const v=String(value).trim();if(!/^\d+(?:[.,]\d+)?$/.test(v))return null
 const [whole,fraction='']=v.split(/[.,]/);if(fraction.length>precision)return null
 const n=Number(whole)*10**precision+Number(fraction.padEnd(precision,'0'))
 return Number.isSafeInteger(n)&&n>0&&n<=max?n:null
}
const allowedPage=n=>Number.isSafeInteger(n)&&n>=1?n:1
async function request(path,{method='GET',body}={}){
 const r=await fetch(path,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),credentials:'same-origin',cache:'no-store',redirect:'error'})
 let data;try{data=await r.json()}catch{data={}}
 if(!r.ok)throw Object.assign(Error('Request failed'),{status:r.status,code:data?.code})
 return data
}
export function mountDesk(root){
 let me=null,profile=null,lang='ru',theme='system',page=1,selected='profile',cell=null,workUid=null,workNotice='',orderUid=null,orderQuery='',orderNotice='',seq=0,busy=false
 const T=k=>words[lang][k]||words.ru[k]||k,H=k=>E(T(k)),name=()=>E(profile?.name||me?.member?.name||'')
 const system=matchMedia('(prefers-color-scheme: dark)'),applyTheme=()=>{document.documentElement.dataset.theme=theme==='system'?(system.matches?'dark':'light'):theme;document.documentElement.lang=lang}
 system.addEventListener?.('change',()=>{if(theme==='system')applyTheme()})
 function quantity(n,p,u){if(!Number.isSafeInteger(n)||!Number.isInteger(p)||p<0||p>3)return '—';const value=new Intl.NumberFormat(lang==='ru'?'ru-RU':'en-GB',{maximumFractionDigits:p}).format(n/10**p);return E(value+' '+(unitNames[lang][u]||String(u||'')))}
 function unavailable(){seq++;me=null;root.innerHTML=`<section class="desk-signin"><h1>${H('changed')}</h1><a class="desk-primary" href="/login">${H('signIn')}</a></section>`}
 function sections(){return deskSections(me?.capabilities,me?.workspace_layout)}
 function header(){
  const tabs=sections()
  root.innerHTML=`<header class="desk-header"><div class="desk-brand"><span class="desk-dot" aria-hidden="true"></span><strong>${H('brand')}</strong><span>${H('desk')}</span></div><div class="desk-person"><div><strong>${name()}</strong><small>${E(me.role_name||'')}</small></div><button type="button" class="desk-button" data-logout>${H('logout')}</button></div></header>
   <nav class="desk-nav" aria-label="${H('desk')}">${tabs.map(s=>`<button type="button" data-tab="${s.key}" aria-pressed="${selected===s.key}">${E(s[lang])}</button>`).join('')}<button type="button" data-tab="profile" aria-pressed="${selected==='profile'}">${H('profile')}</button></nav><section id="desk-content" class="desk-content" aria-live="polite"></section>`
  root.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{if(!busy){selected=b.dataset.tab;page=1;cell=null;workUid=null;workNotice='';orderUid=null;orderQuery='';orderNotice='';header();render()}})
  root.querySelector('[data-logout]').onclick=async e=>{if(busy)return;const b=e.currentTarget;b.disabled=true;busy=true;try{await request('/api/auth/logout',{method:'POST',body:{}});location.replace('/login')}catch{b.disabled=false;busy=false;root.querySelector('#desk-content').innerHTML=`<p role="alert">${H('failed')}</p>`}}
 }
 function loading(){const panel=root.querySelector('#desk-content');panel.innerHTML=`<p role="status">${H('loading')}</p>`;return panel}
 function failed(panel,e){if(e.status===401){unavailable();return}panel.innerHTML=`<section class="desk-card"><p role="alert">${H(e.status===403?'noAccess':'failed')}</p><button class="desk-button" data-retry>${H('retry')}</button></section>`;panel.querySelector('[data-retry]').onclick=()=>boot()}
 function pagination(data){const p=allowedPage(data.page),pages=allowedPage(data.pages),total=Number.isSafeInteger(data.total)?data.total:0;return `<div class="desk-pager"><button type="button" class="desk-button" data-page="${p-1}" ${p<=1?'disabled':''}>${H('previous')}</button><span>${H('page')} ${p} / ${pages} · ${H('total')}: ${total}</span><button type="button" class="desk-button" data-page="${p+1}" ${p>=pages?'disabled':''}>${H('next')}</button></div>`}
 function wirePages(panel){panel.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{page=allowedPage(Number(b.dataset.page));render()})}
 const intro=(key,scope)=>`<div class="desk-heading"><div><h1>${H(key)}</h1><p>${E(scopeLabel(scope,lang))}</p></div><span class="desk-readonly">${H('readonly')}</span></div>`
 async function render(){
  const n=++seq,panel=loading(),tab=selected,section=sections().find(s=>s.key===tab)
  const current=()=>n===seq&&panel.isConnected&&selected===tab
  if(tab==='profile'){return renderProfile(panel,n)}
  if(tab==='my-tasks'&&section)return renderWork(panel,n,current)
  if(tab==='orders'&&section)return renderOrders(panel,n,current,section)
  if(!section){unavailable();return}
  try{
   if(tab==='cells'&&cell){
    const data=await request('/api/custom-workspace/cells/'+encodeURIComponent(cell));if(!current())return
    const l=data.location;if(!l||l.uid!==cell||!Array.isArray(data.stock))throw Error('Invalid cell')
    panel.innerHTML=`<button class="desk-button" data-back>← ${H('back')}</button>${intro('stock',section.scope)}<section class="desk-card"><h2>${E(l.path)}</h2><p>${E(l.name)} · ${E(l.warehouse_name)}</p><div class="desk-list">${data.stock.length?data.stock.map(s=>`<article class="desk-row desk-stock"><div><b>${E(s.item_name)}</b><small>${E(s.sku)}</small></div><div><small>${H('qty')}</small><strong>${quantity(s.quantity_minor,s.precision,s.unit)}</strong></div><div><small>${H('reserved')}</small><strong>${quantity(s.reserved_minor,s.precision,s.unit)}</strong></div><div><small>${H('available')}</small><strong>${quantity(s.available_minor,s.precision,s.unit)}</strong></div></article>`).join(''):`<p>${H('empty')}</p>`}</div></section>`
    panel.querySelector('[data-back]').onclick=()=>{cell=null;render()};return
   }
   const data=await request('/api/custom-workspace/'+tab+'?page='+page);if(!current())return;if(!Array.isArray(data.rows))throw Error('Invalid rows')
   const rows=tab==='cells'?data.rows.map(r=>`<article class="desk-row"><div><b>${E(r.path)}</b><small>${E(r.warehouse_name)} · ${E(r.name)}</small></div>${uid(r.uid)?`<button class="desk-button" data-cell="${E(r.uid)}">${H('open')}</button>`:''}</article>`).join(''):data.rows.map(r=>`<article class="desk-row desk-task"><div><small>${E(r.department_name)} · ${H('order')} ${E(r.job_number)}</small><b>${E(r.title)}</b><small>${E(r.item_name)} · ${E(r.sku)}</small></div><div><small>${H('required')}</small><strong>${quantity(r.quantity_minor,r.precision,r.unit)}</strong></div><div><small>${H('done')}</small><strong>${quantity(r.completed_minor,r.precision,r.unit)}</strong></div></article>`).join('')
   panel.innerHTML=intro(tab,section.scope)+`<section class="desk-card"><div class="desk-list">${rows||`<p>${H('empty')}</p>`}</div>${pagination(data)}</section>`;wirePages(panel)
   panel.querySelectorAll('[data-cell]').forEach(b=>b.onclick=()=>{if(uid(b.dataset.cell)){cell=b.dataset.cell;render()}})
  }catch(e){if(current())failed(panel,e)}
 }
 function orderCount(v){return Number.isSafeInteger(v)&&v>=0?E(new Intl.NumberFormat(lang==='ru'?'ru-RU':'en-GB').format(v)+' '+T('pieces')):H('orderNoData')}
 function orderHeader(o){return `<div class="desk-heading"><div><h2>${H('orderTitle')} ${E(/^JOB-[0-9]{1,15}$/.test(o.job_number||'')?o.job_number:T('orderNoData'))}</h2></div><span class="desk-readonly">${E(salesOrderState(o.status,'status',lang))}</span></div><div class="desk-order-meta"><span>${H('orderStage')}: <b>${E(salesOrderState(o.stage,'stage',lang))}</b></span><span>${H('dueDate')}: <b>${E(salesOrderDate(o.due_date,lang))}</b></span><span>${H('qty')}: <b>${orderCount(o.quantity)}</b></span></div>`}
 async function renderOrders(panel,n,current,section){
  const base='/api/custom-workspace/orders',heading=intro(orderUid?'orderDetails':'orders',section.scope)
  const notice=orderNotice?`<p class="desk-note" role="status">${E(orderNotice)}</p>`:''
  try{
   if(orderUid){
    const d=await request(base+'/'+encodeURIComponent(orderUid));if(!current())return
    if(d.order?.order_uid!==orderUid||!Array.isArray(d.positions))throw Error('Order mismatch')
    panel.innerHTML=`<div class="desk-order-buttons"><button class="desk-button" data-order-back>← ${H('back')}</button><button class="desk-button" data-order-refresh>${H('retry')}</button></div>${heading}${notice}<section class="desk-card">${orderHeader(d.order)}</section><section class="desk-card"><h2>${H('positions')}</h2>${d.positions.length?d.positions.map((p,i)=>`<article class="desk-order-position"><b>${H('position')} ${i+1}</b><span>${H('qty')}: ${orderCount(p.qty)}</span><div class="desk-size-list">${Object.entries(p.sizes||{}).map(([k,v])=>Number.isSafeInteger(v)&&v>0?`<span>${E(k)} · ${orderCount(v)}</span>`:'').join('')}</div></article>`).join(''):`<p>${H('empty')}</p>`}${d.truncated===true?`<p class="desk-note">${H('limitedPositions')}</p>`:''}</section>`
    panel.querySelector('[data-order-back]').onclick=()=>{orderUid=null;orderNotice='';render()}
    panel.querySelector('[data-order-refresh]').onclick=()=>{orderNotice='';render()}
    return
   }
   const params=new URLSearchParams({page:String(page)});if(orderQuery)params.set('q',orderQuery)
   const d=await request(base+'?'+params);if(!current())return
   if(!Array.isArray(d.rows))throw Error('Order list mismatch')
   page=allowedPage(d.page)
   panel.innerHTML=heading+notice+`<section class="desk-card"><form class="desk-order-search"><label>${H('orderSearch')}<input type="search" name="q" maxlength="120" value="${E(orderQuery)}"></label><button class="desk-primary" type="submit">${H('search')}</button>${orderQuery?`<button class="desk-button" type="button" data-order-clear>${H('clear')}</button>`:''}<button class="desk-button" type="button" data-order-refresh>${H('retry')}</button></form></section>`+(d.rows.length?d.rows.filter(x=>salesOrderUid(x.order_uid)).map(o=>`<section class="desk-card desk-order-card">${orderHeader(o)}<button class="desk-button" data-order-open="${E(o.order_uid)}">${H('open')} →</button></section>`).join(''):`<section class="desk-card"><p>${H('empty')}</p></section>`)+pagination(d)
   const form=panel.querySelector('form');form.onsubmit=e=>{e.preventDefault();orderQuery=form.elements.q.value.trim().slice(0,120);page=1;orderNotice='';render()}
   panel.querySelector('[data-order-clear]')?.addEventListener('click',()=>{orderQuery='';page=1;orderNotice='';render()})
   panel.querySelector('[data-order-refresh]').onclick=()=>{orderNotice='';render()}
   wirePages(panel);panel.querySelectorAll('[data-order-open]').forEach(b=>b.onclick=()=>{if(salesOrderUid(b.dataset.orderOpen)){orderUid=b.dataset.orderOpen;orderNotice='';render()}})
  }catch(e){if(current()){if(e.status===404&&orderUid){orderUid=null;orderNotice=T('noAccess');render()}else failed(panel,e)}}
 }
 function workHeading(d){return `<h2>${E(d.job_number||d.number||'—')} · ${E(d.item_name)}</h2><p>${E(d.sku)}</p>`}
 function workRow(t,detail=false,held=false){
  const q=t.quantity,valid=q&&Number.isSafeInteger(q.quantity_minor)&&Number.isSafeInteger(t.completed_minor)&&Number.isInteger(q.precision)&&q.precision>=0&&q.precision<=3,actionable=detail&&valid&&Number.isSafeInteger(t.task_id)&&t.task_id>0&&Number.isSafeInteger(t.revision)&&t.revision>=0
  const label=Object.hasOwn(words[lang],t.state)?H(t.state):H('unavailable'),fmt=n=>valid?quantity(n,q.precision,q.unit):'—'
  return `<article class="desk-work-task" data-work-task="${E(t.task_id)}"><div class="desk-heading"><div><b>${E(t.title)}</b><p>${E(t.department_name||t.department_id||'')}</p></div><span class="desk-readonly">${label}</span></div>${valid?`<progress value="${E(t.completed_minor)}" max="${E(q.quantity_minor)}"></progress><div class="desk-work-count"><span>${H('done')}: <b>${fmt(t.completed_minor)} / ${fmt(q.quantity_minor)}</b></span><span>${H('remaining')}: <b>${fmt(t.remaining_minor)}</b></span></div>`:''}${t.planned_window?`<p>${H('planned')}: ${E(t.planned_window.local_start)} – ${E(t.planned_window.local_end)} (${E(t.planned_window.timezone)})</p>`:''}${actionable?`<div class="desk-work-actions">${!held&&t.state==='candidate'?`<button class="desk-primary" data-work-action="start">${H('start')}</button>`:''}${t.running===true?`<button class="desk-button" data-work-action="pause">${H('pause')}</button>`:''}</div>${!held&&t.running===true&&t.state==='running'&&Number.isSafeInteger(t.available_minor)&&t.available_minor>0?`<form class="desk-form desk-report" data-work-report><label>${H('quantity')} · ${H('available')}: ${fmt(t.available_minor)}<input name="amount" inputmode="decimal" type="text" autocomplete="off" maxlength="24" required></label><p>${H('reportHelp')}</p><button class="desk-primary" type="submit">${H('finish')}</button><p class="desk-error" role="alert" hidden></p></form>`:''}`:''}</article>`
 }
 async function renderWork(panel,n,current){
  const base='/api/custom-workspace/my-tasks'
  const heading=`<div class="desk-heading"><div><h1>${H('my-tasks')}</h1><p>${H('workIntro')}</p></div><button class="desk-button" data-work-refresh>${H('retry')}</button></div>`
  const notice=()=>workNotice?`<p class="desk-note" role="status">${E(workNotice)}</p>`:''
  try{
   if(workUid){
    const d=await request(base+'/'+encodeURIComponent(workUid));if(!current())return
    if(d.uid!==workUid||!Array.isArray(d.tasks))throw Error('Task mismatch')
    panel.innerHTML=`<button class="desk-button desk-work-back" data-work-back>← ${H('back')}</button>${heading}${notice()}<section class="desk-card">${workHeading(d)}${d.held?`<p class="desk-note">${H('heldHelp')}</p>`:''}${d.tasks.map(t=>workRow(t,true,d.held)).join('')}</section>`
    panel.querySelector('[data-work-back]').onclick=()=>{if(!busy){workUid=null;workNotice='';render()}}
    panel.querySelector('[data-work-refresh]').onclick=()=>{if(!busy){workNotice='';render()}}
    async function action(t,type,amount){
     if(busy||!current())return
     const bytes=crypto.getRandomValues(new Uint8Array(16)),request_id=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''),body={action:type,revision:t.revision,request_id,...(type==='finish'?{quantity_minor:amount}:{})}
     busy=true;const disabled=Array.from(root.querySelectorAll('button:not(:disabled),input:not(:disabled)'));disabled.forEach(el=>el.disabled=true)
     workNotice=''
     try{const response=await request(base+'/'+encodeURIComponent(workUid)+'/'+t.task_id,{method:'POST',body});if(response.execution?.uid!==workUid)throw Error('Unconfirmed action');workNotice=T('savedWork')}
     catch(e){if(e.status===401){unavailable();return}workNotice=T('actionUnknown')}
     finally{busy=false;disabled.forEach(el=>{if(el.isConnected)el.disabled=false});if(current())render()}
    }
    for(const box of panel.querySelectorAll('[data-work-task]')){
     const t=d.tasks.find(x=>String(x.task_id)===box.dataset.workTask)
     if(!t)continue
     box.querySelectorAll('[data-work-action]').forEach(b=>b.onclick=()=>action(t,b.dataset.workAction))
     const form=box.querySelector('[data-work-report]')
     if(form)form.onsubmit=e=>{e.preventDefault();const n=parseOutput(form.elements.amount.value,t.quantity.precision,t.available_minor),err=form.querySelector('[role=alert]');if(n===null){err.hidden=false;err.textContent=T('badQuantity');return}err.hidden=true;action(t,'finish',n)}
    }
    return
   }
   const d=await request(base+'?page='+page);if(!current())return
   if(!Array.isArray(d.rows))throw Error('Invalid tasks')
   page=allowedPage(d.page)
   panel.innerHTML=heading+notice()+(d.rows.length?d.rows.map(r=>`<section class="desk-card">${workHeading(r)}${r.unavailable?`<p>${H('unavailable')}</p>`:A(r.tasks).map(t=>workRow(t)).join('')}${uid(r.uid)?`<button class="desk-primary" data-work-open="${E(r.uid)}">${H('open')} →</button>`:''}</section>`).join(''):`<section class="desk-card"><p>${H('noTasks')}</p></section>`)+`<div class="desk-pager"><button class="desk-button" data-page="${page-1}" ${page<=1?'disabled':''}>${H('previous')}</button><span>${H('page')} ${page}</span><button class="desk-button" data-page="${page+1}" ${d.truncated!==true?'disabled':''}>${H('next')}</button></div>`
   panel.querySelector('[data-work-refresh]').onclick=()=>{workNotice='';render()};wirePages(panel)
   panel.querySelectorAll('[data-work-open]').forEach(b=>b.onclick=()=>{if(uid(b.dataset.workOpen)){workUid=b.dataset.workOpen;workNotice='';render()}})
  }catch(e){if(current()){if(e.status===404&&workUid){workUid=null;workNotice=T('noAccess');render()}else failed(panel,e)}}
 }
 function profileForm(panel,p,minimum){
  const hasAreas=sections().length>0,hiddenAreas=grantedSections(me?.capabilities).length>0
  panel.innerHTML=`<div class="desk-heading"><h1>${H('profile')}</h1></div>${!hasAreas?`<p class="desk-note">${H(hiddenAreas?'hiddenAreas':'noAreas')}</p>`:''}<div class="desk-profile-grid"><section class="desk-card"><h2>${H('profile')}</h2><p>${H('profileIntro')}</p><form data-personal class="desk-form"><label>${H('name')}<input name="name" maxlength="80" required value="${E(p.name)}"></label><label>${H('phone')}<input name="phone" type="tel" maxlength="40" value="${E(p.phone)}"></label><label>${H('contactEmail')}<input name="contact_email" type="email" maxlength="254" value="${E(p.contact_email)}"></label><label>${H('about')}<textarea name="about" maxlength="1000" rows="3">${E(p.about)}</textarea></label><label>${H('email')}<input readonly value="${E(p.email||me.member.email)}"></label><label>${H('role')}<input readonly value="${E(me.role_name||'')}"></label><div class="desk-form-actions"><button type="submit" class="desk-primary">${H('save')}</button><span role="status"></span></div></form></section>
   <section class="desk-card"><h2>${H('preferences')}</h2><form data-preferences class="desk-form"><label>${H('language')}<select name="language"><option value="ru"${lang==='ru'?' selected':''}>Русский</option><option value="en"${lang==='en'?' selected':''}>English</option></select></label><label>${H('theme')}<select name="theme">${['system','light','dark'].map(x=>`<option value="${x}"${x===theme?' selected':''}>${H(x)}</option>`).join('')}</select></label><div class="desk-form-actions"><button type="submit" class="desk-primary">${H('save')}</button><span role="status"></span></div></form>
   <hr><h2>${H('password')}</h2><p>${H('passwordHint')}</p><form data-password class="desk-form"><label>${H('currentPassword')}<input name="current_password" required type="password" autocomplete="current-password"></label><label>${H('newPassword')}<input name="new_password" required minlength="${minimum}" maxlength="256" type="password" autocomplete="new-password"></label><label>${H('repeat')}<input name="repeat" required minlength="${minimum}" maxlength="256" type="password" autocomplete="new-password"></label><div class="desk-form-actions"><button type="submit" class="desk-primary">${H('password')}</button><span role="status"></span></div></form></section></div>`
  const bind=(selector,fn)=>{const f=panel.querySelector(selector);f.onsubmit=async e=>{e.preventDefault();if(busy||!f.isConnected)return;const status=f.querySelector('[role=status]'),b=f.querySelector('button');busy=true;b.disabled=true;status.textContent=H('loading');try{await fn(f,Object.fromEntries(new FormData(f)),status)}catch(e){if(f.isConnected){status.textContent=e.code==='profile_password_wrong'?T('passwordError'):T('failed');status.classList.add('desk-error')}}finally{busy=false;if(f.isConnected)b.disabled=false}}}
  bind('[data-personal]',async(f,v,status)=>{const d=await request('/api/auth/profile',{method:'PATCH',body:{name:v.name.trim(),phone:v.phone,contact_email:v.contact_email,about:v.about}});if(d.profile?.email!==me.member.email)throw Error('Profile mismatch');profile=d.profile;root.querySelector('.desk-person strong').textContent=profile.name;status.textContent=T('saved');status.classList.remove('desk-error')})
  bind('[data-preferences]',async(f,v,status)=>{const d=await request('/api/auth/profile',{method:'PATCH',body:v});if(d.profile?.email!==me.member.email)throw Error('Profile mismatch');profile=d.profile;const previous=lang;theme=['light','dark','system'].includes(v.theme)?v.theme:'system';lang=v.language==='en'?'en':'ru';applyTheme();status.textContent=T('saved');if(lang!==previous){const personal=Object.fromEntries(new FormData(panel.querySelector('[data-personal]')));header();const target=root.querySelector('#desk-content');profileForm(target,profile,minimum);for(const [key,value] of Object.entries(personal)){const input=target.querySelector('[data-personal] [name='+key+']');if(input)input.value=value}}})
  bind('[data-password]',async(f,v,status)=>{if(v.new_password!==v.repeat){status.textContent=T('match');return}await request('/api/auth/password',{method:'POST',body:{current_password:v.current_password,new_password:v.new_password}});f.reset();status.textContent=T('saved');status.classList.remove('desk-error')})
 }
 async function renderProfile(panel,n){
  try{const d=await request('/api/auth/profile');if(n!==seq||!panel.isConnected)return;if(d.profile?.email!==me.member.email)throw Error('Profile mismatch');profile=d.profile;profileForm(panel,profile,Math.max(8,Number(d.min_password)||8))}
  catch(e){if(n===seq&&panel.isConnected)failed(panel,e)}
 }
 async function boot(){
  const n=++seq;root.innerHTML=`<div class="desk-signin" role="status">${H('loading')}</div>`
  try{const session=await request('/api/auth/me');if(n!==seq)return;if(!session.authed||session.role!=='custom'||session.workspace!=='/custom-workspace'||!session.member?.email){unavailable();return}me=session
   const d=await request('/api/auth/profile').catch(()=>null);if(n!==seq)return
   if(d?.profile?.email===me.member.email){profile=d.profile;lang=profile.language==='en'?'en':'ru';theme=['system','light','dark'].includes(profile.theme)?profile.theme:'system'}
   applyTheme();selected=deskLayout(me.capabilities,me.workspace_layout).startKey;page=1;cell=null;workUid=null;workNotice='';orderUid=null;orderQuery='';orderNotice='';header();render()
  }catch{if(n===seq)unavailable()}
 }
 boot()
}
if(typeof document!=='undefined'){const root=document.getElementById('custom-desk');if(root)mountDesk(root)}
