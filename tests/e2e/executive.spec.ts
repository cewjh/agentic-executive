import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

interface PageDiagnostics {
	pageErrors: string[];
	consoleErrors: string[];
	httpErrors: string[];
}

function attachDiagnostics(page: Page): PageDiagnostics {
	const diag: PageDiagnostics = { pageErrors: [], consoleErrors: [], httpErrors: [] };
	page.on("pageerror", (err) => diag.pageErrors.push(err.message));
	page.on("console", (msg) => {
		if (msg.type() === "error") {
			diag.consoleErrors.push(msg.text());
		}
	});
	page.on("response", (res) => {
		if (res.status() >= 400 && !res.url().includes("/favicon")) {
			diag.httpErrors.push(`${res.status()} ${res.url()}`);
		}
	});
	return diag;
}

function assertCleanDiagnostics(diag: PageDiagnostics) {
	expect(diag.pageErrors, `pageerrors: ${diag.pageErrors.join(" | ")}`).toEqual([]);
	expect(diag.consoleErrors, `console.error: ${diag.consoleErrors.join(" | ")}`).toEqual([]);
	expect(diag.httpErrors, `http>=400: ${diag.httpErrors.join(" | ")}`).toEqual([]);
}

test.describe("Agentic Executive critical E2E journeys", () => {
	test("1. Light & Dark modes pass axe-core WCAG AA with 0 critical/serious violations", async ({
		page,
	}) => {
		const diag = attachDiagnostics(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { name: "Executive Chat" })).toBeVisible();

		// Light mode audit
		await page.getByRole("button", { name: "Light" }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		const lightResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa", "wcag21aa"])
			.analyze();
		const lightSevere = lightResults.violations.filter(
			(v) => v.impact === "critical" || v.impact === "serious",
		);
		expect(
			lightSevere,
			`Light WCAG severe violations: ${JSON.stringify(lightSevere.map((v) => ({ id: v.id, nodes: v.nodes.length })))}`,
		).toEqual([]);

		// Dark mode audit
		await page.getByRole("button", { name: "Dark" }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		const darkResults = await new AxeBuilder({ page })
			.withTags(["wcag2a", "wcag2aa", "wcag21aa"])
			.analyze();
		const darkSevere = darkResults.violations.filter(
			(v) => v.impact === "critical" || v.impact === "serious",
		);
		expect(
			darkSevere,
			`Dark WCAG severe violations: ${JSON.stringify(darkSevere.map((v) => ({ id: v.id, nodes: v.nodes.length })))}`,
		).toEqual([]);

		// Restore light mode
		await page.getByRole("button", { name: "Light" }).click();
		assertCleanDiagnostics(diag);
	});

	test("2. TR <-> EN zero-reload switch preserves live SPA state", async ({ page }) => {
		const diag = attachDiagnostics(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { name: "Executive Chat" })).toBeVisible();

		await page.evaluate(() => {
			(globalThis as unknown as Record<string, boolean>).__e2eAlive = true;
		});

		const localeFieldset = page.getByRole("group", { name: "Language" });
		await localeFieldset.getByRole("button", { name: "TR" }).click();
		await expect(page.getByRole("heading", { name: "Yönetici Sohbeti" })).toBeVisible();

		const alive = await page.evaluate(
			() => (globalThis as unknown as Record<string, boolean>).__e2eAlive,
		);
		expect(alive).toBe(true);

		const trLocaleFieldset = page.getByRole("group", { name: "Dil" });
		await trLocaleFieldset.getByRole("button", { name: "EN" }).click();
		await expect(page.getByRole("heading", { name: "Executive Chat" })).toBeVisible();

		assertCleanDiagnostics(diag);
	});

	test("3. Marketplace plugin toggle activates Standalone Mode and restores cleanly", async ({
		page,
		request,
	}) => {
		const diag = attachDiagnostics(page);
		// Ensure both operational plugins start enabled before testing toggle-off
		await request.patch("/api/plugins/workspace-hub", { data: { enabled: true } });
		await request.patch("/api/plugins/knowledge-hub", { data: { enabled: true } });

		await page.goto("/");
		await page.getByRole("button", { name: "Marketplace", exact: true }).click();
		await expect(page.getByRole("heading", { name: "Plugin Marketplace" })).toBeVisible();

		const wsToggle = page.getByRole("switch", { name: "Toggle Workspace Hub" });
		const kbToggle = page.getByRole("switch", { name: "Toggle Knowledge Hub" });
		await expect(wsToggle).toHaveAttribute("aria-checked", "true");

		try {
			await wsToggle.click();
			await expect(wsToggle).toHaveAttribute("aria-checked", "false");
			await kbToggle.click();
			await expect(kbToggle).toHaveAttribute("aria-checked", "false");

			await page.getByRole("button", { name: "Executive Chat", exact: true }).click();
			await expect(page.getByText(/Standalone Mode/i).first()).toBeVisible();
		} finally {
			await request.patch("/api/plugins/workspace-hub", { data: { enabled: true } });
			await request.patch("/api/plugins/knowledge-hub", { data: { enabled: true } });
		}

		assertCleanDiagnostics(diag);
	});

	test("4. Workspace Hub shows Deniz 115% workload and supports self-cleaning task CRUD", async ({
		page,
		request,
	}) => {
		const diag = attachDiagnostics(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Workspace Hub" }).click();
		await expect(page.getByRole("heading", { name: "Workspace Hub" })).toBeVisible();

		await page.getByRole("tab", { name: "Team & Workload" }).click();
		await expect(page.getByText(/Deniz/).first()).toBeVisible();
		await expect(page.getByText("115%").first()).toBeVisible();

		await page.getByRole("tab", { name: "Tasks" }).click();
		const title = `E2E Smoke Task ${Date.now()}`;
		let createdTaskId: string | null = null;
		try {
			await page.getByRole("button", { name: "New task" }).click();
			const dialog = page.getByRole("dialog");
			await expect(dialog).toBeVisible();
			await dialog.locator("input").first().fill(title);
			await dialog.getByRole("button", { name: "Create" }).click();
			await expect(page.getByText(title).first()).toBeVisible();

			const tasksRes = await request.get("/api/workspace/tasks");
			expect(tasksRes.ok()).toBe(true);
			const data = (await tasksRes.json()) as { tasks: Array<{ id: string; title: string }> };
			createdTaskId = data.tasks.find((t) => t.title === title)?.id ?? null;
		} finally {
			if (createdTaskId) {
				await request.delete(`/api/workspace/tasks/${createdTaskId}`);
			}
		}

		assertCleanDiagnostics(diag);
	});

	test("5. Knowledge Hub tabs and hybrid search work cleanly", async ({ page }) => {
		const diag = attachDiagnostics(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Knowledge Hub" }).click();
		await expect(page.getByRole("heading", { name: "Knowledge Hub" })).toBeVisible();

		await expect(page.getByRole("tab", { name: "Documents" })).toBeVisible();
		await page.getByRole("tab", { name: "Memories" }).click();
		await page.getByRole("tab", { name: "Documents" }).click();

		const searchInput = page.getByPlaceholder(/hybrid semantic/i);
		await searchInput.fill("onboarding policy");
		await page.getByRole("button", { name: "Search" }).click();
		await expect(page.getByText(/Search results|No active documents/i).first()).toBeVisible();

		assertCleanDiagnostics(diag);
	});

	test("6. Executive Chat starter template populates composer without sending and toggles controls", async ({
		page,
	}) => {
		const diag = attachDiagnostics(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { name: "Executive Chat" })).toBeVisible();

		const composer = page.getByRole("textbox").first();
		await page.getByRole("button", { name: /Rebalance Team Workload/i }).click();
		await expect(composer).toHaveValue(/capacity/i);

		const replyGroup = page.getByRole("group", { name: "Reply" });
		await replyGroup.getByRole("button", { name: "TR" }).click();
		await expect(replyGroup.getByRole("button", { name: "TR" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		await replyGroup.getByRole("button", { name: "Auto" }).click();

		const zdrButton = page.getByRole("button", { name: /Standard|ZDR/i });
		await zdrButton.click();
		await expect(zdrButton).toHaveAttribute("aria-pressed", "true");
		await zdrButton.click();
		await expect(zdrButton).toHaveAttribute("aria-pressed", "false");

		await page.getByRole("button", { name: "New thread" }).click();
		await expect(page.getByRole("button", { name: "Delete thread" }).first()).toBeVisible();
		await page.getByRole("button", { name: "Delete thread" }).first().click();

		assertCleanDiagnostics(diag);
	});
});
