import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export const migrations = [
	`CREATE TABLE accounts (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 label TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(label))>0),
 email TEXT NOT NULL, provider TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 imap_host TEXT NOT NULL, imap_port INTEGER NOT NULL CHECK(imap_port BETWEEN 1 AND 65535),
 imap_mode TEXT NOT NULL CHECK(imap_mode IN ('tls','starttls')), imap_username TEXT NOT NULL,
 smtp_host TEXT NOT NULL, smtp_port INTEGER NOT NULL CHECK(smtp_port BETWEEN 1 AND 65535),
 smtp_mode TEXT NOT NULL CHECK(smtp_mode IN ('tls','starttls')), smtp_username TEXT NOT NULL,
 generation INTEGER NOT NULL DEFAULT 1 CHECK(generation>0),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 last_test_imap_status TEXT, last_test_imap_at TEXT, last_test_smtp_status TEXT, last_test_smtp_at TEXT
) STRICT;
CREATE TABLE folder_overrides (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('sent','drafts','trash','junk','archive')),
 folder_path TEXT NOT NULL CHECK(length(folder_path)>0), PRIMARY KEY(account_id,role)
) STRICT;
CREATE TABLE vault (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), key_id TEXT NOT NULL
) STRICT;
CREATE TABLE account_secrets (
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 field TEXT NOT NULL CHECK(field IN ('imap_password','smtp_password')),
 key_id TEXT NOT NULL, enc_version INTEGER NOT NULL CHECK(enc_version=1),
 nonce BLOB NOT NULL CHECK(length(nonce)=12),
 ciphertext BLOB NOT NULL CHECK(length(ciphertext)>0),
 tag BLOB NOT NULL CHECK(length(tag)=16),
 UNIQUE(key_id,nonce), PRIMARY KEY(account_id,field)
) STRICT;`,
] as const;

export function transaction<T>(db: DatabaseSync, operation: () => T): T {
	db.exec("BEGIN IMMEDIATE");
	try {
		const result = operation();
		db.exec("COMMIT");
		return result;
	} catch (error) {
		if (db.isTransaction) db.exec("ROLLBACK");
		throw error;
	}
}

const checksum = (sql: string) =>
	createHash("sha256").update(sql).digest("hex");

export function version(
	db: DatabaseSync,
	plan: readonly string[] = migrations,
) {
	const rows = db
		.prepare("SELECT version,checksum FROM schema_migrations ORDER BY version")
		.all();
	for (const [index, row] of rows.entries()) {
		const sql = plan[index];
		if (!sql || row.version !== index + 1 || row.checksum !== checksum(sql))
			throw Error("Historique SQLite incompatible");
	}
	return rows.length;
}

export function migrate(
	db: DatabaseSync,
	plan: readonly string[] = migrations,
) {
	db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
 version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, checksum TEXT NOT NULL
 ) STRICT`);
	const start = version(db, plan);
	for (const [index, sql] of plan.entries()) {
		if (index < start) continue;
		db.exec(sql);
		db.prepare(
			"INSERT INTO schema_migrations(version,checksum) VALUES(?,?)",
		).run(index + 1, checksum(sql));
	}
}
