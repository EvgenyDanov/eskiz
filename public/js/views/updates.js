// Интерфейс обновлений: только оператор платформы, настройки GitHub задаёт системный администратор.
import {api, $, setPage, routeToken, routeIsCurrent, empty, modal, closeModal, copyText} from '../core.js'
import {t, th} from '../i18n.js'

const BASE = '/api/admin/updates'
const SHA = /^[a-f0-9]{40}$/
const MAX_DISCOVERED_BRANCHES=300
const validBranch=b=>typeof b==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._\/-]{0,99}$/.test(b) && !b.includes('..') && !b.endsWith('.') && b.split('/').every(s=>s&&!s.startsWith('.')&&!s.endsWith('.lock'))
const KNOWN_STATES = new Set(['disabled','idle','queued','checking','building','backup','restarting','rollback','succeeded','failed','reverted','running','unavailable'])
const TERMINAL = new Set(['idle','succeeded','failed','reverted'])
const WAIT_MS = 3000
const DEADLINE_MS = 25 * 60 * 1000

// Видимость — удобство интерфейса. Все три маршрута дополнительно защищены самим сервером.
export function isUpdateCandidate(me) {
  return me?.is_admin === true && me?.is_owner === true && me?.single_tenant !== true
}
export function isUpdateOperator(me) {
  return isUpdateCandidate(me) && me.update_access === true
}
// /me не выдаёт происхождение сессии. Проверяем capability через защищённый GET;
// даже владелец, вошедший в организацию в режиме поддержки, не получает меню обновлений.
export async function verifyUpdateOperator(me, getStatus=()=>api.get(BASE+'/status')) {
  if(!isUpdateCandidate(me))return false
  try { normalizeUpdateStatus(await getStatus()); return true }
  catch(e) { return e?.status===401 || e?.status===403 ? false : null }
}

const sha = value => typeof value === 'string' && SHA.test(value) ? value : null
const text = value => typeof value === 'string' ? value : null
export function normalizeUpdateStatus(value) {
  if (!value || typeof value !== 'object' || typeof value.enabled !== 'boolean' || typeof value.pending !== 'boolean') {
    throw new Error(t('updates.invalid_response','Invalid update status received from the server.'))
  }
  return {
    enabled:value.enabled, pending:value.pending,
    state:KNOWN_STATES.has(value.state) ? value.state : 'unavailable',
    current_sha:sha(value.current_sha), latest_sha:sha(value.latest_sha), target_sha:sha(value.target_sha),
    repository:text(value.repository), branch:text(value.branch), reason:text(value.reason),
    branch_selection:value.branch_selection===true, helper_upgrade:value.branch_selection===false,
    branch_mode:value.branch_mode==='repository'?'repository':'allowlist',
    branches:Array.isArray(value.branches)?value.branches.filter(validBranch).slice(0,MAX_DISCOVERED_BRANCHES):[],
    default_branch:text(value.default_branch),checked_branch:text(value.checked_branch),target_branch:text(value.target_branch),
    fast_forward:value.fast_forward!==false,
    updated_at:text(value.updated_at), request_id:text(value.request_id), code:text(value.code),
    available:value.available === true
  }
}

function normalizeBranchList(value) {
  if(!value||!Array.isArray(value.branches)||value.branches.length>MAX_DISCOVERED_BRANCHES||value.branches.some(b=>!validBranch(b))||typeof value.truncated!=='boolean'||!Number.isInteger(value.unsupported)||value.unsupported<0||value.unsupported>MAX_DISCOVERED_BRANCHES)
    throw new Error(t('updates.invalid_response','Invalid update status received from the server.'))
  return {branches:[...new Set(value.branches)],truncated:value.truncated,unsupported:value.unsupported}
}
function sameConfig(a,b) {
  return !!a && !!b && a.current_sha === b.current_sha && a.repository === b.repository && a.branch === b.branch && a.branch_mode===b.branch_mode
}

export function canCheckUpdate(status) {
  return !!status && status.enabled && !status.pending && TERMINAL.has(status.state) && !!status.current_sha
      && !!status.repository && !!status.branch
}
export function canStartUpdate(status,checked) {
  return canCheckUpdate(status) && sameConfig(status,checked) && checked.available
      && checked.fast_forward!==false && (!status.branch_selection || status.branches.includes(checked.checked_branch))
      && !!checked.latest_sha && checked.latest_sha !== status.current_sha
}

const errorCode = e => text(e?.data?.code) || text(e?.code) || null
const disabledReason = e => ['disabled','unmanaged','configuration_invalid','worker_unavailable'].includes(errorCode(e))
const temporary = e => e?.status === 503 || e?.status === 502 || e?.status === 504 || errorCode(e) === 'update_maintenance' || !e?.status

// Ошибка не означает, что POST не дошёл. Повторять его автоматически нельзя.
export function createUpdateController({
  transport, publish, active = () => true, confirm = () => false,
  schedule = (fn, delay) => setTimeout(fn,delay), cancel = timer => clearTimeout(timer),
  now = () => Date.now()
}) {
  let status = null, checked = null, busy = '', error = null, notice = '', waiting = false
  let timer = null, until = null, disposed = false, uncertain = false
  let attemptedTarget = null, selectedBranch=null, branchList=null, branchError=null
  const alive = () => !disposed && active()
  const clear = () => { if (timer !== null) cancel(timer); timer = null }
  const model = () => ({
    status, checked, busy, error, notice, waiting, attemptedTarget, selectedBranch, branchList, branchError,
    canCheck:!busy && !waiting && canCheckUpdate(status) && (!status?.branch_selection || status.branches.includes(selectedBranch)),
    canInstall:!busy && !waiting && canStartUpdate(status,checked) && (!status?.branch_selection || checked.checked_branch===selectedBranch)
  })
  const paint = () => { if (alive()) publish(model()) }
  const stopWaiting = () => { clear(); waiting=false; until=null; uncertain=false }
  function queuePoll() {
    clear()
    if (!alive()) return
    waiting = true
    if (until === null) until=now()+DEADLINE_MS
    if (now() >= until) {
      waiting=false
      notice='poll_timeout'
      // Не обещаем, что работа закончилась. До нового статуса кнопки установки недоступны.
      status=null; checked=null; uncertain=false; until=null
      paint(); return
    }
    timer=schedule(() => {timer=null; void load(false)},WAIT_MS)
  }
  function markUnavailable(e) {
    stopWaiting(); checked=null
    status=normalizeUpdateStatus({enabled:false,pending:false,state:'disabled',reason:errorCode(e)})
    notice=''; error=e
  }
  function ingest(raw, fromCheck=false) {
    const previous=status
    status=normalizeUpdateStatus(raw)
    if(previous && (previous.repository!==status.repository||previous.branch_mode!==status.branch_mode)){branchList=null;branchError=null}
    if(status.branch_selection) {
      if(status.branch_mode==='repository')status.branches=branchList?.branches||[]
      if(!status.branches.includes(selectedBranch))selectedBranch=status.branches.includes(status.branch)?status.branch:status.branches.includes(status.default_branch)?status.default_branch:status.branches[0]||null
      if(fromCheck && (status.checked_branch!==selectedBranch || typeof raw.fast_forward!=='boolean')) { checked=null; throw new Error(t('updates.invalid_response','Invalid update status received from the server.')) }
    } else selectedBranch=status.branch
    if (fromCheck && status.enabled && !status.pending && (!status.latest_sha || typeof raw.available!=='boolean')) {
      checked=null
      throw new Error(t('updates.invalid_response','Invalid update status received from the server.'))
    }
    if (fromCheck) checked=status
    else if (!sameConfig(status,checked) || status.pending || !status.enabled || (status.branch_selection && checked?.checked_branch!==selectedBranch)) checked=null
    if (status.pending) {
      uncertain=false; error=null; notice=''
      queuePoll()
      return
    }
    const unconfirmed=uncertain && attemptedTarget && status.current_sha!==attemptedTarget
      && status.target_sha!==attemptedTarget
    stopWaiting()
    if (unconfirmed) {
      checked=null
      notice='start_uncertain'
    } else notice=''
    error=null
  }
  async function load(refreshBranches=true) {
    if (!alive() || busy) return
    clear(); busy='status'; paint()
    try {
      const result=await transport.getStatus()
      if (alive()) ingest(result)
      if (alive() && (refreshBranches || (!branchList&&!branchError)) && status?.enabled && status.branch_selection && status.branch_mode==='repository' && !status.pending) {
        checked=null; branchList=null; branchError=null; status.branches=[]; paint()
        try {
          const discovered=normalizeBranchList(await transport.getBranches())
          if(!alive())return
          branchList=discovered;status.branches=discovered.branches
          if(!status.branches.includes(selectedBranch))selectedBranch=status.branches.includes(status.branch)?status.branch:status.branches.includes(status.default_branch)?status.default_branch:status.branches[0]||null
        } catch(e) {
          if(e?.status===401 || e?.status===403)throw e
          branchError=e;selectedBranch=null
        }
      }
    } catch (e) {
      if (!alive()) return
      checked=null
      if (e?.status===401 || e?.status===403) {
        stopWaiting(); status=null; notice='denied'; error=e
      } else if (disabledReason(e)) markUnavailable(e)
      else if (temporary(e) && (waiting || status?.pending || e?.status===503 || errorCode(e)==='update_maintenance')) {
        notice=uncertain?'start_uncertain':'reconnecting'
        error=null
        queuePoll()
      } else {
        stopWaiting(); status=null; notice=''; error=e
      }
    } finally {busy=''; paint()}
  }
  async function check() {
    if (!alive() || busy || waiting || !canCheckUpdate(status) || (status.branch_selection&&!status.branches.includes(selectedBranch))) return
    clear(); busy='check'; checked=null; notice=''; error=null; paint()
    try {
      const result=await transport.check(status.branch_selection?selectedBranch:undefined)
      if (alive()) ingest(result,true)
    } catch (e) {
      if (!alive()) return
      checked=null
      if (e?.status===401 || e?.status===403) {
        status=null; stopWaiting(); notice='denied'; error=e
      } else if (disabledReason(e)) markUnavailable(e)
      else if (e?.status===503 || errorCode(e)==='update_maintenance' || errorCode(e)==='update_in_progress') {
        notice='reconnecting'; error=null; queuePoll()
      } else error=e
    } finally {busy='';paint()}
  }
  async function start() {
    if (!alive() || busy || waiting || !canStartUpdate(status,checked)) return
    const target=checked.latest_sha
    const snapshot=status
    const branch=snapshot.branch_selection?checked.checked_branch:snapshot.branch
    if(snapshot.branch_selection && branch!==selectedBranch)return
    // Подтверждение обязательно: это обновление всего сервера, а не только открытой мастерской.
    if (!confirm({target, repository:snapshot.repository, branch})) return
    if (!alive() || busy || waiting || !canStartUpdate(status,checked) || checked.latest_sha!==target || (snapshot.branch_selection && selectedBranch!==branch)) return
    attemptedTarget=target; checked=null; busy='start'; error=null; notice=''; paint()
    let recheck=false
    try {
      const result=await transport.start({target_sha:target,...(snapshot.branch_selection?{branch}:{})})
      if (alive()) ingest(result)
    } catch (e) {
      if (!alive()) return
      if (e?.status===401 || e?.status===403) {
        stopWaiting(); status=null; notice='denied'; error=e
      } else if (disabledReason(e)) markUnavailable(e)
      else if (temporary(e) && errorCode(e)!=='remote_unavailable') {
        // Ответ мог быть потерян уже после записи запроса worker-у. Только GET, без повторного POST.
        uncertain=true; notice='start_uncertain'; error=null; queuePoll()
      } else {
        error=e; recheck=e?.status===409
        // Устаревший SHA, гонка или отключение: не показываем старое предложение установки.
        if (recheck) {status=null;notice='refresh_required'}
      }
    } finally {busy='';paint()}
    // 409 говорит, что статус мог измениться между проверкой и подтверждением. Не скрываем ошибку:
    // ручная кнопка чтения остаётся доступна, а для уже запущенной операции продолжаем GET.
    if (recheck && errorCode(error)==='update_in_progress' && alive()) queuePoll()
    paint()
  }
  function selectBranch(branch) {
    if(!alive() || busy || waiting || !status?.branch_selection || !status.branches.includes(branch) || branch===selectedBranch)return
    selectedBranch=branch; checked=null; error=null; notice=''; paint()
  }
  return {load,check,start,selectBranch,model,dispose:()=>{disposed=true;clear()}}
}

const STATES={
  idle:['updates.state.idle','Ready to check for updates.'],
  queued:['updates.state.queued','Update request queued.'],
  checking:['updates.state.checking','The update service is checking GitHub.'],
  building:['updates.state.building','Preparing and verifying the new build.'],
  backup:['updates.state.backup','Backing up installation data.'],
  restarting:['updates.state.restarting','Restarting the service. The connection may be interrupted.'],
  rollback:['updates.state.rollback','Restoring the previous version.'],
  succeeded:['updates.state.succeeded','Update completed. Reload the page to use the new interface.'],
  failed:['updates.state.failed','The update did not complete. Check the service status and contact the server administrator.'],
  reverted:['updates.state.reverted','The new version could not be activated. The previous version was restored.'],
  running:['updates.state.running','The update service is working.'],
  disabled:['updates.state.disabled','Updates are disabled.'],
  unavailable:['updates.state.unavailable','The update service could not report a usable status.']
}
const REASONS={
  disabled:['updates.reason.disabled','The server operator has disabled automatic updates.'],
  unmanaged:['updates.reason.unmanaged','This installation is not managed by the deployment update service. Update it manually on the server.'],
  configuration_invalid:['updates.reason.configuration_invalid','The server-side update configuration is incomplete or invalid.'],
  worker_unavailable:['updates.reason.worker_unavailable','The deployment update worker is unavailable. Check the server service.'],
  helper_upgrade_required:['updates.error.helper_upgrade_required','Refresh the managed root helper on the server before choosing a branch.']
}
const ERRORS={
  disabled:REASONS.disabled, unmanaged:REASONS.unmanaged, configuration_invalid:REASONS.configuration_invalid, worker_unavailable:REASONS.worker_unavailable,
  remote_unavailable:['updates.error.remote_unavailable','GitHub could not be checked. Try again after checking the server connection.'],
  target_changed:['updates.error.target_changed','The GitHub target changed after the check. Check again before installing.'],
  already_current:['updates.error.already_current','That version is already installed. Refresh and check again.'],
  update_in_progress:['updates.error.update_in_progress','Another update is already in progress. Checking its status.'],
  invalid_target:['updates.error.invalid_target','The requested revision is invalid. Check for updates again.'],
  branch_not_allowed:['updates.error.branch_not_allowed','This branch is not allowed by the server configuration.'],
  branch_missing:['updates.error.branch_missing','This branch no longer exists on GitHub. Refresh the branch list.'],
  branch_list_unavailable:['updates.error.branch_list_unavailable','Could not retrieve the branch list from GitHub. Refresh status to retry.'],
  helper_upgrade_required:['updates.error.helper_upgrade_required','Refresh the managed root helper on the server before choosing a branch.'],
  not_fast_forward:['updates.error.not_fast_forward','The selected branch is behind or diverged. Merge the changes first or use a separate test installation.']
}
const messageFor=(obj,key,fallback) => Object.hasOwn(obj,key) ? t(...obj[key]) : fallback
function detailError(e) {
  const code=errorCode(e)
  return code && Object.hasOwn(ERRORS,code) ? t(...ERRORS[code]) : String(e?.message || t('updates.error.unknown','The request failed.'))
}
// Strictly allowlisted snapshot protocol. Never stringify server payloads or exceptions:
// even a known endpoint may return a URL, credentials, tenant IDs or arbitrary error text.
const REPORT_NOTICES=new Set(['denied','poll_timeout','start_uncertain','reconnecting','refresh_required'])
const REPORT_BUSY=new Set(['status','check','start'])
const REPORT_CODES=new Set([...Object.keys(REASONS),...Object.keys(ERRORS),
  'update_maintenance','checking','build_failed','backup_failed','restart_failed','health_failed',
  'rollback_failed','rollback_succeeded','target_mismatch','git_failed','invalid_request','lock_busy',
  'internal_error','worker_error','status_unavailable','request_invalid','install_failed','migration_failed',
  'validation_failed','preflight_failed','service_failed','completed','reverted','success','timeout',
  'update_failed','rollback_data_failed','rollback_health_failed','rollback_stop_failed','rollback_backup_invalid'])
const reportEnum=(value,allowed)=>allowed.has(value)?value:value===null||value===undefined||value===''?'none':'unknown'
const reportBool=value=>typeof value==='boolean'?String(value):'unknown'
const reportSha=value=>typeof value==='string'&&value.length===40&&SHA.test(value)?value:null
const reportHttp=value=>Number.isInteger(value)&&value>=100&&value<=599?String(value):'none'
export function updateDiagnosticReport(x={}) {
  const v=x.status, checked=x.checked
  const rows=[
    ['view_status',v?reportEnum(v.state,KNOWN_STATES):'unknown'],
    ['enabled',reportBool(v?.enabled)], ['pending',reportBool(v?.pending)],
    ['installed_revision',reportSha(v?.current_sha)||'unknown'],
    ['checked_revision',reportSha(checked?.latest_sha)||'none'],
    ['pending_revision',v?.pending===true?(reportSha(v.target_sha)||'unknown'):'none'],
    ['view_branch_selection',reportBool(v?.branch_selection)],
    ['view_branch_mode',reportEnum(v?.branch_mode,new Set(['repository','allowlist']))],
    ['view_helper_upgrade_required',reportBool(v?.helper_upgrade)],
    ['fast_forward',reportBool(checked?.fast_forward)],
    ['available',reportBool(checked?.available)],
    ['reason',reportEnum(v?.reason,REPORT_CODES)], ['result_code',reportEnum(v?.code,REPORT_CODES)],
    ['activity',reportEnum(x.busy,REPORT_BUSY)], ['notice',reportEnum(x.notice,REPORT_NOTICES)],
    ['waiting',reportBool(x.waiting)], ['error_code',reportEnum(errorCode(x.error),REPORT_CODES)],
    ['error_http_status',reportHttp(x.error?.status)],
    ['branch_list_error_code',reportEnum(errorCode(x.branchError),REPORT_CODES)],
    ['branch_list_http_status',reportHttp(x.branchError?.status)]
  ]
  return 'ESKIZ update diagnostics v1\n'+rows.map(([key,value])=>`${key}: ${value}`).join('\n')+'\n'
}

// Snapshot the current already-visible state on request. The report stays stable while the
// update controller polls. No upload, no extra endpoint, no clipboard operation on open.
function showUpdateDiagnostic(snapshot,allowed) {
  const report=updateDiagnosticReport(snapshot)
  return modal({
    title:t('updates.diagnostics.title','Update diagnostics'),
    body:`<div class="field"><p class="dim" id="upd-diagnostic-note">${th('updates.diagnostics.note','Snapshot of the update status already loaded on this screen when opened. It does not contain logs, configuration files, repository addresses, branch names, account data or passwords. Review before sharing. Nothing is sent automatically.')}</p><label for="upd-diagnostic-report">${th('updates.diagnostics.preview','Report preview')}</label><textarea class="input" id="upd-diagnostic-report" rows="12" readonly spellcheck="false" aria-describedby="upd-diagnostic-note" style="width:100%;font-family:monospace;font-size:13px;resize:vertical;min-height:120px"></textarea><p class="dim" role="status" id="upd-diagnostic-message"></p></div>`,
    footer:`<button type="button" class="btn ghost" data-close>${th('common.close','Close')}</button><button type="button" class="btn ghost" id="upd-diagnostic-download">${th('updates.diagnostics.download','Download text')}</button><button type="button" class="btn primary" id="upd-diagnostic-copy">${th('updates.diagnostics.copy','Copy report')}</button>`,
    onMount:bg=>{
      const area=$('#upd-diagnostic-report',bg), msg=$('#upd-diagnostic-message',bg)
      area.value=report
      area.focus({preventScroll:true})
      const alive=()=>bg.isConnected&&allowed()
      $('#upd-diagnostic-copy',bg).onclick=async()=>{
        if(!alive())return
        await copyText(report,t('updates.diagnostics.copied','Report copied.'),{
          active:alive,
          onCopied:()=>{msg.textContent=t('updates.diagnostics.copied','Report copied.')},
          onUnavailable:()=>{area.focus();area.select();msg.textContent=t('updates.diagnostics.manual','Automatic copying is unavailable. The text is selected; copy it manually or download the file.')}
        })
      }
      $('#upd-diagnostic-download',bg).onclick=()=>{
        if(!alive())return
        const url=URL.createObjectURL(new Blob([report],{type:'text/plain;charset=utf-8'}))
        const link=document.createElement('a');link.href=url;link.download='eskiz-update-diagnostics.txt';bg.append(link);link.click();link.remove()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
      }
    }
  })
}

function statusText(x) {
  if (x.notice==='denied') return t('updates.denied','This screen is only for the server operator.')
  if (x.notice==='poll_timeout') return t('updates.poll_timeout','Automatic status checks timed out. The update may still be running; refresh the status, do not start an update again blindly.')
  if (x.notice==='start_uncertain') return t('updates.start_uncertain','The start request could not be confirmed. Checking status without sending another update request.')
  if (x.notice==='reconnecting') return t('updates.reconnecting','Waiting for the server to reconnect. The update may be restarting the service.')
  if (x.notice==='refresh_required') return t('updates.refresh_required','Refresh the service status and check GitHub again.')
  if (x.busy==='check') return t('updates.checking','Checking GitHub…')
  if (x.busy==='start') return t('updates.starting','Requesting the update…')
  if (!x.status) return x.busy==='status' ? t('updates.loading','Reading service status…') : t('updates.state.unavailable','The update service could not report a usable status.')
  if (!x.status.enabled) return messageFor(REASONS,x.status.reason,t('updates.state.disabled','Updates are disabled.'))
  if (!x.status.current_sha) return t('updates.untracked','The installed revision could not be verified. Installation from this screen is unavailable.')
  const stateText=['not_fast_forward','branch_not_allowed','branch_missing','target_changed','remote_unavailable','already_current'].includes(x.status.code) ? messageFor(ERRORS,x.status.code,'') : messageFor(STATES,x.status.state,t('updates.state.unavailable','The update service could not report a usable status.'))
  if (!x.status.pending && x.checked && x.checked.latest_sha) {
    const checkedText=x.checked.fast_forward===false? t('updates.error.not_fast_forward','The selected branch is behind or diverged. Merge the changes first or use a separate test installation.') : x.checked.available && x.checked.latest_sha!==x.status.current_sha
      ? t('updates.available','An update is available.')
      : x.checked.latest_sha===x.status.current_sha
        ? t('updates.current','The installed version is up to date.')
        : t('updates.no_install','The checked revision cannot be installed.')
    return x.status.state==='idle' ? checkedText : stateText + ' ' + checkedText
  }
  return stateText
}

export async function updatesView() {
  setPage(t('updates.title','System updates'), '', `<a href="#/admin">${th('nav.control_room','Control Room')}</a>`)
  const view=$('#view')
  const me=window.__me
  const token=routeToken()
  if (!isUpdateOperator(me)) {
    const unverified=isUpdateCandidate(me) && me.update_access!==false
    view.innerHTML=`<div class="card">${unverified
      ? empty('alert',t('updates.verify_unavailable','Server operator access has not been verified.'),t('updates.verify_detail','The service is temporarily unavailable. No update data or controls are displayed until access is verified again.'),`<button type="button" class="btn ghost" id="upd-verify">${th('common.retry','Try again')}</button>`)
      : empty('admin',t('updates.denied','This screen is only for the server operator.'),t('updates.denied_detail','Ordinary shop accounts cannot manage server software.'),`<a class="btn ghost" href="#/">${th('error.back_home','Back to Today')}</a>`)}</div>`
    const retry=$('#upd-verify')
    if(retry) retry.onclick=async()=>{
      if(retry.disabled)return
      retry.disabled=true
      me.update_access=await verifyUpdateOperator(me)
      if(window.__me===me)window.dispatchEvent(new Event('psc:update-access'))
      if(routeIsCurrent(token) && retry.isConnected) await updatesView()
    }
    return
  }
  view.innerHTML=`<div class="card" id="updates-card"><div class="card-b" style="display:grid;gap:16px">
    <div><h2>${th('updates.title','System updates')}</h2><p class="dim">${th('updates.intro','Check and install an approved revision from the server-configured GitHub repository. Updates apply to every shop on this server.')}</p></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px">
      <div class="kv"><span class="dim">${th('updates.repository','GitHub repository (server configuration)')}</span><code id="upd-repo">—</code></div>
      <div class="kv"><span class="dim">${th('updates.active_branch','Installed branch')}</span><code id="upd-branch">—</code></div>
      <div class="kv"><span class="dim">${th('updates.installed','Installed revision')}</span><code id="upd-current">—</code></div>
      <div class="kv"><span class="dim">${th('updates.latest','Latest checked revision')}</span><code id="upd-latest">${th('updates.not_checked','Not checked')}</code></div>
    </div>
    <div id="upd-branch-choice" hidden><label for="upd-select" class="dim">${th('updates.select_branch','Branch to install')}</label><select id="upd-select" class="input" style="width:100%;margin-top:5px"></select><p class="dim">${th('updates.branch_help','The list comes from the configured repository; the server may restrict it. A branch must include the installed revision; downgrades and divergent histories are not supported.')}</p><p id="upd-branch-info" class="dim" role="status" hidden></p></div>
    <p id="upd-helper-note" class="dim" hidden>${th('updates.error.helper_upgrade_required','Refresh the managed root helper on the server before choosing a branch.')}</p>
    <p class="dim">${th('updates.warning','The update service creates a backup before activation and restarts the server. Save open work before installing; other users may temporarily lose access.')}</p>
    <div class="row wrap" style="gap:8px">
      <button class="btn" type="button" id="upd-check" disabled>${th('updates.check','Check GitHub')}</button>
      <button class="btn primary" type="button" id="upd-install" hidden disabled>${th('updates.install','Install update')}</button>
      <button class="btn ghost" type="button" id="upd-refresh">${th('updates.refresh','Refresh status')}</button>
      <button class="btn ghost" type="button" id="upd-diagnostics" disabled>${th('updates.diagnostics.open','Diagnostics')}</button>
      <button class="btn ghost" type="button" id="upd-reload" hidden>${th('updates.reload','Reload page')}</button>
    </div>
    <div id="upd-status" role="status" aria-live="polite"></div>
    <div id="upd-request" class="dim" hidden></div>
    <p id="upd-error" role="alert" style="color:var(--red)" hidden></p>
  </div></div>`
  const card=$('#updates-card')
  const active=()=>card.isConnected && routeIsCurrent(token)
  const set=(id,value)=>{ $('#'+id,card).textContent=value }
  const field=(id,value)=>set(id,value || '—')
  let diagnosticDialog=null
  const render=x=>{
    if(!active())return
    const v=x.status
    field('upd-repo',v?.repository)
    field('upd-branch',v?.branch)
    const select=$('#upd-select',card)
    $('#upd-branch-choice',card).hidden=!v?.branch_selection
    $('#upd-helper-note',card).hidden=!v?.helper_upgrade
    if(v?.branch_selection){
      const existing=Array.from(select.options,o=>o.value)
      if(JSON.stringify(existing)!==JSON.stringify(v.branches)){
        select.replaceChildren(...v.branches.map(b=>{const option=document.createElement('option');option.value=b;option.textContent=b;return option}))
      }
      select.value=x.selectedBranch || ''; select.disabled=!!x.busy || x.waiting || v.pending || !v.branches.length
    }
    const branchInfo=v?.branch_selection && v.branch_mode==='repository' && !v.pending && !x.waiting ? [x.branchError?detailError(x.branchError):x.busy==='status'&&!x.branchList?t('updates.branch_loading','Loading branches from GitHub:'):!x.branchList?.branches.length?t('updates.branch_empty','No supported branches found. Refresh status to retry.'):'' ,x.branchList?.truncated?t('updates.branch_truncated','Showing at most the first 300 branches. The repository has reached the display limit.'):'' ,x.branchList?.unsupported?t('updates.branch_unsupported','Some unsupported branch names were omitted.'): ''].filter(Boolean).join(' ') : ''
    set('upd-branch-info',branchInfo);$('#upd-branch-info',card).hidden=!branchInfo
    field('upd-current',v?.current_sha)
    field('upd-latest',x.checked?.latest_sha || (v?.pending?v.target_sha:null) || t('updates.not_checked','Not checked'))
    const msg=statusText(x)
    set('upd-status',msg)
    $('#upd-status',card).style.color=['failed','reverted'].includes(v?.state)?'var(--red)':''
    const requestInfo=[v?.request_id?t('updates.request','Request: {id}',{id:v.request_id}):'',v?.updated_at?t('updates.updated','Updated: {date}',{date:v.updated_at}):'',v?.code?t('updates.result_code','Result code: {code}',{code:v.code}):''].filter(Boolean).join(' · ')
    set('upd-request',requestInfo);$('#upd-request',card).hidden=!requestInfo
    const error=x.error ? detailError(x.error) : ''
    set('upd-error',error);$('#upd-error',card).hidden=!error
    $('#upd-check',card).disabled=!x.canCheck
    $('#upd-install',card).hidden=!x.canInstall
    $('#upd-install',card).disabled=!x.canInstall
    $('#upd-refresh',card).disabled=!!x.busy
    $('#upd-reload',card).hidden=v?.state!=='succeeded' && v?.state!=='reverted'
    const diagnose=window.__me===me && isUpdateOperator(me) && x.notice!=='denied' && !!(v||x.error||x.notice)
    $('#upd-diagnostics',card).disabled=!diagnose
    if(!diagnose&&diagnosticDialog?.isConnected)closeModal()
  }
  const recordAccess=value=>{
    if(window.__me!==me || me.update_access===value)return
    me.update_access=value
    window.dispatchEvent(new Event('psc:update-access'))
  }
  const getStatus=async()=>{
    try {
      const result=await api.get(BASE+'/status')
      normalizeUpdateStatus(result)
      recordAccess(true)
      return result
    } catch(e) {
      if(e?.status===401 || e?.status===403)recordAccess(false)
      throw e
    }
  }
  const controller=createUpdateController({
    transport:{getStatus,getBranches:()=>api.get(BASE+'/branches'),check:branch=>api.get(BASE+'/check'+(branch?'?branch='+encodeURIComponent(branch):'')),start:body=>api.post(BASE+'/start',body)},
    active,publish:render,
    confirm:({target,repository,branch})=>window.confirm(t('updates.confirm','Install revision {target} from {repository} ({branch})? The update service will back up data and restart the entire server. Save open work before continuing.',{target,repository,branch}))
  })
  $('#upd-select',card).onchange=e=>controller.selectBranch(e.target.value)
  $('#upd-check',card).onclick=()=>void controller.check()
  $('#upd-install',card).onclick=()=>void controller.start()
  $('#upd-refresh',card).onclick=()=>void controller.load()
  $('#upd-reload',card).onclick=()=>location.reload()
  $('#upd-diagnostics',card).onclick=()=>{
    const allowed=()=>active()&&window.__me===me&&isUpdateOperator(me)&&controller.model().notice!=='denied'
    if(!allowed()||$('#upd-diagnostics',card).disabled)return
    diagnosticDialog=showUpdateDiagnostic(controller.model(),allowed)
  }
  await controller.load()
}
