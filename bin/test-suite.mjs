// Every test file runs once. Only historical external-provider/API regressions load
// the isolated legacy fixture; the actual application tests use default core mode.
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const preload = fileURLToPath(new URL('../test/helpers/legacy-addons-test.mjs', import.meta.url))
const env = {}
for(const [key,value] of Object.entries(process.env)) {
  if(/^(path|systemroot|windir|comspec|pathext|temp|tmp|tmpdir|ld_library_path|lang|lc_all|tz)$/i.test(key))env[key]=value
}
const legacy = new Set([
  // External shipping, inventory, supplier, project services, and generic connector API.
  'addresses','agent-access-http','art-production-http','catalog-http','catalog',
  'constructor-connector-http','customer-language-http','dates-lifecycle-http','demo-provider-legacy',
  'eskiz-brand-compat','eskiz-brand-http','eskiz-nurture-config','export-security-http',
  'guided-flows','mockup-compositions-http','project-support-http','proof-approvals-http',
  'proof-decision-boundaries-http','purchase-order-confirmation','purchase-order-http',
  'release-210-http','scoped-worker-http','shipping-labels-http','shipping-labels','slack-operator-http',
  'stage-idempotency-http','stock-http','stock',
  // Historical payment providers, subscription/hosted billing and online stores.
  'billing-recipients','hosting-checkouts-http','hosting-checkouts','collection-provider-clients','stripe-errors','hosting-deletion-http','hosting-deletion','merch-stores',
  'money-correctness-http','payment-collection-http','payments','platform-subscription-events',
  'quickbooks-connect-http','quickbooks-void','store-payments-http'
].map(n=>n+'.test.mjs'))
const all = readdirSync(new URL('../test/', import.meta.url)).filter(n=>n.endsWith('.test.mjs')).sort()
for (const name of legacy) if (!all.includes(name)) throw Error('Missing regression file: '+name)
function run(label,args) {
  console.log('\n'+label)
  const result=spawnSync(process.execPath,args,{cwd:root,env,stdio:'inherit'})
  if (result.error) throw result.error
  if(result.status!==0)process.exitCode=1
}
const core=all.filter(n=>!legacy.has(n))
const historic=all.filter(n=>legacy.has(n))
run('Default core: '+core.length+' files',['--test','--test-concurrency=3',...core.map(n=>'test/'+n)])
run('Isolated historical provider regressions: '+historic.length+' files',['--import',preload,'--test','--test-concurrency=3',...historic.map(n=>'test/'+n)])
run('Historical release contracts (isolated fixtures)',['--import',preload,'bin/gate.mjs'])
