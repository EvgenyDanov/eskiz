// Additive control.db RBAC pilot. Restricted custom accounts carry a distinct
// role + status sentinel so older executables refuse login instead of widening it.
import {randomUUID} from 'node:crypto'
import {normalizeWorkspaceLayout,projectWorkspaceLayout} from './custom-workspace-layout.mjs'
export const CUSTOM_CAPABILITIES=Object.freeze([
 Object.freeze({id:'sales.orders.create',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'sales.contacts.read',scopes:Object.freeze(['own','department','all'])}),
 Object.freeze({id:'sales.contacts.channels.read',scopes:Object.freeze(['own','department','all'])}),
 Object.freeze({id:'sales.contacts.channels.edit',scopes:Object.freeze(['own','department','all'])}),
 Object.freeze({id:'sales.contacts.create',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'sales.orders.edit',scopes:Object.freeze(['own','department','all'])}),
 Object.freeze({id:'sales.specifications.preview',scopes:Object.freeze(['own','department','all'])}),
 Object.freeze({id:'sales.specifications.read',scopes:Object.freeze(['own','department','all'])}),
 Object.freeze({id:'sales.orders.read',scopes:Object.freeze(['own','department','all'])}),
 Object.freeze({id:'procurement.requests.cancel',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'procurement.requests.receive',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'procurement.requests.confirm',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'procurement.requests.create',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'procurement.requests.read',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'finance.invoice_proposals.prepare',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'finance.invoices.print',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'finance.invoices.issue',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'finance.paykeeper.links',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'finance.primary_documents.prepare',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'finance.primary_documents.issue',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'finance.invoices.read',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'warehouse.cells.read',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'handling.handoffs.read',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'handling.handoffs.receive',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'warehouse.defects.report',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'warehouse.defects.read',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'warehouse.defects.replacement.request',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'warehouse.defects.accept',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'warehouse.picking.work',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'warehouse.picking.read',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'warehouse.address.work',scopes:Object.freeze(['all'])}),
 Object.freeze({id:'production.tasks.read',scopes:Object.freeze(['department','all'])}),
 Object.freeze({id:'production.tasks.work',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'production.tasks.specification.read',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'production.tasks.artwork.read',scopes:Object.freeze(['own'])}),
 Object.freeze({id:'production.tasks.assign',scopes:Object.freeze(['department','all'])})
])
// Настраиваемые роли доступны при обычном входе без отдельного флага.
// Явное отключение и неизвестные значения закрывают пилот; без авторизации
// нет личного сеанса владельца, поэтому пилот не может работать.
export const customAccessEnabled=()=>process.env.PSC_AUTH==='1'
 && (process.env.ESKIZ_CUSTOM_ACCESS_PILOT===undefined||process.env.ESKIZ_CUSTOM_ACCESS_PILOT==='1')
const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const invalid=()=>fail('custom_access_invalid')
const roleId=/^[a-f0-9]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[a-f0-9]{12}$/
const departmentId=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const strict=(b,fields)=>{if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==fields.length||fields.some(k=>!Object.hasOwn(b,k)))invalid()}
const name=v=>{if(typeof v!=='string'||/[\u0000-\u001f\u007f]/.test(v))invalid();const clean=v.normalize('NFKC').trim();if(!clean||clean.length>100)invalid();return clean}
const rev=v=>{if(!Number.isSafeInteger(v)||v<1)invalid();return v}
const id=v=>{if(typeof v!=='string'||!roleId.test(v))invalid();return v}
const memberId=v=>{if(!Number.isSafeInteger(v)||v<1)invalid();return v}
export function normalizeCustomGrants(input){
 if(!Array.isArray(input)||input.length>CUSTOM_CAPABILITIES.length)invalid()
 const grants=new Map()
 for(const g of input){
  strict(g,['id','scope'])
  const cap=CUSTOM_CAPABILITIES.find(c=>c.id===g.id)
  if(!cap||!cap.scopes.includes(g.scope)||grants.has(g.id))invalid()
  grants.set(g.id,{id:g.id,scope:g.scope})
 }
 return [...grants.values()].sort((a,b)=>a.id.localeCompare(b.id))
}
export function normalizeDepartmentCodes(input){
 if(!Array.isArray(input)||input.length>50||input.some(c=>typeof c!=='string'||!departmentId.test(c)||['__proto__','prototype','constructor'].includes(c))||new Set(input).size!==input.length)invalid()
 return [...input].sort()
}
export function initCustomAccessControl(db){db.exec(`
 CREATE TABLE IF NOT EXISTS custom_access_roles(
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,name_key TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),
  grants TEXT NOT NULL CHECK(json_valid(grants) AND json_type(grants)='array'),UNIQUE(tenant_id,name_key),UNIQUE(tenant_id,id)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS custom_access_accounts(
  member_id INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,role_id TEXT NOT NULL,
  account_uid TEXT NOT NULL UNIQUE CHECK(length(account_uid)=36),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  department_codes TEXT NOT NULL CHECK(json_valid(department_codes) AND json_type(department_codes)='array' AND json_array_length(department_codes)<=50),
  FOREIGN KEY(tenant_id,role_id) REFERENCES custom_access_roles(tenant_id,id) ON DELETE CASCADE
 ) STRICT;
 CREATE INDEX IF NOT EXISTS custom_access_role_accounts ON custom_access_accounts(tenant_id,role_id);
 CREATE TABLE IF NOT EXISTS custom_access_layouts(
  role_id TEXT PRIMARY KEY NOT NULL,tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision>0),layout TEXT NOT NULL CHECK(json_valid(layout) AND json_type(layout)='object'),
  FOREIGN KEY(tenant_id,role_id) REFERENCES custom_access_roles(tenant_id,id) ON DELETE CASCADE
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS custom_layout_insert_guard BEFORE INSERT ON custom_access_layouts
 WHEN NEW.revision!=1 OR NOT EXISTS(SELECT 1 FROM custom_access_roles WHERE id=NEW.role_id AND tenant_id=NEW.tenant_id AND archived=0)
 BEGIN SELECT RAISE(ABORT,'invalid custom layout revision'); END;
 CREATE TRIGGER IF NOT EXISTS custom_layout_update_guard BEFORE UPDATE ON custom_access_layouts
 WHEN NEW.role_id!=OLD.role_id OR NEW.tenant_id!=OLD.tenant_id OR NEW.revision!=OLD.revision+1
 OR NOT EXISTS(SELECT 1 FROM custom_access_roles WHERE id=NEW.role_id AND tenant_id=NEW.tenant_id AND archived=0)
 BEGIN SELECT RAISE(ABORT,'invalid custom layout revision'); END;
 CREATE TRIGGER IF NOT EXISTS custom_layout_no_delete BEFORE DELETE ON custom_access_layouts
 WHEN EXISTS(SELECT 1 FROM custom_access_roles r JOIN tenants t ON t.id=r.tenant_id WHERE r.id=OLD.role_id AND r.tenant_id=OLD.tenant_id)
 BEGIN SELECT RAISE(ABORT,'custom layout revisions are preserved'); END;
 CREATE TABLE IF NOT EXISTS custom_access_events(
  id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL,action TEXT NOT NULL,object_id TEXT NOT NULL,detail TEXT NOT NULL CHECK(json_valid(detail)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
 ) STRICT;
 CREATE TRIGGER IF NOT EXISTS custom_member_insert_guard BEFORE INSERT ON members
 WHEN (NEW.role='custom' AND NEW.status NOT IN ('custom_active','custom_disabled')) OR (NEW.role!='custom' AND NEW.status IN ('custom_active','custom_disabled'))
 BEGIN SELECT RAISE(ABORT,'invalid custom account status'); END;
 CREATE TRIGGER IF NOT EXISTS custom_member_update_guard BEFORE UPDATE OF role,status,tenant_id ON members
 WHEN ((OLD.role='custom' OR NEW.role='custom') AND (OLD.role!=NEW.role OR OLD.tenant_id!=NEW.tenant_id))
 OR (NEW.role='custom' AND NEW.status NOT IN ('custom_active','custom_disabled')) OR (NEW.role!='custom' AND NEW.status IN ('custom_active','custom_disabled'))
 BEGIN SELECT RAISE(ABORT,'invalid custom account transition'); END;
 CREATE TRIGGER IF NOT EXISTS custom_member_no_delete BEFORE DELETE ON members
 WHEN OLD.role='custom' AND EXISTS(SELECT 1 FROM tenants WHERE id=OLD.tenant_id) BEGIN SELECT RAISE(ABORT,'custom accounts are disabled not deleted'); END;
 -- Old executables deleted the member's profile BEFORE deleting the member, in separate
 -- statements. Preserve it even if the second statement is blocked by the role guard.
 -- During legitimate whole-tenant FK cascade the parent tenant (or member) is already gone.
 CREATE TRIGGER IF NOT EXISTS custom_profile_no_delete BEFORE DELETE ON member_profiles
 WHEN EXISTS(SELECT 1 FROM members m JOIN tenants t ON t.id=m.tenant_id WHERE m.id=OLD.member_id AND m.role='custom')
 BEGIN SELECT RAISE(ABORT,'custom account profiles are preserved'); END;
 CREATE TRIGGER IF NOT EXISTS custom_member_status_revoke AFTER UPDATE OF status ON members
 WHEN NEW.role='custom' AND NEW.status<>OLD.status BEGIN
 UPDATE members SET scoped_epoch=scoped_epoch+1 WHERE id=NEW.id;
 DELETE FROM sessions WHERE member_id=NEW.id;
 DELETE FROM password_resets WHERE member_id=NEW.id AND used_at IS NULL;
 END;
 CREATE TRIGGER IF NOT EXISTS custom_member_password_revoke AFTER UPDATE OF password_hash ON members
 WHEN NEW.role='custom' AND NEW.password_hash<>OLD.password_hash BEGIN
 UPDATE members SET scoped_epoch=scoped_epoch+1 WHERE id=NEW.id;
 DELETE FROM sessions WHERE member_id=NEW.id;
 DELETE FROM password_resets WHERE member_id=NEW.id AND used_at IS NULL;
 END;
 CREATE TRIGGER IF NOT EXISTS custom_session_insert_guard BEFORE INSERT ON sessions WHEN EXISTS(
 SELECT 1 FROM members m WHERE m.id=NEW.member_id AND m.role='custom' AND (m.status<>'custom_active' OR m.tenant_id<>NEW.tenant_id OR NOT EXISTS(
 SELECT 1 FROM custom_access_accounts a JOIN custom_access_roles r ON r.id=a.role_id AND r.tenant_id=a.tenant_id WHERE a.member_id=m.id AND a.tenant_id=m.tenant_id AND r.archived=0))
 ) BEGIN SELECT RAISE(ABORT,'invalid custom session'); END;
 CREATE TRIGGER IF NOT EXISTS custom_access_account_scope_insert BEFORE INSERT ON custom_access_accounts WHEN NOT EXISTS(
 SELECT 1 FROM members m JOIN custom_access_roles r ON r.id=NEW.role_id AND r.tenant_id=NEW.tenant_id
 WHERE m.id=NEW.member_id AND m.tenant_id=NEW.tenant_id AND m.role='custom' AND r.archived=0 AND NEW.revision=1)
 BEGIN SELECT RAISE(ABORT,'invalid custom assignment scope'); END;
 CREATE TRIGGER IF NOT EXISTS custom_access_account_scope_update BEFORE UPDATE ON custom_access_accounts WHEN
 NEW.member_id!=OLD.member_id OR NEW.tenant_id!=OLD.tenant_id OR NEW.account_uid!=OLD.account_uid OR NEW.revision!=OLD.revision+1
 OR NOT EXISTS(SELECT 1 FROM custom_access_roles r WHERE r.id=NEW.role_id AND r.tenant_id=NEW.tenant_id AND r.archived=0)
 BEGIN SELECT RAISE(ABORT,'invalid custom assignment update'); END;
 CREATE TRIGGER IF NOT EXISTS custom_access_account_revoke AFTER UPDATE ON custom_access_accounts BEGIN
 UPDATE members SET scoped_epoch=scoped_epoch+1 WHERE id=NEW.member_id;
 DELETE FROM sessions WHERE member_id=NEW.member_id;
 DELETE FROM password_resets WHERE member_id=NEW.member_id AND used_at IS NULL;
 END;
 CREATE TRIGGER IF NOT EXISTS custom_access_role_scope_update BEFORE UPDATE ON custom_access_roles WHEN
 NEW.id!=OLD.id OR NEW.tenant_id!=OLD.tenant_id OR OLD.archived=1 OR NEW.revision!=OLD.revision+1
 OR (NEW.archived=1 AND EXISTS(SELECT 1 FROM custom_access_accounts WHERE tenant_id=NEW.tenant_id AND role_id=NEW.id))
 BEGIN SELECT RAISE(ABORT,'invalid custom role update'); END;
 CREATE TRIGGER IF NOT EXISTS custom_access_role_revoke AFTER UPDATE ON custom_access_roles BEGIN
 UPDATE members SET scoped_epoch=scoped_epoch+1 WHERE id IN (SELECT member_id FROM custom_access_accounts WHERE tenant_id=NEW.tenant_id AND role_id=NEW.id);
 DELETE FROM sessions WHERE member_id IN (SELECT member_id FROM custom_access_accounts WHERE tenant_id=NEW.tenant_id AND role_id=NEW.id);
 DELETE FROM password_resets WHERE used_at IS NULL AND member_id IN (SELECT member_id FROM custom_access_accounts WHERE tenant_id=NEW.tenant_id AND role_id=NEW.id);
 END;
 CREATE TRIGGER IF NOT EXISTS custom_access_events_no_update BEFORE UPDATE ON custom_access_events BEGIN SELECT RAISE(ABORT,'custom access audit is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS custom_access_events_no_delete BEFORE DELETE ON custom_access_events WHEN EXISTS(SELECT 1 FROM tenants WHERE id=OLD.tenant_id) BEGIN SELECT RAISE(ABORT,'custom access audit is immutable'); END;
 `)}
export function createCustomAccess(control){
 const get=(sql,...p)=>control.prepare(sql).get(...p),all=(sql,...p)=>control.prepare(sql).all(...p),run=(sql,...p)=>control.prepare(sql).run(...p)
 const tx=fn=>{control.exec('BEGIN IMMEDIATE');try{const r=fn();control.exec('COMMIT');return r}catch(e){try{control.exec('ROLLBACK')}catch{}throw e}}
 const audit=(tenant,actor,action,key,detail)=>run('INSERT INTO custom_access_events(tenant_id,actor_id,action,object_id,detail) VALUES(?,?,?,?,?)',tenant,actor.id,action,String(key),JSON.stringify(detail))
 const layoutRow=(r)=>get('SELECT revision,layout FROM custom_access_layouts WHERE role_id=? AND tenant_id=?',r.id,r.tenant_id)
 const storedLayout=r=>{const row=layoutRow(r);if(!row)return null;return {...JSON.parse(row.layout),revision:row.revision}}
 const layoutFor=(r,grants)=>projectWorkspaceLayout(storedLayout(r),grants,CUSTOM_CAPABILITIES)
 const roleRow=r=>{const grants=normalizeCustomGrants(JSON.parse(r.grants));return {id:r.id,name:r.name,revision:r.revision,archived:!!r.archived,grants,workspace_layout:layoutFor(r,grants)}}
 const saveLayout=(r,body,revision)=>revision===1?run('INSERT INTO custom_access_layouts(role_id,tenant_id,revision,layout) VALUES(?,?,?,?)',r.id,r.tenant_id,revision,JSON.stringify(body)):run('UPDATE custom_access_layouts SET revision=?,layout=? WHERE role_id=? AND tenant_id=?',revision,JSON.stringify(body),r.id,r.tenant_id)
 const pruneLayout=(old,grants,actor)=>{
  const raw=storedLayout(old);if(!raw)return
  const projected=projectWorkspaceLayout(raw,grants,CUSTOM_CAPABILITIES)
  const {revision,...layout}=projected
  if(JSON.stringify(layout)===JSON.stringify({order:raw.order,hidden:raw.hidden,start:raw.start}))return
  // UPsert with revision >1 would fire BEFORE INSERT: use exact update instead.
  run('UPDATE custom_access_layouts SET revision=revision+1,layout=? WHERE role_id=? AND tenant_id=?',JSON.stringify(layout),old.id,old.tenant_id)
  audit(old.tenant_id,actor,'workspace.prune',old.id,{...layout,revision:revision+1})
 }
 const accountRow=a=>({id:a.member_id,name:a.name,email:a.email,status:a.status==='custom_active'?'active':'disabled',revision:a.revision,role_id:a.role_id,department_codes:normalizeDepartmentCodes(JSON.parse(a.department_codes))})
 const accountSql='SELECT a.*,m.name,m.email,m.status,m.role FROM custom_access_accounts a JOIN members m ON m.id=a.member_id AND m.tenant_id=a.tenant_id'
 const findRole=(tenant,role)=>get('SELECT * FROM custom_access_roles WHERE tenant_id=? AND id=?',tenant,id(role))
 const findAccount=(tenant,m)=>get(accountSql+' WHERE a.tenant_id=? AND a.member_id=? AND m.role=\'custom\'',tenant,memberId(m))
 function activeRole(tenant,role){const r=findRole(tenant,role);if(!r||r.archived)fail('custom_role_missing',404);return r}
 function validateDept(values,available){const codes=normalizeDepartmentCodes(values);if(codes.some(c=>!available.includes(c)))fail('custom_department_missing',409);return codes}
 function validateAssignment(tenant,b,available){activeRole(tenant,b.role_id);return {role_id:id(b.role_id),department_codes:validateDept(b.department_codes,available)}}
 function accountIdentity(tenant,m){const a=findAccount(tenant,m);if(!a)return null;const r=findRole(tenant,a.role_id);return r&&!r.archived?a.account_uid:null}
 return {
  accountIdentity,
  // Serialize work authorization with role/status/session mutation, then release the
  // control write lock after the synchronous tenant command commits or rolls back.
  // The owner check and tenant responsibility transaction are synchronous under the
  // control write lock, exactly like own-work authorization. Revocation cannot overtake
  // an already authorized commit; a revoked session cannot start a later write.
  withSalesOwnerAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession()||!get("SELECT id FROM members WHERE tenant_id=? AND id=? AND role='owner' AND status='active'",tenant,memberId(m)))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  withSalesChannelsAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!a||!uid)fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withSalesContactCreateAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!a||!uid||!a.capabilities.some(c=>c.id==='sales.contacts.create'&&c.scope==='own')
       ||!a.capabilities.some(c=>c.id==='sales.contacts.read'&&['own','all'].includes(c.scope)))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withSalesSpecReadAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!a||!uid||!a.capabilities.some(g=>g.id==='sales.orders.read')||!a.capabilities.some(g=>g.id==='sales.specifications.read'))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  withSalesOrderEditAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!a||!uid||!a.capabilities.some(g=>g.id==='sales.orders.read')||!a.capabilities.some(g=>g.id==='sales.orders.edit'))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withSalesOrderCreateAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!a||!uid||!a.capabilities.some(c=>c.id==='sales.orders.create'&&c.scope==='own')
       ||!a.capabilities.some(c=>c.id==='sales.orders.read'&&['own','all'].includes(c.scope))
       ||!a.capabilities.some(c=>c.id==='sales.contacts.read'))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withWorkAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m)
    if(!a?.capabilities.some(c=>c.id==='production.tasks.work'&&c.scope==='own'))fail('custom_access_forbidden',403)
    const identity=accountIdentity(tenant,m)?.replace(/-/g,'')
    if(!/^[a-f0-9]{32}$/.test(identity||''))fail('custom_access_forbidden',403)
    return fn(identity)
   })
  },
  withOwnTaskSpecificationAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m)
    if(!['production.tasks.work','production.tasks.specification.read'].every(id=>a?.capabilities.some(c=>c.id===id&&c.scope==='own')))fail('custom_access_forbidden',403)
    const identity=accountIdentity(tenant,m)?.replace(/-/g,'')
    if(!/^[a-f0-9]{32}$/.test(identity||''))fail('custom_access_forbidden',403)
    return fn(identity)
   })
  },
  withOwnTaskArtworkAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m)
    if(!['production.tasks.work','production.tasks.specification.read','production.tasks.artwork.read'].every(id=>a?.capabilities.some(c=>c.id===id&&c.scope==='own')))fail('custom_access_forbidden',403)
    const identity=accountIdentity(tenant,m)?.replace(/-/g,'')
    if(!/^[a-f0-9]{32}$/.test(identity||''))fail('custom_access_forbidden',403)
    return fn(identity)
   })
  },
  withDepartmentAssignAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),grant=a?.capabilities.find(c=>c.id==='production.tasks.assign'&&['department','all'].includes(c.scope))
    if(!grant)fail('custom_access_forbidden',403)
    return fn({scope:grant.scope,department_codes:a.department_codes})
   })
  },
  departmentWorkMembers(tenant,code,actorId){
   if(!customAccessEnabled())return []
   // Owner-controlled department codes only, not the manager-editable advisory roster.
   return all(accountSql+" WHERE a.tenant_id=? AND m.role='custom' AND m.status='custom_active' ORDER BY m.name,m.id",tenant)
    .filter(a=>a.member_id!==actorId&&normalizeDepartmentCodes(JSON.parse(a.department_codes)).includes(code))
    .flatMap(a=>{const identity=this.workIdentity(tenant,a.member_id);return identity?[{id:a.member_id,name:a.name,identity}]:[]})
  },
  withProcurementCancelAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='procurement.requests.read'&&g.scope==='all')||!a.capabilities.some(g=>g.id==='procurement.requests.cancel'&&g.scope==='all'))fail('custom_access_forbidden',403)
    return fn({account_uid:uid,member_id:m})
   })
  },
  withProcurementReceiveAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='procurement.requests.read'&&g.scope==='all')||!a.capabilities.some(g=>g.id==='procurement.requests.receive'&&g.scope==='all'))fail('custom_access_forbidden',403)
    return fn({account_uid:uid,member_id:m})
   })
  },
  withProcurementConfirmAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='procurement.requests.read'&&g.scope==='all')||!a.capabilities.some(g=>g.id==='procurement.requests.confirm'&&g.scope==='all'))fail('custom_access_forbidden',403)
    return fn({account_uid:uid,member_id:m})
   })
  },
  withProcurementCreateAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='procurement.requests.read'&&g.scope==='all')||!a.capabilities.some(g=>g.id==='procurement.requests.create'&&g.scope==='all'))fail('custom_access_forbidden',403)
    return fn({account_uid:uid,member_id:m})
   })
  },
  // Internal evidence only, not a permission or a projection sent to the desk.
  priceProposalAuthorityVersion(tenant,m){
   const a=findAccount(tenant,m);if(!a||a.status!=='custom_active')return null
   const r=findRole(tenant,a.role_id);if(!r||r.archived)return null
   return [a.account_uid,a.revision,r.id,r.revision]
  },
  withFinancePriceProposalAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='sales.orders.read')||!a.capabilities.some(g=>g.id==='finance.invoice_proposals.prepare'&&g.scope==='own'))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withFinanceInvoiceIssueAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='sales.orders.read')||!a.capabilities.some(g=>g.id==='sales.contacts.read')||!a.capabilities.some(g=>g.id==='finance.invoices.issue'&&g.scope==='own'))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withPaykeeperAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='sales.orders.read')||!a.capabilities.some(g=>g.id==='sales.contacts.read')||!a.capabilities.some(g=>g.id==='finance.paykeeper.links'&&g.scope==='own'))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withPrimaryDocumentIssueAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='sales.orders.read')||!a.capabilities.some(g=>g.id==='sales.contacts.read')||!a.capabilities.some(g=>g.id==='finance.primary_documents.issue'&&g.scope==='own'))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withPrimaryDocumentAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='sales.orders.read')||!a.capabilities.some(g=>g.id==='sales.contacts.read')||!a.capabilities.some(g=>g.id==='finance.primary_documents.prepare'&&g.scope==='own'))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withLegacyPrimaryDocumentAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession()||!get("SELECT id FROM members WHERE tenant_id=? AND id=? AND role IN ('owner','manager') AND status='active'",tenant,memberId(m)))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  withFinanceInvoicePrintAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='sales.orders.read')||!a.capabilities.some(g=>g.id==='sales.contacts.read')||!a.capabilities.some(g=>g.id==='finance.invoices.print'&&g.scope==='own'))fail('custom_access_forbidden',403)
    return fn(a,uid)
   })
  },
  withFinanceInvoiceReadAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='finance.invoices.read'&&g.scope==='all'))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  withProcurementReadAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m),uid=accountIdentity(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='procurement.requests.read'&&g.scope==='all'))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  withDefectReportAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const uid=accountIdentity(tenant,m),a=this.effective(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='handling.handoffs.read'&&g.scope==='own')||!a.capabilities.some(g=>g.id==='warehouse.defects.report'&&g.scope==='own'))fail('custom_access_forbidden',403)
    return fn({member_id:m,account_uid:uid,receive:false})
   })
  },
  withDefectReplacementAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const uid=accountIdentity(tenant,m),a=this.effective(tenant,m)
    if(!uid||!a?.capabilities.some(g=>g.id==='warehouse.defects.read'&&g.scope==='all')||!a.capabilities.some(g=>g.id==='warehouse.defects.replacement.request'&&g.scope==='all'))fail('custom_access_forbidden',403)
    return fn({member_id:m,account_uid:uid})
   })
  },
  withDefectAccess(tenant,m,freshSession,write,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const uid=accountIdentity(tenant,m),a=this.effective(tenant,m)
    const read=a?.capabilities.some(g=>g.id==='warehouse.defects.read'&&g.scope==='all')
    const accept=a?.capabilities.some(g=>g.id==='warehouse.defects.accept'&&g.scope==='all')
    if(!uid||!read||write&&!accept)fail('custom_access_forbidden',403)
    return fn({member_id:m,account_uid:uid,accept:!!accept})
   })
  },
  withHandoffAccess(tenant,m,freshSession,write,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const uid=accountIdentity(tenant,m),a=this.effective(tenant,m)
    const read=a?.capabilities.some(g=>g.id==='handling.handoffs.read'&&g.scope==='own')
    const receive=a?.capabilities.some(g=>g.id==='handling.handoffs.receive'&&g.scope==='own')
    if(!uid||!read||write&&!receive)fail('custom_access_forbidden',403)
    return fn({member_id:m,account_uid:uid,receive:!!receive})
   })
  },
  withTaskArtworkOwnerAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession()||!get("SELECT id FROM members WHERE tenant_id=? AND id=? AND role='owner' AND status='active'",tenant,memberId(m)))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  withHandoffOwnerAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession()||!get("SELECT id FROM members WHERE tenant_id=? AND id=? AND role='owner' AND status='active'",tenant,memberId(m)))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  handoffRecipients(tenant){
   if(!customAccessEnabled())return []
   return all(accountSql+" WHERE a.tenant_id=? AND m.role='custom' AND m.status='custom_active' ORDER BY m.name,m.id",tenant)
    .flatMap(a=>{
     const caps=this.effective(tenant,a.member_id)?.capabilities
     return caps?.some(g=>g.id==='handling.handoffs.read'&&g.scope==='own')&&caps.some(g=>g.id==='handling.handoffs.receive'&&g.scope==='own')&&accountIdentity(tenant,a.member_id)===a.account_uid?
      [{id:a.member_id,name:a.name,identity:a.account_uid}]:[]
    })
  },
  withPickingWorkAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession())fail('custom_access_forbidden',403)
    const uid=accountIdentity(tenant,m)
    if(!uid||!this.effective(tenant,m)?.capabilities.some(g=>g.id==='warehouse.picking.work'&&g.scope==='own'))fail('custom_access_forbidden',403)
    return fn({member_id:m,account_uid:uid})
   })
  },
  withPickingOwnerAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession()||!get("SELECT id FROM members WHERE tenant_id=? AND id=? AND role='owner' AND status='active'",tenant,memberId(m)))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  pickingWorkMembers(tenant){
   if(!customAccessEnabled())return []
   return all(accountSql+" WHERE a.tenant_id=? AND m.role='custom' AND m.status='custom_active' ORDER BY m.name,m.id",tenant)
    .flatMap(a=>this.effective(tenant,a.member_id)?.capabilities.some(g=>g.id==='warehouse.picking.work'&&g.scope==='own')&&accountIdentity(tenant,a.member_id)===a.account_uid?
     [{id:a.member_id,name:a.name,identity:a.account_uid}]:[])
  },
  withPickingReadAccess(tenant,m,freshSession,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession()||!this.effective(tenant,m)?.capabilities.some(g=>g.id==='warehouse.picking.read'&&g.scope==='all'))fail('custom_access_forbidden',403)
    return fn()
   })
  },
  withWarehouseAccess(tenant,m,freshSession,mode,fn){
   return tx(()=>{
    if(!customAccessEnabled()||!freshSession()||!['read','work'].includes(mode))fail('custom_access_forbidden',403)
    const a=this.effective(tenant,m)
    const work=!!a?.capabilities.some(c=>c.id==='warehouse.address.work'&&c.scope==='all')
    const read=!!a?.capabilities.some(c=>c.id==='warehouse.cells.read'&&c.scope==='all')
    if(mode==='work'?!work:!read&&!work)fail('custom_access_forbidden',403)
    return fn({work})
   })
  },
  workIdentity(tenant,m){
   if(!customAccessEnabled())return null
   const a=this.effective(tenant,m)
   if(!a?.capabilities.some(c=>c.id==='production.tasks.work'&&c.scope==='own'))return null
   const identity=accountIdentity(tenant,m)?.replace(/-/g,'')
   return /^[a-f0-9]{32}$/.test(identity||'')?identity:null
  },
  workMembers(tenant){
   if(!customAccessEnabled())return []
   return all(accountSql+" WHERE a.tenant_id=? AND m.role='custom' AND m.status='custom_active' ORDER BY m.id",tenant)
    .filter(a=>this.workIdentity(tenant,a.member_id)).map(a=>({id:a.member_id,name:a.name,role:'custom',status:'active'}))
  },
  effective(tenant,m){
   const a=findAccount(tenant,m);if(!a||a.status!=='custom_active')return null
   const r=findRole(tenant,a.role_id);if(!r||r.archived)return null
   try{const capabilities=normalizeCustomGrants(JSON.parse(r.grants));return {role_name:r.name,capabilities,department_codes:normalizeDepartmentCodes(JSON.parse(a.department_codes)),workspace_layout:layoutFor(r,capabilities)}}catch{return null}
  },
  // Narrow, read-only role definitions for hypothetical staff comparison.
  previewRoles(tenant){return all(`SELECT r.id,r.name,r.revision,coalesce(l.revision,0) layout_revision
   FROM custom_access_roles r LEFT JOIN custom_access_layouts l ON l.role_id=r.id AND l.tenant_id=r.tenant_id
   WHERE r.tenant_id=? AND r.archived=0 ORDER BY r.name,r.id`,tenant)},
  previewRole(tenant,role){return roleRow(activeRole(tenant,role))},
  summary(tenant){return {capabilities:CUSTOM_CAPABILITIES,roles:all('SELECT * FROM custom_access_roles WHERE tenant_id=? ORDER BY archived,name,id',tenant).map(roleRow),accounts:all(accountSql+' WHERE a.tenant_id=? AND m.role=\'custom\' ORDER BY m.name,m.id',tenant).map(accountRow)}},
  createRole(tenant,actor,b){strict(b,['name','grants']);const n=name(b.name),key=n.toLowerCase(),grants=normalizeCustomGrants(b.grants)
   return tx(()=>{if(get('SELECT 1 FROM custom_access_roles WHERE tenant_id=? AND name_key=?',tenant,key))fail('custom_role_duplicate',409);if(get('SELECT count(*) n FROM custom_access_roles WHERE tenant_id=?',tenant).n>=200)fail('custom_role_limit',409)
    const role=randomUUID();run('INSERT INTO custom_access_roles(id,tenant_id,name,name_key,grants) VALUES(?,?,?,?,?)',role,tenant,n,key,JSON.stringify(grants));const result=roleRow(findRole(tenant,role));audit(tenant,actor,'role.create',role,result);return {role:result}})
  },
  updateRole(tenant,actor,role,b){
   const archived=b?.archived===true;strict(b,archived?['revision','archived']:['revision','name','grants']);rev(b.revision)
   return tx(()=>{const old=activeRole(tenant,role);if(old.revision!==b.revision)fail('custom_role_stale',409)
    if(archived){if(get('SELECT 1 FROM custom_access_accounts WHERE tenant_id=? AND role_id=?',tenant,role))fail('custom_role_assigned',409);run('UPDATE custom_access_roles SET archived=1,revision=revision+1 WHERE tenant_id=? AND id=?',tenant,role)}
    else{const n=name(b.name),key=n.toLowerCase(),grants=normalizeCustomGrants(b.grants);if(get('SELECT 1 FROM custom_access_roles WHERE tenant_id=? AND name_key=? AND id<>?',tenant,key,role))fail('custom_role_duplicate',409);run('UPDATE custom_access_roles SET name=?,name_key=?,grants=?,revision=revision+1 WHERE tenant_id=? AND id=?',n,key,JSON.stringify(grants),tenant,role);pruneLayout(old,grants,actor)}
    const result=roleRow(findRole(tenant,role));audit(tenant,actor,archived?'role.archive':'role.update',role,result);return {role:result}})
  },
  updateLayout(tenant,actor,role,b,freshOwner){
   return tx(()=>{
    if(!customAccessEnabled()||!freshOwner())fail('custom_owner_required',403)
    strict(b,['revision','role_revision','order','hidden','start']);if(!Number.isSafeInteger(b.revision)||b.revision<0)invalid();rev(b.role_revision)
    const r=activeRole(tenant,role),grants=normalizeCustomGrants(JSON.parse(r.grants)),stored=storedLayout(r)
    if(r.revision!==b.role_revision||(stored?.revision??0)!==b.revision)fail('custom_layout_stale',409)
    const layout=normalizeWorkspaceLayout(b,grants,CUSTOM_CAPABILITIES)
    saveLayout(r,layout,b.revision+1)
    const result=roleRow(r);audit(tenant,actor,'workspace.update',role,result.workspace_layout)
    return {role:result}
   })
  },
  validateNew(tenant,b,available){strict(b,['name','email','password','role_id','department_codes']);return {...validateAssignment(tenant,b,available),name:name(b.name)}},
  // Called in the same control transaction as insertMember and the fresh owner check.
  bindNew(tenant,actor,member,b,available){const ass=validateAssignment(tenant,b,available);if(get('SELECT count(*) n FROM custom_access_accounts WHERE tenant_id=?',tenant).n>=500)fail('custom_account_limit',409)
   run('INSERT INTO custom_access_accounts(member_id,tenant_id,role_id,account_uid,department_codes) VALUES(?,?,?,?,?)',member,tenant,ass.role_id,randomUUID(),JSON.stringify(ass.department_codes))
   const result=accountRow(findAccount(tenant,member));audit(tenant,actor,'account.create',member,result);return {account:result}},
  updateAccount(tenant,actor,member,b,available){
   strict(b,['revision','role_id','department_codes','status']);rev(b.revision);if(!['active','disabled'].includes(b.status))invalid()
   return tx(()=>{const old=findAccount(tenant,member);if(!old)fail('custom_account_missing',404);if(old.revision!==b.revision)fail('custom_account_stale',409)
    const ass=validateAssignment(tenant,b,available);run('UPDATE custom_access_accounts SET role_id=?,department_codes=?,revision=revision+1 WHERE tenant_id=? AND member_id=?',ass.role_id,JSON.stringify(ass.department_codes),tenant,member)
    run('UPDATE members SET status=? WHERE id=? AND tenant_id=? AND role=\'custom\'',b.status==='active'?'custom_active':'custom_disabled',member,tenant)
    const result=accountRow(findAccount(tenant,member));audit(tenant,actor,'account.update',member,result);return {account:result}})
  }
 }
}
