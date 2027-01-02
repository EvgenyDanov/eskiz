// Test-only preload: count physical readSync bytes for the one large synthetic
// attachment in a disposable demo process. No production runtime imports this.
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {basename} from 'node:path'
const path=process.env.PSC_WORK_POLL_READ_LOG
if(process.env.PSC_DEMO!=='1'||typeof process.send!=='function'||!process.env.PSC_TEST_LISTENER_TOKEN||
 typeof path!=='string'||!basename(path).startsWith('eskiz-work-poll-read-count-'))throw Error('Isolated polling test required')
const clockPath=process.env.PSC_WORK_POLL_CLOCK_FILE
if(clockPath){
 if(!basename(clockPath).startsWith('eskiz-work-poll-clock-'))throw Error('Isolated polling clock required')
 const realNow=Date.now
 // Test-only wall-clock offset to exercise the 45-minute absolute expiry
 // without delaying a regression; not used by load/production tests.
 Date.now=()=>realNow()+Number(fs.readFileSync(clockPath,'utf8')||0)
}
const prior=fs.readSync
fs.readSync=function(...args){
 const n=prior.apply(this,args)
 if(n>0&&typeof args[0]==='number')try{
  const file=fs.readlinkSync('/proc/self/fd/'+args[0]),stats=fs.fstatSync(args[0])
  if(file.includes('/public/uploads/')&&stats.size===20*1024*1024)fs.appendFileSync(path,String(n)+'\n')
 }catch{}
 return n
}
syncBuiltinESMExports()
