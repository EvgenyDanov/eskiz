import test from 'node:test'
import assert from 'node:assert/strict'
import {applyList,listState,sortTh,toggleSort,listFoot,mobileSort} from '../public/js/shared/list-tools.js'
test('finance table sorts and filters all retained rows without mutating server order',()=>{
 const rows=Array.from({length:60},(_,i)=>({number:'UX-'+(i+1),total:i+0.5,customer:i===58?'Клиент':'Другой'}))
 const ls=listState(),columns={number:r=>r.number,total:r=>r.total},text=r=>r.number+' '+r.customer
 assert.equal(applyList(rows,ls,columns,text).rows.length,50)
 toggleSort(ls,'total','desc');assert.equal(applyList(rows,ls,columns,text).rows[0].number,'UX-60')
 ls.q='кЛиЕНт';assert.equal(applyList(rows,ls,columns,text).rows[0].number,'UX-59')
 assert.equal(rows[0].number,'UX-1')
 const h=sortTh('Сумма','total',ls);assert.match(h,/aria-sort="descending"/);assert.match(h,/aria-label="Сумма"/);assert.doesNotMatch(h,/Sort by/)
 const select=mobileSort([['total','Сумма']],ls,'Сортировка','По умолчанию')
 assert.match(select,/value="total:desc" selected/)
 const foot=listFoot({rows:[{}],matched:2,total:3},{count:(a,b,c)=>`${a}/${b}/${c}`,more:n=>`Ещё ${n}`})
 assert.match(foot,/1\/2\/3/);assert.match(foot,/Ещё 1/)
 assert.doesNotMatch(listFoot({rows:[{}],matched:1,total:2},{count:()=>'<img>',more:()=>''}),/<img>/)
})
