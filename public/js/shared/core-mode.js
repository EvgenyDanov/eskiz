// The production shell publishes a read-only capability view. Undefined in standalone unit-test
// imports keeps the legacy navigation fixture testable; browsers always receive this flag.
export const coreOnlyUI=()=>typeof window!=='undefined'&&window.__ESKIZ_CORE_ONLY!==false
const routes=['/stores','/auto-follow-ups','/automations','/receptionist','/autopilot','/setup','/welcome','/developers','/billing','/support','/payments','/shipping-labels','/suppliers','/slack-assistant','/intake','/conversations','/admin/billing']
export const disabledCorePath=path=>coreOnlyUI()&&routes.some(r=>path===r||path.startsWith(r+'/'))
