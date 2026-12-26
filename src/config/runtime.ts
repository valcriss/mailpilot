import { readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { isAbsolute } from "node:path";
import { parsePrivateEndpoints } from "../net/egress.js";

export class ConfigurationError extends Error {
	constructor(field: string) {
		super(`Configuration invalide : ${field}`);
	}
}
function reject(field: string): never {
	throw new ConfigurationError(field);
}

function readSecret(path: string, field: string) {
	if (!isAbsolute(path)) reject(field);
	try {
		const stat = statSync(path);
		if (!stat.isFile() || stat.size > 8192) reject(field);
		const value = readFileSync(path, "utf8").replace(/\r?\n$/, "");
		if (!value || /\p{Cc}/u.test(value) || value !== value.trim())
			reject(field);
		return value;
	} catch {
		return reject(field);
	}
}
function proxy(value: string | undefined) {
	if (value === undefined) return false;
	const [ip, bits, ...rest] = value.split("/");
	const family = ip && isIP(ip);
	if (
		!family ||
		rest.length ||
		ip?.includes("%") ||
		(bits !== undefined &&
			(!/^[1-9]\d{0,2}$/.test(bits) ||
				Number(bits) > (family === 4 ? 32 : 128)))
	)
		reject("TRUST_PROXY");
	return value;
}
export function loadConfig(env: NodeJS.ProcessEnv) {
	function get(field: string, fallback?: string) {
		const value = env[field] ?? fallback;
		if (!value || value !== value.trim() || value.startsWith("REPLACE_WITH_"))
			reject(field);
		return value;
	}
	function integer(field: string, defaultValue: number, max: number) {
		const value = get(field, String(defaultValue));
		if (!/^[1-9]\d*$/.test(value) || Number(value) > max) reject(field);
		return Number(value);
	}
	function endpoint(field: string, origin = false) {
		const value = get(field);
		let url: URL;
		try {
			url = new URL(value);
		} catch {
			return reject(field);
		}
		if (
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			/[?#]/.test(value) ||
			(origin ? url.origin !== value : url.href !== value)
		)
			reject(field);
		return value;
	}
	const base = endpoint("PUBLIC_BASE_URL", true);
	const resource = `${base}/mcp`;
	if (get("OAUTH_AUDIENCE") !== resource) reject("OAUTH_AUDIENCE");
	const issuer = endpoint("OAUTH_ISSUER");
	const adminIssuer = endpoint("ADMIN_OIDC_ISSUER");
	const clientId = get("ADMIN_OIDC_CLIENT_ID");
	if (clientId === resource) reject("ADMIN_OIDC_CLIENT_ID");
	const scope = get("OAUTH_SCOPE", "mailpilot:access");
	if (!/^[a-zA-Z0-9:._-]+$/.test(scope)) reject("OAUTH_SCOPE");
	const dataDir = get("DATA_DIR", "/data");
	if (!isAbsolute(dataDir)) reject("DATA_DIR");
	const idle = integer("ADMIN_SESSION_IDLE_SEC", 1800, 86400);
	const max = integer("ADMIN_SESSION_MAX_SEC", 28800, 604800);
	if (idle > max) reject("ADMIN_SESSION_IDLE_SEC");
	const logLevel = get("LOG_LEVEL", "info");
	if (!["error", "warn", "info", "silent"].includes(logLevel))
		reject("LOG_LEVEL");
	const allowPrivate = get("ALLOW_PRIVATE_MAIL_ENDPOINTS", "[]");
	let privateEndpoints: ReturnType<typeof parsePrivateEndpoints>;
	try {
		privateEndpoints = parsePrivateEndpoints(allowPrivate);
	} catch {
		reject("ALLOW_PRIVATE_MAIL_ENDPOINTS");
	}
	const key = loadKey(env);
	const secret = readSecret(
		get("ADMIN_OIDC_CLIENT_SECRET_FILE"),
		"ADMIN_OIDC_CLIENT_SECRET_FILE",
	);
	const owner = get("OWNER_SUBJECT");
	return {
		base,
		resource,
		issuer,
		scope,
		owner,
		port: integer("PORT", 3000, 65535),
		dataDir,
		logLevel,
		privateEndpoints,
		trustProxy: proxy(env.TRUST_PROXY),
		admin: {
			issuer: adminIssuer,
			subject: get("ADMIN_OWNER_SUBJECT", owner),
			clientId,
			idle,
			max,
			callback: `${base}/auth/callback`,
		},
		secrets: () => ({ key, secret }),
	};
}
export type Config = ReturnType<typeof loadConfig>;

export function loadKey(env: NodeJS.ProcessEnv) {
	if ((env.MASTER_KEY === undefined) === (env.MASTER_KEY_FILE === undefined))
		reject("MASTER_KEY");
	const raw =
		env.MASTER_KEY ?? readSecret(env.MASTER_KEY_FILE ?? "", "MASTER_KEY_FILE");
	const key = Buffer.from(raw, "base64");
	if (key.length !== 32 || key.toString("base64") !== raw) reject("MASTER_KEY");
	return key;
}
