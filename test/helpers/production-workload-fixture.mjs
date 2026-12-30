import {randomUUID} from 'node:crypto'
import {addPaceEvidence} from './production-stats-fixture.mjs'
export async function addWorkloadFixture(f){
 await addPaceEvidence(f)
 f.db.prepare("INSERT INTO settings(key,value) VALUES('timezone','Europe/Moscow') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 f.db.prepare("INSERT INTO settings(key,value) VALUES('locale','ru-RU') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
 const center=(await f.expect(201,'/production/departments',{code:'work-center',name:'Швейный цех',route_department_id:'sewing'},f.manager.cookie)).department
 await f.expect(201,'/production/departments/'+center.code+'/calendar',{expected_revision:0,calendar:{weekly:Array.from({length:7},(_,i)=>i<5?[{start:480,end:720},{start:780,end:1020}]:[]),exceptions:[{date:'2027-01-01',intervals:[],reason:'Holiday'}]},reason:'Fixture shifts',timezone:'Europe/Moscow'})
 const current=await f.release(f.variant.id,8,1)
 const cut=current.e.tasks.find(t=>t.operation_id==='cut')
 f.write(cut,'assign','20:00:00')
 const blocked=await f.release(f.variant.id,10,2)
 const blockedSew=blocked.e.tasks.find(t=>t.operation_id==='sew')
 f.write(blockedSew,'assign','20:01:00')
 const draft=(await f.expect(201,'/production-demands/stock',{request_id:randomUUID(),variant_id:f.variant.id,quantity_minor:7,source:'manufactured',purpose:'Unreleased fixture'})).demand
 return {current,blocked,draft,center}
}
