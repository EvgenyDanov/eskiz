import {createHash,createHmac} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {crockford} from '../../lib/order-code.mjs'
const digest=code=>createHash('sha256').update(code).digest('hex')
// Deterministically find a genuine suffix collision on a v2 and a legacy v1
// HMAC using independent orders/nonces, without weakening actual production derivation.
export function insertSuffixCollision(f,locator){
 const secret=JSON.parse(readFileSync(join(f.dir,'demo','demo-env.json'),'utf8')).PSC_SECRET
 const customer2=Number(f.db.prepare("INSERT INTO contacts(name) VALUES('Synthetic second customer')").run().lastInsertRowid)
 const make=(contact,title,number,date)=>Number(f.db.prepare("INSERT INTO jobs(contact_id,title,job_number,created_at,status,stage) VALUES(?,?,?,?, 'active','production')").run(contact,title,number,date).lastInsertRowid)
 const a=make(f.contact,'Synthetic collision A','SUFFIX-A','2026-01-01 10:00:00'),b=make(customer2,'Synthetic collision B','SUFFIX-B','2026-02-02 10:00:00')
 const version=(job,n,v)=>{const nonce=n.toString(16).padStart(64,'0'),code='E'+locator+crockford(createHmac('sha256',secret).update(JSON.stringify(['eskiz:order-code:v'+v,f.slug,locator,job,nonce])).digest().subarray(0,v===1?16:10));return {job,nonce,code}}
 const left=new Map();for(let i=0;i<8192;i++){const x=version(a,i,2);left.set(x.code.slice(-4),x)}
 let x,y
 for(let i=0;i<8192;i++){y=version(b,i,1);x=left.get(y.code.slice(-4));if(x)break}
 if(!x)throw Error('Synthetic HMAC collision fixture not found')
 const add=f.db.prepare('INSERT INTO order_code_identities(job_id,locator,nonce,digest,changed_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP)')
 for(const row of [x,y])add.run(row.job,locator,row.nonce,digest(row.code))
 return {suffix:x.code.slice(-4),rows:[x,y],customer2}
}
