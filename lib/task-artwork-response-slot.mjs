// One process-wide slot includes response buffering until the socket finishes,
// not merely verification. No queue, no range responses, bounded 16 MiB buffer.
let inFlight=false
export function withTaskArtworkResponseSlot(res,fn){
 const closed=()=>res.destroyed||res.closed||res.writableFinished||res.socket?.destroyed
 // A peer may already have disconnected before listeners could be installed.
 if(closed())return
 if(inFlight)throw Object.assign(Error('custom_task_artwork_busy'),{code:'custom_task_artwork_busy',status:429})
 inFlight=true
 let done=false
 const release=()=>{if(done)return;done=true;inFlight=false;clearTimeout(timer);res.removeListener('finish',release);res.removeListener('close',release)}
 const timer=setTimeout(()=>{
  if(!closed())res.destroy()
  // Allow the ordinary socket close event to release the slot first. A response
  // destroyed before listeners were installed may never emit another close.
  setImmediate(()=>{if(closed())release()})
 },30000);timer.unref?.()
 res.once('finish',release);res.once('close',release)
 try{const out=fn();if(closed())release();return out}catch(e){release();throw e}
}
