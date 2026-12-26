import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	copyFileSync,
	createReadStream,
	existsSync,
	fsyncSync,
	linkSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { accounts } from "./accounts.js";
import { migrate, migrations, transaction, version } from "./migrations.js";
import { checkVault, keyId } from "./secrets.js";

const filename = "mailpilot.sqlite";
function privateFile(file: string) {
	if (!existsSync(file)) closeSync(openSync(file, "wx", 0o600));
	const st = lstatSync(file);
	if (!st.isFile() || st.nlink !== 1 || (st.mode & 0o077) !== 0)
		throw Error("Fichier SQLite non privé");
}
function lock(dir: string) {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const stat = lstatSync(dir);
	if (!stat.isDirectory() || (stat.mode & 0o077) !== 0)
		throw Error("Répertoire de données non privé");
	const path = join(dir, "maintenance.sqlite");
	privateFile(path);
	const mutex = new DatabaseSync(path);
	try {
		// Separate SQLite file: a crash releases the OS lock without a stale PID file.
		mutex.exec("BEGIN IMMEDIATE");
		return mutex;
	} catch (error) {
		mutex.close();
		throw error;
	}
}
function verify(db: DatabaseSync, key: Buffer) {
	if (
		db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
		db.prepare("PRAGMA foreign_key_check").get()
	)
		throw Error("Intégrité SQLite");
	if (!version(db)) throw Error("Version de base absente");
	checkVault(db, key);
}
async function digest(file: string) {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(file)) hash.update(chunk);
	return hash.digest("hex");
}
function checkSidecars(file: string) {
	if (["-wal", "-shm", "-journal"].some((suffix) => existsSync(file + suffix)))
		throw Error("Journaux SQLite présents");
}
function reserve(file: string) {
	checkSidecars(file);
	closeSync(openSync(file, "wx", 0o600));
}
function sync(path: string) {
	const fd = openSync(path, "r");
	try {
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
}
export async function snapshot(db: DatabaseSync, key: Buffer, target: string) {
	reserve(target);
	await backup(db, target);
	const copy = new DatabaseSync(target);
	try {
		// Keep the snapshot independent of the source WAL.
		if (
			copy.prepare("PRAGMA journal_mode=DELETE").get()?.journal_mode !==
			"delete"
		)
			throw Error("Journal actif");
		verify(copy, key);
	} finally {
		copy.close();
	}
	sync(target);
	writeFileSync(`${target}.sha256`, await digest(target), {
		flag: "wx",
		mode: 0o600,
		flush: true,
	});
	sync(dirname(target));
}
export function checkStore(dir: string, key: Buffer) {
	const db = new DatabaseSync(join(dir, filename), { readOnly: true });
	try {
		verify(db, key);
	} finally {
		db.close();
	}
}
export async function liveBackup(dir: string, key: Buffer, target: string) {
	const db = new DatabaseSync(join(dir, filename), { readOnly: true });
	try {
		await snapshot(db, key, target);
	} finally {
		db.close();
	}
}
export async function restore(dir: string, key: Buffer, source: string) {
	const mutex = lock(dir);
	try {
		const dest = join(dir, filename);
		checkSidecars(dest);
		if (existsSync(dest)) throw Error("Destination occupée");
		checkSidecars(source);
		if (!lstatSync(source).isFile()) throw Error("Source invalide");
		const stage = mkdtempSync(join(dir, ".restore-"));
		try {
			const tmp = join(stage, filename);
			reserve(tmp);

			copyFileSync(source, tmp);
			privateFile(tmp);
			if ((await digest(tmp)) !== readFileSync(`${source}.sha256`, "utf8"))
				throw Error("Somme de contrôle invalide");
			const restored = new DatabaseSync(tmp, { readOnly: true });
			try {
				verify(restored, key);
			} finally {
				restored.close();
			}
			sync(tmp);
			// Publish only a complete, verified file. linkSync cannot replace a live DB.
			linkSync(tmp, dest);
		} finally {
			rmSync(stage, { recursive: true, force: true });
		}
		sync(dir);
	} finally {
		mutex.close();
	}
}
export async function openStore(dir: string, master: Buffer, create = true) {
	const mutex = lock(dir);
	const file = join(dir, filename);
	const key = Buffer.from(master);
	let connection: DatabaseSync | undefined;
	function close() {
		try {
			connection?.close();
		} finally {
			key.fill(0);
			mutex.close();
		}
	}
	try {
		const fresh = !existsSync(file);
		if (fresh) checkSidecars(file);
		if (fresh && !create) throw Error("Base absente");
		privateFile(file);
		const db = new DatabaseSync(file);
		connection = db;
		db.exec(
			"PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL",
		);
		if (!fresh) {
			verify(db, key);
			if (version(db) < migrations.length)
				await snapshot(
					db,
					key,
					join(dir, `before-migration-${randomUUID()}.sqlite`),
				);
		}
		transaction(db, () => {
			migrate(db);
			if (fresh) db.prepare("INSERT INTO vault VALUES(1,?)").run(keyId(key));
			checkVault(db, key);
		});
		return {
			accounts: accounts(db, key),
			close,
			async rotate(next: Buffer, target: string) {
				if (keyId(next) === keyId(key)) throw Error("Clé identique");
				await snapshot(db, key, target);
				transaction(db, () => {
					checkVault(db, key, next);
					db.prepare("UPDATE vault SET key_id=?").run(keyId(next));
					checkVault(db, next);
				});
				next.copy(key);
			},
		};
	} catch (error) {
		close();
		throw error;
	}
}
