import { ImapFlow } from "imapflow";
import { createTransport } from "nodemailer";
import type { Resolved } from "./egress.js";

export type Credentials = { user: string; pass: string };
export type Check = "ok" | "auth_failed" | "tls_failed" | "unreachable";
/** `ca` replaces the system trust store; it exists for isolated tests. */
type Trust = { ca?: string };

export function tlsOptions(endpoint: Resolved, { ca }: Trust = {}) {
	return {
		rejectUnauthorized: true,
		minVersion: "TLSv1.2" as const,
		...(endpoint.servername && { servername: endpoint.servername }),
		...(ca && { ca }),
	};
}

// Server messages are dropped: they can repeat addresses or credentials.
function classify(error: unknown): Check {
	const e = error as {
		code?: string;
		originalCode?: string;
		tlsFailed?: boolean;
		authenticationFailed?: boolean;
	};
	if (e.authenticationFailed || e.code === "EAUTH") return "auth_failed";
	if (
		e.tlsFailed ||
		e.code === "ETLS" ||
		/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(
			e.originalCode ?? e.code ?? "",
		)
	)
		return "tls_failed";
	return "unreachable";
}

/** Connects, authenticates and logs out. No mailbox is opened. */
export async function checkImap(
	endpoint: Resolved,
	auth: Credentials,
	trust?: Trust,
): Promise<Check> {
	const client = new ImapFlow({
		host: endpoint.address,
		port: endpoint.port,
		secure: endpoint.mode === "tls",
		doSTARTTLS: endpoint.mode === "starttls",
		...(endpoint.servername && { servername: endpoint.servername }),
		tls: tlsOptions(endpoint, trust),
		auth,
		logger: false,
		disableAutoIdle: true,
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 15000,
	});
	client.on("error", () => {});
	try {
		await client.connect();
		await client.logout();
		return "ok";
	} catch (error) {
		return classify(error);
	} finally {
		client.close();
	}
}

/** EHLO and authentication only: no envelope is ever sent. */
export async function checkSmtp(
	endpoint: Resolved,
	auth: Credentials,
	trust?: Trust,
): Promise<Check> {
	const transport = createTransport({
		host: endpoint.address,
		port: endpoint.port,
		secure: endpoint.mode === "tls",
		requireTLS: endpoint.mode === "starttls",
		tls: tlsOptions(endpoint, trust),
		auth,
		logger: false,
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 15000,
	});
	try {
		await transport.verify();
		return "ok";
	} catch (error) {
		return classify(error);
	} finally {
		transport.close();
	}
}
