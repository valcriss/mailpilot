import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import {
	discoverOAuthProtectedResourceMetadata,
	extractWWWAuthenticateParams,
} from "@modelcontextprotocol/sdk/client/auth.js";
import {
	exportJWK,
	generateKeyPair,
	type JWTHeaderParameters,
	SignJWT,
} from "jose";
import { createApp } from "../src/app.js";
import { discoverKeys } from "../src/auth/access.js";
import { loadConfig } from "../src/config/runtime.js";
import { setup } from "./fixture.js";

async function signingKey(kid: string) {
	const { privateKey, publicKey } = await generateKeyPair("RS256");
	const jwk = {
		...(await exportJWK(publicKey)),
		kid,
		alg: "RS256",
		use: "sig",
	};
	return { kid, privateKey, jwk };
}

// Loopback identity provider, read by the same discovery and cache as production.
async function fixture(t: TestContext) {
	t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
	const first = await signingKey("first");
	const idp = { keys: [first.jwk], down: false, fetches: 0 };
	let issuer = "";
	const server = createServer((req, res) => {
		res.setHeader("Connection", "close");
		if (req.url === "/jwks") {
			idp.fetches++;
			if (idp.down) return void res.writeHead(500).end();
			return void res.end(JSON.stringify({ keys: idp.keys }));
		}
		res.end(JSON.stringify({ issuer, jwks_uri: `${issuer}jwks` }));
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	t.after(() => server.close());
	issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
	const c = { ...loadConfig(setup(t).env), issuer };
	const app = createApp(c, await discoverKeys(issuer));
	t.after(() => app.close());
	const now = () => Math.floor(Date.now() / 1000);
	const sign = (
		claims: Record<string, unknown> = {},
		key: { kid: string; privateKey: CryptoKey | Uint8Array } = first,
		header: Partial<JWTHeaderParameters> = {},
	) =>
		new SignJWT({
			iss: issuer,
			aud: c.resource,
			azp: c.resource,
			sub: c.owner,
			scope: c.scope,
			uid: "access",
			jti: "test",
			iat: now(),
			exp: now() + 300,
			...claims,
		})
			.setProtectedHeader({ kid: key.kid, alg: "RS256", typ: "JWT", ...header })
			.sign(key.privateKey);
	const call = (token?: string) =>
		app.inject({
			url: "/mcp",
			method: "POST",
			headers: {
				accept: "application/json, text/event-stream",
				...(token && { authorization: `Bearer ${token}` }),
			},
			payload: { jsonrpc: "2.0", method: "tools/list", id: 1 },
		});
	return { app, c, idp, first, sign, call, now };
}

test("T01 redécouverte des métadonnées depuis le challenge", async (t) => {
	const { app, c, call } = await fixture(t);
	const response = await call();
	assert.equal(response.statusCode, 401);
	const { resourceMetadataUrl, scope, error } = extractWWWAuthenticateParams(
		new Response(null, {
			headers: {
				"WWW-Authenticate": String(response.headers["www-authenticate"]),
			},
		}),
	);
	assert.equal(error, undefined);
	assert.equal(scope, `${c.scope} offline_access`);
	const found = await discoverOAuthProtectedResourceMetadata(
		c.resource,
		{ ...(resourceMetadataUrl && { resourceMetadataUrl }) },
		async (url) => {
			const served = await app.inject(new URL(url).pathname);
			return new Response(served.body, {
				status: served.statusCode,
				headers: { "Content-Type": "application/json" },
			});
		},
	);
	assert.equal(found.resource, c.resource);
	assert.deepEqual(found.authorization_servers, [c.issuer]);
});

test("T03 jetons invalides signalés invalid_token sans données", async (t) => {
	const { c, first, sign, call, now } = await fixture(t);
	assert.equal((await call(await sign())).statusCode, 200);
	const foreign = await signingKey("first");
	const secret = { kid: "first", privateKey: new Uint8Array(32) };
	const tokens = [
		"malformed",
		await sign({ iat: now() - 400, exp: now() - 1 }),
		await sign({ iat: now() - 601 }),
		await sign({ exp: now() + 700 }),
		await sign({ exp: undefined }),
		await sign({ jti: undefined }),
		await sign({ aud: [c.resource, "other"] }),
		await sign({ act: { sub: "other" } }),
		await sign({ cnf: { jkt: "other" } }),
		// ID token from the same provider and audience: no access-token claims.
		await sign({ uid: undefined, scope: undefined, azp: undefined }),
		await sign({}, foreign),
		await sign({}, secret, { alg: "HS256" }),
		await sign({}, first, { typ: "at+jwt" }),
		await sign({}, first, { kid: undefined as unknown as string }),
		await sign({}, first, { jku: "https://foreign.invalid/jwks" }),
		await sign({}, first, { x5u: "https://foreign.invalid/cert" }),
	];
	for (const [index, token] of tokens.entries()) {
		const response = await call(token);
		assert.equal(response.statusCode, 401, `jeton ${index}`);
		assert.match(
			String(response.headers["www-authenticate"]),
			/resource_metadata=.*error="invalid_token"/,
		);
		assert.equal(response.body, "");
	}
});

test("T03 scope insuffisant et sujet étranger renvoient 403 distincts", async (t) => {
	const { sign, call } = await fixture(t);
	const narrow = await call(await sign({ scope: "openid" }));
	assert.equal(narrow.statusCode, 403);
	assert.match(
		String(narrow.headers["www-authenticate"]),
		/scope="mailpilot:access offline_access", error="insufficient_scope"/,
	);
	const other = await call(await sign({ sub: "other", scope: "openid" }));
	assert.equal(other.statusCode, 403);
	assert.equal(other.headers["www-authenticate"], undefined);
	assert.equal(narrow.body + other.body, "");
});

test("T04 rotation, retrait de clé et expiration", async (t) => {
	const { idp, sign, call } = await fixture(t);
	const old = await sign();
	const second = await signingKey("second");
	const rotated = await sign({}, second);
	idp.keys = [second.jwk];
	// Cooldown: an unknown kid cannot force a refetch on every request.
	assert.equal((await call(rotated)).statusCode, 401);
	assert.equal((await call(old)).statusCode, 200);
	assert.equal(idp.fetches, 1);
	t.mock.timers.tick(30_001);
	assert.equal((await call(rotated)).statusCode, 200);
	assert.equal((await call(old)).statusCode, 401);
	assert.equal(idp.fetches, 2);
	t.mock.timers.tick(270_000);
	assert.equal((await call(rotated)).statusCode, 401);
});

test("T04 JWKS indisponible : refus 503 après le cache puis reprise", async (t) => {
	const { idp, sign, call } = await fixture(t);
	idp.down = true;
	assert.equal((await call(await sign())).statusCode, 200);
	t.mock.timers.tick(300_001);
	const refused = await call(await sign());
	assert.equal(refused.statusCode, 503);
	assert.equal(refused.headers["retry-after"], "30");
	assert.equal(refused.headers["www-authenticate"], undefined);
	assert.equal(refused.body, "");
	idp.down = false;
	assert.equal((await call(await sign())).statusCode, 200);
});
