import pngjs from 'pngjs'
import { inflateSync } from 'node:zlib'
const {PNG}=pngjs
const MAX=300*1024
// Декодируем ограниченный PNG; повторно кодируем только пиксели без метаданных.
export function canonicalAvatar(body) {
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||typeof body.png!=='string')return null
  const b64=body.png
  if(b64.length>Math.ceil(MAX/3)*4||!/[A-Za-z0-9+/]/.test(b64)||!/^[A-Za-z0-9+/]+={0,2}$/.test(b64))return null
  const buf=Buffer.from(b64,'base64')
  if(buf.length<45||buf.length>MAX||buf.toString('base64')!==b64||buf.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')return null
  let pos=8,w,h,channels,ended=false,seenData=false,dataEnded=false,parts=[]
  while(pos+12<=buf.length){
    const len=buf.readUInt32BE(pos), type=buf.toString('ascii',pos+4,pos+8)
    if(len>MAX||pos+12+len>buf.length)return null
    const bytes=buf.subarray(pos+8,pos+8+len)
    if(type==='IHDR'){
      if(pos!==8||len!==13)return null
      w=bytes.readUInt32BE(0);h=bytes.readUInt32BE(4);channels=bytes[9]===6?4:bytes[9]===2?3:0
      if(!w||!h||w>256||h>256||bytes[8]!==8||!channels||bytes[10]||bytes[11]||bytes[12])return null
    }else if(type==='IDAT'){
      if(!w||dataEnded)return null
      seenData=true;parts.push(bytes)
    }else if(type==='IEND'){
      if(len||!seenData||pos+12!==buf.length)return null
      ended=true;break
    }else{
      if(!w||!['sRGB','gAMA','cHRM','pHYs','iCCP','sBIT'].includes(type))return null
      if(seenData)dataEnded=true
    }
    pos+=len+12
  }
  if(!ended)return null
  try{
    const expected=(w*channels+1)*h
    if(inflateSync(Buffer.concat(parts),{maxOutputLength:expected}).length!==expected)return null
    const decoded=PNG.sync.read(buf,{checkCRC:true})
    if(decoded.width!==w||decoded.height!==h||decoded.data.length!==w*h*4)return null
    const result=PNG.sync.write({width:w,height:h,data:decoded.data},{colorType:6})
    return result.length<=MAX?result:null
  }catch{return null}
}
