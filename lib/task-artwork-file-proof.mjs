import {createHash} from 'node:crypto'
import {constants,openSync,lstatSync,fstatSync,readSync,closeSync,realpathSync,statfsSync} from 'node:fs'
import {join} from 'node:path'

export const TASK_ARTWORK_DOWNLOAD_LIMIT=16*1024*1024
export const taskArtworkFileProofSupported=()=>process.platform==='linux'&&!!constants.O_NOFOLLOW&&!!constants.O_NONBLOCK
// Known local Linux filesystems with persistent inode/change metadata. Unknown
// mounts (including network/FUSE filesystems) fail closed rather than promising
// durable byte identity across an unobserved change/restore.
const localTypes=new Set([0xef53n,0x58465342n,0x9123683en,0x01021994n,0x794c7630n,0x2fc12fc1n,0x858458f6n])
const fields=['dev','ino','size','mode','nlink','mtimeNs','ctimeNs']
const valid=s=>s.isFile()&&!s.isSymbolicLink()&&fields.every(k=>typeof s[k]==='bigint')&&s.ino>0n&&s.ctimeNs>0n&&s.nlink===1n
const statKey=s=>fields.map(k=>String(s[k])).join(':')
const digest=x=>createHash('sha256').update(x).digest('hex')

// Read-only polling can reuse a previously measured digest only for the same
// stable local file identity. This never approves a download or a mutation;
// those operations retain their full descriptor-bound byte verification.
export function taskArtworkFileIdentity(row,uploads){
 if(!taskArtworkFileProofSupported()||!uploads||typeof row.filename!=='string'||! /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(row.filename)||row.filename.includes('..'))return null
 let fd
 try{
  const real=realpathSync(uploads),root=lstatSync(real,{bigint:true})
  if(!root.isDirectory()||root.isSymbolicLink()||root.ino<=0n||!localTypes.has(statfsSync(real,{bigint:true}).type))return null
  const path=join(real,row.filename),before=lstatSync(path,{bigint:true})
  if(!valid(before)||before.dev!==root.dev||before.size<=0n||before.size>40n*1024n*1024n)return null
  fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  const begin=fstatSync(fd,{bigint:true}),after=lstatSync(path,{bigint:true}),rootAfter=lstatSync(real,{bigint:true})
  if(!valid(begin)||!valid(after)||statKey(begin)!==statKey(before)||statKey(after)!==statKey(begin)||
     begin.ctimeNs>BigInt(Date.now())*1000000n-2000000000n||realpathSync(uploads)!==real||
     rootAfter.dev!==root.dev||rootAfter.ino!==root.ino||!rootAfter.isDirectory()||rootAfter.isSymbolicLink())return null
  return {size:Number(begin.size),identity_sha256:digest(JSON.stringify([real,String(root.dev),String(root.ino),row.filename,statKey(begin)]))}
 }catch{return null}finally{if(fd!==undefined)closeSync(fd)}
}

// This dedicated mode never serves through an external URL or reopens a checked
// path. The selected file's exact verified buffer is captured from the same
// open descriptor used for its digest and all other attachments are streamed.
export function taskArtworkLocalDigest(row,uploads,budget,proof){
 const unavailable={sha256:null,recorded_sha256:row.sha256??null,integrity:'unavailable'}
 if(!taskArtworkFileProofSupported()||!uploads||typeof row.filename!=='string'||! /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(row.filename)||row.filename.includes('..'))return unavailable
 let fd
 try{
  // Resolve only the server-configured root (managed releases deliberately use a
  // shared uploads symlink); never resolve a child symlink.
  const real=realpathSync(uploads),root=lstatSync(real,{bigint:true})
  if(!root.isDirectory()||root.isSymbolicLink()||root.ino<=0n||!localTypes.has(statfsSync(real,{bigint:true}).type))return unavailable
  const path=join(real,row.filename),before=lstatSync(path,{bigint:true})
  if(!valid(before)||before.dev!==root.dev||before.size<=0n||before.size>40n*1024n*1024n||before.size>BigInt(budget.left))return unavailable
  fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  const begin=fstatSync(fd,{bigint:true})
  // Even local filesystems may coarsen timestamps. Do not bind a change
  // timestamp from the current tick: give subsequent modifications a new
  // timestamp interval. A clock moved backwards/future ctime fails closed.
  if(!valid(begin)||statKey(begin)!==statKey(before)||begin.ctimeNs>BigInt(Date.now())*1000000n-2000000000n)return unavailable
  const size=Number(begin.size),selected=proof.captureId===row.id&&row.role==='production'
  if(selected&&size>TASK_ARTWORK_DOWNLOAD_LIMIT)return unavailable
  budget.left-=size
  const h=createHash('sha256'),buf=Buffer.alloc(selected?size:Math.min(size,128*1024));let read=0
  while(read<size){
   const offset=selected?read:0,n=readSync(fd,buf,offset,Math.min(size-read,128*1024),read)
   if(!n)return {...unavailable,integrity:'mismatch'}
   h.update(buf.subarray(offset,offset+n));read+=n
  }
  const end=fstatSync(fd,{bigint:true}),after=lstatSync(path,{bigint:true}),rootAfter=lstatSync(real,{bigint:true})
  if(!valid(end)||!valid(after)||statKey(end)!==statKey(begin)||statKey(after)!==statKey(begin)||realpathSync(uploads)!==real||
     rootAfter.dev!==root.dev||rootAfter.ino!==root.ino||!rootAfter.isDirectory())return {...unavailable,integrity:'mismatch'}
  const sha=h.digest('hex')
  if(row.size!==size||(row.sha256&&row.sha256!==sha))return {...unavailable,sha256:sha,integrity:'mismatch'}
  const entry={id:row.id,role:row.role,sha256:sha,size,identity_sha256:digest(JSON.stringify([real,String(root.dev),String(root.ino),row.filename,statKey(begin)]))}
  proof.entries.push(entry)
  if(selected)proof.bytes=buf
  return {...unavailable,sha256:sha,integrity:'verified'}
 }catch{return unavailable}finally{if(fd!==undefined)closeSync(fd)}
}
