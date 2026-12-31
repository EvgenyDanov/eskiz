/** Core boundary for integrations retained in source while providers are extracted. A saved key,
 * tenant flag or deployment environment variable never activates a provider. The isolated legacy
 * test preload is the only compatibility seam; it is not part of a managed installation. */
const legacyTest = globalThis[Symbol.for('eskiz.isolated-legacy-addon-test')] === true
export const coreOnly = !legacyTest
export const OPTIONAL_MODULES=Object.freeze(['online-payments','hosting','sms','slack','ai','marketing','accounting','shipping-provider','drive','supplier-provider','webhooks','storefront','external-agent'])
export const optionalEnabled = (_name) => legacyTest
export function requireOptionalModule(){if(coreOnly)throw Object.assign(new Error("Optional integration is not installed."),{code:"optional_module_disabled",status:410})}
const disabledRoutes=[
 /^\/webhooks(?:\/|$)/, /^\/api\/(?:stripe|billing|sms|sms-setup|slack|slack-setup|slack-operator|slack-test|ai|agent|qbo|xero|gdrive|embed|stores)(?:\/|$)/,
 /^\/api\/(?:capture|assistant|autopilot|project-support|automations)(?:\/|$)/, /^\/api\/settings\/disconnect\/(?!smtp$)[^/]+$/, /^\/api\/admin\/billing(?:\/|$)/, /^\/api\/admin\/(?:hosting-checkout|hosting-verification)(?:\/|$)/, /^\/api\/admin\/shops\/[^/]+\/hosting(?:\/|$)/, /^\/api\/export\/quickbooks\.iif$/,
 /^\/api\/payments\/(?:setup|test-authorize|collections|reconcile|reversals)(?:\/|$)/,
 /^\/api\/shipping\/labels(?:\/|$)/, /^\/api\/production\/jobs\/[^/]+\/labels(?:\/|$)/,
 /^\/api\/optional-art-unavailable(?:\/|$)/, /^\/api\/conversations\/[^/]+\/(?:reply|simulate)(?:\/|$)/, /^\/api\/stock(?:\/|$)/, /^\/api\/purchase-orders\/[^/]+\/supplier-check(?:\/|$)/, /^\/api\/catalog\/ss(?:\/|$)/, /^\/api\/suppliers\/(?:lookup|test|inventory|promo)(?:\/|$)/,
 /^\/api\/developers(?:\/|$)/, /^\/api\/v1(?:\/|$)/,
 /^\/(?:store|embed|stripe)(?:\/|$)/, /^\/p\/checkout(?:\/|$)/, /^\/p\/pay\/[^/]+\/checkout(?:\/|$)/,
]
export function optionalRoute(path){
 const p=String(path||'').replace(/\/+$/,'').toLowerCase()
 // The existing dedicated constructor intake key is a core business integration. Keep only the
 // narrow scope and management endpoint; the handler enforces the scope on writes.
 if(p==='/api/ai/intake'||p==='/api/v1/constructor/intake'||p==='/api/v1/me'||/^\/api\/developers\/agents(?:\/\d+(?:\/audit)?)?$/.test(p))return false
 return disabledRoutes.some(re=>re.test(p))
}
export function optionalModuleGate(req,res,next){
 if(!coreOnly||!optionalRoute(req.path))return next()
 res.set('Cache-Control','private, no-store');return res.status(410).json({error:'Optional integration is not installed.',code:'optional_module_disabled'})
}

export const optionalSetting=key=>/^(?:stripe_|anet_|twilio_|slack_|qbo_|gdrive_|ai_|ss_|sanmar_|alpha_|easypost_|label_|agent_|mode_(?:intake|estimates|followups|agent)|payment_provider$|payment_callback_key(?:_set)?$|deposit_percent$|api_access$|embed_|gangsheet_store_|webhook_)/.test(String(key))
