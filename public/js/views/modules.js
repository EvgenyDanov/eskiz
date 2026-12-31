import {renderModuleCatalog} from './module-catalog.js'
import {api,$,esc,setPage,routeToken,routeIsCurrent,confirmModal} from '../core.js'
import {validPaykeeperUrl} from '../../custom-workspace/paykeeper-links.js'
const words={
 ru:{
  title:'Модули',intro:'Подключайте только то, что нужно вашей организации. Поддерживаются отдельные подписанные версии адаптеров; произвольные архивы и удалённый код не устанавливаются.',pay:'PayKeeper',description:'Платёжные ссылки в карточке заказа: создание, копирование и проверка статуса оплаты.',version:'Версия',installed:'Установлен',notInstalled:'Не установлен',active:'Подключён',inactive:'Отключён',configured:'Настроен на сервере',unconfigured:'Требуется настройка на сервере',install:'Установить',enable:'Подключить',disable:'Отключить',uninstall:'Удалить модуль',test:'Проверить подключение',refresh:'Обновить',back:'Настройки',loading:'Загружаем модули…',
  installHelp:'Установка подготавливает выбранный совместимый адаптер для настройки. До подключения в заказах ничего не меняется.',setup:'Как настроить',setupIntro:'Системный администратор задаёт параметры в защищённом окружении службы ЭСКИЗ (например, в /opt/eskiz/.env на управляемой установке). Значения ключей не передаются в браузер.',tenant:'Идентификатор организации, для которой подключается PayKeeper',slug:'Код организации',origin:'Адрес HTTPS личного кабинета вида https://shop.server.paykeeper.ru',user:'Логин API',password:'Пароль API',secret:'Секрет POST-уведомлений (если используются)',fiscal:'Подтверждение фактической настройки чеков на стороне PayKeeper: после проверки значение 1 для встроенного адаптера, 2 для независимого подписанного каталога',restart:'После изменения окружения перезапустите службу и проверьте подключение здесь. Без подтверждённой настройки чеков платёжные ссылки не создаются.',webhook:'В личном кабинете PayKeeper настройте POST-оповещения об оплате на публичный HTTPS-адрес ЭСКИЗ с путём /paykeeper/notify и тем же секретом. Если публичного адреса нет, доступна ручная проверка API.',docs:'Официальная документация PayKeeper',rights:'После подключения менеджер с подходящими правами сможет создать ссылку. Для настраиваемой роли назначьте право PayKeeper, просмотр заказов и контрагентов.',roles:'Настроить роли',disableWarning:'Отключение не отменяет ссылки в PayKeeper и не возвращает деньги. Записи сохраняются, менеджеры перестают создавать и проверять ссылки. При сохранённой конфигурации владелец может сверить ранее созданные ссылки.',uninstallWarning:'Удаление модуля не удаляет историю платежей и не отменяет уже выданные ссылки в PayKeeper. Установка доступна повторно.',unresolved:'Ссылок / запросов, требующих внимания',confirmEnable:'Подключить модуль и разрешить работу с PayKeeper сотрудникам с соответствующим доступом?',confirmDisable:'Отключить модуль? Уже созданные ссылки могут оставаться доступными.',confirmUninstall:'Удалить встроенный модуль из активных? История останется.',confirmInstall:'Установить выбранный адаптер PayKeeper? Он не подключится к платёжной системе до отдельного включения.',connectionOk:'Подключение подтверждено.',connectionFail:'Подключение не подтверждено. Проверьте конфигурацию сервера.',saveOk:'Настройки модуля обновлены.',error:'Не удалось подтвердить действие. Обновите список перед повтором.',denied:'Управление модулями доступно только владельцу организации.',unknown:'Список модулей недоступен.'
 },
 en:{
  title:'Modules',intro:'Connect only what your organization needs. Separate signed adapter releases are supported; arbitrary archives and remotely downloaded code are not installed.',pay:'PayKeeper',description:'Payment links in the order: create, copy and verify payment status.',version:'Version',installed:'Installed',notInstalled:'Not installed',active:'Connected',inactive:'Disabled',configured:'Configured on server',unconfigured:'Server configuration required',install:'Install',enable:'Connect',disable:'Disable',uninstall:'Remove module',test:'Test connection',refresh:'Refresh',back:'Settings',loading:'Loading modules…',
  installHelp:'Installation prepares the selected compatible adapter for configuration. Orders do not change until it is connected.',setup:'Configuration',setupIntro:'The system administrator sets these values in the protected ESKIZ service environment (e.g. /opt/eskiz/.env on a managed installation). Secret values are never sent to the browser.',tenant:'ID of the organization connecting PayKeeper',slug:'Organization slug',origin:'HTTPS account address such as https://shop.server.paykeeper.ru',user:'API user',password:'API password',secret:'POST notification secret (if used)',fiscal:'Confirmation that receipts are actually configured in PayKeeper: after checking set 1 for the bundled adapter, 2 for the independent signed catalog',restart:'After editing the environment, restart the service and test the connection here. Payment links are not created without confirmed receipt configuration.',webhook:'Set up PayKeeper POST payment notifications to the public HTTPS address of ESKIZ at /paykeeper/notify with the same secret. Manual API checks are available without a public address.',docs:'Official PayKeeper documentation',rights:'Once connected, a manager with the appropriate access can create links. A custom role also needs PayKeeper permission and order and contact viewing.',roles:'Configure roles',disableWarning:'Disabling does not revoke PayKeeper links or refund money. Records are retained; managers stop creating and checking links. The owner can verify old links if configuration is retained.',uninstallWarning:'Removal does not delete payment history or revoke earlier PayKeeper links. You can reinstall.',unresolved:'Links / requests requiring attention',confirmEnable:'Connect the module and allow staff with the appropriate access to use PayKeeper?',confirmDisable:'Disable the module? Existing links may remain payable.',confirmUninstall:'Remove the bundled module from active modules? History is retained.',confirmInstall:'Install the selected PayKeeper adapter? It will not connect until explicitly enabled.',connectionOk:'Connection verified.',connectionFail:'Connection not verified. Check server configuration.',saveOk:'Module settings updated.',error:'The action was not confirmed. Refresh the list before trying again.',denied:'Only the organization owner can manage modules.',unknown:'The module list is unavailable.'
 }
}
const W=()=>words[document.documentElement.lang==='en'?'en':'ru']
export const modulesTitle=()=>W().title
const validModules=r=>Array.isArray(r?.modules)&&r.modules.every(m=>m&&m.id==='paykeeper'&&typeof m.version==='string'&&typeof m.installed==='boolean'&&typeof m.configured==='boolean'&&typeof m.enabled==='boolean'&&Number.isSafeInteger(m.revision)&&m.revision>=0&&(m.origin===null||validPaykeeperUrl(m.origin,{origin:true})))&&r.modules.length<=1
export async function modulesView(){
 const token=routeToken(),current=()=>routeIsCurrent(token)&&location.hash.split('?')[0]==='#/modules',w=W(),H=k=>esc(w[k])
 setPage(w.title,`<button type="button" class="btn ghost" data-mod-refresh>${H('refresh')}</button>`,`<a href="#/settings">${H('back')}</a> /`)
 const root=$('#view'),refresh=document.querySelector('[data-mod-refresh]')
 let busy=false,configOpen=false
 function unavailable(e){
  if(!current())return
  root.innerHTML=`<section class="card card-b"><p role="alert">${H([401,403].includes(e?.status)?'denied':'unknown')}</p><a class="btn ghost" href="#/settings">${H('back')}</a></section>`
  refresh.disabled=false
 }
 async function load(){
  if(!current()||busy)return
  busy=true;refresh.disabled=true;root.innerHTML=`<div class="card card-b" role="status">${H('loading')}</div>`
  try{const r=await api.get('/api/modules');if(!current())return;if(!validModules(r))throw Error('Invalid module list');paint(r)}
  catch(e){unavailable(e)}finally{busy=false;if(current())refresh.disabled=false}
 }
 function paint(r,notice='',err=false){
  if(!current())return
  const m=r.modules[0],actions=m?(!m.installed?['install']:m.requested_enabled||m.enabled?['test','disable']:['test','enable','uninstall']):[]
  const keys=[['ESKIZ_PAYKEEPER_TENANT','tenant'],['ESKIZ_PAYKEEPER_SLUG','slug'],['ESKIZ_PAYKEEPER_ORIGIN','origin'],['ESKIZ_PAYKEEPER_USER','user'],['ESKIZ_PAYKEEPER_PASSWORD','password'],['ESKIZ_PAYKEEPER_WEBHOOK_SECRET','secret'],['ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL','fiscal']]
  root.innerHTML=`<div class="settings-workspace stack"><p class="dim">${H('intro')}</p><div data-independent-catalog></div>${m?`<section class="card"><div class="card-h"><h3>${H('pay')}</h3></div><div class="card-b stack">
   <div class="row" style="flex-wrap:wrap;gap:8px;"><span class="pill ${m.enabled?'green':''}">${H(m.enabled?'active':m.installed?'inactive':'notInstalled')}</span><span class="pill">${H(m.configured?'configured':'unconfigured')}</span><small class="dim">${H('version')} ${esc(m.version)}</small></div>
   <p>${H('description')}</p>${m.origin?`<p class="dim" style="overflow-wrap:anywhere">${esc(m.origin)}</p>`:''}
   ${!m.installed?`<p class="dim">${H('installHelp')}</p>`:''}
   ${Number.isSafeInteger(m.unresolved_count)&&m.unresolved_count>0?`<p role="status">${H('unresolved')}: <strong>${m.unresolved_count}</strong></p>`:''}
   <div class="row" style="flex-wrap:wrap;gap:8px;">${actions.map(a=>`<button type="button" class="btn ${['install','enable'].includes(a)?'primary':'ghost'}" data-mod-action="${a}"${((['test','enable'].includes(a)&&!m.configured)||['enable','install'].includes(a)&&m.adapter_ready===false)?' disabled':''}>${H(a)}</button>`).join('')}</div>
   <p role="${err?'alert':'status'}" data-mod-notice${notice?'':' hidden'}>${esc(notice)}</p>
   ${m.installed?`<p class="dim">${H('disableWarning')}</p><details data-mod-config${configOpen||!m.configured?' open':''}><summary>${H('setup')}</summary><div class="stack" style="margin-top:10px;overflow-wrap:anywhere"><p>${H('setupIntro')}</p><dl class="stack">${keys.map(([env,k])=>`<div><dt><code>${env}</code></dt><dd class="dim" style="margin:3px 0 0">${H(k)}${k==='tenant'&&Number.isSafeInteger(m.tenant_id)?': <b>'+esc(m.tenant_id)+'</b>':k==='slug'&&typeof m.tenant_slug==='string'?': <b>'+esc(m.tenant_slug)+'</b>':''}</dd></div>`).join('')}</dl><p>${H('restart')}</p><p>${H('webhook')}</p><a href="https://docs.paykeeper.ru/" target="_blank" rel="noopener noreferrer">${H('docs')} ↗</a></div></details><p>${H('rights')} <a href="#/team/roles">${H('roles')}</a></p>`:''}
  </div></section>`:`<section class="card card-b"><p>${H('unknown')}</p></section>`}</div>`
  const cat=root.querySelector('[data-independent-catalog]');if(cat)renderModuleCatalog(cat,{current:()=>current()&&cat.isConnected,reload:load,moduleEnabled:!!m?.requested_enabled});
  const config=root.querySelector('[data-mod-config]');if(config){configOpen=config.open;config.ontoggle=()=>{configOpen=config.open}}
  root.querySelectorAll('[data-mod-action]').forEach(b=>b.onclick=()=>{
   if(!current()||busy)return
   const action=b.dataset.modAction,confirmKey={install:'confirmInstall',enable:'confirmEnable',disable:'confirmDisable',uninstall:'confirmUninstall'}[action]
   if(!actions.includes(action))return
   const run=async()=>{
    if(!current()||busy||!b.isConnected||b.disabled)return
    busy=true;refresh.disabled=true;root.querySelectorAll('button').forEach(x=>x.disabled=true)
    try{const next=await api.post('/api/modules/paykeeper',{revision:m.revision,action,confirmed:true});if(!current())return;if(!validModules(next)||action==='test'&&typeof next.connection_ok!=='boolean')throw Error('Unconfirmed module action');paint(next,w[action==='test'?(next.connection_ok?'connectionOk':'connectionFail'):'saveOk'],action==='test'&&!next.connection_ok)}
    catch(e){if(!current())return;if([401,403].includes(e.status)){unavailable(e);return}const note=root.querySelector('[data-mod-notice]');if(note){note.hidden=false;note.setAttribute('role','alert');note.textContent=w.error}}
    finally{busy=false;if(current())refresh.disabled=false}
   }
   if(confirmKey)confirmModal(w[action],w[confirmKey],run,w[action])
   else void run()
  })
 }
 if(refresh)refresh.onclick=load
 await load()
}
