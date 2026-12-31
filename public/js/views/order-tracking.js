import { api, fmtDate, copyText, announce } from '../core.js'
import { t } from '../i18n.js'
const T=(key,fallback)=>t('order-workspace.tracking.'+key,fallback)
const states={absent:'Not created',active:'Active',revoked:'Revoked',expired:'Expired',customer_changed:'Customer changed'}
const actions={create:'Created',rotate:'Reissued',revoke:'Revoked',customer_changed:'Customer changed — revoked',job_deleted:'Order deleted — revoked'}
const own=(o,k)=>Object.hasOwn(o,k)
const el=(tag,text='',cls='')=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e}
const validUrl=value=>{
  if(typeof value!=='string')return false
  try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&((/^\/E(?:[0-9A-HJKMNP-TV-Z]{22}|[0-9A-HJKMNP-TV-Z]{31}[048CGMRW])$/.test(u.pathname)&&!u.search&&!u.hash)||(/^\/p\/(?:o|order-status\/[a-f0-9]{32})$/.test(u.pathname)&&/^\?s=[a-z0-9][a-z0-9-]{0,80}$/.test(u.search)&&/^#k=[A-Za-z0-9_-]{43}$/.test(u.hash)))}catch{return false}
}
const validQr=x=>typeof x==='string'&&x.length<100_000&&/^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/.test(x)
export const orderTrackingPlaceholder=d=>d.kind==='job'&&d.capabilities?.sales===true?'<section class="ow-card ow-tracking" data-order-tracking tabindex="-1"></section>':''
export async function mountOrderTracking(panel,d,current,onState=()=>{}){
  const root=panel?.querySelector('[data-order-tracking]');if(!root||d.kind!=='job'||d.capabilities?.sales!==true)return
  const endpoint='/api/jobs/'+d.id+'/order-tracking';let data,confirming='',busy=false,lastError='',workChoice=false
  const title=T('title','Client order status');root.setAttribute('aria-label',title)
  const button=(label,callback,major=false)=>{const b=el('button',label,'btn '+(major?'':'ghost'));b.type='button';b.onclick=callback;return b}
  const link=(label,href)=>{const a=el('a',label,'btn ghost');a.href=href;return a}
  const begin=()=>{root.replaceChildren();const head=el('div','','ow-card-head');head.append(el('h3',title));root.append(head)}
  function render(){
    if(!current())return
    begin()
    onState(data&&own(states,data.state)&&Number.isSafeInteger(data.generation)&&data.generation>=0?{state:data.state,generation:data.generation,can_create:data.can_create===true,origin_unavailable:data.origin_unavailable===true}:null)
    if(!data||!own(states,data.state)||!Number.isSafeInteger(data.generation)||data.generation<0){root.append(el('p',T('unavailable','Status sharing unavailable.')));return}
    const active=data.state==='active',created=data.state!=='absent',url=active&&validUrl(data.url)?data.url:null,qr=url&&validQr(data.qr)?data.qr:null
    root.append(el('p',T('scope','A private status link for this production job only, using the existing order number. No customer files, payments or collection rights.'),'ow-muted'))
    if(lastError){const alert=el('p',lastError,'ow-notice');alert.setAttribute('role','alert');root.append(alert)}
    const dl=el('dl','','ow-details'),info=(k,v)=>{const wrap=el('div','','ow-info');wrap.append(el('dt',k),el('dd',v));dl.append(wrap)}
    info(T('state','Link status'),T('state.'+data.state,states[data.state]))
    if(active)info(T('workVisibility','Recorded work events'),data.show_work_activity?T('workOn','Included'):T('workOff','Not shared'))
    if(data.expires_at&&active)info(T('expires','Expires'),fmtDate(data.expires_at))
    root.append(dl)
    if(url){
      const share=el('div','','ow-tracking-share')
      if(qr){const block=el('div','','ow-tracking-qr'),img=el('img');img.src=qr;img.width=180;img.alt=T('qr','Customer status QR code');const download=link(T('download','Download QR'),qr);download.download='order-status-qr.svg';block.append(img,download);share.append(block)}
      const block=el('div','','ow-tracking-link'),label=el('label',T('url','Status link')),input=el('input');input.id='ow-tracking-url';input.value=url;input.readOnly=true;label.htmlFor=input.id
      const row=el('div','','ow-action-grid'),preview=link(T('preview','Preview'),url);preview.target='_blank';preview.rel='noopener noreferrer';row.append(button(T('copy','Copy link'),()=>copyText(url),true),preview)
      block.append(label,input,row,el('small',T('privacy','Anyone holding this link can view the status until expiration or revocation. Share only with the intended customer.')));if(new URL(url).pathname.startsWith('/p/order-status/'))block.append(el('small',T('compactHint','Reissue this older link to create a more compact QR. The previous link will stop working.')));share.append(block);root.append(share)
    }
    if(data.origin_unavailable)root.append(el('p',T('origin','Set a valid public web address before sharing.'),'ow-notice'))
    if(!data.can_create)root.append(el('p',T('customerRequired','This job needs an order number and customer before sharing status.'),'ow-muted'))
    const row=el('div','','ow-action-grid'),choose=a=>{confirming=a;workChoice=a==='rotate'&&data.show_work_activity===true;render();root.querySelector('[data-tracking-confirm]')?.focus()}
    if(!created&&data.can_create&&!data.origin_unavailable)row.append(button(T('create','Create link'),()=>choose('create'),true))
    if(created&&data.can_create&&!data.origin_unavailable)row.append(button(T('rotate','Reissue link'),()=>choose('rotate')))
    if(created&&data.state!=='revoked')row.append(button(T('revoke','Revoke link'),()=>choose('revoke')))
    if(row.childNodes.length)root.append(row)
    if(confirming){
      const notice=el('div','','ow-notice');notice.setAttribute('role','status')
      notice.append(el('p',confirming==='rotate'?T('confirmRotate','Reissuing immediately disables the previous QR code and link. A new link will be valid for 180 days.'):confirming==='create'?T('confirmCreate','Create a status-only link valid for 180 days? Nothing is sent automatically.'):T('confirmRevoke','The previous QR code and link will stop working immediately.')))
      if(confirming!=='revoke'){
        const label=el('label','','ow-tracking-work-choice'),input=el('input');input.type='checkbox';input.id='ow-tracking-work';input.checked=workChoice;input.onchange=()=>{workChoice=input.checked};label.htmlFor=input.id
        label.append(input,el('span',T('workChoice','Also show the first recorded work start and output since the new link was issued.')));notice.append(label,el('small',T('workLimit','Only two coarse historical events, without names, quantities or completion promises. Visibility changes require reissuing the link.')))
      }
      const row=el('div','','ow-action-grid'),confirm=button(T('confirm','Confirm'),change,true);confirm.dataset.trackingConfirm='1';row.append(confirm,button(T('cancel','Cancel'),()=>{confirming='';render()}));notice.append(row);root.append(notice)
    }
    const events=Array.isArray(data.events)?data.events.slice(0,50):[]
    if(events.length){
      const details=el('details','','ow-tracking-history'),list=el('div','','ow-list')
      details.append(el('summary',T('history','Link history (latest 50)')))
      for(const event of events){const row=el('div','','ow-list-row'),left=el('div');left.append(el('strong',own(actions,event.action)?T('action.'+event.action,actions[event.action]):T('event','Recorded event')),el('p',event.actor==='System'?T('system','System'):String(event.actor||'')));if(['create','rotate'].includes(event.action))left.append(el('small',event.work_activity_enabled?T('workOn','Included'):T('workOff','Not shared')));row.append(left,el('small',fmtDate(event.at)));list.append(row)}
      details.append(list);root.append(details)
    }
  }
  async function load(){
    begin();root.append(el('p',T('loading','Loading…'),'ow-muted'))
    try{data=await api.get(endpoint);render()}catch{if(current()){onState(null);begin();const p=el('p',T('unavailable','Status sharing unavailable.'));p.setAttribute('role','alert');root.append(p,button(T('refresh','Retry'),load))}}
  }
  async function change(){
    if(busy||!confirming||!data||!current())return
    busy=true;for(const b of root.querySelectorAll('button,input[type=checkbox]'))b.disabled=true
    try{data=await api.post(endpoint,{action:confirming,generation:data.generation,...(confirming!=='revoke'?{show_work_activity:workChoice}:{})});confirming='';lastError='';render();if(current())announce(T('updated','Status link updated.'))}
    catch(e){confirming='';lastError=e?.data?.code==='tracking_public_origin'?T('origin','Set a valid public web address before sharing.'):T('failed','Link could not be changed. Refreshed the current link state.');await load();if(current())announce(lastError)}
    finally{busy=false}
  }
  return load()
}
