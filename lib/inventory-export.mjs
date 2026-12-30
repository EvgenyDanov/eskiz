import {all,get,getDb,inTransaction,now} from './db.mjs'
import {getPosition} from './inventory.mjs'
import {WAREHOUSE_CSV_LIMITS,csvLanguage,csvTable,amount,localized,csvLimit} from './warehouse-csv.mjs'
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const readSnapshot=fn=>{const db=getDb();if(inTransaction(db))return fn();db.exec('BEGIN DEFERRED');try{const result=fn();db.exec('COMMIT');return result}catch(e){try{db.exec('ROLLBACK')}catch{}throw e}}
const headerRu=['Код склада','Склад','Код товара','Наименование','SKU','Характеристики (JSON)','Единица (код)','Точность','Статус остатка','Архив склада','Архив товара/SKU','Физический остаток','В ячейках','Свободно в ячейках','Резерв в ячейках','В таре','Карантин','Исходящее перемещение','Ожидается приёмка','Без адреса','Ревизия остатка','Последний складской документ','Снимок (UTC)']
const headerEn=['Warehouse code','Warehouse','Item code','Item name','SKU','Parameters (JSON)','Unit (code)','Precision','Balance status','Warehouse archived','Item/SKU archived','Recorded physical','In bins','Free in bins','Reserved in bins','In handling units','Quarantine','Outbound transfer','Expected inbound','Unassigned','Balance revision','Last inventory document','Snapshot (UTC)']
export function inventoryBalancesCsv(q={}){
 if(!q||Object.keys(q).some(k=>!['warehouse_id','scope','q','lang'].includes(k))||typeof q.warehouse_id!=='string'||!/^[1-9]\d*$/.test(q.warehouse_id)||!Number.isSafeInteger(Number(q.warehouse_id)))fail('warehouse_export_invalid')
 const lang=csvLanguage(q.lang),scope=q.scope??'all',raw=q.q??''
 if(!['all','known'].includes(scope)||typeof raw!=='string'||raw.length>120||/[\u0000-\u001f\u007f]/.test(raw))fail('warehouse_export_invalid')
 const key=raw.normalize('NFKC').trim().toLowerCase(),id=Number(q.warehouse_id),deadline=Date.now()+WAREHOUSE_CSV_LIMITS.readMs
 const snapshot=readSnapshot(()=>{
  const warehouse=get('SELECT id,code,name,archived FROM inventory_warehouses WHERE id=?',id)
  if(!warehouse)fail('warehouse_export_missing',404)
  // Known-only starts with the selected warehouse's indexed physical positions;
  // all includes active stock variants with no recorded position, not a stock assignment.
  const source=scope==='known'?'inventory_positions p JOIN inventory_variants v ON v.id=p.variant_id JOIN inventory_items i ON i.id=v.item_id':'inventory_variants v JOIN inventory_items i ON i.id=v.item_id LEFT JOIN inventory_positions p ON p.warehouse_id=? AND p.variant_id=v.id'
  const where=scope==='known'?'p.warehouse_id=?':'((v.archived=0 AND i.archived=0) OR p.warehouse_id IS NOT NULL)'
  const candidates=all(`SELECT v.id,v.sku,v.parameters,v.archived variant_archived,i.article,i.name,i.unit,i.precision,i.archived item_archived,p.warehouse_id known_id
    FROM ${source} LEFT JOIN catalog_item_details m ON m.item_id=i.id
    WHERE ${where} AND coalesce(m.product_type,'stock')='stock'
    AND (?='' OR instr(v.sku_key,?)>0 OR instr(i.name_key,?)>0 OR instr(i.article_key,?)>0)
    ORDER BY i.name_key,v.sku_key,v.id LIMIT ?`,id,key,key,key,key,WAREHOUSE_CSV_LIMITS.rows+1)
  if(candidates.length>WAREHOUSE_CSV_LIMITS.rows||Date.now()>deadline)csvLimit()
  const at=now(),rows=candidates.map(v=>{
   if(Date.now()>deadline)csvLimit()
   // Unknown candidates have no position. Never manufacture a zero or compute
   // apparent availability; known balances use the exact same DTO as Inventory.
   const p=v.known_id?getPosition({warehouse_id:String(id),variant_id:String(v.id)}):null
   if(p&&!p.known)fail('warehouse_export_incomplete',409)
   const values=p?[p.quantity_minor,p.cell_allocated_minor,p.cell_allocated_minor-p.reserved_minor,p.reserved_minor,p.allocated_minor,p.quarantined_minor,p.outbound_transit_minor,p.inbound_transit_minor,p.unassigned_minor]:Array(9).fill(null)
   const yesNo=x=>localized(lang,x?'Да':'Нет',x?'Yes':'No')
   return [warehouse.code,warehouse.name,v.article,v.name,v.sku,v.parameters,v.unit,v.precision,localized(lang,p?'Учтён':'Неизвестен',p?'Recorded':'Unknown'),yesNo(warehouse.archived),yesNo(v.variant_archived||v.item_archived),...values.map(n=>amount(n,v.precision)),p?.revision??'',p?.last_document_id?'INV-'+String(p.last_document_id).padStart(6,'0'):'',at]
  })
  if(Date.now()>deadline)csvLimit()
  return {rows,warehouse}
 })
 return {buffer:csvTable(lang==='ru'?headerRu:headerEn,snapshot.rows,lang),filename:'eskiz-warehouse-'+id+'.csv'}
}
