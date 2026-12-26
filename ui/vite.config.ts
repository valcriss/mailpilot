import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	base: "/admin/",
	plugins: [react()],
	// Flat output: the server only publishes /admin and /admin/assets/<file>.
	build: { outDir: "../dist/ui", emptyOutDir: true, assetsInlineLimit: 0 },
});
