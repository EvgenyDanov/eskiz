// Payment QR matching the documented ST00012 UTF-8 transfer format in the user's
// example (GOST R 56042-2014). This is only a bank-transfer instruction, not SBP,
// a bank-issued universal QR, a payment authorization or proof of receipt.
import QRCode from 'qrcode'
import {qrRuns} from './qr.mjs'

const off=(reason)=>({status:'disabled',reason})
const unavailable=(reason)=>({status:'unavailable',reason})
const safeText=(v,max)=>typeof v==='string'&&v.length>0&&Array.from(v).length<=max&&v===v.trim()&&!/[|=\p{C}\p{Zl}\p{Zp}]/u.test(v)
const digits=(v,n)=>typeof v==='string'&&new RegExp('^\\d{'+n+'}$').test(v)&&!/^0+$/.test(v)
const minor=v=>{
 if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e10)return null
 const scaled=v*100,n=Math.round(scaled)
 return Number.isSafeInteger(n)&&Math.abs(scaled-n)<=Math.max(1e-8,Math.abs(scaled)*Number.EPSILON*4)?n:null
}
const decimal=(n)=>`${Math.floor(n/100)},${String(n%100).padStart(2,'0')}`
const isoDate=v=>{
 if(typeof v!=='string')return null
 const x=v.match(/^\d{4}-\d{2}-\d{2}/)?.[0]
 if(!x)return null
 const d=new Date(x+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==x)return null
 return x.split('-').reverse().join('.')
}
// All values must come from the same immutable direct commercial/seller snapshot.
// A legacy invoice with no recorded currency remains printable, but is not eligible.
export function paymentQrForSnapshot(s){
 const t=s?.template?.value,i=s?.invoice,p=s?.seller?.value
 if(t?.layout!=='modern'||t.payment_qr!==true)return off('QR оплаты отключён для этого шаблона.')
 if(!t.bank)return unavailable('QR оплаты требует видимого блока банковских реквизитов.')
 if(!i||!p||i.currency!=='RUB'||i.currency_source!=='recorded')return unavailable('Нужен счёт с явно сохранённой валютой RUB. Для старых счетов и других валют QR не формируется.')
 const total=minor(i.total),tax=minor(i.tax),subtotal=minor(i.subtotal)
 if(total===null||total<=0||tax===null||subtotal===null||subtotal+tax!==total)return unavailable('Суммы счёта не представлены точными копейками.')
 if(!['none','exclusive','included'].includes(i.tax_mode)||!['vat','tax'].includes(p.tax_label)||
  typeof i.tax_rate!=='number'||!Number.isFinite(i.tax_rate)||i.tax_rate<0||i.tax_rate>100||Math.abs(i.tax_rate*100-Math.round(i.tax_rate*100))>1e-7||
  (i.tax_mode==='none'?(tax!==0||i.tax_rate!==0):i.tax_rate<=0))return unavailable('Не подтверждён режим налога в сохранённом счёте.')
 if(!safeText(p.name,160))return unavailable('Для QR нужно точное наименование получателя до 160 символов без разделителей и управляющих символов.')
 if(!safeText(p.bank,45))return unavailable('Для QR нужно точное краткое наименование банка до 45 символов без разделителей и управляющих символов.')
 if(!digits(p.bank_account,20)||!digits(p.bik,9)||!digits(p.bank_corr,20))return unavailable('Для QR нужны корректные поля: расчётный и корреспондентский счёт по 20 цифр, БИК — 9 цифр.')
 if(!(digits(p.inn,10)||digits(p.inn,12))||p.kpp&&!digits(p.kpp,9))return unavailable('Проверьте ИНН и КПП получателя для QR оплаты.')
 const day=isoDate(i.date)
 if(!day||!safeText(i.number,160))return unavailable('Для QR нужны точные номер и дата счёта без разделителей и управляющих символов.')
 let purpose=`Оплата по счёту № ${i.number} от ${day}.`
 if(i.tax_mode==='none'&&p.tax_label==='vat')purpose+=' Без НДС.'
 else if(i.tax_mode!=='none')purpose+=` В том числе ${p.tax_label==='vat'?'НДС':'налог'} ${String(i.tax_rate).replace('.',',')}% ${decimal(tax)} руб.`
 if(!safeText(purpose,210))return unavailable('Назначение платежа превышает 210 символов или содержит недопустимые символы.')
 // The five mandatory fields are in standard order; the remaining named
 // fields carry exactly the captured tax identity, purpose and integer kopecks.
 const fields=[['Name',p.name],['PersonalAcc',p.bank_account],['BankName',p.bank],['BIC',p.bik],['CorrespAcc',p.bank_corr],['PayeeINN',p.inn],...(p.kpp?[['KPP',p.kpp]]:[]),['Purpose',purpose],['Sum',String(total)]]
 const payload='ST00012|'+fields.map(([key,value])=>key+'='+value).join('|')
 // Keep the printable symbol legible at 43 mm. Never shorten a field to fit.
 try{if(Buffer.byteLength(payload,'utf8')>1024||qrRuns(payload).size>97)return unavailable('Реквизиты слишком длинные для читаемого QR на листе A4. Используйте указанные реквизиты вручную.')}
 catch{return unavailable('Реквизиты не помещаются в QR оплаты.')}
 return {status:'ready',format:'ST00012',payload,purpose,amount_minor:total}
}

// A downloaded file cannot be revoked. This recheck governs only new saves and
// live renders, and never reconstructs a missing saved QR from older snapshots.
export function currentPaymentSnapshot(s,current){
 const i=s?.invoice
 if(!i||!current||current.status==='void'||current.status==='paid'||current.amount_paid>0||current.payment_review||current.credit_base)return false
 if(i.id!==current.id||i.number!==current.invoice_number||i.date!==current.created_at||(i.due_date||null)!==(current.due_date||null)||s.buyer?.contact_id!==current.contact_id||minor(i.total)!==minor(current.amount_due))return false
 try{
  const source=JSON.parse(current.direct_commercial)
  return [1,2].includes(source.version)&&source.currency==='RUB'&&i.currency==='RUB'&&source.tax_mode===i.tax_mode&&source.tax_rate===i.tax_rate&&minor(source.total)===minor(i.total)&&minor(source.subtotal)===minor(i.subtotal)&&minor(source.tax)===minor(i.tax)
 }catch{return false}
}
export function checkPaymentQr(s,current){
 const result=paymentQrForSnapshot(s)
 if(result.status==='ready'&&!currentPaymentSnapshot(s,current))return unavailable('Сохранённые реквизиты счёта не соответствуют текущему состоянию. Используйте новую проверенную форму.')
 return result
}
export function savedPayableQr(s,{voided=false}={}){
 const stored=s?.payment_qr
 if(voided||stored?.status!=='ready')return null
 const expected=paymentQrForSnapshot(s)
 if(expected.status!=='ready'||stored.format!==expected.format||stored.payload!==expected.payload||stored.purpose!==expected.purpose||stored.amount_minor!==expected.amount_minor)return null
 return stored
}

/** A gently rounded bank-payment symbol. Reserve finder, timing, alignment and
 * format modules exactly square; round only exposed convex corners of other
 * dark modules (0.16 module radius). Never punch holes, add a logo, or reduce
 * the four-module white quiet zone. Separate from existing QR renderers. */
export function qrPaymentSvg(payload,{size=180,label='QR оплаты по банковским реквизитам'}={}) {
  const {modules}=QRCode.create(String(payload),{errorCorrectionLevel:'M'}),n=modules.size,q=4,total=n+q*2
  const dark=(r,c)=>r>=0&&c>=0&&r<n&&c<n&&!!modules.get(r,c),f=x=>Number(x.toFixed(3)),d=[],reserved=[]
  for(let r=0;r<n;r++)for(let c=0;c<n;c++){
    if(!dark(r,c))continue
    const x=c+q,y=r+q
    if(modules.isReserved(r,c)){reserved.push(`M${x} ${y}h1v1h-1z`);continue}
    const north=dark(r-1,c),south=dark(r+1,c),west=dark(r,c-1),east=dark(r,c+1)
    const tl=!north&&!west ? .16:0,tr=!north&&!east ? .16:0,br=!south&&!east ? .16:0,bl=!south&&!west ? .16:0
    if(!tl&&!tr&&!br&&!bl){reserved.push(`M${x} ${y}h1v1h-1z`);continue}
    d.push(`M${f(x+tl)} ${y}H${f(x+1-tr)}Q${x+1} ${y} ${x+1} ${f(y+tr)}V${f(y+1-br)}Q${x+1} ${y+1} ${f(x+1-br)} ${y+1}H${f(x+bl)}Q${x} ${y+1} ${x} ${f(y+1-bl)}V${f(y+tl)}Q${x} ${y} ${f(x+tl)} ${y}Z`)
  }
  const safe=String(label).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c])
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" role="img" aria-label="${safe}"><rect width="${total}" height="${total}" fill="#fff"/><path d="${reserved.join('')}" fill="#11151a" shape-rendering="crispEdges"/><path d="${d.join('')}" fill="#11151a"/></svg>`
}
