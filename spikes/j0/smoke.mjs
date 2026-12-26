import assert from 'node:assert/strict'
import { resource, issuer, scope } from './dist/guard.js'
if (!process.env.MCP_RESOURCE || !process.env.OAUTH_ISSUER) throw Error('Missing OAuth endpoints')
const base = new URL(resource).origin
const metadata = base+'/.well-known/oauth-protected-resource'
const request = (url,options={}) => fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000),...options})
for (const path of [metadata, metadata+'/mcp']) {
  const response = await request(path)
  assert.equal(response.status,200)
  const data = await response.json()
  assert.equal(data.resource,resource)
  assert.deepEqual(data.authorization_servers,[issuer])
  assert(data.scopes_supported.includes(scope))
}
const discovery = await (await request(issuer+'.well-known/openid-configuration')).json()
assert.equal(discovery.issuer,issuer)
assert(discovery.code_challenge_methods_supported.includes('S256'))
assert(discovery.scopes_supported.includes(scope))
for (const headers of [{},{Authorization:'Bearer invalid'}]) {
  const response = await request(resource,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})})
  assert.equal(response.status,401)
  assert(response.headers.get('www-authenticate')?.includes(metadata+'/mcp'))
}
assert.equal((await request(resource,{headers:{Origin:'https://untrusted.invalid'}})).status,403)
assert.equal((await request(base+'/health')).status,404)
console.log('Public HTTPS discovery, 401 challenge, origin policy and private health endpoint OK')
