import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:https'
import { execFileSync, execFile } from 'node:child_process'
import { promisify } from "node:util"
import { writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { Agent } from 'undici'
import { generateKeyPair, jwtVerify, SignJWT } from 'jose'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'

// Isolated fixtures. No production issuer, credentials or external listener.
test('T01–T03 HTTPS Streamable HTTP + ping', async t => {
  const dir = mkdtempSync(tmpdir() + '/mailpilot-')
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1',
    '-keyout','key','-out','cert'], {cwd:dir, stdio:'pipe'})
  const cert = readFileSync(dir+'/cert')
  const agent = new Agent({connect:{ca:cert}})
  const localFetch: typeof fetch = (url, init) => fetch(url, Object.assign({}, init, {dispatcher:agent}))
  const {privateKey, publicKey} = await generateKeyPair('RS256')
  const iss = 'https://idp.invalid/'
  const scope = 'mailpilot:access'
  const path = '/.well-known/oauth-protected-resource/mcp'
  const server = createServer({cert,key:readFileSync(dir+'/key')}, async (req,res) => {
    if (req.url === path) {
      res.writeHead(200, {'Content-Type':'application/json'})
      res.end(JSON.stringify({resource:aud, authorization_servers:[iss], scopes_supported:[scope]}))
      return
    }
    if (req.url !== '/mcp') { res.writeHead(404).end(); return }
    if (req.headers.origin) { res.writeHead(403).end(); return }
    try {
      const match = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')
      if (!match) throw Error()
      const {payload,protectedHeader} = await jwtVerify(match[1],publicKey,{
        algorithms:['RS256'], issuer:iss, audience:aud, typ:'at+jwt', requiredClaims:['exp','sub']
      })
      if (protectedHeader.kid !== 'test') throw Error()
      if (payload.sub !== 'owner' || typeof payload.scope !== 'string' ||
          !payload.scope.split(' ').includes(scope)) { res.writeHead(403).end(); return }
    } catch {
      res.writeHead(401, {'WWW-Authenticate':`Bearer resource_metadata="${base+path}"`}).end()
      return
    }
    if (req.method !== 'POST') { res.writeHead(405,{Allow:'POST'}).end(); return }
    const mcp = new McpServer({name:'mailpilot',version:'0.0.0'})
    mcp.registerTool('ping',{annotations:{readOnlyHint:true,openWorldHint:false}},
      () => ({content:[{type:'text',text:'pong'}]}))
    const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
    res.on('close', () => void mcp.close())
    await mcp.connect(transport)
    await transport.handleRequest(req,res)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(async () => { await agent.close(); server.close() })
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const base = 'https://127.0.0.1:'+addr.port
  const aud = base+'/mcp'
  const exp = Math.floor(Date.now()/1000)+300
  const sign = (claims={},typ='at+jwt',key=privateKey,alg='RS256') =>
    new SignJWT({iss,aud,scope,sub:'owner',exp,...claims}).setProtectedHeader({alg,typ,kid:'test'}).sign(key)
  const list = (token?:string) => localFetch(aud,{method:'POST',
    headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',
      ...(token ? {Authorization:'Bearer '+token} : {})},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})})
  const missing = await list()
  assert.equal(missing.status,401)
  assert.equal(missing.headers.get('www-authenticate'),`Bearer resource_metadata="${base+path}"`)
  assert.deepEqual(await (await localFetch(base+path)).json(),
    {resource:aud,authorization_servers:[iss],scopes_supported:[scope]})
  for (const claims of [{iss:'foreign'},{aud:'other'},{exp:1},{nbf:exp+1}])
    assert.equal((await list(await sign(claims))).status,401)
  for (const token of [await sign({},'JWT'),await sign({},'at+jwt',(await generateKeyPair('RS256')).privateKey),
    await sign({},'at+jwt',(await generateKeyPair('ES256')).privateKey,'ES256')])
    assert.equal((await list(token)).status,401)
  for (const claims of [{sub:'other'},{scope:'mailpilot:access-extra'}])
    assert.equal((await list(await sign(claims))).status,403)
  const client = new Client({name:'test',version:'0.0.0'})
  t.after(() => client.close())
  await client.connect(new StreamableHTTPClientTransport(new URL(aud),{
    fetch:localFetch,requestInit:{headers:{Authorization:'Bearer '+await sign()}}
  }))
  assert.deepEqual((await client.listTools()).tools.map(x=>x.name),['ping'])
  assert.deepEqual((await client.callTool({name:'ping'})).content,[{type:'text',text:'pong'}])
  if (process.env.TEST_INSPECTOR === '1') {
    const config = dir + '/inspector.json'
    writeFileSync(config, JSON.stringify({mcpServers:{local:{
      type:'http', url:aud, headers:{Authorization:'Bearer '+await sign()}
    }}}), {mode:0o600})
    const {stdout} = await promisify(execFile)('mcp-inspector', [
      '--cli','--config',config,'--server','local','--method','tools/call',
      '--tool-name','ping','--stored-auth-only'
    ], {timeout:20000,env:{PATH:process.env.PATH,HOME:dir,NODE_EXTRA_CA_CERTS:dir+'/cert'}})
    assert.match(stdout, /"text"\s*:\s*"pong"/)
    t.diagnostic('MCP Inspector: pong')
  }
})

import { authorize, issuer, resource, scope as access } from './guard.js'
test('Authentik profile rejects ID tokens and foreign principals', async () => {
  const {privateKey, publicKey} = await generateKeyPair('RS256')
  const iat = Math.floor(Date.now()/1000)
  const verify = async (changes={}) => authorize(await new SignJWT({
    iss:issuer,aud:resource,azp:resource,uid:'access',scope:access,sub:'owner',
    jti:'test',iat,exp:iat+600,...changes
  }).setProtectedHeader({typ:'JWT',alg:'RS256',kid:'test'}).sign(privateKey),'owner',async()=>publicKey)
  assert.equal(await verify(),200)
  for (const claims of [{uid:undefined,azp:undefined,scope:undefined},{uid:undefined},{azp:'other'},
    {iss:'other'},{aud:'other'},{exp:iat-1},{nbf:iat+60},{act:{sub:'other'}}])
    assert.equal(await verify(claims),401)
  for (const claims of [{sub:'other'},{scope:'openid'}]) assert.equal(await verify(claims),403)
})

import { createRemoteJWKSet, customFetch, exportJWK } from 'jose'
test('T04 JWKS cache, key rollover and rejection after key removal', async () => {
  const first = await generateKeyPair('RS256')
  const second = await generateKeyPair('RS256')
  const jwk = async (pair: typeof first, kid: string) =>
    ({...await exportJWK(pair.publicKey), kid, alg:'RS256', use:'sig'})
  let published = [await jwk(first,'a')]
  let calls = 0
  const keys = createRemoteJWKSet(new URL('https://issuer.invalid/jwks'),{
    [customFetch]: async () => {
      calls++
      return Response.json({keys:published})
    }
  })
  const sign = (pair: typeof first, kid:string) => new SignJWT({
    iss:issuer,aud:resource,azp:resource,uid:'access',scope:access,sub:'owner',jti:'test'
  }).setIssuedAt().setExpirationTime('5m').setProtectedHeader({typ:'JWT',alg:'RS256',kid}).sign(pair.privateKey)
  const old = await sign(first,'a')
  const fresh = await sign(second,'b')
  const check = (token:string) => authorize(token,'owner',keys)
  assert.equal(await check(old),200)
  published = [await jwk(second,'b')]
  // Local verification still trusts the old cached key during cooldown.
  assert.equal(await check(old),200)
  assert.equal(await check(fresh),401)
  assert.equal(calls,1)
  await keys.reload()
  assert.equal(await check(fresh),200)
  assert.equal(await check(old),401)
  assert.equal(calls,2)
})
