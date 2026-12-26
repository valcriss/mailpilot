import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createApp } from "../src/app.js";
import { discoverAdmin } from "../src/auth/oidc.js";
import { loadConfig } from "../src/config/runtime.js";
import { setup } from "./fixture.js";

async function fixture(t: TestContext, discovery = {}) {
	const { env, secret } = setup(t);
	const c = loadConfig({
		...env,
		ADMIN_OWNER_SUBJECT: "admin-owner",
		ADMIN_SESSION_IDLE_SEC: "60",
		ADMIN_SESSION_MAX_SEC: "100",
	});
	const { issuer, clientId, subject } = c.admin;
	const keys = await generateKeyPair("RS256");
	const jwk = {
		...(await exportJWK(keys.publicKey)),
		kid: "fixture",
		alg: "RS256",
		use: "sig",
	};
	const doc = {
		issuer,
		authorization_endpoint: `${issuer}authorize`,
		token_endpoint: `${issuer}token`,
		jwks_uri: `${issuer}jwks`,
		end_session_endpoint: `${issuer}end`,
		code_challenge_methods_supported: ["S256"],
		id_token_signing_alg_values_supported: ["RS256"],
		...discovery,
	};
	let clock = Date.now();
	let exchanges = 0;
	let overrides = {};
	let signingKey = keys.privateKey;
	let params = new URLSearchParams();
	const client = await discoverAdmin(c, async (url, options) => {
		if (url === `${issuer}.well-known/openid-configuration`)
			return Response.json(doc);
		if (url === doc.jwks_uri) return Response.json({ keys: [jwk] });
		assert.equal(url, doc.token_endpoint);
		exchanges++;
		const auth = new Headers(options.headers).get("authorization");
		assert(
			auth ===
				`Basic ${Buffer.from([clientId, secret].join(":")).toString("base64")}`,
		);
		const body = new URLSearchParams(String(options.body));
		assert.equal(body.get("redirect_uri"), c.admin.callback);
		assert.equal(body.get("grant_type"), "authorization_code");
		const verifier = body.get("code_verifier");
		assert(verifier);
		assert.equal(
			createHash("sha256").update(verifier).digest("base64url"),
			params.get("code_challenge"),
		);
		const jwt = await new SignJWT({
			iss: issuer,
			aud: clientId,
			sub: subject,
			nonce: params.get("nonce"),
			iat: Math.floor(Date.now() / 1000),
			exp: Math.floor(Date.now() / 1000) + 300,
			...overrides,
		})
			.setProtectedHeader({ alg: "RS256", kid: "fixture" })
			.sign(signingKey);
		return Response.json({
			token_type: "Bearer",
			id_token: jwt,
			access_token: randomBytes(32).toString("hex"),
		});
	});
	const app = createApp(
		c,
		async () => keys.publicKey,
		client,
		() => clock,
	);
	app.patch("/api/admin/probe", async () => ({ ok: true }));
	t.after(() => app.close());
	async function start() {
		const login = await app.inject({
			url: "/auth/login?returnTo=https://other.invalid",
			headers: { host: "other.invalid", "x-forwarded-host": "other.invalid" },
		});
		assert.equal(login.statusCode, 303);
		const location = new URL(String(login.headers.location));
		assert.equal(location.origin, new URL(issuer).origin);
		params = location.searchParams;
		assert.equal(params.get("redirect_uri"), c.admin.callback);
		assert.equal(params.get("scope"), "openid");
		assert.equal(params.get("code_challenge_method"), "S256");
		assert(params.get("nonce") && params.get("state"));
		const flow = login.cookies.find((x) => x.name === "__Host-mp-flow");
		assert(flow?.secure && flow.httpOnly);
		return {
			cookie: `${flow.name}=${flow.value}`,
			url: `/auth/callback?code=fixture&state=${params.get("state")}`,
		};
	}
	async function finish(prior = "") {
		const { url, cookie } = await start();
		return app.inject({
			url,
			headers: { cookie: prior ? `${cookie}; ${prior}` : cookie },
		});
	}
	async function login(prior = "") {
		const response = await finish(prior);
		assert.equal(response.statusCode, 303);
		assert.equal(response.headers.location, "/admin");
		const session = response.cookies.find(
			(x) => x.name === "__Host-mp-session",
		);
		assert(session?.secure && session.httpOnly);
		assert.equal(session.domain, undefined);
		assert.equal(session.path, "/");
		assert.equal(session.sameSite, "Lax");
		assert.equal(session.maxAge, 100);
		assert.match(session.value, /^[A-Za-z0-9_-]{43}$/);
		return `${session.name}=${session.value}`;
	}
	const get = (cookie: string, url = "/api/admin/me") =>
		app.inject({ url, headers: { cookie } });
	return {
		app,
		c,
		start,
		finish,
		login,
		get,
		advance: (seconds: number) => {
			clock += seconds * 1000;
		},
		count: () => exchanges,
		claims: (value: object) => {
			overrides = value;
		},
		wrongKey: async () => {
			signingKey = (await generateKeyPair("RS256")).privateKey;
		},
	};
}

test("T07 OIDC lié au navigateur, state, PKCE et usage unique", async (t) => {
	const f = await fixture(t);
	const { url, cookie } = await f.start();
	assert.equal((await f.get("", url)).statusCode, 400);
	assert.equal((await f.get(cookie, `${url}x`)).statusCode, 400);
	assert.equal((await f.get(cookie, `${url}&state=other`)).statusCode, 400);
	assert.equal(f.count(), 0);
	const results = await Promise.all([f.get(cookie, url), f.get(cookie, url)]);
	assert.deepEqual(results.map((r) => r.statusCode).sort(), [303, 400]);
	assert.equal(f.count(), 1);
	const stale = await f.start();
	f.advance(300);
	assert.equal((await f.get(stale.cookie, stale.url)).statusCode, 400);
});
test("T07 rejet des identités, nonce, audience, expiration et signature incorrects", async (t) => {
	const f = await fixture(t);
	for (const change of [
		{ sub: f.c.owner },
		{ iss: f.c.issuer },
		{ nonce: "other" },
		{ aud: "other" },
		{ azp: "other" },
		{ exp: 1 },
	]) {
		f.claims(change);
		const result = await f.finish();
		assert([401, 403].includes(result.statusCode));
		assert(!result.cookies.some((c) => c.name === "__Host-mp-session"));
	}
	f.claims({});
	await f.wrongKey();
	assert.equal((await f.finish()).statusCode, 401);
});
test("T07 sessions opaques, renouvellement à la connexion, inactivité et durée maximale", async (t) => {
	const f = await fixture(t);
	const first = await f.login();
	const second = await f.login(first);
	assert.notEqual(first, second);
	assert.equal((await f.get(first)).statusCode, 401);
	const me = await f.get(second);
	assert.equal(me.headers["cache-control"], "no-store");
	assert.deepEqual(me.json(), { authenticated: true, role: "owner" });
	f.advance(50);
	assert.equal((await f.get(second)).statusCode, 200);
	f.advance(50);
	assert.equal((await f.get(second)).statusCode, 401);
	const idle = await f.login();
	f.advance(60);
	assert.equal((await f.get(idle)).statusCode, 401);
});
test("T07 CSRF et origine obligatoires sur toutes les mutations, logout local et IdP", async (t) => {
	const f = await fixture(t);
	const cookie = await f.login();
	const csrf = (await f.get(cookie, "/api/admin/csrf")).json().csrfToken;
	assert(csrf);
	const valid = { origin: f.c.base, "x-csrf-token": csrf };
	for (const headers of [
		{},
		{ origin: f.c.base },
		{ "x-csrf-token": csrf },
		{ ...valid, origin: "https://other.invalid" },
		{ ...valid, "x-csrf-token": "x".repeat(43) },
		{ ...valid, "sec-fetch-site": "cross-site" },
	]) {
		for (const [method, url] of [
			["PATCH", "/api/admin/probe"],
			["POST", "/auth/logout"],
		] as const) {
			const r = await f.app.inject({
				url,
				method,
				headers: { cookie, ...headers },
			});
			assert.equal(r.statusCode, 403);
		}
	}
	assert.equal(
		(
			await f.app.inject({
				url: "/api/admin/probe",
				method: "PATCH",
				headers: { cookie, ...valid },
			})
		).statusCode,
		200,
	);
	const logout = await f.app.inject({
		url: "/auth/logout",
		method: "POST",
		headers: { cookie, ...valid },
	});
	assert.equal(logout.statusCode, 303);
	assert.equal(
		logout.headers.location,
		`${f.c.admin.issuer}end?client_id=admin`,
	);
	assert(
		logout.cookies.some(
			(x) => x.name === "__Host-mp-session" && x.maxAge === 0,
		),
	);
	assert.equal((await f.get(cookie)).statusCode, 401);
});
test("T08 séparation des identités MCP/admin et refus des en-têtes forgés", async (t) => {
	const f = await fixture(t);
	for (const url of ["/admin", "/api/admin/me", "/api/admin/csrf"]) {
		const r = await f.app.inject({
			url,
			headers: {
				"x-authentik-username": "admin-owner",
				authorization: "Bearer bogus",
			},
		});
		assert.equal(r.statusCode, 401);
	}
	assert.equal((await f.get(await f.login(), "/mcp")).statusCode, 401);
});
test("T07 métadonnées OIDC incompatibles refusées avant échange", async (t) => {
	await assert.rejects(
		fixture(t, { token_endpoint: "https://other.invalid/token" }),
	);
	await assert.rejects(
		fixture(t, { code_challenge_methods_supported: ["plain"] }),
	);
});
test("T07 CSRF lié à la session et déconnexion JSON sans redirection automatique", async (t) => {
	const f = await fixture(t);
	const first = await f.login();
	const second = await f.login();
	const csrf = (await f.get(first, "/api/admin/csrf")).json().csrfToken;
	const logout = (cookie: string) =>
		f.app.inject({
			url: "/auth/logout",
			method: "POST",
			headers: {
				origin: f.c.base,
				"x-csrf-token": csrf,
				cookie,
				accept: "application/json",
			},
		});
	assert.equal((await logout(second)).statusCode, 403);
	const result = await logout(first);
	assert.equal(result.statusCode, 200);
	assert.equal(result.headers.location, undefined);
	assert.deepEqual(result.json(), {
		logoutUrl: `${f.c.admin.issuer}end?client_id=admin`,
	});
	assert.equal((await f.get(first)).statusCode, 401);
	assert.equal((await f.get(second)).statusCode, 200);
});
test("T07 déconnexion locale quand le fournisseur ne publie pas de logout", async (t) => {
	const f = await fixture(t, { end_session_endpoint: undefined });
	const cookie = await f.login();
	const csrf = (await f.get(cookie, "/api/admin/csrf")).json().csrfToken;
	const result = await f.app.inject({
		url: "/auth/logout",
		method: "POST",
		headers: { origin: f.c.base, "x-csrf-token": csrf, cookie },
	});
	assert.equal(result.statusCode, 204);
	assert.equal((await f.get(cookie)).statusCode, 401);
});
