import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

interface PageDiagnostics {
	pageErrors: string[];
	consoleErrors: string[];
	httpErrors: string[];
}

function attachDiagnostics(page: Page): { diag: PageDiagnostics; detach: () => void } {
	const diag: PageDiagnostics = { pageErrors: [], consoleErrors: [], httpErrors: [] };
	const onPageError = (err: Error) => diag.pageErrors.push(err.message);
	const onConsole = (msg: { type: () => string; text: () => string }) => {
		if (msg.type() === "error") {
			diag.consoleErrors.push(msg.text());
		}
	};
	const onResponse = (res: { status: () => number; url: () => string }) => {
		if (res.status() >= 400 && !res.url().includes("/favicon")) {
			diag.httpErrors.push(`${res.status()} ${res.url()}`);
		}
	};
	page.on("pageerror", onPageError);
	page.on("console", onConsole);
	page.on("response", onResponse);
	return {
		diag,
		detach: () => {
			page.off("pageerror", onPageError);
			page.off("console", onConsole);
			page.off("response", onResponse);
		},
	};
}

async function waitForThemeSettled(page: Page, theme: "light" | "dark") {
	await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				requestAnimationFrame(() => {
					requestAnimationFrame(() => {
						const anims = document.getAnimations();
						if (anims.length === 0) {
							resolve();
							return;
						}
						void Promise.allSettled(anims.map((a) => a.finished)).then(() => resolve());
					});
				});
			}),
	);
}

function assertCleanDiagnostics(diag: PageDiagnostics) {
	expect(diag.pageErrors, `pageerrors: ${diag.pageErrors.join(" | ")}`).toEqual([]);
	expect(diag.consoleErrors, `console.error: ${diag.consoleErrors.join(" | ")}`).toEqual([]);
	expect(diag.httpErrors, `http>=400: ${diag.httpErrors.join(" | ")}`).toEqual([]);
}

test.describe("Agentic Executive critical E2E journeys", () => {
	// Share one browser context across tests 1-6 & 8 (and as Context A in test 7) so the
	// entire 8-test suite mints only 3 sessions total, staying inside RL_SESSION: 5/60s.
	test.describe.configure({ mode: "serial" });

	let sharedContext: BrowserContext;
	let sharedPage: Page;
	let apiRequestCount = 0;

	test.beforeAll(async ({ browser }) => {
		sharedContext = await browser.newContext();
		sharedPage = await sharedContext.newPage();
		sharedPage.on("request", (req) => {
			if (/\/(api|agents)\//.test(req.url())) {
				apiRequestCount += 1;
			}
		});
	});

	test.afterAll(async () => {
		console.log(`[E2E] sharedContext /api/ + /agents/ requests: ${apiRequestCount}`);
		await sharedContext.close();
	});

	test("1. Light & Dark modes pass axe-core WCAG AA with 0 critical/serious violations", async () => {
		const page = sharedPage;
		const { diag, detach } = attachDiagnostics(page);
		try {
			await page.goto("/");
			await expect(page.getByRole("heading", { name: "Executive Chat" })).toBeVisible();

			// Light mode audit
			await page.getByRole("button", { name: "Light" }).click();
			await waitForThemeSettled(page, "light");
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
			await waitForThemeSettled(page, "dark");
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
			await waitForThemeSettled(page, "light");
			assertCleanDiagnostics(diag);
		} finally {
			detach();
		}
	});

	test("2. TR <-> EN zero-reload switch preserves live SPA state", async () => {
		const page = sharedPage;
		const { diag, detach } = attachDiagnostics(page);
		try {
			await page.getByRole("button", { name: "Executive Chat", exact: true }).click();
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
		} finally {
			detach();
		}
	});

	test("3. Marketplace plugin toggle activates Standalone Mode and restores cleanly", async () => {
		const page = sharedPage;
		const { diag, detach } = attachDiagnostics(page);
		try {
			await page.getByRole("button", { name: "Marketplace", exact: true }).click();
			await expect(page.getByRole("heading", { name: "Plugin Marketplace" })).toBeVisible();

			const wsToggle = page.getByRole("switch", { name: "Toggle Workspace Hub" });
			const kbToggle = page.getByRole("switch", { name: "Toggle Knowledge Hub" });
			await expect(wsToggle).toHaveAttribute("aria-checked", "true");
			await expect(kbToggle).toHaveAttribute("aria-checked", "true");

			try {
				await wsToggle.click();
				await expect(wsToggle).toHaveAttribute("aria-checked", "false");
				await kbToggle.click();
				await expect(kbToggle).toHaveAttribute("aria-checked", "false");

				await page.getByRole("button", { name: "Executive Chat", exact: true }).click();
				await expect(page.getByText(/Standalone Mode/i).first()).toBeVisible();
			} finally {
				await page.getByRole("button", { name: "Marketplace", exact: true }).click();
				await expect(page.getByRole("heading", { name: "Plugin Marketplace" })).toBeVisible();
				if ((await wsToggle.getAttribute("aria-checked")) !== "true") {
					await wsToggle.click();
					await expect(wsToggle).toHaveAttribute("aria-checked", "true");
				}
				if ((await kbToggle.getAttribute("aria-checked")) !== "true") {
					await kbToggle.click();
					await expect(kbToggle).toHaveAttribute("aria-checked", "true");
				}
			}

			assertCleanDiagnostics(diag);
		} finally {
			detach();
		}
	});

	test("4. Workspace Hub shows Deniz 115% workload and supports self-cleaning task CRUD", async () => {
		const page = sharedPage;
		const { diag, detach } = attachDiagnostics(page);
		try {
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

				const tasksRes = await page.request.get("/api/workspace/tasks");
				expect(tasksRes.ok()).toBe(true);
				const data = (await tasksRes.json()) as { tasks: Array<{ id: string; title: string }> };
				createdTaskId = data.tasks.find((t) => t.title === title)?.id ?? null;
			} finally {
				if (createdTaskId) {
					await page.request.delete(`/api/workspace/tasks/${createdTaskId}`);
				}
			}

			assertCleanDiagnostics(diag);
		} finally {
			detach();
		}
	});

	test("5. Knowledge Hub tabs and hybrid search work cleanly", async () => {
		const page = sharedPage;
		const { diag, detach } = attachDiagnostics(page);
		try {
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
		} finally {
			detach();
		}
	});

	test("6. Executive Chat starter template populates composer without sending and toggles controls", async () => {
		const page = sharedPage;
		const { diag, detach } = attachDiagnostics(page);
		try {
			await page.getByRole("button", { name: "Executive Chat", exact: true }).click();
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
		} finally {
			detach();
		}
	});

	test("7. Isolated browser contexts keep Workspace Hub tasks separate and Reset Demo restores cleanly", async ({
		browser,
	}) => {
		const pageA = sharedPage;
		const contextB = await browser.newContext();
		const { diag: diagA, detach: detachA } = attachDiagnostics(pageA);
		let detachB: (() => void) | undefined;
		try {
			const pageB = await contextB.newPage();
			const attachedB = attachDiagnostics(pageB);
			const diagB = attachedB.diag;
			detachB = attachedB.detach;

			await pageB.goto("/");
			await Promise.all([
				expect(pageA.getByRole("heading", { name: "Executive Chat" })).toBeVisible(),
				expect(pageB.getByRole("heading", { name: "Executive Chat" })).toBeVisible(),
			]);

			const isolatedTitle = `Isolated Context A Task ${Date.now()}`;
			await pageA.getByRole("button", { name: "Workspace Hub" }).click();
			await pageA.getByRole("tab", { name: "Tasks" }).click();
			await pageA.getByRole("button", { name: "New task" }).click();
			const dialogA = pageA.getByRole("dialog");
			await expect(dialogA).toBeVisible();
			await dialogA.locator("input").first().fill(isolatedTitle);
			await dialogA.getByRole("button", { name: "Create" }).click();
			await expect(pageA.getByText(isolatedTitle).first()).toBeVisible();

			// Context B must NOT see Context A's task
			await pageB.getByRole("button", { name: "Workspace Hub" }).click();
			await pageB.getByRole("tab", { name: "Tasks" }).click();
			await expect(pageB.getByText(isolatedTitle)).toHaveCount(0);

			// Reset Demo on Context A clears the task cleanly with zero errors
			await pageA.getByRole("button", { name: "Reset demo workspace" }).click();
			const resetDialog = pageA.getByRole("alertdialog");
			await expect(resetDialog).toBeVisible();
			await resetDialog.getByRole("button", { name: "Reset workspace" }).click();
			await expect(pageA.getByText("Demo workspace reset.")).toBeVisible();
			await expect(pageA.getByText(isolatedTitle)).toHaveCount(0);

			assertCleanDiagnostics(diagA);
			assertCleanDiagnostics(diagB);
		} finally {
			detachA();
			detachB?.();
			await contextB.close();
		}
	});

	test("8. Inbox & Automations pass WCAG AA, support handoff/CRUD/toggle, and switch TR/EN without reload", async () => {
		const page = sharedPage;
		const { diag, detach } = attachDiagnostics(page);
		try {
			// Ensure English & Light mode baseline
			await page.getByRole("button", { name: "Light" }).click();
			await waitForThemeSettled(page, "light");

			// Left Rail displays all 6 surfaces including Inbox (with unread indicator) and Automations
			const nav = page.getByRole("navigation", { name: "Surfaces" });
			await expect(nav.getByRole("button", { name: "Executive Chat", exact: true })).toBeVisible();
			const inboxUnreadButton = nav.getByRole("button", {
				name: /^Inbox \(Unread items: \d+\)$/,
			});
			await expect(inboxUnreadButton).toBeVisible();
			await expect(nav.getByRole("button", { name: "Workspace Hub", exact: true })).toBeVisible();
			await expect(nav.getByRole("button", { name: "Knowledge Hub", exact: true })).toBeVisible();
			await expect(nav.getByRole("button", { name: /^Automations/ })).toBeVisible();
			await expect(nav.getByRole("button", { name: "Marketplace", exact: true })).toBeVisible();

			// Open Inbox & verify seeded unread briefing
			await inboxUnreadButton.click();
			await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
			const briefingCard = page
				.getByRole("article")
				.filter({ hasText: "Morning Executive Briefing (Sample)" });
			await expect(briefingCard).toBeVisible();
			await expect(briefingCard.getByText("Unread").first()).toBeVisible();

			// axe-core WCAG AA check on Inbox in Light & Dark modes
			const inboxLightResults = await new AxeBuilder({ page })
				.withTags(["wcag2a", "wcag2aa", "wcag21aa"])
				.analyze();
			const inboxLightSevere = inboxLightResults.violations.filter(
				(v) => v.impact === "critical" || v.impact === "serious",
			);
			expect(
				inboxLightSevere,
				`Inbox Light WCAG severe violations: ${JSON.stringify(inboxLightSevere.map((v) => ({ id: v.id, nodes: v.nodes.length })))}`,
			).toEqual([]);

			await page.getByRole("button", { name: "Dark" }).click();
			await waitForThemeSettled(page, "dark");
			const inboxDarkResults = await new AxeBuilder({ page })
				.withTags(["wcag2a", "wcag2aa", "wcag21aa"])
				.analyze();
			const inboxDarkSevere = inboxDarkResults.violations.filter(
				(v) => v.impact === "critical" || v.impact === "serious",
			);
			expect(
				inboxDarkSevere,
				`Inbox Dark WCAG severe violations: ${JSON.stringify(inboxDarkSevere.map((v) => ({ id: v.id, nodes: v.nodes.length })))}`,
			).toEqual([]);

			await page.getByRole("button", { name: "Light" }).click();
			await waitForThemeSettled(page, "light");

			// Continue in Chat handoff populates composer draft, then clear
			await briefingCard.getByRole("button", { name: "Continue in Chat" }).click();
			await expect(page.getByRole("heading", { name: "Executive Chat" })).toBeVisible();
			const composer = page.getByRole("textbox").first();
			await expect(composer).toHaveValue(/Morning Executive Briefing/i);
			await composer.fill("");

			// Return to Inbox & Mark read -> unread indicator clears
			await inboxUnreadButton.click();
			await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
			await briefingCard.getByRole("button", { name: "Mark read" }).click();
			await expect(nav.getByRole("button", { name: "Inbox", exact: true })).toBeVisible();
			await expect(page.getByText("All caught up")).toBeVisible();

			// Open Automations & verify seeded paused automation
			await nav.getByRole("button", { name: /^Automations/ }).click();
			await expect(page.getByRole("heading", { name: "Automations", exact: true })).toBeVisible();
			const seededJobCard = page
				.getByRole("article")
				.filter({ hasText: "Daily 09:00 Executive Briefing" });
			await expect(seededJobCard).toBeVisible();
			await expect(seededJobCard.getByText("Paused", { exact: true })).toBeVisible();

			// axe-core WCAG AA check on Automations in Light & Dark modes
			const autoLightResults = await new AxeBuilder({ page })
				.withTags(["wcag2a", "wcag2aa", "wcag21aa"])
				.analyze();
			const autoLightSevere = autoLightResults.violations.filter(
				(v) => v.impact === "critical" || v.impact === "serious",
			);
			expect(
				autoLightSevere,
				`Automations Light WCAG severe violations: ${JSON.stringify(autoLightSevere.map((v) => ({ id: v.id, nodes: v.nodes.length })))}`,
			).toEqual([]);

			await page.getByRole("button", { name: "Dark" }).click();
			await waitForThemeSettled(page, "dark");
			const autoDarkResults = await new AxeBuilder({ page })
				.withTags(["wcag2a", "wcag2aa", "wcag21aa"])
				.analyze();
			const autoDarkSevere = autoDarkResults.violations.filter(
				(v) => v.impact === "critical" || v.impact === "serious",
			);
			expect(
				autoDarkSevere,
				`Automations Dark WCAG severe violations: ${JSON.stringify(autoDarkSevere.map((v) => ({ id: v.id, nodes: v.nodes.length })))}`,
			).toEqual([]);

			await page.getByRole("button", { name: "Light" }).click();
			await waitForThemeSettled(page, "light");

			// Create a new daily automation & verify live "Next 3 runs" preview before submit
			const jobTitle = `E2E Daily Check ${Date.now()}`;
			await page.getByRole("button", { name: "New automation" }).click();
			const editorDialog = page.getByRole("dialog");
			await expect(editorDialog).toBeVisible();
			await editorDialog.locator("#auto-title").fill(jobTitle);
			await editorDialog
				.locator("#auto-prompt")
				.fill("Summarize overdue tasks and team workload bottlenecks.");
			await expect(editorDialog.getByText("Next 3 runs")).toBeVisible();
			await expect(editorDialog.getByRole("listitem")).toHaveCount(3);
			await editorDialog.getByRole("button", { name: "Create" }).click();
			await expect(editorDialog).toBeHidden();

			// Confirm appears, toggle Pause/Resume, then delete via AlertDialog
			const createdCard = page.getByRole("article").filter({ hasText: jobTitle });
			await expect(createdCard).toBeVisible();
			await expect(createdCard.getByText("Active", { exact: true })).toBeVisible();

			await createdCard.getByRole("button", { name: "Pause" }).click();
			await expect(createdCard.getByText("Paused", { exact: true })).toBeVisible();
			await createdCard.getByRole("button", { name: "Resume" }).click();
			await expect(createdCard.getByText("Active", { exact: true })).toBeVisible();

			await createdCard.getByRole("button", { name: `Delete ${jobTitle}` }).click();
			const deleteDialog = page.getByRole("alertdialog");
			await expect(deleteDialog).toBeVisible();
			await deleteDialog.getByRole("button", { name: "Delete automation" }).click();
			await expect(deleteDialog).toBeHidden();
			await expect(createdCard).toHaveCount(0);

			// Verify TR/EN zero-reload switching updates Automations & Inbox headings cleanly
			await page.evaluate(() => {
				(globalThis as unknown as Record<string, boolean>).__e2eAlive = true;
			});

			const localeFieldset = page.getByRole("group", { name: "Language" });
			await localeFieldset.getByRole("button", { name: "TR" }).click();
			await expect(page.getByRole("heading", { name: "Otomasyonlar", exact: true })).toBeVisible();

			await page
				.getByRole("navigation", { name: "Alanlar" })
				.getByRole("button", { name: "Gelen Kutusu", exact: true })
				.click();
			await expect(page.getByRole("heading", { name: "Gelen Kutusu", exact: true })).toBeVisible();

			const alive = await page.evaluate(
				() => (globalThis as unknown as Record<string, boolean>).__e2eAlive,
			);
			expect(alive).toBe(true);

			// Restore English & Light mode
			const trLocaleFieldset = page.getByRole("group", { name: "Dil" });
			await trLocaleFieldset.getByRole("button", { name: "EN" }).click();
			await expect(page.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
			await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

			assertCleanDiagnostics(diag);
		} finally {
			detach();
		}
	});
});
