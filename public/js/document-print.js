/* Standalone print controls. No customer data leaves the page, no network requests. */
const printButton=document.querySelector('[data-invoice-print]')
if(printButton)printButton.addEventListener('click',()=>window.print())
const copyButton=document.querySelector('[data-copy-invoice-bank]'),bank=document.querySelector('[data-invoice-bank]'),result=document.querySelector('[data-copy-result]')
if(copyButton&&bank&&result)copyButton.addEventListener('click',async()=>{
 const text=[...bank.querySelectorAll('.bank-value')].map(row=>row.querySelector('dt').textContent+': '+row.querySelector('dd').textContent).join('\n')
 let copied=false
 try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);copied=true}}catch{}
 if(!copied){const box=document.createElement('textarea');box.value=text;box.readOnly=true;box.setAttribute('aria-label','Банковские реквизиты');box.style.cssText='position:fixed;left:-1000px;top:0';document.body.appendChild(box);box.select();try{copied=document.execCommand('copy')}catch{}box.remove()}
 if(copied)result.textContent='Реквизиты скопированы.'
 else{const selection=window.getSelection(),range=document.createRange();range.selectNodeContents(bank);selection?.removeAllRanges();selection?.addRange(range);result.textContent='Реквизиты выделены. Нажмите Ctrl+C или воспользуйтесь копированием браузера.'}
})
