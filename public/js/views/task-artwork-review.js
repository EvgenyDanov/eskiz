import {api,esc,fmtDate,fmtTime} from '../core.js'
import {getLanguage} from '../i18n.js'

const ru={title:'Файлы для этой операции',loading:'Проверяем ТЗ и выпуск макета…',intro:'Проверка владельцем. Выберите только производственные файлы именно этой операции. Сотрудник с отдельным правом сможет скачать актуальные подтверждённые файлы (до 16 МиБ). Уже скачанный файл отозвать невозможно.',unavailable:'Нет подтверждённых кандидатов: проверьте назначение, актуальность ТЗ, выпуск макета и наличие файлов.',version:'Версия ТЗ',position:'Позиция',release:'Выпуск макета',proof:'Версия согласования макета',openOrder:'Открыть заказ для проверки файлов',files:'Выберите проверенные файлы',attest:'Я проверил каждый выбранный файл в производственной программе: он нужен именно этой операции и не содержит лишних данных клиента, коммерческих сведений или материалов других позиций.',reason:'Комментарий к проверке',save:'Подтвердить привязку',revokeReason:'Причина отзыва',revoke:'Отозвать последнюю привязку',history:'История проверки',bind:'Привязка записана',revoked:'Привязка отозвана',empty:'Проверки ещё не записаны.',historyFiles:'Файлы (ID)',actor:'Владелец',ready:'Привязка актуальна для сотрудника с соответствующими правами.',reviewOnly:'Скачивание пока недоступно для этой записи: требуется новая проверка или поддерживаемая локальная файловая система.',oversize:'Файлы свыше 16 МиБ исключены из выбора.',refresh:'Обновить',failed:'Не удалось получить данные. Обновите.',changed:'Данные изменились. Обновите и проверьте заново.',uncertain:'Результат не подтверждён. Повторите тот же запрос или обновите историю.',retry:'Повторить запрос',select:'Выберите хотя бы один файл и подтвердите проверку.',owner:'Только владелец с действующим личным сеансом может открывать этот раздел.',bytes:'КиБ',reviewTitle:'Подтверждение файлов',releaseContext:'Основание проверки',revokeTitle:'Отзыв доступа'}
const en={title:'Files for this operation',loading:'Checking specification and artwork release…',intro:'Owner review. Select only production files needed for this operation. An employee with separate permission can download current verified files (up to 16 MiB). Files already downloaded cannot be revoked.',unavailable:'No verified candidates. Check the assignment, current specification, artwork release and file availability.',version:'Specification version',position:'Position',release:'Artwork release',proof:'Approved proof version',openOrder:'Open order to review files',files:'Select verified files',attest:'I checked each selected file in production software: it is needed specifically for this operation and contains no unnecessary customer data, commercial information or materials for other positions.',reason:'Review comment',save:'Confirm file binding',revokeReason:'Revocation reason',revoke:'Revoke latest binding',history:'Review history',bind:'Binding recorded',revoked:'Binding revoked',empty:'No reviews recorded yet.',historyFiles:'Files (IDs)',actor:'Owner',ready:'Binding is current for an employee with the required permissions.',reviewOnly:'Downloads are not available for this record: a new review or supported local filesystem is required.',oversize:'Files larger than 16 MiB are excluded.',refresh:'Refresh',failed:'Could not load data. Refresh.',changed:'Data changed. Refresh and review again.',uncertain:'Result not confirmed. Retry the identical request or refresh the history.',retry:'Retry request',select:'Select at least one file and confirm the review.',owner:'Only the owner with a current personal session can open this section.',bytes:'KiB',reviewTitle:'Confirm files',releaseContext:'Review context',revokeTitle:'Revoke access'}
const T=k=>(getLanguage()==='en'?en:ru)[k]
const H=k=>esc(T(k))
const isOwner=()=>window.__me?.authed===true&&window.__me?.is_owner===true&&window.__me?.custom_access_admin===true
const requestId=()=>crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
export const taskArtworkPanel=(e,n)=>isOwner()&&e.can_manage&&e.demand.kind==='job'?'<details class="ex-artwork-review" data-ex-artwork="'+n.task_id+'"><summary>'+H('title')+'</summary><div data-ex-artwork-content></div></details>':''
export function wireTaskArtworkPanels(root,key,jobId,current){
 for(const panel of root.querySelectorAll('[data-ex-artwork]')){
  let sequence=0,busy=false,pending=null
  const holder=panel.querySelector('[data-ex-artwork-content]'),path='/api/custom-access/production-task-artwork/'+encodeURIComponent(key)+'/'+panel.dataset.exArtwork
  const live=()=>current()&&panel.isConnected&&panel.open&&isOwner()
  const renderError=key=>{holder.innerHTML='<p role="alert">'+H(key)+'</p><button class="btn ghost" type="button" data-art-refresh>'+H('refresh')+'</button>';holder.querySelector('[data-art-refresh]').onclick=load}
  const submit=async body=>{
   if(busy||!live())return
   busy=true;pending=body
   const seq=++sequence
   holder.querySelectorAll('button,input,textarea').forEach(el=>el.disabled=true)
   try{await api.post(path,body);if(live()&&seq===sequence){pending=null;busy=false;await load()}}
   catch(err){if(!live()||seq!==sequence)return
    if(err.status&&err.status<500){pending=null;renderError(err.status===403||err.status===401?'owner':'changed')}
    else{holder.innerHTML='<p role="alert">'+H('uncertain')+'</p><button class="btn primary" type="button" data-art-retry>'+H('retry')+'</button> <button class="btn ghost" type="button" data-art-refresh>'+H('refresh')+'</button>';holder.querySelector('[data-art-retry]').onclick=()=>submit(pending);holder.querySelector('[data-art-refresh]').onclick=load}
   }finally{if(seq===sequence)busy=false}
  }
  function render(d){
   pending=null
   holder.innerHTML='<p class="dim">'+H('intro')+'</p><div class="ex-art-toolbar"><p class="desk-note">'+H(d.worker_downloads_enabled?'ready':'reviewOnly')+'</p><button class="btn ghost" type="button" data-art-refresh>'+H('refresh')+'</button></div>'+(d.excluded_oversize?'<p class="dim">'+H('oversize')+'</p>':'')+
    (d.eligible?'<section class="ex-art-context"><h4>'+H('releaseContext')+'</h4><dl>'+[[H('version'),d.position.specification_number],[H('position'),d.position_index+1],[H('release'),d.release_id],[H('proof'),d.proof_version]].map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>'+(Number.isSafeInteger(jobId)?'<a class="btn ghost" href="#/work-order/job/'+jobId+'">'+H('openOrder')+'</a>':'')+'</section><form class="ex-form ex-art-bind" data-art-bind><h4>'+H('reviewTitle')+'</h4><fieldset><legend>'+H('files')+'</legend>'+d.candidates.map(c=>'<label class="ex-check ex-art-file"><input type="checkbox" name="file" value="'+esc(c.id)+'"> <span><strong>'+esc(c.original_name)+'</strong><small>'+esc(Math.ceil(c.size/1024))+' '+H('bytes')+'</small></span></label>').join('')+'</fieldset><label class="ex-check ex-art-attest"><input type="checkbox" name="reviewed" required> <span>'+H('attest')+'</span></label><label>'+H('reason')+'<textarea class="input" name="reason" maxlength="500" required rows="3"></textarea></label><p role="alert" data-art-message hidden></p><button type="submit" class="btn primary">'+H('save')+'</button></form>':'<p class="ex-hold">'+H('unavailable')+'</p>'+(Number.isSafeInteger(jobId)?'<a class="btn ghost" href="#/work-order/job/'+jobId+'">'+H('openOrder')+'</a>':''))+
    (d.can_revoke?'<form class="ex-form ex-art-revoke" data-art-revoke><h4>'+H('revokeTitle')+'</h4><label>'+H('revokeReason')+'<textarea class="input" name="reason" maxlength="500" required rows="2"></textarea></label><button class="btn ghost" type="submit">'+H('revoke')+'</button></form>':'')+
    '<details><summary>'+H('history')+'</summary>'+(d.history.length?d.history.map(e=>'<p style="overflow-wrap:anywhere"><strong>'+H(e.action==='bind'?'bind':'revoked')+'</strong> · '+esc(fmtDate(e.created_at))+' '+esc(fmtTime(e.created_at))+' · #'+esc(e.revision)+' · '+H('actor')+' #'+esc(e.actor_id)+'<br>'+esc(e.reason)+(e.files?' · '+H('version')+' '+esc(e.specification_number)+' · '+H('release')+' '+esc(e.release_id)+' · '+H('historyFiles')+': '+esc(e.files.map(x=>x.id).join(', ')):'')+'</p>').join(''):'<p>'+H('empty')+'</p>')+'</details>'
   holder.querySelector('[data-art-refresh]').onclick=load
   const bind=holder.querySelector('[data-art-bind]')
   if(bind)bind.onsubmit=ev=>{
    ev.preventDefault();const ids=[...bind.querySelectorAll('[name=file]:checked')].map(e=>Number(e.value))
    if(!ids.length||!bind.elements.reviewed.checked||!bind.elements.reason.value.trim()){const msg=bind.querySelector('[data-art-message]');msg.hidden=false;msg.textContent=T('select');return}
    submit({action:'bind',revision:d.revision,review_sha256:d.review_sha256,file_ids:ids,reviewed_confirmed:true,reason:bind.elements.reason.value,request_id:requestId()})
   }
   const revoke=holder.querySelector('[data-art-revoke]')
   if(revoke)revoke.onsubmit=ev=>{ev.preventDefault();if(revoke.elements.reason.value.trim())submit({action:'revoke',revision:d.revision,reason:revoke.elements.reason.value,request_id:requestId()})}
  }
  async function load(){
   if(!live()||busy)return
   const seq=++sequence;pending=null;busy=true;holder.innerHTML='<p role="status">'+H('loading')+'</p>'
   try{const d=await api.get(path);if(live()&&seq===sequence)render(d)}
   catch(e){if(live()&&seq===sequence)renderError(e.status===401||e.status===403?'owner':'failed')}
   finally{if(seq===sequence)busy=false}
  }
  panel.addEventListener('toggle',()=>{if(panel.open)load();else{sequence++;holder.innerHTML='';busy=false;pending=null}})
 }
}
