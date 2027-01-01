import {api,esc,confirmModal,icon} from '../core.js'
const words={
 ru:{builtInReady:'Встроенный адаптер доступен',versions:'Версии адаптера',maintenance:'Обслуживание версий',originNotSelected:'Источник не выбран',originDisabled:'Источник отключён',title:'Независимый каталог модулей',info:'Установка и обновление проверенных версий адаптеров без обновления ЭСКИЗ. Код, права доступа и финансовые проверки остаются частью ядра.',refresh:'Проверить обновления модулей',available:'Доступная версия',active:'Выбранная версия',none:'Не выбрана',install:'Установить версию',update:'Обновить модуль',rollback:'Откатить версию',remove:'Удалить версию адаптера',configured:'Подписанный каталог настроен',builtin:'Источник каталога ещё не выбран.',invalid:'Настройки источника недействительны. Выберите доверенный каталог в интерфейсе.',newer:'Доступно обновление',expiry:'Срок актуальности каталога истёк. Проверьте обновления; локальная проверенная версия сохранена.',noTargets:'Нет совместимых доступных версий. Проверьте каталог.',unknown:'Не удалось получить подтверждённые сведения о каталоге.',ok:'Действие подтверждено.',fail:'Действие не подтверждено. Проверьте каталог и состояние модуля; прежние данные сохранены.',setup:'Источник каталога',setupNote:'Выберите официальный каталог ЭСКИЗ или укажите свой точный HTTPS-адрес и открытый ключ Ed25519. Закрытый ключ не вводится. Подключение сохраняется только для вашей организации, без перезапуска.',confirmInstall:'Проверить цифровую подпись, скачать и выбрать эту версию адаптера? Если модуль уже подключён, новая совместимая версия будет применена к новым операциям.',confirmRollback:'Вернуться к ранее локально установленной подписанной версии? Это не удалит историю платежей.',confirmRemove:'Удалить выбранную версию адаптера? Сначала отключите модуль PayKeeper. Платёжная история сохранится.',disabled:'Сначала отключите PayKeeper',valid:'Проверенная версия активна',notReady:'Нужна проверенная версия адаптера',revoked:'Эта версия отозвана издателем. Новые платёжные ссылки заблокированы.',official:'Официальный каталог ЭСКИЗ',custom:'Свой каталог',legacy:'Источник из прежней конфигурации сервера',sourceDisabled:'Каталог отключён',chooseOfficial:'Подключить официальный каталог',chooseCustom:'Настроить свой каталог',sourceUrl:'HTTPS-адрес каталога JSON',sourceKey:'Открытый ключ Ed25519 (Base64 SPKI)',fingerprint:'Отпечаток SHA-256 ключа',reviewTrust:'Проверить и подтвердить источник',trustTitle:'Подтверждение доверия издателю',trustNote:'Сверьте адрес и отпечаток открытого ключа с доверенным источником. Только этот ключ разрешит подписанные версии. Сохранение не обращается к сети; затем отдельно проверьте каталог.',changeNote:'Смена источника отключает выбранную версию. Установка и подключение PayKeeper потребуют отдельного подтверждения. История сохраняется.',saveTrust:'Сохранить источник',disableSource:'Отключить каталог',confirmDisableSource:'Отключить источник и выбранную версию? Новые ссылки будут недоступны; платёжная история сохранится.',downloadFail:'Не удалось получить каталог. Проверьте доступ сервера к адресу каталога и повторите проверку.',invalidTrust:'Адрес, открытый ключ или цифровая подпись не прошли проверку. Сверьте данные с издателем.',stale:'Настройки уже изменились. Обновите страницу и повторите действие.'},
 en:{builtInReady:'Bundled adapter available',versions:'Adapter releases',maintenance:'Release maintenance',originNotSelected:'Source not selected',originDisabled:'Source disabled',title:'Independent module catalog',info:'Install and update checked adapter releases without updating ESKIZ. Code, permissions and financial checks remain in the core.',refresh:'Check module updates',available:'Available version',active:'Selected version',none:'Not selected',install:'Install release',update:'Update module',rollback:'Roll back version',remove:'Remove adapter release',configured:'Signed catalog configured',builtin:'No catalog source has been selected.',invalid:'Catalog source configuration is invalid. Select a trusted catalog in the interface.',newer:'Update available',expiry:'Catalog has expired. Check for updates; the local verified release is retained.',noTargets:'No compatible available releases. Check the catalog.',unknown:'Could not obtain confirmed catalog information.',ok:'Action confirmed.',fail:'Action not confirmed. Check the catalog and module state; existing data is retained.',setup:'Catalog source',setupNote:'Choose the official ESKIZ catalog or enter your exact HTTPS URL and Ed25519 public key. Never enter private keys. The source applies only to your organization without restart.',confirmInstall:'Verify the signature, download and select this adapter release? If the module is already connected, the new compatible release is applied to new operations.',confirmRollback:'Return to a previously installed signed release? Payment history is retained.',confirmRemove:'Remove the selected adapter release? Disable PayKeeper first. Payment history is retained.',disabled:'Disable PayKeeper first',valid:'Verified release ready',notReady:'Verified adapter release required',revoked:'Publisher revoked this release. New payment links are blocked.',official:'Official ESKIZ catalog',custom:'Custom catalog',legacy:'Legacy server-configured source',sourceDisabled:'Catalog disabled',chooseOfficial:'Connect official catalog',chooseCustom:'Configure custom catalog',sourceUrl:'HTTPS catalog JSON URL',sourceKey:'Ed25519 public key (Base64 SPKI)',fingerprint:'SHA-256 key fingerprint',reviewTrust:'Review and confirm source',trustTitle:'Publisher trust confirmation',trustNote:'Compare the address and public key fingerprint with a trusted source. Only this key will authorize signed releases. Saving does not contact the network; check the catalog separately.',changeNote:'Changing the source deactivates the selected release. Install and enable PayKeeper separately; payment history is retained.',saveTrust:'Save source',disableSource:'Disable catalog',confirmDisableSource:'Disable the source and selected release? New links will be unavailable; payment history is retained.',downloadFail:'Could not retrieve the catalog. Check server access to the catalog address and try again.',invalidTrust:'The address, public key or signature was not verified. Check these values with the publisher.',stale:'Settings have already changed. Refresh the page and retry.'}
}
const ver=v=>typeof v==='string'&&/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v)
const fingerprint=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const validSource=s=>s&&['official','custom','legacy','none','disabled'].includes(s.source)&&Number.isSafeInteger(s.settings_revision)&&s.settings_revision>=0&&(s.url===null||typeof s.url==='string')&&(s.public_key===null||typeof s.public_key==='string')&&(s.fingerprint===null||fingerprint(s.fingerprint))
const valid=p=>p&&validSource(p.trust)&&validSource(p.official)&&p.official.source==='official'&&['signed','builtin','invalid','disabled'].includes(p.mode)&&Number.isSafeInteger(p.revision)&&(p.sequence===null||Number.isSafeInteger(p.sequence))&&(p.active_version===null||ver(p.active_version))&&typeof p.adapter_ready==='boolean'&&Array.isArray(p.available)&&p.available.length<=1&&p.available.every(x=>x.id==='paykeeper'&&ver(x.version)&&x.core_api===1)&&Array.isArray(p.rollback_versions)&&p.rollback_versions.every(ver)
export async function renderModuleCatalog(root,{current,reload,moduleEnabled}){
 const w=words[document.documentElement.lang==='en'?'en':'ru'],H=k=>esc(w[k])
 let busy=false
 const problem=e=>({module_catalog_download_failed:w.downloadFail,module_catalog_invalid:w.invalidTrust,module_artifact_invalid:w.invalidTrust,module_catalog_disable_first:w.disabled,module_catalog_stale:w.stale})[e?.data?.code]??w.fail
 function paint(p,notice='',error=false,sourceNotice=false){
  if(!current())return
  const a=p.available[0],actions=p.mode==='signed',source=p.trust,disabled=moduleEnabled?' disabled':''
  const adapterLabel=p.adapter_ready?(p.mode==='builtin'?'builtInReady':'valid'):'notReady'
  const maintenance=actions&&p.rollback_versions.length||p.active_version
  root.innerHTML=`<section class="card module-card module-catalog-card" aria-labelledby="module-catalog-title">
  <div class="module-head"><div class="module-identity"><span class="module-icon">${icon('package')}</span><div class="module-copy"><h3 id="module-catalog-title">${H('title')}</h3><p class="dim">${H('info')}</p></div></div><div class="module-meta">${p.mode==='builtin'?'':`<span class="pill gray">${H(p.mode==='signed'?'configured':p.mode==='disabled'?'sourceDisabled':p.mode)}</span>`}</div></div>
  <div class="module-group">
   <h4>${H('versions')}</h4>
   <div class="module-version-row"><dl class="module-versions"><div><dt>${H('active')}</dt><dd>${esc(p.active_version??w.none)}</dd></div><div><dt>${H('available')}</dt><dd>${esc(a?.version??w.none)}</dd></div></dl><span class="pill ${p.adapter_ready?'green':'amber'}">${H(adapterLabel)}</span></div>
   ${p.active_revoked?`<p role="alert" class="module-guidance warning">${H('revoked')}</p>`:''}
   ${p.catalog_expired?`<p role="alert" class="module-guidance warning">${H('expiry')}</p>`:''}
   ${actions&&!a?`<p class="dim">${H('noTargets')}</p>`:''}
   <div class="module-actions module-actions-start">
    ${actions?`<button class="btn ghost" type="button" data-cat="refresh">${H('refresh')}</button>`:''}
    ${actions&&a&&a.version!==p.active_version?`<button class="btn primary" type="button" data-cat="install" data-ver="${esc(a.version)}"${moduleEnabled&&!p.adapter_ready?' disabled':''}>${H(p.active_version?'update':'install')} ${esc(a.version)}</button>`:''}
   </div>
   ${maintenance?`<div class="module-maintenance"><h4>${H('maintenance')}</h4><div class="module-actions module-actions-start">
    ${actions?p.rollback_versions.map(v=>`<button class="btn ghost" type="button" data-cat="rollback" data-ver="${esc(v)}"${moduleEnabled&&!p.adapter_ready?' disabled':''}>${H('rollback')} ${esc(v)}</button>`).join(''):''}
    ${p.active_version?`<button class="btn ghost" type="button" data-cat="remove"${moduleEnabled?' disabled':''}>${H('remove')}</button>`:''}
   </div></div>`:''}
   ${moduleEnabled&&(!p.adapter_ready||p.active_version)?`<p class="dim">${H('disabled')}</p>`:''}
   <p data-cat-notice class="module-notice" role="${error?'alert':'status'}"${notice&&!sourceNotice?'':' hidden'}>${esc(sourceNotice?'':notice)}</p>
  </div>
  <div class="module-group module-trust-group">
   <div class="module-group-head"><h4>${H('setup')}</h4><span class="pill gray">${H(source.source==='none'?'originNotSelected':source.source==='disabled'?'originDisabled':source.source)}</span></div><p class="dim">${H('setupNote')}</p>
   ${source.url||source.fingerprint?`<dl class="module-trust-data">${source.url?`<div><dt>${H('sourceUrl')}</dt><dd>${esc(source.url)}</dd></div>`:''}${source.fingerprint?`<div><dt>${H('fingerprint')}</dt><dd><code>${esc(source.fingerprint)}</code></dd></div>`:''}</dl>`:''}
   <div class="module-actions module-actions-start"><button class="btn ${source.source==='none'||source.source==='disabled'?'primary':'ghost'}" type="button" data-cat-source="official"${disabled||(source.source==='official'&&actions?' disabled':'')}>${H('chooseOfficial')}</button>
   ${source.source!=='none'&&source.source!=='disabled'?`<button class="btn ghost" type="button" data-cat-source="disable"${disabled}>${H('disableSource')}</button>`:''}</div>
   ${moduleEnabled?`<p class="dim">${H('disabled')}</p>`:''}
   <details class="module-expander" data-cat-custom><summary>${H('chooseCustom')}</summary><form data-cat-source-form class="stack module-expander-body">
   <label class="field"><span>${H('sourceUrl')}</span><input class="input" type="url" name="url" maxlength="512" placeholder="https://example.com/catalog.json" value="${esc(source.source==='custom'?source.url??'':'')}" required${disabled}></label>
   <label class="field"><span>${H('sourceKey')}</span><textarea class="input" name="public_key" rows="2" maxlength="174" required${disabled}>${esc(source.source==='custom'?source.public_key??'':'')}</textarea></label>
   <button class="btn ghost" type="submit"${disabled}>${H('reviewTrust')}</button></form></details><p data-cat-source-notice class="module-notice" role="${error?'alert':'status'}"${notice&&sourceNotice?'':' hidden'}>${esc(sourceNotice?notice:'')}</p>
  </div></section>`
  const noticeEl=root.querySelector('[data-cat-source-notice]')
  const showError=e=>{if(!current())return;noticeEl.hidden=false;noticeEl.setAttribute('role','alert');noticeEl.textContent=problem(e)}
  async function saveSource(b,button){
   if(!current()||busy||moduleEnabled)return
   busy=true;root.querySelectorAll('button').forEach(x=>x.disabled=true)
   try{const x=await api.post('/api/modules/catalog',b);if(!current())return;if(!valid(x))throw Error('catalog');busy=false;await reload()}
   catch(e){busy=false;if(current())paint(p,problem(e),true,true)}
  }
  async function previewSource(b){
   if(!current()||busy||moduleEnabled)return
   busy=true
   try{
    const x=await api.post('/api/modules/catalog',{action:'source-preview',...b}),preview=x?.source
    if(!current())return
    if(!validSource(preview)||preview.source!==b.source||preview.settings_revision!==source.settings_revision||!fingerprint(preview.fingerprint)||preview.url!==(b.source==='official'?p.official.url:b.url)||preview.public_key!==(b.source==='official'?p.official.public_key:b.public_key))throw Error('source')
    const save={action:'source-configure',source:b.source,settings_revision:preview.settings_revision,fingerprint:preview.fingerprint,confirmed:true,...(b.source==='custom'?{url:b.url,public_key:b.public_key}:{})}
    busy=false
    confirmModal(w.trustTitle,w.trustNote+' '+w.sourceUrl+': '+preview.url+'; '+w.fingerprint+': '+preview.fingerprint+'. '+w.changeNote,()=>saveSource(save),w.saveTrust)
   }catch(e){busy=false;showError(e)}
  }
  const official=root.querySelector('[data-cat-source=official]');official.onclick=()=>previewSource({source:'official'})
  const custom=root.querySelector('[data-cat-source-form]');custom.onsubmit=e=>{e.preventDefault();previewSource({source:'custom',url:custom.elements.url.value.trim(),public_key:custom.elements.public_key.value.trim()})}
  const disableSource=root.querySelector('[data-cat-source=disable]');if(disableSource)disableSource.onclick=()=>{if(current()&&!busy&&!moduleEnabled)confirmModal(w.disableSource,w.confirmDisableSource,()=>saveSource({action:'source-disable',settings_revision:source.settings_revision,confirmed:true}),w.disableSource)}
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
   catch(e){busy=false;if(current())paint(p,problem(e),true)}
   };if(confirm)confirmModal(w.title,w[confirm],run,btn.textContent.trim());else await run()
  })
 }
 try{const p=await api.get('/api/modules/catalog');if(!current())return;if(!valid(p))throw Error('catalog');paint(p)}
 catch{if(current())root.innerHTML=`<section class="card card-b"><p role="alert">${H('unknown')}</p></section>`}
}
