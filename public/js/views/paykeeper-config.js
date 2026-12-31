import {api,esc,confirmModal,toast} from '../core.js'
const words={
 ru:{
  loading:'Загрузка настроек…',unavailable:'Не удалось загрузить настройки подключения.',legacy:'Подключение было настроено администратором сервера. Для безопасности прежних установок эти реквизиты доступны только для чтения; не дублируйте их в новой форме.',secure:'Для ввода реквизитов откройте ЭСКИЗ через HTTPS (или непосредственно на этом компьютере по localhost). Не передавайте пароли по незащищённой локальной сети.',locked:'Сохранённые реквизиты не удалось расшифровать. Отключите модуль и заново введите исходные реквизиты; история платежей сохраняется.',key:'Безопасное хранилище недоступно. Не передавайте здесь пароли.',disableFirst:'Перед изменением реквизитов отключите PayKeeper. Существующие внешние ссылки не отменяются.',origin:'Адрес кабинета PayKeeper',user:'Логин API',password:'Пароль API',secret:'Секретное слово уведомлений (необязательно)',current:'Ваш текущий пароль в ЭСКИЗ',fiscal:'Я проверил, что счёт выставляется в рублях, а PayKeeper корректно формирует чек для данного способа оплаты без передачи ЭСКИЗ перечня товаров.',fiscalHelp:'Если ваша касса требует детализированные товарные строки или другие реквизиты, не подключайте модуль до настройки совместимой схемы.',stored:'Реквизиты сохранены. Логин, пароль и секрет не показываются; при изменении введите их заново.',notStored:'Реквизиты ещё не сохранены.',webhookOn:'Уведомления: секрет сохранён.',webhookOff:'Уведомления: выключены.',webhook:'В кабинете PayKeeper укажите публичный HTTPS-адрес ЭСКИЗ с путём /paykeeper/notify и то же секретное слово. Без уведомлений доступна ручная проверка оплаты.',callback:'Адрес для уведомлений',docs:'Документация PayKeeper',save:'Сохранить реквизиты',saving:'Сохранение…',saved:'Реквизиты сохранены. Теперь проверьте подключение и подключите модуль отдельно.',clear:'Удалить реквизиты',clearTitle:'Удалить реквизиты подключения?',clearConfirm:'Реквизиты будут удалены из ЭСКИЗ. Уже выданные ссылки и история сохранятся; проверка оплаты станет недоступна до повторной настройки.',cleared:'Реквизиты удалены; история сохранена.',passwordWrong:'Текущий пароль ЭСКИЗ неверен.',invalid:'Проверьте адрес кабинета, реквизиты и подтверждение кассы. Секретное слово должно содержать не менее 24 символов.',stale:'Настройки изменились. Обновите страницу и повторите.',busy:'Подождите завершения текущего запроса или попробуйте позже.',merchant:'Есть история ссылок другого кабинета. Используйте первоначальный адрес и логин; смена кабинета требует отдельной сверки.',failure:'Не удалось сохранить реквизиты. Введите их заново и проверьте подключение.'
 },
 en:{
  loading:'Loading connection settings…',unavailable:'Connection settings could not be loaded.',legacy:'This connection was configured by the server administrator. For safety on older installations these credentials are read-only; do not duplicate them in a new form.',secure:'Open ESKIZ over HTTPS (or directly on this computer using localhost) to enter credentials. Do not send passwords over an unprotected local network.',locked:'Saved credentials could not be decrypted. Disable the module and enter the original credentials again; payment history is retained.',key:'Secure storage is unavailable. Do not submit passwords here.',disableFirst:'Disable PayKeeper before changing credentials. Existing external links are not revoked.',origin:'PayKeeper account URL',user:'API login',password:'API password',secret:'Notification secret (optional)',current:'Your current ESKIZ password',fiscal:'I verified that the account uses RUB and PayKeeper issues the correct receipt for this payment method without ESKIZ supplying an itemized cart.',fiscalHelp:'If your cash register requires itemized goods or other fields, do not connect the module until a compatible scheme is available.',stored:'Credentials are saved. The login, password and secret are never displayed; enter them again when changing settings.',notStored:'No credentials are saved.',webhookOn:'Notifications: secret saved.',webhookOff:'Notifications: disabled.',webhook:'In PayKeeper, specify your public ESKIZ HTTPS URL ending in /paykeeper/notify and the same secret. Manual payment checks work without notifications.',callback:'Notification URL',docs:'PayKeeper documentation',save:'Save credentials',saving:'Saving…',saved:'Credentials saved. Test the connection and connect the module separately.',clear:'Remove credentials',clearTitle:'Remove connection credentials?',clearConfirm:'Credentials will be removed from ESKIZ. Previous external links and history remain; payment checks are unavailable until credentials are configured again.',cleared:'Credentials removed; history retained.',passwordWrong:'Current ESKIZ password is incorrect.',invalid:'Check the account URL, credentials and receipt confirmation. A notification secret must be at least 24 characters.',stale:'Settings changed. Refresh the page and try again.',busy:'Wait for the current request to finish or try again later.',merchant:'Payment link history belongs to another account. Use the original URL and login; switching accounts requires separate reconciliation.',failure:'Could not save credentials. Enter the credentials again and check the connection.'
 }
}
export async function renderPaykeeperConfig(root,{current,reload}){
 const w=words[document.documentElement.lang==='en'?'en':'ru'],H=k=>esc(w[k])
 root.innerHTML=`<p class="dim" role="status">${H('loading')}</p>`
 let p
 try{p=await api.get('/api/modules/paykeeper/config')}catch{if(current())root.innerHTML=`<p role="alert">${H('unavailable')}</p>`;return}
 if(!current())return
 if(!p||typeof p.revision!=='number'||typeof p.editable!=='boolean'||typeof p.secure!=='boolean'){root.innerHTML=`<p role="alert">${H('unavailable')}</p>`;return}
 const note=p.source==='legacy'?'legacy':!p.secure?'secure':!p.editable?'key':p.module_enabled?'disableFirst':null
 const disabled=!!note
 const callback=location.protocol==='https:'?`${location.origin}/paykeeper/notify`:null
 root.innerHTML=`<div class="stack" style="min-width:0;overflow-wrap:anywhere">
  <p class="dim">${H(p.configured?'stored':'notStored')}</p>
  ${p.locked?`<p role="alert">${H('locked')}</p>`:''}
  ${p.configured?`<p class="dim">${H(p.webhook_configured?'webhookOn':'webhookOff')}</p>`:''}
  ${note?`<p role="status">${H(note)}</p>`:''}
  ${!disabled?`<form class="stack" data-paykeeper-config-form autocomplete="off">
    <label class="field">${H('origin')}<input class="input" type="url" name="merchant_origin" placeholder="https://shop.server.paykeeper.ru" value="${esc(p.origin||'')}" required maxlength="250" spellcheck="false"></label>
    <label class="field">${H('user')}<input class="input" type="text" name="merchant_login" autocomplete="off" required maxlength="200" spellcheck="false"></label>
    <label class="field">${H('password')}<input class="input" type="password" name="merchant_password" autocomplete="new-password" required maxlength="500"></label>
    <label class="field">${H('secret')}<input class="input" type="password" name="notification_secret" autocomplete="new-password" minlength="24" maxlength="500"></label>
    <label class="row" style="align-items:flex-start;gap:8px;"><input type="checkbox" name="fiscal" required><span>${H('fiscal')}</span></label>
    <small class="dim">${H('fiscalHelp')}</small>
    <label class="field">${H('current')}<input class="input" type="password" name="current_password" autocomplete="current-password" required maxlength="256"></label>
    <div class="row" style="flex-wrap:wrap;gap:8px;"><button type="submit" class="btn primary" data-paykeeper-config-save>${H('save')}</button>${p.revision>0&&(p.configured||p.locked)?`<button type="button" class="btn ghost" data-paykeeper-config-clear>${H('clear')}</button>`:''}</div>
    <p role="status" aria-live="polite" data-paykeeper-config-status hidden></p>
  </form>`:''}
  <p class="dim">${H('webhook')}</p>
  ${callback?`<p class="dim">${H('callback')}: <code>${esc(callback)}</code></p>`:''}
  <a href="https://docs.paykeeper.ru/" target="_blank" rel="noopener noreferrer">${H('docs')} ↗</a>
 </div>`
 const form=root.querySelector('[data-paykeeper-config-form]');if(!form)return
 const els=form.elements,status=root.querySelector('[data-paykeeper-config-status]')
 let busy=false
 const show=(k,err=false)=>{status.hidden=false;status.textContent=w[k];status.setAttribute('role',err?'alert':'status')}
 const clearSensitive=()=>{els.merchant_login.value='';els.merchant_password.value='';els.notification_secret.value='';els.current_password.value='';els.fiscal.checked=false}
 const request=async action=>{
  if(busy||!current())return
  const body={action,revision:p.revision,confirmed:true,current_password:els.current_password.value}
  if(action==='save')body.credentials={origin:els.merchant_origin.value,user:els.merchant_login.value,password:els.merchant_password.value,secret:els.notification_secret.value,fiscal_confirmed:els.fiscal.checked}
  if(!body.current_password){els.current_password.reportValidity();return}
  clearSensitive();busy=true;for(const e of els)e.disabled=true;show('saving')
  try{
   const next=await api.post('/api/modules/paykeeper/config',body)
   if(!current())return
   if(next?.revision!==p.revision+1)throw Error('unconfirmed config change')
   toast(w[action==='save'?'saved':'cleared']);await reload()
  }catch(e){
   if(current()){
    const k={paykeeper_owner_password_wrong:'passwordWrong',paykeeper_invalid:'invalid',paykeeper_stale:'stale',paykeeper_rate_limited:'busy',rate_limited:'busy',paykeeper_merchant_history:'merchant',paykeeper_disable_first:'disableFirst',paykeeper_configuration_locked:'key',paykeeper_secure_connection_required:'secure'}[e?.data?.code]||'failure'
    show(k,true)
   }
  }finally{busy=false;if(current())for(const e of els)e.disabled=false}
 }
 form.onsubmit=e=>{e.preventDefault();if(form.reportValidity())void request('save')}
 const clear=root.querySelector('[data-paykeeper-config-clear]')
 if(clear)clear.onclick=()=>{
  if(busy||!current()||!els.current_password.reportValidity())return
  confirmModal(w.clearTitle,w.clearConfirm,()=>request('clear'),w.clear)
 }
}
