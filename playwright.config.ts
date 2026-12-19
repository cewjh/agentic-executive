import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:5173";

export default defineConfig({
	testDir: "./tests/e2e",
	fullyParallel: false,
	retries: process.env.CI ? 1 : 0,
	timeout: 30_000,
	reporter: [["list"]],
	use: {
		baseURL,
		viewport: { width: 1280, height: 800 },
		headless: true,
		trace: "retain-on-failure",
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
	],
	webServer: process.env.E2E_BASE_URL
		? undefined
		: {
				command: "npm run dev -- --host 127.0.0.1 --port 5173",
				url: "http://127.0.0.1:5173",
				reuseExistingServer: !process.env.CI,
				timeout: 60_000,
			},
});
