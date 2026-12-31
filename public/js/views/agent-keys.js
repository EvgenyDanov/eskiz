import {coreOnlyUI} from '../shared/core-mode.js'
import { enumText, enumHtml } from '../shared/display-labels.js'
import { t as settingT, th as settingH } from '../i18n.js'
import {scopedAgentSchema} from '../shared/agent-schema.js'
import {api,$,$$,esc,setPage,toast,confirmModal,copyText,empty} from '../core.js'

async function downloadAgentTools(scopes) {
  const response=await fetch('/openapi.json')
  if(!response.ok)throw Error('Could not load agent tool definitions')
  const schema=scopedAgentSchema(await response.json(),scopes,location.origin)
  const url=URL.createObjectURL(new Blob([JSON.stringify(schema,null,2)+'\n'],{type:'application/json'}))
  const a=document.createElement('a');a.href=url;a.download='eskiz-agent-tools.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export async function agentKeysView(){
  setPage(settingT("settings-extra.agent-keys.kb7949f01c101","Agent connections"),("<a class=\"btn ghost\" href=\"#/setup\">"+settingH("settings-extra.agent-keys.kb856822f5fc1","Setup & connections")+"</a>"))
  // Per-agent keys belong to a signed-in member of a shop account, so a single-tenant install
  // (no sign-in) has nobody to own them. The server refuses with a 400; explain it instead of
  // letting the router print the raw refusal under "Something broke".
  const unavailable=()=>{$('#view').innerHTML=`<div class="card">${empty('code',settingT("settings-extra.agent-keys.k33f954530b17","Agent connections need shop sign-in"),settingT("settings-extra.agent-keys.k710b42dca1aa","This server runs as a single shop without sign-in, so there is no member account to own and revoke a per-agent key. Use the shared API key under Developers, or run with accounts enabled to give each agent its own access."),("<a class=\"btn\" href=\"#/developers\">"+settingH("settings-extra.agent-keys.k7bd2d2ae2fa6","Open Developers")+"</a> <a class=\"btn ghost\" href=\"#/setup\">"+settingH("settings-extra.agent-keys.k0870818978e7","Back to setup")+"</a>"))}</div>`}
  if(window.__me?.single_tenant)return unavailable()
  let d
  try{d=await api.get('/api/developers/agents')}
  catch(e){if(e.status===400 && /signed-in shop account/i.test(e.message||''))return unavailable();throw e}
  const defaults=coreOnlyUI()?['constructor:intake']:['pricing:read','customers:read','estimates:read','invoices:read','payments:read','jobs:read','production:read']
  $('#view').innerHTML=`<div class="stack production-page">
    <section class="card card-b"><h2>${settingH("settings-extra.agent-keys.k8209aaa3d866","Give each agent its own access")}</h2><p>${settingH("settings-extra.agent-keys.kebc420d845e2","Connect the agent you already use in Slack or another app. It keeps its existing model and messaging setup. Create a named ЭСКИЗ key, choose what it can do, then paste the key into your agent’s secret storage.")}</p><p>${settingH("settings-extra.agent-keys.k57ba7b3bd4dd","Keys belong to the manager who creates them. Disabling or demoting that account stops its agent access. Revoking one key leaves other integrations working. No AI is required to use the CRM.")}</p></section>
    <form class="card card-b" id="agent-key-form"><h3>${settingH("settings-extra.agent-keys.k729bceeec816","New connection")}</h3><div class="prod-fields"><label class="field">${settingH("settings-extra.agent-keys.k1cfb21871a03","Agent name")}<input class="input" name="name" required maxlength="80" placeholder="${settingH("settings-extra.agent-keys.k26242a7a68d5","Shop assistant")}"></label><label class="field">${settingH("settings-extra.agent-keys.k3119986b7766","Expires in days")}<input class="input" name="expires_days" type="number" min="1" max="365" value="90" required></label></div><p>${settingH("settings-extra.agent-keys.k3f4e1d49fdd5","Start with read access. Add only the changes you want this agent to perform. Expiry starts when you create the key.")}</p><fieldset class="agent-permissions"><legend>${settingH("settings-extra.agent-keys.kabccc78cc93c","Permissions")}</legend>${Object.entries(d.scopes).map(([scope,label])=>`<p><label><input type="checkbox" name="scope" value="${esc(scope)}" ${defaults.includes(scope)?'checked':''}> ${enumHtml("agent-scope",scope,label)}</label></p>`).join('')}</fieldset><p class="dim">${settingH("settings-extra.agent-keys.constructor-intake-help","For a constructor connection, use a separate key: its name is a permanent source code, such as labs-custom-merch-ru. Select only constructor intake permission. The key cannot create orders or read customer data.")}</p><p class="dim">${settingH("settings-extra.agent-keys.ka07125eee4c4","Write permissions perform changes immediately through the API. Your agent must provide its own approval flow. Customer creation and stage changes can trigger your configured automations. Production completion still follows task order and receiving, artwork and payment holds.")}</p><button class="btn" id="agent-key-create">${settingH("settings-extra.agent-keys.kc095bae2f71a","Create connection key")}</button><p role="status" id="agent-key-status"></p></form>
    <section id="agent-key-secret" class="card card-b" hidden></section>
    <section class="card card-b"><h3>${settingH("settings-extra.agent-keys.kea11b7bc5fdc","Your connections")}</h3><p>${settingH("settings-extra.agent-keys.k049b310dec17","Keys are shown only once when created. To replace a key, create a new connection, update the agent, test it, then revoke the old key.")}</p><div id="agent-key-list">${d.keys.length?d.keys.map(k=>{
      const expired=new Date(k.expires_at).getTime()<=Date.now(),inactive=!!k.revoked_at || expired
      return `<article class="card card-b"><h4>${esc(k.name)}</h4><p>${esc(k.prefix)}… · ${k.revoked_at?settingT("settings-extra.agent-keys.kf6f738d04392","Revoked"):expired?settingT("settings-extra.agent-keys.k424a2551d356","Expired"):k.member_active===false?settingT("settings-extra.agent-keys.kd92f0399907a","Stopped — creator access changed"):settingT("settings-extra.agent-keys.k92340695899b","Active")} · ${settingH("display-labels.agent.key-expires","Expires {date}",{date:k.expires_at.slice(0,10)})}</p><p>${k.scopes.map(s=>enumHtml("agent-scope",s,d.scopes[s]||s)).join(' · ')}</p><p class="dim">${settingH("display-labels.agent.key-created","Created by {name}",{name:k.member_name||settingT("settings-extra.agent-keys.ke4baa2ec706a","Shop manager")})} · ${settingH("display-labels.agent.key-last","Last request: {date}",{date:k.last_used_at||settingT("settings-extra.agent-keys.k9de87487a30e","Not used yet")})}</p><button class="btn ghost" data-agent-tools="${k.id}">${settingH("settings-extra.agent-keys.k849fbdb3f851","Download tools")}</button> <button class="btn ghost" data-agent-audit="${k.id}">${settingH("settings-extra.agent-keys.kb83a589f114a","Recent requests")}</button> ${inactive?'':`<button class="btn ghost" data-agent-revoke="${k.id}" data-name="${esc(k.name)}">${settingH("settings-extra.agent-keys.kab292ddb87d6","Revoke access")}</button>`}<div id="agent-audit-${k.id}"></div></article>`
    }).join(''):("<p>"+settingH("settings-extra.agent-keys.kde9960683f2b","No agent connections yet.")+"</p>")}</div></section>
    <section class="card card-b"><h3>${settingH("settings-extra.agent-keys.k57fce173e605","Connection guide")}</h3><pre id="agent-key-guide">${settingH("display-labels.agent.guide-0","API base:")} ${esc(location.origin)}/api/v1
${settingH("display-labels.agent.guide-1","Tool schema:")} ${esc(location.origin)}/openapi.json
${settingH("display-labels.agent.guide-2","Authentication: Authorization: Bearer YOUR_AGENT_KEY")}
${settingH("display-labels.agent.guide-3","Test: GET /me (returns granted permissions and expiry)")}
${settingH("display-labels.agent.guide-4","Create customers/estimates: persist a unique Idempotency-Key header before sending.")}
${settingH("display-labels.agent.guide-5","After a timeout, retry the same body with the same key and credential.")}
${settingH("display-labels.agent.guide-6","Read pricing: GET /pricing")}
${settingH("display-labels.agent.guide-7","Custom matrix: GET /matrices/MATRIX_ID")}
${settingH("display-labels.agent.guide-8","Read job tasks: GET /jobs/JOB_ID/workflow")}
${settingH("display-labels.agent.guide-9","Department queue: GET /production/queue?department=QC")}
${settingH("display-labels.agent.guide-10","Active staff for assignments: GET /production/team")}
${settingH("display-labels.agent.guide-11","Complete task: POST /jobs/JOB_ID/tasks/TASK_ID/action")}
${settingH("display-labels.agent.guide-12","Body:")} {"revision": CURRENT_REVISION, "action": "complete"}
${settingH("display-labels.agent.guide-13","On a conflict, reload the workflow before proposing another change.")}</pre><button class="btn ghost" id="agent-guide-copy">${settingH("settings-extra.agent-keys.ka38abc0c5bab","Copy guide")}</button><p>${settingH("settings-extra.agent-keys.kfcb20d5d72bb","Download tools on a connection to get an OpenAPI file containing only its permitted operations and this shop’s URL. Import it into an agent that supports OpenAPI, then configure bearer authentication separately. This file contains no key and does not install a Slack or model runtime. Use numeric record IDs returned by the API. The agent key cannot manage credentials, webhooks or settings.")} <a href="/docs-api.html" target="_blank" rel="noopener noreferrer">${settingH("settings-extra.agent-keys.kf9101a227e5b","API documentation")}</a> ${settingH("settings-extra.agent-keys.k8c2a2135e2f5","includes the supported customer, estimate and job operations.")}</p></section>
  </div>`
  const intake=$('input[name=scope][value="constructor:intake"]')
  if(intake){
    for(const input of $$('input[name=scope]'))input.addEventListener('change',()=>{
      if(input.checked&&input===intake)for(const other of $$('input[name=scope]')){if(other!==intake)other.checked=false}
      else if(input.checked)intake.checked=false
    })
  }
  $('#agent-guide-copy').onclick=()=>copyText($('#agent-key-guide').textContent,settingT("display-labels.agent.guide-copied","Connection guide copied"))
  if(coreOnlyUI()){
    setPage(settingT('core.modules.constructor','Constructor connection'),`<a class="btn ghost" href="#/settings">${settingH('nav.settings','Settings')}</a>`)
    const intro=document.querySelector('#view section.card');if(intro)intro.innerHTML=`<h2>${settingH('core.modules.constructor','Constructor connection')}</h2><p>${settingH('settings-extra.agent-keys.constructor-intake-help','For a constructor connection, use a separate key: its name is a permanent source code, such as labs-custom-merch-ru. Select only constructor intake permission. The key cannot create orders or read customer data.')}</p>`
    $('#agent-key-guide')?.closest('section')?.remove();document.querySelectorAll('[data-agent-tools]').forEach(x=>x.remove())
  }
  $('#agent-key-form').onsubmit=async e=>{
    e.preventDefault();const b=$('#agent-key-create');b.disabled=true
    try{
      const form=e.currentTarget,scopes=$$('[name=scope]:checked').map(el=>el.value)
      if(scopes.includes('constructor:intake')&&(scopes.length!==1||! /^[a-z0-9][a-z0-9_-]{0,63}$/.test(form.elements.name.value))){
        $('#agent-key-status').textContent=settingT('settings-extra.agent-keys.constructor-intake-code','Use a lowercase source code of 1–64 letters, digits, hyphens or underscores; no other permissions.')
        form.elements.name.focus();b.disabled=false;return
      }
      const created=await api.post('/api/developers/agents',{name:form.elements.name.value,expires_days:Number(form.elements.expires_days.value),scopes})
      const box=$('#agent-key-secret');box.hidden=false
      box.innerHTML=`<h3>${settingH("settings-extra.agent-keys.kc7d8fd858908","Copy this key now")}</h3><p>${settingH('settings-extra.agent-keys.secret-storage','Store this key only in the connector’s protected secret storage. It will not be shown again. Expires: {date}.',{date:created.key.expires_at.slice(0,10)})}</p><pre>${esc(created.token)}</pre><button class="btn" id="agent-secret-copy">${settingH("settings-extra.agent-keys.ke47c8bae740d","Copy key")}</button> <button class="btn ghost" id="agent-secret-tools">${settingH("settings-extra.agent-keys.k849fbdb3f851","Download tools")}</button> <button class="btn ghost" id="agent-secret-done">${settingH("settings-extra.agent-keys.k2de000bb539a","Done — hide key")}</button>`
      $('#agent-secret-copy').onclick=()=>copyText(created.token,settingT("display-labels.agent.key-copied","Agent key copied"))
      if(coreOnlyUI())$('#agent-secret-tools')?.remove()
      if($('#agent-secret-tools'))$('#agent-secret-tools').onclick=async()=>{try{await downloadAgentTools(created.key.scopes)}catch(e){toast(e.message,true)}}
      $('#agent-secret-done').onclick=()=>agentKeysView()
      $('#agent-key-status').textContent=settingT("display-labels.agent.key-created-msg","Connection created. Copy the key before leaving this screen.")
      box.scrollIntoView({behavior:'smooth',block:'center'})
    }catch(err){$('#agent-key-status').textContent=err.message;b.disabled=false}
  }
  $$('[data-agent-tools]').forEach(b=>b.onclick=async()=>{try{await downloadAgentTools(d.keys.find(k=>k.id===Number(b.dataset.agentTools)).scopes)}catch(e){toast(e.message,true)}})
  $$('[data-agent-revoke]').forEach(b=>b.onclick=()=>confirmModal(settingT("display-labels.agent.revoke","Revoke {name}?",{name:b.dataset.name}),settingT("settings-extra.agent-keys.ka8980ede0a7a","This agent loses access immediately. Other connections remain active."),async()=>{try{await api.del('/api/developers/agents/'+b.dataset.agentRevoke);toast(settingT("settings-extra.agent-keys.k05372580961e","Agent access revoked"));agentKeysView()}catch(e){toast(e.message,true)}},settingT("settings-extra.agent-keys.kab292ddb87d6","Revoke access")))
  $$('[data-agent-audit]').forEach(b=>b.onclick=async()=>{
    try{const data=await api.get('/api/developers/agents/'+b.dataset.agentAudit+'/audit');$('#agent-audit-'+b.dataset.agentAudit).innerHTML=data.requests.length?data.requests.map(r=>`<p>${esc(r.created_at)} · ${esc(r.method)} ${esc(r.path)} · ${r.status}</p>`).join(''):("<p>"+settingH("settings-extra.agent-keys.kdd071156da43","No requests recorded.")+"</p>")}catch(e){toast(e.message,true)}
  })
}
