import { describe, expect, it, vi } from "vitest";
import { createCoalescedAsyncTask } from "../../src/client/lib/refresh-coalescer";

function createDeferred<T = void>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe("createCoalescedAsyncTask", () => {
	it("deduplicates concurrent calls so task executes once and all callers await the same completion", async () => {
		const deferred = createDeferred<void>();
		let now = 1_000;
		const task = vi.fn(() => deferred.promise);
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		const p1 = coalesced.run();
		const p2 = coalesced.run();
		const p3 = coalesced.run({ force: true });

		expect(p2).toBe(p1);
		expect(p3).toBe(p1);
		expect(task).toHaveBeenCalledTimes(1);

		now = 1_250;
		deferred.resolve();
		await Promise.all([p1, p2, p3]);

		expect(coalesced.getLastCompletedAt()).toBe(1_250);
	});

	it("skips non-forced calls within cooldownMs after success", async () => {
		let now = 10_000;
		const task = vi.fn(async () => {
			now += 100;
		});
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(1);
		expect(coalesced.getLastCompletedAt()).toBe(10_100);

		now = 12_099;
		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(1);
	});

	it("bypasses cooldownMs when force is true", async () => {
		let now = 10_000;
		const task = vi.fn(async () => {});
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(1);

		now = 10_500;
		await coalesced.run({ force: true });
		expect(task).toHaveBeenCalledTimes(2);
		expect(coalesced.getLastCompletedAt()).toBe(10_500);
	});

	it("executes again once cooldownMs has elapsed", async () => {
		let now = 10_000;
		const task = vi.fn(async () => {});
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(1);

		now = 12_000;
		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(2);
		expect(coalesced.getLastCompletedAt()).toBe(12_000);
	});

	it("clears in-flight without updating lastCompletedAt on rejection so immediate retry runs", async () => {
		const now = 5_000;
		let attempts = 0;
		const task = vi.fn(async () => {
			attempts += 1;
			if (attempts === 1) {
				throw new Error("network boom");
			}
		});
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		await expect(coalesced.run()).rejects.toThrow("network boom");
		expect(coalesced.getLastCompletedAt()).toBe(0);

		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(2);
		expect(coalesced.getLastCompletedAt()).toBe(5_000);
	});

	it("reset clears cooldown and ignores stale in-flight completion from before reset", async () => {
		let now = 1_000;
		const stale = createDeferred<void>();
		const fresh = createDeferred<void>();
		let callCount = 0;
		const task = vi.fn(() => {
			callCount += 1;
			return callCount === 1 ? stale.promise : fresh.promise;
		});
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		const pStale = coalesced.run();
		expect(task).toHaveBeenCalledTimes(1);

		now = 1_500;
		coalesced.reset();
		expect(coalesced.getLastCompletedAt()).toBe(0);

		const pFresh = coalesced.run();
		expect(task).toHaveBeenCalledTimes(2);
		expect(pFresh).not.toBe(pStale);

		// Stale completion resolves while fresh run is still pending.
		now = 2_000;
		stale.resolve();
		await pStale;

		// Must not record stale completion time or clear the newer in-flight promise.
		expect(coalesced.getLastCompletedAt()).toBe(0);
		expect(coalesced.run()).toBe(pFresh);

		// Fresh completion resolves normally.
		now = 2_500;
		fresh.resolve();
		await pFresh;
		expect(coalesced.getLastCompletedAt()).toBe(2_500);
	});

	it("reset clears cooldown after a prior completed run", async () => {
		const now = 3_000;
		const task = vi.fn(async () => {});
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(1);

		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(1);

		coalesced.reset();
		expect(coalesced.getLastCompletedAt()).toBe(0);

		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(2);
	});

	it("queues a single trailing pass when force: true is called while in flight", async () => {
		let now = 1_000;
		const first = createDeferred<void>();
		const second = createDeferred<void>();
		let callCount = 0;
		const task = vi.fn(() => {
			callCount += 1;
			return callCount === 1 ? first.promise : second.promise;
		});
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		const pInitial = coalesced.run();
		expect(task).toHaveBeenCalledTimes(1);

		const pForce1 = coalesced.run({ force: true });
		const pForce2 = coalesced.run({ force: true });
		const pForce3 = coalesced.run({ force: true });
		expect(pForce1).toBe(pInitial);
		expect(pForce2).toBe(pInitial);
		expect(pForce3).toBe(pInitial);
		expect(task).toHaveBeenCalledTimes(1);

		let settled = false;
		void pInitial.then(() => {
			settled = true;
		});

		now = 1_200;
		first.resolve();
		await Promise.resolve();
		await Promise.resolve();

		expect(task).toHaveBeenCalledTimes(2);
		expect(settled).toBe(false);
		expect(coalesced.getLastCompletedAt()).toBe(0);

		now = 1_500;
		second.resolve();
		await Promise.all([pInitial, pForce1, pForce2, pForce3]);

		expect(task).toHaveBeenCalledTimes(2);
		expect(settled).toBe(true);
		expect(coalesced.getLastCompletedAt()).toBe(1_500);
	});

	it("does not poison inFlight when a non-async task throws synchronously", async () => {
		const now = 4_000;
		let attempts = 0;
		const task = vi.fn((): Promise<void> => {
			attempts += 1;
			if (attempts === 1) {
				throw new Error("sync boom");
			}
			return Promise.resolve();
		});
		const coalesced = createCoalescedAsyncTask(task, 2_000, () => now);

		await expect(coalesced.run()).rejects.toThrow("sync boom");
		expect(coalesced.getLastCompletedAt()).toBe(0);

		await coalesced.run();
		expect(task).toHaveBeenCalledTimes(2);
		expect(coalesced.getLastCompletedAt()).toBe(4_000);
	});
});
