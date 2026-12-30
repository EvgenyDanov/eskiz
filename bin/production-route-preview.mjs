// Developer/offline preview. Reads one JSON request from stdin and has no access to the order database.
import { buildProductionRoute } from '../lib/production-route-engine.mjs'

const MAX_BYTES=4*1024*1024
try {
  const chunks=[]
  let total=0
  for await (const chunk of process.stdin) {
    total+=chunk.length
    if(total>MAX_BYTES)throw Object.assign(Error('Route input is too large.'),{code:'route_invalid'})
    chunks.push(chunk)
  }
  const input=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  process.stdout.write(JSON.stringify(buildProductionRoute(input),null,2)+'\n')
} catch(error) {
  process.stderr.write(JSON.stringify({code:error?.code||'route_invalid',message:typeof error?.code==='string'&&error.code.startsWith('route_')?error.message:'Invalid route input.'})+'\n')
  process.exitCode=1
}
