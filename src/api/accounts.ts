import type { FastifyInstance, FastifyReply } from "fastify";
import {
	type createEgress,
	EgressError,
	isHost,
	type Protocol,
} from "../net/egress.js";
import { type Check, checkImap, checkSmtp } from "../net/mail.js";
import type { Account, accounts, Endpoint } from "../storage/accounts.js";

export type AccountServices = {
	repository: ReturnType<typeof accounts>;
	egress: ReturnType<typeof createEgress>;
	probes?: { imap: typeof checkImap; smtp: typeof checkSmtp };
};

/** Only providers whose settings were verified against their documentation. */
export const presets = [
	{
		id: "sfr",
		label: "SFR",
		imap: { host: "imap.sfr.fr", port: 993, mode: "tls" },
		smtp: { host: "smtp.sfr.fr", port: 465, mode: "tls" },
	},
] as const;

const protocols = ["imap", "smtp"] as const;
const text = (maxLength: number) => ({
	type: "string",
	minLength: 1,
	maxLength,
	pattern: "^[^\\u0000-\\u001f\\u007f]+$",
});
const object = (properties: object, required = Object.keys(properties)) => ({
	type: "object",
	additionalProperties: false,
	required,
	properties,
});
const endpoint = object({
	host: text(253),
	port: { type: "integer", minimum: 1, maximum: 65535 },
	mode: { enum: ["tls", "starttls"] },
	username: text(320),
});
const fields = {
	label: { ...text(100), pattern: "^\\S(.*\\S)?$" },
	email: { ...text(320), pattern: "^[^\\s@<>]+@[^\\s@<>]+$" },
	provider: { enum: ["custom", ...presets.map((p) => p.id)] },
	enabled: { type: "boolean" },
	imap: endpoint,
	smtp: endpoint,
};
const password = text(1024);
const passwords = { imapPassword: password, smtpPassword: password };
const id = object({ id: { type: "string", format: "uuid" } });

type Passwords = { imapPassword?: string; smtpPassword?: string };
type Params = { id: string };
type Draft = Record<Protocol, Endpoint> & Required<Passwords>;

const fail = (reply: FastifyReply, status: number, error: string) =>
	reply.code(status).send({ error });
const validHosts = (input: Partial<Account>) =>
	protocols.every((p) => !input[p] || isHost(input[p].host));
const secrets = ({ imapPassword, smtpPassword }: Passwords) => ({
	...(imapPassword && { imap_password: Buffer.from(imapPassword) }),
	...(smtpPassword && { smtp_password: Buffer.from(smtpPassword) }),
});

export function registerAccounts(
	app: FastifyInstance,
	services: AccountServices,
	now: () => number,
) {
	const { repository, egress } = services;
	const probes = services.probes ?? { imap: checkImap, smtp: checkSmtp };
	let attempts: number[] = [];

	async function test(draft: Draft) {
		const [imap, smtp] = await Promise.all(
			protocols.map(async (protocol): Promise<Check | "blocked"> => {
				const { host, port, mode, username } = draft[protocol];
				try {
					const target = await egress({ protocol, host, port, mode });
					return await probes[protocol](target, {
						user: username,
						pass: draft[`${protocol}Password`],
					});
				} catch (error) {
					return error instanceof EgressError ? "blocked" : "unreachable";
				}
			}),
		);
		return { imap, smtp };
	}
	function limited(reply: FastifyReply) {
		const time = now();
		attempts = attempts.filter((at) => at > time - 60000);
		if (attempts.length >= 10) {
			reply.header("Retry-After", "60");
			return true;
		}
		attempts.push(time);
		return false;
	}
	const conflict = (error: unknown) =>
		(error as { errcode?: number }).errcode === 2067;

	app.setErrorHandler((error, _req, reply) => {
		// Validation details and exception messages can repeat submitted values.
		const status = (error as { statusCode?: number }).statusCode ?? 500;
		return fail(reply, status, status < 500 ? "invalid_request" : "internal");
	});

	app.get("/api/admin/presets", async () => presets);
	app.get("/api/admin/accounts", async () => repository.list());
	app.get<{ Params: Params }>(
		"/api/admin/accounts/:id",
		{ schema: { params: id } },
		async (req, reply) =>
			repository.get(req.params.id) ?? fail(reply, 404, "not_found"),
	);

	app.post<{ Body: Account & Required<Passwords> }>(
		"/api/admin/accounts",
		{ schema: { body: object({ ...fields, ...passwords }) } },
		async (req, reply) => {
			const { imapPassword, smtpPassword, ...input } = req.body;
			if (!validHosts(input)) return fail(reply, 400, "invalid_host");
			try {
				const created = repository.create(input, {
					imap_password: Buffer.from(imapPassword),
					smtp_password: Buffer.from(smtpPassword),
				});
				return reply.code(201).send(repository.get(created));
			} catch (error) {
				if (conflict(error)) return fail(reply, 409, "label_taken");
				throw error;
			}
		},
	);

	app.patch<{
		Params: Params;
		Body: Partial<Account> & Passwords & { generation: number };
	}>(
		"/api/admin/accounts/:id",
		{
			schema: {
				params: id,
				body: object(
					{
						generation: { type: "integer", minimum: 1 },
						...fields,
						...passwords,
					},
					["generation"],
				),
			},
		},
		async (req, reply) => {
			const current = repository.get(req.params.id);
			if (!current) return fail(reply, 404, "not_found");
			const { generation, imapPassword, smtpPassword, ...changes } = req.body;
			if (generation !== current.generation)
				return fail(reply, 409, "stale_generation");
			if (!validHosts(changes)) return fail(reply, 400, "invalid_host");
			// A stored secret is never sent to a destination it was not entered for.
			const given = { imap: imapPassword, smtp: smtpPassword };
			const moved = protocols.some((p) => {
				const next = changes[p];
				return (
					next &&
					!given[p] &&
					(next.host !== current[p].host || next.port !== current[p].port)
				);
			});
			if (moved) return fail(reply, 400, "password_required");
			try {
				repository.update(
					req.params.id,
					generation,
					{ ...current, ...changes },
					secrets({
						...(imapPassword && { imapPassword }),
						...(smtpPassword && { smtpPassword }),
					}),
				);
			} catch (error) {
				if (conflict(error)) return fail(reply, 409, "label_taken");
				throw error;
			}
			return repository.get(req.params.id);
		},
	);

	app.delete<{ Params: Params }>(
		"/api/admin/accounts/:id",
		{ schema: { params: id } },
		async (req, reply) =>
			repository.remove(req.params.id)
				? reply.code(204).send()
				: fail(reply, 404, "not_found"),
	);

	app.post<{ Body: Draft }>(
		"/api/admin/accounts/test",
		{
			schema: {
				body: object({ imap: endpoint, smtp: endpoint, ...passwords }),
			},
		},
		async (req, reply) =>
			limited(reply) ? fail(reply, 429, "rate_limited") : test(req.body),
	);
	app.post<{ Params: Params }>(
		"/api/admin/accounts/:id/test",
		{ schema: { params: id } },
		async (req, reply) => {
			const account = repository.get(req.params.id);
			if (!account) return fail(reply, 404, "not_found");
			if (limited(reply)) return fail(reply, 429, "rate_limited");
			const read = (field: "imap_password" | "smtp_password") =>
				repository.withPassword(account.id, field, (value) => value.toString());
			const result = await test({
				...account,
				imapPassword: read("imap_password"),
				smtpPassword: read("smtp_password"),
			});
			repository.saveTest(account.id, account.generation, result);
			return result;
		},
	);
}
