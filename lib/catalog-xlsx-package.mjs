// A deliberately narrow ZIP32 reader for the small XML parts of one XLSX workbook.
// This is not a general archive extractor: no filesystem, no paths opened, no nested archives.
import { crc32, inflateRawSync } from 'node:zlib'
import { posix } from 'node:path'
import { XMLParser, XMLValidator } from 'fast-xml-parser'

export const XLSX_LIMITS = Object.freeze({file_bytes:8*1024*1024,expanded_bytes:16*1024*1024,part_bytes:8*1024*1024,entries:256,tags:450000,rows:2501,columns:128,cells:120000,text_chars:8192,sample_rows:20})
export const previewError=(code='catalog_preview_format', status=400)=>Object.assign(new Error(code==='catalog_preview_limit'?'The XLSX exceeds the preview limits.':'This XLSX is malformed or has an unsupported structure.'),{code,status})
const bad=()=>{throw previewError()}
const limited=()=>{throw previewError('catalog_preview_limit',413)}
const safeName=s=>typeof s==='string' && /^[A-Za-z0-9._\-\/[\]]{1,240}$/.test(s) && !s.startsWith('/') && s.split('/').every(p=>p && p!=='.' && p!=='..')
const utf8=new TextDecoder('utf-8',{fatal:true})
const decode=b=>{try{return utf8.decode(b)}catch{bad()}}

// EOCD and central/local-header consistency. Ignore unused content entirely, but bound
// the declared expansion for every entry, and verify exact size and CRC when opening XML.
export function readZip32(buffer){
 if(!Buffer.isBuffer(buffer)||buffer.length<22)bad()
 if(buffer.length>XLSX_LIMITS.file_bytes)limited()
 const u16=(o)=>buffer.readUInt16LE(o),u32=(o)=>buffer.readUInt32LE(o)
 let end=-1
 for(let p=buffer.length-22;p>=Math.max(0,buffer.length-65557);p--){if(u32(p)===0x06054b50&&p+22+u16(p+20)===buffer.length){end=p;break}}
 if(end<0||u16(end+4)!==0||u16(end+6)!==0||u16(end+8)!==u16(end+10))bad()
 const count=u16(end+10),cdLength=u32(end+12),cdOffset=u32(end+16)
 if(count===65535||cdLength===0xffffffff||cdOffset===0xffffffff)bad() // ZIP64 unsupported
 if(!count||cdOffset+cdLength!==end)bad()
 if(count>XLSX_LIMITS.entries)limited()
 const entries=new Map(),ranges=[];let total=0,p=cdOffset
 for(let n=0;n<count;n++){
  if(p+46>end||u32(p)!==0x02014b50)bad()
  const flags=u16(p+8),method=u16(p+10),crc=u32(p+16),compressed=u32(p+20),size=u32(p+24),nameLen=u16(p+28),extraLen=u16(p+30),commentLen=u16(p+32),disk=u16(p+34),local=u32(p+42)
  const next=p+46+nameLen+extraLen+commentLen
  // Standard unencrypted deflate/store only; optional UTF-8 name/descriptor/deflate options.
  if(next>end||disk!==0||(flags&~0x080e)!==0||![0,8].includes(method)||compressed===0xffffffff||size===0xffffffff||local===0xffffffff)bad()
  const name=decode(buffer.subarray(p+46,p+46+nameLen));if(!safeName(name)||entries.has(name))bad()
  if(size>XLSX_LIMITS.part_bytes||(total+=size)>XLSX_LIMITS.expanded_bytes)limited()
  if(method===0&&compressed!==size)bad()
  if(local+30>cdOffset||u32(local)!==0x04034b50)bad()
  const localNameLen=u16(local+26),localExtra=u16(local+28),data=local+30+localNameLen+localExtra
  if(data>cdOffset||data+compressed>cdOffset||u16(local+6)!==flags||u16(local+8)!==method||decode(buffer.subarray(local+30,local+30+localNameLen))!==name)bad()
  if(!(flags&8)&&(u32(local+14)!==crc||u32(local+18)!==compressed||u32(local+22)!==size))bad()
  let after=data+compressed
  if(flags&8){ // optional data descriptor, never trust it over the central directory
   if(after+12>cdOffset)bad()
   let desc=after
   if(u32(desc)===0x08074b50){desc+=4;if(desc+12>cdOffset)bad()}
   if(u32(desc)!==crc||u32(desc+4)!==compressed||u32(desc+8)!==size)bad()
   after=desc+12
  }
  entries.set(name,{data,compressed,size,crc,method});ranges.push([local,after]);p=next
 }
 if(p!==end)bad()
 ranges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)if(ranges[i][0]<ranges[i-1][1])bad()
 function read(name){
  const e=entries.get(name);if(!e)bad()
  const raw=buffer.subarray(e.data,e.data+e.compressed);let bytes
  try{bytes=e.method===0?raw:inflateRawSync(raw,{maxOutputLength:Math.max(1,e.size)})}catch{bad()}
  if(bytes.length!==e.size||crc32(bytes)!==e.crc)bad()
  return bytes
 }
 return {has:name=>entries.has(name),read}
}

// XML is parsed without entity processing. Reject DTD/CDATA/other declarations and
// decode only the five XML predefined entities and scalar numeric references, once.
// No formula, stylesheet, external relationship, hyperlink or image is evaluated.
function decodeXmlText(value){
 if(typeof value!=='string')bad()
 if(value.length>XLSX_LIMITS.text_chars*12)limited()
 const result=value.replace(/&([^;&]{1,14});|&/g,(_match,entity)=>{
  const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}
  if(Object.hasOwn(named,entity))return named[entity]
  if(typeof entity!=='string'||!/^#(?:[0-9]{1,8}|x[0-9a-fA-F]{1,6})$/.test(entity))bad()
  const cp=entity[1]==='x'?parseInt(entity.slice(2),16):Number(entity.slice(1))
  if(![9,10,13].includes(cp)&&(cp<32||cp>0x10ffff||cp>=0xd800&&cp<=0xdfff||cp===0xfffe||cp===0xffff))bad()
  return String.fromCodePoint(cp)
 })
 if(result.length>XLSX_LIMITS.text_chars)limited()
 return result
}
const array=v=>v==null?[]:Array.isArray(v)?v:[v]
const attr=(obj,k)=>decodeXmlText(obj?.['@_'+k]??'')
const textNode=v=>typeof v==='string'?decodeXmlText(v):v&&typeof v==='object'&&Object.hasOwn(v,'#text')?decodeXmlText(v['#text']):v===''||v==null||v&&typeof v==='object'&&!Object.keys(v).some(k=>!k.startsWith('@_'))?'':bad()
function inlineText(o){
 if(!o||typeof o!=='object')return o===''||o==null?'':bad()
 const direct=Object.hasOwn(o,'t')?textNode(o.t):''
 const runs=array(o.r).map(r=>textNode(r?.t)).join('')
 if(direct&&runs)bad()
 const result=direct||runs;if(result.length>XLSX_LIMITS.text_chars)limited();return result
}
function xml(packageReader,name){
 const s=decode(packageReader.read(name));if(/<!|<\?(?!xml(?:\s|\?))|\u0000/i.test(s))bad()
 // Count every '<' cheaply ahead of parsing to limit object count; validator also rejects mismatches.
 let tags=0;for(let i=s.indexOf('<');i>=0;i=s.indexOf('<',i+1))if(++tags>XLSX_LIMITS.tags)limited()
 try{if(XMLValidator.validate(s)!==true)bad();return new XMLParser({ignoreAttributes:false,parseTagValue:false,parseAttributeValue:false,trimValues:false,ignoreDeclaration:true,ignorePiTags:true,processEntities:false,maxNestedTags:32}).parse(s)}catch{bad()}
}
const NS='http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
function column(ref){
 const m=/^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(ref);if(!m)bad();let c=0
 for(const ch of m[1])c=c*26+ch.charCodeAt(0)-64
 if(c>XLSX_LIMITS.columns||Number(m[2])>XLSX_LIMITS.rows)limited()
 return [c,Number(m[2])]
}
export function readXlsxRows(buffer){
 const z=readZip32(buffer),book=xml(z,'xl/workbook.xml').workbook
 const sheets=array(book?.sheets?.sheet);if(sheets.length!==1)bad() // a deliberate one-sheet preview, no guessing
 const rels=array(xml(z,'xl/_rels/workbook.xml.rels').Relationships?.Relationship)
 if(!rels.length||rels.length>XLSX_LIMITS.entries)bad()
 const byId=new Map();for(const rel of rels){const id=attr(rel,'Id');if(!id||byId.has(id))bad();byId.set(id,rel)}
 function target(rel,type){
  if(attr(rel,'Type')!==NS+type||attr(rel,'TargetMode')==='External')bad()
  const raw=attr(rel,'Target'),part=raw.startsWith('/')?raw.slice(1):posix.join('xl',raw)
  if(raw.includes('\\')||raw.split('/').some(s=>s==='..')||!safeName(part)||!part.startsWith('xl/'))bad()
  return part
 }
 const worksheet=xml(z,target(byId.get(attr(sheets[0],'r:id')),'worksheet')).worksheet
 if(!worksheet||!Object.hasOwn(worksheet,'sheetData'))bad()
 const sharedRels=rels.filter(rel=>attr(rel,'Type')===NS+'sharedStrings');if(sharedRels.length>1)bad()
 let shared=[]
 if(sharedRels.length){const ss=xml(z,target(sharedRels[0],'sharedStrings')).sst;if(!ss)bad();const si=array(ss.si);if(si.length>XLSX_LIMITS.cells)limited();shared=si.map(inlineText)}
 const rows=array(worksheet.sheetData?.row);if(!rows.length)bad();if(rows.length>XLSX_LIMITS.rows)limited()
 let lastRow=0,cells=0,columns=0;const result=[]
 for(const row of rows){
  const rr=attr(row,'r');if(!/^[1-9][0-9]{0,6}$/.test(rr))bad();const no=Number(rr)
  if(no>XLSX_LIMITS.rows)limited();if(no<=lastRow)bad();lastRow=no
  const values=[],formulas=[],errors=[],cell_types=[];let prior=0
  for(const cell of array(row.c)){
   if(++cells>XLSX_LIMITS.cells)limited()
   const [c,r]=column(attr(cell,'r'));if(r!==no||c<=prior)bad();prior=c;columns=Math.max(columns,c)
   const type=attr(cell,'t');cell_types[c-1]=type||'n'
   if(Object.hasOwn(cell,'f')){formulas.push(c);values[c-1]='';continue} // discard cached value as well
   if(type==='e'){errors.push(c);values[c-1]='';continue} // Excel error values are not source text
   let value
   if(type==='inlineStr')value=inlineText(cell.is)
   else if(type==='s'){const v=textNode(cell.v);if(!/^\d{1,7}$/.test(v)||Number(v)>=shared.length)bad();value=shared[Number(v)]}
   else if(['','n','str','b','d'].includes(type))value=textNode(cell.v)
   else bad()
   values[c-1]=value
  }
  result.push({row:no,values,formulas,errors,cell_types})
 }
 return {rows:result,columns}
}
