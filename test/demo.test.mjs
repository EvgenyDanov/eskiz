import test from 'node:test'
import assert from 'node:assert/strict'
import { withDemo } from './helpers/demo-fixture.mjs'

test('isolated demo keeps private data safe and serves customer proofs from a hidden install directory', { timeout: 180000 }, () => withDemo(async ({base,cookie,get,write,contacts,settings})=>{
    assert.equal(settings.ai_provider,undefined)
    assert.equal((await get('/api/v1/customers')).status,410)
    assert.equal((await get('/api/sms-setup')).status,410)
    assert.equal((await write('/api/settings',{twilio_sid:'fixture'},'PUT')).status,410)
    const history='customer,email,invoice #,date,status,total\nMigration,migration@example.test,OLD-01,2025-08-01,complete,100'
    const preview=await write('/api/import/orders',{text:history,preview:true,status_policy:'strict'})
    assert.equal(preview.status,200)
    assert.equal((await preview.json()).blocked,true)
    assert.equal((await write('/api/import/orders',{text:history,status_policy:'strict'})).status,400)
    const reviewed=await write('/api/import/orders',{text:history.replace(',complete,',',paid,'),preview:true,status_policy:'strict'})
    assert.equal((await reviewed.json()).blocked,false)
    assert(contacts.every(c => c.email.endsWith('@example.test')))
    const invoices = await (await get('/api/invoices')).json()
    for(const status of ['unpaid','partial','paid']) assert(invoices.some(i=>i.status===status), `missing ${status} invoice`)
    const {columns} = await (await get('/api/board')).json()
    const jobs = columns.flatMap(c=>c.jobs)
    assert(jobs.length >= 5)
    const form = new FormData(); form.append('file',new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><!--DEMO-PROOF--></svg>'],{type:'image/svg+xml'}),'proof.svg')
    const artRes=await fetch(base+`/api/jobs/${jobs[0].id}/art`,{method:'POST',headers:{Cookie:cookie},body:form})
    assert.equal(artRes.status,200);const art=await artRes.json()
    const image=await get('/uploads/'+art.filename)
    assert.equal(image.status,200,'owner must see an uploaded proof even when app lives under .evaluation')
    assert.match(await image.text(),/DEMO-PROOF/)
    assert.equal((await fetch(base+'/uploads/'+art.filename)).status,404,'anonymous file access stays blocked')
}))
