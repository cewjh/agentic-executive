import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig, defineProject } from "vitest/config";

export default defineConfig({
	test: {
		projects: [
			defineProject({
				test: {
					name: "unit",
					environment: "node",
					include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
					exclude: ["**/*.worker.test.ts"],
				},
			}),
			defineConfig({
				plugins: [
					cloudflareTest({
						wrangler: { configPath: "./wrangler.jsonc" },
						remoteBindings: false,
					}),
				],
				test: {
					name: "worker",
					include: ["**/*.worker.test.ts", "tests/worker/**/*.test.ts"],
					testTimeout: 30_000,
					hookTimeout: 30_000,
					teardownTimeout: 60_000,
					maxWorkers: 2,
					sequence: { groupOrder: 1 },
				},
			}),
		],
	},
});
