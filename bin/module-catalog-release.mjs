#!/usr/bin/env node
// Run offline as the publisher; NEVER use the private key on the ESKIZ server.
import {createPrivateKey,createPublicKey,createHash,sign,randomBytes} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync,renameSync,existsSync,realpathSync} from 'node:fs'
import {join,resolve,relative,isAbsolute,sep} from 'node:path'
import {verifyModuleArtifact,verifyCatalogEnvelope,compareModuleVersion} from '../lib/module-catalog.mjs'
const args=process.argv.slice(2)
const die=msg=>{console.error(msg);process.exit(1)}
const usage='Использование: node bin/module-catalog-release.mjs --key private.pem --out publication-dir --sequence 1 --days 7 --artifact module.json [--revoked revoked.json]'
const permitted=new Set(['--key','--out','--sequence','--days','--artifact','--revoked']),opts={}
for(let i=0;i<args.length;i+=2){if(!permitted.has(args[i])||args[i+1]===undefined||Object.hasOwn(opts,args[i]))die(usage);opts[args[i]]=args[i+1]}
const sequence=Number(opts['--sequence']),days=Number(opts['--days'])
if(!opts['--key']||!opts['--out']||!opts['--artifact']||!Number.isSafeInteger(sequence)||sequence<1||sequence>2147483647||!Number.isSafeInteger(days)||days<1||days>31)die(usage)
try{
 const key=createPrivateKey(readFileSync(opts['--key']));if(key.asymmetricKeyType!=='ed25519')throw Error('Нужен закрытый ключ Ed25519')
 const a=JSON.parse(readFileSync(opts['--artifact'],'utf8')),bytes=Buffer.from(JSON.stringify(a)),sha256=createHash('sha256').update(bytes).digest('hex')
 const target={id:a.id,version:a.version,core_api:a.core_api,sha256,size:bytes.length}
 verifyModuleArtifact(bytes,target)
 const out=resolve(opts['--out']);mkdirSync(out,{recursive:true})
 const keyReal=realpathSync(opts['--key']),outReal=realpathSync(out),rel=relative(outReal,keyReal)
 if(!rel||rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel))throw Error('Закрытый ключ находится внутри каталога публикации')
 const final=join(out,'catalog.json'),publisher={mode:'signed',key:createPublicKey(key)}
 let prev=null
 if(existsSync(final)){
  const previousBytes=readFileSync(final),previousRaw=JSON.parse(previousBytes.toString('utf8')),previousPayload=JSON.parse(Buffer.from(previousRaw.payload,'base64').toString('utf8'))
  prev=verifyCatalogEnvelope(previousBytes,publisher,Date.parse(previousPayload.issued_at)).metadata
  if(prev.sequence>=sequence)throw Error('Номер каталога должен возрастать')
  const old=prev.targets.find(x=>x.id===target.id)
  if(old&&(compareModuleVersion(target.version,old.version)<0||target.version===old.version&&(old.sha256!==target.sha256||old.core_api!==target.core_api||old.size!==target.size)))throw Error('Версия модуля должна возрастать; ранее выпущенные байты неизменны')
 }
 const extra=opts['--revoked']?JSON.parse(readFileSync(opts['--revoked'],'utf8')):[]
 if(!Array.isArray(extra))throw Error('Список отзывов должен быть массивом')
 const revoked=[...new Map([...(prev?.revoked??[]),...extra].map(x=>[x?.id+':'+x?.version,x])).values()]
 const now=Date.now(),payload=Buffer.from(JSON.stringify({schema:1,sequence,issued_at:new Date(now).toISOString(),expires_at:new Date(now+days*86400000).toISOString(),targets:[target],revoked}))
 const envelope=Buffer.from(JSON.stringify({payload:payload.toString('base64'),signature:sign(null,payload,key).toString('base64')}))
 verifyCatalogEnvelope(envelope,publisher,now)
 const path=join(out,'modules',target.id,target.version+'.json')
 mkdirSync(join(out,'modules',target.id),{recursive:true})
 if(existsSync(path)&&!readFileSync(path).equals(bytes))throw Error('Этот номер версии уже используется для других байтов')
 if(!existsSync(path))writeFileSync(path,bytes,{flag:'wx'})
 const temp=join(out,'.catalog-'+randomBytes(8).toString('hex')+'.tmp');writeFileSync(temp,envelope,{flag:'wx'});renameSync(temp,final)
 console.log('Каталог и модуль подписаны. Публикуйте только каталог JSON и папку modules; закрытый ключ не публикуйте.')
 console.log('ESKIZ_MODULE_CATALOG_PUBLIC_KEY='+createPublicKey(key).export({format:'der',type:'spki'}).toString('base64'))
}catch(e){die('Публикация не подготовлена: '+e.message)}
