import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import type { AccountServices } from "../src/api/accounts.js";
import { createApp } from "../src/app.js";
import { discoverAdmin } from "../src/auth/oidc.js";
import { loadConfig } from "../src/config/runtime.js";
import { createEgress } from "../src/net/egress.js";
import { openStore } from "../src/storage/database.js";
import { setup } from "./fixture.js";

async function fixture(
	t: TestContext,
	discovery = {},
	services?: AccountServices,
) {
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
		services,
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
	const expired = await f.get(stale.cookie, stale.url);
	assert.equal(expired.statusCode, 400);
	assert.match(expired.body, /href="\/auth\/login"/);
	assert(!expired.body.includes("fixture"));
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
	const forged = { "x-authentik-username": "admin-owner" };
	const page = await f.app.inject({ url: "/admin", headers: forged });
	assert.equal(page.headers.location, "/auth/login");
	for (const url of ["/api/admin/me", "/api/admin/csrf"]) {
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

async function accountsFixture(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "mailpilot-api-"));
	const store = await openStore(dir, randomBytes(32));
	t.after(() => {
		store.close();
		rmSync(dir, { recursive: true, force: true });
	});
	const used: string[] = [];
	const probe = async (
		target: { address: string },
		auth: { user: string; pass: string },
	) => {
		used.push(`${target.address} ${auth.pass}`);
		return "ok" as const;
	};
	const f = await fixture(
		t,
		{},
		{
			repository: store.accounts,
			egress: createEgress([], async (host) => [
				{ address: host === "internal.example.org" ? "10.0.0.1" : "8.8.8.8" },
			]),
			probes: { imap: probe, smtp: probe },
		},
	);
	const session = await f.login();
	const csrf = (await f.get(session, "/api/admin/csrf")).json().csrfToken;
	const send = (
		method: "POST" | "PATCH" | "DELETE",
		url: string,
		payload?: object,
	) =>
		f.app.inject({
			method,
			url,
			headers: { cookie: session, origin: f.c.base, "x-csrf-token": csrf },
			...(payload && { payload }),
		});
	return { ...f, store, used, session, send };
}
const endpoint = (host: string, port: number) => ({
	host,
	port,
	mode: "tls",
	username: "user@example.org",
});
const draft = {
	label: "Perso",
	email: "user@example.org",
	provider: "custom",
	enabled: true,
	imap: endpoint("imap.example.org", 993),
	smtp: endpoint("smtp.example.org", 465),
	imapPassword: "fixture-imap",
	smtpPassword: "fixture-smtp",
};
const url = "/api/admin/accounts";

test("MP-013 interface servie au seul propriétaire, sans accès au disque", async (t) => {
	const f = await accountsFixture(t);
	const anonymous = await f.app.inject("/admin");
	assert.equal(anonymous.statusCode, 303);
	assert.equal(anonymous.headers.location, "/auth/login");
	const page = await f.get(f.session, "/admin");
	assert.equal(page.statusCode, 200);
	assert.match(String(page.headers["content-type"]), /^text\/html/);
	assert.match(
		String(page.headers["content-security-policy"]),
		/script-src 'self';/,
	);
	const assets = [
		...page.body.matchAll(/(?:src|href)="(\/admin\/assets\/[^"]+)"/g),
	];
	assert(assets.length >= 2);
	for (const [, url = ""] of assets) {
		assert.equal((await f.get(f.session, url)).statusCode, 200);
		assert.equal((await f.app.inject(url)).statusCode, 401);
	}
	for (const name of ["..%2F..%2Fpackage.json", "%2e%2e", "missing.js"])
		assert.notEqual(
			(await f.get(f.session, `/admin/assets/${name}`)).statusCode,
			200,
		);
});

test("T09 comptes : cycle complet sans restituer de secret", async (t) => {
	const f = await accountsFixture(t);
	const created = await f.send("POST", url, draft);
	assert.equal(created.statusCode, 201);
	const { id, generation } = created.json();
	const list = await f.get(f.session, url);
	const detail = await f.get(f.session, `${url}/${id}`);
	for (const body of [created.body, list.body, detail.body])
		assert(!body.includes("fixture-"));
	assert.equal((await f.send("POST", url, draft)).statusCode, 409);

	const tested = await f.send("POST", `${url}/${id}/test`);
	assert.deepEqual(tested.json(), { imap: "ok", smtp: "ok" });
	assert.deepEqual(f.used.sort(), [
		"8.8.8.8 fixture-imap",
		"8.8.8.8 fixture-smtp",
	]);
	const after = (await f.get(f.session, `${url}/${id}`)).json();
	assert.equal(after.lastTest.imap.status, "ok");

	const renamed = await f.send("PATCH", `${url}/${id}`, {
		generation,
		label: "Pro",
	});
	assert.equal(renamed.json().label, "Pro");
	assert.equal(renamed.json().lastTest.imap, null);
	assert.equal(
		(await f.send("PATCH", `${url}/${id}`, { generation, label: "x" }))
			.statusCode,
		409,
	);
	const moved = { generation: 2, imap: endpoint("other.example.org", 993) };
	const refused = await f.send("PATCH", `${url}/${id}`, moved);
	assert.deepEqual(refused.json(), { error: "password_required" });
	assert.equal(
		(await f.send("PATCH", `${url}/${id}`, { ...moved, imapPassword: "next" }))
			.statusCode,
		200,
	);
	assert.equal((await f.send("DELETE", `${url}/${id}`)).statusCode, 204);
	assert.equal((await f.get(f.session, `${url}/${id}`)).statusCode, 404);
});

test("T10/T12 test non enregistré : preset SFR, cible interne bloquée, débit limité", async (t) => {
	const f = await accountsFixture(t);
	const [sfr] = (await f.get(f.session, "/api/admin/presets")).json();
	assert.deepEqual(
		[sfr.imap.host, sfr.imap.port, sfr.smtp.host, sfr.smtp.port],
		["imap.sfr.fr", 993, "smtp.sfr.fr", 465],
	);
	const { label, email, provider, enabled, ...unsaved } = draft;
	const blocked = await f.send("POST", `${url}/test`, {
		...unsaved,
		imap: endpoint("internal.example.org", 993),
	});
	assert.deepEqual(blocked.json(), { imap: "blocked", smtp: "ok" });
	assert.deepEqual(f.store.accounts.list(), []);
	for (let i = 1; i < 10; i++)
		assert.equal(
			(await f.send("POST", `${url}/test`, unsaved)).statusCode,
			200,
		);
	const limited = await f.send("POST", `${url}/test`, unsaved);
	assert.equal(limited.statusCode, 429);
	f.advance(61);
});

test("T09 entrées strictes et routes fermées sans session ni CSRF", async (t) => {
	const f = await accountsFixture(t);
	for (const change of [
		{ extra: true },
		{ enabled: "true" },
		{ label: " x " },
		{ email: "a@b\r\nBcc: c@d" },
		{ imapPassword: "" },
		{ imapPassword: "fixture-imap\n" },
		{ provider: "unknown" },
		{ imap: endpoint("127.1", 993) },
		{ imap: { ...endpoint("imap.example.org", 993), mode: "none" } },
	]) {
		const response = await f.send("POST", url, { ...draft, ...change });
		assert.equal(response.statusCode, 400, JSON.stringify(change));
		assert(!response.body.includes("fixture-"));
	}
	assert.equal((await f.app.inject(url)).statusCode, 401);
	const forged = await f.app.inject({
		method: "POST",
		url,
		headers: { cookie: f.session, origin: f.c.base },
		payload: draft,
	});
	assert.equal(forged.statusCode, 403);
	assert.deepEqual(f.store.accounts.list(), []);
});
