import path from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Builds the whole GUI into one self-contained HTML file that gui.ts serves.
// `PI_LIVE_GUI=<url of a running GUI> vite` proxies its API for development.
const gui = process.env.PI_LIVE_GUI ? new URL(process.env.PI_LIVE_GUI) : undefined;

export default defineConfig({
	plugins: [tailwindcss(), svelte(), viteSingleFile()],
	resolve: { alias: { $lib: path.resolve("./src/lib") } },
	build: { outDir: "../gui", emptyOutDir: true },
	server: gui && {
		open: `/?t=${gui.searchParams.get("t")}`,
		proxy: Object.fromEntries(
			["/events", "/api", "/katex-fonts"].map((p) => [p, { target: gui.origin, changeOrigin: true }]),
		),
	},
});
