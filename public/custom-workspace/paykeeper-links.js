// One order-level payment link panel, shared by the ordinary and restricted
// workspaces. Amount, order association, permissions and provider state are
// determined by the authenticated server. No payment information is inferred
// from a customer redirect or a browser query string.
export const paykeeperWords={
 ru:{
  title:'Оплата через PayKeeper',loading:'Проверяем платёжную ссылку…',ready:'Ссылка ещё не создана',invoice_unavailable:'Ссылка недоступна',pending:'Создаётся / требуется сверка',unknown:'Оплата не подтверждена',awaiting_payment:'Ожидает оплаты',paid:'Оплачено по данным PayKeeper',expired:'Срок ссылки истёк',refunded:'Платёж возвращён',partial_refund:'Частичный возврат',
  source:'Счёт',amount:'Сумма ссылки',checked:'Последняя проверка PayKeeper',notChecked:'Ещё не проверено',refresh:'Проверить оплату',reload:'Обновить данные',copy:'Скопировать ссылку',link:'Платёжная ссылка',copied:'Ссылка скопирована',manualCopy:'Не удалось скопировать автоматически. Ссылка выделена для ручного копирования.',create:'Создать платёжную ссылку',confirm:'Подтверждаю счёт и сумму для создания ссылки в PayKeeper.',
  unavailable:'Для создания ссылки нужен один проверенный прямой счёт заказа в рублях. Проверьте сумму, состояние счёта и реквизиты.',withheld:'Ссылка больше не доступна для копирования: изменились данные счёта или оплаты. Ранее переданная ссылка может оставаться доступной на стороне PayKeeper; нужна сверка.',unknownHelp:'Не создавайте и не отправляйте другую ссылку до сверки. Возможно, запрос уже был принят PayKeeper.',expiredHelp:'Срок истёк. Для новой ссылки необходимо уточнить состояние счёта у ответственного.',disabledHelp:'Модуль отключён. Ранее созданная ссылка может оставаться доступной в PayKeeper. Показаны сохранённые результаты проверки; проверку может выполнить владелец, если конфигурация сохранена.',providerNote:'Статус относится к этой ссылке в PayKeeper, а не к банковской выписке. Проведение оплаты в ЭСКИЗ не выполняется автоматически.',failed:'Не удалось получить подтверждённое состояние. Проверьте ещё раз; не дублируйте ссылку.',refreshFailed:'Проверка не подтверждена. Не считайте ссылку оплаченной или неоплаченной без сверки.',created:'Ссылка создана. Скопируйте её и передайте клиенту самостоятельно.',
 },
 en:{
  title:'PayKeeper payment',loading:'Checking payment link…',ready:'No link created yet',invoice_unavailable:'Link unavailable',pending:'Creating / review required',unknown:'Payment not verified',awaiting_payment:'Awaiting payment',paid:'Paid according to PayKeeper',expired:'Link expired',refunded:'Payment refunded',partial_refund:'Partially refunded',
  source:'Invoice',amount:'Link amount',checked:'Last PayKeeper check',notChecked:'Not checked yet',refresh:'Check payment',reload:'Refresh data',copy:'Copy payment link',link:'Payment link',copied:'Link copied',manualCopy:'Automatic copying failed. The link is selected for manual copying.',create:'Create payment link',confirm:'I confirm the invoice and the amount for creating a PayKeeper link.',
  unavailable:'One verified direct RUB invoice linked to this order is required. Review the invoice amount, state and details.',withheld:'This link cannot be copied: invoice or payment details changed. An earlier shared link may still be payable in PayKeeper; reconciliation is required.',unknownHelp:'Do not create or send another link before reconciliation. PayKeeper may have accepted the previous request.',expiredHelp:'The link expired. Ask the responsible person to review the invoice before issuing another link.',disabledHelp:'The module is disabled. Previously issued links may still be payable in PayKeeper. Last recorded verification is shown; the owner may verify if configuration is retained.',providerNote:'The status belongs to this PayKeeper link, not a bank statement. Payment is not automatically posted to ESKIZ.',failed:'Could not obtain a verified state. Check again; do not duplicate the link.',refreshFailed:'The check was not verified. Do not treat the link as paid or unpaid without reconciliation.',created:'Link created. Copy it and send it to the customer yourself.'
 }
}
const E=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[x])
const states=new Set(['ready','invoice_unavailable','pending','unknown','awaiting_payment','paid','expired','refunded','partial_refund'])
const hostPattern=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.server\.paykeeper\.ru$/
export function validPaykeeperUrl(value,{origin=false}={}){
 if(typeof value!=='string'||value.length>240)return false
 try{const u=new URL(value);return u.protocol==='https:'&&hostPattern.test(u.hostname)&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&(origin?u.pathname==='/':/^\/bill\/[0-9]{1,64}\/?$/.test(u.pathname))&&u.href===(origin&&!value.endsWith('/')?value+'/':value)}
 catch{return false}
}
const moneyOk=n=>Number.isSafeInteger(n)&&n>0
const proofOk=p=>typeof p==='string'&&/^[a-f0-9]{64}$/.test(p)
export function validatePaykeeperProjection(d){
 if(typeof d?.enabled!=='boolean')return false
 if(d.enabled===false&&!d.history)return true
 if(!states.has(d.state))return false
 if((d.history||d.state==='ready'||d.state==='awaiting_payment'||['paid','refunded','partial_refund','expired'].includes(d.state))&&(!moneyOk(d.total_minor)||d.currency!=='RUB'||typeof d.invoice_number!=='string'||!d.invoice_number))return false
 if(d.state==='ready'&&(!d.enabled||!proofOk(d.proof)))return false
 if(d.link!=null&&(d.state!=='awaiting_payment'||!d.enabled||d.link_withheld===true||!validPaykeeperUrl(d.link)))return false
 if(d.state==='awaiting_payment'&&d.enabled&&!validPaykeeperUrl(d.link)&&d.link_withheld!==true)return false
 return true
}
function stampText(value,locale){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value))return null
 const s=value.replace(' ','T'),dt=new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(s)?s:s+'Z')
 if(!Number.isFinite(dt.valueOf()))return null
 return new Intl.DateTimeFormat(locale,{dateStyle:'short',timeStyle:'short',hourCycle:'h23'}).format(dt)
}
const activeMounts=new WeakMap()
export async function mountPaykeeperLinks(root,{request,endpoint,current,language='ru',desk=false,onDenied=null,pollMs=30000}){
 if(!root||!current())return
 const mount=Symbol('PayKeeper mount');activeMounts.set(root,mount)
 root.classList.add('pk-link-panel')
 const lang=language==='en'?'en':'ru',w=paykeeperWords[lang],H=k=>E(w[k]),locale=lang==='ru'?'ru-RU':'en-GB'
 const buttons=desk?'desk-button':'btn ghost',primary=desk?'desk-primary':'btn primary',actions=desk?'desk-form-actions':'ow-action-grid',note=desk?'desk-note':'ow-muted'
 const alive=()=>current()&&root.isConnected&&activeMounts.get(root)===mount
 const visible=()=>alive()&&!document.hidden&&root.getClientRects().length>0
 const nf=new Intl.NumberFormat(locale,{style:'currency',currency:'RUB'})
 let data=null,busy=false,timer=null,autoChecks=0,lastAutoCheck=0,known=false
 const stop=()=>{clearTimeout(timer);timer=null}
 const head=()=>`<div class="${desk?'desk-heading':'ow-card-head'}"><${desk?'h2':'h3'}>${H('title')}</${desk?'h2':'h3'}></div>`
 const hide=()=>{root.hidden=true;root.style.display='none';root.innerHTML='';stop()}
 const show=()=>{root.hidden=false;root.style.removeProperty('display')}
 const controls=b=>root.querySelectorAll('button,input').forEach(x=>x.disabled=b)
 const toggleCreate=()=>{const form=root.querySelector('[data-pk-create]');if(form)form.querySelector('[type=submit]').disabled=busy||!form.elements.confirmed.checked}
 const schedule=()=>{
  stop();if(!alive()||data?.enabled!==true||!['pending','unknown','awaiting_payment','paid','partial_refund'].includes(data.state))return
  timer=setTimeout(()=>{if(!alive())return;if(visible()&&!busy)load({quiet:true});else schedule()},pollMs)
 }
 function fail(e,afterAction=false){
  if(!alive())return
  if([401,403,404].includes(e?.status)){hide();onDenied?.(e);return}
  // A disabled or previously absent module should not clutter every ordinary
  // order if the endpoint is unavailable. Once seen, remove actionable data
  // until a successful check rather than letting an old link be copied.
  if(!known&&!afterAction){hide();return}
  stop();data=null;show()
  root.innerHTML=head()+`<p role="alert">${H(afterAction?'refreshFailed':'failed')}</p><button class="${buttons}" data-pk-reload type="button">${H('reload')}</button>`
  root.querySelector('[data-pk-reload]').onclick=()=>load()
 }
 function paint(notice=''){
  if(!alive())return
  if(!data.enabled&&!data.history){hide();return}
  known=true;show()
  const tone=data.state==='paid'?'ow-good':['refunded','expired'].includes(data.state)?'ow-bad':['pending','unknown','awaiting_payment','partial_refund'].includes(data.state)?'ow-warn':'ow-neutral'
  const stamp=stampText(data.checked_at,locale)
  const amount=moneyOk(data.total_minor)&&data.currency==='RUB'?nf.format(data.total_minor/100):null
  const canCreate=data.enabled&&data.state==='ready',canRefresh=data.refresh_available===true
  const hasLink=data.enabled&&data.state==='awaiting_payment'&&data.link_withheld!==true&&validPaykeeperUrl(data.link)
  root.innerHTML=head()+`<div class="${actions}" role="status" aria-live="polite"><strong class="${desk?'desk-note':'ow-pill '+tone}" data-pk-state="${E(data.state)}">${H(data.state)}</strong>${amount?`<strong>${E(amount)}</strong>`:''}</div>${data.invoice_number?`<p>${H('source')}: <b>${E(data.invoice_number)}</b></p>`:''}${!data.enabled?`<p class="${note}">${H('disabledHelp')}</p>`:''}
    ${data.link_withheld===true?`<p class="${note}">${H('withheld')}</p>`:''}
    ${data.state==='invoice_unavailable'?`<p class="${note}">${H('unavailable')}</p>`:''}
    ${data.enabled&&['pending','unknown'].includes(data.state)?`<p class="${note}">${H('unknownHelp')}</p>`:''}
    ${data.enabled&&data.state==='expired'?`<p class="${note}">${H('expiredHelp')}</p>`:''}
    ${canCreate?`<form class="${desk?'desk-form':'ow-list'}" data-pk-create><label class="${desk?'desk-price-confirm':'pk-confirm'}"><input type="checkbox" name="confirmed" required> ${H('confirm')}</label><div class="${actions}"><button type="submit" class="${primary}" disabled>${H('create')}</button></div></form>`:''}
    ${hasLink?`<div class="${desk?'desk-form':'ow-list pk-link-copy'}"><label for="pk-order-link">${H('link')}</label><div class="pk-link-control"><input id="pk-order-link" class="${desk?'':'input'}" type="text" readonly value="${E(data.link)}" aria-label="${H('link')}"><div class="${actions}"><button type="button" class="${primary}" data-pk-copy>${H('copy')}</button>${canRefresh?`<button type="button" class="${buttons}" data-pk-refresh>${H('refresh')}</button>`:''}</div></div></div>`:''}
    ${canRefresh&&!hasLink?`<div class="${actions}"><button type="button" class="${buttons}" data-pk-refresh>${H('refresh')}</button></div>`:''}
    ${!canRefresh&&data.enabled&&!canCreate?`<div class="${actions}"><button type="button" class="${buttons}" data-pk-reload>${H('reload')}</button></div>`:''}
    <p class="pk-link-meta ${desk?'':'ow-muted'}">${H('checked')}: ${stamp?E(stamp):H('notChecked')}</p><p class="pk-link-meta ${desk?'':'ow-muted'}">${H('providerNote')}</p><p role="status" aria-live="polite" data-pk-notice${notice?'':' hidden'}>${E(notice)}</p>`
  const form=root.querySelector('[data-pk-create]');if(form){form.onchange=toggleCreate;form.onsubmit=e=>{e.preventDefault();if(!busy&&form.elements.confirmed.checked&&alive())act({action:'create',proof:data.proof,confirmed:true})}}
  root.querySelector('[data-pk-refresh]')?.addEventListener('click',()=>act({action:'refresh'}))
  root.querySelector('[data-pk-reload]')?.addEventListener('click',()=>load())
  root.querySelector('[data-pk-copy]')?.addEventListener('click',async()=>{
   if(!alive()||busy||!hasLink)return
   const value=data.link;busy=true;stop();controls(true)
   try{
    // Re-check local authorization, exact invoice eligibility and the stored
    // provider observation before copying a URL shown earlier in this view.
    const next=await request(endpoint);if(!alive())return
    if(!validatePaykeeperProjection(next))throw Error('Invalid PayKeeper projection')
    data=next;busy=false;paint()
    if(!data.enabled||data.state!=='awaiting_payment'||data.link_withheld||data.link!==value)return
    let copied=false
    try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);copied=true}}catch{}
    if(!copied&&alive()){
     const input=root.querySelector('#pk-order-link');if(input){input.focus();input.select();input.setSelectionRange(0,input.value.length);try{copied=document.execCommand('copy')}catch{}}
    }
    const msg=root.querySelector('[data-pk-notice]');if(alive()&&msg){msg.hidden=false;msg.textContent=w[copied?'copied':'manualCopy']}
   }catch(e){if(alive())fail(e,true)}finally{busy=false}
  })
  schedule()
 }
 async function load({quiet=false}={}){
  if(!alive()||busy)return
  busy=true;stop();if(!quiet&&known){controls(true)}
  try{
   const next=await request(endpoint);if(!alive())return
   if(!validatePaykeeperProjection(next))throw Error('Invalid PayKeeper projection')
   const unchanged=quiet&&data&&JSON.stringify(data)===JSON.stringify(next)
   data=next;busy=false;if(!unchanged)paint();else schedule()
   // Check the authenticated provider on open, then at most five further
   // checks separated by a minute for a still-pending visible order.
   // The intervening 30-second local polling observes saved webhook
   // results without adding remote traffic. Manual check remains possible.
   if(data.enabled&&data.refresh_available===true&&visible()&&autoChecks<6&&(autoChecks===0||['awaiting_payment','unknown','pending'].includes(data.state)&&Date.now()-lastAutoCheck>=60000)){autoChecks++;lastAutoCheck=Date.now();await act({action:'refresh'})}
  }catch(e){if(alive())fail(e)}finally{busy=false}
 }
 async function act(body){
  if(!alive()||busy)return
  busy=true;stop();controls(true)
  const message=root.querySelector('[data-pk-notice]');if(message){message.hidden=false;message.textContent=w.loading}
  try{
   const next=await request(endpoint,{method:'POST',body});if(!alive())return
   if(!validatePaykeeperProjection(next))throw Error('Invalid PayKeeper result')
   data=next;busy=false;paint(body.action==='create'&&next.state==='awaiting_payment'?w.created:'')
  }catch(e){if(alive())fail(e,true)}finally{busy=false}
 }
 await load()
}
