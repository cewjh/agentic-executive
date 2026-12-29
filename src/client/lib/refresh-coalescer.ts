export interface CoalescedAsyncTask {
	run: (opts?: { force?: boolean }) => Promise<void>;
	reset: () => void;
	getLastCompletedAt: () => number;
}

export function createCoalescedAsyncTask(
	task: () => Promise<void>,
	cooldownMs = 2000,
	nowFn: () => number = () => Date.now(),
): CoalescedAsyncTask {
	let inFlight: Promise<void> | null = null;
	let rerunPending = false;
	let lastCompletedAt = 0;
	let generation = 0;

	return {
		run(opts?: { force?: boolean }): Promise<void> {
			if (inFlight) {
				if (opts?.force) {
					rerunPending = true;
				}
				return inFlight;
			}
			if (!opts?.force && lastCompletedAt > 0 && nowFn() - lastCompletedAt < cooldownMs) {
				return Promise.resolve();
			}
			const runGeneration = generation;
			let settled = false;
			const promise = (async () => {
				try {
					while (true) {
						rerunPending = false;
						await task();
						if (runGeneration !== generation) {
							return;
						}
						if (!rerunPending) {
							lastCompletedAt = nowFn();
							return;
						}
					}
				} catch (err) {
					if (runGeneration === generation) {
						rerunPending = false;
					}
					throw err;
				} finally {
					settled = true;
					if (runGeneration === generation) {
						inFlight = null;
						rerunPending = false;
					}
				}
			})();
			if (!settled && runGeneration === generation) {
				inFlight = promise;
			}
			return promise;
		},
		reset(): void {
			generation += 1;
			lastCompletedAt = 0;
			inFlight = null;
			rerunPending = false;
		},
		getLastCompletedAt(): number {
			return lastCompletedAt;
		},
	};
}
