import {randomUUID} from 'node:crypto'
import {addDaysIso} from '../../lib/shop-time.mjs'
export async function addWindowReviewFixture(f,{current,blocked}){
 const day=addDaysIso(f.today,7+(8-new Date(f.today+'T12:00:00Z').getUTCDay())%7)
 const from=day,to=addDaysIso(day,6),path='/production/executions/workload?from='+from+'&to='+to
 const group=(await f.expect(200,path)).departments[0].operations.find(g=>g.operation_id==='cut'&&g.ruleset_revision===1&&g.unit==='piece')
 const normKeys=['ruleset_id','ruleset_revision','ruleset_sha256','department_id','operation_id','unit','precision']
 const identity=Object.fromEntries(normKeys.map(k=>[k,group[k]]))
 await f.expect(201,'/production/operation-norm',{identity,enabled:true,expected_revision:0,setup_milli_minutes:5000,per_unit_milli_minutes:3125,reason:'Verified fixture norm'})
 const set=async(route,op,date,start,end,expected_revision=0)=>{
  const task=route.e.tasks.find(t=>t.operation_id===op)
  await f.expect(201,'/production-demands/'+route.d.uid+'/execution/tasks/'+task.task_id+'/schedule',{action:'set',local_start:date+'T'+start,local_end:date+'T'+end,timezone:'Europe/Moscow',reason:'Fixture window',expected_revision,request_id:randomUUID()})
  return task.task_id
 }
 const cut=await set(current,'cut',day,'07:30','08:20')
 const sew=await set(blocked,'sew',day,'12:00','13:00')
 const prerequisite=await set(blocked,'cut',day,'11:00','13:30')
 const elapsed=await set(current,'sew',f.yesterday,'08:00','09:00')
 return {path,from,to,day,cut,sew,prerequisite,elapsed,set,identity}
}
