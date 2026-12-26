import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { Config } from "../config/runtime.js";

export async function discoverKeys(issuer: string) {
	const prefix = issuer.endsWith("/") ? issuer : `${issuer}/`;
	const response = await fetch(`${prefix}.well-known/openid-configuration`, {
		redirect: "error",
		signal: AbortSignal.timeout(5000),
	});
	if (!response.ok) throw Error("OIDC discovery failed");
	const doc = (await response.json()) as {
		issuer?: unknown;
		jwks_uri?: unknown;
	};
	if (doc.issuer !== issuer || typeof doc.jwks_uri !== "string")
		throw Error("Unexpected issuer");
	const uri = new URL(doc.jwks_uri);
	if (
		uri.origin !== new URL(issuer).origin ||
		uri.username ||
		uri.password ||
		uri.hash
	)
		throw Error("Invalid JWKS origin");
	const keys = createRemoteJWKSet(uri, {
		timeoutDuration: 4000,
		cacheMaxAge: 300000,
	});
	await keys.reload();
	return keys;
}

// Authentik profile verified in J0. ID-token claim mappings must remain disabled.
export async function authorize(
	config: Config,
	keys: JWTVerifyGetKey,
	token: string,
) {
	try {
		const { payload: p, protectedHeader: h } = await jwtVerify(token, keys, {
			issuer: config.issuer,
			audience: config.resource,
			algorithms: ["RS256"],
			typ: "JWT",
			requiredClaims: ["exp", "iat", "sub", "jti"],
			maxTokenAge: 600,
		});
		if (
			!h.kid ||
			h.jku ||
			h.x5u ||
			p.aud !== config.resource ||
			p.azp !== config.resource ||
			typeof p.uid !== "string" ||
			!p.uid ||
			typeof p.exp !== "number" ||
			typeof p.iat !== "number" ||
			p.exp - p.iat > 601 ||
			p.act ||
			p.cnf
		)
			return 401;
		if (
			p.sub !== config.owner ||
			typeof p.scope !== "string" ||
			!p.scope.split(" ").includes(config.scope)
		)
			return 403;
		return 200;
	} catch {
		return 401;
	}
}
