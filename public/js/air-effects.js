/* Press-position illumination, inspired by millkivey/apple-buttons.
   No third-party runtime, pointer capture, layout mutation, animation loop or
   click interception. Existing primary buttons keep their hit target. */
let active = null
function clear() {
  if (!active) return
  active.classList.remove('air-press')
  active.style.removeProperty('--air-press-x')
  active.style.removeProperty('--air-press-y')
  active = null
}
document.addEventListener('pointerdown', e => {
  clear()
  if(e.button!==0 || !e.isPrimary || document.documentElement.dataset.theme!=='air' || document.documentElement.classList.contains('steady-work-motion'))return
  const b=e.target instanceof Element && e.target.closest('.btn.primary:not(:disabled):not([aria-disabled=true])')
  if(!b)return
  const rect=b.getBoundingClientRect()
  if(!rect.width || !rect.height)return
  const pct=(v,limit)=>Math.max(0,Math.min(100,v/limit*100)).toFixed(1)+'%'
  active=b
  b.style.setProperty('--air-press-x',pct(e.clientX-rect.left,rect.width))
  b.style.setProperty('--air-press-y',pct(e.clientY-rect.top,rect.height))
  b.classList.add('air-press')
},{passive:true})
for(const type of ['pointerup','pointercancel','dragstart','visibilitychange'])document.addEventListener(type,clear,{passive:true})
window.addEventListener('blur',clear,{passive:true})

// A small, interruptible selection capsule. Only the decorative layer moves;
// the real link positions, text, focus and aria-current update immediately.
const reduceNavMotion=matchMedia('(prefers-reduced-motion: reduce)')
export function captureAirNav(nav) {
  const running=nav.querySelector('.air-nav-ink')
  const link=nav.querySelector('.section-link.is-current')
  const allowed=document.documentElement.dataset.theme==='air'&&!reduceNavMotion.matches&&!document.documentElement.classList.contains('steady-work-motion')
  const rect=allowed&&link&&(running||link).getBoundingClientRect()
  nav.classList.remove('air-nav-moving')
  if(!rect || rect.width<1 || rect.height<1)return null
  return {rect,id:link.dataset.navSection,moving:!!running,scroll:nav.scrollLeft}
}
export function animateAirNav(nav,previous) {
  if(!previous||reduceNavMotion.matches||document.documentElement.dataset.theme!=='air'||document.documentElement.classList.contains('steady-work-motion'))return
  const link=nav.querySelector('.section-link.is-current')
  if(!link||(!previous.moving&&previous.id===link.dataset.navSection)||Math.abs(nav.scrollLeft-previous.scroll)>1)return
  const bounds=nav.getBoundingClientRect(),to=link.getBoundingClientRect(),from=previous.rect
  if(!to.width||!to.height||typeof nav.animate!=='function')return
  const ink=document.createElement('span')
  ink.className='air-nav-ink';ink.setAttribute('aria-hidden','true')
  Object.assign(ink.style,{left:(to.left-bounds.left+nav.scrollLeft)+'px',top:(to.top-bounds.top+nav.scrollTop)+'px',width:to.width+'px',height:to.height+'px'})
  nav.prepend(ink);nav.classList.add('air-nav-moving')
  const animation=ink.animate([
    {transform:`translate(${from.left-to.left}px,${from.top-to.top}px) scale(${from.width/to.width},${from.height/to.height})`},
    {transform:'none'}
  ],{duration:190,easing:'cubic-bezier(.18,.8,.25,1)'})
  const done=()=>{
    if(ink.parentElement===nav){ink.remove();nav.classList.remove('air-nav-moving')}
  }
  animation.onfinish=done;animation.oncancel=done
}
reduceNavMotion.addEventListener('change',()=>{
  if(!reduceNavMotion.matches)return
  const ink=document.querySelector('.air-nav-ink')
  if(ink){ink.getAnimations().forEach(a=>a.cancel());ink.parentElement?.classList.remove('air-nav-moving');ink.remove()}
})
