import test from 'node:test'
import assert from 'node:assert/strict'
import {matchesOrderCustomer} from '../public/js/views/do-job.js'
const customer={name:'Евгения Петрова',company:'ООО Трикотаж 123',email:'example@example.test',phone:'+7 (921) 355-22-17'}
test('Поиск контрагента по словам в разных реквизитах и нормализованному телефону',()=>{
 for(const q of ['', 'ПЕТРОВА ТРИКОТАЖ','петрова example','9213552217','+7 (921) 355','123','ООО 123'])assert.equal(matchesOrderCustomer(customer,q),true,q)
 for(const q of ['Петрова отсутствует','+7 888 555','example other.test'])assert.equal(matchesOrderCustomer(customer,q),false,q)
 assert.equal(matchesOrderCustomer({},'123'),false)
})
