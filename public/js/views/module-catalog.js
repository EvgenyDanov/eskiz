import {api,esc,confirmModal} from '../core.js'
const words={
 ru:{title:'Независимый каталог модулей',info:'Установка и обновление проверенных версий адаптеров без обновления ЭСКИЗ. Код, права доступа и финансовые проверки остаются частью ядра.',refresh:'Проверить обновления модулей',available:'Доступная версия',active:'Выбранная версия',none:'Не выбрана',install:'Установить версию',update:'Обновить модуль',rollback:'Откатить версию',remove:'Удалить версию адаптера',configured:'Подписанный каталог настроен',builtin:'Независимый каталог не настроен. Сейчас доступен встроенный адаптер.',invalid:'Параметры доверенного каталога недействительны. Новые ссылки заблокированы; обратитесь к администратору сервера.',newer:'Доступно обновление',expiry:'Срок актуальности каталога истёк. Проверьте обновления; локальная проверенная версия сохранена.',noTargets:'Нет совместимых доступных версий. Проверьте каталог.',unknown:'Не удалось получить подтверждённые сведения о каталоге.',ok:'Действие подтверждено.',fail:'Действие не подтверждено. Проверьте каталог и состояние модуля; прежние данные сохранены.',setup:'Настройка издателя (однократно на сервере)',setupNote:'Системный администратор задаёт точный HTTPS-адрес файла каталога (ESKIZ_MODULE_CATALOG_URL) и доверенный открытый ключ Ed25519 (ESKIZ_MODULE_CATALOG_PUBLIC_KEY). Если был встроенный PayKeeper с ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL=1, замените на 0 до проверки фискализации или на 2 только после неё. Перезапуск требуется только при настройке источника. Закрытый ключ хранится у издателя вне сервера.',confirmInstall:'Проверить цифровую подпись, скачать и выбрать эту версию адаптера? Если модуль уже подключён, новая совместимая версия будет применена к новым операциям.',confirmRollback:'Вернуться к ранее локально установленной подписанной версии? Это не удалит историю платежей.',confirmRemove:'Удалить выбранную версию адаптера? Сначала отключите модуль PayKeeper. Платёжная история сохранится.',disabled:'Сначала отключите PayKeeper',valid:'Проверенная версия активна',notReady:'Нужна проверенная версия адаптера',revoked:'Эта версия отозвана издателем. Новые платёжные ссылки заблокированы.'},
 en:{title:'Independent module catalog',info:'Install and update checked adapter releases without updating ESKIZ. Code, permissions and financial checks remain in the core.',refresh:'Check module updates',available:'Available version',active:'Selected version',none:'Not selected',install:'Install release',update:'Update module',rollback:'Roll back version',remove:'Remove adapter release',configured:'Signed catalog configured',builtin:'Independent catalog is not configured. The bundled adapter is available.',invalid:'Trusted catalog configuration is invalid. New links are blocked; contact the server administrator.',newer:'Update available',expiry:'Catalog has expired. Check for updates; the local verified release is retained.',noTargets:'No compatible available releases. Check the catalog.',unknown:'Could not obtain confirmed catalog information.',ok:'Action confirmed.',fail:'Action not confirmed. Check the catalog and module state; existing data is retained.',setup:'Publisher configuration (once on server)',setupNote:'The system administrator sets an exact HTTPS catalog URL (ESKIZ_MODULE_CATALOG_URL) and a trusted Ed25519 public key (ESKIZ_MODULE_CATALOG_PUBLIC_KEY). If the bundled PayKeeper used ESKIZ_PAYKEEPER_RECEIPTS_EXTERNAL=1, switch to 0 until receipt verification or 2 only after it. Restart only for source setup. The publisher keeps the private key off-server.',confirmInstall:'Verify the signature, download and select this adapter release? If the module is already connected, the new compatible release is applied to new operations.',confirmRollback:'Return to a previously installed signed release? Payment history is retained.',confirmRemove:'Remove the selected adapter release? Disable PayKeeper first. Payment history is retained.',disabled:'Disable PayKeeper first',valid:'Verified release ready',notReady:'Verified adapter release required',revoked:'Publisher revoked this release. New payment links are blocked.'}
}
const ver=v=>typeof v==='string'&&/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v)
const valid=p=>p&&['signed','builtin','invalid'].includes(p.mode)&&Number.isSafeInteger(p.revision)&&(p.sequence===null||Number.isSafeInteger(p.sequence))&&(p.active_version===null||ver(p.active_version))&&typeof p.adapter_ready==='boolean'&&Array.isArray(p.available)&&p.available.length<=1&&p.available.every(x=>x.id==='paykeeper'&&ver(x.version)&&x.core_api===1)&&Array.isArray(p.rollback_versions)&&p.rollback_versions.every(ver)
export async function renderModuleCatalog(root,{current,reload,moduleEnabled}){
 const w=words[document.documentElement.lang==='en'?'en':'ru'],H=k=>esc(w[k])
 let busy=false
 function paint(p,notice='',error=false){
  if(!current())return
  const a=p.available[0],actions=p.mode==='signed'
  root.innerHTML=`<section class="card"><div class="card-h"><h3>${H('title')}</h3></div><div class="card-b stack"><p>${H('info')}</p><span class="pill">${H(p.mode==='signed'?'configured':p.mode)}</span>
  <div class="row" style="flex-wrap:wrap;gap:8px;"><span>${H('active')}: <b>${esc(p.active_version??w.none)}</b></span><span>${H('available')}: <b>${esc(a?.version??w.none)}</b></span><span class="pill ${p.adapter_ready?'green':''}">${H(p.adapter_ready?'valid':'notReady')}</span></div>
  ${p.active_revoked?`<p role="alert">${H('revoked')}</p>`:''}
  ${p.catalog_expired?`<p role="alert">${H('expiry')}</p>`:''}
  ${actions&&!a?`<p class="dim">${H('noTargets')}</p>`:''}
  <div class="row" style="gap:8px;flex-wrap:wrap;">
  ${actions?`<button class="btn ghost" type="button" data-cat="refresh">${H('refresh')}</button>`:''}
  ${actions&&a&&a.version!==p.active_version?`<button class="btn primary" type="button" data-cat="install" data-ver="${esc(a.version)}"${moduleEnabled&&!p.adapter_ready?' disabled':''}>${H(p.active_version?'update':'install')} ${esc(a.version)}</button>`:''}
  ${actions?p.rollback_versions.map(v=>`<button class="btn ghost" type="button" data-cat="rollback" data-ver="${esc(v)}"${moduleEnabled&&!p.adapter_ready?' disabled':''}>${H('rollback')} ${esc(v)}</button>`).join(''):''}
  ${moduleEnabled&&!p.adapter_ready?`<p class="dim">${H('disabled')}</p>`:''}
  ${p.active_version?`<button class="btn ghost" type="button" data-cat="remove"${moduleEnabled?' disabled':''}>${H('remove')}</button>${moduleEnabled?`<span class="dim">${H('disabled')}</span>`:''}`:''}</div>
  <p data-cat-notice role="${error?'alert':'status'}"${notice?'':' hidden'}>${esc(notice)}</p><details><summary>${H('setup')}</summary><p class="dim">${H('setupNote')}</p></details></div></section>`
  root.querySelectorAll('[data-cat]').forEach(btn=>btn.onclick=async()=>{
   if(!current()||busy)return
   const action=btn.dataset.cat,version=btn.dataset.ver,confirm={install:'confirmInstall',rollback:'confirmRollback',remove:'confirmRemove'}[action]
   const run=async()=>{if(!current()||busy||!btn.isConnected||btn.disabled)return
   let b={action,confirmed:true}
   if(action==='install')b={...b,id:'paykeeper',version,sequence:p.sequence,revision:p.revision}
   else if(action==='rollback')b={...b,id:'paykeeper',version,revision:p.revision}
   else if(action==='remove')b={...b,id:'paykeeper',revision:p.revision}
   busy=true;root.querySelectorAll('button').forEach(x=>x.disabled=true)
   try{const x=await api.post('/api/modules/catalog',b);if(!current())return;if(!valid(x))throw Error('catalog');busy=false;await reload()}
   catch{busy=false;if(current())paint(p,w.fail,true)}
   };if(confirm)confirmModal(w.title,w[confirm],run,btn.textContent.trim());else await run()
  })
 }
 try{const p=await api.get('/api/modules/catalog');if(!current())return;if(!valid(p))throw Error('catalog');paint(p)}
 catch{if(current())root.innerHTML=`<section class="card card-b"><p role="alert">${H('unknown')}</p></section>`}
}
