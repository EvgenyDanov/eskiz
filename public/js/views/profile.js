import { t, th, getLanguage, fetchDictionary } from '../i18n.js'
import { teamH,roleSummary } from '../shared/team-access.js'
import { applyPersonalTheme } from '../shop-branding.js'
import { api, $, esc, setPage, toast, routeToken, routeIsCurrent, initials } from '../core.js'

const roles = { owner: ['shell.role.owner','Owner'], manager: ['shell.role.manager','Manager'], staff: ['shell.role.staff','Team member'] }
const roleText = role => t(...(roles[role] || ['profile.role_unknown','Employee']))
const messages = {
  profile_sign_in: ['profile.sign_in','Sign in to your account first.'],
  profile_forbidden: ['profile.forbidden','The profile is available only in your personal employee session.'],
  profile_cross_site: ['profile.refused','The request was refused. Open the app and try again.'],
  profile_invalid_fields: ['profile.invalid_fields','Check the contact details and try again.'],
  profile_invalid_avatar: ['profile.invalid_avatar','Select a valid image under 5 MB.'],
  profile_invalid_name: ['profile.invalid_name','Enter a name between 1 and 80 characters.'],
  profile_password_missing: ['profile.password_missing','Enter your current and new passwords.'],
  profile_password_wrong: ['profile.password_wrong','The current password is incorrect.'],
  profile_password_length: ['profile.password_length','Use {min} to 256 characters for the new password.'],
}
function errorText(error,min) {
  const known = messages[error?.data?.code]
  if (known) return t(known[0],known[1],{min})
  if (error?.status===429) return t('profile.rate_limit','Too many attempts. Try again later.')
  if (error?.status===401) return t('profile.sign_in','Sign in to your account first.')
  return t('profile.failed','Could not save your changes. Try again.')
}
export async function profileView() {
  setPage(t('profile.title','Personal profile'))
  const nav = routeToken()
  const memberEmail = window.__me?.member?.email
  const allowed = () => window.__me?.can_edit_profile === true && window.__me?.member?.email === memberEmail
  const denied = () => {
    $('#view').innerHTML = `<div class="card profile-denied"><h2>${th('profile.title','Personal profile')}</h2><p>${th('profile.forbidden','The profile is available only in your personal employee session.')}</p><a class="btn ghost" href="#/">${th('profile.back','Back to Home')}</a></div>`
  }
  if (!memberEmail || !allowed()) { denied(); return }
  let data
  try { data = await api.get('/api/auth/profile') }
  catch(e) { if(routeIsCurrent(nav)) denied(); return }
  if (!routeIsCurrent(nav) || !allowed()) return
  const profile=data.profile, minimum=Number(data.min_password)||8
  if (!profile || profile.email!==memberEmail) { denied(); return }
  let savingName=false, savingPassword=false
  $('#view').innerHTML = `<div class="profile-page">
    <nav class="profile-local-nav" aria-label="${th('profile.workflow.sections','Profile sections')}">
      ${[['profile-info-title','profile.details','Personal details'],['profile-assignment-title','profile.workflow.assignment','Work and access'],['profile-preferences-title','profile.preferences','Interface preferences'],['profile-password-title','profile.password_title','Change password']].map(([id,key,label])=>`<button type="button" class="btn ghost" data-profile-jump="${id}">${th(key,label)}</button>`).join('')}
    </nav>
    <section class="card profile-card" aria-labelledby="profile-info-title">
      <header class="profile-head"><div><h2 id="profile-info-title">${th('profile.details','Personal details')}</h2><p class="dim">${th('profile.intro','Manage your own account. Your role and organization are set by your administrator.')}</p></div></header>
      <div class="profile-photo"><div class="profile-avatar" id="profile-avatar" aria-hidden="true">${esc(initials(profile.name || profile.email))}</div><div><div class="profile-actions profile-avatar-actions"><label class="btn ghost" for="profile-avatar-file">${th('profile.avatar_upload','Choose photo')}</label><input id="profile-avatar-file" type="file" accept="image/png,image/jpeg,image/webp" class="profile-file"><button class="btn ghost" type="button" id="profile-avatar-remove" ${profile.has_avatar?'':'hidden'}>${th('profile.avatar_remove','Remove photo')}</button><span id="profile-avatar-status" role="status" aria-live="polite"></span></div>
      <p class="dim small">${th('profile.avatar_hint','PNG, JPEG or WebP, up to 5 MB. Only shown in your own account.')}</p></div></div>
      <form id="profile-info-form" novalidate>
        <label class="field" for="profile-name">${th('profile.name','Name')}<input class="input" id="profile-name" name="name" maxlength="80" autocomplete="name" required value="${esc(profile.name || '')}"></label>
        <div class="profile-readonly"><label class="field" for="profile-phone">${th('profile.phone','Work phone')}<input class="input" type="tel" id="profile-phone" maxlength="40" autocomplete="tel" value="${esc(profile.phone)}"></label><label class="field" for="profile-contact-email">${th('profile.contact_email','Contact email')}<input class="input" type="email" id="profile-contact-email" maxlength="254" value="${esc(profile.contact_email)}"></label></div>
        <label class="field" for="profile-about">${th('profile.about','About me')}<textarea class="input" rows="4" id="profile-about" maxlength="1000">${esc(profile.about)}</textarea></label>
        <div class="profile-actions"><button class="btn primary" id="profile-save-name" type="submit">${th('profile.save','Save changes')}</button><span id="profile-info-status" role="status" aria-live="polite"></span></div>
      </form>
    </section>
    <section class="card profile-card profile-assignment" aria-labelledby="profile-assignment-title">
      <h2 id="profile-assignment-title">${th('profile.workflow.assignment','Work and access')}</h2>
      <p class="dim">${th('profile.workflow.assignmentHelp','These details are assigned by an administrator. You can view and copy them here.')}</p>
        <div class="profile-readonly"><label class="field" for="profile-position">${th('profile.position','Job title')}<input class="input" id="profile-position" readonly placeholder="${th('profile.workflow.notAssigned','Not assigned')}" value="${esc(profile.position)}"></label><label class="field" for="profile-department">${th('profile.department','Department')}<input class="input" id="profile-department" readonly placeholder="${th('profile.workflow.notAssigned','Not assigned')}" value="${esc(profile.department)}"></label></div>
        <label class="field" for="profile-email">${th('profile.email','Sign-in email')}<input class="input" id="profile-email" type="email" readonly value="${esc(profile.email)}"><small class="dim">${th('profile.email_hint','Your email is also your sign-in. Contact your administrator if it needs to change.')}</small></label>
        <div class="profile-readonly"><label class="field" for="profile-role">${th('profile.role','Role')}<input class="input" id="profile-role" readonly value="${esc(roleText(profile.role))}"></label><label class="field" for="profile-organization">${th('profile.organization','Organization')}<input class="input" id="profile-organization" readonly value="${esc(profile.organization)}"></label></div>
        <p class="dim">${esc(roleSummary(profile.role))}</p><p class="dim">${teamH('ownIntro')}</p>${window.__me?.can_manage===true?`<p><a class="btn ghost" href="#/team">${teamH('manage')}</a></p>`:''}
    </section>
    <section class="card profile-card" aria-labelledby="profile-preferences-title">
      <h2 id="profile-preferences-title">${th('profile.preferences','Interface preferences')}</h2>
      <p class="dim">${th('profile.preferences_hint','Your choices apply to your account, not to the organization.')}</p>
      <form id="profile-preferences-form">
        <div class="profile-readonly"><label class="field" for="profile-language">${th('profile.language','Language')}<select id="profile-language" class="input"><option value="ru">Русский</option><option value="en">English</option></select></label><label class="field" for="profile-theme">${th('profile.theme','Theme')}<select id="profile-theme" class="input"><option value="light">${th('profile.light','Light')}</option><option value="dark">${th('profile.dark','Dark')}</option><option value="system">${th('profile.system','Follow device')}</option></select></label></div>
        <div class="profile-actions"><button class="btn primary" id="profile-save-preferences" type="submit">${th('profile.save','Save changes')}</button><span id="profile-preferences-status" role="status" aria-live="polite"></span></div>
      </form>
    </section>
    <section class="card profile-card" aria-labelledby="profile-password-title">
      <h2 id="profile-password-title">${th('profile.password_title','Change password')}</h2>
      <p class="dim">${th('profile.password_intro','Confirm your current password. Other signed-in devices will be signed out; this one stays signed in.')}</p>
      <form id="profile-password-form" novalidate>
        <label class="field" for="profile-current-password">${th('profile.current_password','Current password')}<input class="input" type="password" id="profile-current-password" autocomplete="current-password" required></label>
        <label class="field" for="profile-new-password">${th('profile.new_password','New password')}<input class="input" type="password" id="profile-new-password" autocomplete="new-password" minlength="${minimum}" maxlength="256" required><small class="dim">${th('profile.password_length','Use {min} to 256 characters for the new password.',{min:minimum})}</small></label>
        <label class="field" for="profile-confirm-password">${th('profile.confirm_password','Repeat new password')}<input class="input" type="password" id="profile-confirm-password" autocomplete="new-password" minlength="${minimum}" maxlength="256" required></label>
        <div class="profile-actions"><button class="btn" type="submit" id="profile-save-password">${th('profile.password_title','Change password')}</button><span id="profile-password-status" role="status" aria-live="polite"></span></div>
      </form>
    </section>
  </div>`
  const current07=()=>routeIsCurrent(nav)&&allowed()
  document.querySelectorAll('[data-profile-jump]').forEach(button=>button.onclick=()=>{
    if(!current07())return
    const heading=document.getElementById(button.dataset.profileJump);if(!heading)return
    heading.setAttribute('tabindex','-1');heading.focus({preventScroll:true});heading.scrollIntoView({block:'start'})
  })
  const show=(el,text,failed=false)=>{el.textContent=text;el.classList.toggle('profile-error',failed)}
  const form=$('#profile-info-form'), name=$('#profile-name'), nameBtn=$('#profile-save-name'), info=$('#profile-info-status')
  form.onsubmit=async e=>{
    e.preventDefault(); if(savingName || !current07())return
    const next=name.value.trim()
    if(!next || next.length>80 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(next)){show(info,t('profile.invalid_name','Enter a name between 1 and 80 characters.'),true);name.focus();return}
    const contactEmail=$('#profile-contact-email');if(!contactEmail.checkValidity()){show(info,t('profile.workflow.invalidEmail','Check the contact email address.'),true);contactEmail.focus();return}
    savingName=true;nameBtn.disabled=true;show(info,t('profile.saving','Saving…'))
    try{
      const changed=await api.patch('/api/auth/profile',{name:next,phone:$('#profile-phone').value,contact_email:$('#profile-contact-email').value,about:$('#profile-about').value})
      if(!current07() || changed.profile?.email!==memberEmail)return
      name.value=changed.profile.name
      window.__me.member.name=changed.profile.name
      updateAvatar()
      window.dispatchEvent(new Event('psc:profile'))
      show(info,t('profile.saved','Profile saved.'));toast(t('profile.saved','Profile saved.'))
    }catch(error){if(current07())show(info,errorText(error,minimum),true)}
    finally{savingName=false;if(current07())nameBtn.disabled=false}
  }
  const updateAvatar=()=>{
    const el=$('#profile-avatar');el.textContent=initials(window.__me.member.name||memberEmail)
    if(window.__me.profile_preferences?.has_avatar){
      const img=document.createElement('img');img.alt='';img.src='/api/auth/profile/avatar?v='+(window.__me.profile_avatar_version||0)
      img.onerror=()=>img.remove();el.append(img)
    }
    $('#profile-avatar-remove').hidden=!window.__me.profile_preferences?.has_avatar
    window.dispatchEvent(new Event('psc:profile'))
  }
  updateAvatar()
  const file=$('#profile-avatar-file'), remove=$('#profile-avatar-remove'), avatarStatus=$('#profile-avatar-status')
  let avatarBusy=false
  const avatarSave=async data=>{
    if(avatarBusy||!current07())return
    avatarBusy=true;file.disabled=true;remove.disabled=true
    show(avatarStatus,t('profile.saving','Saving:'))
    try{
      const changed=await api.put('/api/auth/profile/avatar',data)
      if(!current07())return
      window.__me.profile_preferences={...window.__me.profile_preferences,has_avatar:changed.profile.has_avatar}
      window.__me.profile_avatar_version=Date.now();updateAvatar();show(avatarStatus,t('profile.saved','Profile saved.'))
    }catch(error){if(current07())show(avatarStatus,errorText(error,minimum),true)}
    finally{avatarBusy=false;if(current07()){file.disabled=false;remove.disabled=false;file.value=''}}
  }
  file.onchange=async()=>{
    const selected=file.files[0];if(!selected||avatarBusy)return
    try{
      if(!['image/png','image/jpeg','image/webp'].includes(selected.type)||selected.size>5*1024*1024)throw Error('invalid')
      const bitmap=await createImageBitmap(selected)
      try{
        if(bitmap.width*bitmap.height>16000000)throw Error('invalid')
        const canvas=document.createElement('canvas');canvas.width=canvas.height=256
        const ctx=canvas.getContext('2d'),side=Math.min(bitmap.width,bitmap.height)
        ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,256,256)
        if(current07())await avatarSave({png:canvas.toDataURL('image/png').split(',')[1]})
      }finally{bitmap.close()}
    }catch{if(current07()){show(avatarStatus,t('profile.invalid_avatar','Select a valid image under 5 MB.'),true);file.value=''}}
  }
  remove.onclick=()=>avatarSave({remove:true})
  const lang=$('#profile-language'),theme=$('#profile-theme'),prefsForm=$('#profile-preferences-form'),prefBtn=$('#profile-save-preferences'),prefStatus=$('#profile-preferences-status')
  lang.value=profile.language||getLanguage()
  theme.value=profile.theme||document.documentElement.dataset.theme||'light'
  const refreshTheme=()=>{if(current07())theme.value=window.__me.profile_preferences?.theme||document.documentElement.dataset.theme||'light'}
  window.addEventListener('psc:preferences',refreshTheme,{once:true})
  prefsForm.onsubmit=async e=>{
    e.preventDefault();if(!current07()||prefBtn.disabled)return
    prefBtn.disabled=true;show(prefStatus,t('profile.saving','Saving:'))
    const language=lang.value
    try{
      if(language!==getLanguage())await fetchDictionary(language)
      const changed=await api.patch('/api/auth/profile',{language,theme:theme.value})
      if(!current07())return
      window.__me.profile_preferences={...window.__me.profile_preferences,language:changed.profile.language,theme:changed.profile.theme}
      applyPersonalTheme(changed.profile.theme)
      if(language!==getLanguage()){location.reload();return}
      show(prefStatus,t('profile.saved','Profile saved.'));toast(t('profile.saved','Profile saved.'))
    }catch(error){if(current07())show(prefStatus,errorText(error,minimum),true)}
    finally{if(current07())prefBtn.disabled=false}
  }
  const passForm=$('#profile-password-form'), current=$('#profile-current-password'), next=$('#profile-new-password'), repeat=$('#profile-confirm-password'), passBtn=$('#profile-save-password'), passStatus=$('#profile-password-status')
  passForm.onsubmit=async e=>{
    e.preventDefault();if(savingPassword || !current07())return
    if(!current.value || !next.value){show(passStatus,t('profile.password_missing','Enter your current and new passwords.'),true);return}
    if(next.value.length<minimum || next.value.length>256){show(passStatus,t('profile.password_length','Use {min} to 256 characters for the new password.',{min:minimum}),true);next.focus();return}
    if(next.value!==repeat.value){show(passStatus,t('profile.password_mismatch','The new passwords do not match.'),true);repeat.focus();return}
    savingPassword=true;passBtn.disabled=true;show(passStatus,t('profile.saving','Saving…'))
    try{
      await api.post('/api/auth/password',{current_password:current.value,new_password:next.value})
      if(!current07())return
      passForm.reset();show(passStatus,t('profile.password_saved','Password changed. Other devices are signed out.'));toast(t('profile.password_saved','Password changed. Other devices are signed out.'))
    }catch(error){if(current07()){show(passStatus,errorText(error,minimum),true);if(error?.data?.code==='profile_password_wrong')current.focus()}}
    finally{savingPassword=false;if(current07())passBtn.disabled=false}
  }
}
