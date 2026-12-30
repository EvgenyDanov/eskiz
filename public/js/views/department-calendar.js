import {api,esc,shopLocale,confirmModal,fmtDate} from '../core.js'
import {t} from '../i18n.js'
const en={
 title:'Work center calendar',intro:'Specify actual opening intervals. Calendar minutes are not production time, assigned capacity, machine availability or a promised completion date.',
 department:'Work center',choose:'Choose work center',load:'Open calendar',noCenters:'Add a work center first.',version:'Saved version',current:'Current version',history:'History',openVersion:'Open version',
 noVersion:'No calendar configured. Empty days are closed only after saving.',timezone:'Calendar timezone',shopTimezone:'Organization timezone',timezoneMissing:'Set an explicit organization timezone in settings first.',timezoneChanged:'The organization timezone differs from this saved version. Review and save a new version before using it as current.',
 archived:'Archived work center: historical review only.',historical:'Historical version: read-only.',weekly:'Weekly opening hours',days:'Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday',
 addShift:'Add interval',remove:'Remove',start:'Start (HH:MM)',end:'End (HH:MM)',closed:'Closed',intervalHelp:'Use 24-hour time, e.g. 08:00–12:00. End 24:00 means midnight. Split overnight shifts into two days. Maximum four intervals per day; no overlap.',
 replicate:'Copy Monday to Tuesday–Friday',exceptions:'Overrides for specific dates',exceptionHelp:'An override replaces the entire day. Leave it without intervals for a holiday or closure.',date:'Date',exceptionReason:'Reason for override',addException:'Add date override',
 reason:'Reason for new version',save:'Save new calendar version',saved:'Calendar saved. No production task was changed.',invalid:'Check dates, time intervals, overlap and reasons.',conflict:'Could not save. The department, timezone or version may have changed; reload explicitly after verifying the draft.',
 loadError:'Could not load calendar.',unsaved:'Discard unsaved calendar changes?',discard:'Discard changes',preview:'Opening minutes in a date range',from:'From (inclusive)',to:'To (inclusive)',calculate:'Calculate from saved version',savedOnly:'Calculation uses the saved version, not the current draft. Maximum 62 days.',
 historicalPreview:'Historical or non-current calendar. Not current available opening time.',day:'Date',minutes:'Opening minutes',total:'Total opening minutes',unknown:'Unavailable (timezone transition)',unknownTotal:'Total unavailable: at least one working day has an ambiguous timezone transition.',weeklySource:'Weekly hours',exceptionSource:'Date override',previewError:'Could not calculate. Check saved version and range.',minuteSuffix:'min',historyMore:'Only the latest 50 versions are listed.',
}
const T=(k,v)=>t('production-rules.calendar.'+k,en[k]??k,v),H=k=>esc(T(k)),E=x=>esc(x??'')
const option=(v,label,sel)=>`<option value="${E(v)}" ${String(v)===String(sel)?'selected':''}>${E(label)}</option>`
const button=(a,k,p='',disabled=false)=>`<button type="button" class="btn ghost rr-action" data-cp-action="${a}" data-cp-target="${E(p)}" ${disabled?'disabled':''}>${H(k)}</button>`
const input=(k,path,value,attr='',disabled=false)=>`<label class="rr-field"><span>${H(k)}</span><input class="input" data-cp-field="${E(path)}" value="${E(value)}" ${attr} ${disabled?'disabled':''}></label>`
const time=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')
const when=v=>{if(typeof v!=='string'||! /^(?:[01]\d|2[0-4]):[0-5]\d$/.test(v)||v.startsWith('24:')&&v!=='24:00')throw Error('time');const [h,m]=v.split(':').map(Number);return h*60+m}
const shifts=x=>x.map(r=>({start:time(r.start),end:time(r.end)}))
const empty=()=>({weekly:Array.from({length:7},()=>[]),exceptions:[]})
function draftOf(saved){return saved?{weekly:saved.calendar.weekly.map(shifts),exceptions:saved.calendar.exceptions.map(x=>({...x,intervals:shifts(x.intervals)}))}:empty()}
function serialize(d){const rows=rs=>rs.map(x=>({start:when(x.start),end:when(x.end)}));return{weekly:d.weekly.map(rows),exceptions:d.exceptions.map(e=>({date:e.date,reason:e.reason.trim(),intervals:rows(e.intervals)}))}}
function formatDate(d){try{return new Intl.DateTimeFormat(shopLocale(),{dateStyle:'medium',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'))}catch{return d}}
const number=n=>new Intl.NumberFormat(shopLocale()).format(n)
export function calendarState(){return {open:false,choice:'',data:null,version:'',draft:empty(),reason:'',from:'',to:'',preview:null,dirty:false,busy:false,message:''}}
function intervalRows(rows,path,disabled){
 return `${rows.length?rows.map((r,i)=>`<div class="rr-row">${input('start',path+'.'+i+'.start',r.start,'maxlength="5" placeholder="08:00"',disabled)}${input('end',path+'.'+i+'.end',r.end,'maxlength="5" placeholder="17:00"',disabled)}${!disabled?button('remove-interval','remove',path+'.'+i):''}</div>`).join(''):'<p class="rr-muted">'+H('closed')+'</p>'}${disabled?'':button('add-interval','addShift',path,rows.length>=4)}`
}
export function renderDepartmentCalendar(registry,s){
 if(!registry||!s)return ''
 const rows=registry.departments??[],d=s.data,selected=d?.selected,archived=Boolean(d?.department.archived),historical=Boolean(selected&&selected.revision!==d.current_revision),disabled=s.busy||archived||historical||!d?.shop_timezone
 const days=T('days').split('|')
 const note=k=>'<p class="rr-muted">'+H(k)+'</p>'
 const menu=rows.length?`<div class="rr-row"><label class="rr-field"><span>${H('department')}</span><select class="input" data-cp-field="choice" ${s.busy?'disabled':''}>${option('',T('choose'),s.choice)}${rows.map(r=>option(r.code,r.name+' ('+r.code+')'+(r.archived?' · '+T('archived'):''),s.choice)).join('')}</select></label>${button('load','load','',s.busy||!s.choice)}</div>`:note('noCenters')
 let editor='',preview=''
 if(d){
  const versionMenu=d.history.length?`<div class="rr-row"><label class="rr-field"><span>${H('version')}</span><select class="input" data-cp-field="version" ${s.busy?'disabled':''}>${d.history.map(v=>option(v.revision,'#'+v.revision+(v.revision===d.current_revision?' · '+T('current'):'')+' · '+v.reason,s.version)).join('')}</select></label>${button('version','openVersion','',s.busy)}</div>`:note('noVersion')
  const week=s.draft.weekly.map((r,i)=>`<div class="rr-condition"><strong>${E(days[i])}</strong>${intervalRows(r,'weekly.'+i,disabled)}</div>`).join('')
  const exceptions=s.draft.exceptions.map((v,i)=>`<div class="rr-condition">${input('date','exceptions.'+i+'.date',v.date,'type="date"',disabled)}${input('exceptionReason','exceptions.'+i+'.reason',v.reason,'maxlength="200"',disabled)}${intervalRows(v.intervals,'exceptions.'+i+'.intervals',disabled)}${disabled?'':button('remove-exception','remove',String(i))}</div>`).join('')
  const save=disabled?'':button('add-exception','addException','',s.draft.exceptions.length>=366)+`<div class="rr-row rr-save">${input('reason','reason',s.reason,'maxlength="500"')}<button class="btn primary rr-action" type="button" data-cp-action="save">${H('save')}</button></div>`
  editor=`<section class="rr-condition"><h3>${E(d.department.name)} · ${E(d.department.code)}</h3><p>${H('shopTimezone')}: <strong>${E(d.shop_timezone||'—')}</strong>${selected?' · '+H('timezone')+': '+E(selected.timezone):''}</p>
   ${!d.shop_timezone?note('timezoneMissing'):''}${selected&&selected.timezone!==d.shop_timezone?note('timezoneChanged'):''}${archived?note('archived'):''}${historical?note('historical'):''}${versionMenu}${d.history_truncated?note('historyMore'):''}${selected?`<p class="rr-muted">#${E(selected.revision)} · ${E(selected.actor)} · ${E(fmtDate(selected.created_at))} · ${E(selected.reason)}</p>`:''}
   <h3>${H('weekly')}</h3>${note('intervalHelp')}${disabled?'':button('replicate','replicate')}${week}
   <h3>${H('exceptions')}</h3>${note('exceptionHelp')}${exceptions}${save}</section>`
  if(selected){
   let result=''
   if(s.preview){
    const pr=s.preview
    const list=pr.days.map(day=>{
     const span=day.intervals.length?E(day.intervals.map(x=>time(x.start)+'–'+time(x.end)).join(', ')):H('closed')
     return `<div class="rr-history-row"><div><strong>${E(formatDate(day.date))}</strong><p>${H(day.source==='exception'?'exceptionSource':'weeklySource')}${day.reason?' · '+E(day.reason):''} · ${span}</p></div><strong>${day.minutes===null?H('unknown'):E(number(day.minutes))+' '+H('minuteSuffix')}</strong></div>`
    }).join('')
    result=`<div class="cp-published"><p>${pr.is_current?'':H('historicalPreview')+' · '}${E(pr.timezone)} · #${pr.revision}</p><p><strong>${H('total')}: ${pr.total_minutes===null?'—':E(number(pr.total_minutes))}</strong></p>${pr.total_minutes===null?note('unknownTotal'):''}<div class="rr-history">${list}</div></div>`
   }
   preview=`<section class="rr-condition"><h3>${H('preview')}</h3>${note('savedOnly')}<div class="rr-row">${input('from','from',s.from,'type="date"',s.busy)}${input('to','to',s.to,'type="date"',s.busy)}${button('preview','calculate','',s.busy)}</div>${result}</section>`
  }
 }
 return `<details class="rr-card rr-calendar" ${s.open?'open':''}><summary>${H('title')}</summary><p class="rr-notice">${H('intro')}</p>${menu}${s.message?'<p role="status">'+E(s.message)+'</p>':''}${editor}${preview}</details>`
}
const pathParts=p=>p.split('.'),target=(root,p)=>pathParts(p).reduce((a,k)=>a[k],root)
const set=(root,p,v)=>{const a=pathParts(p),key=a.pop();a.reduce((o,k)=>o[k],root)[key]=v}
export function calendarInput(s,el,display){
 const p=el.dataset.cpField
 if(!p||s.busy)return false
 if(['choice','version','from','to','reason'].includes(p)){s[p]=el.value;if(p==='reason')s.dirty=true;if(p==='choice'){const b=el.closest('.rr-calendar')?.querySelector('[data-cp-action="load"]');if(b)b.disabled=!s.choice}if(p==='from'||p==='to'){s.preview=null;el.closest('.rr-calendar')?.querySelector('.cp-published')?.remove()}}
 else {set(s.draft,p,el.value);s.dirty=true}
 return true
}
export function calendarAction(s,el,{display,current}){
 const a=el.dataset.cpAction,p=el.dataset.cpTarget??''
 if(!a||s.busy)return false
 s.open=true;s.message=''
 const base=code=>'/api/production/departments/'+encodeURIComponent(code)+'/calendar'
 const load=async(code,rev)=>{
  s.busy=true;display()
  try{const response=await api.get(base(code)+(rev?'?revision='+encodeURIComponent(rev):''));if(!current())return;assign(response);s.choice=code}
  catch{s.message=T('loadError')}
  finally{if(current()){s.busy=false;display()}}
 }
 const assign=response=>{s.data=response;s.version=String(response.selected?.revision??'');s.draft=draftOf(response.selected);s.reason='';s.dirty=false;s.preview=null;s.from=response.today||'';s.to=response.today||''}
 const discard=fn=>s.dirty?confirmModal(T('discard'),T('unsaved'),()=>{if(current())return fn()},T('discard')):fn()
 if(a==='load'){if(s.choice)discard(()=>load(s.choice));return true}
 if(a==='version'){if(s.data&&s.version)discard(()=>load(s.data.department.code,s.version));return true}
 if(a==='preview'){
  if(!s.data?.selected)return true
  const {department,selected}=s.data;s.busy=true;s.preview=null;display()
  api.get(base(department.code)+'/preview?'+new URLSearchParams({revision:String(selected.revision),from:s.from,to:s.to})).then(x=>{if(current())s.preview=x}).catch(()=>{s.message=T('previewError')}).finally(()=>{if(current()){s.busy=false;display()}})
  return true
 }
 if(!s.data||s.data.department.archived||!s.data.shop_timezone||s.data.selected&&s.data.selected.revision!==s.data.current_revision)return true
 if(a==='save'){
  let payload;try{payload={calendar:serialize(s.draft),reason:s.reason.trim(),timezone:s.data.shop_timezone,expected_revision:s.data.current_revision}}catch{s.message=T('invalid');display();return true}
  s.busy=true;display();api.post(base(s.data.department.code),payload).then(x=>{if(current()){assign(x);s.message=T('saved')}}).catch(e=>{s.message=T(e.status===400?'invalid':'conflict')}).finally(()=>{if(current()){s.busy=false;display()}});return true
 }
 if(a==='replicate')for(let i=1;i<=4;i++)s.draft.weekly[i]=structuredClone(s.draft.weekly[0])
 else if(a==='add-interval'){const r=target(s.draft,p);if(r.length<4)r.push({start:'',end:''})}
 else if(a==='remove-interval'){const parts=pathParts(p),i=Number(parts.pop());target(s.draft,parts.join('.')).splice(i,1)}
 else if(a==='add-exception'){if(s.draft.exceptions.length<366)s.draft.exceptions.push({date:'',reason:'',intervals:[]})}
 else if(a==='remove-exception')s.draft.exceptions.splice(Number(p),1)
 else return true
 s.dirty=true;display();return true
}
