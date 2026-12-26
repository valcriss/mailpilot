import { jwtVerify, type JWTVerifyGetKey } from 'jose'

function endpoint(name: string, suffix: string, fixture: string) {
  const value = process.env[name] ?? fixture
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.href !== value || !url.pathname.endsWith(suffix)) throw Error('Invalid ' + name)
  return value
}
export const resource = endpoint('MCP_RESOURCE', '/mcp', 'https://resource.invalid/mcp')
export const issuer = endpoint('OAUTH_ISSUER', '/', 'https://issuer.invalid/')
export const scope = 'mailpilot:access'

// Authentik 2026.11 adds uid, azp and scope only to the access token
// with this provider's ID-token claim mappings disabled.
export async function authorize(token: string, owner: string, keys: JWTVerifyGetKey) {
  try {
    const {payload:p, protectedHeader:h} = await jwtVerify(token, keys, {
      issuer, audience:resource, algorithms:['RS256'], typ:'JWT',
      requiredClaims:['exp','iat','sub','jti'], maxTokenAge:600
    })
    if (!h.kid || h.jku || h.x5u || p.aud !== resource || p.azp !== resource ||
        typeof p.uid !== 'string' || !p.uid || p.exp! - p.iat! > 601 || p.act || p.cnf) return 401
    if (p.sub !== owner || typeof p.scope !== 'string' || !p.scope.split(' ').includes(scope)) return 403
    return 200
  } catch { return 401 }
}
