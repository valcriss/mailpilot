import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
export function setup(t: TestContext) {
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
