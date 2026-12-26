import { createApp } from "./app.js";
import { discoverKeys } from "./auth/access.js";
import { discoverAdmin } from "./auth/oidc.js";
import { ConfigurationError, loadConfig } from "./config/runtime.js";
import { createEgress } from "./net/egress.js";
import { openStore } from "./storage/database.js";

try {
	const config = loadConfig(process.env);
	const [keys, admin] = await Promise.all([
		discoverKeys(config.issuer),
		discoverAdmin(config),
	]);
	const store = await openStore(config.dataDir, config.secrets().key);
	const app = createApp(config, keys, admin, Date.now, {
		repository: store.accounts,
		egress: createEgress(config.privateEndpoints),
	});
	app.addHook("onClose", async () => store.close());
	try {
		await app.listen({ host: "0.0.0.0", port: config.port });
	} catch (error) {
		await app.close();
		throw error;
	}
	for (const signal of ["SIGTERM", "SIGINT"])
		process.once(signal, () => void app.close());
} catch (error) {
	console.error(
		error instanceof ConfigurationError
			? error.message
			: "Démarrage impossible. Vérifier la configuration OIDC, le stockage, la clé et le port.",
	);
	process.exitCode = 1;
}
