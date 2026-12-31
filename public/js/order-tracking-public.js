// The capability stays in the fragment and this closure. The read-only status
// endpoint receives it only in a same-origin POST body; no query, storage,
// analytics, automatic forwarding or third-party resources.
;(()=>{
  let language=document.documentElement.lang==='en'?'en':'ru',data=null,messageKey='loading',busy=false
  const copy={
    en:{eyebrow:'Production status',title:'Order status',language:'Language',loading:'Loading status…',unavailable:'Order status unavailable. Ask the shop for a new link.',current:'Current stage',phases:'Production phases',phaseNote:'Only the current stage is highlighted. Other phases are not marked as completed.',history:'Status history',historyNote:'Recorded changes for this link, most recent first. Times are shown in your device’s local time.',empty:'No status history has been recorded for this link yet. Only the current status is shown, when confirmed.',truncated:'Showing the 50 most recent records.',refresh:'Refresh status',disclaimer:'This link shows production status only. It is not proof of collection or delivery.',order:'Order ',suffixHint:'For order lookup, say the last 4 characters',received:'Received',preparation:'Preparation',production:'In production',quality:'Quality control',logistics:'Preparing handover',completed:'Production complete',unknown:'Status not confirmed',unknownNote:'The current stage has not been confirmed. Contact the shop.',knownNote:'Recorded production stage, not a delivery or completion forecast.',observed:'Status observed when the link was issued',changed:'Recorded status change',workTitle:'Recorded work events',workNote:'First recorded work events since this link was issued. They may refer only to part of the order and do not establish readiness of the whole order. Dates are as recorded (UTC).',workEmpty:'No new work event has been recorded for this link yet. This does not mean work has not started.',work_started:'Work start recorded',work_reported:'Work output recorded'},
    ru:{eyebrow:'Ход производства',title:'Статус заказа',language:'Язык',loading:'Загружаем статус…',unavailable:'Статус недоступен. Запросите новую ссылку у организации.',current:'Текущий этап',phases:'Этапы производства',phaseNote:'Выделен только текущий этап. Остальные этапы не отмечаются как выполненные.',history:'История статуса',historyNote:'Зафиксированные изменения по этой ссылке, сначала последние. Время указано по вашему устройству.',empty:'По этой ссылке история пока не записана. Отображается текущий статус, если он подтверждён.',truncated:'Показаны 50 последних записей.',refresh:'Обновить статус',disclaimer:'Ссылка показывает только ход производства. Она не подтверждает право на получение заказа или факт доставки.',order:'Заказ ',suffixHint:'Для поиска назовите последние 4 символа',received:'Принят',preparation:'Подготовка',production:'В производстве',quality:'Контроль качества',logistics:'Подготовка к передаче',completed:'Производство завершено',unknown:'Статус уточняется',unknownNote:'Текущий этап не подтверждён. Уточните статус в организации.',knownNote:'Зафиксированный этап производства, а не прогноз доставки или завершения.',observed:'Статус зафиксирован при выдаче ссылки',changed:'Зафиксировано изменение статуса',workTitle:'Записи о ходе работ',workNote:'Первые записанные события работы после выдачи этой ссылки. Они могут относиться только к части заказа и не подтверждают готовность заказа целиком. Даты приведены по времени записи (UTC).',workEmpty:'По этой ссылке пока нет новых записей о ходе работ. Это не означает, что работа не началась.',work_started:'Зафиксировано начало работы',work_reported:'Зафиксирован результат работы'}
  }
  const stages=['received','preparation','production','quality','logistics','completed'],validStages=new Set([...stages,'unknown'])
  const $=id=>document.getElementById(id),T=k=>copy[language][k]
  const message=$('tracking-message'),detail=$('tracking-detail'),refresh=$('tracking-refresh')
  const historyList=$('tracking-history-list'),historyEmpty=$('tracking-history-empty'),historyTruncated=$('tracking-history-truncated'),work=$('tracking-work'),workList=$('tracking-work-list'),workEmpty=$('tracking-work-empty')
  // Only an exact canonical route and one explicit tenant parameter are allowed.
  // Never resend an extra query parameter (e.g. a mistakenly pasted bearer).
  const rootCode=()=>/^\/(E(?:[0-9A-HJKMNP-TV-Z]{22}|[0-9A-HJKMNP-TV-Z]{31}[048CGMRW]))$/.exec(location.pathname)?.[1]??null
  const readCapability=()=>rootCode()|| (/^#k=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1]??null)
  const readEndpoint=()=>{if(rootCode()&&!location.search&&!location.hash)return '/p/order-code';const tenant=/^\?s=([a-z0-9][a-z0-9-]{0,80})$/.exec(location.search),route=/^\/p\/(?:o|order-status\/[a-f0-9]{32})$/.test(location.pathname);return route&&tenant?location.pathname+'?s='+tenant[1]:null}
  // Reissuing keeps the durable public path and changes only the fragment.
  // Same-tab navigation therefore must invalidate the old read without relying on a page reload.
  let capability=readCapability(),endpoint=readEndpoint(),readSeq=0
  function localize(){
    document.documentElement.lang=language;document.title=T('title')
    for(const node of document.querySelectorAll('[data-track]'))node.textContent=T(node.dataset.track)
    for(const button of document.querySelectorAll('[data-tracking-lang]'))button.setAttribute('aria-pressed',String(button.dataset.trackingLang===language))
    document.querySelector('.tracking-language').setAttribute('aria-label',T('language'))
    $('tracking-stages').setAttribute('aria-label',T('phases'))
    document.querySelector('.tracking-phases').setAttribute('aria-label',T('phases'))
    message.textContent=T(messageKey)
    const staff=$('tracking-staff-link'),staffLink=$('tracking-staff-open'),code=rootCode()
    if(staff&&staffLink){staff.hidden=!code;staffLink.textContent=language==='ru'?'Открыть в ЭСКИЗ (для сотрудника)':'Open in Eskiz (employee)';if(code)staffLink.href='/#/lookup?code='+code}

    if(data)render()
  }
  function displayDate(at){
    const value=new Date(at.replace(' ','T')+'Z')
    if(!Number.isFinite(value.getTime()))return null
    return {iso:value.toISOString(),label:new Intl.DateTimeFormat(language==='ru'?'ru-RU':'en-GB',{dateStyle:'medium',timeStyle:'short'}).format(value)}
  }
  function displayDay(day){
    if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return null
    const date=new Date(day+'T00:00:00Z')
    if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day)return null
    return new Intl.DateTimeFormat(language==='ru'?'ru-RU':'en-GB',{dateStyle:'medium',timeZone:'UTC'}).format(date)
  }
  function renderWork(){
    work.hidden=data.work_activity===null;workList.replaceChildren();workEmpty.hidden=true
    if(!data.work_activity)return
    for(const row of data.work_activity.events){const item=document.createElement('li'),label=document.createElement('strong'),when=document.createElement('time');item.className='tracking-record';label.textContent=T(row.kind);when.textContent=displayDay(row.day);when.dateTime=row.day;item.append(label,when);workList.append(item)}
    workEmpty.hidden=data.work_activity.events.length>0;workEmpty.textContent=T('workEmpty')
  }
  function render(){
    const number=$('tracking-number'),hint=$('tracking-short-hint')
    number.textContent=T('order')
    if(rootCode()&&data.number===rootCode()){
      const code=data.number,groups=[],first=code.length%4
      if(first)groups.push(code.slice(0,first))
      for(let i=first;i<code.length;i+=4)groups.push(code.slice(i,i+4))
      const last=document.createElement('strong');last.className='tracking-suffix';last.textContent=groups.pop()
      number.append(document.createTextNode(groups.join(' ')+' '),last);hint.textContent=T('suffixHint');hint.hidden=false
    }else{number.append(document.createTextNode(data.number));hint.hidden=true;hint.textContent=''}

    const known=data.stage!=='unknown'
    $('tracking-state').textContent=T(data.stage)
    $('tracking-state-note').textContent=T(known?'knownNote':'unknownNote')
    detail.classList.toggle('tracking-unknown',!known)
    const phaseList=$('tracking-stages');phaseList.replaceChildren()
    for(const key of stages){
      const step=document.createElement('li'),label=document.createElement('span');label.textContent=T(key)
      if(key===data.stage){step.className='now';step.setAttribute('aria-current','step')}
      step.append(label);phaseList.append(step)
    }
    historyList.replaceChildren()
    for(const row of data.history){
      const item=document.createElement('li'),label=document.createElement('strong'),kind=document.createElement('p'),when=document.createElement('time')
      item.className='tracking-record';if(row.stage==='unknown')item.classList.add('unknown')
      label.textContent=T(row.stage);kind.textContent=T(row.kind)
      const displayed=displayDate(row.at);when.textContent=displayed.label;when.dateTime=displayed.iso
      item.append(label,kind,when);historyList.append(item)
    }
    historyEmpty.hidden=data.history.length>0;historyEmpty.textContent=T('empty')
    historyTruncated.hidden=!data.history_truncated;historyTruncated.textContent=T('truncated')
    renderWork();detail.hidden=false;message.hidden=true
  }
  function parse(result){
    if(!result||typeof result.number!=='string'||!result.number.trim()||result.number.length>200||!validStages.has(result.stage))return null
    // Servers prior to this additive feature had no history. Never invent
    // pre-link milestones or dates when the field is missing.
    const history=Array.isArray(result.history)?result.history:[]
    if(history.length>50||history.some(row=>!row||!['observed','changed'].includes(row.kind)||!validStages.has(row.stage)||typeof row.at!=='string'||!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.at)||!displayDate(row.at)))return null
    let work_activity=null
    if(Object.hasOwn(result,'work_activity')){const rows=result.work_activity?.events;if(!Array.isArray(rows)||rows.length>2||rows.some(row=>!row||!['work_started','work_reported'].includes(row.kind)||!displayDay(row.day))||new Set(rows.map(r=>r.kind)).size!==rows.length)return null;work_activity={events:rows.map(r=>({kind:r.kind,day:r.day}))}}
    return {number:result.number,stage:result.stage,history,history_truncated:result.history_truncated===true,work_activity}
  }
  function clear(){
    data=null;detail.hidden=true;message.hidden=false
    $('tracking-number').textContent='';$('tracking-short-hint').hidden=true;$('tracking-short-hint').textContent='';$('tracking-state').textContent='';$('tracking-state-note').textContent=''
    $('tracking-stages').replaceChildren();historyList.replaceChildren();historyEmpty.hidden=true;historyTruncated.hidden=true;work.hidden=true;workList.replaceChildren();workEmpty.hidden=true
  }
  function fail(){clear();messageKey='unavailable';message.textContent=T(messageKey)}
  async function load(){
    const nextKey=readCapability(),nextPath=readEndpoint()
    if(nextKey!==capability||nextPath!==endpoint){capability=nextKey;endpoint=nextPath;readSeq++;busy=false}
    if(busy)return
    if(!endpoint||!capability){fail();refresh.disabled=true;return}
    const ticket=++readSeq,key=capability,path=endpoint,current=()=>ticket===readSeq&&key===readCapability()&&path===readEndpoint()
    busy=true;refresh.disabled=true;clear();messageKey='loading';message.textContent=T(messageKey)
    try{
      const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(path==='/p/order-code'?{code:key}:{k:key}),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'})
      if(!current())return
      if(!response.ok)return fail()
      const result=await response.json();if(!current())return
      data=parse(result);if(!data)return fail()
      render()
    }catch{if(current())fail()}
    finally{if(current()){busy=false;refresh.disabled=false}}
  }
  for(const button of document.querySelectorAll('[data-tracking-lang]'))button.onclick=()=>{language=button.dataset.trackingLang==='en'?'en':'ru';localize()}
  refresh.onclick=load
  window.addEventListener('hashchange',load)
  localize();load()
})()
