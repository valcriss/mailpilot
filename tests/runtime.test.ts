import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { generateKeyPair, SignJWT } from "jose";
import { createApp } from "../src/app.js";
import { ConfigurationError, loadConfig } from "../src/config/runtime.js";

function setup(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "mailpilot-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const key = randomBytes(32).toString("base64");
	const secret = randomBytes(24).toString("hex");
	const env = {
		PUBLIC_BASE_URL: "https://mail.invalid",
		OAUTH_ISSUER: "https://issuer.invalid/mcp/",
		OAUTH_AUDIENCE: "https://mail.invalid/mcp",
		OWNER_SUBJECT: "owner",
		ADMIN_OIDC_ISSUER: "https://issuer.invalid/admin/",
		ADMIN_OIDC_CLIENT_ID: "admin",
		ADMIN_OIDC_CLIENT_SECRET_FILE: join(dir, "admin"),
		MASTER_KEY_FILE: join(dir, "master"),
	};
	writeFileSync(env.ADMIN_OIDC_CLIENT_SECRET_FILE, secret);
	writeFileSync(env.MASTER_KEY_FILE, `${key}\n`);
	return { env, key, secret };
}
test("MP-006 configuration, secrets et émetteurs distincts", (t) => {
	const { env, key, secret } = setup(t);
	const c = loadConfig(env);
	assert.equal(c.trustProxy, false);
	assert.equal(c.admin.callback, "https://mail.invalid/auth/callback");
	assert.notEqual(c.issuer, c.admin.issuer);
	assert.equal(c.secrets().key.toString("base64"), key);
	assert.equal(c.secrets().secret, secret);
	assert(!JSON.stringify(c).includes(secret));
	assert.equal(
		loadConfig({
			...env,
			MASTER_KEY_FILE: undefined,
			MASTER_KEY: key,
			TRUST_PROXY: "10.2.0.4/32",
		}).trustProxy,
		"10.2.0.4/32",
	);
});
test("T38 configuration ambiguë ou invalide refusée", (t) => {
	const { env, key } = setup(t);
	for (const change of [
		{ MASTER_KEY: key },
		{ MASTER_KEY_FILE: undefined },
		{ MASTER_KEY_FILE: undefined, MASTER_KEY: `${key}=` },
		{
			MASTER_KEY_FILE: undefined,
			MASTER_KEY: randomBytes(31).toString("base64"),
		},
		{ ADMIN_OIDC_CLIENT_SECRET_FILE: "relative" },
		{ PORT: "0" },
		{ PORT: "65536" },
		{ ADMIN_SESSION_IDLE_SEC: "30000" },
		{ TRUST_PROXY: "true" },
		{ TRUST_PROXY: "0.0.0.0/0" },
		{ TRUST_PROXY: "::/0" },
		{ TRUST_PROXY: "loopback" },
		{ PUBLIC_BASE_URL: "http://mail.invalid" },
		{ OAUTH_ISSUER: "https://user@issuer.invalid/" },
		{ OAUTH_AUDIENCE: "https://other.invalid/mcp" },
		{ OWNER_SUBJECT: "" },
		{ ADMIN_OIDC_ISSUER: undefined },
		{ ALLOW_PRIVATE_MAIL_ENDPOINTS: "true" },
	]) {
		assert.throws(() => loadConfig({ ...env, ...change }), ConfigurationError);
	}
});
async function fixture(t: TestContext) {
	const c = loadConfig({ ...setup(t).env, TRUST_PROXY: "127.0.0.1" });
	const { privateKey, publicKey } = await generateKeyPair("RS256");
	const app = createApp(c, async () => publicKey);
	t.after(() => app.close());
	const sign = (changes = {}) =>
		new SignJWT({
			iss: c.issuer,
			aud: c.resource,
			azp: c.resource,
			sub: c.owner,
			scope: c.scope,
			uid: "access",
			jti: "test",
			...changes,
		})
			.setIssuedAt()
			.setExpirationTime("5m")
			.setProtectedHeader({ kid: "fixture", alg: "RS256", typ: "JWT" })
			.sign(privateKey);
	return { app, c, sign };
}
test("T01/T08 découverte canonique et identité forgée", async (t) => {
	const { app, c } = await fixture(t);
	const headers = {
		host: "foreign.invalid",
		"x-forwarded-host": "foreign.invalid",
		"x-authentik-username": c.owner,
	};
	const path = "/.well-known/oauth-protected-resource/mcp";
	const response = await app.inject({ url: path, headers });
	assert.equal(response.json().resource, c.resource);
	assert.deepEqual(response.json().authorization_servers, [c.issuer]);
	const challenge = await app.inject({ url: "/mcp", method: "POST", headers });
	assert.equal(challenge.statusCode, 401);
	assert(String(challenge.headers["www-authenticate"]).includes(c.base + path));
	for (const url of ["/admin", "/api/admin/accounts"])
		assert.equal((await app.inject({ url, headers })).statusCode, 401);
	assert.equal((await app.inject("/health")).statusCode, 200);
});
test("T03 garde appliqué avant tools/list", async (t) => {
	const { app, sign, c } = await fixture(t);
	const call = (token: string, origin = c.base) =>
		app.inject({
			url: "/mcp",
			method: "POST",
			headers: { authorization: `Bearer ${token}`, origin },
			payload: { jsonrpc: "2.0", method: "tools/list", id: 1 },
		});
	for (const change of [
		{ iss: c.admin.issuer },
		{ aud: "foreign" },
		{ uid: undefined, scope: undefined, azp: undefined },
		{ azp: "other" },
		{ nbf: 9999999999 },
	]) {
		assert.equal((await call(await sign(change))).statusCode, 401);
	}
	for (const change of [{ scope: "mailpilot:access-extra" }, { sub: "other" }])
		assert.equal((await call(await sign(change))).statusCode, 403);
	assert.equal(
		(await call(await sign(), "https://foreign.invalid")).statusCode,
		403,
	);
});
test("T02 client officiel vers Fastify, liste et ping", async (t) => {
	const { app, sign } = await fixture(t);
	const base = await app.listen({ host: "127.0.0.1", port: 0 });
	const client = new Client({ name: "test", version: "1" });
	try {
		await client.connect(
			new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
				requestInit: { headers: { Authorization: `Bearer ${await sign()}` } },
			}),
		);
		assert.deepEqual(
			(await client.listTools()).tools.map((x) => x.name),
			["ping"],
		);
		assert.deepEqual((await client.callTool({ name: "ping" })).content, [
			{ type: "text", text: "pong" },
		]);
	} finally {
		await client.close();
	}
});
