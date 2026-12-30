import {api,esc,$} from '../core.js'
import {t} from '../i18n.js'
const T=(k,f)=>t('tools-extra.constructor-preview.intake-'+k,f)
const H=(k,f)=>esc(T(k,f))
const rows=i=>i.size_quantities===null?[{size:null,quantity:i.quantity}]:i.size_quantities.filter(r=>r.quantity>0)
export async function mountConstructorOrderCreate(root,d,{onCreated,current,uid}){
  const r=d.request, items=d.preview.items, path='/api/integrations/constructor/intake/'+encodeURIComponent(r.uid)
  root.innerHTML=`<h4>${H('order-create','Create order')}</h4><p class="cmp-muted">${H('order-help','Choose an existing customer and map every size. No SKUs, prices, approvals, files or production stages will be assumed.')}</p><p role="status" class="cmp-message">${H('loading','Loading incoming requests…')}</p>`
  try{
    const {contacts}=await api.get('/api/contacts');if(!current())return
    root.innerHTML=`<h4>${H('order-create','Create order')}</h4><p class="cmp-muted">${H('order-help','Choose an existing customer and map every size. No SKUs, prices, approvals, files or production stages will be assumed.')}</p>
      <form><label>${H('order-customer','Existing customer')}<select id="cqi-customer" required class="input"><option value="">${H('order-select','Choose…')}</option>${contacts.map(c=>`<option value="${Number(c.id)}">${esc(c.name||c.company||String(c.id))}${c.company&&c.company!==c.name?' · '+esc(c.company):''}</option>`).join('')}</select></label>
      <label>${H('order-title','Order title')}<input class="input" id="cqi-title" required maxlength="300"></label>
      ${items.map((i,n)=>`<section class="cqi-review"><strong>${esc(i.product_name)} · ${i.quantity}</strong>${rows(i).map((s,k)=>`<label class="st-row">${esc(s.size===null?T('order-no-size','No source size breakdown')+(i.selected_size?' ('+i.selected_size+')':''):s.size)} · ${s.quantity}<input required class="input" maxlength="20" data-size="${n}-${k}" placeholder="M / OS" aria-label="${H('order-size','Order size code')} ${n+1}.${k+1}"></label>`).join('')}</section>`).join('')}
      <button class="btn primary" id="cqi-order-preview">${H('order-preview','Preview order')}</button></form><div id="cqi-order-proposal"></div><p id="cqi-order-message" class="cmp-message" role="status" aria-live="polite"></p>`
    const form=$('form',root), proposal=$('#cqi-order-proposal',root), msg=$('#cqi-order-message',root), btn=$('#cqi-order-preview',root)
    let generation=0,busy=false
    const invalidate=()=>{generation++;proposal.replaceChildren()}
    form.oninput=invalidate
    form.onsubmit=async e=>{
      e.preventDefault();if(busy)return;invalidate();const seq=generation;busy=true;btn.disabled=true;msg.textContent=''
      const body={contact_id:Number($('#cqi-customer',root).value),title:$('#cqi-title',root).value,expected_revision:r.revision,source_sha256:r.source_sha256,size_map:items.map((i,n)=>({source_line_id:i.source_line_id,targets:rows(i).map((s,k)=>({source_size:s.size,target_size:$(`[data-size="${n}-${k}"]`,root).value}))}))}
      try{
        const p=await api.post(path+'/order-preview',body);if(!current()||seq!==generation)return
        if(p?.read_only!==true||p.actual_order_created!==false||p.proposed?.intake_uid!==r.uid||!p.confirmation_token)throw Error('invalid preview')
        proposal.innerHTML=`<div class="cmp-notice"><strong>${esc(p.proposed.title)} · ${esc(p.proposed.customer.name||p.proposed.customer.company)}</strong><ul>${p.proposed.items.map(i=>`<li>${esc(i.description)}: ${Object.entries(i.sizes).map(([s,q])=>esc(s)+': '+q).join(' · ')}</li>`).join('')}</ul><p>${H('order-confirm-hint','Creates a new order only. Prices, production, artwork approval and purchasing remain unassigned.')}</p><button class="btn primary" type="button" id="cqi-order-confirm">${H('order-confirm','Confirm and create order')}</button></div>`
        const confirm=$('#cqi-order-confirm',root);const key=uid()
        confirm.onclick=async()=>{
          if(busy||!current()||seq!==generation)return;busy=true;confirm.disabled=true;btn.disabled=true
          try{const result=await api.post(path+'/order',{...body,confirmation_token:p.confirmation_token,confirm:true,request_id:key});if(current()&&seq===generation){if(result.actual_order_created!==true||result.request?.state!=='linked')throw Error('invalid order');onCreated(result)}}catch(e){if(current()){msg.textContent=e?.data?.error||T('failed','Could not update request.');msg.classList.add('bad')}}finally{busy=false;if(confirm.isConnected){confirm.disabled=false;btn.disabled=false}}
        }
      }catch(e){if(current()&&seq===generation){msg.textContent=e?.data?.error||T('failed','Could not update request.');msg.classList.add('bad')}}finally{busy=false;if(btn.isConnected)btn.disabled=false}
    }
  }catch(e){if(current())root.textContent=e?.data?.error||T('failed','Could not update request.')}
}
