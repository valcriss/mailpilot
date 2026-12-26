import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import type { FastifyInstance } from "fastify";

const types: Record<string, string> = {
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".woff2": "font/woff2",
	".svg": "image/svg+xml",
};
export const uiDirectory = new URL("../../ui/", import.meta.url);

/** Files are read once at startup: request paths never reach the file system. */
export function registerUi(app: FastifyInstance, directory = uiDirectory) {
	if (!existsSync(new URL("index.html", directory))) return false;
	const page = readFileSync(new URL("index.html", directory));
	const folder = new URL("assets/", directory);
	const assets = new Map(
		readdirSync(folder).map((name) => [
			name,
			{
				type: types[extname(name)] ?? "application/octet-stream",
				body: readFileSync(new URL(name, folder)),
			},
		]),
	);
	app.get("/admin", async (_req, reply) =>
		reply.type("text/html; charset=utf-8").send(page),
	);
	app.get<{ Params: { file: string } }>(
		"/admin/assets/:file",
		async (req, reply) => {
			const asset = assets.get(req.params.file);
			return asset
				? reply.type(asset.type).send(asset.body)
				: reply.code(404).send();
		},
	);
	return true;
}
