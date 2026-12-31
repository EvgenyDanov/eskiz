import test from 'node:test'
import assert from 'node:assert/strict'
import {requestStripe} from '../lib/stripe.mjs'
import {requestAuthorize} from '../lib/authorizenet.mjs'
import * as qbo from '../lib/quickbooks.mjs'
import * as drive from '../lib/gdrive.mjs'
import * as slack from '../lib/slack.mjs'
import {testAi} from '../lib/ai.mjs'
import {easypost} from '../lib/label-provider-easypost.mjs'
import {ssResolveStyle,psSoap} from '../lib/suppliers.mjs'

test('core transport boundary refuses every old provider credential before making even a single request',async t=>{
 let requests=0
 const prior=globalThis.fetch
 const fake=async()=>{requests++;throw Error('Network forbidden')}
 globalThis.fetch=fake;t.after(()=>{globalThis.fetch=prior})
 const token={clientId:'fixture',clientSecret:'fixture',code:'fixture',refreshToken:'fixture',redirectUri:'https://example.test/return',fetch:fake}
 const active={realmId:'fixture',accessToken:'fixture',fetch:fake}
 for(const call of [
 ()=>requestStripe('/v1/account',{secret:'sk_test_fixture',send:fake}),
 ()=>requestAuthorize({anet_login_id:'fixture',anet_transaction_key:'fixture'},'getMerchantDetailsRequest',{},fake),
 ()=>qbo.exchangeCode(token),()=>qbo.companyInfo(active),
 ()=>drive.exchangeCode(token),()=>drive.storageQuota(active),()=>drive.uploadFile({...active,name:'fixture',buffer:Buffer.from('fixture'),mimeType:'text/plain'}),
 ()=>slack.postMessage({token:'xoxb-fixture',channel:'fixture',text:'fixture'}),()=>slack.testAuth('xoxb-fixture'),
 ()=>psSoap({endpoint:'https://example.test',action:'fixture',xml:'<fixture/>'}),
 ()=>ssResolveStyle('Synthetic 123',{ss_account:'fixture',ss_api_key:'fixture'}),
 ()=>easypost.check({key:'EZTKfixture'}),()=>easypost.downloadLabel('https://easypost-files.s3.us-west-2.amazonaws.com/files/a.png'),
 ()=>testAi({provider:'openai',key:'sk-fixture',model:'gpt-4o'})
 ])await assert.rejects(call,{code:'optional_module_disabled'})
 assert.equal(requests,0)
})
