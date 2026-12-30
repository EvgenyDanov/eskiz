import { t, th } from '../i18n.js'
import { api, $, esc, setPage, toast, routeToken, routeIsCurrent, initials } from '../core.js'

const roles = { owner: ['shell.role.owner','Owner'], manager: ['shell.role.manager','Manager'], staff: ['shell.role.staff','Team member'] }
const roleText = role => t(...(roles[role] || ['profile.role_unknown','Employee']))
const messages = {
  profile_sign_in: ['profile.sign_in','Sign in to your account first.'],
  profile_forbidden: ['profile.forbidden','The profile is available only in your personal employee session.'],
  profile_cross_site: ['profile.refused','The request was refused. Open the app and try again.'],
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
    <section class="card profile-card" aria-labelledby="profile-info-title">
      <header class="profile-head"><div class="profile-avatar" id="profile-avatar" aria-hidden="true">${esc(initials(profile.name || profile.email))}</div><div><h2 id="profile-info-title">${th('profile.details','Personal details')}</h2><p class="dim">${th('profile.intro','Manage your own account. Your role and organization are set by your administrator.')}</p></div></header>
      <form id="profile-info-form" novalidate>
        <label class="field" for="profile-name">${th('profile.name','Name')}<input class="input" id="profile-name" name="name" maxlength="80" autocomplete="name" required value="${esc(profile.name || '')}"></label>
        <label class="field" for="profile-email">${th('profile.email','Sign-in email')}<input class="input" id="profile-email" type="email" readonly value="${esc(profile.email)}"><small class="dim">${th('profile.email_hint','Your email is also your sign-in. Contact your administrator if it needs to change.')}</small></label>
        <div class="profile-readonly"><label class="field" for="profile-role">${th('profile.role','Role')}<input class="input" id="profile-role" readonly value="${esc(roleText(profile.role))}"></label><label class="field" for="profile-organization">${th('profile.organization','Organization')}<input class="input" id="profile-organization" readonly value="${esc(profile.organization)}"></label></div>
        <div class="profile-actions"><button class="btn primary" id="profile-save-name" type="submit">${th('profile.save','Save changes')}</button><span id="profile-info-status" role="status" aria-live="polite"></span></div>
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
  const show=(el,text,failed=false)=>{el.textContent=text;el.classList.toggle('profile-error',failed)}
  const form=$('#profile-info-form'), name=$('#profile-name'), nameBtn=$('#profile-save-name'), info=$('#profile-info-status')
  form.onsubmit=async e=>{
    e.preventDefault(); if(savingName || !current07())return
    const next=name.value.trim()
    if(!next || next.length>80 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(next)){show(info,t('profile.invalid_name','Enter a name between 1 and 80 characters.'),true);name.focus();return}
    savingName=true;nameBtn.disabled=true;show(info,t('profile.saving','Saving…'))
    try{
      const changed=await api.patch('/api/auth/profile',{name:next})
      if(!current07() || changed.profile?.email!==memberEmail)return
      name.value=changed.profile.name
      window.__me.member.name=changed.profile.name
      $('#profile-avatar').textContent=initials(changed.profile.name || memberEmail)
      window.dispatchEvent(new Event('psc:profile'))
      show(info,t('profile.saved','Profile saved.'));toast(t('profile.saved','Profile saved.'))
    }catch(error){if(current07())show(info,errorText(error,minimum),true)}
    finally{savingName=false;if(current07())nameBtn.disabled=false}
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
