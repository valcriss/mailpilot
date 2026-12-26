import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "./migrations.js";
import { type Field, putSecret, useSecret } from "./secrets.js";

type Endpoint = {
	host: string;
	port: number;
	mode: "tls" | "starttls";
	username: string;
};
export type Account = {
	label: string;
	email: string;
	provider: string;
	enabled: boolean;
	imap: Endpoint;
	smtp: Endpoint;
};

function params({ label, email, provider, enabled, imap, smtp }: Account) {
	return [
		label,
		email,
		provider,
		Number(enabled),
		imap.host,
		imap.port,
		imap.mode,
		imap.username,
		smtp.host,
		smtp.port,
		smtp.mode,
		smtp.username,
	];
}
export function accounts(db: DatabaseSync, key: Buffer) {
	return {
		create(input: Account, passwords: Record<Field, Buffer>) {
			return transaction(db, () => {
				const id = randomUUID();
				db.prepare(`INSERT INTO accounts(label,email,provider,enabled,imap_host,imap_port,imap_mode,imap_username,
 smtp_host,smtp_port,smtp_mode,smtp_username,id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
					...params(input),
					id,
				);
				for (const field of ["imap_password", "smtp_password"] as const)
					putSecret(db, key, id, field, passwords[field]);
				return id;
			});
		},
		update(
			id: string,
			generation: number,
			input: Account,
			passwords: Partial<Record<Field, Buffer>> = {},
		) {
			return transaction(db, () => {
				const result = db
					.prepare(`UPDATE accounts SET label=?,email=?,provider=?,enabled=?,
 imap_host=?,imap_port=?,imap_mode=?,imap_username=?,smtp_host=?,smtp_port=?,smtp_mode=?,smtp_username=?,
 generation=generation+1,updated_at=CURRENT_TIMESTAMP,last_test_imap_status=NULL,last_test_imap_at=NULL,
 last_test_smtp_status=NULL,last_test_smtp_at=NULL WHERE id=? AND generation=?`)
					.run(...params(input), id, generation);
				if (result.changes !== 1) throw Error("Compte absent ou modifié");
				for (const field of ["imap_password", "smtp_password"] as const) {
					const value = passwords[field];
					if (value !== undefined) putSecret(db, key, id, field, value);
				}
				return generation + 1;
			});
		},
		list() {
			return db
				.prepare(
					"SELECT id,label,email,provider,enabled,generation FROM accounts ORDER BY label",
				)
				.all()
				.map((row) => ({
					id: String(row.id),
					label: String(row.label),
					email: String(row.email),
					provider: String(row.provider),
					enabled: row.enabled === 1,
					generation: Number(row.generation),
				}));
		},
		remove(id: string) {
			return (
				db.prepare("DELETE FROM accounts WHERE id=?").run(id).changes === 1
			);
		},
		withPassword<T>(id: string, field: Field, fn: (value: Buffer) => T) {
			return useSecret(db, key, id, field, fn);
		},
	};
}
