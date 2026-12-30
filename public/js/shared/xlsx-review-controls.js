import {esc} from '../core.js'
import {t} from '../i18n.js'
const en={search:'Search by row, name, code or identifier',status:'Row status',all:'All',ready:'Eligible',existing:'Existing source identity',blocked:'Blocked / needs review',warning:'Has warnings',issue:'Problem / warning',allIssues:'All issues',selectVisible:'Select shown eligible',clearVisible:'Clear shown',visibility:'Showing {visible} / {total}; selected elsewhere: {hidden}',noMatches:'No rows match these filters.',splitTitle:'Safe import of large workbooks',splitBase:'Up to 500 nonempty data rows per workbook (header excluded), including archived, duplicate and blocked rows; maximum 8 MB. If the limit is exceeded, no rows are written.',splitKeep:'Make a copy of the complete original file. Keep the same header row, columns, exact text IDs, UUIDs, external codes and values. Do not repair lost leading zeroes, turn formulas into guessed identifiers, or delete archive flags.',splitDuplicates:'Review duplicate identities in the complete file before splitting. Keep conflicting groups together; do not put duplicates into different files to choose a winner. If an unresolved group is too large, resolve it manually first.',splitReview:'Preview each part, inspect blocked rows, confirm only verified selections, then move to the next part. Re-preview the same file to continue its remaining rows; existing records are not overwritten.',splitCatalog:'Keep each product with its variants and group paths. If variants span parts, first import the exact parent UUID; a later variant may refer to that imported UUID. If the source parent UUID is wrong or missing, include the identical original parent product row in each relevant part and review the exact candidate mapping again. Never invent or change a UUID to force a link.',splitContact:'Keep each counterparty record intact, including INN, KPP, legal type and source identifiers. A repeated INN is ambiguous even when KPP differs. Do not separate it across parts to bypass the duplicate check.',retry:'Retry identical request',uncertain:'Result not confirmed. Changes are locked. Retry this exact request, or close and preview the original file again; do not start a second import with an altered selection.'}
const L=(k,p)=>t('misc.xlsxReview.'+k,en[k]??k,p),H=(k,p)=>esc(L(k,p)),E=x=>esc(x??'')
const norm=s=>String(s??'').normalize('NFKC').toLowerCase().trim()
export const xlsxReviewMessage=L
export function xlsxSplitGuide(kind){
 style()
 return '<details class="xlsx-split-guide"><summary>'+H('splitTitle')+'</summary><ul>'+['splitBase','splitKeep','splitDuplicates',kind==='catalog'?'splitCatalog':'splitContact','splitReview'].map(k=>'<li>'+H(k)+'</li>').join('')+'</ul></details>'
}
export function reviewFilterMarkup(prefix,rows,issueLabel){
 const issues=new Map();for(const r of rows)for(const i of r.issues||[]){const existing=issues.get(i.code);if(existing)existing.count++;else issues.set(i.code,{issue:i,count:1})}
 const options=[...issues.values()].sort((a,b)=>Number(b.issue.severity==='error')-Number(a.issue.severity==='error')||b.count-a.count||a.issue.code.localeCompare(b.issue.code))
 return '<div class="xlsx-review-filters"><label>'+H('search')+'<input id="'+prefix+'-search" type="search" maxlength="160" autocomplete="off"></label><label>'+H('status')+'<select id="'+prefix+'-filter">'+['all','ready','existing','blocked','warning'].map(k=>'<option value="'+k+'">'+H(k)+'</option>').join('')+'</select></label><label>'+H('issue')+'<select id="'+prefix+'-issue"><option value="">'+H('allIssues')+'</option>'+options.map(x=>'<option value="'+E(x.issue.code)+'">'+E(issueLabel(x.issue))+' ('+x.count+')</option>').join('')+'</select></label></div><div class="xlsx-review-visible-actions"><button type="button" class="btn ghost" id="'+prefix+'-visible">'+H('selectVisible')+'</button><button type="button" class="btn ghost" id="'+prefix+'-clear-visible">'+H('clearVisible')+'</button><p id="'+prefix+'-visibility" role="status" aria-live="polite"></p></div><p id="'+prefix+'-no-matches" hidden>'+H('noMatches')+'</p>'
}
function style(){
 if(document.querySelector('#xlsx-review-css'))return
 const el=document.createElement('link');el.id='xlsx-review-css';el.rel='stylesheet';el.href='/css/xlsx-review.css';document.head.append(el)
}
export function setupReviewFilters(panel,prefix,rows,{statusOf,searchOf,onSelectionChange}){
 style()
 const search=panel.querySelector('#'+prefix+'-search'),status=panel.querySelector('#'+prefix+'-filter'),issue=panel.querySelector('#'+prefix+'-issue'),visibleBtn=panel.querySelector('#'+prefix+'-visible'),clearBtn=panel.querySelector('#'+prefix+'-clear-visible'),counts=panel.querySelector('#'+prefix+'-visibility'),none=panel.querySelector('#'+prefix+'-no-matches')
 const byRow=new Map(rows.map(r=>[r.row,r])),elements=[...panel.querySelectorAll('[data-review-row]')],terms=new Map(rows.map(r=>[r.row,norm([r.row,...searchOf(r)].join(' '))]))
 let visible=[]
 function update(){
  visible=elements.filter(el=>!el.hidden)
  const hidden=elements.filter(el=>el.hidden&&el.querySelector('input[data-row]:checked')).length
  counts.textContent=L('visibility',{visible:visible.length,total:elements.length,hidden})
  none.hidden=visible.length>0
 }
 function apply(){
  const q=norm(search.value),s=status.value,i=issue.value
  for(const el of elements){
   const row=byRow.get(Number(el.dataset.reviewRow)),matchesStatus=s==='all'||(s==='warning'?row.issues.some(x=>x.severity==='warning'):statusOf(row)===s)
   el.hidden=!matchesStatus||!!i&&!row.issues.some(x=>x.code===i)||!!q&&!terms.get(row.row).includes(q)
  }
  update()
 }
 search.addEventListener('input',apply);status.addEventListener('change',apply);issue.addEventListener('change',apply)
 function setShown(check){for(const row of visible){const box=row.querySelector('input[data-row]:not([data-blocked])');if(box&&!box.disabled)box.checked=check}onSelectionChange();update()}
 visibleBtn.onclick=()=>setShown(true);clearBtn.onclick=()=>setShown(false)
 apply()
 return {update}
}
