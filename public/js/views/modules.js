import {renderModuleCatalog} from './module-catalog.js'
import {renderPaykeeperConfig} from './paykeeper-config.js'
import {api,$,esc,setPage,routeToken,routeIsCurrent,confirmModal,icon} from '../core.js'
import {validPaykeeperUrl} from '../../custom-workspace/paykeeper-links.js'
const words={
 ru:{
  title:'Модули',availableModules:'Доступные модули',installedInactive:'Установлен · отключён',requestedBlocked:'Подключение недоступно',setupFirst:'Для подключения сначала сохраните реквизиты и проверьте соединение.',blocked:'Подключение запрошено, но сейчас модуль недоступен. Проверьте состояние адаптера и настройки.',beforeSetup:'Настройка после установки',intro:'Подключайте только то, что нужно вашей организации. Поддерживаются отдельные подписанные версии адаптеров; произвольные архивы и удалённый код не устанавливаются.',pay:'PayKeeper',description:'Платёжные ссылки в карточке заказа: создание, копирование и проверка статуса оплаты.',version:'Версия',installed:'Установлен',notInstalled:'Не установлен',active:'Подключён',inactive:'Отключён',configured:'Настроен',unconfigured:'Требуется настройка',install:'Установить',enable:'Подключить',disable:'Отключить',uninstall:'Удалить модуль',test:'Проверить подключение',refresh:'Обновить',back:'Настройки',loading:'Загружаем модули…',
  installHelp:'Установка подготавливает выбранный совместимый адаптер для настройки. До подключения в заказах ничего не меняется.',setup:'Как настроить',rights:'После подключения менеджер с подходящими правами сможет создать ссылку. Для настраиваемой роли назначьте право PayKeeper, просмотр заказов и контрагентов.',roles:'Настроить роли',disableWarning:'Отключение не отменяет ссылки в PayKeeper и не возвращает деньги. Записи сохраняются, менеджеры перестают создавать и проверять ссылки. При сохранённой конфигурации владелец может сверить ранее созданные ссылки.',uninstallWarning:'Удаление модуля не удаляет историю платежей и не отменяет уже выданные ссылки в PayKeeper. Установка доступна повторно.',unresolved:'Ссылок / запросов, требующих внимания',confirmEnable:'Подключить модуль и разрешить работу с PayKeeper сотрудникам с соответствующим доступом?',confirmDisable:'Отключить модуль? Уже созданные ссылки могут оставаться доступными.',confirmUninstall:'Удалить встроенный модуль из активных? История останется.',confirmInstall:'Установить выбранный адаптер PayKeeper? Он не подключится к платёжной системе до отдельного включения.',connectionOk:'Подключение подтверждено.',connectionFail:'Подключение не подтверждено. Проверьте реквизиты и доступность кабинета.',saveOk:'Настройки модуля обновлены.',error:'Не удалось подтвердить действие. Обновите список перед повтором.',secureRequired:'Для проверки подключения нужен HTTPS или localhost.',denied:'Управление модулями доступно только владельцу организации.',unknown:'Список модулей недоступен.'
 },
 en:{
  title:'Modules',availableModules:'Available modules',installedInactive:'Installed · disabled',requestedBlocked:'Connection unavailable',setupFirst:'Save credentials and test the connection before connecting.',blocked:'Connection was requested, but the module is currently unavailable. Check the adapter status and credentials.',beforeSetup:'Configure after installation',intro:'Connect only what your organization needs. Separate signed adapter releases are supported; arbitrary archives and remotely downloaded code are not installed.',pay:'PayKeeper',description:'Payment links in the order: create, copy and verify payment status.',version:'Version',installed:'Installed',notInstalled:'Not installed',active:'Connected',inactive:'Disabled',configured:'Configured',unconfigured:'Configuration required',install:'Install',enable:'Connect',disable:'Disable',uninstall:'Remove module',test:'Test connection',refresh:'Refresh',back:'Settings',loading:'Loading modules…',
  installHelp:'Installation prepares the selected compatible adapter for configuration. Orders do not change until it is connected.',setup:'Configuration',rights:'Once connected, a manager with the appropriate access can create links. A custom role also needs PayKeeper permission and order and contact viewing.',roles:'Configure roles',disableWarning:'Disabling does not revoke PayKeeper links or refund money. Records are retained; managers stop creating and checking links. The owner can verify old links if configuration is retained.',uninstallWarning:'Removal does not delete payment history or revoke earlier PayKeeper links. You can reinstall.',unresolved:'Links / requests requiring attention',confirmEnable:'Connect the module and allow staff with the appropriate access to use PayKeeper?',confirmDisable:'Disable the module? Existing links may remain payable.',confirmUninstall:'Remove the bundled module from active modules? History is retained.',confirmInstall:'Install the selected PayKeeper adapter? It will not connect until explicitly enabled.',connectionOk:'Connection verified.',connectionFail:'Connection not verified. Check credentials and account availability.',saveOk:'Module settings updated.',error:'The action was not confirmed. Refresh the list before trying again.',secureRequired:'Use HTTPS or localhost to test the connection.',denied:'Only the organization owner can manage modules.',unknown:'The module list is unavailable.'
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
  const lifecycle=m?.enabled?'active':m?.requested_enabled?'requestedBlocked':m?.installed?'installedInactive':'notInstalled'
  const tone=m?.enabled?'green':m?.requested_enabled?'amber':'gray'
  const actionButtons=actions.map(a=>`<button type="button" class="btn ${['install','enable'].includes(a)?'primary':'ghost'}" data-mod-action="${a}"${((['test','enable'].includes(a)&&!m.configured)||['enable','install'].includes(a)&&m.adapter_ready===false)?' disabled':''}>${H(a)}</button>`).join('')
  root.innerHTML=`<div class="module-workbench">
   <p class="module-intro dim">${H('intro')}</p>
   <h2 class="module-section-label">${H('availableModules')}</h2>
   ${m?`<section class="card module-card" aria-labelledby="module-paykeeper-title"><div class="module-head">
    <div class="module-identity"><span class="module-icon">${icon('finance')}</span><div class="module-copy"><h3 id="module-paykeeper-title">${H('pay')}</h3><p class="dim">${H('description')}</p></div></div>
    <div class="module-actions">${actionButtons}</div>
   </div><div class="module-card-body">
    <div class="module-meta"><span class="pill ${tone}">${H(lifecycle)}</span><span class="pill ${m.configured?'green':m.installed?'amber':'gray'}">${H(m.configured?'configured':m.installed?'unconfigured':'beforeSetup')}</span><small class="dim">${H('version')} ${esc(m.version)}</small></div>
    ${m.origin?`<p class="dim module-long-value">${esc(m.origin)}</p>`:''}
    ${!m.installed?`<p class="dim">${H('installHelp')}</p>`:''}
    ${m.installed&&!m.configured&&!m.requested_enabled?`<p class="module-guidance">${H('setupFirst')}</p>`:''}
    ${m.requested_enabled&&!m.enabled?`<p role="alert" class="module-guidance warning">${H('blocked')}</p>`:''}
    ${Number.isSafeInteger(m.unresolved_count)&&m.unresolved_count>0?`<p role="status" class="module-guidance warning">${H('unresolved')}: <strong>${m.unresolved_count}</strong></p>`:''}
    <p role="${err?'alert':'status'}" class="module-notice" data-mod-notice${notice?'':' hidden'}>${esc(notice)}</p>
   </div>${m.installed?`<div class="module-group"><details class="module-expander" data-mod-config${configOpen||!m.configured?' open':''}><summary>${H('setup')}</summary><div class="module-expander-body" data-paykeeper-config-panel></div></details><div class="module-footnote"><p>${H('rights')} <a href="#/team/roles">${H('roles')}</a></p><p class="dim">${H('disableWarning')}</p></div></div>`:''}</section>`:`<section class="card card-b"><p>${H('unknown')}</p></section>`}
   <div data-independent-catalog></div>
  </div>`
  const cat=root.querySelector('[data-independent-catalog]');if(cat)renderModuleCatalog(cat,{current:()=>current()&&cat.isConnected,reload:load,moduleEnabled:!!m?.requested_enabled});
  const config=root.querySelector('[data-mod-config]');if(config){configOpen=config.open;config.ontoggle=()=>{configOpen=config.open};const panel=config.querySelector('[data-paykeeper-config-panel]');if(panel)void renderPaykeeperConfig(panel,{current:()=>current()&&panel.isConnected,reload:load})}
  root.querySelectorAll('[data-mod-action]').forEach(b=>b.onclick=()=>{
   if(!current()||busy)return
   const action=b.dataset.modAction,confirmKey={install:'confirmInstall',enable:'confirmEnable',disable:'confirmDisable',uninstall:'confirmUninstall'}[action]
   if(!actions.includes(action))return
   const run=async()=>{
    if(!current()||busy||!b.isConnected||b.disabled)return
    busy=true;refresh.disabled=true;root.querySelectorAll('button').forEach(x=>x.disabled=true)
    try{const next=await api.post('/api/modules/paykeeper',{revision:m.revision,action,confirmed:true});if(!current())return;if(!validModules(next)||action==='test'&&typeof next.connection_ok!=='boolean')throw Error('Unconfirmed module action');paint(next,w[action==='test'?(next.connection_ok?'connectionOk':'connectionFail'):'saveOk'],action==='test'&&!next.connection_ok)}
    catch(e){if(!current())return;if([401,403].includes(e.status)&&e?.data?.code!=='paykeeper_secure_connection_required'){unavailable(e);return}const note=root.querySelector('[data-mod-notice]');if(note){note.hidden=false;note.setAttribute('role','alert');note.textContent=e?.data?.code==='paykeeper_secure_connection_required'?w.secureRequired:w.error}}
    finally{busy=false;if(current())refresh.disabled=false}
   }
   if(confirmKey)confirmModal(w[action],w[confirmKey],run,w[action])
   else void run()
  })
 }
 if(refresh)refresh.onclick=load
 await load()
}
