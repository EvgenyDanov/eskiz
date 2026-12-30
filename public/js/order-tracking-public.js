// A fragment is never part of a network URL. The read-only status endpoint receives the
// capability in a same-origin POST body; nothing is put in storage, a query string, or analytics.
;(async()=>{
  const ru=document.documentElement.lang!=='en',T=(en,ruText)=>ru?ruText:en
  const message=document.getElementById('tracking-message'),detail=document.getElementById('tracking-detail')
  const fail=()=>{message.hidden=false;message.textContent=T('Order status unavailable. Ask the shop for a new link.','Статус недоступен. Запросите новую ссылку у организации.');detail.hidden=true}
  const labels={received:T('Received','Принят'),preparation:T('Preparation','Подготовка'),production:T('In production','В производстве'),quality:T('Quality control','Контроль качества'),logistics:T('Preparing handover','Подготовка к передаче'),completed:T('Production complete','Производство завершено')}
  try {
    const k=new URLSearchParams(location.hash.slice(1)).get('k')
    if(!k||!/^[A-Za-z0-9_-]{43}$/.test(k))return fail()
    const response=await fetch(location.pathname+location.search,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({k}),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'})
    if(!response.ok)return fail()
    const data=await response.json()
    if(typeof data.number!=='string')return fail()
    document.getElementById('tracking-number').textContent=T('Order ','Заказ ')+data.number
    const stages=document.getElementById('tracking-stages'),state=document.getElementById('tracking-state')
    if(Object.hasOwn(labels,data.stage)){
      // These phases are not historical completion evidence. Display only the current known phase;
      // do not mark skipped prerequisites as completed based on a later board column.
      for(const [key,name] of Object.entries(labels)){
        const step=document.createElement('li'),label=document.createElement('span');label.textContent=name
        if(key===data.stage){step.className='now';step.setAttribute('aria-current','step')}
        step.append(label);stages.append(step)
      }
      state.textContent=T('Current stage: ','Текущий этап: ')+labels[data.stage]
    }else state.textContent=T('The current stage has not been confirmed. Contact the shop.','Текущий этап не подтверждён. Уточните статус в организации.')
    message.hidden=true;detail.hidden=false
  }catch{fail()}
})()
