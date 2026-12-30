import {getLanguage} from '../i18n.js'
// Same-origin, authenticated GET. Error bodies must never become downloads.
export async function downloadWarehouseCsv(path,query,filename,stillCurrent=()=>true){
 const params=new URLSearchParams(Object.entries({...query,lang:getLanguage()}).filter(([,v])=>v!==undefined&&v!==null&&v!==''))
 const headers={}
 try{const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;if(zone)headers['X-PSC-Timezone']=zone}catch{}
 const response=await fetch(path+'?'+params,{headers,credentials:'same-origin',cache:'no-store',redirect:'error'})
 if(!response.ok||!/^text\/csv(?:;|$)/i.test(response.headers.get('content-type')||'')){
  const data=await response.json().catch(()=>null)
  throw Object.assign(Error('CSV export unavailable'),{status:response.status,code:data?.code})
 }
 const blob=await response.blob()
 if(!stillCurrent())return false
 const url=URL.createObjectURL(blob),a=document.createElement('a')
 a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove()
 // Keep the Blob alive long enough for mobile browser download handling.
 setTimeout(()=>URL.revokeObjectURL(url),30000)
 return true
}
