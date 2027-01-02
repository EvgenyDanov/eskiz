import {esc} from '../core.js'
import {t} from '../i18n.js'
const labelKeys={title:'jobTitleRequired',decoration:'decoration',quantities:'quantityLong',garment:'garment',due_date:'dueDate',assigned_to:'assignedTo',shipping_address:'shippingAddress',notes:'notes',rush:'rushJob'}
const labels={title:'Title',decoration:'Decoration',quantities:'Quantities',garment:'Garment',due_date:'Due date',assigned_to:'Assigned to',shipping_address:'Shipping address',notes:'Notes',rush:'Rush job'}
const T=(s,f)=>t('board.headerConflict.'+s,f)
const shown=(v,key)=>key==='rush'?(v?T('yes','Yes'):T('no','No')):String(v??'')||'—'
// Inline, never a new modal: the employee's complete draft and line edits remain in place.
export function showJobHeaderConflict(node,data,desired,onResolve){
 if(!node||!data?.current)return
 const fields=Array.isArray(data.conflicts)?data.conflicts:[]
 node.hidden=false
 node.innerHTML=`<p>${esc(T('message','Another employee changed the order while you were editing. Review these fields; your draft is still here.'))}</p>${fields.length?`<div class="tbl-wrap"><table class="table"><thead><tr><th>${esc(T('field','Field'))}</th><th>${esc(T('draft','Your draft'))}</th><th>${esc(T('current','Saved now'))}</th></tr></thead><tbody>${fields.map(k=>`<tr><th>${esc(t('board.'+labelKeys[k],labels[k]||k))}</th><td>${esc(shown(desired[k],k))}</td><td>${esc(shown(data.current[k],k))}</td></tr>`).join('')}</tbody></table></div>`:''}<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn ghost" data-header-current>${esc(T('accept','Use saved values'))}</button><button type="button" class="btn ghost" data-header-mine>${esc(T('keep','Keep my values'))}</button></div><p class="dim">${esc(T('next','After reviewing, select Save again. Nothing is overwritten automatically.'))}</p>`
 const resolve=keep=>{onResolve(keep,data.current,fields);node.hidden=true;node.innerHTML=''}
 node.querySelector('[data-header-current]').onclick=()=>resolve(false)
 node.querySelector('[data-header-mine]').onclick=()=>resolve(true)
 node.setAttribute('tabindex','-1');node.focus()
}
