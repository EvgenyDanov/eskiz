// Test-only outgoing network guard. Unlike the public demo's deny-all guard, this fixture permits
// exactly one OS-assigned loopback SMTP listener supplied by its parent; no external traffic.
import net from 'node:net'
import tls from 'node:tls'
import http from 'node:http'
import https from 'node:https'
import {syncBuiltinESMExports} from 'node:module'
const port=Number(process.env.ESKIZ_TEST_SMTP_PORT)
if(!Number.isSafeInteger(port)||port<1||port>65535||process.env.PSC_DEMO!=='1'||typeof process.send!=='function')throw Error('Isolated SMTP fixture required')
const deny=()=>{throw Error('Fixture refuses non-SMTP outbound network')}
const connect=net.Socket.prototype.connect
net.Socket.prototype.connect=function(...args){
 let x=Array.isArray(args[0])?args[0][0]:args[0]
 if(!x||typeof x!=='object')x={port:x,host:args[1]}
 if(Number(x.port)!==port||String(x.host)!=='127.0.0.1')return deny()
 return connect.apply(this,args)
}
tls.connect=deny;http.request=deny;http.get=deny;https.request=deny;https.get=deny;globalThis.fetch=async()=>deny();syncBuiltinESMExports()
