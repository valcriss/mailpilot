import { createApp } from "./app.js";
import { discoverKeys } from "./auth/access.js";
import { ConfigurationError, loadConfig } from "./config/runtime.js";

try {
	const config = loadConfig(process.env);
	const app = createApp(config, await discoverKeys(config.issuer));
	await app.listen({ host: "0.0.0.0", port: config.port });
	for (const signal of ["SIGTERM", "SIGINT"])
		process.once(signal, () => void app.close());
} catch (error) {
	console.error(
		error instanceof ConfigurationError
			? error.message
			: "Démarrage impossible. Vérifier la découverte OIDC et le port.",
	);
	process.exitCode = 1;
}
