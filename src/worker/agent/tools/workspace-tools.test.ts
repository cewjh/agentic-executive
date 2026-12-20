import { describe, expect, it } from "vitest";
import { createSerialQueue } from "./workspace-tools";

describe("createSerialQueue", () => {
	it("strictly serializes overlapping async tasks in FIFO order", async () => {
		const enqueue = createSerialQueue();
		const events: string[] = [];

		const p1 = enqueue(async () => {
			events.push("start-1");
			await new Promise((r) => setTimeout(r, 25));
			events.push("end-1");
			return 1;
		});
		const p2 = enqueue(async () => {
			events.push("start-2");
			await new Promise((r) => setTimeout(r, 5));
			events.push("end-2");
			return 2;
		});
		const p3 = enqueue(async () => {
			events.push("start-3");
			events.push("end-3");
			return 3;
		});

		const results = await Promise.all([p1, p2, p3]);
		expect(results).toEqual([1, 2, 3]);
		expect(events).toEqual(["start-1", "end-1", "start-2", "end-2", "start-3", "end-3"]);
	});

	it("continues running subsequent tasks without deadlocking when a task rejects", async () => {
		const enqueue = createSerialQueue();

		const p1 = enqueue(async () => "ok-1");
		const p2 = enqueue(async () => {
			throw new Error("boom");
		});
		const p3 = enqueue(async () => "ok-3");

		expect(await p1).toBe("ok-1");
		await expect(p2).rejects.toThrow("boom");
		expect(await p3).toBe("ok-3");
	});
});
