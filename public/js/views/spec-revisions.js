import { api, esc, fmtDate, fmtTime, shopNumber, announce } from '../core.js'
import { t, th } from '../i18n.js'
import { mountSpecMaterialDemands } from './spec-material-demands.js'

const T=(k,f,p)=>t('order-workspace.spec.'+k,f,p)
const H=(k,f,p)=>th('order-workspace.spec.'+k,f,p)
const id=x=>Number.isSafeInteger(x)&&x>0
const array=x=>Array.isArray(x)?x:[]
const string=x=>typeof x==='string'?x:''
const own=(o,k)=>o&&Object.hasOwn(o,k)
const statuses={draft:'Draft',submitted:'Awaiting decision',recorded:'Approval recorded',rejected:'Changes requested'}
const events={create:'Version saved',created:'Version saved',submit:'Marked as submitted',approve:'Client approval recorded',reject:'Client changes recorded'}
const channels={email:'Email',messenger:'Messenger',phone:'Phone',document:'Document',in_person:'In person',other:'Other'}
const fieldLabels={title:'Title',decoration:'Application method',garment:'Garment',quantities:'Quantity breakdown',due_date:'Due date',rush:'Rush',rush_days:'Rush days',notes:'Notes',sizes:'Sizes',pieces:'Pieces'}
const objectLabels={description:'Description',name:'Name',title:'Title',garment:'Garment',decoration:'Application method',qty:'Quantity',quantity:'Quantity',sizes:'Sizes',color:'Color',colour:'Color',sku:'SKU',style:'Style',placement:'Placement',role:'File role',type:'Type',version:'Version',mime:'File type',size:'Bytes',original_name:'File name',filename:'File name',sha256:'SHA-256',digest:'SHA-256',digest_status:'Checksum status',available:'Available',id:'Record ID',unit_price:'Unit price',unit_cost:'Unit cost',total:'Total',amount:'Amount',currency:'Currency',tax:'Tax',tax_rate:'Tax rate',subtotal:'Subtotal',discount:'Discount',notes:'Notes',created_at:'Created at',status:'Status',hash:'SHA-256',garment_color:'Garment color',detail:'Details',source:'Source',purpose:'Purpose',integrity:'File integrity',recorded_sha256:'Recorded SHA-256',estimate_id:'Estimate ID',estimate_number:'Estimate number',commercial_revision:'Commercial revision',terms_snapshot:'Saved terms',items:'Estimate items',taxable:'Taxable'}
const label=(key)=>T('field.'+key,fieldLabels[key]||objectLabels[key]||'Field')
const state=s=>own(statuses,s)?T('status.'+s,statuses[s]):T('unknown','Not recorded')
const tone=s=>s==='recorded'?'good':s==='rejected'?'bad':s==='submitted'?'warn':'neutral'
const badge=s=>'<span class="ow-pill ow-'+tone(s)+'">'+esc(state(s))+'</span>'
const date=x=>{if(!x)return T('unknown','Not recorded');const d=new Date(typeof x==='string'&&/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(x)?x.replace(' ','T')+'Z':x);return Number.isFinite(d.getTime())?fmtDate(d)+' · '+fmtTime(d):T('unknown','Not recorded')}
const version=n=>T('version','Version {n}',{n:id(n)?shopNumber(n):'?'})
const nil=()=>'<span class="ow-sr-empty">'+H('unknown','Not recorded')+'</span>'
const positionSources={job_lines:'Order positions',job_legacy:'Legacy order record',estimate_reference:'Estimate reference only',estimate:'Estimate positions'}
const integrityStates={verified:'Checksum verified',unavailable:'File unavailable',unverified:'Checksum not verified',mismatch:'Checksum mismatch'}
const fileRoles={proof:'Proof',source:'Original artwork',production:'Production file'}
const fileStatuses={draft:'Draft',sent:'Sent',approved:'Artwork approved',rejected:'Changes requested'}
const warningMessages={attachment_unavailable:'Some file contents are unavailable; only their recorded metadata is captured.',attachment_unverified:'Some file checksums could not be verified.',attachment_mismatch:'An attachment differs from its stored checksum.',estimate_association_missing:'The linked estimate could not be verified.',legacy_quantity_unstructured:'Legacy quantities are not structured.',estimate_items_not_production_plan:'Estimate positions are a reference, not a production plan.',items_unavailable:'No item breakdown is available.',history_truncated:'Only the most recent saved versions are shown.',spec_source_invalid:'The source contains malformed or oversized data.',spec_attachment_changed:'A stored attachment changed since upload. Restore it or upload a new file before capturing.',spec_capture_unavailable:'The source cannot be captured.'}
const warningBlock=warnings=>array(warnings).length?'<div class="ow-notice"><ul class="ow-sr-warnings">'+[...new Set(warnings)].map(k=>'<li>'+esc(own(warningMessages,k)?T('warning.'+k,warningMessages[k]):T('warning.unknown','Some source information could not be verified.'))+'</li>').join('')+'</ul></div>':''
const knownMethod={ 'Screen Print':['board.press','Screen Print'],'Screen printing':['board.press','Screen printing'],DTF:['board.dtf','DTF'],Embroidery:['board.embroidery','Embroidery'],'UV DTF':['board.uvdtf','UV DTF'] }
function value(x,key='',depth=0){
  if(x===null||x===undefined||x==='')return nil()
  if(typeof x==='boolean')return x?H('yes','Yes'):H('no','No')
  if(typeof x==='number')return Number.isFinite(x)?esc(shopNumber(x)):nil()
  if(typeof x==='string'){
    if(['source','position_source'].includes(key)&&own(positionSources,x))return H('positionSource.'+x,positionSources[x])
    if(key==='integrity'&&own(integrityStates,x))return H('integrity.'+x,integrityStates[x])
    if(key==='role'&&own(fileRoles,x))return H('fileRole.'+x,fileRoles[x])
    if(key==='status'&&own(fileStatuses,x))return H('fileStatus.'+x,fileStatuses[x])
    if(key==='decoration'&&own(knownMethod,x))return esc(t(...knownMethod[x]))
    if(['due_date','created_at'].includes(key))return esc(fmtDate(x))
    return '<span class="ow-sr-value">'+esc(x)+'</span>'
  }
  if(depth>=6)return '<span class="ow-sr-empty">'+H('structured','Structured value')+'</span>'
  if(Array.isArray(x))return x.length?'<ol class="ow-sr-array">'+x.map(v=>'<li>'+value(v,'',depth+1)+'</li>').join('')+'</ol>':nil()
  if(typeof x==='object'){
    const pairs=Object.entries(x).filter(([k])=>key==='sizes'||own(objectLabels,k)||own(fieldLabels,k))
    return pairs.length?'<dl class="ow-sr-object">'+pairs.map(([k,v])=>'<div><dt>'+esc(key==='sizes'?k:label(k))+'</dt><dd>'+value(v,k,depth+1)+'</dd></div>').join('')+'</dl>':nil()
  }
  return nil()
}
const pathLabel=path=>{
  if(path==='/positions')return T('positions','All positions')
  if(path==='/position_source')return T('positionSource','Position source')
  if(path==='/raw_position_fingerprints')return T('rawFingerprints','Exact source fingerprints (including fields not displayed here)')
  if(path==='/attachments')return T('attachments','File manifest')
  if(path==='/commercial')return T('commercial','Commercial data')
  const k=string(path).match(/^\/fields\/([a-z_]+)$/)?.[1]
  return own(fieldLabels,k)?label(k):T('unknownField','Other field')
}
const safePath=(path,manager,financial)=>{
  if(path==='/positions'||path==='/attachments'||path==='/position_source')return true
  if(path==='/commercial')return financial
  if(path==='/raw_position_fingerprints')return manager&&financial
  const k=string(path).match(/^\/fields\/([a-z_]+)$/)?.[1]
  return own(fieldLabels,k)&&(k!=='notes'||manager)
}
const safeValue=(obj,financial,manager)=>{
  if(Array.isArray(obj))return obj.map(x=>safeValue(x,financial,manager))
  if(obj&&typeof obj==='object')return Object.fromEntries(Object.entries(obj).filter(([k])=>(financial||!['unit_price','unit_cost','total','amount','currency','tax','tax_rate','subtotal','discount','price','commercial','cost'].includes(k))&&(manager||!['notes','note','detail','evidence','client_name','client_at'].includes(k))).map(([k,v])=>[k,safeValue(v,financial,manager)]))
  return obj
}
const allowed=(list,workspace)=>({
  write:list?.capabilities?.write===true&&workspace?.capabilities?.sales===true,
  financial:list?.capabilities?.financial===true&&workspace?.capabilities?.finance===true,
})
const heading=()=>'<div class="ow-panel-heading"><h2>'+H('title','Specification versions')+'</h2><p>'+H('intro','Keep an immutable record of each specification and compare it with the previous version.')+'</p></div>'
const notice=()=>'<aside class="ow-notice">'+H('safety','This history does not approve any artwork, change the live order, release production, or send messages. Client decisions are recorded manually.')+'</aside>'
const errorText=e=>{
  if([403,404].includes(e?.status))return T('denied','Version history is unavailable or access was denied.')
  if(e?.status===409)return T('conflict','The version or the underlying order changed. Refresh the history and review before trying again.')
  if(e?.status===429)return T('rateLimit','Too many requests. Try again shortly.')
  return T('failed','Could not save or load version history. Try again.')
}
const statusLine=(text='',error=false)=>'<p class="ow-sr-message'+(error?' is-error':'')+'" role="status" aria-live="polite">'+esc(text)+'</p>'
function listRow(r,selected,manager){
  const n=version(r.number), note=manager?string(r.note):''
  return '<button class="ow-sr-version'+(r.id===selected?' selected':'')+'" type="button" data-spec-version="'+r.id+'" aria-pressed="'+(r.id===selected)+'"><div><strong>'+esc(n)+'</strong>'+badge(r.status)+'</div><small>'+esc(date(r.created_at))+(r.created_by?' · '+esc(r.created_by):'')+'</small>'+(note?'<p>'+esc(note)+'</p>':'')+'</button>'
}
function eventRows(detail,permissions){
  const rows=array(detail.events)
  return rows.length?'<ol class="ow-sr-events">'+rows.map(e=>{
    const action=own(events,e.action)?T('event.'+e.action,events[e.action]):T('unknownEvent','Recorded event')
    const who=e.actor?esc(e.actor):H('unknown','Not recorded')
    const decision=permissions.write&&['approve','reject'].includes(e.action)
    return '<li><div><strong>'+esc(action)+'</strong><small>'+who+' · '+esc(date(e.at))+'</small></div>'+(decision?'<dl class="ow-sr-evidence"><div><dt>'+H('clientName','Client representative')+'</dt><dd>'+value(e.client_name)+'</dd></div><div><dt>'+H('decisionDate','Decision date')+'</dt><dd>'+esc(date(e.client_at))+'</dd></div><div><dt>'+H('source','Evidence source')+'</dt><dd>'+esc(own(channels,e.source)?T('channel.'+e.source,channels[e.source]):T('unknown','Not recorded'))+'</dd></div><div><dt>'+H('evidence','Evidence or reference')+'</dt><dd>'+value(e.evidence)+'</dd></div></dl>':'')+'</li>'
  }).join('')+'</ol>':'<div class="ow-empty">'+H('noEvents','No events recorded.')+'</div>'
}
function snapshot(s,p){
  if(!s||typeof s!=='object')return ''
  const rows=Object.entries(s.fields||{}).filter(([k])=>own(fieldLabels,k)&&(k!=='notes'||p.write)).map(([k,v])=>'<div><dt>'+esc(label(k))+'</dt><dd>'+value(safeValue(v,p.financial,p.write),k)+'</dd></div>')
  return '<details class="ow-sr-snapshot"><summary>'+H('snapshot','Saved specification')+'</summary>'+warningBlock(s.warnings)+'<p class="ow-muted">'+H('positionSource','Position source')+': '+value(s.position_source,'position_source')+'</p><dl class="ow-sr-object">'+rows.join('')+'</dl><h4>'+H('positions','All positions')+'</h4>'+value(safeValue(s.positions,p.financial,p.write))+'<h4>'+H('attachments','File manifest')+'</h4>'+value(safeValue(s.attachments,p.financial,p.write))+(p.financial&&s.commercial?'<h4>'+H('commercial','Commercial data')+'</h4>'+value(safeValue(s.commercial,true,p.write)):'')+'</details>'
}
function actionForm(revision,p,latestId){
  if(!p.write||revision.id!==latestId)return ''
  if(revision.status==='draft')return '<section class="ow-sr-next"><div><h4>'+H('nextStep','Next step')+'</h4><p class="ow-muted">'+H('submitHint','Only marks this saved version as submitted; no message is sent.')+'</p></div><button type="button" class="btn primary" data-spec-submit>'+H('submit','Mark as submitted')+'</button></section>'
  if(revision.status!=='submitted')return ''
  return '<form class="ow-sr-decision" aria-labelledby="ow-sr-decision-title"><h4 id="ow-sr-decision-title">'+H('recordDecision','Record a client decision')+'</h4><p class="ow-muted">'+H('manualHint','Enter evidence of a decision already made by the client. This is not online consent.')+'</p><fieldset class="ow-sr-fields"><legend class="sr-only">'+H('decisionDetails','Decision details')+'</legend><label>'+H('clientName','Client representative')+'<input name="client_name" class="input" required maxlength="160" autocomplete="off"></label><label>'+H('source','Evidence source')+'<select name="source" required class="input"><option value="">'+H('choose','Select…')+'</option>'+Object.entries(channels).map(([v,f])=>'<option value="'+v+'">'+H('channel.'+v,f)+'</option>').join('')+'</select></label><label class="ow-sr-date">'+H('decisionDateLocal','Decision date and time (this device)')+'<input name="client_at" class="input" type="datetime-local" required></label></fieldset><label>'+H('evidence','Evidence or reference')+'<textarea name="evidence" class="input" rows="3" maxlength="1000" required aria-describedby="ow-sr-evidence-help"></textarea><small class="ow-muted" id="ow-sr-evidence-help">'+H('evidenceHint','For example: message date and reference, document number')+'</small></label><div class="ow-sr-actions"><button class="btn primary" type="submit" value="approve">'+H('recordApproval','Record approval')+'</button><button class="btn ghost" type="submit" value="reject">'+H('recordRejection','Record changes requested')+'</button></div></form>'
}
export function renderSpecDetail(detail,p,list){
  const r=detail?.revision
  if(!r||!id(r.id))return '<div class="ow-empty">'+H('chooseVersion','Select a saved version.')+'</div>'
  const parent=array(list?.revisions).find(v=>v.id===r.parent_id)
  const changes=array(detail.diff?.changes).filter(c=>safePath(c.path,p.write,p.financial))
  const diff=r.parent_id?'<div class="ow-sr-compare-heading"><h4>'+H('comparison','Changes from previous version')+'</h4><span>'+esc(parent?version(parent.number):T('previous','Previous version'))+' → '+esc(version(r.number))+'</span></div>'+(detail.diff?.whole_order?'<p class="ow-notice">'+H('wholeOrder','Position identities are not available in this record. The positions are compared as a whole; no line matching is inferred.')+'</p>':'')+(changes.length?'<div class="ow-sr-diff">'+changes.map(c=>'<div class="ow-sr-change"><h5>'+esc(pathLabel(c.path))+'</h5><div class="ow-sr-columns"><div class="ow-sr-before"><span class="ow-sr-diff-label">− '+H('before','Before')+'</span>'+value(safeValue(c.before,p.financial,p.write),string(c.path).split('/').at(-1))+'</div><div class="ow-sr-after"><span class="ow-sr-diff-label">+ '+H('after','After')+'</span>'+value(safeValue(c.after,p.financial,p.write),string(c.path).split('/').at(-1))+'</div></div></div>').join('')+'</div>':'<p class="ow-empty">'+H('noChanges','No visible changes to these fields.')+'</p>'):'<p class="ow-notice">'+H('initial','First saved version. There is no earlier version to compare.')+'</p>'
  return '<div class="ow-sr-detail-top"><div><h3>'+esc(version(r.number))+'</h3><p class="ow-muted">'+esc(date(r.created_at))+(r.created_by?' · '+esc(r.created_by):'')+'</p></div>'+badge(r.status)+'</div>'+(r.status==='recorded'?'<p class="ow-notice">'+H('historicalApproval','Approval was recorded for this exact historical version; later versions and current production readiness are separate.')+'</p>':'')+diff+actionForm(r,p,list?.latest_id)+snapshot(r.snapshot,p)+'<h4>'+H('events','Version events')+'</h4>'+eventRows(detail,p)
}
export function renderSpecPanel(list,detail,workspace,{selected=null,message='',error=false,busy=false}={}){
  const p=allowed(list,workspace),rows=array(list?.revisions).filter(r=>id(r.id)&&id(r.number)),latest=rows.find(r=>r.id===list?.latest_id)
  return heading()+notice()+'<section class="ow-card ow-sr-history"><div class="ow-sr-header"><div><h3>'+H('history','Version history')+'</h3><p class="ow-muted">'+(latest?H('latest','Latest saved: {version}',{version:version(latest.number)}):H('noVersions','No specification versions saved yet.'))+'</p></div>'+(latest?badge(latest.status):'')+'<button type="button" class="btn ghost" data-spec-refresh>'+H('refresh','Refresh')+'</button></div>'+
    (p.write?'<form class="ow-sr-capture"><p class="ow-muted ow-sr-capture-help" id="ow-sr-capture-help">'+H('captureHint','Captures the current order as a new immutable version. Edit the source order in its usual screen before saving another version.')+'</p><label>'+H('changeNote','What changed? (optional)')+'<input name="note" class="input" maxlength="500" aria-describedby="ow-sr-note-help"><small class="ow-muted" id="ow-sr-note-help">'+H('noteHint','For example: changed garment color')+'</small></label><button class="btn primary" type="submit" '+(busy||!list.source_hash?'disabled':'')+'>'+H('saveVersion','Save current specification as a version')+'</button>'+(!list.source_hash?'<p class="ow-notice">'+H('sourceUnavailable','The source is unavailable or could not be verified. No version can be saved.')+'</p>':'')+'</form>':'')+'</section>'+
    warningBlock(list.warnings)+statusLine(message,error)+'<div class="ow-sr-layout"><section class="ow-card ow-sr-list"><h3>'+H('versions','Versions')+'</h3>'+(rows.length?'<div class="ow-sr-version-list">'+rows.map(r=>listRow(r,selected,p.write)).join('')+'</div>':'<div class="ow-empty">'+H('noVersions','No specification versions saved yet.')+'</div>')+'</section><section class="ow-card ow-sr-detail" aria-live="polite">'+renderSpecDetail(detail,p,list)+'</section></div>'
}
export function specRevisionsPlaceholder(){return heading()+notice()+'<div class="ow-card ow-loading" role="status">'+H('loading','Loading versions…')+'</div>'}
function requestId(){if(typeof crypto.randomUUID==='function')return crypto.randomUUID();const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const x=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20)}
export function mountSpecRevisions(panel,workspace,isCurrent){
  const url='/api/order-workspace/'+workspace.kind+'/'+workspace.id+'/spec-revisions'
  let list=null,detail=null,selected=null,busy=false,sequence=0
  const current=()=>isCurrent()&&panel.isConnected
  const display=(message='',error=false)=>{
    if(!current())return
    panel.innerHTML=list?renderSpecPanel(list,detail,workspace,{selected,message,error,busy}):specRevisionsPlaceholder()+(message?statusLine(message,error):'')
    if(!list){if(message){const retry=document.createElement('button');retry.type='button';retry.className='btn ghost';retry.textContent=T('refresh','Refresh');retry.onclick=()=>load();panel.append(retry)}return}
    const p=allowed(list,workspace)
    const versions=panel.querySelector('.ow-sr-version-list'),selectedButton=versions?.querySelector('.selected');if(selectedButton&&versions.scrollHeight>versions.clientHeight){const top=selectedButton.getBoundingClientRect().top-versions.getBoundingClientRect().top+versions.scrollTop;if(top<versions.scrollTop||top+selectedButton.offsetHeight>versions.scrollTop+versions.clientHeight)versions.scrollTop=Math.max(0,top)}
    if(p.write&&workspace.kind==='job'&&detail?.revision?.status==='recorded'&&detail.revision.id===list.latest_id&&!busy){
      const host=document.createElement('section');host.className='ow-card ow-smd'
      const detailPanel=panel.querySelector('.ow-sr-detail');const approvalNotice=detailPanel.querySelector('.ow-notice');if(approvalNotice)approvalNotice.after(host);else detailPanel.append(host)
      mountSpecMaterialDemands(host,workspace.id,detail.revision.id,current)
    }
    panel.querySelector('[data-spec-refresh]').onclick=()=>load(selected)
    for(const b of panel.querySelectorAll('[data-spec-version]'))b.onclick=()=>{if(!busy)select(Number(b.dataset.specVersion))}
    const capture=panel.querySelector('.ow-sr-capture')
    if(capture&&p.write)capture.onsubmit=e=>{e.preventDefault();if(busy||!list.source_hash)return;const data=new FormData(capture);mutate(url,{base_id:id(list.latest_id)?list.latest_id:null,source_hash:list.source_hash,request_id:requestId(),note:string(data.get('note')).trim()})}
    const submit=panel.querySelector('[data-spec-submit]')
    if(submit&&p.write)submit.onclick=()=>event('submit',{})
    const decision=panel.querySelector('.ow-sr-decision')
    if(decision&&p.write)decision.onsubmit=e=>{
      e.preventDefault();if(busy||!decision.reportValidity())return
      const action=e.submitter?.value;if(!['approve','reject'].includes(action))return
      const data=new FormData(decision),when=new Date(string(data.get('client_at')))
      if(!Number.isFinite(when.getTime()))return
      event(action,{client_name:string(data.get('client_name')).trim(),client_at:when.toISOString(),source:string(data.get('source')),evidence:string(data.get('evidence')).trim()})
    }
  }
  function validList(data){return data&&data.scope?.kind===workspace.kind&&data.scope?.id===workspace.id&&Array.isArray(data.revisions)}
  async function load(preferred=null,message=''){
    if(!current())return
    const seq=++sequence;busy=true;display()
    try{
      const data=await api.get(url)
      if(!current()||seq!==sequence)return
      if(!validList(data))throw Error('invalid scope')
      list=data
      selected=array(data.revisions).some(r=>r.id===preferred)?preferred:data.latest_id
      detail=null
      if(id(selected)){
        const d=await api.get(url+'/'+selected)
        if(!current()||seq!==sequence)return
        if(d?.revision?.id!==selected)throw Error('invalid version')
        detail=d
      }
      busy=false;display(message);if(message)announce(message)
    }catch(e){if(current()&&seq===sequence){busy=false;display(errorText(e),true)}}
  }
  async function select(n){if(!id(n)||!list?.revisions.some(r=>r.id===n)||busy)return;const seq=++sequence;busy=true;selected=n;detail=null;display()
    try{const d=await api.get(url+'/'+n);if(!current()||seq!==sequence)return;if(d?.revision?.id!==n)throw Error('invalid version');detail=d;busy=false;display()}catch(e){if(current()&&seq===sequence){busy=false;display(errorText(e),true)}}
  }
  async function mutate(endpoint,body){if(busy||!current())return;busy=true
    const focus=document.activeElement;for(const b of panel.querySelectorAll('button,input,textarea,select'))b.disabled=true
    const status=panel.querySelector('.ow-sr-message');if(status)status.textContent=T('saving','Saving…')
    try{const result=await api.post(endpoint,body);if(!current())return;busy=false;await load(result?.revision?.id||selected,T('saved','Version history saved.'))}catch(e){if(current()){busy=false;for(const b of panel.querySelectorAll('button,input,textarea,select'))b.disabled=false;if(status){status.textContent=errorText(e);status.classList.add('is-error')}focus?.focus?.()}}
  }
  function event(action,extra){const r=detail?.revision;if(!r||!id(r.id)||!allowed(list,workspace).write)return
    mutate(url+'/'+r.id+'/events',{action,expected_status:r.status,hash:r.hash,request_id:requestId(),...extra})
  }
  load()
}
