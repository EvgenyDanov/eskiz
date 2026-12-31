import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { withDemo } from './helpers/demo-fixture.mjs'

test('isolated demo historical developer keys and signed inbound SMS remain regression tested', { timeout: 180000 }, () => withDemo(async ({base,cookie,get,write,settings})=>{
    // AI-off remains an ordinary working shop; no external services are reachable in this demo.
    assert.equal(settings.ai_provider,'')
    const originalKey = await (await get('/api/developers')).json()
    if(originalKey.api_key_set) assert.equal((await write('/api/developers/key/revoke',{})).status,200)
    const keyReply=await write('/api/developers/key/create-readonly',{})
    assert.equal(keyReply.status,200)
    const {api_key}=await keyReply.json()
    assert.equal((await write('/api/developers/key/create-readonly',{})).status,409)
    const auth={Authorization:'Bearer '+api_key,Cookie:cookie}
    assert.equal((await fetch(base+'/api/v1/customers',{headers:auth})).status,200)
    assert.equal((await write('/api/v1/customers',{name:'Must not create'},'POST',auth)).status,403,'cookie does not bypass key access')
    assert.equal((await write('/api/settings',{api_access:'anything'},'PUT')).status,400)
    assert.equal((await write('/api/settings',{api_access:'full'},'PUT')).status,200)
    assert.equal((await write('/api/v1/customers',{name:'Manual API customer'},'POST',auth)).status,201)
    assert.equal((await write('/api/settings',{api_access:'read'},'PUT')).status,200)
    // Signed incoming texts are accepted without a login or AI, and deduplicated durably.
    const sid='AC'+'1'.repeat(32), token='fixture-auth-token', from='+14155550188'
    assert.equal((await write('/api/settings',{twilio_sid:sid,twilio_token:token,twilio_from:from},'PUT')).status,200)
    const smsSetup=await (await get('/api/sms-setup')).json()
    assert.equal(smsSetup.public_https,false)
    const smsPath=new URL(smsSetup.url).pathname
    const params={AccountSid:sid,MessageSid:'SM'+'2'.repeat(32),From:'+14155550199',To:from,Body:'Please confirm my order manually.',NumMedia:'0'}
    const signed = async (fields,signature,extra={}) => {
      const payload=smsSetup.url+Object.keys(fields).sort().map(k=>k+fields[k]).join('')
      return fetch(base+smsPath,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','X-Twilio-Signature':signature ?? crypto.createHmac('sha1',token).update(payload).digest('base64'),...extra},body:new URLSearchParams(fields)})
    }
    assert.equal((await signed(params,'forged')).status,401)
    assert.equal((await signed({...params,AccountSid:'AC'+'9'.repeat(32)})).status,403)
    assert.equal((await signed({...params,To:'+14155550222'})).status,403)
    assert.equal((await signed(params)).status,200)
    assert.equal((await signed(params)).status,200)
    const inboundContacts=await (await get('/api/contacts')).json()
    const received=inboundContacts.contacts.find(c=>c.phone===params.From)
    assert(received)
    const thread=await (await get('/api/conversations/'+received.id)).json()
    assert.equal(thread.messages.filter(m=>m.body===params.Body).length,1)
    assert.equal(thread.messages.filter(m=>m.direction==='out').length,0)
    assert.equal((await signed({...params,MessageSid:'bad'})).status,400)
    assert.equal((await write('/api/settings',{twilio_token:'rotated'},'PUT')).status,200)
    assert.equal((await signed({...params,MessageSid:'SM'+'3'.repeat(32)})).status,401)

}))
