import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'

// Check computed appearance of actual fields reached through a real workflow,
// not merely the existence of a class or the absence of page overflow.
export async function assertStyledFields(scope,{count}={}) {
  const values=await scope.locator('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=color]):not([type=range]),select,textarea')
    .evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden').map(n=>{
      const s=getComputedStyle(n), r=n.getBoundingClientRect()
      const sample=document.createElement('span')
      sample.style.cssText='position:absolute;visibility:hidden;background:var(--field);'
      const disabled=n.matches(':disabled')
      if(disabled)sample.style.background='var(--field-disabled)'
      n.parentElement.append(sample)
      const expected=getComputedStyle(sample).backgroundColor
      sample.remove()
      return {id:n.id||n.name,tag:n.tagName,input:n.classList.contains('input'),background:s.backgroundColor,expected,radius:parseFloat(s.borderTopLeftRadius),
        height:r.height,arrow:s.backgroundImage,named:!!n.labels?.length||!!n.getAttribute('aria-label')||!!n.getAttribute('aria-labelledby'),
        horiz:r.left>=-2&&r.right<=innerWidth+2}
    }))
  if(count!==undefined)assert.equal(values.length,count)
  assert(values.length>0)
  for(const a of values){
    assert(a.input&&a.background===a.expected&&a.radius>=6&&a.height>=40&&a.named&&a.horiz,JSON.stringify(a))
    if(a.tag==='SELECT')assert.notEqual(a.arrow,'none',a.id+' has no themed disclosure arrow')
  }
  const out=process.env.PSC_APPEARANCE_SCREENSHOTS
  if(out){
    mkdirSync(out,{recursive:true})
    const mode=await scope.evaluate(()=>innerWidth+'-'+document.documentElement.dataset.theme)
    const name=values.map(x=>x.id).join('-').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,100)
    await scope.page().screenshot({path:join(out,mode+'-'+name+'.png'),animations:'disabled'})
  }
}
