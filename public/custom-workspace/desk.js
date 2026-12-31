/** Restricted desk. This module deliberately has no imports from the main SPA.
 * The server capability projection is the only source of displayed work areas. */
const CATALOG=Object.freeze([
 {id:'warehouse.cells.read',key:'cells',scopes:['all'],ru:'Ячейки склада',en:'Storage bins'},
 {id:'production.tasks.read',key:'tasks',scopes:['department','all'],ru:'Задания производства',en:'Production tasks'}
])
export function deskSections(grants){
 if(!Array.isArray(grants))return []
 return CATALOG.flatMap(c=>{const grant=grants.find(g=>g?.id===c.id&&c.scopes.includes(g.scope));return grant?[{...c,scope:grant.scope}]:[]})
}
export const scopeLabel=(scope,lang='ru')=>scope==='department'?(lang==='ru'?'Назначенные отделы':'Assigned departments'):scope==='all'?(lang==='ru'?'Все доступные записи':'All permitted records'):(lang==='ru'?'Нет доступа':'No access')
const words={
 ru:{brand:'ЭСКИЗ',desk:'Рабочее место',profile:'Мой профиль',logout:'Выйти',readonly:'Только просмотр',role:'Роль',empty:'Нет доступных записей.',noAreas:'Ваша роль пока не даёт доступа к рабочим разделам. Обратитесь к администратору.',loading:'Загружаем…',failed:'Не удалось загрузить данные. Попробуйте ещё раз.',changed:'Доступ изменился. Войдите заново или обратитесь к администратору.',retry:'Обновить',back:'К списку',next:'Далее',previous:'Назад',page:'Страница',total:'Записей',warehouse:'Склад',bin:'Ячейка',name:'Название',address:'Адрес',open:'Открыть',stock:'Содержимое ячейки',item:'Номенклатура',sku:'Артикул',qty:'Количество',reserved:'В резерве',available:'Доступно',task:'Задание',department:'Отдел',order:'Заказ',required:'Нужно выполнить',done:'Выполнено',cells:'Ячейки склада',tasks:'Задания производства',unit:'Ед.',phone:'Рабочий телефон',contactEmail:'Контактная почта',about:'О себе',email:'Логин',save:'Сохранить',saved:'Сохранено',password:'Сменить пароль',currentPassword:'Текущий пароль',newPassword:'Новый пароль',repeat:'Повторите пароль',passwordHint:'Пароль должен содержать не менее 8 символов. Другие сеансы будут завершены.',passwordError:'Проверьте текущий и новый пароли.',match:'Пароли не совпадают.',language:'Язык',theme:'Тема',system:'Как на устройстве',light:'Светлая',dark:'Тёмная',signIn:'Войти',profileIntro:'Здесь можно изменить только свои личные данные и пароль. Роль и права назначает владелец.',preferences:'Внешний вид',noAccess:'Доступ к этой записи не предоставлен.'},
 en:{brand:'ESKIZ',desk:'Workspace',profile:'My profile',logout:'Sign out',readonly:'Read only',role:'Role',empty:'No accessible records.',noAreas:'Your role does not currently grant access to work areas. Contact your administrator.',loading:'Loading…',failed:'Could not load data. Try again.',changed:'Your access changed. Sign in again or contact your administrator.',retry:'Refresh',back:'Back to list',next:'Next',previous:'Previous',page:'Page',total:'Records',warehouse:'Warehouse',bin:'Bin',name:'Name',address:'Address',open:'Open',stock:'Bin contents',item:'Item',sku:'SKU',qty:'Quantity',reserved:'Reserved',available:'Available',task:'Task',department:'Department',order:'Order',required:'Required',done:'Completed',cells:'Storage bins',tasks:'Production tasks',unit:'Unit',phone:'Work phone',contactEmail:'Contact email',about:'About me',email:'Sign-in email',save:'Save',saved:'Saved',password:'Change password',currentPassword:'Current password',newPassword:'New password',repeat:'Repeat password',passwordHint:'Use at least 8 characters. Other sessions will be signed out.',passwordError:'Check your current and new passwords.',match:'Passwords do not match.',language:'Language',theme:'Theme',system:'Follow device',light:'Light',dark:'Dark',signIn:'Sign in',profileIntro:'Change only your own personal information and password. Your owner sets roles and access.',preferences:'Appearance',noAccess:'You do not have access to this record.'}
}
const unitNames={ru:{piece:'шт.',kg:'кг',g:'г',m:'м',cm:'см',mm:'мм',l:'л',ml:'мл',m2:'м²',cm2:'см²',pack:'уп.',roll:'рул.',set:'компл.'},en:{piece:'pcs',kg:'kg',g:'g',m:'m',cm:'cm',mm:'mm',l:'L',ml:'ml',m2:'m²',cm2:'cm²',pack:'pack',roll:'roll',set:'set'}}
const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const uid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)
const A=v=>Array.isArray(v)?v:[]
const allowedPage=n=>Number.isSafeInteger(n)&&n>=1?n:1
async function request(path,{method='GET',body}={}){
 const r=await fetch(path,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),credentials:'same-origin',cache:'no-store',redirect:'error'})
 let data;try{data=await r.json()}catch{data={}}
 if(!r.ok)throw Object.assign(Error('Request failed'),{status:r.status,code:data?.code})
 return data
}
export function mountDesk(root){
 let me=null,profile=null,lang='ru',theme='system',page=1,selected='profile',cell=null,seq=0,busy=false
 const T=k=>words[lang][k]||words.ru[k]||k,H=k=>E(T(k)),name=()=>E(profile?.name||me?.member?.name||'')
 const system=matchMedia('(prefers-color-scheme: dark)'),applyTheme=()=>{document.documentElement.dataset.theme=theme==='system'?(system.matches?'dark':'light'):theme;document.documentElement.lang=lang}
 system.addEventListener?.('change',()=>{if(theme==='system')applyTheme()})
 function quantity(n,p,u){if(!Number.isSafeInteger(n)||!Number.isInteger(p)||p<0||p>3)return '—';const value=new Intl.NumberFormat(lang==='ru'?'ru-RU':'en-GB',{maximumFractionDigits:p}).format(n/10**p);return E(value+' '+(unitNames[lang][u]||String(u||'')))}
 function unavailable(){seq++;me=null;root.innerHTML=`<section class="desk-signin"><h1>${H('changed')}</h1><a class="desk-primary" href="/login">${H('signIn')}</a></section>`}
 function sections(){return deskSections(me?.capabilities)}
 function header(){
  const tabs=sections()
  root.innerHTML=`<header class="desk-header"><div class="desk-brand"><span class="desk-dot" aria-hidden="true"></span><strong>${H('brand')}</strong><span>${H('desk')}</span></div><div class="desk-person"><div><strong>${name()}</strong><small>${E(me.role_name||'')}</small></div><button type="button" class="desk-button" data-logout>${H('logout')}</button></div></header>
   <nav class="desk-nav" aria-label="${H('desk')}">${tabs.map(s=>`<button type="button" data-tab="${s.key}" aria-pressed="${selected===s.key}">${E(s[lang])}</button>`).join('')}<button type="button" data-tab="profile" aria-pressed="${selected==='profile'}">${H('profile')}</button></nav><section id="desk-content" class="desk-content" aria-live="polite"></section>`
  root.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{if(!busy){selected=b.dataset.tab;page=1;cell=null;header();render()}})
  root.querySelector('[data-logout]').onclick=async e=>{if(busy)return;const b=e.currentTarget;b.disabled=true;busy=true;try{await request('/api/auth/logout',{method:'POST',body:{}});location.replace('/login')}catch{b.disabled=false;busy=false;root.querySelector('#desk-content').innerHTML=`<p role="alert">${H('failed')}</p>`}}
 }
 function loading(){const panel=root.querySelector('#desk-content');panel.innerHTML=`<p role="status">${H('loading')}</p>`;return panel}
 function failed(panel,e){if(e.status===401){unavailable();return}panel.innerHTML=`<section class="desk-card"><p role="alert">${H(e.status===403?'noAccess':'failed')}</p><button class="desk-button" data-retry>${H('retry')}</button></section>`;panel.querySelector('[data-retry]').onclick=()=>boot()}
 function pagination(data){const p=allowedPage(data.page),pages=allowedPage(data.pages),total=Number.isSafeInteger(data.total)?data.total:0;return `<div class="desk-pager"><button type="button" class="desk-button" data-page="${p-1}" ${p<=1?'disabled':''}>${H('previous')}</button><span>${H('page')} ${p} / ${pages} · ${H('total')}: ${total}</span><button type="button" class="desk-button" data-page="${p+1}" ${p>=pages?'disabled':''}>${H('next')}</button></div>`}
 function wirePages(panel){panel.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{page=allowedPage(Number(b.dataset.page));render()})}
 const intro=(key,scope)=>`<div class="desk-heading"><div><h1>${H(key)}</h1><p>${E(scopeLabel(scope,lang))}</p></div><span class="desk-readonly">${H('readonly')}</span></div>`
 async function render(){
  const n=++seq,panel=loading(),tab=selected,section=sections().find(s=>s.key===tab)
  const current=()=>n===seq&&panel.isConnected&&selected===tab
  if(tab==='profile'){return renderProfile(panel,n)}
  if(!section){unavailable();return}
  try{
   if(tab==='cells'&&cell){
    const data=await request('/api/custom-workspace/cells/'+encodeURIComponent(cell));if(!current())return
    const l=data.location;if(!l||l.uid!==cell||!Array.isArray(data.stock))throw Error('Invalid cell')
    panel.innerHTML=`<button class="desk-button" data-back>← ${H('back')}</button>${intro('stock',section.scope)}<section class="desk-card"><h2>${E(l.path)}</h2><p>${E(l.name)} · ${E(l.warehouse_name)}</p><div class="desk-list">${data.stock.length?data.stock.map(s=>`<article class="desk-row desk-stock"><div><b>${E(s.item_name)}</b><small>${E(s.sku)}</small></div><div><small>${H('qty')}</small><strong>${quantity(s.quantity_minor,s.precision,s.unit)}</strong></div><div><small>${H('reserved')}</small><strong>${quantity(s.reserved_minor,s.precision,s.unit)}</strong></div><div><small>${H('available')}</small><strong>${quantity(s.available_minor,s.precision,s.unit)}</strong></div></article>`).join(''):`<p>${H('empty')}</p>`}</div></section>`
    panel.querySelector('[data-back]').onclick=()=>{cell=null;render()};return
   }
   const data=await request('/api/custom-workspace/'+tab+'?page='+page);if(!current())return;if(!Array.isArray(data.rows))throw Error('Invalid rows')
   const rows=tab==='cells'?data.rows.map(r=>`<article class="desk-row"><div><b>${E(r.path)}</b><small>${E(r.warehouse_name)} · ${E(r.name)}</small></div>${uid(r.uid)?`<button class="desk-button" data-cell="${E(r.uid)}">${H('open')}</button>`:''}</article>`).join(''):data.rows.map(r=>`<article class="desk-row desk-task"><div><small>${E(r.department_name)} · ${H('order')} ${E(r.job_number)}</small><b>${E(r.title)}</b><small>${E(r.item_name)} · ${E(r.sku)}</small></div><div><small>${H('required')}</small><strong>${quantity(r.quantity_minor,r.precision,r.unit)}</strong></div><div><small>${H('done')}</small><strong>${quantity(r.completed_minor,r.precision,r.unit)}</strong></div></article>`).join('')
   panel.innerHTML=intro(tab,section.scope)+`<section class="desk-card"><div class="desk-list">${rows||`<p>${H('empty')}</p>`}</div>${pagination(data)}</section>`;wirePages(panel)
   panel.querySelectorAll('[data-cell]').forEach(b=>b.onclick=()=>{if(uid(b.dataset.cell)){cell=b.dataset.cell;render()}})
  }catch(e){if(current())failed(panel,e)}
 }
 function profileForm(panel,p,minimum){
  const hasAreas=sections().length>0
  panel.innerHTML=`<div class="desk-heading"><h1>${H('profile')}</h1></div>${!hasAreas?`<p class="desk-note">${H('noAreas')}</p>`:''}<div class="desk-profile-grid"><section class="desk-card"><h2>${H('profile')}</h2><p>${H('profileIntro')}</p><form data-personal class="desk-form"><label>${H('name')}<input name="name" maxlength="80" required value="${E(p.name)}"></label><label>${H('phone')}<input name="phone" type="tel" maxlength="40" value="${E(p.phone)}"></label><label>${H('contactEmail')}<input name="contact_email" type="email" maxlength="254" value="${E(p.contact_email)}"></label><label>${H('about')}<textarea name="about" maxlength="1000" rows="3">${E(p.about)}</textarea></label><label>${H('email')}<input readonly value="${E(p.email||me.member.email)}"></label><label>${H('role')}<input readonly value="${E(me.role_name||'')}"></label><div class="desk-form-actions"><button type="submit" class="desk-primary">${H('save')}</button><span role="status"></span></div></form></section>
   <section class="desk-card"><h2>${H('preferences')}</h2><form data-preferences class="desk-form"><label>${H('language')}<select name="language"><option value="ru"${lang==='ru'?' selected':''}>Русский</option><option value="en"${lang==='en'?' selected':''}>English</option></select></label><label>${H('theme')}<select name="theme">${['system','light','dark'].map(x=>`<option value="${x}"${x===theme?' selected':''}>${H(x)}</option>`).join('')}</select></label><div class="desk-form-actions"><button type="submit" class="desk-primary">${H('save')}</button><span role="status"></span></div></form>
   <hr><h2>${H('password')}</h2><p>${H('passwordHint')}</p><form data-password class="desk-form"><label>${H('currentPassword')}<input name="current_password" required type="password" autocomplete="current-password"></label><label>${H('newPassword')}<input name="new_password" required minlength="${minimum}" maxlength="256" type="password" autocomplete="new-password"></label><label>${H('repeat')}<input name="repeat" required minlength="${minimum}" maxlength="256" type="password" autocomplete="new-password"></label><div class="desk-form-actions"><button type="submit" class="desk-primary">${H('password')}</button><span role="status"></span></div></form></section></div>`
  const bind=(selector,fn)=>{const f=panel.querySelector(selector);f.onsubmit=async e=>{e.preventDefault();if(busy||!f.isConnected)return;const status=f.querySelector('[role=status]'),b=f.querySelector('button');busy=true;b.disabled=true;status.textContent=H('loading');try{await fn(f,Object.fromEntries(new FormData(f)),status)}catch(e){if(f.isConnected){status.textContent=e.code==='profile_password_wrong'?T('passwordError'):T('failed');status.classList.add('desk-error')}}finally{busy=false;if(f.isConnected)b.disabled=false}}}
  bind('[data-personal]',async(f,v,status)=>{const d=await request('/api/auth/profile',{method:'PATCH',body:{name:v.name.trim(),phone:v.phone,contact_email:v.contact_email,about:v.about}});if(d.profile?.email!==me.member.email)throw Error('Profile mismatch');profile=d.profile;root.querySelector('.desk-person strong').textContent=profile.name;status.textContent=T('saved');status.classList.remove('desk-error')})
  bind('[data-preferences]',async(f,v,status)=>{const d=await request('/api/auth/profile',{method:'PATCH',body:v});if(d.profile?.email!==me.member.email)throw Error('Profile mismatch');profile=d.profile;const previous=lang;theme=['light','dark','system'].includes(v.theme)?v.theme:'system';lang=v.language==='en'?'en':'ru';applyTheme();status.textContent=T('saved');if(lang!==previous){const personal=Object.fromEntries(new FormData(panel.querySelector('[data-personal]')));header();const target=root.querySelector('#desk-content');profileForm(target,profile,minimum);for(const [key,value] of Object.entries(personal)){const input=target.querySelector('[data-personal] [name='+key+']');if(input)input.value=value}}})
  bind('[data-password]',async(f,v,status)=>{if(v.new_password!==v.repeat){status.textContent=T('match');return}await request('/api/auth/password',{method:'POST',body:{current_password:v.current_password,new_password:v.new_password}});f.reset();status.textContent=T('saved');status.classList.remove('desk-error')})
 }
 async function renderProfile(panel,n){
  try{const d=await request('/api/auth/profile');if(n!==seq||!panel.isConnected)return;if(d.profile?.email!==me.member.email)throw Error('Profile mismatch');profile=d.profile;profileForm(panel,profile,Math.max(8,Number(d.min_password)||8))}
  catch(e){if(n===seq&&panel.isConnected)failed(panel,e)}
 }
 async function boot(){
  const n=++seq;root.innerHTML=`<div class="desk-signin" role="status">${H('loading')}</div>`
  try{const session=await request('/api/auth/me');if(n!==seq)return;if(!session.authed||session.role!=='custom'||session.workspace!=='/custom-workspace'||!session.member?.email){unavailable();return}me=session
   const d=await request('/api/auth/profile').catch(()=>null);if(n!==seq)return
   if(d?.profile?.email===me.member.email){profile=d.profile;lang=profile.language==='en'?'en':'ru';theme=['system','light','dark'].includes(profile.theme)?profile.theme:'system'}
   applyTheme();selected=sections().find(s=>s.key===selected)?.key||sections()[0]?.key||'profile';page=1;cell=null;header();render()
  }catch{if(n===seq)unavailable()}
 }
 boot()
}
if(typeof document!=='undefined'){const root=document.getElementById('custom-desk');if(root)mountDesk(root)}
