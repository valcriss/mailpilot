import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type TestContext, test } from "node:test";
import { liveBackup, openStore, restore } from "../src/storage/database.js";
import {
	migrate,
	migrations,
	transaction,
	version,
} from "../src/storage/migrations.js";

function fixture(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "mp-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const dir = join(root, "data");
	const key = randomBytes(32);
	const passwords = {
		imap_password: randomBytes(32),
		smtp_password: randomBytes(32),
	};
	const endpoint = {
		host: "mail.invalid",
		username: "test",
		mode: "tls" as const,
		port: 993,
	};
	const account = {
		label: "A",
		provider: "manual",
		email: "test@example.invalid",
		enabled: true,
		imap: endpoint,
		smtp: { ...endpoint, port: 465 },
	};
	return {
		root,
		dir,
		key,
		passwords,
		account,
		file: join(dir, "mailpilot.sqlite"),
		snapshot: join(root, "backup.sqlite"),
	};
}

test("MP-007 contraintes, atomicité et verrou exclusif", async (t) => {
	const { dir, file, key, passwords, account } = fixture(t);
	const store = await openStore(dir, key);
	try {
		await assert.rejects(openStore(dir, key));
		assert.equal(statSync(dir).mode & 0o777, 0o700);
		assert.equal(statSync(file).mode & 0o777, 0o600);
		const repo = store.accounts;
		assert.throws(() =>
			repo.create(account, { ...passwords, smtp_password: Buffer.alloc(0) }),
		);
		assert.deepEqual(repo.list(), []);
		const id = repo.create(account, passwords);
		assert.throws(() => repo.create({ ...account, label: "a" }, passwords));
		assert.equal(repo.list().length, 1);
		assert.equal(repo.remove(id), true);
		assert.throws(() => repo.withPassword(id, "imap_password", () => {}));
	} finally {
		store.close();
	}
	await assert.rejects(openStore(dir, randomBytes(32)));
});
test("T40 échec de migration, rollback et dérive du schéma", () => {
	const db = new DatabaseSync(":memory:");
	try {
		transaction(db, () => migrate(db));
		transaction(db, () => migrate(db));
		assert.throws(() =>
			transaction(db, () =>
				migrate(db, [...migrations, "CREATE TABLE test(n); INVALID"]),
			),
		);
		assert.equal(version(db), 1);
		assert.equal(
			db.prepare("SELECT name FROM sqlite_schema WHERE name='test'").get(),
			undefined,
		);
		db.exec("UPDATE schema_migrations SET checksum='changed'");
		assert.throws(() => version(db));
	} finally {
		db.close();
	}
});
test("T32 aucun secret en clair, altérations et permutation refusées", async (t) => {
	const { dir, key, file, passwords, account } = fixture(t);
	const store = await openStore(dir, key);
	const id = store.accounts.create(account, passwords);
	const other = store.accounts.create({ ...account, label: "B" }, passwords);
	const db = new DatabaseSync(file);
	try {
		for (const name of readdirSync(dir)) {
			const data = readFileSync(join(dir, name));
			for (const value of Object.values(passwords))
				assert(!data.includes(value));
			assert(!data.includes(key));
		}
		for (const field of ["imap_password", "smtp_password"] as const) {
			store.accounts.withPassword(id, field, (value) =>
				assert(value.equals(passwords[field])),
			);
		}
		for (const [src, field] of [
			[other, "imap_password"],
			[id, "smtp_password"],
		] as const) {
			db.exec("BEGIN");
			db.prepare(
				"DELETE FROM account_secrets WHERE account_id=? AND field='imap_password'",
			).run(id);
			db.prepare(
				"UPDATE account_secrets SET account_id=?,field='imap_password' WHERE account_id=? AND field=?",
			).run(id, src, field);
			db.exec("COMMIT");
			assert.throws(() =>
				store.accounts.withPassword(id, "imap_password", () => {}),
			);
			db.prepare(
				"UPDATE account_secrets SET account_id=?,field=? WHERE account_id=? AND field='imap_password'",
			).run(src, field, id);
		}
		db.exec(
			"UPDATE account_secrets SET ciphertext=zeroblob(length(ciphertext))",
		);
		assert.throws(() =>
			store.accounts.withPassword(id, "smtp_password", () => {}),
		);
	} finally {
		db.close();
		store.close();
	}
	await assert.rejects(openStore(dir, key));
});
test("T33 sauvegarde ancienne clé, coupure après commit, reprise et restauration", async (t) => {
	const { dir, root, key, passwords, account, snapshot } = fixture(t);
	const next = randomBytes(32);
	const store = await openStore(dir, key);
	const id = store.accounts.create(account, passwords);
	try {
		await store.rotate(next, snapshot);
	} finally {
		store.close();
	}
	await assert.rejects(openStore(dir, key));
	const reopened = await openStore(dir, next);
	try {
		reopened.accounts.withPassword(id, "smtp_password", (b) =>
			assert(b.equals(passwords.smtp_password)),
		);
	} finally {
		reopened.close();
	}
	const dest = join(root, "restored");
	await assert.rejects(restore(dest, next, snapshot));
	await restore(dest, key, snapshot);
	const old = await openStore(dest, key);
	try {
		old.accounts.withPassword(id, "imap_password", (b) =>
			assert(b.equals(passwords.imap_password)),
		);
	} finally {
		old.close();
	}
});
test("T34 sauvegarde en ligne, non-écrasement et contrôle du fichier", async (t) => {
	const { dir, key, passwords, account, snapshot, root } = fixture(t);
	const store = await openStore(dir, key);
	try {
		store.accounts.create(account, passwords);
		await liveBackup(dir, key, snapshot);
		await assert.rejects(liveBackup(dir, key, snapshot));
		assert.equal(statSync(snapshot).mode & 0o777, 0o600);
	} finally {
		store.close();
	}
	await assert.rejects(restore(dir, key, snapshot));
	writeFileSync(`${snapshot}.sha256`, "invalid");
	await assert.rejects(restore(join(root, "bad"), key, snapshot));
});
test("T33 CLI keygen et remplacement atomique de la clé", async (t) => {
	const { root, dir, snapshot, account, passwords } = fixture(t);
	const path = join(root, "vault.key");
	const run = (cmd: string, arg: string) =>
		spawnSync(process.execPath, ["dist/src/cli/storage.js", cmd, arg], {
			env: { DATA_DIR: dir, MASTER_KEY_FILE: path },
		});
	assert.equal(run("keygen", path).status, 0);
	assert.equal(run("keygen", path).status, 1);
	const key = readFileSync(path, "utf8");
	const store = await openStore(dir, Buffer.from(key, "base64"));
	store.accounts.create(account, passwords);
	assert.equal(run("rotate", snapshot).status, 1);
	store.close();
	assert.equal(run("rotate", snapshot).status, 0);
	assert.equal(readFileSync(`${path}.previous`, "utf8"), key);
	assert.equal(
		spawnSync(process.execPath, ["dist/src/cli/storage.js", "check"], {
			env: { DATA_DIR: dir, MASTER_KEY_FILE: path },
		}).status,
		0,
	);
	const next = readFileSync(path, "utf8");
	assert.notEqual(next, key);
	const reopened = await openStore(dir, Buffer.from(next, "base64"));
	reopened.close();
});

test("T33 une erreur en cours de rotation annule toutes les réécritures", async (t) => {
	const { dir, file, key, passwords, account, snapshot } = fixture(t);
	const store = await openStore(dir, key);
	const id = store.accounts.create(account, passwords);
	const db = new DatabaseSync(file);
	try {
		db.exec(`CREATE TRIGGER stop_rotation BEFORE UPDATE ON vault BEGIN
 SELECT RAISE(ABORT,'interruption'); END;`);
		await assert.rejects(
			store.rotate(randomBytes(32), snapshot),
			/interruption/,
		);
	} finally {
		db.close();
		store.close();
	}
	const old = await openStore(dir, key);
	try {
		for (const field of ["imap_password", "smtp_password"] as const) {
			old.accounts.withPassword(id, field, (value) =>
				assert(value.equals(passwords[field])),
			);
		}
	} finally {
		old.close();
	}
});

test("T09 mise à jour partielle des secrets et génération optimiste", async (t) => {
	const { dir, key, passwords, account } = fixture(t);
	const store = await openStore(dir, key);
	const repo = store.accounts;
	try {
		const id = repo.create(account, passwords);
		const replacement = randomBytes(32);
		assert.equal(
			repo.update(
				id,
				1,
				{ ...account, label: "updated" },
				{ imap_password: replacement },
			),
			2,
		);
		assert.throws(() => repo.update(id, 1, account));
		assert.throws(() =>
			repo.update(id, 2, account, { smtp_password: Buffer.alloc(0) }),
		);
		assert.equal(repo.list()[0]?.generation, 2);
		assert.equal(repo.list()[0]?.label, "updated");
		assert(!Object.hasOwn(repo.list()[0] ?? {}, "smtp_password"));
		repo.withPassword(id, "smtp_password", (v) =>
			assert(v.equals(passwords.smtp_password)),
		);
		repo.withPassword(id, "imap_password", (v) =>
			assert(v.equals(replacement)),
		);
	} finally {
		store.close();
	}
});
