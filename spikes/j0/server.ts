import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createRemoteJWKSet } from 'jose'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { authorize, resource, issuer, scope } from './guard.js'

if (!process.env.MCP_RESOURCE || !process.env.OAUTH_ISSUER) throw Error('Missing OAuth endpoints')
const owner = readFileSync('/run/owner','utf8').trim()
if (!/^[a-f0-9]{64}$/.test(owner)) throw Error('Invalid owner configuration')
const keys = createRemoteJWKSet(new URL('jwks/',issuer), {timeoutDuration:4000,cacheMaxAge:300000})
await keys.reload()
const origin = new URL(resource).origin
const metadata = '/.well-known/oauth-protected-resource'
const challenge = `Bearer resource_metadata="${origin+metadata}/mcp", scope="${scope} offline_access"`
const server = createServer({requestTimeout:15000,headersTimeout:10000}, async (req,res) => {
  try {
    const end = (code:number) => { res.writeHead(code).end() }
    res.setHeader('Cache-Control','no-store')
    if (req.url === '/health' && req.socket.remoteAddress === '127.0.0.1') return end(204)
    if (req.headers.host !== new URL(resource).host) return end(400)
    if (req.headers.origin && ![origin,'https://chatgpt.com','https://claude.ai','https://claude.com'].includes(req.headers.origin)) return end(403)
    if ([metadata,metadata+'/mcp'].includes(req.url ?? '')) {
      if (!['GET','HEAD'].includes(req.method ?? '')) return end(405)
      res.writeHead(200,{'Content-Type':'application/json'})
      res.end(JSON.stringify({resource,authorization_servers:[issuer],scopes_supported:[scope,'offline_access','openid'],bearer_methods_supported:['header']}))
      return
    }
    if (req.url !== '/mcp') return end(404)
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1]
    const status = token ? await authorize(token,owner,keys) : 401
    if (status !== 200) {
      if (status === 401) res.setHeader('WWW-Authenticate',challenge)
      return end(status)
    }
    if (req.method !== 'POST') { res.setHeader('Allow','POST'); return end(405) }
    const mcp = new McpServer({name:'mailpilot-j0',version:'0.0.1'})
    mcp.registerTool('ping',{description:'Vérifie la connexion à MailPilot sans accéder aux e-mails.',
      annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
      () => ({content:[{type:'text',text:'pong'}]}))
    const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
    res.on('close', () => void mcp.close())
    await mcp.connect(transport)
    await transport.handleRequest(req,res)
  } catch {
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }
})
server.listen(3000,'0.0.0.0')
