/** Shared, order-only form feedback. Validation is shown after Save, not while
 * an operator is entering a new size or looking through the fields. */
import { SIZE_KEY } from '../shared/pricing.js'
import { t } from '../i18n.js'

export const orderFeedbackT=(key, fallback, vars)=>t('board.formFeedback.'+key,fallback,vars)
const pieceCount=value=>/^\d+$/.test(value)&&Number.isSafeInteger(Number(value))&&Number(value)>0&&Number(value)<=1000000?Number(value):0
export const orderLineCount=row=>row.counts.reduce((sum,c)=>sum+pieceCount(c.quantity),0)
export function lineIssues(rows,{prefix='oc',include=()=>true,maxSizes=50,maxTotal=1000000}={}){
 const issues=[]
 let total=0,totalReported=false
 for(const [i,row] of rows.entries()){
  if(!include(row))continue
  const add=(field,message)=>issues.push({field,message,summary:orderFeedbackT('lineProblem','Item {n}: {message}',{n:i+1,message})})
  const id=prefix+'-'+i
  if(!row.description.trim())add(id+'-description',orderFeedbackT('description','Enter an item description.'))
  if(!row.counts.length||row.counts.length>maxSizes){
   add(id+'-add-size',orderFeedbackT('sizeLimit','Specify from 1 to {count} sizes.',{count:maxSizes}));continue
  }
  const seen=new Set()
  for(const [j,c] of row.counts.entries()){
   const size=c.size.trim().toUpperCase(),v=pieceCount(c.quantity),sid=prefix+'-size-'+i+'-'+j,qid=prefix+'-qty-'+i+'-'+j
   if(!SIZE_KEY.test(size))add(sid,orderFeedbackT('size','Use Latin sizes, for example M, 2XL or OS.'))
   else if(seen.has(size))add(sid,orderFeedbackT('duplicateSize','This size already exists in this item. Combine its quantities.'))
   seen.add(size)
   if(!v)add(qid,orderFeedbackT('quantity','Enter a whole number from 1 to 1,000,000.'))
   else {
    total+=v
    if(total>maxTotal&&!totalReported){totalReported=true;add(qid,orderFeedbackT('maxTotal','Total quantity cannot exceed 1,000,000 pieces.'))}
   }
  }
 }
 return issues
}
export function addressIssue(value){
 const normalized=String(value||'').replace(/\r\n?/g,'\n').split('\n').map(x=>x.trim()).filter(Boolean).join('\n')
 return normalized.length>600||normalized.split('\n').length>8||/[\u0000-\u0009\u000b-\u001f\u007f]/.test(normalized)
  ?orderFeedbackT('address','Use up to 8 lines and 600 characters for the delivery address.'):null
}
export function mountOrderFeedback(root,summary){
 let marks=[],lastSignature=null
 const clearFields=()=>{
  for(const {input,note,previous} of marks){
   if(previous.invalid===null)input.removeAttribute('aria-invalid');else input.setAttribute('aria-invalid',previous.invalid)
   if(previous.description===null)input.removeAttribute('aria-describedby');else input.setAttribute('aria-describedby',previous.description)
   note.remove()
  }
  marks=[]
 }
 const getField=id=>id?root.querySelector('#'+CSS.escape(id)):null
 function reveal(input){
  if(!input)return
  let parent=input.parentElement
  while(parent&&root.contains(parent)){if(parent.tagName==='DETAILS')parent.open=true;parent=parent.parentElement}
  input.focus({preventScroll:true});input.scrollIntoView({block:'center',inline:'nearest'})
 }
 function show(issues,{focus=false,headingText=orderFeedbackT('heading','Check the details before saving')}={}){
  const signature=JSON.stringify([headingText,issues])
  if(signature===lastSignature&&marks.every(m=>root.contains(m.input))){if(focus&&issues.length){summary.focus({preventScroll:true});summary.scrollIntoView({block:'start',inline:'nearest'})}return}
  lastSignature=signature
  clearFields();summary.replaceChildren()
  summary.hidden=issues.length===0
  if(!issues.length)return
  const heading=document.createElement('strong')
  heading.className='order-form-feedback-title'
  heading.textContent=headingText
  summary.append(heading)
  const list=document.createElement('ul');summary.append(list)
  for(const [i,issue] of issues.entries()){
   const input=getField(issue.field),li=document.createElement('li')
   if(input){
    const button=document.createElement('button');button.type='button';button.className='order-form-feedback-link'
    button.textContent=issue.summary||issue.message;button.onclick=()=>reveal(getField(issue.field));li.append(button)
    // Keep an explicit description and aria-invalid alongside the visible text.
    // Summary link actions are buttons, not hash links (the application hash is its router).
    if(!marks.some(m=>m.input===input)){
     const note=document.createElement('small');note.className='order-form-field-error'
     note.id=summary.id+'-field-'+i;note.textContent=issue.message
     const previous={invalid:input.getAttribute('aria-invalid'),description:input.getAttribute('aria-describedby')}
     input.setAttribute('aria-invalid','true');input.setAttribute('aria-describedby',[previous.description,note.id].filter(Boolean).join(' '))
     input.insertAdjacentElement('afterend',note);marks.push({input,note,previous})
    }
   }else li.textContent=issue.summary||issue.message
   list.append(li)
  }
  if(focus){summary.focus({preventScroll:true});summary.scrollIntoView({block:'start',inline:'nearest'})}
 }
 return {show,clear:()=>show([]),reveal}
}
