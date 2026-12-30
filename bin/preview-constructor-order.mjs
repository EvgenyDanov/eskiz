#!/usr/bin/env node
import {openSync,fstatSync,readSync,closeSync,constants} from 'node:fs'
import {previewConstructorManifest,ConstructorManifestError,CONSTRUCTOR_MANIFEST_LIMITS} from '../lib/constructor-manifest-preview.mjs'

// Offline file preview, no environment variables, credentials, server or database.
const args=process.argv.slice(2)
if(args.length!==2){
  console.error('Использование: node bin/preview-constructor-order.mjs <source-instance> <manifest.json>')
  process.exitCode=2
}else{
  let fd
  try{
    fd=openSync(args[1],constants.O_RDONLY|constants.O_NONBLOCK)
    const stat=fstatSync(fd)
    if(!stat.isFile())throw new ConstructorManifestError('constructor_manifest_invalid','file')
    if(stat.size>CONSTRUCTOR_MANIFEST_LIMITS.file_bytes)throw new ConstructorManifestError('constructor_manifest_limit','file',413)
    // If the file is replaced or grows while reading, the same hard byte bound still applies.
    const buf=Buffer.alloc(CONSTRUCTOR_MANIFEST_LIMITS.file_bytes+1)
    let offset=0
    while(offset<buf.length){
      const n=readSync(fd,buf,offset,buf.length-offset,null)
      if(!n)break
      offset+=n
    }
    const result=previewConstructorManifest(buf.subarray(0,offset),args[0])
    console.log(JSON.stringify(result,null,2))
  }catch(error){
    const e=error instanceof ConstructorManifestError?error:{code:'constructor_manifest_file',field:'file'}
    console.error(JSON.stringify({code:e.code,field:e.field}))
    process.exitCode=1
  }finally{if(fd!==undefined)closeSync(fd)}
}
