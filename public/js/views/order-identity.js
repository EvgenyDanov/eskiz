import {groupUnifiedOrderCode,unifiedOrderCodeGroups} from '../shared/order-code-format.js'
import {api,esc,copyText,copyPng,toast,fmtDate} from '../core.js'
import {t} from '../i18n.js'
const T=(k,f,p)=>t('order-workspace.identity.'+k,f,p)
const H=(k,f)=>esc(T(k,f))
const elem=(tag,text='',cls='')=>{const el=document.createElement(tag);if(text)el.textContent=text;if(cls)el.className=cls;return el}
const button=(text,action,cls='btn ghost')=>{const el=elem('button',text,cls);el.type='button';el.onclick=action;return el}
const validQr=q=>typeof q==='string'&&q.length<=200000&&/^data:image\/svg\+xml;base64,[A-Za-z0-9+/]+={0,2}$/.test(q)
const validPublic=url=>{try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&((/^\/E(?:[0-9A-HJKMNP-TV-Z]{22}|[0-9A-HJKMNP-TV-Z]{31}[048CGMRW])$/.test(u.pathname)&&!u.search&&!u.hash)||(/^\/p\/(?:o|order-status\/[a-f0-9]{32})$/.test(u.pathname)&&/^\?s=[a-z0-9][a-z0-9-]{0,80}$/.test(u.search)&&/^#k=[A-Za-z0-9_-]{43}$/.test(u.hash)))}catch{return false}}
const fileName=(number,ext,publicStatus)=>'eskiz-'+number.replace(/[^\p{L}\p{N}._-]/gu,'_').slice(0,100)+(publicStatus?'-qr.':'-service-qr.')+ext
const pngImage=src=>new Promise((resolve,reject)=>{
 const img=new Image()
 img.onload=()=>{
  try{const c=document.createElement('canvas'),width=img.naturalWidth*2,height=img.naturalHeight*2
   if(!width||!height||width>2500||height>3000)throw Error('QR size')
   c.width=width;c.height=height;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.imageSmoothingEnabled=false;ctx.drawImage(img,0,0,width,height)
   c.toBlob(blob=>blob?resolve(blob):reject(Error('PNG encoding')),'image/png')
  }catch(e){reject(e)}
 }
 img.onerror=reject;img.src=src
})
const saveBlob=(blob,name)=>{const a=elem('a');a.download=name;const url=URL.createObjectURL(blob);a.href=url;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000)}
export const orderIdentityPlaceholder=d=>d.kind==='job'&&d.job?.job_number?`<section class="ow-order-code" data-order-identity aria-label="${H('title','Order identity')}"><div class="ow-code-meta"><span class="ow-code-label">${H('number','Order number')}</span><strong class="ow-code-number mono">${esc(d.job.job_number)}</strong><small class="ow-muted">${H('loading','Preparing QR…')}</small></div></section>`:''
export function mountOrderIdentity(root,d,current,manage){
 const target=root?.querySelector('[data-order-identity]')
 if(!target||d.kind!=='job')return ()=>{}
 let sequence=0
 const canonical=String(d.job.job_number||'')
 const draw=(data,problem=false)=>{
  if(!current())return
  target.replaceChildren()
  const number=String(data?.number||canonical),display=data?.unified?groupUnifiedOrderCode(number):number
  const meta=elem('div','','ow-code-meta'),header=elem('div','','ow-code-top')
  header.append(elem('span',data?.unified?T('code','Order code'):T('number','Order number'),'ow-code-label'))
  const copyNum=button(data?.unified?T('copyCode','Copy code'):T('copyNumber','Copy number'),()=>copyText(number,data?.unified?T('codeCopied','Order code copied.'):T('numberCopied','Order number copied.')),'btn ghost ow-code-copy-number');copyNum.dataset.copyOrderNumber='1';header.append(copyNum)
  const codeText=elem('strong','','ow-code-number mono'+(data?.unified?' is-unified':''))
  if(data?.unified){const groups=unifiedOrderCodeGroups(number);codeText.append(document.createTextNode(groups.slice(0,-1).join(' ')+' '),elem('span',groups.at(-1),'ow-code-suffix'))}
  else codeText.textContent=display
  meta.append(header,codeText)
  if(data?.unified){const hint=elem('a',T('suffixHint','For order lookup, ask for the last 4 characters.'),'ow-code-suffix-help');hint.href='#/lookup?last4=1';meta.append(hint)}

  if(data?.unified){const top=root.querySelector('.ow-overline .mono');if(top)top.textContent=display}
  if(!data){const note=elem('p',problem?T('unavailable','QR unavailable. The order number is valid.'):T('loading','Preparing QR…'),'ow-muted');meta.append(note);if(problem)meta.append(button(T('retry','Retry'),load));target.append(meta);return}
  const isPublic=data.kind==='public'&&validPublic(data.public_url),imgUrl=(data.kind==='internal'||isPublic)&&validQr(data.qr)?data.qr:null
  if(!imgUrl){meta.append(elem('p',T('unavailable','QR unavailable. The order number is valid.'),'ow-muted'));target.append(meta);return}
  const scope=elem('span',isPublic?T('public','Customer QR · status'):T('internal','Service QR · Eskiz only'),'ow-code-badge '+(isPublic?'is-public':'is-internal'))
  scope.dataset.qrScope=isPublic?'public':'internal';meta.append(scope)
  if(isPublic){meta.append(elem('p',data.show_work_activity?T('publicWork','Customer link: status and enabled work events.'):T('publicHelp','Customer link: order status only.'),'ow-muted'));if(data.expires_at)meta.append(elem('small',T('expires','Valid until {date}',{date:fmtDate(data.expires_at)}),'ow-muted'))}
  else meta.append(elem('p',T('internalHelp','Use this code to find the order inside Eskiz. Do not send it to the customer.'),'ow-muted'))
  const actions=elem('div','','ow-code-actions'),message=elem('small','','ow-code-message ow-muted');message.setAttribute('role','status')
  let pngPromise=null;const png=()=>{if(!pngPromise){pngPromise=pngImage(imgUrl).catch(err=>{pngPromise=null;throw err});pngPromise.catch(()=>{})}return pngPromise}
  const copyQR=button(isPublic?T('copyQr','Copy QR image'):T('copyInternalQr','Copy service QR'),async()=>{
    copyQR.disabled=true;message.textContent=''
    try{
     if(!await copyPng(png))throw Error('unavailable')
     if(current())toast(isPublic?T('imageCopied','QR image copied. Paste it into your messenger.'):T('internalCopied','Service QR copied. Use it inside Eskiz only.'))
    }catch{if(current())message.textContent=T('copyImageFallback','Image copying is unavailable here. Right-click or long-press the QR image and choose Copy image, or download PNG.')}
    finally{if(current())copyQR.disabled=false}
   },'btn primary');copyQR.dataset.copyOrderQr='1';actions.append(copyQR)
  if(isPublic){const copyLink=button(T('copyLink','Copy link'),()=>copyText(data.public_url,T('linkCopied','Status link copied.')));copyLink.dataset.copyOrderLink='1';actions.append(copyLink)}
  const pngBtn=button('PNG',async()=>{pngBtn.disabled=true;try{saveBlob(await png(),fileName(number,'png',isPublic))}catch{message.textContent=T('pngFailed','PNG export failed; download SVG instead.')}finally{if(current())pngBtn.disabled=false}});pngBtn.setAttribute('aria-label',T('downloadPng','Download QR as PNG'));pngBtn.dataset.downloadOrderPng='1';actions.append(pngBtn)
  const svg=elem('a','SVG','btn ghost');svg.href=imgUrl;svg.download=fileName(number,'svg',isPublic);svg.setAttribute('aria-label',T('downloadSvg','Download QR as SVG'));svg.dataset.downloadOrderSvg='1';actions.append(svg)
  if(data.can_assign===true){let assign=button(T('assign','Assign unified order code'),async()=>{assign.disabled=true;try{await api.post('/api/jobs/'+d.id+'/order-code',{});await load()}catch(e){if(current())toast(e.message,true)}finally{assign.disabled=false}});actions.append(assign)}
  if(Object.hasOwn(data,'public_state')){
    if(!data.public_available)meta.append(elem('small',T('origin','Set the public HTTPS address to create customer links.'),'ow-muted'))
    if(data.public_available||data.public_state!=='absent'){const b=button(T('manage','Manage customer link'),manage,'ow-code-manage');b.dataset.manageOrderTracking='1';actions.append(b)}
  }
  meta.append(actions,message)
  const box=elem('div','','ow-code-art'),img=elem('img');img.src=imgUrl;img.alt=T('qrAlt','QR label for order {number}',{number});img.dataset.orderQrImage='1';box.append(img)
  target.append(meta,box)
 }
 async function load(){
  const mine=++sequence;draw(null)
  try{const data=await api.get('/api/jobs/'+d.id+'/order-identity');if(current()&&mine===sequence){if((data.canonical_number||data.number)!==canonical)throw Error('Order identity mismatch');draw(data)}}
  catch{if(current()&&mine===sequence)draw(null,true)}
 }
 load();return load
}
