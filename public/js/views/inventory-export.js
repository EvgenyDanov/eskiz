import {api,esc,modal,routeToken,routeIsCurrent} from '../core.js'
import {t} from '../i18n.js'
import {downloadWarehouseCsv} from '../shared/warehouse-csv-download.js'
const T=k=>t('inventory.export.'+k,k),H=k=>esc(T(k)),E=x=>esc(x??'')
export function inventoryExportDialog(initialWarehouse){
 const token=routeToken(),current=()=>routeIsCurrent(token)
 modal({title:T('title'),body:'<div class="inv-form inv-export"><p class="inv-notice">'+H('intro')+'</p><form id="inv-export-form"><fieldset><label class="inv-field">'+H('warehouse')+'<select class="input" name="warehouse_id" required></select></label><div class="inv-pagination" id="inv-export-pages"></div><label class="inv-field">'+H('scope')+'<select class="input" name="scope"><option value="all">'+H('all')+'</option><option value="known">'+H('known')+'</option></select></label><label class="inv-field">'+H('search')+'<input class="input" name="q" maxlength="120" type="search" autocomplete="off"></label><p>'+H('unknownHint')+'</p><p>'+H('formatHint')+'</p></fieldset></form><p id="inv-export-error" role="alert" hidden></p><p id="inv-export-status" role="status"></p></div>',footer:'<button type="button" class="btn ghost" data-close>'+H('close')+'</button><button type="submit" class="btn primary" form="inv-export-form" disabled>'+H('download')+'</button>',onMount:bg=>{
 const f=bg.querySelector('form'),fields=f.querySelector('fieldset'),select=f.elements.warehouse_id,nav=bg.querySelector('#inv-export-pages'),err=bg.querySelector('#inv-export-error'),status=bg.querySelector('#inv-export-status'),submit=bg.querySelector('[type=submit]')
 const alive=()=>f.isConnected&&current()
 let seq=0,loading=false,busy=false,warehousePage=1,selected=String(initialWarehouse?.id??'')
 const refresh=()=>{submit.disabled=loading||busy||!select.value;fields.disabled=busy||loading}
 function say(k){err.textContent=k?T(k):'';err.hidden=!k}
 async function load(page=1){
  const ticket=++seq;loading=true;refresh();say(null);status.textContent=T('loading')
  try{const data=await api.get('/api/inventory/warehouses?'+new URLSearchParams({page,page_size:50}));if(!alive()||ticket!==seq)return
   warehousePage=data.page
   const rows=data.rows.slice()
   // The warehouse selected on the Inventory page may be beyond the
   // first export picker page. Preserve that exact active selection.
   if(initialWarehouse?.id&&!rows.some(w=>w.id===initialWarehouse.id)&&selected===String(initialWarehouse.id))rows.unshift(initialWarehouse)
   select.innerHTML='<option value="">'+H('choose')+'</option>'+rows.map(w=>'<option value="'+E(w.id)+'" '+(String(w.id)===selected?'selected':'')+'>'+E(w.code+' · '+w.name+(w.archived?' · '+T('archived'):''))+'</option>').join('')
   nav.innerHTML='<button type="button" class="btn ghost" data-export-page="'+(data.page-1)+'" '+(data.page<=1?'disabled':'')+'>'+H('previous')+'</button><small>'+E(data.page)+' / '+E(data.pages)+'</small><button type="button" class="btn ghost" data-export-page="'+(data.page+1)+'" '+(data.page>=data.pages?'disabled':'')+'>'+H('next')+'</button>'
   nav.querySelectorAll('button').forEach(b=>b.onclick=()=>load(Number(b.dataset.exportPage)))
   status.textContent=''
  }catch{if(alive()&&ticket===seq){say('failed');status.textContent=''}}
  finally{if(alive()&&ticket===seq){loading=false;refresh()}}
 }
 select.onchange=()=>{selected=select.value;say(null);refresh()}
 f.addEventListener('input',()=>{say(null);status.textContent=''})
 f.onsubmit=async e=>{e.preventDefault();if(!alive()||busy||loading||!select.value)return
   busy=true;refresh();say(null);status.textContent=T('preparing')
   const query={warehouse_id:select.value,scope:f.elements.scope.value,q:f.elements.q.value.trim()}
   try{if(await downloadWarehouseCsv('/api/inventory/balances.csv',query,'eskiz-warehouse-'+query.warehouse_id+'.csv',alive)&&alive())status.textContent=T('saved')}
   catch(err){if(alive()){say(err?.status===413||err?.code==='warehouse_export_limit'?'limit':'failed');status.textContent=''}}
   finally{busy=false;if(alive())refresh()}
  }
 load(warehousePage)
 }})
}
