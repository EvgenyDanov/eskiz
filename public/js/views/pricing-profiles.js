import {api,$,esc,setPage,routeToken,routeIsCurrent,modal,closeModal,confirmModal,guardLeave,go,shopLocale} from '../core.js'
import {t} from '../i18n.js'
import {normalizeBand,bandKey,matrixModel,setMatrixRate} from '../shared/pricing-profile-matrix.js'
import {PROFILE_BOUNDS,makeProfileId,currencyPrecision,newProfileDraft,profileDraft,serializeProfile,newPlacement,serializePreview,configIncomplete} from '../shared/pricing-profile-form.js'

const P='/api/pricing/profiles',PAGE='/pricing/profiles'
const fallback={
 title:'Price setup',legacy:'Existing prices and matrices',intro:'Configure calculation profiles for your production. Each profile is one calculation method, with its own formats, quantity prices, limits and optional effects.',
 warning:'Preview only. Saving a profile or checking a price does not change existing orders, invoices, estimates, price books or matrices.',
 noAccess:'Calculation rules are available to managers only.',loading:'Loading profiles…',loadError:'Could not load calculation profiles.',retry:'Retry',
 new:'New profile',empty:'No calculation profiles configured',emptyHelp:'Start with the method you need. No prices or equipment limits are filled automatically.',
 identity:'Profile details',name:'Profile name',method:'Calculation method',dtf:'DTF',screenprint:'Screen printing',custom:'Other format-based technique',currency:'Currency',currencyHelp:'A profile uses this organization’s current currency. Prices are not converted.',
 configure:'Configure',check:'Check calculation',savedVersion:'Version {n}',incomplete:'Not configured',configured:'Check with inputs',archive:'Archive',archived:'Archived profiles',archiveStatus:'Archived',archivedNote:'Saved history is retained; archived profiles are not used in new previews.',
 archiveTitle:'Archive this profile?',archiveText:'The profile will no longer be used for new previews. Its saved versions and old documents remain unchanged.',archiveDone:'Profile archived.',
 newTitle:'New calculation profile',continue:'Continue to configuration',cancel:'Cancel',saved:'Version {n} saved.',back:'Back to profiles',save:'Save version',saving:'Saving…',
 noCurrency:'The organization has no supported currency configured. Set it in Settings before creating a profile.',currencyMismatch:'This profile uses {currency}, while the organization uses {current}. It cannot calculate a quote. Create a new profile with the current currency; no amounts are converted.',
 structure:'Formats',structureHelp:'Describe the real print formats, with their physical dimensions. Add only the formats you offer. The engine selects a fitting format from geometry, not by the name.',
 formatName:'Format name',width:'Width, mm',height:'Height, mm',addFormat:'Add format',formatEmpty:'No formats yet. Add the sizes your equipment supports.',
 remove:'Remove',formatReferenced:'Remove the tariffs that use this format first.',formatCount:'{count} tariff rows',
 tariffs:'Tariffs',tariffHelp:'Enter actual prices by format and quantity. Missing cells and quantity gaps are not extrapolated. A zero is a deliberate free rate, not a missing value.',
 tariffFormat:'Tariffs for format',chooseFormat:'Choose a format',addTariff:'Add tariff',tariffEmpty:'No tariffs for this format.',needFormat:'Add a physical format before creating a tariff.',
 bands:'Quantity ranges',nearest:'Nearest configured quantity',quantityMode:'Quantity price rule',bandsHelp:'The quantity must belong to a configured range. Use “No upper limit” only if that range is truly open-ended.',
 nearestHelp:'The closest configured quantity point in the profile is used; if equally close, choose the lower one. If the matching format and forms have no tariff at that point, the price remains unknown.',
 fromQty:'Quantity from',toQty:'Quantity to',pointQty:'Quantity point',unlimited:'No upper limit',forms:'Number of chargeable forms',unit:'Price per piece ({currency})',
 limits:'Equipment and calculation',limitsHelp:'These are physical constraints before selecting a tariff. Blank limits mean not configured, not unlimited.',maxWidth:'Maximum width, mm',maxHeight:'Maximum height, mm',maxForms:'Maximum physical forms',
 rotation:'Allow rotating a format when it fits',grouping:'DTF grouping',noneGroup:'Count each placement separately',sameGroup:'Combine compatible placements on the same surface',groupHelp:'Grouping requires measured coordinates on the same named surface. Without coordinates, each placement remains separate.',
 charges:'Setup and adjustment',floorRules:'Material surcharge and minimum',materialFactor:'Material multiplier (×)',materialHelp:'Optional multiplier on run and setup amounts, from 1 to 10. Blank = not applied.',minimumScope:'Minimum policy',minimumNone:'Do not apply a minimum',minimumApplication:'Minimum per calculation line / application',minimumQuote:'Minimum for the complete calculation',minimumThreshold:'Apply if quantity is below, pcs',minimumAll:'Apply at any quantity',minimumThresholdHelp:'Set the threshold (strictly below this quantity) or explicitly choose any quantity.',minimumMultiplier:'Minimum as multiplier of the per-piece rate (×)',minimumMultiplierHelp:'Optional. The larger of the configured amount and the per-piece rate times this multiplier is used as the application floor.',minimumScopeTitle:'Change the minimum policy?',minimumScopeText:'Values that do not apply to the selected policy will be left out of the new version. Earlier versions remain unchanged.',factor:'Enter a valid multiplier with up to 4 decimal places.',setup:'Common setup per application ({currency})',setupScreen:'Common setup per physical form ({currency})',formatSetup:'Setup per application ({currency})',formatSetupScreen:'Setup per physical form ({currency})',formatSetupHelp:'Blank = use the common setup rate. Enter 0 explicitly for free setup.',setupHelp:'If the common rate is unknown, leave blank and configure each used format separately. Enter 0 explicitly when no setup is charged.',minTotal:'Minimum total ({currency})',minHelp:'Optional amount. If a minimum policy is enabled, configure its amount or applicable multiplier.',
 effects:'Special effects',effectsHelp:'Optional additions. Enter a fixed per-piece amount and a percentage explicitly; use 0 only when the corresponding charge does not apply.',
 addEffect:'Add effect',effectName:'Effect name',effectMoney:'Surcharge per piece ({currency})',effectPercent:'Surcharge, %',physicalForms:'Additional physical forms',billingForms:'Additional chargeable forms',
 formsHelp:'Physical forms are added together. For tariff forms, the largest additional chargeable-form count among selected effects is added to the physical count.',
 emptyEffects:'No special effects configured.',page:'Page {page} of {total}',previous:'Previous',next:'Next',notConfigured:'Not configured',
 duplicateFormat:'A format with these dimensions already exists.',duplicateTariff:'This quantity range or point overlaps another tariff for the same format and forms.',requiredText:'Enter a name (1–120 characters).',invalidMethod:'Select a supported calculation method.',currencyError:'Select a supported currency.',dimension:'Enter an integer from 1 to 100,000 mm.',quantity:'Enter a positive integer quantity within the allowed range.',formsError:'Enter an integer count within the permitted range.',money:'Enter a nonnegative amount in the selected currency, using its permitted decimal places.',percent:'Enter a percentage from 0 to 1,000%, up to two decimals.',invalidReference:'Select a valid reference.',rowLimit:'The allowed number of rows has been reached.',underbaseError:'Specify whether there is an underbase.',coordinate:'Enter an integer coordinate from −100,000 to 100,000 mm.',
 error:'Check the highlighted values.',serverError:'The server could not save the profile. Check the rules and try again.',stale:'The saved profile has changed. Return to the profiles list and reload it before saving a new version.',uncertain:'The result of saving is not confirmed. Retry the same request, without editing the submitted values, or return to the list and check the saved version.',
 invalidProfile:'The profile configuration is invalid (for example, overlapping quantity ranges or duplicate rows). Check formats and tariffs.',accessError:'You no longer have permission for this action.',limitError:'The allowed profile or version limit has been reached.',
 discardTitle:'Discard unsaved configuration?',discardText:'The values entered in this profile will be lost. Saved versions remain unchanged.',discard:'Discard changes',discardUncertain:'The save result is uncertain. Return to the list and check the saved version before trying again.',
 modeTitle:'Change the quantity price rule?',modeText:'Nearest quantity does not use upper range bounds. When switching to ranges, each existing point becomes a single-quantity range; expand it in the matrix. Amounts are retained.',modeChange:'Change rule',
 preview:'Check a saved profile',previewIntro:'Enter the actual order quantity and the dimensions of each placement. This does not save a document, quote or amount. Only the selected profile version is used.',
 previewParameters:'Calculation parameters',qty:'Order quantity, pcs',placements:'Placements',placement:'Placement {n}',addPlacement:'Add placement',colors:'Visible ink colors (without underbase)',underbase:'White underbase',undecided:'Not specified',yes:'Yes',no:'No',plane:'Surface name',positionX:'X, mm',positionY:'Y, mm',planeHelp:'Optional. Matching surface names mean the same physical surface. Enter both measured coordinates if you specify a surface. Leave all three blank to calculate this placement separately.',effectChoose:'Special effects',
 calculate:'Calculate preview',calculating:'Calculating…',previewWait:'Enter the actual data to check a saved version.',previewChanged:'Input changed. Calculate again to obtain an up-to-date result.',previewError:'Could not calculate. Check the data and retry.',quoteInvalid:'The order data is invalid. Review placement dimensions, quantities and selected effects.',
 unconfigured:'Price cannot be calculated',unconfiguredHelp:'The total is unknown; missing or incompatible values are not interpreted as zero or guessed.',
 calculated:'Calculated preview',total:'Estimated total',line:'Calculation line {n}',format:'Format',physical:'Physical forms',chargeable:'Chargeable forms',perPiece:'Per piece including effects',baseUnit:'Base tariff per piece',dimensions:'Application size',millimetres:'mm',tariffQuantity:'Configured tariff quantity',setupRate:'Setup rate',run:'Run',setupShort:'Setup',lineTotal:'Line total',materialRunAdjustment:'Material surcharge on run',materialSetupAdjustment:'Material surcharge on setup',materialAdjustment:'Material surcharge',minimumFloor:'Application floor',applicationMinimum:'Application minimum adjustment',minimumAdjustment:'Overall minimum adjustment',minimumAppliedTotal:'Application minimum adjustments, total',materialAppliedTotal:'Material surcharges, total',versionUsed:'Profile version {n}',grouped:'Placements calculated together',
 issue_config_minimum_missing:'The selected minimum policy has no configured amount or multiplier.',issue_config_limits_missing:'Equipment limits are not configured.',issue_config_setup_missing:'Setup charge is not configured. Enter an explicit value.',issue_config_formats_missing:'No print formats configured.',issue_config_tariffs_missing:'No tariffs configured.',issue_currency_mismatch:'The profile and current organization use different currencies.',issue_underbase_required:'Specify the underbase.',issue_physical_form_limit:'The number of physical forms exceeds equipment limits.',issue_physical_size_limit:'The dimensions exceed the physical print limits.',issue_effect_missing:'A selected effect is no longer configured.',issue_format_missing:'No configured format fits this placement.',issue_tariff_missing:'There is no tariff for this format, quantity and chargeable forms.',issue_incompatible_overlap:'Incompatible placements overlap on the same surface.',issue_group_limit:'This placement grouping exceeds supported limits.',issue_amount_limit:'The resulting amount exceeds supported limits.',integrityError:'The saved profile failed integrity verification; reload the profile before trying again.',tariffOnly:'The amount covers the configured placement tariffs. Product cost and taxes are not calculated here.',groupingEvidence:'Grouping uses your declared axis-aligned coordinates. It does not confirm actual pattern geometry.',unpositioned:'{count} placements without coordinates calculated separately.',issueUnknown:'The calculation could not be completed for these inputs.',
 noResult:'No confirmed price yet.',
 embroidery:"Embroidery",
 guide_screenprint:"Price per placement by quantity, format and screen count. Separate setup per screen.",
 guide_dtf:"Price per placement by format and quantity. Compatible placements can be grouped.",
 guide_embroidery:"Price by stitch count, minimum charge and digitizing. Edit the existing price book.",
 guide_custom:"UV-DTF, heat transfer, sublimation and other techniques. Choose prices by format and quantity or use your own matrix.",
 guide_editEmbroidery:"Set rates",
 guide_addProfile:"Add a calculation profile",
 guide_start:"Set up calculation",
 guide_profileCount:"Saved profiles: {count}",
 guide_noProfile:"No profiles yet",
 guide_legacyPreview:"Open existing calculator",
 guide_customMatrix:"Custom price matrix",
 guide_book:"Service rates",
 guide_choose:"What do you need to set up?",
 guide_intro:"Choose a technique. You can create separate profiles for different equipment and materials; use your own price list.",
 guide_saved:"Your calculation profiles",
 guide_formatOverride:"Format-specific setup",
 guide_openProfile:"Edit your calculation",
 guide_visible:"A profile calculates the placement only, not the product or tax. To use it in a document, check the calculation and add the line explicitly.",
 refreshProfiles:"Refresh pricing rules",
 refreshedProfiles:"Current rules loaded. Review the inputs and calculate again. The document draft is unchanged.",
 refreshedEmpty:"No active pricing rules are currently configured. Document fields are unchanged.",
 refreshedUnavailable:"The previously selected profile is no longer available. Choose another profile. The document draft is unchanged.",
 refreshedKind:"The selected calculation method changed. Re-enter the calculation parameters. The document draft is unchanged.",
 refreshedEffects:"The rules changed and some selected effects are no longer available. Review the effects and calculate again. The document draft is unchanged.",
 refreshProfilesError:"Could not load current pricing rules. Retry; the document draft and entered calculation parameters are unchanged.",
 bulk:"Paste tariff rows",
 bulkIntro:"Copy rows from a spreadsheet without headers. Column order is shown below. Only new rows for the selected format are added; old values are not replaced.",
 bulkBands:"Quantity from → quantity to (* for no upper limit) → price per piece",
 bulkBandsScreen:"Quantity from → quantity to (* for no upper limit) → chargeable forms → price per piece",
 bulkNearest:"Quantity → price per piece",
 bulkNearestScreen:"Quantity → chargeable forms → price per piece",
 bulkBadRow:"Row {n}: check the number of columns. Use tab-separated columns.",
 bulkLabel:"Tariff rows (tab-separated columns)",
 bulkAdd:"Add to draft",
 bulkEmpty:"Paste at least one row.",
 bulkConflict:"Rows were not added. Check existing fields, overlapping ranges and input values.",
 guide_optionSet:"Configured",
 guide_customTitle:"Other techniques",
 guide_existingBook:"Existing price book",
 guide_screenLimit:"Include any underbase and other physical screens.",
 guide_formatExample:"e.g. A4",
 guide_sizeUnits:"Enter dimensions in millimetres, e.g. 30 × 40 cm = 300 × 400 mm.",
 bulkRowLocation:"Pasted row {n}.",
 bulkExistingLocation:"Existing tariff row {n}.",
 bulkStepLocation:"Section: {step}.",
 matrixRowPage:"Rows: {page} of {total}",
 matrixColPage:"Columns: {page} of {total}",
 matrixFormColumn:"Chargeable forms: {n}",
 matrixCell:"Quantity {band}, {column}, price per piece ({currency})",
 matrixEditBand:"Edit quantity {band}",
 matrixRemoveBand:"Remove quantity {band}",
 matrixEdit:"Edit",
 matrixPasteFormat:"Format for pasted rates",
 matrixScreenNote:"Rows are quantities; columns are chargeable forms. Select a different print format for another size.",
 matrixFormatNote:"Rows are quantities; columns are print formats.",
 matrixFormsTo:"Form columns from 1 to",
 matrixShowForms:"Show form columns",
 matrixFormsHelp:"Shows blank columns without setting prices or changing existing rates.",
 matrixAddBand:"Add quantity",
 matrixEmpty:"Add a quantity to fill the price matrix.",
 matrixNeedForms:"Enter the chargeable form count for the columns.",
 matrixQuantity:"Quantity, pcs",
 matrixCellsHelp:"Price per placement in {currency}, excluding product and tax. Empty means not configured; 0 means no charge.",
 matrixEditHelp:"The quantity for every rate in this row will change; amounts are retained.",
 matrixBandHelp:"Add your quantity or range. Enter prices in the matrix; blank cells are not saved as tariffs.",
 matrixModeConflict:"Cannot switch to nearest quantity: several rates have the same starting point for one format and form count. Edit the ranges or create another profile.",
 matrixRemoveTitle:"Remove rates for this quantity?",
 matrixRemoveText:"Only rates in this draft row will be removed. Earlier saved versions and documents are unchanged.",
 screenUnderbaseNote:"The white underbase counts as one physical screen when explicitly selected in the calculation. Chargeable forms can differ due to special effects; configure them below.",
 settingsScope:"These settings calculate decoration, not the product or tax. The existing price book is not automatically replaced.",
 matrixProfileChoice:"Calculation variant"
}
const T=(k,p)=>t('pricing.profile_'+k,fallback[k]??k,p),H=(k,p)=>esc(T(k,p))
const method=k=>T(k),a=(k,path='',extra='')=>`<button type="button" class="btn ghost" data-pr-action="${esc(k)}" ${path!==''?'data-pr-target="'+esc(path)+'"':''} ${extra}>${H(k)}</button>`
const button=(k,action,extra='',primary=false)=>`<button type="button" class="btn ${primary?'':'ghost'}" data-pr-action="${esc(action)}" ${extra}>${H(k)}</button>`
const opt=(v,label,selected)=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(label)}</option>`
const fld=(path,label,html,help='')=>`<div class="pr-field"><label for="pr-${esc(path)}">${label}</label>${html}${help?'<small id="pr-help-'+esc(path)+'">'+help+'</small>':''}</div>`
const input=(path,k,value,attrs='',help='',params)=>fld(path,H(k,params),`<input class="input" type="text" id="pr-${esc(path)}" data-pr-path="${esc(path)}" value="${esc(value)}" ${attrs} ${help?'aria-describedby="pr-help-'+esc(path)+'"':''}>`,help)
const select=(path,k,value,choices,help='')=>fld(path,H(k),`<select class="input" id="pr-${esc(path)}" data-pr-path="${esc(path)}" ${help?'aria-describedby="pr-help-'+esc(path)+'"':''}>${choices.map(([v,label])=>opt(v,label,value)).join('')}</select>`,help)
const check=(path,k,value)=>`<label class="pr-check"><input type="checkbox" data-pr-path="${esc(path)}" ${value?'checked':''}><span>${H(k)}</span></label>`
const section=(k,help,body)=>`<section class="card pr-section" data-pr-section="${esc(k)}"><header><h2>${H(k)}</h2>${help?'<p>'+H(help)+'</p>':''}</header>${body}</section>`
const advanced=(s,id,k,help,body,initial=false)=>`<details class="card pr-advanced" data-pr-details="${esc(id)}" ${(s.expanded[id]??initial)?'open':''}><summary>${H(k)}${initial?'<span class="pill green pr-option-status">'+H('guide_optionSet')+'</span>':''}</summary><div class="pr-section">${help?text(help):''}${body}</div></details>`
const sectionKey=p=>!p?null:/^(limits\.|allow_format_rotation$|grouping$)/.test(p)?'limits':p.startsWith('formats.')?'structure':/^(tariffs\.|quantity_mode$)/.test(p)?'tariffs':p.startsWith('effects.')?'effects':/^minimum_|material_factor_bps/.test(p)?'floorRules':p==='setup_minor'?'charges':null
const grid=body=>`<div class="pr-grid">${body}</div>`,num='inputmode="numeric" autocomplete="off"',decimal='inputmode="decimal" autocomplete="off"'
const pager=(page,pages)=>pages<=1?'':`<div class="pr-pager">${button('previous','page','data-page="'+(page-1)+'" '+(page===1?'disabled':''))}<span>${H('page',{page,total:pages})}</span>${button('next','page','data-page="'+(page+1)+'" '+(page===pages?'disabled':''))}</div>`
const text=(k,p)=>`<p class="pr-muted">${H(k,p)}</p>`
const set=(root,path,value)=>{const bits=path.split('.');let o=root;for(const k of bits.slice(0,-1)){if(!o||!Object.hasOwn(o,k))return;o=o[k]}const key=bits.at(-1);if(o&&Object.hasOwn(o,key))o[key]=value}
const validCurrency=c=>typeof c==='string'&&/^[A-Z]{3}$/.test(c)&&Intl.supportedValuesOf('currency').includes(c)
const getPath=(root,path)=>path.split('.').reduce((o,k)=>o?.[k],root)
const stateError=(e,kind='save')=>{
 const code=e?.data?.code
 if(e?.status===403)return T('accessError')
 if(code==='pricing_profile_stale'||code==='pricing_profile_archived'||code==='pricing_profile_request_conflict'||code==='pricing_profile_missing')return T('stale')
 if(code==='pricing_profile_corrupt')return T('integrityError')
 if(code==='pricing_profile_limit')return T('limitError')
 if(code==='pricing_profile_invalid')return T('invalidProfile')
 if(code==='pricing_quote_invalid')return T('quoteInvalid')
 return T(kind==='preview'?'previewError':!e?.status||e.status>=500?'uncertain':'serverError')
}
const validationKey=k=>({forms:'formsError',underbase:'underbaseError',currency:'currencyError'}[k]||k)
function localError(err){return T(validationKey(err.key||'error'))}
function displayAmount(value,currency,digits){
 if(!Number.isSafeInteger(value)||value<0||!Number.isInteger(digits)||digits<0||digits>3)return '—'
 try{
  const minor=BigInt(value),scale=10n**BigInt(digits),whole=minor/scale,fraction=(minor%scale).toString().padStart(digits,'0')
  return new Intl.NumberFormat(shopLocale(),{style:'currency',currency,minimumFractionDigits:digits,maximumFractionDigits:digits}).formatToParts(whole).map(part=>part.type==='fraction'?fraction:part.value).join('')
 }catch{return '—'}
}
const profileStatus=p=>configIncomplete(p.config)?'incomplete':'configured'
const uniq=a=>[...new Set(a)]
const fieldPath=(root,path)=>[...root.querySelectorAll('[data-pr-path]')].find(el=>el.dataset.prPath===path)
function showError(root,message,path,explicitField=null){
 const el=root.querySelector('.pr-error');el.hidden=false;el.textContent=message
 if(path||explicitField){const field=explicitField||fieldPath(root,path);if(field){for(let p=field.parentElement;p&&p!==root;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;field.setAttribute('aria-invalid','true');field.scrollIntoView({block:'center'});field.focus({preventScroll:true});return}}
 el.scrollIntoView({block:'nearest'});el.focus({preventScroll:true})
}
function clearError(root){const el=root.querySelector('.pr-error');if(el){el.hidden=true;el.textContent=''}root.querySelectorAll('[aria-invalid=true]').forEach(n=>n.removeAttribute('aria-invalid'))}
function styles(){if(!$('#pricing-profiles-css')){const el=document.createElement('link');el.id='pricing-profiles-css';el.rel='stylesheet';el.href='/css/pricing-profiles.css';document.head.append(el)}}
function listMarkup(data,preferred=''){
 const kindKeys=['screenprint','dtf','embroidery','custom']
 const guide=kindKeys.map(k=>{
  const profiles=data.profiles.filter(p=>!p.archived&&p.config.kind===k),count=profiles.length
  const actions=k==='embroidery'?'<a class="btn" href="#/pricing?chart=book&service=Embroidery">'+H('guide_editEmbroidery')+'</a>':(count===1?button('guide_openProfile','edit','data-pr-target="'+esc(profiles[0].id)+'"',true):count>1?`<div class="pr-field"><label for="pr-profile-choice-${esc(k)}">${H('matrixProfileChoice')}</label><select class="input" id="pr-profile-choice-${esc(k)}" data-pr-profile-choice>${profiles.map(p=>opt(p.id,p.name,'')).join('')}</select></div>${button('guide_openProfile','edit-choice','',true)}`:'')+button(count?'guide_addProfile':'guide_start','new-technique','data-pr-target="'+k+'" '+(validCurrency(data.current_currency)?'':'disabled'),!count)
  const links=k==='custom'?'<a class="pr-secondary-link" href="#/matrices">'+H('guide_customMatrix')+'</a><a class="pr-secondary-link" href="#/pricing?chart=book">'+H('guide_book')+'</a>':''
  return `<article class="card pr-method-card ${k===preferred?'pr-method-preferred':''}"><div class="pr-method-description"><h3>${H(k==='custom'?'guide_customTitle':k)}</h3><p class="pr-muted">${H('guide_'+k)}</p></div><div class="pr-method-actions">${actions}</div><div class="pr-method-links">${k==='embroidery'?text('guide_existingBook'):count?text('guide_profileCount',{count}):text('guide_noProfile')}${links}</div></article>`

 }).join('')

 const active=data.profiles.filter(p=>!p.archived),archived=data.profiles.filter(p=>p.archived)
 const row=(p,arch=false)=>`<article class="card pr-profile-card"><div class="pr-profile-title"><h3>${esc(p.name)}</h3><span class="pill ${arch?'gray':configIncomplete(p.config)?'amber':'green'}">${H(arch?'archiveStatus':profileStatus(p))}</span></div><p class="pr-muted">${esc(method(p.config.kind))} · ${esc(p.config.currency)} · ${H('savedVersion',{n:p.revision})}</p>${arch?'':`<div class="pr-actions">${button('configure','edit','data-pr-target="'+esc(p.id)+'"',true)}${button('check','preview','data-pr-target="'+esc(p.id)+'"')}${button('archive','archive','data-pr-target="'+esc(p.id)+'"')}</div>`}</article>`
 return `${text('warning')}${!validCurrency(data.current_currency)?`<p class="pr-error" role="alert" tabindex="-1">${H('noCurrency')}</p>`:'<p class="pr-error" role="alert" hidden tabindex="-1"></p>'}
 <section class="pr-onboarding"><div class="pr-head"><div><h2>${H('guide_choose')}</h2>${text('guide_intro')}</div></div><div class="pr-methods">${guide}</div></section>
 ${active.length?`<h2 class="pr-saved-heading" id="pr-saved-profiles" tabindex="-1">${H('guide_saved')}</h2><div class="pr-list">${active.map(p=>row(p)).join('')}</div>`:`<div class="card pr-empty"><h3>${H('empty')}</h3>${text('emptyHelp')}</div>`}
 ${archived.length?`<details class="pr-archived"><summary>${H('archived')} · ${archived.length}</summary>${text('archivedNote')}<div class="pr-list">${archived.map(p=>row(p,true)).join('')}</div></details>`:''}`
}
const tabnav=()=>`<nav class="tabs pr-tabs" aria-label="${H('title')}"><span class="pr-tab-current" aria-current="page">${H('title')}</span><a class="btn ghost" href="#/pricing?chart=book">${H('legacy')}</a></nav>`
function bulkDialog(editor,done){
 const d=editor.draft,format=editor.tariffFormat,screen=d.kind==='screenprint',bands=d.quantity_mode==='bands'
 if(!d.formats.some(f=>f.id===format))return
 const columns=(bands?'bulkBands':'bulkNearest')+(screen?'Screen':'')
 modal({title:T('bulk'),body:`<div class="field"><p class="dim">${H('bulkIntro')}</p><p><strong>${H(columns)}</strong></p><label for="pr-bulk-input">${H('bulkLabel')}</label><textarea class="input" rows="8" maxlength="400000" id="pr-bulk-input"></textarea><p id="pr-bulk-error" role="alert" hidden style="color:var(--red)"></p></div>`,footer:`<button type="button" class="btn ghost" data-close>${H('cancel')}</button><button type="button" id="pr-bulk-add" class="btn">${H('bulkAdd')}</button>`,onMount:bg=>{
  const error=$('#pr-bulk-error',bg),box=$('#pr-bulk-input',bg),fail=message=>{error.hidden=false;error.textContent=message}
  $('#pr-bulk-add',bg).onclick=()=>{
   let raw=box.value.replace(/\r/g,'').split('\n').map((line,i)=>({line:line.trim(),n:i+1})).filter(x=>x.line)
   if(!raw.length)return fail(T('bulkEmpty'))
   if(raw.length+d.tariffs.length>PROFILE_BOUNDS.tariffs)return fail(T('rowLimit'))
   const rows=[]
   for(const {line,n} of raw){
    const c=line.split('\t').map(s=>s.trim())
    if(c.length!==(bands?3:2)+Number(screen)||c.some(x=>!x))return fail(T('bulkBadRow',{n}))
    const [qty_min]=c,qty_max=bands?c[1]:'',open=bands&&qty_max==='*',forms=screen?c.at(-2):''
    rows.push({format_id:format,qty_min,qty_max:open?'':qty_max,open,forms,unit_minor:c.at(-1)})
   }
   try{serializeProfile({...d,tariffs:[...d.tariffs,...rows]})}
   catch(err){
    const path=err.path||'',index=Number(path.split('.')[1])
    const location=path.startsWith('tariffs.')&&Number.isInteger(index)?index>=d.tariffs.length?T('bulkRowLocation',{n:raw[index-d.tariffs.length]?.n??index-d.tariffs.length+1}):T('bulkExistingLocation',{n:index+1}):sectionKey(path)?T('bulkStepLocation',{step:T(sectionKey(path))}):''
    return fail([T('bulkConflict'),location,localError(err)].filter(Boolean).join(' '))
   }
   closeModal();done(rows)
  }
  box.focus()
 }})
}
const rowPageSize=24,colPageSize=8
const scope=s=>s.draft.kind==='screenprint'?s.tariffFormat:'all'
const model=s=>{
 const n=Number(s.draft.limits.max_forms)
 const forms=s.draft.kind==='screenprint'&&Number.isSafeInteger(n)&&n>=1&&n<=PROFILE_BOUNDS.forms?Array.from({length:n},(_,i)=>String(i+1)):[]
 return matrixModel(s.draft,{formatId:s.tariffFormat,extraBands:s.matrixBands.get(scope(s))||[],extraForms:[...forms,...(s.matrixForms.get(s.tariffFormat)||[])]})
}
const cellToken=(format,forms,b)=>JSON.stringify([format,forms,b.qty_min,b.open?'*':b.qty_max])
const bandLabel=(b,mode)=>mode==='nearest'?b.qty_min:b.open?b.qty_min+'+':b.qty_min===b.qty_max?b.qty_min:b.qty_min+'–'+b.qty_max
function tablePager(page,pages,type){
 return pages<=1?'':`<div class="pr-pager">${button('previous','matrix-page','data-axis="'+type+'" data-page="'+(page-1)+'" '+(page===1?'disabled':''))}<span>${H(type==='rows'?'matrixRowPage':'matrixColPage',{page,total:pages})}</span>${button('next','matrix-page','data-axis="'+type+'" data-page="'+(page+1)+'" '+(page===pages?'disabled':''))}</div>`
}
function matrixMarkup(s){
 const d=s.draft,m=model(s),rows=Math.max(1,Math.ceil(m.bands.length/rowPageSize)),cols=Math.max(1,Math.ceil(m.columns.length/colPageSize))
 s.tariffPage=Math.min(s.tariffPage,rows);s.columnPage=Math.min(s.columnPage,cols)
 const visibleBands=m.bands.slice((s.tariffPage-1)*rowPageSize,s.tariffPage*rowPageSize),visibleCols=m.columns.slice((s.columnPage-1)*colPageSize,s.columnPage*colPageSize)
 const selected=d.formats.find(f=>f.id===s.tariffFormat)
 const colName=c=>m.screen?T('matrixFormColumn',{n:c.forms}):c.format.name.trim()||T('notConfigured')
 const heading=visibleCols.map(c=>`<th scope="col" ${m.screen?'':'data-pr-format-header="'+esc(c.key)+'"'}>${esc(m.screen?c.forms:colName(c))}</th>`).join('')
 const body=visibleBands.map(b=>{
  const cells=visibleCols.map(c=>{
   const format=m.screen?s.tariffFormat:c.key,forms=m.screen?c.forms:'',r=m.cells.get(JSON.stringify([b.key,c.key]))
   const path=r?'data-pr-path="tariffs.'+d.tariffs.indexOf(r)+'.unit_minor"':''
   return `<td><input class="input pr-matrix-rate" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" ${path} data-pr-matrix-cell="${esc(cellToken(format,forms,b))}" aria-label="${H('matrixCell',{band:bandLabel(b,d.quantity_mode),column:colName(c),currency:d.currency})}" value="${esc(r?.unit_minor??'')}" placeholder="—"></td>`
  }).join('')
  return `<tr><th scope="row"><div class="pr-matrix-quantity"><strong>${esc(bandLabel(b,d.quantity_mode))}</strong><button class="btn ghost sm" type="button" data-pr-action="edit-band" data-pr-target="${esc(b.key)}" aria-label="${H('matrixEditBand',{band:bandLabel(b,d.quantity_mode)})}">${H('matrixEdit')}</button><button class="btn ghost sm" type="button" data-pr-action="remove-band" data-pr-target="${esc(b.key)}" aria-label="${H('matrixRemoveBand',{band:bandLabel(b,d.quantity_mode)})}">×</button></div></th>${cells}</tr>`
 }).join('')
 const disabled=!d.formats.length||d.tariffs.length>=PROFILE_BOUNDS.tariffs
 return `${grid(select('quantity_mode','quantityMode',d.quantity_mode,[['bands',T('bands')],['nearest',T('nearest')]],H(d.quantity_mode==='bands'?'bandsHelp':'nearestHelp'))+
 `<div class="pr-field"><label for="pr-tariff-filter">${H(m.screen?'tariffFormat':'matrixPasteFormat')}</label><select class="input" id="pr-tariff-filter" ${!d.formats.length?'disabled':''}>${opt('',T('chooseFormat'),s.tariffFormat)}${d.formats.map(f=>opt(f.id,f.name.trim()||T('notConfigured'),s.tariffFormat)).join('')}</select></div>`)}
 ${m.screen?text('matrixScreenNote'):text('matrixFormatNote')}
 ${m.screen&&selected?`<div class="pr-matrix-controls"><div class="pr-field"><label for="pr-matrix-forms">${H('matrixFormsTo')}</label><input class="input" id="pr-matrix-forms" type="text" inputmode="numeric" autocomplete="off"></div>${button('matrixShowForms','matrix-forms')}${text('matrixFormsHelp')}</div>`:''}
 <div class="pr-actions">${button('matrixAddBand','add-band',disabled||m.screen&&!selected?'disabled':'',true)}${button('bulk','bulk-tariff',!selected||disabled?'disabled':'')}</div>
 ${!d.formats.length?text('needFormat'):!visibleBands.length?text('matrixEmpty'):!visibleCols.length?text('matrixNeedForms'):`<div class="pr-matrix-scroll" tabindex="0" role="region" aria-label="${H('tariffs')}"><table class="pr-matrix" style="--pr-cols:${visibleCols.length}"><thead><tr><th scope="col">${H('matrixQuantity')}</th>${heading}</tr></thead><tbody>${body}</tbody></table></div>`}
 ${tablePager(s.tariffPage,rows,'rows')}${tablePager(s.columnPage,cols,'columns')}${text('matrixCellsHelp',{currency:d.currency})}`
}
function bandDialog(s,current,done){
 const d=s.draft,bands=d.quantity_mode==='bands'
 modal({title:T(current?'matrixEdit':'matrixAddBand'),body:`<p class="dim">${H(current?'matrixEditHelp':'matrixBandHelp')}</p><div class="field"><label for="pr-band-from">${H(bands?'fromQty':'pointQty')}</label><input class="input" id="pr-band-from" inputmode="numeric" value="${esc(current?.qty_min??'')}"></div>${bands?`<div class="field"><label for="pr-band-to">${H('toQty')}</label><input class="input" id="pr-band-to" inputmode="numeric" value="${esc(current?.qty_max??'')}" ${current?.open?'disabled':''}><label class="pr-check"><input id="pr-band-open" type="checkbox" ${current?.open?'checked':''}>${H('unlimited')}</label></div>`:''}<p id="pr-band-error" role="alert" hidden style="color:var(--red)"></p>`,footer:`<button type="button" class="btn ghost" data-close>${H('cancel')}</button><button type="button" id="pr-band-save" class="btn">${H(current?'matrixEdit':'matrixAddBand')}</button>`,onMount:bg=>{
  const from=$('#pr-band-from',bg),to=$('#pr-band-to',bg),open=$('#pr-band-open',bg),error=$('#pr-band-error',bg)
  if(open)open.onchange=()=>{to.disabled=open.checked}
  const fail=msg=>{error.hidden=false;error.textContent=msg}
  $('#pr-band-save',bg).onclick=()=>{
   const band=normalizeBand({qty_min:from.value,qty_max:to?.value,open:!!open?.checked},d.quantity_mode)
   if(!band)return fail(T('quantity'))
   const key=bandKey(band,d.quantity_mode),old=current?.key
   if(model(s).bands.some(b=>b.key===key&&b.key!==old))return fail(T('duplicateTariff'))
   if(model(s).bands.length>=PROFILE_BOUNDS.tariffs&&!current)return fail(T('rowLimit'))
   if(current){
    const same=r=>(d.kind!=='screenprint'||r.format_id===s.tariffFormat)&&bandKey(r,d.quantity_mode)===old
    const tariffs=d.tariffs.map(r=>same(r)?{...r,...band}:r)
    // Do not move an existing rate into an overlapping range silently.
    try{serializeProfile({...d,tariffs})}catch(err){return fail(localError(err))}
    d.tariffs=tariffs
   }
   closeModal();done(band,old)
  };from.focus()
 }})
}
function editorMarkup(s){
 const d=s.draft,screen=d.kind==='screenprint',moneyParams={currency:d.currency}
 const formats=d.formats.map((f,i)=>{
  const p='formats.'+i+'.',count=d.tariffs.filter(r=>r.format_id===f.id).length
  return `<div class="pr-row pr-format">${input(p+'name','formatName',f.name,'maxlength="120" placeholder="'+H('guide_formatExample')+'"')}${input(p+'width_mm','width',f.width_mm,num)}${input(p+'height_mm','height',f.height_mm,num)}<details class="pr-format-special" data-pr-details="format-${esc(f.id)}" ${(s.expanded['format-'+f.id]??!!f.setup_minor)?'open':''}><summary>${H('guide_formatOverride')}</summary>${input(p+'setup_minor',screen?'formatSetupScreen':'formatSetup',f.setup_minor,decimal,H('formatSetupHelp'),moneyParams)}</details><div class="pr-row-tail">${count?'<small class="pr-muted">'+H('formatCount',{count})+'</small>':''}${button('remove','remove-format','data-index="'+i+'"')}</div></div>`
 }).join('')
 const es=d.effects.map((e,i)=>{
  const p='effects.'+i+'.'
  return `<div class="pr-effect"><div class="pr-top">${input(p+'name','effectName',e.name,'maxlength="120"')}${button('remove','remove-effect','data-index="'+i+'"')}</div>${grid(input(p+'unit_minor','effectMoney',e.unit_minor,decimal,'',moneyParams)+input(p+'percent_bps','effectPercent',e.percent_bps,decimal)+(screen?input(p+'extra_forms','physicalForms',e.extra_forms,num)+input(p+'tariff_forms','billingForms',e.tariff_forms,num):''))}</div>`
 }).join('')
 const form=`<form id="pr-editor" novalidate>
 <p class="pr-error" tabindex="-1" role="alert" hidden></p>
 <div class="pr-config-top">
 ${section('identity','',input('name','name',d.name,'maxlength="120"'))}
 ${section('charges','',input('setup_minor',screen?'setupScreen':'setup',d.setup_minor,decimal,H('setupHelp'),moneyParams))}
 </div>
 ${section('limits','limitsHelp',grid(input('limits.max_width_mm','maxWidth',d.limits.max_width_mm,num)+input('limits.max_height_mm','maxHeight',d.limits.max_height_mm,num)+(screen?input('limits.max_forms','maxForms',d.limits.max_forms,num,H('guide_screenLimit')):''))+check('allow_format_rotation','rotation',d.allow_format_rotation)+(d.kind==='dtf'?select('grouping','grouping',d.grouping,[['none',T('noneGroup')],['same_plane',T('sameGroup')]],H('groupHelp')):'')+(screen?text('screenUnderbaseNote'):''))}
 ${section('structure','structureHelp',text('guide_sizeUnits')+(formats||text('formatEmpty'))+`<div class="pr-actions">${button('addFormat','add-format',d.formats.length>=PROFILE_BOUNDS.formats?'disabled':'')}</div>`)}
 ${section('tariffs','tariffHelp',matrixMarkup(s))}
 ${advanced(s,'floor','floorRules','',grid(input('material_factor_bps','materialFactor',d.material_factor_bps,decimal,H('materialHelp'))+select('minimum_scope','minimumScope',d.minimum_scope,[['none',T('minimumNone')],['application',T('minimumApplication')],['quote',T('minimumQuote')]]))+
 (d.minimum_scope==='none'?'':grid(input('minimum_quantity_threshold','minimumThreshold',d.minimum_quantity_threshold,num+' '+(d.minimum_all?'disabled':''),H('minimumThresholdHelp'))+input('minimum_total_minor','minTotal',d.minimum_total_minor,decimal,H('minHelp'),moneyParams)+(d.minimum_scope==='application'?input('minimum_rate_multiplier_bps','minimumMultiplier',d.minimum_rate_multiplier_bps,decimal,H('minimumMultiplierHelp')):''))+check('minimum_all','minimumAll',d.minimum_all)),!!d.material_factor_bps||d.minimum_scope!=='none')}
 ${advanced(s,'effects','effects','effectsHelp',(screen?text('formsHelp'):'')+(es||text('emptyEffects'))+`<div class="pr-actions">${button('addEffect','add-effect',d.effects.length>=PROFILE_BOUNDS.effects?'disabled':'')}</div>`,!!d.effects.length)}
 <div class="pr-savebar"><p role="status" id="pr-save-status">${esc(s.message||'')}</p><div class="pr-actions">${button('cancel','back')}${d.revision&&!s.dirty?button('check','preview-saved'):''}<button type="submit" class="btn" id="pr-save">${H('save')}</button></div></div>
 </form>`
 return `<div class="pr-head"><div><h2>${esc(d.name||T('newTitle'))}</h2><p class="pr-muted">${esc(method(d.kind))} · ${esc(d.currency)}${d.revision?' · '+H('savedVersion',{n:d.revision}):''}</p></div><div class="pr-actions">${button('back','back')}${button('check','preview-saved',!d.revision||s.dirty?'disabled':'')}</div></div>${text('warning')}${text('settingsScope')}${d.currency!==s.currentCurrency?text('currencyMismatch',{currency:d.currency,current:s.currentCurrency}):''}${form}`
}
function placementsMarkup(s){
 const c=s.profile.config,screen=c.kind==='screenprint',group=c.kind==='dtf'&&c.grouping==='same_plane'
 return s.placements.map((r,i)=>{
  const p='placements.'+i+'.',effects=c.effects.map(e=>`<label class="pr-check"><input type="checkbox" data-pr-effect="${esc(e.id)}" data-index="${i}" ${r.effects.includes(e.id)?'checked':''}><span>${esc(e.name)}</span></label>`).join('')
  return `<div class="pr-placement"><div class="pr-top"><h3>${H('placement',{n:i+1})}</h3>${button('remove','remove-placement','data-index="'+i+'" '+(s.placements.length<=1?'disabled':''))}</div>${grid(input(p+'width_mm','width',r.width_mm,num)+input(p+'height_mm','height',r.height_mm,num)+(screen?input(p+'colors','colors',r.colors,num)+select(p+'underbase','underbase',r.underbase,[['',T('undecided')],['true',T('yes')],['false',T('no')]]):''))}
  ${effects?`<fieldset class="pr-effects-select"><legend>${H('effectChoose')}</legend><div class="pr-check-grid">${effects}</div></fieldset>`:''}
  ${group?`<details ${r.plane_id||r.x_mm||r.y_mm?'open':''}><summary>${H('plane')}</summary>${text('planeHelp')}${grid(input(p+'plane_id','plane',r.plane_id,'maxlength="120" list="pr-plane-options"')+input(p+'x_mm','positionX',r.x_mm,num)+input(p+'y_mm','positionY',r.y_mm,num))}</details>`:''}</div>`
 }).join('')
}
function previewMarkup(s,embedded=false){
 const p=s.profile,planes=uniq(s.placements.map(r=>r.plane_id.trim()).filter(Boolean))
 return `<div class="pr-head"><div><h2>${esc(p.name)}</h2><p class="pr-muted">${esc(method(p.config.kind))} · ${esc(p.config.currency)} · ${H('versionUsed',{n:p.revision})}</p></div><div class="pr-actions">${embedded?'':button('back','back')+button('configure','edit','data-pr-target="'+esc(p.id)+'"')}</div></div>
 ${text('previewIntro')}${text('tariffOnly')}<${embedded?'div role="group"':'form novalidate'} id="pr-preview"><p class="pr-error" role="alert" hidden tabindex="-1"></p>
 ${section('previewParameters','',input('quantity','qty',s.quantity,num))}
 ${section('placements','',placementsMarkup(s)+`<datalist id="pr-plane-options">${planes.map(v=>'<option value="'+esc(v)+'"></option>').join('')}</datalist><div class="pr-actions">${button('addPlacement','add-placement',s.placements.length>=PROFILE_BOUNDS.placements?'disabled':'')}</div>`)}
 <div class="pr-actions"><button type="${embedded?'button':'submit'}" class="btn" id="pr-calculate">${H('calculate')}</button></div></${embedded?'div':'form'}>
 <div id="pr-preview-result" aria-live="polite">${s.result?renderPreviewResult(s.result,s.profile,s.placements):text(s.changed?'previewChanged':'previewWait')}</div>`
}
function renderPreviewResult(r,p,placements){
 const placementName=id=>{const i=placements.findIndex(x=>x.id===id);return i<0?'':T('placement',{n:i+1})}
 const names=ids=>Array.isArray(ids)?ids.map(placementName).filter(Boolean).join(' · '):''
 if(r.status!=='priced'||r.total_minor===null)return `<section class="card pr-section pr-result pr-unconfigured"><h2>${H('unconfigured')}</h2>${text('unconfiguredHelp')}${text('tariffOnly')}<ul>${(Array.isArray(r.issues)?r.issues:[]).map(i=>`<li>${H(fallback['issue_'+i.code]?'issue_'+i.code:'issueUnknown')}${names(i.placement_ids)?'<small>'+esc(names(i.placement_ids))+'</small>':''}</li>`).join('')}</ul><p class="pr-muted">${H('versionUsed',{n:r.revision})}</p></section>`
 const amount=n=>esc(displayAmount(n,r.currency,r.currency_digits)),m=(k,v)=>`<div><dt>${H(k)}</dt><dd>${v}</dd></div>`
 return `<section class="card pr-section pr-result"><div class="pr-total"><div><h2>${H('calculated')}</h2><span class="pr-muted">${H('versionUsed',{n:r.revision})}</span></div><div><span class="pr-muted">${H('total')}</span><strong>${amount(r.total_minor)}</strong></div></div>
 ${(r.lines||[]).map((line,i)=>`<article class="pr-result-line"><div class="pr-top"><h3>${H('line',{n:i+1})}</h3><strong>${amount(line.total_minor)}</strong></div>${names(line.placement_ids)?'<p class="pr-muted">'+esc(names(line.placement_ids))+'</p>':''}<dl>${m('format',esc(p.config.formats.find(f=>f.id===line.format_id)?.name||'—'))}${Number.isSafeInteger(line.width_mm)&&Number.isSafeInteger(line.height_mm)?m('dimensions',esc(line.width_mm+' × '+line.height_mm+' '+T('millimetres'))):''}${m('qty',esc(line.quantity))}${Number.isSafeInteger(line.tariff_qty_min)?m('tariffQuantity',esc(line.tariff_qty_max===null?line.tariff_qty_min+'+':line.tariff_qty_min===line.tariff_qty_max?line.tariff_qty_min:line.tariff_qty_min+'–'+line.tariff_qty_max)):''}${line.forms===null||line.forms===undefined?'':m('physical',esc(line.forms))}${line.tariff_forms===null||line.tariff_forms===undefined?'':m('chargeable',esc(line.tariff_forms))}${line.base_unit_minor!==undefined&&line.base_unit_minor!==line.unit_minor?m('baseUnit',amount(line.base_unit_minor)):''}${m('perPiece',amount(line.unit_minor))}${m('run',amount(line.run_minor))}${line.setup_rate_minor!==undefined&&line.setup_rate_minor!==line.setup_minor?m('setupRate',amount(line.setup_rate_minor)):''}${m('setupShort',amount(line.setup_minor))}${line.material_run_adjustment_minor>0?m('materialRunAdjustment',amount(line.material_run_adjustment_minor)):''}${line.material_setup_adjustment_minor>0?m('materialSetupAdjustment',amount(line.material_setup_adjustment_minor)):''}${line.minimum_floor_minor>0?m('minimumFloor',amount(line.minimum_floor_minor)):''}${line.minimum_adjustment_minor>0?m('applicationMinimum',amount(line.minimum_adjustment_minor)):''}</dl></article>`).join('')}
 ${r.material_adjustment_total_minor>0?`<p>${H('materialAppliedTotal')}: <strong>${amount(r.material_adjustment_total_minor)}</strong></p>`:''}${r.application_minimum_total_minor>0?`<p>${H('minimumAppliedTotal')}: <strong>${amount(r.application_minimum_total_minor)}</strong></p>`:''}${r.minimum_adjustment_minor>0?`<p>${H('minimumAdjustment')}: <strong>${amount(r.minimum_adjustment_minor)}</strong></p>`:''}${text('tariffOnly')}${r.grouping?.mode==='same_plane'?text('groupingEvidence')+(r.grouping.unpositioned_ids?.length?text('unpositioned',{count:r.grouping.unpositioned_ids.length}):''):''}</section>`
}

function validPreviewResult(r,p){
 if(!r||!['priced','unconfigured'].includes(r.status)||r.profile_id!==p.id||r.revision!==p.revision||r.config_sha256!==p.config_sha256||!Array.isArray(r.lines)||!Array.isArray(r.issues))return false
 if(r.status==='unconfigured')return r.total_minor===null
 return r.currency===p.config.currency&&Number.isSafeInteger(r.total_minor)&&r.total_minor>=0&&Number.isInteger(r.currency_digits)&&r.currency_digits>=0&&r.currency_digits<=3&&r.lines.length>0&&r.snapshot?.profile_id===p.id&&r.snapshot?.revision===p.revision&&r.snapshot?.config_sha256===p.config_sha256&&typeof r.snapshot?.input_sha256==='string'
}
function bindPreview(container,s,{current,onResult,embedded=false}){
 let generation=0,busy=false
 const live=()=>container.isConnected&&current()
 const resultRoot=()=>container.querySelector('#pr-preview-result')
 const setBusy=()=>{const f=container.querySelector('#pr-preview');if(f){f.setAttribute('aria-busy',String(busy));const b=f.querySelector('#pr-calculate');b.disabled=busy;b.textContent=T(busy?'calculating':'calculate')}}
 const render=(focus='')=>{
  if(!live())return
  container.innerHTML=previewMarkup(s,embedded);setBusy()
  if(focus){const el=fieldPath(container,focus);el?.focus()}
 }
 function invalidate(){
  generation++;s.result=null;s.changed=true;onResult?.(null)
  if(resultRoot())resultRoot().innerHTML=text('previewChanged')
 }
 container.addEventListener('input',e=>{
  const el=e.target,path=el.dataset.prPath,effect=el.dataset.prEffect
  if(!el.closest('#pr-preview'))return
  if(path){set(s,path,el.value);invalidate();el.removeAttribute('aria-invalid')}
  else if(effect!==undefined){const p=s.placements[Number(el.dataset.index)];if(p){p.effects=el.checked?uniq([...p.effects,effect]):p.effects.filter(x=>x!==effect);invalidate()}}
 })
 // Native select/input changes are also fired by assistive technology or keyboard actions.
 container.addEventListener('change',e=>{
  const el=e.target,path=el.dataset.prPath
  if(path&&el.closest('#pr-preview')&&getPath(s,path)!==el.value){set(s,path,el.value);invalidate()}
 })
 container.addEventListener('click',e=>{
  const b=e.target.closest('[data-pr-action]');if(!b||!live())return
  if(b.dataset.prAction==='add-placement'&&s.placements.length<PROFILE_BOUNDS.placements){
   s.placements.push(newPlacement(makeProfileId()));invalidate();render('placements.'+(s.placements.length-1)+'.width_mm')
  }else if(b.dataset.prAction==='remove-placement'&&s.placements.length>1){
   const i=Number(b.dataset.index);if(!Number.isInteger(i)||i<0||i>=s.placements.length)return
   s.placements.splice(i,1);invalidate();render('placements.'+Math.min(i,s.placements.length-1)+'.width_mm')
  }
 })
 async function calculate(){
  if(busy||!live())return
  clearError(container);let payload
  try{payload=serializePreview(s.profile,s.quantity,s.placements)}catch(err){showError(container,localError(err),err.path);onResult?.(null);return}
  const ticket=++generation;s.result=null;s.changed=false;onResult?.(null);resultRoot().innerHTML=text('calculating');busy=true;setBusy()
  try{
   const r=await api.post(P+'/'+encodeURIComponent(s.profile.id)+'/quote',payload)
   if(!live()||ticket!==generation)return
   if(!validPreviewResult(r,s.profile))throw Error('preview response mismatch')
   s.result=r;resultRoot().innerHTML=renderPreviewResult(r,s.profile,s.placements)
   if(r.status==='priced')onResult?.({result:r,profile:s.profile});else onResult?.(null)
  }catch(err){
   if(live()&&ticket===generation){showError(container,stateError(err,'preview'));resultRoot().innerHTML=text('noResult');onResult?.(null)}
  }finally{busy=false;if(live())setBusy()}
 }
 container.addEventListener('submit',e=>{if(e.target.id==='pr-preview'){e.preventDefault();e.stopPropagation();calculate()}})
 if(embedded){
  container.addEventListener('click',e=>{if(e.target.closest('#pr-calculate')){e.preventDefault();calculate()}})
  container.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('#pr-preview input[type=text]')){e.preventDefault();e.stopPropagation();calculate()}},true)
 }
 render()
 return ()=>{generation++;onResult?.(null)}
}
const makePreview=(profile,initialQuantity='')=>({profile,quantity:initialQuantity===null||initialQuantity===undefined?'':String(initialQuantity),placements:[newPlacement(makeProfileId())],result:null,changed:false})

/** Read-only server preview, reusable inside a document editor; does not write prices/documents. */
export async function mountPricingCalculator(root,{current=()=>root.isConnected,onResult,initialQuantity='',readOnly=false}={}){
 const live=()=>root.isConnected&&current(),emit=value=>onResult?.(readOnly?null:value)
 const clear=()=>emit(null)
 root.classList.add('pricing-profiles','pr-embedded');styles();clear()
 if(window.__me?.can_manage!==true){root.innerHTML=text('noAccess');return}
 let active=[],cleanup,previewState=null,selected='',busy=false,disposed=false
 const available=()=>live()&&!disposed
 const unmount=()=>{cleanup?.();cleanup=null;clear()}
 const renderLoading=()=>{root.innerHTML=`<p role="status">${H('loading')}</p>`}
 function render(note=''){
  if(!available())return
  root.innerHTML=`<div class="pr-embedded-toolbar"><div class="pr-field"><label for="pr-embedded-profile">${H('name')}</label><select class="input" id="pr-embedded-profile" ${!active.length?'disabled':''}>${opt('',T('undecided'),selected)}${active.map(p=>opt(p.id,p.name+' · '+method(p.config.kind)+' · '+p.config.currency+' · '+T('savedVersion',{n:p.revision}),selected)).join('')}</select></div><button type="button" class="btn ghost" data-pr-refresh>${H('refreshProfiles')}</button></div><p class="pr-refresh-message pr-muted" role="status" ${note?'':'hidden'}>${esc(note)}</p>${!active.length&&!note?text('empty')+text('emptyHelp'):''}<div class="pr-embedded-body"></div>`
  const selector=$('#pr-embedded-profile',root),body=root.querySelector('.pr-embedded-body')
  const mount=()=>{body.replaceChildren();if(!previewState)return
   const host=document.createElement('div');body.append(host);cleanup=bindPreview(host,previewState,{current:available,onResult:emit,embedded:true})
  }
  selector.onchange=()=>{
   unmount();selected=selector.value
   const profile=active.find(p=>p.id===selected);previewState=profile?makePreview(profile,initialQuantity):null
   const message=root.querySelector('.pr-refresh-message');if(message){message.hidden=true;message.textContent=''}
   mount()
  }
  root.querySelector('[data-pr-refresh]').onclick=()=>load(true)
  mount()
 }
 async function load(refresh=false){
  if(busy||!available())return
  busy=true
  // Before any asynchronous fetch, revoke the previously verified result. An
  // in-flight append or calculation will detect the changed/null choice.
  unmount();if(previewState){previewState.result=null;previewState.changed=true}
  renderLoading()
  try{
   const data=await api.get(P);if(!available())return
   if(!Array.isArray(data?.profiles))throw Error('Missing profile list')
   active=data.profiles.filter(p=>!p.archived)
   let note=refresh?T(active.length?'refreshedProfiles':'refreshedEmpty'):''
   if(selected){
    const profile=active.find(p=>p.id===selected)
    if(!profile){selected='';previewState=null;note=T('refreshedUnavailable')}
    else if(previewState?.profile.config.kind!==profile.config.kind){previewState=makePreview(profile,initialQuantity);note=T('refreshedKind')}
    else if(previewState){
     // Preserve measured dimensions and quantity. Removed effects cannot be
     // reused on the new revision; disclose their removal, then require a fresh
     // explicit calculation. Neither document rows nor tax fields are touched.
     const allowed=new Set(profile.config.effects.map(e=>e.id));let removed=false
     const placements=previewState.placements.map(r=>{const effects=r.effects.filter(id=>allowed.has(id));if(effects.length!==r.effects.length)removed=true;return {...r,effects}})
     previewState={...previewState,profile,placements,result:null,changed:true}
     if(removed)note=T('refreshedEffects')
    }else previewState=makePreview(profile,initialQuantity)
   }
   render(note)
  }catch(e){
   if(available()){
    // The failed fetch is not evidence that the cached profile is current.
    // Keep inputs in memory for retry, but don't offer a stale calculation.
    active=[];const previous=previewState;previewState=null
    render(T(e.status===403?'noAccess':'refreshProfilesError'))
    previewState=previous
   }
  }finally{busy=false}
 }
 await load()
 return ()=>{disposed=true;unmount()}
}

export async function pricingProfilesView(){
 const token=routeToken(),current=()=>routeIsCurrent(token),view=$('#view')
 setPage(T('title'));styles()
 view.innerHTML=`<section class="pricing-profiles"><p role="status">${H('loading')}</p></section>`
 const root=view.querySelector('.pricing-profiles'),live=()=>current()&&root.isConnected
 if(window.__me?.can_manage!==true){root.innerHTML=tabnav()+`<p role="alert">${H('noAccess')}</p>`;return}
 let data,mode='list',editor=null,busy=false,previewCleanup=null
 const archiveAttempts=new Map()
 const profileById=id=>data.profiles.find(p=>p.id===id&&!p.archived)
 const prefix=()=>tabnav()+'<div class="pr-pane">'
 async function readList(){
  if(!live())return
  previewCleanup?.();previewCleanup=null;mode='list';editor=null
  root.innerHTML=prefix()+`<p role="status">${H('loading')}</p></div>`
  try{const response=await api.get(P);if(!live())return;data=response;renderList()}
  catch(e){if(live())root.innerHTML=prefix()+`<p role="alert" class="pr-error">${H(e.status===403?'noAccess':'loadError')}</p>${button('retry','retry')}</div>`}
 }
 function renderList(){if(!live())return;mode='list';editor=null;root.innerHTML=prefix()+listMarkup(data,new URLSearchParams(location.hash.split('?')[1]||'').get('method'))+'</div>'}
 function focus(path){const el=fieldPath(root,path);if(el){for(let p=el.parentElement;p&&p!==root;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;el.focus();el.scrollIntoView({block:'nearest'})}}
 function pendingControls(){
  if(!editor)return
  const form=$('#pr-editor',root);if(!form)return
  const locked=busy||!!editor.pending
  form.setAttribute('aria-busy',String(busy))
  if(locked){
   form.querySelectorAll('input,select,button').forEach(el=>{if(el.id!=='pr-save'&&el.dataset.prAction!=='back')el.disabled=true})
   $('#pr-save',form).disabled=busy;$('#pr-save',form).textContent=T(busy?'saving':'retry')
  }
  if(!locked)$('#pr-save',form).disabled=!editor.dirty
  if(busy)root.querySelectorAll('[data-pr-action=back]').forEach(el=>el.disabled=true)
 }
 function renderEditor(focusPath=''){
  if(!live()||!editor)return
  if(mode==='editor'){root.querySelectorAll('details[data-pr-details]').forEach(el=>{editor.expanded[el.dataset.prDetails]=el.open})}
  mode='editor';root.innerHTML=prefix()+editorMarkup(editor)+'</div>';pendingControls()
  if(editor.pending&&!busy)showError(root,T('uncertain'))
  if(focusPath)focus(focusPath)
 }
 function openEditor(draft,isNew=false){
  previewCleanup?.();previewCleanup=null;editor={draft,dirty:isNew,tariffFormat:draft.formats[0]?.id||'',tariffPage:1,currentCurrency:data.current_currency,message:'',pending:null,expanded:{},columnPage:1,matrixBands:new Map(),matrixForms:new Map()};renderEditor(isNew?'name':'')
 }
 function openPreview(profile){
  previewCleanup?.();editor=null;mode='preview'
  root.innerHTML=prefix()+'<div class="pr-preview-host"></div></div>'
  previewCleanup=bindPreview(root.querySelector('.pr-preview-host'),makePreview(profile),{current:live})
 }
 function clearDirty(){if(editor){editor.dirty=false;editor.pending=null}}
 const discard=(next)=>{
  if(busy)return
  if(!editor||!editor.dirty&&!editor.pending){next();return}
  confirmModal(T('discardTitle'),T(editor.pending?'discardUncertain':'discardText'),()=>{clearDirty();next()},T('discard'))
 }
 guardLeave(target=>{
  if(!live())return true
  if(busy)return false
  if(mode==='editor'&&editor&&(editor.dirty||editor.pending)){
   discard(()=>{if(target===location.hash||target===PAGE||target==='#'+PAGE)pricingProfilesView();else go(target)})
   return false
  }
  previewCleanup?.();return true
 })
 function markDirty(){if(!editor)return;editor.dirty=true;editor.message='';root.querySelectorAll('[data-pr-action=preview-saved]').forEach(b=>b.disabled=true);const m=$('#pr-save-status',root);if(m)m.textContent='';const save=$('#pr-save',root);if(save)save.disabled=false}
 function focusRate(r,error=''){
  if(editor.draft.kind==='screenprint')editor.tariffFormat=r.format_id
  const m=model(editor),key=bandKey(r,editor.draft.quantity_mode),row=m.bands.findIndex(b=>b.key===key),col=m.columns.findIndex(c=>c.key===(m.screen?String(Number(r.forms)):r.format_id))
  if(row>=0)editor.tariffPage=Math.floor(row/rowPageSize)+1
  if(col>=0)editor.columnPage=Math.floor(col/colPageSize)+1
  renderEditor()
  const b=normalizeBand(r,editor.draft.quantity_mode),cell=b&&[...root.querySelectorAll('[data-pr-matrix-cell]')].find(el=>el.dataset.prMatrixCell===cellToken(r.format_id,m.screen?String(Number(r.forms)):'',b))
  if(error)showError(root,error,'',cell)
  else cell?.focus()
 }
 function validateFocus(err){
  if(err.path?.startsWith('tariffs.')){
   const r=editor.draft.tariffs[Number(err.path.split('.')[1])]
   if(r)return focusRate(r,localError(err))
  }
  showError(root,localError(err),err.path)
 }
 async function save(){
  if(busy||!editor||!live())return
  clearError(root);let payload
  if(editor.pending)payload=editor.pending
  else{
   try{payload={...serializeProfile(editor.draft),request_id:makeProfileId()}}
   catch(e){validateFocus(e);return}
   editor.pending=payload
  }
  busy=true;pendingControls()
  try{
   const r=await api.post(P,payload)
   if(!live())return
   if(!r?.profile||r.profile.id!==payload.id||r.profile.revision!==payload.expected_revision+1||!r.profile.config)throw Error('save outcome unconfirmed')
   data.profiles=[...data.profiles.filter(p=>p.id!==r.profile.id),r.profile]
   const oldFormat=editor.tariffFormat,page=editor.tariffPage,expanded=editor.expanded,columnPage=editor.columnPage
   editor={draft:profileDraft(r.profile),dirty:false,pending:null,tariffFormat:oldFormat,tariffPage:page,currentCurrency:data.current_currency,message:T('saved',{n:r.profile.revision}),expanded,columnPage,matrixBands:new Map(),matrixForms:new Map()}
   busy=false;renderEditor()
   $('#pr-save-status',root)?.scrollIntoView({block:'nearest'})
  }catch(e){
   if(!live())return
   if(e.status>=400&&e.status<500)editor.pending=null
   busy=false;renderEditor();showError(root,stateError(e))
  }finally{busy=false;if(live())pendingControls()}
 }
 async function archive(profile){
  if(busy||!live())return
  const key=profile.id+':'+profile.revision,request_id=archiveAttempts.get(key)||makeProfileId();archiveAttempts.set(key,request_id)
  busy=true;root.querySelectorAll('button').forEach(b=>b.disabled=true)
  try{
   const r=await api.post(P+'/'+encodeURIComponent(profile.id)+'/archive',{expected_revision:profile.revision,request_id})
   if(!live())return
   if(!r?.profile||r.profile.id!==profile.id||r.profile.revision!==profile.revision+1||!r.profile.archived)throw Error('archive outcome unconfirmed')
   archiveAttempts.delete(key);data.profiles=[...data.profiles.filter(p=>p.id!==profile.id),r.profile];renderList()
  }catch(e){if(!live())return;if(e.status>=400&&e.status<500)archiveAttempts.delete(key);renderList();showError(root,stateError(e))}
  finally{busy=false}
 }
 // Keep keyboard and validation focus visible above the sticky save action.
 root.addEventListener('focusin',e=>{
  const el=e.target;if(!el.closest('#pr-editor')||el.closest('.pr-savebar'))return
  requestAnimationFrame(()=>{
   const bar=root.querySelector('.pr-savebar');if(!live()||!bar||document.activeElement!==el||getComputedStyle(bar).position!=='sticky')return
   const focused=el.getBoundingClientRect(),footer=bar.getBoundingClientRect()
   if(focused.bottom>footer.top-8&&focused.top<footer.bottom)el.scrollIntoView({block:'center',behavior:'instant'})
  })
 })
 root.addEventListener('input',e=>{
  if(mode!=='editor'||!editor||busy||editor.pending)return
  const el=e.target,path=el.dataset.prPath
  if(el.dataset.prMatrixCell&&el.closest('#pr-editor')){
   const [format,forms,qty_min,last]=JSON.parse(el.dataset.prMatrixCell),d=editor.draft,b=normalizeBand({qty_min,qty_max:last,open:last==='*'},d.quantity_mode)
   if(!b)return
   const extras=editor.matrixBands.get(scope(editor))||[],key=bandKey(b,d.quantity_mode)
   if(!extras.some(x=>bandKey(x,d.quantity_mode)===key))editor.matrixBands.set(scope(editor),[...extras,b])
   if(d.kind==='screenprint')editor.matrixForms.set(format,uniq([...(editor.matrixForms.get(format)||[]),forms]))
   if(!setMatrixRate(d,format,forms,b,el.value)){el.value='';el.setAttribute('aria-invalid','true');showError(root,T('rowLimit'),'',el);return}
   el.removeAttribute('aria-invalid');markDirty();return
  }
  if(!path||(path==='quantity_mode'||path==='minimum_scope')||!el.closest('#pr-editor'))return
  set(editor.draft,path,el.type==='checkbox'?el.checked:el.value);el.removeAttribute('aria-invalid');markDirty()
  if(path==='name'){const header=root.querySelector('.pr-head h2');if(header)header.textContent=el.value.trim()||T('newTitle')}
  if(/formats\.\d+\.name/.test(path)){
   const index=Number(path.split('.')[1]),id=editor.draft.formats[index]?.id,option=[...($('#pr-tariff-filter',root)?.options||[])].find(o=>o.value===id);if(option)option.textContent=el.value.trim()||T('notConfigured');const head=[...root.querySelectorAll('[data-pr-format-header]')].find(h=>h.dataset.prFormatHeader===id);if(head)head.textContent=el.value.trim()||T('notConfigured')
  }
  if(path==='minimum_all'){const field=fieldPath(root,'minimum_quantity_threshold');if(field)field.disabled=el.checked}
  if(path.endsWith('.open')){const field=fieldPath(root,path.slice(0,-5)+'.qty_max');if(field)field.disabled=el.checked}
 })
 root.addEventListener('change',e=>{
  if(mode!=='editor'||!editor||busy||editor.pending)return
  const el=e.target,path=el.dataset.prPath
  if(el.dataset.prMatrixCell)return
  if(el.id==='pr-tariff-filter'){editor.tariffFormat=el.value;editor.tariffPage=1;editor.columnPage=1;renderEditor();$('#pr-tariff-filter',root)?.focus();return}
  if(path==='quantity_mode'){
   const old=editor.draft.quantity_mode,value=el.value
   if(value===old)return
   el.value=old
   const change=()=>{
    const d=editor.draft,keys=new Set()
    if(value==='nearest'&&d.tariffs.some(r=>{const key=JSON.stringify([r.format_id,Number(r.forms),Number(r.qty_min)]);if(keys.has(key))return true;keys.add(key);return false})){showError(root,T('matrixModeConflict'),'quantity_mode');return}
    d.quantity_mode=value
    if(value==='bands')d.tariffs.forEach(r=>{r.qty_max=r.qty_min;r.open=false})
    editor.matrixBands.clear();editor.tariffPage=1;markDirty();renderEditor('quantity_mode')
   }
   if(editor.draft.tariffs.length)confirmModal(T('modeTitle'),T('modeText'),change,T('modeChange'));else change()
  }else if(path==='minimum_scope'){
   const d=editor.draft,old=d.minimum_scope,value=el.value
   if(value===old)return
   el.value=old
   const change=()=>{d.minimum_scope=value;if(value==='none'){d.minimum_total_minor='';d.minimum_quantity_threshold='';d.minimum_all=false;d.minimum_rate_multiplier_bps=''}else if(value==='quote')d.minimum_rate_multiplier_bps='';markDirty();renderEditor('minimum_scope')}
   const loses=value==='none'&&(d.minimum_total_minor||d.minimum_quantity_threshold||d.minimum_all||d.minimum_rate_multiplier_bps)||value==='quote'&&d.minimum_rate_multiplier_bps
   if(loses)confirmModal(T('minimumScopeTitle'),T('minimumScopeText'),change,T('modeChange'));else change()
  }else if(path&&getPath(editor.draft,path)!==(el.type==='checkbox'?el.checked:el.value)){set(editor.draft,path,el.type==='checkbox'?el.checked:el.value);markDirty()}
 })
 root.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.dataset.prMatrixCell){e.preventDefault();const inputs=[...root.querySelectorAll('[data-pr-matrix-cell]')];inputs[inputs.indexOf(e.target)+1]?.focus()}})
 root.addEventListener('submit',e=>{if(e.target.id==='pr-editor'){e.preventDefault();save()}})
 root.addEventListener('click',e=>{
  const b=e.target.closest('[data-pr-action]');if(!b||busy||!live())return
  const action=b.dataset.prAction,target=b.dataset.prTarget,index=Number(b.dataset.index)
  if(b.disabled)return
  if(action==='retry')return readList()
  if(action==='edit-choice'){const id=b.closest('.pr-method-card')?.querySelector('[data-pr-profile-choice]')?.value,p=profileById(id);if(p)openEditor(profileDraft(p));return}
  if(action==='new-technique'&&['dtf','screenprint','custom'].includes(target)&&validCurrency(data.current_currency))return openEditor(newProfileDraft({id:makeProfileId(),name:method(target),kind:target,currency:data.current_currency}),true)
  if(action==='back')return mode==='editor'?discard(readList):readList()
  if(action==='edit'){const p=profileById(target);if(p)openEditor(profileDraft(p));return}
  if(action==='preview'){const p=profileById(target);if(p)openPreview(p);return}
  if(action==='archive'){const p=profileById(target);if(p)confirmModal(T('archiveTitle'),T('archiveText'),()=>archive(p),T('archive'));return}
  if(action==='preview-saved'&&mode==='editor'&&editor&&!editor.dirty&&!editor.pending){const p=profileById(editor.draft.id);if(p)openPreview(p);return}
  if(mode!=='editor'||!editor||editor.pending)return
  const d=editor.draft
  if(action==='matrix-page'){const n=Math.max(1,Number(b.dataset.page)||1);if(b.dataset.axis==='rows')editor.tariffPage=n;else editor.columnPage=n;renderEditor();return}
  if(action==='matrix-forms'&&d.kind==='screenprint'&&d.formats.some(f=>f.id===editor.tariffFormat)){
   const raw=$('#pr-matrix-forms',root)?.value.trim(),n=Number(raw)
   if(!/^\d+$/.test(raw)||!Number.isSafeInteger(n)||n<1||n>PROFILE_BOUNDS.forms){showError(root,T('formsError'),'', $('#pr-matrix-forms',root));return}
   editor.matrixForms.set(editor.tariffFormat,uniq([...(editor.matrixForms.get(editor.tariffFormat)||[]),...Array.from({length:n},(_,i)=>String(i+1))]));editor.columnPage=1;renderEditor();return
  }
  if(action==='add-band'||action==='edit-band'){
   const current=action==='edit-band'?model(editor).bands.find(r=>r.key===target):null
   if(action==='edit-band'&&!current)return
   bandDialog(editor,current,(band,old)=>{
    if(!live()||mode!=='editor'||editor.pending)return
    const extras=editor.matrixBands.get(scope(editor))||[],key=bandKey(band,d.quantity_mode)
    editor.matrixBands.set(scope(editor),[...extras.filter(x=>bandKey(x,d.quantity_mode)!==old&&bandKey(x,d.quantity_mode)!==key),band])
    const row=model(editor).bands.findIndex(r=>r.key===key);editor.tariffPage=Math.floor(Math.max(0,row)/rowPageSize)+1
    if(old)markDirty()
    renderEditor()
   });return
  }
  if(action==='remove-band'){
   const same=r=>(d.kind!=='screenprint'||r.format_id===editor.tariffFormat)&&bandKey(r,d.quantity_mode)===target
   const remove=()=>{const extras=editor.matrixBands.get(scope(editor))||[];editor.matrixBands.set(scope(editor),extras.filter(x=>bandKey(x,d.quantity_mode)!==target));if(d.tariffs.some(same)){d.tariffs=d.tariffs.filter(r=>!same(r));markDirty()}renderEditor()}
   if(d.tariffs.some(same))confirmModal(T('matrixRemoveTitle'),T('matrixRemoveText'),remove,T('remove'));else remove()
   return
  }
  if(action==='bulk-tariff'){bulkDialog(editor,rows=>{if(!live()||mode!=='editor'||editor.pending)return;d.tariffs.push(...rows);markDirty();focusRate(rows.at(-1))});return}
  if(action==='add-format'&&d.formats.length<PROFILE_BOUNDS.formats){
   const id=makeProfileId();d.formats.push({id,name:'',width_mm:'',height_mm:'',setup_minor:''});editor.tariffFormat=id;editor.tariffPage=1;markDirty();renderEditor('formats.'+(d.formats.length-1)+'.name')
  }else if(action==='remove-format'&&Number.isInteger(index)&&d.formats[index]){
   const id=d.formats[index].id
   if(d.tariffs.some(r=>r.format_id===id)){showError(root,T('formatReferenced'),'formats.'+index+'.name');return}
   d.formats.splice(index,1);if(editor.tariffFormat===id){editor.tariffFormat=d.formats[0]?.id||'';editor.tariffPage=1}markDirty();renderEditor()
  }
  else if(action==='add-effect'&&d.effects.length<PROFILE_BOUNDS.effects){d.effects.push({id:makeProfileId(),name:'',unit_minor:'',percent_bps:'',extra_forms:'',tariff_forms:''});markDirty();renderEditor('effects.'+(d.effects.length-1)+'.name')}
  else if(action==='remove-effect'&&Number.isInteger(index)&&d.effects[index]){d.effects.splice(index,1);markDirty();renderEditor()}
 })
 await readList()
}
export {renderPreviewResult,displayAmount}
