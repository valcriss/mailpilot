import { randomBytes } from "node:crypto";
import {
	closeSync,
	fsyncSync,
	lstatSync,
	openSync,
	readFileSync,
	realpathSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { loadKey } from "../config/runtime.js";
import {
	checkStore,
	liveBackup,
	openStore,
	restore,
} from "../storage/database.js";

function syncDir(file: string) {
	const fd = openSync(dirname(file), "r");
	try {
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
}
function generate(path: string) {
	writeFileSync(path, `${randomBytes(32).toString("base64")}\n`, {
		flag: "wx",
		flush: true,
		mode: 0o600,
	});
	syncDir(path);
}
async function run() {
	const [command, file, ...rest] = process.argv.slice(2);
	if (command === "check" && !file) {
		const key = loadKey(process.env);
		try {
			checkStore(resolve(process.env.DATA_DIR ?? "/data"), key);
		} finally {
			key.fill(0);
		}
		return;
	}
	if (!file || rest.length) throw Error();
	if (command === "keygen") return generate(file);
	const key = loadKey(process.env);
	const dir = resolve(process.env.DATA_DIR ?? "/data");
	try {
		if (command === "backup") return await liveBackup(dir, key, file);
		if (command === "restore") return await restore(dir, key, file);
		const path = process.env.MASTER_KEY_FILE;
		if (command !== "rotate" || !path) throw Error();
		const stat = lstatSync(path);
		if (
			!stat.isFile() ||
			stat.nlink !== 1 ||
			(stat.mode & 0o077) !== 0 ||
			realpathSync(path).startsWith(realpathSync(dir) + sep)
		)
			throw Error();
		const store = await openStore(dir, key, false);
		try {
			// Keep both key files outside SQLite until the new DB has been verified.
			const pending = `${path}.next`;
			writeFileSync(`${path}.previous`, readFileSync(path), {
				mode: 0o600,
				flag: "wx",
				flush: true,
			});
			generate(pending);
			const next = loadKey({ MASTER_KEY_FILE: pending });
			try {
				await store.rotate(next, file);
			} finally {
				next.fill(0);
			}
			renameSync(pending, path);
			syncDir(path);
		} finally {
			store.close();
		}
	} finally {
		key.fill(0);
	}
}
try {
	await run();
	console.log("Opération terminée.");
} catch {
	console.error(
		"Échec du stockage. Vérifier la clé, les permissions et la procédure de reprise avant de réessayer.",
	);
	process.exitCode = 1;
}
