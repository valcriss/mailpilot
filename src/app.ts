import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import Fastify from "fastify";
import type { JWTVerifyGetKey } from "jose";
import type { Configuration } from "openid-client";
import { type AccountServices, registerAccounts } from "./api/accounts.js";
import { registerUi } from "./api/ui.js";
import { authorize } from "./auth/access.js";
import { registerAdmin } from "./auth/admin.js";
import type { Config } from "./config/runtime.js";

const metadata = "/.well-known/oauth-protected-resource";
export function createApp(
	config: Config,
	keys: JWTVerifyGetKey,
	client?: Configuration,
	now: () => number = Date.now,
	accountServices?: AccountServices,
) {
	const app = Fastify({
		trustProxy: config.trustProxy,
		logger: false,
		bodyLimit: 65536,
		// Unknown or mistyped fields are refused, never silently dropped or cast.
		ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
		requestTimeout: 15000,
	});
	let guard: ReturnType<typeof registerAdmin> | undefined;
	const allowed = new Set([
		config.base,
		"https://chatgpt.com",
		"https://claude.ai",
		"https://claude.com",
	]);
	const challenge = `Bearer resource_metadata="${config.base + metadata}/mcp", scope="${config.scope} offline_access"`;
	app.addHook("onRequest", async (req, reply) => {
		reply.header("Cache-Control", "no-store");
		const path = req.routeOptions.url;
		if (path === "/health" || path === metadata || path === `${metadata}/mcp`)
			return;
		if (path !== "/mcp") {
			if (!guard) return reply.code(401).send();
			return guard(req, reply);
		}
		if (req.headers.origin && !allowed.has(req.headers.origin))
			return reply.code(403).send();
		if (req.url !== "/mcp") return reply.code(400).send();
		const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
		if (!token)
			return reply.header("WWW-Authenticate", challenge).code(401).send();
		const access = await authorize(config, keys, token);
		if (access === "granted") return;
		if (access === "unavailable")
			return reply.header("Retry-After", "30").code(503).send();
		// No challenge for a foreign subject: signing in again would not help.
		if (access === "forbidden") return reply.code(403).send();
		return reply
			.header("WWW-Authenticate", `${challenge}, error="${access}"`)
			.code(access === "invalid_token" ? 401 : 403)
			.send();
	});
	app.get("/health", async () => ({ status: "ok" }));
	for (const path of [metadata, `${metadata}/mcp`]) {
		app.get(path, async () => ({
			resource: config.resource,
			authorization_servers: [config.issuer],
			scopes_supported: [config.scope, "offline_access", "openid"],
			bearer_methods_supported: ["header"],
		}));
	}
	app.all("/mcp", async (req, reply) => {
		if (req.method !== "POST")
			return reply.header("Allow", "POST").code(405).send();
		const server = new McpServer({ name: "mailpilot", version: "0.1.0-dev" });
		server.registerTool(
			"ping",
			{
				description: "Vérifie la connexion sans accéder aux mails.",
				annotations: {
					readOnlyHint: true,
					destructiveHint: false,
					idempotentHint: true,
					openWorldHint: false,
				},
			},
			() => ({ content: [{ type: "text", text: "pong" }] }),
		);
		const transport = new StreamableHTTPServerTransport({
			enableJsonResponse: true,
		});
		await server.connect(transport);
		reply.hijack();
		reply.raw.setHeader("Cache-Control", "no-store");
		reply.raw.once("close", () => void server.close());
		try {
			await transport.handleRequest(req.raw, reply.raw, req.body);
		} catch {
			if (!reply.raw.headersSent) reply.raw.writeHead(500);
			reply.raw.end();
		}
	});
	if (client) {
		guard = registerAdmin(app, config, client, now);
		if (!registerUi(app))
			app.get("/admin", async (_req, reply) =>
				reply.redirect("/api/admin/me", 303),
			);
		// Account routes exist only behind the administrator guard.
		if (accountServices) registerAccounts(app, accountServices, now);
	}
	return app;
}
