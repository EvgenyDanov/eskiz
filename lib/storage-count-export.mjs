import {countReport} from './storage-count-report.mjs'
import {csvLanguage,csvTable,amount,localized,WAREHOUSE_CSV_LIMITS,csvLimit} from './warehouse-csv.mjs'
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const commonRu=['Код склада','Склад','Период с','Период по','Часовой пояс','Фильтр']
const commonEn=['Warehouse code','Warehouse','Period from','Period through','Timezone','Filter']
const coverageRu=['ID ячейки','Адрес','Название','Статус наблюдения','Число наблюдений','Последнее наблюдение (UTC)']
const coverageEn=['Bin ID','Path','Bin name','Observation status','Observation count','Last observation (UTC)']
const observedRu=['ID ячейки','Адрес','Название','SKU','Товар','Единица (код)','Точность','Квитанция','Дата наблюдения (UTC)','Автор','Причина','Учтено тогда','Наблюдалось тогда','Разница тогда','Складской остаток тогда','Статус складского остатка тогда','До пересчёта была запись ячейки','Решение','Результат при пересчёте','Ревизия изменилась позже','Более позднее наблюдение','Архив ячейки','Архив товара/SKU','Адресная операция']
const observedEn=['Bin ID','Path','Bin name','SKU','Item','Unit (code)','Precision','Count receipt','Observation date (UTC)','Actor','Reason','Recorded then','Observed then','Difference then','Warehouse balance then','Warehouse balance status then','Earlier bin record existed','Resolution','Outcome at count','Revision changed later','Newer observation','Bin archived','Item/SKU archived','Address command']
const filtersRu={all:'Все',unresolved:'Не разрешено при пересчёте',corrected:'Исправлено распределение',matched:'Без расхождения',zero:'Наблюдаемый ноль',unknown:'Неизвестный складской остаток',revised:'Ревизия изменилась позже',observed:'Есть наблюдения',unobserved:'Нет наблюдений'}
const filtersEn={all:'All',unresolved:'Unresolved at count',corrected:'Allocation corrected',matched:'No discrepancy',zero:'Observed zero',unknown:'Unknown warehouse balance',revised:'Revision changed later',observed:'Has observations',unobserved:'No observations'}
export function countReportCsv(q={}){
 if(!q||Object.keys(q).some(k=>!['warehouse_id','from','to','mode','filter','lang'].includes(k)))fail('warehouse_export_invalid')
 const lang=csvLanguage(q.lang),{lang:_ignored,...query}=q,started=Date.now(),report=countReport(query,true)
 if(Date.now()-started>WAREHOUSE_CSV_LIMITS.readMs||report.rows.length!==report.total)csvLimit()
 const L=(ru,en)=>localized(lang,ru,en),yn=v=>L(v?'Да':'Нет',v?'Yes':'No'),common=[report.warehouse.code,report.warehouse.name,report.period.from,report.period.to,report.period.timezone,(lang==='ru'?filtersRu:filtersEn)[report.filter]]
 const rows=report.rows.map(r=>report.mode==='coverage'?[...common,r.uid,r.path,r.name,L(r.observations?'Есть наблюдения':'Нет наблюдений',r.observations?'Observed':'Unobserved'),r.observations,r.last_observed??'']:[
  ...common,r.location_uid,r.path,r.location_name,r.sku,r.item_name,r.unit,r.precision,r.request_id,r.created_at,r.actor,r.reason,
  ...[r.recorded_minor,r.observed_minor,r.delta_minor,r.warehouse_minor].map(n=>amount(n,r.precision)),
  L(r.warehouse_revision===null?'Неизвестен':'Учтён',r.warehouse_revision===null?'Unknown':'Recorded'),yn(r.cell_record_before),
  L(r.resolution==='record'?'Только наблюдение':'Проверка распределения',r.resolution==='record'?'Observation only':'Allocation review'),
  L(({unresolved:'Не разрешено',reconciled:'Распределение исправлено',recorded:'Совпало'})[r.outcome],({unresolved:'Unresolved',reconciled:'Allocation corrected',recorded:'Matched'})[r.outcome]),
  yn(r.revised),yn(r.later_review),yn(r.location_archived),yn(r.variant_archived),r.command_id??''
 ])
 return {buffer:csvTable([...(lang==='ru'?commonRu:commonEn),...(report.mode==='coverage'?(lang==='ru'?coverageRu:coverageEn):(lang==='ru'?observedRu:observedEn))],rows,lang),filename:'eskiz-count-report-'+report.warehouse.id+'.csv'}
}
