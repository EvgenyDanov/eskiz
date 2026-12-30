import { crc32, deflateRawSync } from 'node:zlib'
export function zipFixture(parts,{store=false}={}){
 const local=[],central=[];let offset=0
 for(const [name,value] of Object.entries(parts)){
  const n=Buffer.from(name),raw=Buffer.from(value),data=store?raw:deflateRawSync(raw),crc=crc32(raw),method=store?0:8
  const lh=Buffer.alloc(30);lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(method,8);lh.writeUInt32LE(crc,14);lh.writeUInt32LE(data.length,18);lh.writeUInt32LE(raw.length,22);lh.writeUInt16LE(n.length,26)
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(method,10);c.writeUInt32LE(crc,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42)
  local.push(lh,n,data);central.push(c,n);offset+=lh.length+n.length+data.length
 }
 const d=Buffer.concat(central),end=Buffer.alloc(22),count=Object.keys(parts).length
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(d.length,12);end.writeUInt32LE(offset,16)
 return Buffer.concat([...local,d,end])
}
const xmlEscape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
const letters=n=>{let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s}
const ns='http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
export const header=['Группы','UUID','Тип','Код','Наименование','Внешний код','Артикул','Единица измерения','Цена: Цена продажи','Валюта (Цена продажи)','Архивный','Штрихкод EAN13','UUID товара модификации','Код товара модификации','Доп. поле: Состав','Характеристика:Цвет','Характеристика:Размер','Изображение','Неизвестный столбец']
export function workbookParts(rows,{secondSheet=false,externalSheet=false,sharedStrings=null,dimension='A1'}={}){
 const data=rows.map((row,i)=>`<row r="${i+1}">${row.map((v,j)=>{
  if(v===null||v===undefined)return ''
  const r=`${letters(j+1)}${i+1}`
  if(typeof v==='object')return `<c r="${r}"${v.t?` t="${v.t}"`:''}>${v.raw}</c>`
  return `<c r="${r}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(v)}</t></is></c>`
 }).join('')}</row>`).join('')
 return {
  'xl/workbook.xml':`<?xml version="1.0"?><workbook xmlns:r="${ns.slice(0,-1)}"><sheets><sheet name="Example" r:id="rId1"/>${secondSheet?'<sheet name="Second" r:id="rId2"/>':''}</sheets></workbook>`,
  'xl/_rels/workbook.xml.rels':`<Relationships><Relationship Id="rId1" Type="${ns}worksheet" Target="${externalSheet?'https://invalid.example/sheet.xml':'worksheets/sheet1.xml'}"${externalSheet?' TargetMode="External"':''}/>${sharedStrings?`<Relationship Id="rId3" Type="${ns}sharedStrings" Target="sharedStrings.xml"/>`:''}</Relationships>`,
  'xl/worksheets/sheet1.xml':`<?xml version="1.0"?><worksheet><dimension ref="${dimension}"/><sheetData>${data}</sheetData></worksheet>`,
  ...(sharedStrings?{'xl/sharedStrings.xml':sharedStrings}:{})
 }
}
export function xlsxFixture(rows,opts){return zipFixture(workbookParts(rows,opts))}
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
export const sampleRows=[header,
 ['Каталог/Группа',id(1),'Товар','00012','Товар & название','EXT','ART','шт','1 234,50','руб','нет','0012345000001',null,null,'Хлопок',null,null,'https://invalid.example/private-image','Пример'],
 [null,id(2),'Модификация','00013',null,null,null,null,'0,00','руб','нет','0012345000002',id(1),'00012',null,'Белый','M'],
 [null,id(3),'Модификация','00013',null,null,null,null,'0,00','руб','да','0012345000003',id(9),'00012',null,'Синий','L'],
 ['Каталог',id(4),'Услуга','SERVICE','Сервис',null,null,null,'10.00','RUB','нет']
]
