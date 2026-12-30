/**
 * Демонстрационные экземпляры принимают входящие запросы, но никогда не подключаются к внешним сервисам. Загружается до приложения и всех
 * статических импортов через node --import. Это защита на уровне приложения для демонстрации, а не песочница операционной системы.
 */
import net from 'node:net'
import tls from 'node:tls'
import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'

const blocked = () => {
  const e = new Error('External services are disabled in this demo. Nothing was sent or charged.')
  e.code = 'PSC_DEMO_NETWORK_BLOCKED'
  throw e
}
net.Socket.prototype.connect = blocked
net.connect = blocked
net.createConnection = blocked
tls.connect = blocked
http.request = blocked
http.get = blocked
https.request = blocked
https.get = blocked
globalThis.fetch = async () => blocked()
syncBuiltinESMExports()
process.env.PSC_DEMO = '1'
