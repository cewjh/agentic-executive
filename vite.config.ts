import { cloudflare } from "@cloudflare/vite-plugin";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import agents from "agents/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [
		agents(),
		paraglideVitePlugin({
			project: "./project.inlang",
			outdir: "./src/client/paraglide",
			strategy: ["cookie", "localStorage", "preferredLanguage", "baseLocale"],
			cookieName: "PARAGLIDE_LOCALE",
			outputStructure: "locale-modules",
			emitTsDeclarations: true,
		}),
		react(),
		tailwindcss(),
		cloudflare(),
	],
});
