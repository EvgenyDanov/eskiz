import assert from 'node:assert/strict'
import {crc32} from 'node:zlib'
import {XMLParser,XMLValidator} from 'fast-xml-parser'
export function unzipStore(bytes){
 const eocd=bytes.length-22
 assert.equal(bytes.readUInt32LE(eocd),0x06054b50)
 assert.equal(bytes.readUInt16LE(eocd+20),0)
 const centralOffset=bytes.readUInt32LE(eocd+16),count=bytes.readUInt16LE(eocd+10),out=new Map()
 let p=0
 while(p<centralOffset){
  assert.equal(bytes.readUInt32LE(p),0x04034b50);assert.equal(bytes.readUInt16LE(p+8),0)
  const crc=bytes.readUInt32LE(p+14),length=bytes.readUInt32LE(p+18),nl=bytes.readUInt16LE(p+26),el=bytes.readUInt16LE(p+28)
  assert.equal(length,bytes.readUInt32LE(p+22));assert.equal(el,0)
  const name=bytes.subarray(p+30,p+30+nl).toString('ascii'),data=bytes.subarray(p+30+nl,p+30+nl+length)
  assert.equal(crc32(data),crc);assert(!out.has(name));out.set(name,data.toString('utf8'));p+=30+nl+length
 }
 assert.equal(p,centralOffset);assert.equal(out.size,count)
 for(let i=0;i<count;i++){
  assert.equal(bytes.readUInt32LE(p),0x02014b50)
  const nl=bytes.readUInt16LE(p+28),el=bytes.readUInt16LE(p+30),cl=bytes.readUInt16LE(p+32),local=bytes.readUInt32LE(p+42)
  assert.equal(bytes.readUInt32LE(local),0x04034b50);assert.equal(bytes.readUInt32LE(p+16),bytes.readUInt32LE(local+14))
  p+=46+nl+el+cl
 }
 assert.equal(p,eocd)
 return out
}
function array(v){return v===undefined?[]:Array.isArray(v)?v:[v]}
export function readCells(buffer){
 const zip=unzipStore(buffer),xml=zip.get('xl/worksheets/sheet1.xml')
 for(const [name,text] of zip)assert.equal(XMLValidator.validate(text),true,name)
 const parser=new XMLParser({ignoreAttributes:false,parseTagValue:false,trimValues:false,processEntities:true})
 const sheet=parser.parse(xml).worksheet
 assert.equal(sheet.sheetViews.sheetView.pane['@_state'],'frozen')
 const rows=array(sheet.sheetData.row).map(row=>Object.fromEntries(array(row.c).map(c=>{
  assert.equal(c.f,undefined)
  return [c['@_r'].replace(/[0-9]+$/,''),c['@_t']==='inlineStr'?c.is.t?.['#text']??c.is.t:Number(c.v)]
 })))
 const labels=rows.shift()
 return rows.map(row=>Object.fromEntries(Object.entries(row).map(([col,v])=>[labels[col],v])))
}
