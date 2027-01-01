/**
 * Freeze a submitted form while its exact request is in flight.
 * Inert keeps values in place and serializable (unlike disabled form controls).
 * Close controls, backdrop, Escape and Tab cannot discard the pending snapshot.
 * Programmatic closeModal() after a confirmed save is not intercepted.
 */
export function lockModalSave(bg,form,save,pendingLabel) {
  const closeControls=[...bg.querySelectorAll('[data-close]'),save]
  const disabled=new Map(closeControls.map(el=>[el,el.disabled]))
  const previousFocus=document.activeElement,heading=bg.querySelector('.modal-h h3')
  const oldHeadingTab=heading?.getAttribute('tabindex'),oldBusy=form.getAttribute('aria-busy')
  const oldInert=form.hasAttribute('inert'),oldSaveLabel=save.textContent
  let locked=true
  const stop=e=>{e.preventDefault();e.stopImmediatePropagation()}
  const keys=e=>{if(locked&&bg.isConnected&&(e.key==='Escape'||e.key==='Tab'))stop(e)}
  const backdrop=e=>{if(locked&&e.target===bg)stop(e)}
  const close=e=>{if(locked&&e.target.closest?.('[data-close]'))stop(e)}
  document.addEventListener('keydown',keys,true)
  bg.addEventListener('mousedown',backdrop,true)
  bg.addEventListener('click',close,true)
  for(const el of closeControls)el.disabled=true
  form.inert=true
  form.setAttribute('aria-busy','true')
  save.textContent=pendingLabel
  // A dialog with no enabled controls still needs a stable focus target. In
  // particular, Escape and Tab must not escape to the page behind the dialog.
  if(heading){heading.setAttribute('tabindex','-1');heading.focus({preventScroll:true})}
  return function unlock() {
    if(!locked)return
    locked=false
    document.removeEventListener('keydown',keys,true)
    bg.removeEventListener('mousedown',backdrop,true)
    bg.removeEventListener('click',close,true)
    if(!bg.isConnected)return
    form.inert=oldInert
    if(oldBusy===null)form.removeAttribute('aria-busy');else form.setAttribute('aria-busy',oldBusy)
    for(const [el,value] of disabled)el.disabled=value
    save.textContent=oldSaveLabel
    if(heading){if(oldHeadingTab===null)heading.removeAttribute('tabindex');else heading.setAttribute('tabindex',oldHeadingTab)}
    if(previousFocus?.isConnected&&bg.contains(previousFocus)&&!previousFocus.disabled)previousFocus.focus({preventScroll:true})
    else if(save.isConnected&&!save.disabled)save.focus({preventScroll:true})
  }
}
