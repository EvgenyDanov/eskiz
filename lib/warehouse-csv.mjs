// Download-only CSV, no formula cells. User-entered text is always quoted and
// potentially executable spreadsheet prefixes are neutralized before escaping.
export const WAREHOUSE_CSV_LIMITS=Object.freeze({rows:5000,bytes:8*1024*1024,readMs:5000})
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
export const csvLimit=()=>fail('warehouse_export_limit',413)
export const csvLanguage=v=>v===undefined?'ru':(['ru','en'].includes(v)?v:fail('warehouse_export_invalid'))
export function csvText(v){
 if(v===null||v===undefined)return ''
 let s=String(v)
 // Excel can ignore a leading BOM, spaces, tabs or other formatting characters;
 // inspect normalized text as well, but preserve the exact raw value otherwise.
 const normalized=s.normalize('NFKC')
 if(/^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@]/u.test(normalized)||/^[\p{Cc}\p{Cf}]/u.test(s))s="'"+s
 return '"'+s.replace(/"/g,'""')+'"'
}
export function csvQuantity(v,precision,lang){
 if(v===null||v===undefined)return ''
 if(!Number.isSafeInteger(v)||!Number.isInteger(precision)||precision<0||precision>3)fail('warehouse_export_quantity',422)
 const sign=v<0?'-':'',digits=String(Math.abs(v)).padStart(precision+1,'0')
 return precision?sign+digits.slice(0,-precision)+(lang==='ru'?',':'.')+digits.slice(-precision):sign+digits
}
const quoteTrustedNumber=(s)=>s===''?'':'"'+s+'"'
export function csvTable(headers,rows,lang){
 const delimiter=lang==='ru'?';':',',parts=['\ufeff',headers.map(csvText).join(delimiter)+'\r\n'];let bytes=Buffer.byteLength(parts.join(''))
 if(rows.length>WAREHOUSE_CSV_LIMITS.rows)csvLimit()
 for(const row of rows){
  const line=row.map(cell=>cell&&typeof cell==='object'&&Object.hasOwn(cell,'quantity')?quoteTrustedNumber(csvQuantity(cell.quantity,cell.precision,lang)):csvText(cell)).join(delimiter)+'\r\n'
  bytes+=Buffer.byteLength(line);if(bytes>WAREHOUSE_CSV_LIMITS.bytes)csvLimit();parts.push(line)
 }
 return Buffer.from(parts.join(''),'utf8')
}
export const amount=(quantity,precision)=>({quantity,precision})
export const localized=(lang,ru,en)=>lang==='ru'?ru:en
export function sendWarehouseCsv(res,buffer,filename){
 res.set({'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}).send(buffer)
}
