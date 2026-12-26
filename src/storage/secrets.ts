import {
	createCipheriv,
	createDecipheriv,
	createHmac,
	randomBytes,
} from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type Field = "imap_password" | "smtp_password";
export function keyId(key: Buffer) {
	if (key.length !== 32) throw Error("Clé invalide");
	return createHmac("sha256", key).update("mailpilot:v1:key-id").digest("hex");
}
function aad(id: string, field: Field, kid: string) {
	return Buffer.from(JSON.stringify(["mailpilot", 1, id, field, kid]));
}
export function putSecret(
	db: DatabaseSync,
	key: Buffer,
	id: string,
	field: Field,
	value: Buffer,
) {
	if (!db.isTransaction) throw Error("Transaction requise");
	const kid = keyId(key);
	const nonce = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, nonce);
	cipher.setAAD(aad(id, field, kid));
	const encrypted = Buffer.concat([cipher.update(value), cipher.final()]);
	db.prepare(`INSERT INTO account_secrets(account_id,field,key_id,enc_version,nonce,ciphertext,tag)
 VALUES(?,?,?,1,?,?,?) ON CONFLICT(account_id,field) DO UPDATE SET
 key_id=excluded.key_id,enc_version=1,nonce=excluded.nonce,ciphertext=excluded.ciphertext,tag=excluded.tag`).run(
		id,
		field,
		kid,
		nonce,
		encrypted,
		cipher.getAuthTag(),
	);
}
export function useSecret<T>(
	db: DatabaseSync,
	key: Buffer,
	id: string,
	field: Field,
	fn: (value: Buffer) => T,
): T {
	const row = db
		.prepare("SELECT * FROM account_secrets WHERE account_id=? AND field=?")
		.get(id, field);
	const kid = keyId(key);
	if (
		!row ||
		row.key_id !== kid ||
		row.enc_version !== 1 ||
		!(row.nonce instanceof Uint8Array) ||
		!(row.tag instanceof Uint8Array) ||
		!(row.ciphertext instanceof Uint8Array)
	)
		throw Error("Secret absent ou incohérent");
	const decipher = createDecipheriv("aes-256-gcm", key, row.nonce, {
		authTagLength: 16,
	});
	decipher.setAAD(aad(id, field, kid));
	decipher.setAuthTag(row.tag);
	const plain = decipher.update(row.ciphertext);
	try {
		decipher.final();
		return fn(plain);
	} finally {
		plain.fill(0);
	}
}
export function checkVault(db: DatabaseSync, key: Buffer, next?: Buffer) {
	if (
		db.prepare("SELECT key_id FROM vault WHERE singleton=1").get()?.key_id !==
		keyId(key)
	)
		throw Error("Clé incompatible");
	const rows = db.prepare("SELECT account_id,field FROM account_secrets").all();
	for (const row of rows) {
		const id = String(row.account_id);
		const field = row.field as Field;
		useSecret(db, key, id, field, (value) => {
			if (next) putSecret(db, next, id, field, value);
		});
	}
}
