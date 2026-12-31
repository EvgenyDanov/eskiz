// Synthetic only: an Ed25519-signed adapter and a strictly mocked provider.
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {makeStatsFixture} from './production-stats-fixture.mjs'
export async function makePaykeeperConfigFixture(previousRuntime=null){
 const dir=mkdtempSync(join(tmpdir(),'eskiz-pk-ui-config-')),catalog=join(dir,'catalog.json'),provider=join(dir,'provider.json')
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),key=publicKey.export({format:'der',type:'spki'}).toString('base64')
 const artifact=Buffer.from(JSON.stringify({schema:1,id:'paykeeper',version:'1.0.0',core_api:1,adapter:{protocol:'paykeeper-json-v1',freshness_ms:60000,max_invoice_minor:100000,service_name:'Оплата теста ЭСКИЗ'}}))
 const payload=Buffer.from(JSON.stringify({schema:1,sequence:1,issued_at:new Date(Date.now()-10000).toISOString(),expires_at:new Date(Date.now()+86400000).toISOString(),targets:[{id:'paykeeper',version:'1.0.0',core_api:1,sha256:createHash('sha256').update(artifact).digest('hex'),size:artifact.length}],revoked:[]}))
 const envelope=Buffer.from(JSON.stringify({payload:payload.toString('base64'),signature:sign(null,payload,privateKey).toString('base64')}))
 writeFileSync(catalog,JSON.stringify({'/project/catalog.json':envelope.toString('base64'),'/project/modules/paykeeper/1.0.0.json':artifact.toString('base64')}))
 writeFileSync(provider,JSON.stringify({calls:[],invoices:{},payments:{}}))
 const env={ESKIZ_CUSTOM_ACCESS_PILOT:'1',ESKIZ_MODULE_CATALOG_URL:'https://catalog.example.test/project/catalog.json',ESKIZ_MODULE_CATALOG_PUBLIC_KEY:key,PSC_CATALOG_FIXTURE:catalog,PSC_PAYKEEPER_FIXTURE_FILE:provider,PSC_TRUST_PROXY:'false'}
 let f
 try{
  f=await makeStatsFixture(env,previousRuntime,[new URL('./paykeeper-mock-preload.mjs',import.meta.url).href,new URL('./module-catalog-mock.mjs',import.meta.url).href])
  const close=async()=>{await f.close();rmSync(dir,{recursive:true,force:true})}
  return {...f,close,mock:()=>JSON.parse(readFileSync(provider,'utf8')),writeMock:v=>writeFileSync(provider,JSON.stringify(v))}
 }catch(e){await f?.close();rmSync(dir,{recursive:true,force:true});throw e}
}
