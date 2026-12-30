import {esc,fmtDate,fmtTime,shopLocale} from '../core.js'
import {t} from '../i18n.js'
const en={
 title:'Planned window',none:'No planned window',actualStart:'Actual open session started: {time}',actualReport:'Last recorded output: {time}',
 edit:'Plan or correct window',help:'Advisory plan only. Dates do not reserve capacity, authorize work or promise a deadline. Dependencies and opening calendars are not checked automatically.',
 timezone:'Shop timezone: {zone}',timezoneMissing:'Set an explicit organization timezone in settings before entering dates.',
 timezoneChanged:'Saved window uses a different timezone. Its original local times and UTC instants are retained. Enter both new local times explicitly if correcting it.',
 startDate:'Start date',startTime:'Start time (24 h)',endDate:'End date',endTime:'End time (24 h)',reason:'Reason for planning or correction',save:'Save planned window',clear:'Clear planned window',history:'Planning history',emptyHistory:'No planning events yet.',historyMore:'Latest 50 corrections shown.',
 version:'Revision {n}',cleared:'Window cleared',saved:'Planning window saved. Actual progress is unchanged.',failed:'Could not save planned window.',
 task_schedule_invalid:'Check local dates, end after start, reason and a maximum interval of 366 days.',
 task_schedule_dst:'This local time is ambiguous or nonexistent due to a timezone transition. Choose a uniquely defined time.',
 task_schedule_timezone:'The organization timezone is not set or changed. Refresh and verify dates.',
 task_schedule_closed:'Only active incomplete tasks can be planned.',
 task_schedule_stale:'The planned window changed elsewhere. Refresh before editing.',
 task_schedule_request:'This request was already used for a different correction.',
}
export const P=(k,v)=>t('production-execution.planning.'+k,en[k]??k,v)
export const PH=(k,v)=>esc(P(k,v))
const E=x=>esc(x??'')
const localText=x=>{
 try{return new Intl.DateTimeFormat(shopLocale(),{dateStyle:'medium',timeStyle:'short',hourCycle:'h23',timeZone:'UTC'}).format(new Date(x+':00Z'))}
 catch{return String(x??'')}
}
const localEnd=w=>w.local_start.slice(0,10)===w.local_end.slice(0,10)?w.local_end.slice(11):localText(w.local_end)
export const plannedText=w=>w?localText(w.local_start)+' – '+localEnd(w)+' · '+w.timezone:P('none')
const actualText=x=>fmtDate(x)+' '+fmtTime(x)
export function planningSummary(w,actualStart,actualReport,{showEmpty=false}={}){
 if(!w&&!actualStart&&!actualReport&&!showEmpty)return ''
 return `<div class="task-planning-summary">${w||showEmpty?`<p><strong>${PH('title')}:</strong> ${E(plannedText(w))}</p>`:''}${actualStart?`<p class="dim">${PH('actualStart',{time:actualText(actualStart)})}</p>`:''}${actualReport?`<p class="dim">${PH('actualReport',{time:actualText(actualReport)})}</p>`:''}</div>`
}
export function planningEditor(task,execution){
 if(!execution.can_manage||(!task.can_schedule&&!task.schedule_revision))return ''
 const zone=execution.schedule_timezone,w=task.planned_window,local=!!w&&w.timezone===zone
 const mayEdit=task.can_schedule
 const form=mayEdit?`<form class="ex-form task-plan-form" data-ex-schedule="${task.task_id}">
 ${zone?`<p class="dim">${PH('timezone',{zone})}</p>`:`<p class="ex-hold">${PH('timezoneMissing')}</p>`}
 ${w&&!local?`<p class="ex-hold">${PH('timezoneChanged')}</p>`:''}
 <div class="task-plan-fields"><div class="task-plan-pair"><label>${PH('startDate')}<input class="input" type="date" name="start_date" value="${local?E(w.local_start.slice(0,10)):''}" ${zone?'required':'disabled'}></label><label>${PH('startTime')}<input class="input" type="text" inputmode="numeric" name="start_time" maxlength="5" pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" placeholder="08:30" value="${local?E(w.local_start.slice(11)):''}" ${zone?'required':'disabled'}></label></div>
 <div class="task-plan-pair"><label>${PH('endDate')}<input class="input" type="date" name="end_date" value="${local?E(w.local_end.slice(0,10)):''}" ${zone?'required':'disabled'}></label><label>${PH('endTime')}<input class="input" type="text" inputmode="numeric" name="end_time" maxlength="5" pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" placeholder="17:00" value="${local?E(w.local_end.slice(11)):''}" ${zone?'required':'disabled'}></label></div></div>
 <label>${PH('reason')}<input class="input" maxlength="500" required name="reason"></label>
 <div class="ex-actions"><button type="submit" class="btn primary" value="set" ${zone?'':'disabled'}>${PH('save')}</button>${w?`<button type="submit" class="btn ghost" value="clear" formnovalidate>${PH('clear')}</button>`:''}</div><p data-ex-schedule-message role="status"></p></form>`:''
 return `<details class="task-plan-editor"><summary>${PH(mayEdit?'edit':'history')}</summary><p class="dim">${PH('help')}</p>${form}<button class="btn ghost" type="button" data-ex-schedule-history="${task.task_id}">${PH('history')}</button><div data-ex-schedule-history-result></div></details>`
}
export function renderScheduleHistory(r){
 if(!r.history.length)return '<p>'+PH('emptyHistory')+'</p>'
 return `<div class="task-plan-history">${r.history.map(v=>`<article><strong>${PH('version',{n:v.revision})} · ${v.action==='clear'?PH('cleared'):E(plannedText(v))}</strong><p>${E(v.reason)} · ${E(v.actor)} · ${E(actualText(v.created_at))}</p></article>`).join('')}</div>${r.history_truncated?'<p>'+PH('historyMore')+'</p>':''}`
}
export const scheduleError=e=>Object.hasOwn(en,e?.data?.code)?P(e.data.code):P('failed')
