import { randomBytes, timingSafeEqual } from "node:crypto";
import { fastifyCookie } from "@fastify/cookie";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import * as oidc from "openid-client";
import type { Config } from "../config/runtime.js";

const flowCookie = "__Host-mp-flow";
const sessionCookie = "__Host-mp-session";
const flowSeconds = 300;
// Hash of the one <style> React Aria injects for press handling; re-check the
// browser console when the design system is upgraded.
const pressStyle = "'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o='";
const opaque = () => randomBytes(32).toString("base64url");
function cookie(name: string, value: string, maxAge: number) {
	return fastifyCookie.serialize(name, value, {
		secure: true,
		httpOnly: true,
		path: "/",
		sameSite: "lax",
		maxAge,
	});
}
function cookies(req: FastifyRequest) {
	return fastifyCookie.parse(req.headers.cookie ?? "");
}
function matches(actual: string | undefined, expected: string) {
	if (!actual || actual.length !== expected.length) return false;
	const bytes = Buffer.from(actual);
	return (
		bytes.length === expected.length &&
		timingSafeEqual(bytes, Buffer.from(expected))
	);
}
// Static page: nothing from the callback request is echoed.
const restart = `<!doctype html><html lang="fr"><meta charset="utf-8"><title>MailPilot</title>
<h1>La connexion n’a pas abouti</h1>
<p>Elle doit être terminée en moins de cinq minutes.</p>
<p><a href="/auth/login">Recommencer</a></p>`;
const retry = (reply: FastifyReply) =>
	reply.code(400).type("text/html; charset=utf-8").send(restart);
type Flow = { state: string; nonce: string; verifier: string; expires: number };
type Session = {
	issuer: string;
	subject: string;
	expires: number;
	idleUntil: number;
	csrf: string;
};
function prune(entries: Map<string, Flow | Session>, now: number) {
	for (const [id, value] of entries) {
		if (
			value.expires <= now ||
			("idleUntil" in value && value.idleUntil <= now)
		)
			entries.delete(id);
	}
}

export function registerAdmin(
	app: FastifyInstance,
	config: Config,
	client: oidc.Configuration,
	now: () => number,
) {
	const admin = config.admin;
	app.register(fastifyCookie, { hook: false });
	const flows = new Map<string, Flow>();
	const sessions = new Map<string, Session>();
	const authenticated = new WeakMap<FastifyRequest, Session>();
	function clean() {
		const time = now();
		prune(flows, time);
		prune(sessions, time);
	}
	const timer = setInterval(clean, 60000);
	timer.unref();
	app.addHook("onClose", async () => {
		clearInterval(timer);
		flows.clear();
		sessions.clear();
	});

	app.get("/auth/login", async (req, reply) => {
		clean();
		const prior = cookies(req)[flowCookie];
		if (prior) flows.delete(prior);
		if (flows.size >= 256) return reply.code(429).send();
		const id = opaque();
		const flow = {
			state: oidc.randomState(),
			nonce: oidc.randomNonce(),
			verifier: oidc.randomPKCECodeVerifier(),
			expires: now() + flowSeconds * 1000,
		};
		flows.set(id, flow);
		const url = oidc.buildAuthorizationUrl(client, {
			response_type: "code",
			redirect_uri: admin.callback,
			scope: "openid",
			state: flow.state,
			nonce: flow.nonce,
			code_challenge_method: "S256",
			code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
		});
		return reply
			.header("Set-Cookie", cookie(flowCookie, id, flowSeconds))
			.redirect(url.href, 303);
	});

	app.get("/auth/callback", async (req, reply) => {
		const jar = cookies(req);
		const id = jar[flowCookie] ?? "";
		const flow = flows.get(id);
		const url = new URL(admin.callback);
		const separator = req.url.indexOf("?");
		if (separator !== -1) url.search = req.url.slice(separator);
		const states = url.searchParams.getAll("state");
		if (
			!flow ||
			flow.expires <= now() ||
			states.length !== 1 ||
			!matches(states[0], flow.state)
		)
			return retry(reply);
		// Consume before any network I/O, including failed exchanges.
		flows.delete(id);
		reply.header("Set-Cookie", cookie(flowCookie, "", 0));
		if (
			url.searchParams.has("error") ||
			url.searchParams.getAll("code").length !== 1
		)
			return retry(reply);
		try {
			const tokens = await oidc.authorizationCodeGrant(client, url, {
				expectedNonce: flow.nonce,
				expectedState: flow.state,
				pkceCodeVerifier: flow.verifier,
				idTokenExpected: true,
			});
			const claims = tokens.claims();
			if (
				!claims ||
				claims.iss !== admin.issuer ||
				claims.sub !== admin.subject ||
				claims.aud !== admin.clientId ||
				(claims.azp !== undefined && claims.azp !== admin.clientId)
			)
				return reply.code(403).send();
			const old = jar[sessionCookie];
			if (old) sessions.delete(old);
			clean();
			if (sessions.size >= 32) return reply.code(429).send();
			const sid = opaque();
			const time = now();
			sessions.set(sid, {
				issuer: claims.iss,
				subject: claims.sub,
				csrf: opaque(),
				expires: time + admin.max * 1000,
				idleUntil: time + admin.idle * 1000,
			});
			return reply
				.header("Set-Cookie", cookie(sessionCookie, sid, admin.max))
				.redirect("/admin", 303);
		} catch {
			return reply.code(401).send();
		}
	});

	app.get("/api/admin/me", async () => ({
		authenticated: true,
		role: "owner",
	}));
	app.get("/api/admin/csrf", async (req) => ({
		csrfToken: authenticated.get(req)?.csrf,
	}));
	app.post("/auth/logout", async (req, reply) => {
		sessions.delete(cookies(req)[sessionCookie] ?? "");
		flows.delete(cookies(req)[flowCookie] ?? "");
		reply.header("Set-Cookie", [
			cookie(sessionCookie, "", 0),
			cookie(flowCookie, "", 0),
		]);
		if (client.serverMetadata().end_session_endpoint) {
			// Let the UI navigate without forwarding its CSRF header to the IdP.
			const logoutUrl = oidc.buildEndSessionUrl(client).href;
			if (
				req.headers.accept
					?.split(",")
					.some((value) => value.trim() === "application/json")
			)
				return { logoutUrl };
			return reply.redirect(logoutUrl, 303);
		}
		return reply.code(204).send();
	});

	return function guard(req: FastifyRequest, reply: FastifyReply) {
		reply
			.header("Referrer-Policy", "no-referrer")
			.header("X-Content-Type-Options", "nosniff")
			.header(
				"Content-Security-Policy",
				`default-src 'none'; script-src 'self'; style-src 'self' ${pressStyle}; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
			);
		const path = req.routeOptions.url;
		if (
			req.method === "GET" &&
			(path === "/auth/login" || path === "/auth/callback")
		)
			return;
		const id = cookies(req)[sessionCookie] ?? "";
		const session = sessions.get(id);
		const time = now();
		if (
			!session ||
			session.expires <= time ||
			session.idleUntil <= time ||
			session.issuer !== admin.issuer ||
			session.subject !== admin.subject
		) {
			sessions.delete(id);
			// A browser opening the backoffice is sent to sign in; APIs get 401.
			if (req.method === "GET" && path === "/admin")
				return reply.redirect("/auth/login", 303);
			return reply.code(401).send();
		}
		const origin = req.headers.origin;
		const mutating = req.method !== "GET" && req.method !== "HEAD";
		if ((origin !== undefined || mutating) && origin !== config.base)
			return reply.code(403).send();
		// OIDC returns via a top-level navigation, which can retain cross-site metadata.
		if (
			(mutating || path === "/api/admin/csrf") &&
			req.headers["sec-fetch-site"] === "cross-site"
		)
			return reply.code(403).send();
		const token = req.headers["x-csrf-token"];
		if (
			mutating &&
			(typeof token !== "string" || !matches(token, session.csrf))
		)
			return reply.code(403).send();
		session.idleUntil = time + admin.idle * 1000;
		authenticated.set(req, session);
	};
}
