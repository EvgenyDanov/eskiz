// Обновление управляемой установки: HTTP-процесс никогда не выполняет git, npm или shell.
// Он только проверяет публичную ветку и атомарно оставляет строго ограниченный запрос root-worker.
import fs from 'node:fs'
import { join, dirname, basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

export const UPDATE_PATHS = Object.freeze({
  root: '/opt/eskiz',
  releases: '/opt/eskiz/releases',
  current: '/opt/eskiz/current',
  revision: '/opt/eskiz/current/revision',
  status: '/opt/eskiz/update-status.json',
  branch: '/opt/eskiz/current/branch',
  helper: '/usr/local/lib/eskiz/update.sh',
  queueRoot: '/var/lib/eskiz-update',
  requests: '/var/lib/eskiz-update/requests',
  pending: '/var/lib/eskiz-update/requests/pending.json',
  maintenance: '/var/lib/eskiz-update/maintenance',
})
export const DEFAULT_UPDATE_REPOSITORY = 'https://github.com/EvgenyDanov/eskiz.git'
const SHA = /^[0-9a-f]{40}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const isSha = value => typeof value === 'string' && value.length === 40 && SHA.test(value)
const isRequestId = value => typeof value === 'string' && value.length === 36 && UUID.test(value)
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const isIso = value => typeof value === 'string' && value.length === 24 && ISO.test(value) && Number.isFinite(Date.parse(value))
const ACTIVE = new Set(['queued','running','checking','building','backup','restarting','rollback'])
const TERMINAL = new Set(['succeeded','failed','reverted'])
const STAGES = new Set(['checking','building','backup','restarting','rollback','done','reverted','failed'])
const WORKER_CODES = new Set([
  'checking','build_failed','backup_failed','restart_failed','health_failed','rollback_failed',
  'rollback_succeeded','already_current','target_mismatch','git_failed','invalid_request',
  'lock_busy','internal_error','worker_error','status_unavailable','request_invalid',
  'remote_unavailable','install_failed','migration_failed','validation_failed','target_changed',
  'not_fast_forward','branch_not_allowed','branch_missing',
  'preflight_failed','service_failed','completed','reverted','success','timeout','update_failed','rollback_data_failed','rollback_health_failed','rollback_stop_failed','rollback_backup_invalid',
])
const MAX_BRANCHES = 12
const BRANCH_PAGE_SIZE=100, MAX_BRANCH_PAGES=3
export const MAX_DISCOVERED_BRANCHES=BRANCH_PAGE_SIZE*MAX_BRANCH_PAGES
const validBranch = branch => typeof branch === 'string' && branch.trim() === branch && /^[a-zA-Z0-9][a-zA-Z0-9._\/-]{0,99}$/.test(branch) &&
    !branch.includes('..') && !branch.endsWith('.') && branch.split('/').every(s => s && !s.startsWith('.') && !s.endsWith('.lock'))
const MAX_JSON = 4096
const MAX_REMOTE = 65536

export class UpdateError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code }
}
const problem = (status, code, message) => new UpdateError(status, code, message)

export function updateConfiguration(env = process.env) {
  const repository = env.ESKIZ_UPDATE_REPOSITORY || DEFAULT_UPDATE_REPOSITORY
  const branch = env.ESKIZ_UPDATE_BRANCH || 'main'
  const match = typeof repository === 'string' && /^https:\/\/github\.com\/([a-zA-Z0-9][a-zA-Z0-9-]{0,38})\/([a-zA-Z0-9_.-]{1,104})$/.exec(repository)
  const repo = match?.[2]?.replace(/\.git$/, '')
  if (!match || match[0] !== repository || !repo || !/^[a-zA-Z0-9_.-]{1,100}$/.test(repo) || repo === '.' || repo === '..' || repo.endsWith('.')) {
    throw problem(503,'configuration_invalid','Update repository configuration is invalid.')
  }
  if (!validBranch(branch)) {
    throw problem(503,'configuration_invalid','Update branch configuration is invalid.')
  }
  const restriction=env.ESKIZ_UPDATE_ALLOWED_BRANCHES?.trim() || ''
  const extra = restriction ? restriction.split(',').map(s=>s.trim()) : []
  if (extra.length >= MAX_BRANCHES || extra.some(s=>!validBranch(s))) throw problem(503,'configuration_invalid','Allowed update branches are invalid.')
  const branches=Object.freeze([...new Set([branch,...extra])])
  return Object.freeze({ repository: 'https://github.com/'+match[1]+'/'+repo+'.git', owner:match[1], repo, branch, branches, branchMode:restriction?'allowlist':'repository' })
}

// GitHub refs API, только публичная ветка из конфигурации. Не следуем redirect и не отправляем токены.
async function fetchBounded(url,fetcher,limit=MAX_REMOTE,signal=AbortSignal.timeout(10000)) {
    const response = await fetcher(url,{
      method:'GET', redirect:'error', signal,
      headers:{ Accept:'application/vnd.github+json', 'User-Agent':'eskiz-update-check', 'X-GitHub-Api-Version':'2022-11-28' },
    })
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
      try { await response.body?.cancel() } catch { /* Отказ без дальнейшего чтения. */ }
      throw Object.assign(Error('Remote unavailable'),{remoteStatus:response.status})
    }
    const reader = response.body.getReader(), chunks = []
    let size = 0
    try {
      while (true) {
        const {done,value} = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > limit) throw Error('Remote response too large')
        chunks.push(Buffer.from(value))
      }
    } catch (error) {
      try { await reader.cancel() } catch { /* Поток уже закрыт. */ }
      throw error
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function fetchUpdateHead(config, fetcher = globalThis.fetch) {
  try {
    const safe = updateConfiguration({ESKIZ_UPDATE_REPOSITORY:config.repository, ESKIZ_UPDATE_BRANCH:config.branch})
    const branchPath = safe.branch.split('/').map(encodeURIComponent).join('/')
    const url = 'https://api.github.com/repos/'+safe.owner+'/'+safe.repo+'/git/ref/heads/'+branchPath
    const result = await fetchBounded(url,fetcher)
    if (result?.ref !== 'refs/heads/'+safe.branch || result?.object?.type !== 'commit' || !isSha(result.object.sha)) {
      throw Error('Invalid remote ref')
    }
    return result.object.sha
  } catch (error) {
    if(error?.remoteStatus===404)throw problem(409,'branch_missing','The branch no longer exists on GitHub. Refresh the branch list.')
    // Не показываем детали URL, сетевые ошибки, содержимое внешнего ответа или локальные пути.
    throw problem(502,'remote_unavailable','Could not check the configured GitHub branch. Try again.')
  }
}

// The list is discovery only. Every check/start still verifies the exact ref and SHA.
export async function fetchUpdateBranches(config,fetcher=globalThis.fetch) {
  try {
    const safe=updateConfiguration({ESKIZ_UPDATE_REPOSITORY:config.repository,ESKIZ_UPDATE_BRANCH:config.branch})
    const allowed=config.branchMode==='allowlist'?new Set(config.branches):null
    const names=new Set();let truncated=false,unsupported=0
    const signal=AbortSignal.timeout(15000)
    for(let page=1;page<=MAX_BRANCH_PAGES;page++){
      const url='https://api.github.com/repos/'+safe.owner+'/'+safe.repo+'/branches?per_page='+BRANCH_PAGE_SIZE+'&page='+page
      const result=await fetchBounded(url,fetcher,131072,signal)
      if(!Array.isArray(result)||result.length>BRANCH_PAGE_SIZE)throw Error('Invalid branch list')
      for(const row of result){
        if(!row||typeof row.name!=='string'||!isSha(row.commit?.sha))throw Error('Invalid branch record')
        if(!validBranch(row.name)){ unsupported++;continue }
        if(!allowed||allowed.has(row.name))names.add(row.name)
      }
      if(result.length<BRANCH_PAGE_SIZE)break
      if(page===MAX_BRANCH_PAGES)truncated=true
    }
    return {branches:[...names].sort((a,b)=>a===safe.branch?-1:b===safe.branch?1:a.localeCompare(b)),truncated,unsupported}
  } catch { throw problem(502,'branch_list_unavailable','Could not retrieve branches from the configured GitHub repository. Try again.') }
}

// SHA-based comparison, never a user URL or arbitrary ref. Page 2 omits changed-file patches.
export async function fetchFastForward(config,base,head,fetcher=globalThis.fetch) {
  if (!isSha(base) || !isSha(head)) throw problem(400,'invalid_target','Invalid comparison revisions.')
  if (base===head) return true
  try {
    const safe=updateConfiguration({ESKIZ_UPDATE_REPOSITORY:config.repository,ESKIZ_UPDATE_BRANCH:config.branch})
    const url='https://api.github.com/repos/'+safe.owner+'/'+safe.repo+'/compare/'+base+'...'+head+'?per_page=1&page=2'
    const result=await fetchBounded(url,fetcher,262144)
    if (result?.base_commit?.sha!==base || !isSha(result?.merge_base_commit?.sha) || !['ahead','behind','diverged','identical'].includes(result.status)) throw Error('Invalid comparison')
    return result.status==='ahead' && result.merge_base_commit.sha===base
  } catch { throw problem(502,'remote_unavailable','Could not verify the branch history on GitHub. Try again.') }
}

// Проверка прав конкретного участника, а не только владельца организации или роли manager.
export function isUpdateOperator({authEnabled, req, isAdminEmail, sessionSource}) {
  return authEnabled === true && sessionSource === 'member' && !req?.apiKeyAuth && !req?.agentKey && !req?.headers?.authorization &&
    req?.tenant?.status === 'active' && req?.member?.status === 'active' &&
    req?.role === 'owner' && req?.member?.role === 'owner' && req.member.tenant_id === req.tenant.id &&
    typeof isAdminEmail === 'function' && isAdminEmail(req?.tenant?.owner_email) && isAdminEmail(req?.member?.email)
}

const isMissing = error => error?.code === 'ENOENT'
const checkedDir = (path, groupWritable = false) => {
  const st = fs.lstatSync(path)
  if (!st.isDirectory() || st.isSymbolicLink() || st.uid !== 0 || (st.mode & (groupWritable ? 0o007 : 0o022))) throw Error('Unsafe deployment directory')
  if (groupWritable && ((st.mode & 0o070) !== 0o070 || !process.getgroups?.().includes(st.gid))) throw Error('Queue group not available')
}
const readSmall = (path,{rootOwned=false, strictOwnership=false}={}) => {
  let fd
  try {
    const lst = fs.lstatSync(path)
    if (!lst.isFile() || lst.isSymbolicLink() || lst.size > MAX_JSON) throw Error('Not a small regular file')
    fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0))
    const st = fs.fstatSync(fd)
    if (!st.isFile() || !lst.isFile() || lst.isSymbolicLink() || st.ino !== lst.ino || st.dev !== lst.dev || st.size > MAX_JSON) throw Error('Not a small regular file')
    if (strictOwnership && (rootOwned ? st.uid !== 0 || Boolean(st.mode & 0o022) : (st.uid !== process.getuid() && st.uid !== 0) || Boolean(st.mode & 0o077))) throw Error('Unsafe file ownership')
    const buf = Buffer.alloc(MAX_JSON+1)
    let size = 0
    while (size < buf.length) {
      const n = fs.readSync(fd,buf,size,buf.length-size,size)
      if (!n) break
      size += n
    }
    if (size > MAX_JSON) throw Error('File too large')
    return buf.subarray(0,size).toString('utf8')
  } finally { if (fd !== undefined) fs.closeSync(fd) }
}
const jsonSmall = (path, options) => {
  try { const data=JSON.parse(readSmall(path,options)); if (data===null) throw Error('Invalid JSON record'); return data }
  catch (error) { if (isMissing(error)) return null; throw error }
}
const validRequest = r => r && typeof r==='object' && !Array.isArray(r) &&
  ((r.version===1 && Object.keys(r).length===4) || (r.version===2 && Object.keys(r).length===5 && validBranch(r.branch))) &&
  isRequestId(r.request_id) && isSha(r.target_sha) && isIso(r.requested_at)
const validStatus = s => s && typeof s==='object' && !Array.isArray(s) && s.version === 1 && (s.state === 'idle' || ACTIVE.has(s.state) || TERMINAL.has(s.state)) &&
  (s.state === 'idle' || (isRequestId(s.request_id) && isSha(s.target_sha) && isIso(s.updated_at)))
const publicWorkerStatus = s => ({
  state:s.state==='running' && ACTIVE.has(s.stage) ? s.stage : s.state,
  ...(STAGES.has(s.stage) ? {stage:s.stage} : {}),
  ...(isRequestId(s.request_id) ? {request_id:s.request_id} : {}),
  ...(isSha(s.target_sha) ? {target_sha:s.target_sha} : {}),
  ...(isIso(s.updated_at) ? {updated_at:s.updated_at} : {}),
  ...(WORKER_CODES.has(s.code) ? {code:s.code} : {}),
})

export function maintenanceBlocked(path,method,rawUrl) {
  // У /health нет клиентских записей; остальные GET тоже блокируются, так как могут иметь побочные эффекты.
  if (['GET','HEAD'].includes(method) && String(rawUrl).split('?')[0] === '/health') return false
  try { fs.lstatSync(path); return true } catch (error) { return !isMissing(error) }
}
export function updateMaintenanceMiddleware(service) {
  return (req,res,next) => {
    if (!service.maintenanceBlocked(req.method,req.originalUrl || req.url)) return next()
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Retry-After','5')
    return res.status(503).json({error:'System update in progress. Try again shortly.',code:'update_maintenance'})
  }
}

function enqueue(paths, request) {
  const tmp = join(paths.requests,'.pending-'+request.request_id+'.tmp')
  let fd, created=false
  try {
    fd = fs.openSync(tmp,'wx',0o600); created=true
    fs.writeFileSync(fd,JSON.stringify(request)+'\n','utf8')
    fs.fsyncSync(fd)
    fs.closeSync(fd); fd=undefined
    // link() публикует полностью записанный файл одним атомарным действием и никогда не заменяет чужой pending.
    fs.linkSync(tmp,paths.pending)
    try { const dirFd = fs.openSync(paths.requests,fs.constants.O_RDONLY); try { fs.fsyncSync(dirFd) } finally { fs.closeSync(dirFd) } } catch { /* Запрос уже атомарно опубликован. */ }
  } catch (error) {
    if (error?.code === 'EEXIST') throw problem(409,'update_in_progress','An update request is already in progress.')
    throw problem(503,'worker_unavailable','The update worker is unavailable. Try again or contact the operator.')
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* Закрываем только своё соединение. */ }
    if (created) try { fs.unlinkSync(tmp) } catch { /* Не трогаем никакие другие файлы. */ }
  }
}

// Низкоуровневый service допускает подмену путей и проверки HEAD только при тестировании модуля.
// HTTP-маршруты используют исключительно installedUpdates() с фиксированными системными путями.
export function createUpdateService({paths=UPDATE_PATHS, config, currentSha, currentBranch=config.branch, branchSwitch=false,
  latest=branch=>fetchUpdateHead({...config,branch}), discover=()=>fetchUpdateBranches(config), fastForward=(base,head)=>fetchFastForward(config,base,head), strictOwnership=false, clock=()=>new Date(), uuid=randomUUID}) {
  if (!isSha(currentSha)) throw problem(503,'unmanaged','The running revision could not be verified.')
  if (!validBranch(currentBranch)) throw problem(503,'configuration_invalid','The running branch could not be verified.')
  const auto=branchSwitch && config.branchMode==='repository'
  const branches=branchSwitch ? config.branches : [config.branch]
  const base = () => ({enabled:true,current_sha:currentSha,repository:config.repository,branch:branchSwitch?currentBranch:config.branch,
    ...(branchSwitch ? {branch_selection:true,branch_mode:auto?'repository':'allowlist',branches:auto?[]:branches,default_branch:config.branch} : {branch_selection:false,branches:[config.branch],default_branch:config.branch})})
  function selected(value) {
    const branch=value===undefined ? (auto||branches.includes(currentBranch)?currentBranch:config.branch) : value
    if (!validBranch(branch) || (!auto&&!branches.includes(branch))) throw problem(400,'branch_not_allowed','The branch is not allowed by the server configuration.')
    if (!branchSwitch && value!==undefined) throw problem(409,'helper_upgrade_required','Refresh the managed root helper before choosing a branch.')
    return branch
  }
  function status() {
    let pending, worker
    try {
      pending = jsonSmall(paths.pending,{strictOwnership})
      if (pending !== null && !validRequest(pending)) throw Error('Invalid request')
    } catch { return {...base(),state:'unavailable',pending:true,code:'request_invalid'} }
    try {
      worker = jsonSmall(paths.status,{rootOwned:true,strictOwnership})
      if (worker !== null && !validStatus(worker)) throw Error('Invalid status')
    } catch { return {...base(),state:'unavailable',pending:pending!==null,code:'status_unavailable'} }
    if (pending) {
      const matching = worker && worker.request_id === pending.request_id && worker.target_sha === pending.target_sha
      if (matching && (ACTIVE.has(worker.state) || TERMINAL.has(worker.state))) return {...base(),...publicWorkerStatus(worker),pending:true,...(pending.version===2?{target_branch:pending.branch}:{})}
      return {...base(),state:'queued',pending:true,request_id:pending.request_id,target_sha:pending.target_sha,updated_at:pending.requested_at,...(pending.version===2?{target_branch:pending.branch}:{})}
    }
    if (worker) return {...base(),...publicWorkerStatus(worker),pending:ACTIVE.has(worker.state)}
    return {...base(),state:'idle',pending:false}
  }
  function ensureAvailable(s) {
    if (s.state === 'unavailable') throw problem(503,s.code || 'worker_unavailable','Update worker state could not be verified.')
  }
  function ensureNotBusy(s) {
    ensureAvailable(s)
    if (s.pending || ACTIVE.has(s.state)) throw problem(409,'update_in_progress','An update request is already in progress.')
    if (maintenanceBlocked(paths.maintenance,'POST','/api/admin/updates/start')) throw problem(503,'update_maintenance','System update in progress. Try again shortly.')
  }
  async function listBranches() {
    ensureAvailable(status())
    if(!branchSwitch)throw problem(409,'helper_upgrade_required','Refresh the managed root helper before choosing a branch.')
    if(!auto)return {branches, truncated:false, unsupported:0}
    return discover()
  }
  async function check(value) {
    const branch=selected(value)
    const s = status(); ensureAvailable(s)
    let head
    try { head = await latest(branch) } catch (error) { if(error instanceof UpdateError && error.code==='branch_missing')throw error; throw problem(502,'remote_unavailable','Could not check the configured GitHub branch. Try again.') }
    if (!isSha(head)) throw problem(502,'remote_unavailable','Could not verify the configured GitHub branch.')
    const fresh = status(); ensureAvailable(fresh)
    const forward=!branchSwitch || head===currentSha || await fastForward(currentSha,head)
    return {...fresh,latest_sha:head,available:head!==currentSha&&forward,...(branchSwitch?{checked_branch:branch,fast_forward:forward}:{})}
  }
  async function start(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.hasOwn(body,'target_sha') ||
      !Object.keys(body).every(k=>k==='target_sha'||k==='branch') || !isSha(body.target_sha))
      throw problem(400,'invalid_target','A verified target SHA is required.')
    const target = body.target_sha
    if (Object.hasOwn(body,'branch') && !branchSwitch) throw problem(409,'helper_upgrade_required','Refresh the managed root helper before choosing a branch.')
    const branch=selected(body.branch)
    ensureNotBusy(status())
    const checked = await check(body.branch)
    ensureAvailable(checked)
    if (checked.latest_sha !== target) throw problem(409,'target_changed','The branch has changed. Check for updates again.')
    if (branchSwitch && checked.fast_forward!==true) throw problem(409,'not_fast_forward','The target is behind or diverged. Use a separate test installation or merge changes first.')
    if (target === currentSha) throw problem(409,'already_current','The installation already runs this revision.')
    ensureNotBusy(status())
    const request = {version:branchSwitch?2:1,request_id:uuid(),target_sha:target,requested_at:clock().toISOString(),...(branchSwitch?{branch}:{})}
    if (!validRequest(request)) throw problem(503,'worker_unavailable','The update request could not be created.')
    enqueue(paths,request)
    return {...base(),state:'queued',pending:true,request_id:request.request_id,target_sha:target,updated_at:request.requested_at,...(branchSwitch?{target_branch:branch}:{})}
  }
  return Object.freeze({enabled:true,sourceUrl:config.repository.replace(/\.git$/,'')+'/tree/'+currentSha,status,check,start,listBranches,maintenanceBlocked:(method,url)=>maintenanceBlocked(paths.maintenance,method,url)})
}

function disabled(reason, managed=false, sourceUrl=null) {
  const unavailable = () => { throw problem(503,reason,'Managed updates are not available on this installation.') }
  return Object.freeze({
    enabled:false,sourceUrl,status:()=>({enabled:false,reason,current_sha:null,state:'disabled',pending:false}),
    check:unavailable,start:unavailable,listBranches:unavailable,
    maintenanceBlocked:(method,url)=>managed && maintenanceBlocked(UPDATE_PATHS.maintenance,method,url),
  })
}
// Read a bounded root-owned helper prefix; capability is not trusted from the app environment.
export function helperBranchVersion(path=UPDATE_PATHS.helper) {
  let fd
  try {
    const st=fs.lstatSync(path); if(!st.isFile()||st.isSymbolicLink()||st.uid!==0||(st.mode&0o022))return 0
    fd=fs.openSync(path,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0))
    const opened=fs.fstatSync(fd); if(opened.ino!==st.ino||opened.dev!==st.dev||opened.uid!==0||(opened.mode&0o022))return 0
    const prefix=Buffer.alloc(1024), n=fs.readSync(fd,prefix,0,prefix.length,0)
    const lines=prefix.subarray(0,n).toString('utf8').split('\n')
    return lines.includes('# ESKIZ_UPDATE_REQUEST_VERSION=3')?3:lines.includes('# ESKIZ_UPDATE_REQUEST_VERSION=2')?2:0
  } catch { return 0 } finally { if(fd!==undefined)fs.closeSync(fd) }
}
export function installedUpdates(env=process.env) {
  if (env.ESKIZ_UPDATE_ENABLED !== '1' || env.PSC_AUTH !== '1' || env.PSC_DEMO === '1') return disabled('disabled')
  if (process.platform !== 'linux' || !process.getuid || process.getuid() === 0) return disabled('unmanaged')
  let managed = false, sourceUrl = null
  try {
    for (const dir of ['/opt', UPDATE_PATHS.root, UPDATE_PATHS.releases]) checkedDir(dir)
    const currentStat = fs.lstatSync(UPDATE_PATHS.current)
    if (!currentStat.isSymbolicLink() || currentStat.uid !== 0) throw Error('Invalid release pointer')
    const release = fs.realpathSync(UPDATE_PATHS.current)
    const appRoot = fs.realpathSync(resolve(dirname(fileURLToPath(import.meta.url)),'..'))
    if (dirname(release) !== UPDATE_PATHS.releases || appRoot !== release) throw Error('Not running the managed release')
    checkedDir(release)
    managed = true
    const currentSha = readSmall(UPDATE_PATHS.revision,{rootOwned:true,strictOwnership:true}).trim()
    if (!isSha(currentSha)) throw Error('Invalid running revision')
    const config = updateConfiguration(env)
    sourceUrl = config.repository.replace(/\.git$/,'')+'/tree/'+currentSha
    for (const dir of ['/var','/var/lib',UPDATE_PATHS.queueRoot]) checkedDir(dir)
    checkedDir(UPDATE_PATHS.requests,true)
    let currentBranch=config.branch
    try { currentBranch=readSmall(UPDATE_PATHS.branch,{rootOwned:true,strictOwnership:true}).trim() }
    catch (error) { if(!isMissing(error))throw error }
    let branchSwitch=false
    try { for(const dir of ['/usr','/usr/local','/usr/local/lib','/usr/local/lib/eskiz']) checkedDir(dir); branchSwitch=helperBranchVersion()>=(config.branchMode==='repository'?3:2) } catch { /* Legacy helper stays pinned. */ }
    if(!branchSwitch && currentBranch!==config.branch)return disabled('helper_upgrade_required',true,sourceUrl)
    return createUpdateService({paths:UPDATE_PATHS,config,currentSha,currentBranch,branchSwitch,strictOwnership:true})
  } catch (error) {
    // Даже при повреждённой конфигурации очередь обычных запросов закрывается, пока root-worker держит marker.
    return disabled(error?.code==='configuration_invalid'?'configuration_invalid':managed?'worker_unavailable':'unmanaged',managed,sourceUrl)
  }
}

export function updateErrorResponse(error) {
  if (error instanceof UpdateError) return {status:error.status,body:{code:error.code,error:error.message}}
  return {status:503,body:{code:'worker_unavailable',error:'The update worker is unavailable. Try again or contact the operator.'}}
}
